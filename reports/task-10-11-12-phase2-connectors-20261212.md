# Task-10/11/12（路 B，阶段 2）：三个新数据源 connector + 指标 seed + 采集入库

日期：2026-12-12 ｜ 执行：agent-14 ｜ 状态：完成（三个 connector 全部落地并入库；一处文献口径出入已查明，见 §5.2）

## 1. 定位

三个系统真空白一次补齐：

| 任务 | 数据源 | 填补维度 |
|---|---|---|
| task-10 | Yahoo `^MOVE`（ICE BofA MOVE，"债市 VIX"） | 国债隐含波动率（系统原本只有股票 VIX） |
| task-11 | US Treasury FiscalData `auctions_query`（+ FRED CMT 代理算尾差） | 拍卖 bid-to-cover / tail = 连续弱拍卖（抵押品信心）信号 |
| task-12 | Yahoo KBE/KRE/XLF + SPY | 银行股/金融板块相对大盘的市场定价维度 |

约束遵守：未动 `crates/domain/`（路 A 拥有）；未 git commit；共享 sqlite
（`data/fc-local.sqlite`）与路 A 并行写，靠 `busy_timeout=30s` + 小事务（每 chunk 一事务）避免锁冲突。

## 2. 代码改动清单

### 2.1 新 connector（crates/ingestion，我拥有）

| 文件 | 内容 |
|---|---|
| `crates/ingestion/src/connectors/yahoo.rs` | **新**。`YahooChartConnector`：Yahoo v8 chart API 共用基础设施，task-10（^MOVE）与 task-12（KBE/KRE/XLF/SPY）共用，不重复造轮子。浏览器 UA；**不设 no_proxy**，走环境 HTTPS_PROXY/HTTP_PROXY（大陆直连 403）；reqwest 失败或 403 时 curl 走代理 fallback（浏览器 UA）。null close 日**显式跳过 + warning，不填 0**（schema `value REAL NOT NULL`，缺口即缺失标记）。单位：`^` 开头 = index，其余 = usd。5 个单元测试。 |
| `crates/ingestion/src/connectors/treasury_auction.rs` | **新**。`TreasuryAuctionConnector`：FiscalData `auctions_query`（免 key，`filter=auction_date:gte:<start>` + `sort=auction_date`，100 行/页分页，**越界页返回 404 视为耗尽**而非错误；实测 `page[limit]` 被服务端钳制为 100）。`record_date≠auction_date`，一律用 `auction_date`。两个指标：`BID_TO_COVER_RATIO`（同日多场拍卖取均值 + warning）与 `TAIL_BP`（见 §3.2）。合理性校验：high_yield ∈ (−3, 20)（保留 1980-81 的 ~15-16% 与 2011-21 负利率真实记录，剔除 26% 类 junk）；\|tail\|>50bp 视为 high_yield 异常行跳过（真实尾差分布 30-50bp 区间为空档），>30bp 打 `treasury_auction_tail_extreme` 旗。5 个单元测试。TAAPS 字段改名映射层：`parse_fiscaldata_number` 处注释预留（未加 alias，当前字段名未变）。 |
| `crates/ingestion/src/http_client.rs` | 新增 `proxy_from_env()` 与 `curl_get_text_via_proxy()`（可指定代理 + 自定义 UA，供 Yahoo 用）。 |
| `crates/ingestion/src/connectors/mod.rs` | 注册 `yahoo`、`treasury_auction`（导出含 `AUCTION_BID_TO_COVER_CODE`/`AUCTION_TAIL_CODE`）。 |

注：未采用 `finance-query` v3.4.0 crate——自写 connector 与现有 `Connector` trait/seed/backfill 管线完全同构，引 crate 反而多一层类型映射。

### 2.2 指标 seed + 元数据（crates/storage，我拥有）

| 文件 | 内容 |
|---|---|
| `crates/storage/src/sqlite.rs` | 新增 `YAHOO_CHART_DATASET_ID="yahoo_chart_daily"`、`TREASURY_AUCTION_DATASET_ID="treasury_auction_results"`；`SqliteConnectOptions` 加 `busy_timeout(30s)`（共享库并发写）。 |
| `crates/storage/src/lib.rs` | pub use 导出两个新常量。 |
| `crates/storage/src/sqlite/seeds.rs` / `seeds/indicator_catalog.rs` | 新增 `YahooIndicatorSeed`、`TreasuryAuctionIndicatorSeed` 结构（参照 BojIndicatorSeed 带 external_code 模式——两者都有外部代码，非 gdelt/kaggle 无码模式）。 |
| `crates/storage/src/sqlite/seeds/indicator_catalog/yahoo.rs` | **新**：5 指标 seed（见 §3.1）。 |
| `crates/storage/src/sqlite/seeds/indicator_catalog/treasury_auction.rs` | **新**：2 指标 seed。 |
| `crates/storage/src/sqlite/metadata/catalog.rs` | `seed_indicator_catalog` 循环 upsert 两组指标 + `upsert_external_mapping`（yahoo / treasury_auction）。 |
| `crates/storage/src/sqlite/metadata/catalog/seeds.rs` | `metadata_sources` 7→9：新增 `yahoo`（market_data_aggregator，review_required，production_allowed=1）与 `treasury_auction`（government_timeseries，public_official）；`metadata_datasets` 9→11：`yahoo_chart_daily`、`treasury_auction_results`。 |
| `crates/storage/src/sqlite/metadata/mappings.rs` | 新增 `load_yahoo_mappings` / `load_treasury_auction_mappings`。 |

