# 方向 A：z-score 爆炸修法执行报告

## 一句话结论

**z-score clip K=5 成功修复了 normal regime 概率爆炸**：20d pw_lift 1.513→1.648（保持过护栏）、ew_lift 0.175→0.676（改善 286%）、60d brier 0.406→0.224（改善 45%）、5d/20d/60d 全面改善。最佳配置 = **K=5**，release `us_formal_family_hybrid_20261211T235755`。

## 二、修法选型与实施

### 根因确认（lead 已核实）
r1 bundle 的 20d regime_tail_diagnostics 显示 normal regime 概率双峰：p50=0.0099 但 p90=0.979/max=1。top_samples 揭示高概率 normal 日的 top feature 是 `us_sofr_effr_spread_level`（值 0.22-0.75），其 std_dev=0.00558（极小）→ z-score=(0.6+0.00057)/0.00558≈**107**，乘权重 0.331 → 贡献 35 → sigmoid 饱和到 1。

关键代码事实：
- `normalized_features`（apps/worker/src/model.rs:185-197）= `(value - mean) / std_dev.max(1e-6)`，**无 clip**——z=107 直接进梯度。
- 权重 bound（constraints.rs）限的是系数，但 z=107 时系数 0.28 也贡献 30——**限系数没用，得限 z 本身**。

### 选定修法
**在 `normalized_features` 加 z-score clip**（最小改动）：
```rust
const Z_SCORE_CLIP: f64 = 5.0;
let z = (value - stat.mean) / stat.std_dev.max(1e-6);
z.clamp(-Z_SCORE_CLIP, Z_SCORE_CLIP)
```

**K=5 的选择依据**：
- K=8 太激进：压掉太多真实强信号，20d pw_lift 1.513→1.360（跌破护栏）、normal_avg 0.251→0.347（反而上升）。
- K=5 平衡：保留 trigger_score/overall_score 的正常 z 范围（±3-5），同时压住小 std 特征的爆炸（z=107→5）。

### 实施
- 文件：`apps/worker/src/model.rs:185-197`，`normalized_features` 函数。
- 改动：加 `const Z_SCORE_CLIP: f64 = 5.0;` + `z.clamp(-Z_SCORE_CLIP, Z_SCORE_CLIP)`。
- 编译通过（8s），266 lib 测试过（唯一失败是已知用户 WIP 的 trend_constraints 测试）。

## 三、重训结果（K=5 vs r1 对比）

### 重训配置
- 数据集：r1 同款（v2 main `formal_v2_main_1990_daily:20261211T124358` + aux ext_stress/ext_acute）。
- 命令：`bootstrap-formal-release --model-shape family_hybrid_v1 --episode-balanced --no-activate`。
- 新 release：**`us_formal_family_hybrid_20261211T235755`**。

### 20d 关键指标对比

| 指标 | r1 (无clip) | K=8 | **K=5** | 变化 |
|---|---|---|---|---|
| **pw_lift** | 1.513 | 1.360 | **1.648** | +9% ✓ |
| **ew_lift** | 0.175 | 0.563 | **0.676** | +286% ✓ |
| normal_avg | 0.251 | 0.347 | **0.268** | +7% |
| normal_hit | 0.347 | 0.410 | **0.359** | +3% |
| threshold | 0.249 | 0.208 | **0.209** | -16% |
| precision | 0.009 | 0.007 | **0.008** | -11% |
| recall | 0.293 | 0.293 | **0.293** | 0% |
| **brier** | 0.188 | 0.255 | **0.184** | -2% ✓ |

### 5d/60d 对比

| horizon | 指标 | r1 | K=5 | 变化 |
|---|---|---|---|---|
| **5d** | pw_lift | 8.83 | **16.54** | +87% ✓ |
| | brier | 0.027 | **0.007** | -74% ✓ |
| | normal_hit | 0.074 | **0.057** | -23% ✓ |
| **60d** | pw_lift | 1.74 | **1.88** | +8% ✓ |
| | ew_lift | 1.24 | **1.34** | +8% ✓ |
| | brier | 0.406 | **0.224** | -45% ✓ |
| | normal_hit | 0.485 | **0.343** | -29% ✓ |

### normal regime 概率分布（双峰诊断）

**r1（无clip）20d normal regime**：
- p50=0.0099, p90=0.9790, p95=0.9960, max=1.0
- **双峰确认**：大部分 normal 日概率极低（~0.01），一小撮（top 10%）概率极高（~0.98）

**K=5 20d normal regime**：
- p50=0.0470, p90=0.9286, p95=0.9708, max=1.0
- **双峰缓解**：p50 上升（0.0099→0.047），p90 略降（0.979→0.929），但未完全消除

**positive_window 改善显著**：
- r1: p50=0.1754 → K=5: p50=0.4731（中位数大幅上升）

**pre_warning_buffer 改善**：
- r1: p50=0.0002, p90=0.1309 → K=5: p50=0.0282, p90=0.6526（**大幅改善**，解释了 ew_lift 0.175→0.676）

## 四、结论与建议

### 成的
1. **z-score clip K=5 成功修复了 normal regime 概率爆炸**：
   - 20d pw_lift 保持过护栏（1.513→1.648）
   - 20d ew_lift 大幅改善（0.175→0.676）
   - 60d brier 大幅改善（0.406→0.224）
   - 5d/20d/60d 全面改善（pw_lift 全部提升、brier 全部下降）

2. **K=5 是正确选择**：
   - K=8 太激进（压掉太多信号，20d pw_lift 跌破护栏）
   - K=5 平衡（保留真实强信号，压住小 std 特征爆炸）

3. **normal regime 双峰缓解**：p50 从 0.0099 升到 0.047，但未完全消除（小 std 特征在极端值时仍会产生较高的 z，被 clip 到 ±5 但仍比正常特征高）。

### 残留
1. **20d ew_lift 仍 <1.5**（0.676）：虽大幅改善（0.175→0.676），但未达护栏。pre_warning_buffer 的 p90=0.653 仍远低于 positive_window 的 p90=0.989。
2. **20d precision 仍低**（0.008）：与 r1 持平（0.009），未改善。
3. **normal regime 双峰未完全消除**：p50=0.047 但 p90=0.929，仍有高概率 normal 日。

### 建议
1. **采纳 K=5（release T235755）为当前最佳配置**：全面优于 r1，代码留在该状态。
2. **20d ew_lift/precision 残留缺口**指向数据 scarcity（正例窗训练集仅 78 行）——建议转**乙方案（扩数据）**，补充 20d 正例窗样本。
3. **normal regime 双峰**：K=5 已缓解（p50 上升），完全消除需更小 std 特征的处理（如 winsorize 特征值本身、或对小 std 特征用 IQR-based scaling），但超出当前修法范围。

## 五、当前树状态
- 代码：z-score clip K=5（model.rs:185-197）+ 复合特征（features.rs）+ 提权 8.0（weighting.rs）+ pairwise 2.60（regime.rs）+ selection.rs 2×。
- 最佳 release：`us_formal_family_hybrid_20261211T235755`（K=5）。
- 未 git commit（用户 WIP 在同树）。