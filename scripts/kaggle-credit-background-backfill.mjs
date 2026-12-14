// 一次性回填脚本（task-5 方案 A）：Kaggle CC0 长历史背景层入库
// 指标：us_credit_ig_oas_long_history / us_credit_ccc_oas_long_history
// 数据源：data/kaggle-credit-spreads/corporate_credit_oas_yields_1996_2026.csv
//   （Kaggle dataset waelelghazzawi/corporate-credit-spreads-rating-migration，CC0，
//     原始位置 tmp/kaggle-extracted/，已持久化复制，不依赖 tmp/）
// 定位：长历史背景层（自身历史的分位/趋势/regime），与 FRED ICE 官方口径有系统偏移，
//   不与 FRED 拼接；日频精确监控仍用 FRED 3 年窗口指标。
// 先例：tmp/hy-oas-wayback-backfill.mjs（HY OAS wayback 一次性回填）。
//
// 前置：先跑 `just db-seed`（写入 kaggle 源 + 两个指标 seed，crates/storage）。
// 用法：node scripts/kaggle-credit-background-backfill.mjs [--dry-run]
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const DB_PATH = 'D:/project/develop/financial-crisis/data/fc-local.sqlite';
const CSV_PATH = 'data/kaggle-credit-spreads/corporate_credit_oas_yields_1996_2026.csv';
const ENTITY = 'us';
const SOURCE_ID = 'kaggle';
const DATASET_ID = 'kaggle_credit_spreads';
const VINTAGE_DATE = '2026-12-12'; // 数据集下载日（snapshot vintage）
const QUALITY_SCORE = 70; // 第三方 harvest + 与官方口径系统偏移，低于 FRED 行的 92
const QUALITY_FLAGS = JSON.stringify([
  'kaggle_third_party_harvest',
  'long_history_background_layer',
  'fred_overlap_systematic_offset',
]);
const KAGGLE_URL =
  'https://www.kaggle.com/datasets/waelelghazzawi/corporate-credit-spreads-rating-migration';
const INDICATORS = [
  { indicatorId: 'us_credit_ig_oas_long_history', csvColumn: 'oas_us_investment_grade_master_bps' },
  { indicatorId: 'us_credit_ccc_oas_long_history', csvColumn: 'oas_ccc_and_lower_bps' },
];
const DRY = process.argv.includes('--dry-run');

// ---------- 1. 解析 CSV ----------
if (!existsSync(CSV_PATH)) {
  console.error(`[fatal] 找不到持久化 CSV：${CSV_PATH}`);
  process.exit(1);
}
const csvText = readFileSync(CSV_PATH, 'utf8');
const lines = csvText.split('\n');
const header = lines[0].split(',');
const colIndex = Object.fromEntries(header.map((name, i) => [name.trim(), i]));
for (const spec of INDICATORS) {
  if (!(spec.csvColumn in colIndex)) {
    console.error(`[fatal] CSV 缺少列 ${spec.csvColumn}`);
    process.exit(1);
  }
}

