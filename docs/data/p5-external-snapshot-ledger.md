# P5 外部数据快照台账

状态：`Active`
最后更新：2026-12-13
上游：[`scripts/p5-fetch-external.py`](../../scripts/p5-fetch-external.py)
下游：[`scripts/p5-feasibility.py`](../../scripts/p5-feasibility.py)、[`scripts/p5-cross-section.py`](../../scripts/p5-cross-section.py)、[`scripts/p5-cohort.py`](../../scripts/p5-cohort.py)
结论层：[`docs/research/crisis-warning-findings-ledger.md`](../research/crisis-warning-findings-ledger.md)

---

## 为什么有这份台账

跨国研究的所有数字都建立在这五个文件上。这些文件有**三处足以毁掉结论的口径陷阱**（见第 3 节），且其中一个源已失效（IMF 403）。没有台账，下一个人的第一件事就是重新踩一遍。

**硬规矩：任何脚本不得实时联网取数。** 研究只读 `data/external/p5/` 快照；要更新快照，单独跑取数脚本并更新本台账的「抓取时间」。

---

## 1. 文件清单

抓取时间：**2026-12-13 19:52–19:59**（`p5-fetch-external.py` 一次运行）

| 文件 | 来源 | 规模 | 覆盖 | 用在哪 |
|---|---|---|---|---|
| `bis_WS_CREDIT_GAP.csv` | `https://stats.bis.org/api/v1/data/BIS,WS_CREDIT_GAP,1.0/all?format=csv` | 1.17 MB | **44 个经济体**，季频；美国回溯到 1947-Q4，印度 1951 | 信贷缺口 / 信贷-GDP 水平 / 三年增速 |
| `bis_WS_SPP.csv` | `.../BIS,WS_SPP,1.0/all?format=csv` | 1.32 MB | 42 国，季频；意大利 1927 起 | 实际房价三年增速（**已判死，见 D6**） |
| `bis_WS_DSR.csv` | `.../BIS,WS_DSR,1.0/all?format=csv` | 0.51 MB | 32 国，**1999 年才开始** | 债务偿付率（**已弃用，见陷阱 T4**） |
| `wb_gfdd_oi19.json` | `https://api.worldbank.org/v2/country/all/indicator/GFDD.OI.19?format=json&per_page=20000&date=1970:2025` | 2.59 MB | 209 国，1970–2021（**数据源最后更新 2022-09-23**） | 事件标签（A1 口径，L-V 系统性银行危机） |
| `hbs_global_crisis_data.xlsx` | `https://www.hbs.edu/behavioral-finance-and-financial-stability/Documents/ChartData/MapCharts/20160923_global_crisis_data.xlsx` | 1.63 MB | Reinhart 纪年，1800–2016 | 事件交叉核对（89.5% 一致率） |
| `imf_lv_2025.pdf` / `imf_lv_2025.csv` | IMF WP/2026/094（Wayback 20260712100544 快照） | 2.34 MB / CSV | L-V 2026 更新，164 事件、1976–2023、**年级日期为主** | #029 终验的事件标签（见第 1.1 节） |

### 1.1 IMF L-V 2026 更新（2026-12-14 获取）

- **文献**：Laeven & Valencia, *Systemic Banking Crises Database: 1970-2025*, IMF WP/2026/094（2026-05-15 发布）。台账旧称「2025 版 wp2694」有误，正确编号是 **WP/2026/094**。
- **获取路径**：本机直连 imf.org 403；PDF 经 Wayback Machine 快照（时间戳 20260712100544）下载，大小与 IMF 官方 bundle manifest 的 `sizeBytes` 一致。
- **解析**：`tmp/extract_lv2025.py`（pypdf 全文导出）+ `tmp/parse_lv2025_a1.py`（Table A1 结构化）。**行数 164，与论文宣称的 164 个事件（含 3 个 borderline：Nicaragua 2018、Vietnam 2022、Sri Lanka 2023）完全一致。**
- **实测口径事实（引用前必读）**：
  1. **Table A1 的日期精度仍是年级**（全表 0 个月份标记）；月级日期只存在于 **Table A2 的政策响应子集**（如 "Sep-08"）。论文原话是 "dated yearly and, where possible, monthly"——**「月级目录」的预期要按子集口径理解**，#029 的月级锚定只能覆盖 Table A2 子集。
  2. 37 个不同起始年（1976–2023）；2008 一年 22 个（13.4%）——比 World Bank 快照的 29% 改善，但聚集仍在。
  3. **美国只有 1988、2007–2011 两段**——#025/#026 的裁定被 2026 版独立确认。
  4. 2023 年美国（SVB/Signature/First Republic）与瑞士（瑞信）被论文**明确判定不构成系统性银行危机**（流动性支持未过 5% 门槛、无重组财政成本）——项目原事件表里的「2023 银行危机」在 A1 口径下不成立，降级裁定再次被确认。
- **刷新**：本文件不会自动更新；IMF 不再发新版本前无需重取。

### 缺失的源

| 源 | 状态 | 影响 | 处置 |
|---|---|---|---|
| ~~IMF L-V 2025 版~~ **已获取（2026-12-14）** | 直连 `www.imf.org` 仍 403；改经 **Wayback 快照 `20260712100544`** 取得 PDF（2,340,704 字节，与 IMF bundle manifest 一致） | 见下方第 1.1 节 | `imf_lv_2025.pdf` + `imf_lv_2025.csv` 已落本目录 |
| `bis_WS_EER.csv`（有效汇率，月频 64 经济体） | 脚本 `SOURCES` 里有，但**本次落盘失败**（目录内无此文件） | 目前未被任何分析使用 | 需要时单独重取，取到后补进台账 |