### 2.3 backfill 命令（apps/worker）

- `dispatch.rs`：新增 `backfill yahoo`、`backfill treasury-auction` 源。
- `market.rs`：`backfill_yahoo_with_options`（默认 chunk 3650 天）、`backfill_treasury_auction_with_options`（默认 chunk 1826 天），复用 `backfill_mappings`（run 记录、watermark、raw payload 落盘 lineage 全继承）。
- `commands/mod.rs`：help 文案加两条。

### 2.4 其他

- `scripts/task-10-11-12-verify.mjs`（新）：node:sqlite 只读验证脚本（行数/范围/抽查/元数据接线）。
- `.gitignore`：加 `target-agent14/`（路 A 进程锁住 `target/debug/fc-worker.exe` 期间用的独立构建目录）。

## 3. 指标与采集结果

### 3.1 新指标（7 个，均 daily / entity=us）

| indicator_id | 源 | 维度 | 单位 | 方向 | tier |
|---|---|---|---|---|---|
| `us_rates_move_index` | yahoo `^MOVE` | market_stress | index | higher_is_riskier | extended |
| `us_market_kbe_close` | yahoo `KBE` | banking_system | usd | two_sided | extended |
| `us_market_kre_close` | yahoo `KRE` | banking_system | usd | two_sided | extended |
| `us_market_xlf_close` | yahoo `XLF` | market_stress | usd | two_sided | extended |
| `us_market_spy_close` | yahoo `SPY` | market_stress | usd | two_sided | extended |
| `us_auction_bid_to_cover` | treasury_auction `BID_TO_COVER_RATIO` | banking_system | ratio | lower_is_riskier | core |
| `us_auction_tail_bp` | treasury_auction `TAIL_BP` | banking_system | bp | higher_is_riskier | extended |

### 3.2 尾差口径（task-11 设计决策）

`tail_bp = (high_yield − when_issued_CMT 代理) × 100`：
- 仅 2/5/10/30-Year 的 Note/Bond（`security_term` 精确映射 DGS2/DGS5/DGS10/DGS30）；Bill/FRN/TIPS/其他 tenor 无 CMT 代理，跳过。
- CMT 代理 = 拍卖日当天或之前最近一个有效 FRED CMT 值（staleness ≤ 10 天），非官方 when-issued 收益率——description/seed 已写明。
- CMT csv 与拍卖页一起封入 raw payload（`data/raw/treasury_auction/...`），lineage 可复算。
- 合理性：FiscalData 个别 `high_yield` 记录异常（与 CMT 差 200-320bp 的 junk 行，如 1997-01-29 10Y hiy=3.449 vs DGS10=6.63、2023-04-20 5Y hiy=1.32 vs DGS5=3.63）。真实尾差分布在 30-50bp 处有干净空档，故 \|tail\|>50bp 判为异常行跳过；一次性清理脚本删除已入库的 102 行 junk。

### 3.3 入库行数与范围（`scripts/task-10-11-12-verify.mjs` 输出）

| 指标 | 行数 | 范围 |
|---|---|---|
| us_rates_move_index | 5,955 | 2002-11-12 .. 2026-12-11 |
| us_market_kbe_close | 5,301 | 2005-11-15 .. 2026-12-11 |
| us_market_kre_close | 5,151 | 2006-06-22 .. 2026-12-11 |
| us_market_xlf_close | 7,036 | 1998-12-22 .. 2026-12-11 |
| us_market_spy_close | 8,526 | 1993-01-29 .. 2026-12-11 |
| us_auction_bid_to_cover | 4,261 | 1994-09-28 .. 2026-10-15 |
| us_auction_tail_bp | 1,208 | 1979-10-31 .. 2026-09-23 |

