// 一次性回填脚本：us_credit_high_yield_oas (FRED BAMLH0A0HYM2) 1996→2023-05 历史
// 来源：web.archive.org 对 fredgraph.csv?id=BAMLH0A0HYM2 的 2025-11-04 快照
// （该快照抓取于 2026-04 FRED 3 年截断生效之前，含 1996-12-31 → 2025-11-03 完整序列）
// ALFRED 路线已验证不可行：该序列 First Vintage = 2023-12-11，无更早观测。
//
// 用法：node tmp/hy-oas-wayback-backfill.mjs [--dry-run]
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { waFetch } from './fc-wa.mjs';

const SERIES = 'BAMLH0A0HYM2';
const INDICATOR = 'us_credit_high_yield_oas';
const ENTITY = 'us';
const CUTOFF = '2023-05-30';           // 只插 as_of_date < CUTOFF
const SNAP_TS = '20251104204105';       // wayback 快照时间戳（= vintage 日期 2025-11-04）
const VINTAGE_DATE = '2025-11-04';
const SNAPSHOT_URL = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${SERIES}`;
const CACHE = `tmp/wa-${SNAP_TS}.csv`;
const DRY = process.argv.includes('--dry-run');

// ---------- 1. 获取快照 CSV（缓存优先，失败重试 3 次） ----------
let csv;
if (existsSync(CACHE)) {
  csv = readFileSync(CACHE, 'utf8');
  console.log(`[fetch] 使用缓存 ${CACHE} (${csv.length} bytes)`);
} else {
  for (let i = 1; i <= 3; i++) {
    try {
      const r = await waFetch(`/web/${SNAP_TS}id_/${SNAPSHOT_URL}`);
      if (r.status !== 200) throw new Error(`status ${r.status}`);
      csv = r.body;
      writeFileSync(CACHE, csv);
      console.log(`[fetch] wayback 快照 ${SNAP_TS} ok (${csv.length} bytes)`);
      break;
    } catch (e) {
      console.log(`[fetch] 第 ${i} 次失败: ${e.message}`);
      if (i === 3) throw e;
      await new Promise(r => setTimeout(r, 3000));
    }
  }
}

// ---------- 2. 解析 CSV ----------
const all = [];
for (const line of csv.split('\n')) {
  const m = line.trim().match(/^(\d{4}-\d{2}-\d{2}),\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) continue;
  all.push({ date: m[1], value: Number(m[2]) });
}
all.sort((a, b) => a.date.localeCompare(b.date));
const toInsert = all.filter(r => r.date < CUTOFF);

// 快照完整性体检
const maxRow = all.reduce((a, b) => (b.value > a.value ? b : a), all[0]);
console.log(`[snapshot] 总数据行=${all.length} 范围=${all[0].date}..${all[all.length - 1].date}`);
console.log(`[snapshot] 峰值=${maxRow.value} @ ${maxRow.date}（2008 金融危机应约 21 附近）`);
const mar2020 = all.filter(r => r.date >= '2020-03-01' && r.date <= '2020-03-31');
if (mar2020.length) {
  const m = mar2020.reduce((a, b) => (b.value > a.value ? b : a), mar2020[0]);
  console.log(`[snapshot] 2020-03 峰值=${m.value} @ ${m.date}`);
}
console.log(`[plan] 待插（as_of_date < ${CUTOFF}）=${toInsert.length} 行，范围=${toInsert[0]?.date}..${toInsert[toInsert.length - 1]?.date}`);
if (!toInsert.length) { console.log('无事可做'); process.exit(0); }

// ---------- 3. 打开数据库 ----------
let db;
try { db = new DatabaseSync('data/fc-local.sqlite', { busyTimeout: 15000 }); }
catch { db = new DatabaseSync('data/fc-local.sqlite'); }

// 3a. 与现有库做重叠期一致性抽查（快照 2023-05-30..2025-11-03 段 vs 库内现值）
const dbOverlap = db.prepare(
  `SELECT as_of_date, value FROM ts_indicator_observations WHERE indicator_id=? AND entity_id=? AND as_of_date>=?`
).all(INDICATOR, ENTITY, CUTOFF);
const dbMap = new Map(dbOverlap.map(r => [r.as_of_date, r.value]));
let diffs = 0, maxDiff = 0, overlapN = 0;
for (const r of all) {
  if (r.date >= CUTOFF && dbMap.has(r.date)) {
    overlapN++;
    const d = Math.abs(r.value - dbMap.get(r.date));
    if (d > 1e-9) { diffs++; maxDiff = Math.max(maxDiff, d); }
  }
}
console.log(`[check] 重叠期(${CUTOFF}..快照末) 库内行=${dbOverlap.length} 可比=${overlapN} 不一致=${diffs} 最大差=${maxDiff.toFixed(4)}`);

// 3b. 库内已存在的 as_of_date（幂等：只插不存在的）
const existing = new Set(
  db.prepare(`SELECT as_of_date FROM ts_indicator_observations WHERE indicator_id=? AND entity_id=?`)
    .all(INDICATOR, ENTITY).map(r => r.as_of_date)
);
const fresh = toInsert.filter(r => !existing.has(r.date));
console.log(`[plan] 幂等过滤后待插=${fresh.length}（已存在 ${toInsert.length - fresh.length} 跳过）`);
if (!fresh.length) { console.log('无事可做（全部已存在）'); db.close(); process.exit(0); }

// ---------- 4. lineage：raw_responses 一行 + 原始文件落盘 ----------
const now = new Date();
const pad = (n, w = 2) => String(n).padStart(w, '0');
const pubTime = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}T${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}.${pad(now.getUTCMilliseconds(), 3)}000000+00:00`;
const createdAt = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}`;
const contentHash = createHash('sha256').update(csv).digest('hex').slice(0, 16);
const waybackUrl = `https://web.archive.org/web/${SNAP_TS}/${SNAPSHOT_URL}`;
// 幂等：同内容+同 URL 的 raw_responses 已存在则复用其 id
const prevPayload = db.prepare(`SELECT raw_payload_id FROM raw_responses WHERE response_hash=? AND request_url=?`).get(contentHash, waybackUrl);
const payloadId = prevPayload ? prevPayload.raw_payload_id : randomUUID();
const rawDir = `data/raw/fred/${SERIES}/2026`;
const rawPath = `${rawDir}/${contentHash}.csv`;
if (!existsSync(rawPath)) {
  mkdirSync(rawDir, { recursive: true });
  writeFileSync(rawPath, csv);
  console.log(`[lineage] 原始快照已存 ${rawPath}`);
} else {
  console.log(`[lineage] 原始文件已存在 ${rawPath}（不覆盖）`);
}
const reqHash = createHash('sha256').update(SNAPSHOT_URL).digest('hex').slice(0, 16);
const hasPayload = db.prepare(`SELECT 1 FROM raw_responses WHERE raw_payload_id=?`).get(payloadId);
if (!hasPayload) {
  db.prepare(
    `INSERT INTO raw_responses (raw_payload_id, run_id, source_id, dataset_id, request_url, request_params_hash, response_hash, content_type, content_length, raw_file_path, fetched_at)
     VALUES (?, NULL, 'fred', 'fred_series_observations', ?, ?, ?, 'application/csv', ?, ?, ?)`
  ).run(payloadId, `https://web.archive.org/web/${SNAP_TS}/${SNAPSHOT_URL}`, reqHash, contentHash, csv.length, rawPath, pubTime);
  console.log(`[lineage] raw_responses 已插入 ${payloadId}`);
}

