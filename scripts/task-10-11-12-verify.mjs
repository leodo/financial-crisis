// Verification for task-10/11/12 connectors (Yahoo MOVE + bank ETFs, Treasury auctions).
// Read-only via node:sqlite. Usage: node scripts/task-10-11-12-verify.mjs
import { DatabaseSync } from "node:sqlite";

const dbPath = process.env.FC_SQLITE_PATH ?? "data/fc-local.sqlite";
const db = new DatabaseSync(dbPath, { readOnly: true });

const indicators = [
  "us_rates_move_index",
  "us_market_kbe_close",
  "us_market_kre_close",
  "us_market_xlf_close",
  "us_market_spy_close",
  "us_auction_bid_to_cover",
  "us_auction_tail_bp",
];

console.log(`== row counts / ranges for ${dbPath} ==`);
const summary = [];
for (const id of indicators) {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n, MIN(as_of_date) AS min_d, MAX(as_of_date) AS max_d,
              SUM(CASE WHEN quality_flags_json LIKE '%tail_vs_cmt_proxy%' THEN 1 ELSE 0 END) AS tail_flagged
       FROM ts_indicator_observations WHERE indicator_id = ?`,
    )
    .get(id);
  summary.push({ indicator_id: id, ...row });
  console.log(
    `${id.padEnd(28)} rows=${String(row.n).padStart(6)}  range=[${row.min_d} .. ${row.max_d}]`,
  );
}

console.log("\n== MOVE spot checks (expected ~264.6 / ~163.7 / ~198.71) ==");
for (const [date, expected] of [
  ["2008-10-10", 264.6],
  ["2020-03-09", 163.7],
  ["2023-03-16", 198.71],
]) {
  const row = db
    .prepare(
      `SELECT as_of_date, value FROM ts_indicator_observations
       WHERE indicator_id = 'us_rates_move_index' AND as_of_date <= ?
       ORDER BY as_of_date DESC LIMIT 1`,
    )
    .get(date);
  const diff = row ? Math.abs(row.value - expected) : null;
  console.log(
    `${date}: expected ~${expected}, stored ${row ? `${row.value} @ ${row.as_of_date}` : "MISSING"} (|diff|=${diff?.toFixed(2) ?? "n/a"})`,
  );
}

console.log("\n== MOVE null-day marker check ==");
const nullFlagRows = db
  .prepare(
    `SELECT COUNT(*) AS n FROM ts_indicator_observations
     WHERE indicator_id = 'us_rates_move_index' AND value = 0`,
  )
  .get();
console.log(`MOVE rows with value exactly 0 (should be 0): ${nullFlagRows.n}`);

console.log("\n== auction bid-to-cover spot (2008-10-28 2Y note auction) ==");
const btc = db
  .prepare(
    `SELECT as_of_date, value, unit, quality_flags_json FROM ts_indicator_observations
     WHERE indicator_id = 'us_auction_bid_to_cover' AND as_of_date BETWEEN '2008-10-27' AND '2008-10-29'`,
  )
  .all();
for (const row of btc) console.log(JSON.stringify(row));

console.log("\n== auction tail spot (2008-10-28, expect ~large positive tail) ==");
const tail = db
  .prepare(
    `SELECT as_of_date, value, unit, quality_flags_json FROM ts_indicator_observations
     WHERE indicator_id = 'us_auction_tail_bp' AND as_of_date BETWEEN '2008-10-27' AND '2008-10-29'`,
  )
  .all();
for (const row of tail) console.log(JSON.stringify(row));

console.log("\n== tail distribution sanity (share |tail|>50bp, mean by year 2008/2020/2023) ==");
const tailStats = db
  .prepare(
    `SELECT substr(as_of_date,1,4) AS yr, COUNT(*) AS n,
            AVG(value) AS mean_bp,
            SUM(CASE WHEN ABS(value) > 50 THEN 1 ELSE 0 END) AS extreme_n
     FROM ts_indicator_observations
     WHERE indicator_id = 'us_auction_tail_bp' AND substr(as_of_date,1,4) IN ('2008','2020','2023')
     GROUP BY yr ORDER BY yr`,
  )
  .all();
for (const row of tailStats) console.log(JSON.stringify(row));

console.log("\n== KRE vs SPY March 2023 relative performance ==");
function closeOnOrBefore(id, date) {
  return db
    .prepare(
      `SELECT as_of_date, value FROM ts_indicator_observations
       WHERE indicator_id = ? AND as_of_date <= ? ORDER BY as_of_date DESC LIMIT 1`,
    )
    .get(id, date);
}
const febEnd = { KRE: closeOnOrBefore("us_market_kre_close", "2023-02-28"), SPY: closeOnOrBefore("us_market_spy_close", "2023-02-28") };
const marEnd = { KRE: closeOnOrBefore("us_market_kre_close", "2023-03-31"), SPY: closeOnOrBefore("us_market_spy_close", "2023-03-31") };
if (febEnd.KRE && febEnd.SPY && marEnd.KRE && marEnd.SPY) {
  const kreRet = (marEnd.KRE.value / febEnd.KRE.value - 1) * 100;
  const spyRet = (marEnd.SPY.value / febEnd.SPY.value - 1) * 100;
  console.log(
    `KRE ${febEnd.KRE.as_of_date}=${febEnd.KRE.value} -> ${marEnd.KRE.as_of_date}=${marEnd.KRE.value} (${kreRet.toFixed(2)}%)`,
  );
  console.log(
    `SPY ${febEnd.SPY.as_of_date}=${febEnd.SPY.value} -> ${marEnd.SPY.as_of_date}=${marEnd.SPY.value} (${spyRet.toFixed(2)}%)`,
  );
  console.log(`KRE - SPY = ${(kreRet - spyRet).toFixed(2)} pp (stage-0 expected ~ -35 pp)`);
} else {
  console.log("MISSING rows for March 2023 comparison");
}

console.log("\n== metadata wiring check ==");
const sources = db
  .prepare(`SELECT source_id, display_name FROM metadata_sources WHERE source_id IN ('yahoo','treasury_auction')`)
  .all();
console.log(JSON.stringify(sources));
const datasets = db
  .prepare(`SELECT dataset_id, source_id FROM metadata_datasets WHERE source_id IN ('yahoo','treasury_auction')`)
  .all();
console.log(JSON.stringify(datasets));
const mappings = db
  .prepare(
    `SELECT indicator_id, source_id, dataset_id, external_code FROM metadata_external_indicator_mappings
     WHERE source_id IN ('yahoo','treasury_auction') ORDER BY source_id, indicator_id`,
  )
  .all();
for (const row of mappings) console.log(JSON.stringify(row));

db.close();