- MOVE null 日 = 29+68+7 = **104 天（1.72%）**，与阶段 0 一致，全部显式跳过（库内 value=0 的行数 = 0）。
- bid-to-cover 1994-09 前无数据是**源侧限制**（FiscalData 该字段 1994-09 前为 null，实测 1980/1985/1990 抽查均为 null），非采集 bug。
- 拍卖总量与阶段 0 的 6367 不同：FiscalData 当前 `total-count=11154`（全证券类型），其中含大量 Bill；Note/Bond 尾部指标覆盖见上。

## 4. 验证（抽查值）

- **MOVE**：2008-10-10 = 264.60 ✓（文献 264.6）；2020-03-09 = 163.70 ✓（文献 163.7）；2023-03-16 = 167.96（见 §5.2 口径说明）。
- **拍卖尾差**：过滤后年度均值 2008 = +2.59bp（n=29）、2020 = −0.03bp（n=27）、2023 = +1.44bp（n=30），extreme（>30bp）= 0；GFC/SVB 窗口内尾差转正（弱拍卖方向正确）。抽查 2008-10-28 2Y：−5.0bp（hiy 1.60 vs 当日 DGS2 1.65，FRED 实值核对无误）。
- **bid-to-cover**：2008-10-28 = 2.635（当日 2Y note + bill 均值）；全序列 min 1.11 / max 10.72（2015-09-29 4 周票 reopening，季末需求，源端真实值）。
- **银行股**：2023-03（2/28→3/31）KRE −28.75% vs SPY +3.31% → **相对 −32.07pp**（阶段 0 预期 ~−35pp，方向与量级一致；差异来自窗口定义，阶段 0 或为 3/10 SVB 挤兑起算）。
- 测试：fc-ingestion 48 passed（含新 connector 10 个）、fc-storage 14 passed。`cargo check -p fc-ingestion -p fc-storage -p fc-worker` 零错误零警告。

## 5. 卡点与诚实记录

1. **fc-worker.exe 被锁**（路 A 进程占用 target/debug）：改用 `CARGO_TARGET_DIR=target-agent14` 独立构建，已加 .gitignore。
2. **KBE/KRE 早于成立日的区间 Yahoo 返回 400**（1993-2002 段）：非 bug，ETF 尚未成立；用 `--start 2005-01-01` 补跑解决。后续 refresh 若从 1993 起跑会复现该 chunk 失败，建议 refresh 用 2005 起点或对 400 容忍。
3. **MOVE 2023-03-16 文献值 198.71 vs 入库 167.96**：查明 198.71 是**盘中/最高报价**而非日收盘——[CNBC](https://www.cnbc.com/quotes/.MOVE) 显示 .MOVE 五年高点 198.71 @ 03-15-23，[TradingView](https://in-beta.tradingview.com/symbols/TVC-MOVE/) 称 "highest quote on Mar 16, 2023 — 198.7080"，[DRW 3 月月报](https://www.drw.com/etf-flow-reports/2023mar) "hit a high at 198.71"；而日收盘序列峰值 173.59 @ 3/13 与 [Diamond Hill](https://www.diamond-hill.com/sitefiles/live/documents/insights/FixedIncomePersp/A-540/2304_Fixed_Income_Monthly_Commentary.pdf)（"peaked the Monday following the collapse"）及 HKEJ（"飙至173.5"）一致。Yahoo 日收盘口径与 264.6/163.7 两个抽查点精确吻合，故入库以 Yahoo 日收盘为准；阶段 0 的 198.71@2023-03-16 预期混淆了 high 与 close。**另**：Yahoo 3/14 与 3/15 两行 close 完全相同（169.64999389648438），疑似 Yahoo 该周数据 glitch，已标记待观察。
4. **FiscalData high_yield junk 行**：~102 行（\|tail\|>50bp）已按 §3.2 规则过滤并清理；规则基于 30-50bp 空档的分布证据。
5. **FiscalData 分页**：`page[limit]` 服务端钳制 100，越界页码返回 404（已按"耗尽"处理）。
6. 已知无关失败 `forward_crisis_raw_trend_family_caps_apply_on_supported_horizons`（用户 WIP）未触碰；未跑全量 worker 测试套件（路 A 在 domain 上有 WIP）。
7. 阶段 2 的特征 spec 接线（crates/domain）按要求延后到路 A 完成后。

## 6. 复跑命令

```powershell
# Yahoo（需代理）
$env:HTTPS_PROXY="http://127.0.0.1:7897"; $env:HTTP_PROXY="http://127.0.0.1:7897"
cargo run -p fc-worker -- backfill yahoo --start 2005-01-01 --end <today>   # 全 5 指标；SPY 可单独 --start 1993-01-01
# 拍卖（直连）
cargo run -p fc-worker -- backfill treasury-auction --start 1979-10-01 --end <today>
# 验证
node scripts/task-10-11-12-verify.mjs
```