const parseValue = (raw) => {
  const t = (raw ?? '').trim();
  if (t === '' || /^(nan|na|null|\.)$/i.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
};

const rowsByIndicator = new Map(INDICATORS.map((spec) => [spec.indicatorId, []]));
const skipCounts = new Map(INDICATORS.map((spec) => [spec.indicatorId, 0]));
let badDateRows = 0;
let duplicateDates = 0;
const seenDates = new Set();
for (const line of lines.slice(1)) {
  if (!line.trim()) continue;
  const fields = line.split(',');
  const date = (fields[colIndex.date] ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    badDateRows += 1;
    continue;
  }
  if (seenDates.has(date)) duplicateDates += 1;
  seenDates.add(date);
  for (const spec of INDICATORS) {
    const value = parseValue(fields[colIndex[spec.csvColumn]]);
    if (value === null) {
      skipCounts.set(spec.indicatorId, skipCounts.get(spec.indicatorId) + 1);
      continue;
    }
    rowsByIndicator.get(spec.indicatorId).push({ date, value });
  }
}
for (const rows of rowsByIndicator.values()) rows.sort((a, b) => a.date.localeCompare(b.date));

console.log(`[csv] 数据行=${seenDates.size} 重复日期=${duplicateDates} 坏日期行=${badDateRows}`);
for (const spec of INDICATORS) {
  const rows = rowsByIndicator.get(spec.indicatorId);
  const skipped = skipCounts.get(spec.indicatorId);
  const maxRow = rows.reduce((a, b) => (b.value > a.value ? b : a), rows[0]);
  console.log(
    `[csv] ${spec.indicatorId}: 可插=${rows.length} 跳过(NaN/空)=${skipped} ` +
      `范围=${rows[0]?.date}..${rows[rows.length - 1]?.date} 峰值=${maxRow.value} @ ${maxRow.date}`
  );
}

// ---------- 2. 打开数据库并校验 seed 已就位 ----------
const db = new DatabaseSync(DB_PATH, { busyTimeout: 15000 });
for (const spec of INDICATORS) {
  const row = db
    .prepare(
      `SELECT indicator_id, default_source_id, quality_tier FROM metadata_indicators WHERE indicator_id=?`
    )
    .get(spec.indicatorId);
  if (!row) {
    console.error(`[fatal] metadata_indicators 缺少 ${spec.indicatorId}；先跑 just db-seed`);
    process.exit(1);
  }
  if (row.default_source_id !== SOURCE_ID) {
    console.error(
      `[fatal] ${spec.indicatorId} default_source_id=${row.default_source_id}，预期 ${SOURCE_ID}；seed 是否过期？`
    );
    process.exit(1);
  }
}
console.log(`[seed] 两个指标 seed 已就位（default_source_id=${SOURCE_ID}）`);

// ---------- 3. lineage：raw_responses 一行（指向持久化 CSV） ----------
const now = new Date();
const pad = (n, w = 2) => String(n).padStart(w, '0');
const pubTime = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}T${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}.${pad(now.getUTCMilliseconds(), 3)}000000+00:00`;
const contentHash = createHash('sha256').update(csvText).digest('hex').slice(0, 16);
const reqHash = createHash('sha256').update(KAGGLE_URL).digest('hex').slice(0, 16);
const prevPayload = db
  .prepare(`SELECT raw_payload_id FROM raw_responses WHERE response_hash=? AND request_url=?`)
  .get(contentHash, KAGGLE_URL);
let payloadId;
if (prevPayload) {
  payloadId = prevPayload.raw_payload_id;
  console.log(`[lineage] raw_responses 已存在，复用 ${payloadId}`);
} else {
  payloadId = createHash('sha256').update(`kaggle:${contentHash}`).digest('hex').slice(0, 32).replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
  db.prepare(
    `INSERT INTO raw_responses (raw_payload_id, run_id, source_id, dataset_id, request_url, request_params_hash, response_hash, content_type, content_length, raw_file_path, fetched_at)
     VALUES (?, NULL, ?, ?, ?, ?, ?, 'text/csv', ?, ?, ?)`
  ).run(payloadId, SOURCE_ID, DATASET_ID, KAGGLE_URL, reqHash, contentHash, csvText.length, CSV_PATH, pubTime);
  console.log(`[lineage] raw_responses 已插入 ${payloadId}（raw_file_path=${CSV_PATH}）`);
}

// ---------- 4. 幂等插入观测行 ----------
const ins = db.prepare(
  `INSERT OR IGNORE INTO ts_indicator_observations
   (indicator_id, entity_id, as_of_date, period_start, period_end, frequency, value, unit, currency,
    source_id, dataset_id, revision_time, publication_time, vintage_date, raw_payload_id, quality_score, quality_flags_json, created_at)
   VALUES (?, ?, ?, ?, ?, 'daily', ?, 'source_unit', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
);

let totalInserted = 0;
for (const spec of INDICATORS) {
  const rows = rowsByIndicator.get(spec.indicatorId);
  const existing = new Set(
    db
      .prepare(
        `SELECT as_of_date FROM ts_indicator_observations WHERE indicator_id=? AND entity_id=? AND source_id=?`
      )
      .all(spec.indicatorId, ENTITY, SOURCE_ID)
      .map((r) => r.as_of_date)
  );
  const fresh = rows.filter((r) => !existing.has(r.date));
  console.log(
    `[plan] ${spec.indicatorId}: 待插=${fresh.length}（已存在 ${rows.length - fresh.length} 跳过）`
  );
  if (DRY) continue;
  db.exec('BEGIN');
  try {
    let n = 0;
    for (const r of fresh) {
      ins.run(
        spec.indicatorId,
        ENTITY,
        r.date,
        r.date,
        r.date,
        r.value,
        SOURCE_ID,
        DATASET_ID,
        '',
        pubTime,
        VINTAGE_DATE,
        payloadId,
        QUALITY_SCORE,
        QUALITY_FLAGS,
        now.toISOString().slice(0, 19).replace('T', ' ')
      );
      n++;
    }
    db.exec('COMMIT');
    totalInserted += n;
    console.log(`[write] ${spec.indicatorId}: 插入 ${n} 行（INSERT OR IGNORE，幂等）`);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// ---------- 5. 回填后覆盖与抽查 ----------
if (!DRY) {
  for (const spec of INDICATORS) {
    const stat = db
      .prepare(
        `SELECT COUNT(*) n, MIN(as_of_date) mn, MAX(as_of_date) mx FROM ts_indicator_observations WHERE indicator_id=? AND entity_id=?`
      )
      .get(spec.indicatorId, ENTITY);
    console.log(`[after] ${spec.indicatorId}: COUNT=${stat.n} MIN=${stat.mn} MAX=${stat.mx}`);
  }
}
db.close();
console.log(DRY ? '[dry-run] 完成，未写库' : `[done] 共插入 ${totalInserted} 行`);