// ---------- 5. 插入观测行（照抄现有行口径） ----------
const flags = JSON.stringify(['fred_graph_csv_no_vintage', 'wayback_snapshot_backfill']);
const ins = db.prepare(
  `INSERT OR IGNORE INTO ts_indicator_observations
   (indicator_id, entity_id, as_of_date, period_start, period_end, frequency, value, unit, currency,
    source_id, dataset_id, revision_time, publication_time, vintage_date, raw_payload_id, quality_score, quality_flags_json, created_at)
   VALUES (?, ?, ?, ?, ?, 'daily', ?, 'source_unit', NULL, 'fred', 'fred_series_observations', ?, ?, ?, ?, 92, ?, ?)`
);
function writeAll() {
  db.exec('BEGIN');
  try {
    let n = 0;
    for (const r of fresh) {
      ins.run(INDICATOR, ENTITY, r.date, r.date, r.date, r.value, VINTAGE_DATE, pubTime, VINTAGE_DATE, payloadId, flags, createdAt);
      n++;
    }
    db.exec('COMMIT');
    return n;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
if (DRY) { console.log(`[dry-run] 将插入 ${fresh.length} 行，未写库`); }
else {
  let n;
  for (let i = 1; i <= 5; i++) {
    try { n = writeAll(); break; }
    catch (e) {
      if (/locked|busy/i.test(e.message) && i < 5) { console.log(`[write] locked，重试 ${i}`); await new Promise(r => setTimeout(r, 2000)); }
      else throw e;
    }
  }
  console.log(`[write] 插入 ${n} 行（INSERT OR IGNORE，幂等）`);
}

// ---------- 6. 回填后覆盖 ----------
const stat = db.prepare(
  `SELECT COUNT(*) n, MIN(as_of_date) mn, MAX(as_of_date) mx FROM ts_indicator_observations WHERE indicator_id=? AND entity_id=?`
).get(INDICATOR, ENTITY);
console.log(`[after] COUNT=${stat.n} MIN=${stat.mn} MAX=${stat.mx}`);
db.close();