---

## 2. 字段口径（决定取哪一列）

### BIS `WS_CREDIT_GAP`

| 字段 | 取值 | 含义 | 用法 |
|---|---|---|---|
| `BORROWERS_CTY` | ISO2（`US`、`GB`、`XM`=欧元区） | 借款国 | 需映射到 ISO3 与 World Bank 对齐（映射表在 `p5-cross-section.py` 的 `ISO2_TO_ISO3`） |
| `CG_DTYPE` | `A` | 信贷/GDP **比率水平**（未滤波） | 「杠杆高度」，#028 里 GFC 外失效 |
| | `C` | **信贷缺口**（HP 滤波偏离） | BIS 招牌指标 |
| | `B` | 其他口径 | 未使用 |
| `TIME_PERIOD` | `YYYY-QN` | 季频 | 参考时点统一取 Q4 |
| `UNIT_MEASURE` / `UNIT_MULT` | 百分比 / 百分点 | 已是百分点，**不需要再乘 100** | — |

### BIS `WS_SPP`（房价）

| 字段 | 取值 | 含义 |
|---|---|---|
| `VALUE` | `R` = 实际（剔除通胀）；`N` = 名义 | 研究只用 `R` |
| `UNIT_MEASURE` | **`628` = 指数**；`771` = 同比增速 | **必须锁定 628**（见陷阱 T1） |
| `COVERAGE` | 覆盖范围（如 `N` 全国） | 同国多值时要选全国口径 |

### World Bank `GFDD.OI.19`

- JSON 结构：`[meta, rows]`，`rows[i] = {countryiso3code, date, value}`。
- `value == 1` 表示该年该国处于系统性银行危机。
- `date` 是**年份字符串**，精度只有年 —— 这是 E3/M3/Q1 所有问题的根源。
- 元数据 `lastupdated = 2022-09-23`，即 2022 年后的危机不会被这份快照捕获。

---

## 3. 陷阱（踩过的，别再踩）

| # | 陷阱 | 症状 | 正确做法 |
|---|---|---|---|
| **T1** | BIS 房价同国并存**两套 `UNIT_MEASURE`**（628 指数 / 771 同比） | 混用后对指数取三年增速，得到丹麦 **+407.6%**、匈牙利 **−103.4%**；结论一度误判「房价有效」 | 取数时写死 `UNIT_MEASURE=628`；修正后回到 +57% / −4%，结论翻转为「房价不显著」 |
| **T2** | `CG_DTYPE` 混用 | 把「水平」当「缺口」，两者相关性高但危机排序不同 | 明确要哪一维；`A` 与 `C` 分开存 |
| **T3** | 参考时点取 `(y-1)-Q4` 但该国当月无数据 | 静默丢弃国家，样本从 44 掉到 30 而不报错 | 每次统计前后打印 `n`，与上一轮对比 |
| **T4** | 加偿债率（`WS_DSR`）会砍掉一半事件 | 1999 年起才有数据 → 事件从 44 个掉到 **14 个、2 个起始年**，独立事件数 = 1 | **不要把它放进主口径**；只在「特征完整度」敏感性分析里出现 |
| **T5** | 用 ISO2 直接对 World Bank 的 ISO3 | 全部匹配失败，静默得到 0 个正例 | 走 `ISO2_TO_ISO3` 映射；`XM`（欧元区）无 ISO3，必须显式排除 |
| **T6** | 用「事件年份」当参考时点 | 等于用危机当年的读数预测危机当年，信息泄漏 | 参考时点必须严格早于起点（当前用 `(y-1)-Q4`） |
| **T7** | 把 World Bank 的年度标记当「起始年」 | 实际是「该年处于危机」，持续多年的危机会有多个连续 1 | 用 `episodes_from_years()` 合并连续年份为一段，取第一年为起点 |

---

## 4. 刷新流程

```bash
# 1. 重取（会覆盖 data/external/p5/ 下同名文件）
python scripts/p5-fetch-external.py

# 2. 立刻重跑受影响的三个分析，确认读数变化
python scripts/p5-feasibility.py
python scripts/p5-cross-section.py
python scripts/p5-cohort.py

# 3. 读数若有变化：改本台账「抓取时间」+ 在 registry 记一条 + 更新结论总账第 1/3 节
```

**注意**：World Bank 的 `GFDD.OI.19` 自 2022-09 未更新，重取不会带来新事件。**若要让 2022 年后的危机进入样本，只能等新版本或改用 IMF 目录。**

---

## 5. 已知的数据侧限制（写给未来的人）

1. **年度精度是天花板**：World Bank 与 Reinhart 都只到年。任何「提前几个月」的结论在这份数据上都不可能成立（见结论总账 Q1）。
2. **聚集是结构性的**：56 个事件落在 21 个起始年，2008 年 16 个。这不是抓取失误，是全球金融危机的真实形状（E2）。
3. **BIS 面板有幸存者偏差**：只覆盖 44 个有统计能力的经济体，缺非洲、部分新兴市场。跨国结论不能外推到全球。
4. **快照不是 vintage**：`p5-*` 脚本用的是「今天下载的修订后数据」，不是当时可得的实时数据。对横截面研究可接受（历史季度值修订幅度小），对实时回测不可接受。
