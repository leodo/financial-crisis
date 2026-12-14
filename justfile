set shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command"]

# 默认入口：列出所有可用命令和说明。
default:
    @just --list

# 查看命令列表。第一次不知道怎么启动时，先运行 `just` 或 `just help`。
help:
    @just --list

# 一键启动本地开发环境：后台启动 Rust API 和 React Web 面板。
# 如果 data/fc-local.sqlite 已存在，API 默认读取本地 SQLite；否则退回 demo 数据。
dev:
    ./scripts/dev-start.ps1

# 一键启动并强制 API 使用本地 SQLite 数据。
# 适合已经执行过 `just db-init` / `just db-seed` / backfill 的场景。
dev-sqlite:
    $env:FC_DATA_MODE='sqlite'
    $env:FC_SQLITE_PATH='data/fc-local.sqlite'
    ./scripts/dev-start.ps1

# 查看一键启动的服务状态、PID、访问地址，以及当前 data mode / 最新观测 / USDJPY。
status:
    ./scripts/dev-status.ps1

# 针对 MVP 决策面板的运行时/渲染防回归检查；需要先启动 `just dev`。
# 默认要求 API 使用本地 SQLite，并校验 USDJPY、关键近端指标、reference-only 主结论口径和首页 DOM 文案。
mvp-regression:
    node ./scripts/mvp-runtime-regression-check.mjs

# 检查生成工件是否误入版本化目录。
# 已暂存的版本化 artifact 会让命令失败，除非先补充证据说明并设置 ALLOW_TRACKED_ARTIFACTS=1。
artifact-status:
    ./scripts/artifact-status.ps1

# 把关键研究文件复制到内容寻址的 retained-artifacts，并生成可版本化 manifest。
artifact-retain retention_id source_path reason:
    node ./scripts/artifact-retention.mjs retain --id {{retention_id}} --reason "{{reason}}" --file {{source_path}}

# 校验全部 retained object；同时报告原工作路径是否缺失或发生变化。
artifact-retained-verify:
    node ./scripts/artifact-retention.mjs verify --all

# 从 retained object 恢复某个 retention id 下缺失的原文件；不会覆盖内容不同的文件。
artifact-restore retention_id:
    node ./scripts/artifact-retention.mjs restore --id {{retention_id}}

# 盘点本地数据层、原始文件完整性和可清理的 smoke 数据库；默认只报告，不删除。
data-lifecycle-status:
    ./scripts/data-lifecycle-status.ps1

# 严格检查原始响应索引是否缺失文件；用于恢复、备份或正式复现前的确认。
data-lifecycle-status-strict:
    ./scripts/data-lifecycle-status.ps1 -FailOnRawGap

# 检查当前仓库最大的源码热点文件，并在你直接改到这些大文件时阻止继续提交。
# 如果这次修改本身就是拆分热点文件，可临时设置 `ALLOW_HOTSPOT_TOUCH=1` 后重跑，并在提交说明里写清原因。
hotspot-status:
    ./scripts/hotspot-status.ps1

# 从正在运行的本地 API 导出一份滚动审计报告，默认写到 reports/rolling-audit。
# 适合每次 refresh/backfill 后留存一份当前评估快照，便于复盘模型是否在“高压但未危机”的阶段过度频繁动作。
audit-report:
    cargo run -p fc-worker -- audit export-current

# 从正在运行的本地 API 生成一份每日健康摘要。
# 适合定时刷新后核对 as-of、关键数据日期、MVP 主判断、生产源降级和预算参考。
daily-health-report:
    node ./scripts/daily-health-report.mjs

# 生成每日健康摘要并写入 reports/daily-health，便于部署或无人值守刷新后留档。
daily-health-report-save:
    $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'; node ./scripts/daily-health-report.mjs --output "reports/daily-health/$timestamp.md"

# 一键部署验收：检查 API/Web、assessment、sources、数据模式、关键日期和生产源降级。
deploy-check:
    node ./scripts/deploy-check.mjs --fail-on-issues

# 保存部署验收报告，适合部署完成或定时刷新后留档。
deploy-check-save:
    $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'; node ./scripts/deploy-check.mjs --fail-on-issues --output "reports/deploy-check/$timestamp.md"

# 预览运维告警 payload，不发送外部 webhook/IM。
operational-alert-dry-run:
    node ./scripts/operational-alert.mjs --mode manual --status attention --message "manual dry-run" --dry-run

# 检查业务层风险阈值并输出提醒报告；默认只提醒，不自动交易。
risk-threshold-alert:
    node ./scripts/risk-threshold-alert.mjs

# 预览业务层风险阈值提醒 payload，不发送外部 webhook/IM。
risk-threshold-alert-dry-run:
    $env:FC_ALERT_ON_SUCCESS='1'; $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'; node ./scripts/risk-threshold-alert.mjs --dry-run --output "reports/risk-threshold/$timestamp.md"; Remove-Item Env:\FC_ALERT_ON_SUCCESS -ErrorAction SilentlyContinue

# 生成正式概率 active_default Go/No-Go 证据报告；只审计，不训练、不激活、不回滚。
formal-go-no-go:
    node ./scripts/formal-go-no-go-report.mjs

# 保存正式概率 Go/No-Go 证据报告，适合部署、候选评审或人工放行前留档。
formal-go-no-go-save:
    $timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'; node ./scripts/formal-go-no-go-report.mjs --output "reports/formal-go-no-go/$timestamp.md"

# 把 Go/No-Go 作为门禁运行；当前证据不足时返回非 0，适合人工放行前检查。
formal-go-no-go-gate:
    node ./scripts/formal-go-no-go-report.mjs --fail-on-no-go

# 查看本地 SQLite 中已经登记的 model release 列表。
# 适合检查当前有哪些候选版、激活版和历史版。
release-list:
    cargo run -p fc-worker -- research release list

# 汇总最近 candidate-screen 与 default release-review，快速回答“当前 active 之后有没有更适合切换的候选版”。
# 用法：`just release-triage us_formal_family_hybrid_20260606T112926`
release-triage baseline_release_id:
    node ./scripts/release-candidate-triage.mjs {{baseline_release_id}}

# 用“当前 active release”对比一个 candidate release，自动切换 API、以 strict_rebuild 方式重放历史、导出 review 报告，再恢复原 active。
# 默认导出到忽略目录 artifacts/research/release-review，避免实验副产物长期污染 Git 工作区。
# 用法：`just release-review us_formal_pit_20260531T160129`
release-review candidate_release_id:
    cargo run -p fc-worker -- research release review --candidate-release-id {{candidate_release_id}}

# 快速评审入口：不强制 strict_rebuild，只用 API 默认历史构建策略，适合 strict review 太慢时先判断候选方向。
# 这不是正式 Go/No-Go 证据，正式放行仍应使用 `just release-review`。
release-review-fast candidate_release_id:
    cargo run -p fc-worker -- research release review --candidate-release-id {{candidate_release_id}} --history-mode default --history-limit 5000

# 和 `release-review` 相同，但显式导出到版本化目录 reports/release-review。
# 只在需要把这次 review 作为仓库证据长期保留时使用。
release-review-tracked candidate_release_id:
    cargo run -p fc-worker -- research release review --candidate-release-id {{candidate_release_id}} --output-dir reports/release-review

# 用当前仓库自带的 heuristic bootstrap manifest 初始化一份 release，并激活到本地 API。
# 这不会把系统伪装成正式概率模型；它只是把 method metadata 从硬编码迁到 release registry。
release-bootstrap:
    cargo run -p fc-worker -- research release publish --manifest config/model-releases/us-heuristic-bootstrap.json --activate --reload-api

# 查看已经落库的 prediction snapshot 历史。
# 适合确认 SQLite 中是否已经生成了 release-backed 的评估轨迹。
snapshot-list:
    cargo run -p fc-worker -- research snapshot list --market-scope financial_system

# 导出 prediction snapshot 原始审计表，可选 --format csv。
# 默认输出 JSON 到终端，也可以追加 `--output-path reports/snapshots.json`。
snapshot-export:
    cargo run -p fc-worker -- research snapshot export --market-scope financial_system

# 导出用于 formal 概率研究流水线的特征+标签数据集。
# 适合先检查样本质量，再决定是否训练新的正式概率 release。
snapshot-dataset:
    cargo run -p fc-worker -- research snapshot dataset --market-scope financial_system --output-path reports/pipeline-dataset.json

# 从原始观测值生成 point-in-time feature snapshot，并写入 SQLite。
# 这是正式模型主线的第一步，不再依赖 prediction snapshot 反推特征。
feature-build:
    cargo run -p fc-worker -- research feature build --market-scope financial_system

# 基于 raw observations -> feature snapshots -> labels 构建 formal_v1 主数据集。
# 这一步会把 dataset manifest 和逐日样本一起写入 SQLite。
formal-dataset-build:
    cargo run -p fc-worker -- research dataset build-main --market-scope financial_system

# 构建 1990+ 的 protected stress / extension 数据集。
# 适合把 1990-1993、1994、2000-2001、2011 这些“高压但不等同主危机正例”的场景单独拉出来做 summary、审计和扩展训练。
formal-dataset-build-ext-stress:
    cargo run -p fc-worker -- research dataset build-main --market-scope financial_system --dataset-id formal_v1_ext_stress_1990_daily --label-version formal_label_v1_ext_stress

# 构建 1987 / 1998 急性冲击扩展数据集。
# 这套数据集允许使用更宽松的 proxy gate，不要求现代 VIX 完整覆盖，主要服务短窗研究与历史类比。
formal-dataset-build-ext-acute:
    cargo run -p fc-worker -- research dataset build-main --market-scope financial_system --dataset-id formal_v1_ext_acute_pre1990 --label-version formal_label_v1_ext_acute

# 按年度切块重建 long-history feature snapshots，再汇总生成一版 formal dataset。
# 适合第一次迁移到新的 PIT 口径，或者中途中断后继续续跑。
# 由于 feature build 现在会复用同版 snapshots，这个命令可重复执行，不会每次从头重算。
formal-rebuild-history:
    ./scripts/formal-rebuild-history.ps1

# 一键补齐 formal 主模型需要的免费历史数据，并重建一版长历史训练数据集。
# 当前会回填 FRED 主序列、DFF 作为联邦基金利率历史补丁、以及 BOJ money-market。
# 10Y-2Y 已通过 FRED 的 T10Y2Y 覆盖，因此这里不额外依赖 Treasury XML 长跑任务。
formal-history-backfill:
    cargo run -p fc-worker -- backfill fred --start 1990-01-01 --end 2026-05-31
    cargo run -p fc-worker -- backfill fred --start 1990-01-01 --end 2026-05-31 --indicator us_liquidity_effr --external-code DFF
    cargo run -p fc-worker -- backfill boj --dataset money-market --start 1990-01-01 --end 2026-05-31
    cargo run -p fc-worker -- research dataset build-main --market-scope financial_system --from 1990-01-01 --to 2026-05-31

# 查看已经写入 SQLite 的 formal dataset manifest。
formal-dataset-list:
    cargo run -p fc-worker -- research dataset list-main --market-scope financial_system

# 一键导出当前 main / ext_stress / ext_acute 三套 formal dataset summary。
# 它会自动挑选每个 dataset_id 当前样本更完整、版本更新的一版 key，并把 JSON/Markdown 写到 API 能读取的 artifacts/research/dataset-summary-check。
# 这是跨平台入口；生产 Linux 用 `/opt/financial-crisis/deploy/formal-dataset-summary-pack.sh`，确保工件写到 API 可读的部署根目录。
formal-dataset-summary-pack:
    node ./scripts/formal-dataset-summary-pack.mjs

# 导出某个危机场景的 formal dataset 样本切片，便于逐日看 split / label / features。
# 用法：`just formal-dataset-slice us_regional_banks_2023 2022-12-01 2023-03-15`
formal-dataset-slice scenario_id from_date to_date:
    cargo run -p fc-worker -- research dataset slice-main --market-scope financial_system --scenario-id {{scenario_id}} --from {{from_date}} --to {{to_date}}

# 用某个 release 的 bundle 直接离线打分 formal dataset 场景切片，导出 raw/calibrated/final probability 与 overlay contribution。
# 适合做“为什么这个候选版在某次危机上提前量丢了”的根因排查，避免等待 API strict_rebuild。
# 用法：`just formal-probability-slice us_formal_family_hybrid_20260603T144814 us_regional_banks_2023 2022-12-01 2023-03-15`
formal-probability-slice release_id scenario_id from_date to_date:
    cargo run -p fc-worker -- research release formal-probability-slice --market-scope financial_system --release-id {{release_id}} --scenario-id {{scenario_id}} --from {{from_date}} --to {{to_date}}

# Evaluation-only 报告卡：只用 formal dataset 的 evaluation split 离线打分，导出 hits/precision/timely-warning/FP-episode/场景 lead 指标的 JSON + Markdown。
# 缺省评当前 active release；可透传任意参数覆盖，例如 --release-id、--market-scope、--dataset-id、--output-dir。
# 用法：`just formal-eval-report`
#       `just formal-eval-report --release-id us_formal_family_hybrid_20260603T144814 --output-dir reports/eval-report`
formal-eval-report *args:
    cargo run -p fc-worker -- research release eval-report {{args}}

# 从 scored formal-probability-slice CSV 生成 lead-time precision / recall 曲线。
# 用法：`just formal-leadtime-curve artifacts/research/leadtime-audit/slices/...-formal-probability-slice.csv`
formal-leadtime-curve slice_csv:
    node ./scripts/formal-leadtime-curve.mjs --slice-csv {{slice_csv}} --horizon-days 60 --k 50,100,200,500 --thresholds 0.05,0.1,0.2,0.3,0.5,0.99

# 聚类高分 no_scenario 行，生成 manual-review CSV；只生成候选，不做人为裁决。
# 用法：`just formal-highscore-adjudication artifacts/research/leadtime-audit/slices/...-formal-probability-slice.csv`
formal-highscore-adjudication slice_csv:
    node ./scripts/formal-highscore-adjudication.mjs --slice-csv {{slice_csv}} --horizon-days 60 --min-score 0.90 --max-gap-days 3

# 把 manual-review CSV 整理成 Markdown 审查包；只格式化证据，不推断 adjudicated_class。
# 用法：`just formal-adjudication-review-pack artifacts/research/leadtime-audit/adjudication/...-manual-review.csv`
formal-adjudication-review-pack adjudication_csv:
    node ./scripts/formal-adjudication-review-pack.mjs --adjudication-csv {{adjudication_csv}}

# 校验并合并 AI 第一轮裁决建议；只写 ai_proposed_class，不改原始 review CSV。
# 用法：`just formal-ai-adjudication-propose path/to/enriched-manual-review.csv path/to/ai-proposals.json`
formal-ai-adjudication-propose adjudication_csv proposals_json:
    node ./scripts/formal-ai-adjudication-proposal.mjs --adjudication-csv {{adjudication_csv}} --proposals-json {{proposals_json}}

# 仅把通过高置信 evidence gate 的 AI 建议写入单独 promoted CSV；仍不改原始 review CSV。
# 用法：`just formal-ai-adjudication-promote path/to/enriched-manual-review.csv path/to/ai-proposals.json`
formal-ai-adjudication-promote adjudication_csv proposals_json:
    node ./scripts/formal-ai-adjudication-proposal.mjs --adjudication-csv {{adjudication_csv}} --proposals-json {{proposals_json}} --promote-high-confidence

# 从 rule action policy 的 lifecycle-v2 FP episode CSV 生成 episode 级 manual-review CSV。
# 用法：`just formal-fp-episode-adjudication artifacts/research/rule-action-policy/...-top-lifecycle-v2-fp-episodes.csv artifacts/research/formal-dataset-slices/...-formal-probability-slice.csv`
formal-fp-episode-adjudication episode_csv slice_csv:
    node ./scripts/formal-fp-episode-adjudication.mjs --episode-csv {{episode_csv}} --slice-csv {{slice_csv}} --horizon-days 60 --max-episodes 50

# 从 rule action policy FP episode CSV 生成指定日期窗口内的 episode 级 manual-review CSV。
# 用法：`just formal-fp-episode-adjudication-window artifacts/research/rule-action-policy/...-top-lifecycle-v2-fp-episodes.csv artifacts/research/formal-dataset-slices/...-formal-probability-slice.csv 2026-05-01 2026-06-21`
formal-fp-episode-adjudication-window episode_csv slice_csv from_date to_date:
    node ./scripts/formal-fp-episode-adjudication.mjs --episode-csv {{episode_csv}} --slice-csv {{slice_csv}} --horizon-days 60 --max-episodes 50 --from-date {{from_date}} --to-date {{to_date}} --output-dir artifacts/research/leadtime-audit/episode-adjudication/windowed

# 给 episode 级 manual-review CSV 补充证据包；只格式化 evidence，不推断裁决标签。
# 用法：`just formal-fp-episode-evidence-pack artifacts/research/leadtime-audit/episode-adjudication/...-manual-review.csv artifacts/research/formal-dataset-slices/...-formal-probability-slice.csv`
formal-fp-episode-evidence-pack adjudication_csv slice_csv event_csv='' output_dir='artifacts/research/leadtime-audit/episode-evidence':
    if ('{{event_csv}}' -eq '') { node ./scripts/formal-fp-episode-evidence-pack.mjs --adjudication-csv {{adjudication_csv}} --slice-csv {{slice_csv}} --output-dir {{output_dir}} } else { node ./scripts/formal-fp-episode-evidence-pack.mjs --adjudication-csv {{adjudication_csv}} --slice-csv {{slice_csv}} --event-csv {{event_csv}} --output-dir {{output_dir}} }

# 从本地 SQLite 导出 SEC/GDELT 事件证据 CSV，供 episode evidence pack 的 --event-csv 使用；只读，不写标签。
# 用法：`just formal-episode-event-evidence-export artifacts/research/leadtime-audit/episode-adjudication/...-manual-review.csv`
formal-episode-event-evidence-export adjudication_csv output_dir='artifacts/research/leadtime-audit/episode-events':
    python ./scripts/formal-episode-event-evidence-export.py --adjudication-csv {{adjudication_csv}} --sqlite-path data/fc-local.sqlite --output-dir {{output_dir}}

# 一键生成 FP episode 裁决材料：manual-review、event evidence、enriched CSV、review queue，并运行 validator。
# 用法：`just formal-fp-episode-review-workflow artifacts/research/rule-action-policy/...-top-lifecycle-v2-fp-episodes.csv artifacts/research/formal-dataset-slices/...-formal-probability-slice.csv`
formal-fp-episode-review-workflow episode_csv slice_csv:
    node ./scripts/formal-fp-episode-review-workflow.mjs --episode-csv {{episode_csv}} --slice-csv {{slice_csv}} --sqlite-path data/fc-local.sqlite

# 一键生成指定日期窗口的 FP episode 裁决材料。
# 用法：`just formal-fp-episode-review-workflow-window artifacts/research/rule-action-policy/...-top-lifecycle-v2-fp-episodes.csv artifacts/research/formal-dataset-slices/...-formal-probability-slice.csv 2026-05-01 2026-06-21`
formal-fp-episode-review-workflow-window episode_csv slice_csv from_date to_date:
    node ./scripts/formal-fp-episode-review-workflow.mjs --episode-csv {{episode_csv}} --slice-csv {{slice_csv}} --sqlite-path data/fc-local.sqlite --from-date {{from_date}} --to-date {{to_date}}

# 验证 manual-review CSV 的人工裁决质量；默认允许 pending，只汇总错误/警告。
# 用法：`just formal-adjudication-validate artifacts/research/leadtime-audit/adjudication/...-manual-review.csv`
formal-adjudication-validate adjudication_csv:
    node ./scripts/formal-adjudication-validate.mjs --adjudication-csv {{adjudication_csv}}

# 汇总 manual-review / enriched manual-review CSV 的人工裁决进度；只读，不推断标签。
# 用法：`just formal-adjudication-status artifacts/research/leadtime-audit/episode-evidence/...-enriched-manual-review.csv`
formal-adjudication-status adjudication_csv:
    node ./scripts/formal-adjudication-status.mjs --adjudication-csv {{adjudication_csv}}

# 完成度门禁：任何空白或非法 adjudicated_class 都会失败。
# 用法：`just formal-adjudication-gate artifacts/research/leadtime-audit/adjudication/...-manual-review.csv`
formal-adjudication-gate adjudication_csv:
    node ./scripts/formal-adjudication-validate.mjs --adjudication-csv {{adjudication_csv}} --require-complete

# 应用人工裁决后的 post-hoc prepare eval；不会把裁决标签喂回训练。
# 用法：`just formal-prepare-eval-adjudicated artifacts/research/leadtime-audit/slices/...-formal-probability-slice.csv artifacts/research/leadtime-audit/adjudication/...-manual-review.csv`
formal-prepare-eval-adjudicated slice_csv adjudication_csv:
    node ./scripts/formal-prepare-eval-adjudicated.mjs --slice-csv {{slice_csv}} --adjudication-csv {{adjudication_csv}} --split all

# 审计正式 bundle 的 macro / fragility prior 特征形态覆盖；可选 slice 用于统计 top contribution 出现频率。
# 用法：`just formal-macro-prior-audit artifacts/research/model-bundles/generated/...json artifacts/research/leadtime-audit/slices/...csv`
formal-macro-prior-audit bundle_json slice_csv='':
    if ('{{slice_csv}}' -eq '') { node ./scripts/formal-macro-prior-audit.mjs --bundle-json {{bundle_json}} } else { node ./scripts/formal-macro-prior-audit.mjs --bundle-json {{bundle_json}} --slice-csv {{slice_csv}} }

# 离线扫描 rule-based prepare policy 候选；只评估，不写标签、不训练、不激活。
# 用法：`just formal-rule-action-policy-eval artifacts/research/formal-dataset-slices/...-formal-probability-slice.csv`
formal-rule-action-policy-eval slice_csv:
    node ./scripts/formal-rule-action-policy-eval.mjs --slice-csv {{slice_csv}} --horizon-days 60

# 离线评估 forward-only lifecycle policy v3 状态机；只评估，不写标签、不训练、不激活。
# 用法：`just formal-lifecycle-policy-v3-eval artifacts/research/formal-dataset-slices/...-formal-probability-slice.csv`
formal-lifecycle-policy-v3-eval slice_csv:
    node ./scripts/formal-lifecycle-policy-v3-eval.mjs --slice-csv {{slice_csv}} --horizon-days 60

# 审计 lifecycle v3 top policy 的 entry-quality 缺口：missed 主场景 vs no_scenario prepare。
# 用法：`just formal-lifecycle-v3-entry-signal-audit artifacts/research/formal-dataset-slices/...-formal-probability-slice.csv`
formal-lifecycle-v3-entry-signal-audit slice_csv:
    node ./scripts/formal-lifecycle-v3-entry-signal-audit.mjs --slice-csv {{slice_csv}} --horizon-days 60

# 审计 liquidity / funding entry 信号覆盖，重点检查 COVID pre-window 的 SOFR-EFFR level/change。
# 用法：`just formal-liquidity-entry-coverage-audit artifacts/research/formal-dataset-slices/...-formal-probability-slice.csv`
formal-liquidity-entry-coverage-audit slice_csv:
    node ./scripts/formal-liquidity-entry-coverage-audit.mjs --slice-csv {{slice_csv}} --horizon-days 60

# 审计 top rule policy 的 entry feature gap：比较 actionable pre-crisis entry 与 no_scenario entry 的 raw/contribution 分布。
# 用法：`just formal-entry-feature-gap-audit artifacts/research/formal-dataset-slices/...-formal-probability-slice.csv`
formal-entry-feature-gap-audit slice_csv rule_eval_json='':
    if ('{{rule_eval_json}}' -eq '') { node ./scripts/formal-entry-feature-gap-audit.mjs --slice-csv {{slice_csv}} --horizon-days 60 } else { node ./scripts/formal-entry-feature-gap-audit.mjs --slice-csv {{slice_csv}} --horizon-days 60 --rule-eval-json {{rule_eval_json}} }

# 审计下一批 entry-quality 候选特征在当前 bundle/spec/source seed 中的实现状态。
# 用法：`just formal-entry-feature-roadmap-audit artifacts/research/model-bundles/generated/...json`
formal-entry-feature-roadmap-audit bundle_json='artifacts/research/model-bundles/generated/us_formal_family_hybrid_20260705T183517.json':
    node ./scripts/formal-entry-feature-roadmap-audit.mjs --bundle-json {{bundle_json}}

# 离线对比 baseline 与 candidate 在同一 formal dataset 场景窗口里的逐日概率、阈值命中与 base feature contribution 差异。
# 适合先锁定“哪几天掉得最厉害、哪些特征最该改”，再决定重训方向。
# 用法：`just formal-probability-compare us_formal_interaction_tail_extmix10_20260602T061401 us_formal_family_hybrid_20260603T144814 us_regional_banks_2023 2022-12-01 2023-03-15`
formal-probability-compare baseline_release_id candidate_release_id scenario_id from_date to_date:
    cargo run -p fc-worker -- research release formal-probability-compare --market-scope financial_system --baseline-release-id {{baseline_release_id}} --candidate-release-id {{candidate_release_id}} --scenario-id {{scenario_id}} --from {{from_date}} --to {{to_date}}

# 用固定三段窗口快速审计某个 family-hybrid 候选：
# 1) `regional_banks` 正窗口是否保住 20d 连续性；
# 2) `2023-02` 常态误报是否收敛；
# 3) `2023-07` 常态误报是否收敛。
# 适合在决定是否值得跑 `release-review-fast` 之前先做离线筛选。
# 用法：`just formal-candidate-window-audit us_formal_family_hybrid_20260604T034053 us_formal_family_hybrid_20260604T064930`
formal-candidate-window-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-window-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 横向对比 `regional_banks` 正窗口与 2023-02 / 2023-07 误报窗口的 20d 特征贡献。
# 适合判断候选为什么把 20d threshold 顶得过高：是正例独有信号，还是同一组特征也在抬误报窗口。
# 用法：`just formal-candidate-separation-audit us_formal_family_hybrid_20260606T112926 us_formal_family_hybrid_20260609T234038`
formal-candidate-separation-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-separation-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 对比两个候选在指定 horizon 的阈值、regime 概率分布和关键特征权重差异。
# 适合在 window audit 之后快速判断“到底是 threshold 变了，还是 curve / USDJPY / family context 权重变了”。
# 用法：`just formal-candidate-feature-audit us_formal_family_hybrid_20260604T034053 us_formal_family_hybrid_20260604T064930`
formal-candidate-feature-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-feature-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 按 regime 聚合 formal-probability-compare 的 feature contribution，定位 positive-window 为什么输给 cooldown/normal。
# 默认审计 `us_regional_banks_2023` 的 2023-02-01 -> 2023-05-15 窗口，覆盖正窗口和 cooldown，输出到 ignored artifacts 目录。
# 用法：`just formal-candidate-regime-contribution-audit us_formal_family_hybrid_20260606T112926 us_formal_family_hybrid_20260609T204721`
formal-candidate-regime-contribution-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-regime-contribution-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 对比 baseline / candidate 在 runtime replay slice 里的 base contribution，直接解释当前面板读数为什么被压低。
# 默认读取当前 API as_of_date，输出到 ignored artifacts/research/runtime-contribution-audit。
# 用法：`just formal-candidate-runtime-contribution-audit us_formal_family_hybrid_20260606T112926 us_formal_family_hybrid_20260609T204721`
formal-candidate-runtime-contribution-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-runtime-contribution-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 进一步对齐 `curve / bond-spread / USDJPY / jpy carry / 20d threshold` 语义审计。
# 会明确输出哪些约束已经在训练层落实，哪些还只是文档约束，以及最小代码入口在哪。
# 用法：`just formal-candidate-semantics-audit us_formal_family_hybrid_20260604T034053 us_formal_family_hybrid_20260604T064930`
formal-candidate-semantics-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-semantics-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 审计 JPY carry proxy 在 1987 / 1990 / 2024 高 FX 窗口里是否主要来自 protected/pre-warning 压力，而不是普通汇率尖峰。
# 这个命令不重训模型，只从 SQLite formal dataset 行按正式 resolver 公式重算 `family_proxy__jpy_carry` 并导出 JSON。
formal-candidate-jpy-carry-audit:
    ./scripts/formal-candidate-jpy-carry-audit.ps1

# 对比 baseline / candidate 的 strict release-review 工件，专门审计 timely warning / actionable lead time。
# 会把 60d runtime separation、L2 但无 L3 的历史样本、Focus Scenarios 的 runtime block mix、
# Historical Audit workstreams/actions 统一摊开，直接回答“为什么看见了风险却没形成可执行提前量”。
# 用法：`just formal-candidate-leadtime-audit us_formal_family_hybrid_20260604T081030 us_formal_family_hybrid_20260605T202246`
formal-candidate-leadtime-audit baseline_release_id candidate_release_id:
    node ./scripts/formal-candidate-leadtime-audit.mjs --baseline-release-id {{baseline_release_id}} --candidate-release-id {{candidate_release_id}}

# 对比指定 history mode 的 release-review 工件；当 API 最新审计是 default 口径时，用这个命令生成可被页面匹配的 lead-time audit。
# 用法：`just formal-candidate-leadtime-audit-mode us_formal_family_hybrid_20260606T112926 us_formal_family_hybrid_20260609T162641 default`
formal-candidate-leadtime-audit-mode baseline_release_id candidate_release_id history_mode:
    node ./scripts/formal-candidate-leadtime-audit.mjs --baseline-release-id {{baseline_release_id}} --candidate-release-id {{candidate_release_id}} --history-mode {{history_mode}}

# 用固定美国历史场景包一口气审计 baseline / candidate：
# 直接把 1987、1990s、2000、2008、2011、2020、2022、2023 的 compare、coverage 和 release-review blocker
# 收到同一份 JSON 里，优先回答“免费数据能不能覆盖、该用哪个 dataset、主要卡在 gate 还是 continuity”。
# 用法：`just formal-candidate-scenario-pack-audit us_formal_family_hybrid_20260606T112926 us_formal_family_hybrid_20260608T173701`
formal-candidate-scenario-pack-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-scenario-pack-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 固定审计 `1987 / 1998 / 2000-2001 / 2011` 的 prewarning_signal_gap：
# 自动跑每个场景的 formal-probability-compare 与 formal dataset slice，合并输出样本覆盖、标签、
# 动作 episode、阈值命中、近阈值行数和下一步诊断，直接回答“为什么没有形成提前预警”。
# 用法：`just formal-candidate-prewarning-gap-audit us_formal_family_hybrid_20260606T112926 us_formal_family_hybrid_20260608T173701`
formal-candidate-prewarning-gap-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-prewarning-gap-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 固定审计 `2011 美欧融资压力 / no_runtime_floor_signal`：
# 在 prewarning-gap 总览之后继续下钻 funding stress 的 split、标签、20d/60d floor 距离、
# mixed-systemic family context 与关键 feature separation，判断应先修训练拓扑/特征还是阈值。
# 用法：`just formal-candidate-funding-stress-audit us_formal_family_hybrid_20260606T112926 us_formal_family_hybrid_20260608T173701`
formal-candidate-funding-stress-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-funding-stress-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 对 `prewarning_signal_gap / weak_signal_continuity` 这类 residual workstream 直接拉 formal dataset slice，
# 汇总样本覆盖、split、标签、episode 和 feature 覆盖，避免只知道“哪条线有问题”却不知道“数据证据长什么样”。
# 用法：`just formal-candidate-workstream-audit us_formal_family_hybrid_20260605T202246 us_formal_family_hybrid_20260606T112926`
formal-candidate-workstream-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-workstream-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 固定审计 `2022 联储加息与久期冲击`：
# 把 formal dataset slice 与 baseline/candidate 概率 compare 拼起来，直接看 primary / late_validation /
# prepare / hedge 各自的 hit rate、最长连续命中、阈值距离和特征分离。
# 用法：`just formal-candidate-rate-shock-audit us_formal_family_hybrid_20260606T112926 us_formal_family_hybrid_20260608T173701`
formal-candidate-rate-shock-audit baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-rate-shock-audit.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 固定审计候选版的 cooldown bleed 与 false-positive 回归：
# 读取或生成 default release review，导出结构化 JSON，直接列出 precision、最长误报、runtime floor、
# 20d/60d cooldown regime、候选新增/拉长误报 episode 与 no-go 原因。
# 用法：`just formal-candidate-cooldown-audit us_formal_family_hybrid_20260606T112926 us_formal_family_hybrid_20260608T191024`
formal-candidate-cooldown-audit baseline_release_id candidate_release_id:
    node ./scripts/formal-candidate-cooldown-audit.mjs --baseline-release-id {{baseline_release_id}} --candidate-release-id {{candidate_release_id}}

# 对比指定 history mode 的 release-review 工件生成 cooldown / false-positive 审计。
formal-candidate-cooldown-audit-mode baseline_release_id candidate_release_id history_mode:
    node ./scripts/formal-candidate-cooldown-audit.mjs --baseline-release-id {{baseline_release_id}} --candidate-release-id {{candidate_release_id}} --history-mode {{history_mode}}

# 标准候选筛选入口：先跑三段窗口 compare，再补 20d cross-window separation audit，然后读取或生成 default release review。
# 它会把 20d cooldown bleed、动作精度、最长误报区间、runtime floor hit 和 threshold-policy blockers 纳入 no-go 判断，
# 并把 screen 摘要写到 ignored 的 artifacts/research/candidate-screen，便于后续追踪“为什么不能只降 threshold”。
# 然后跑 20d 特征/阈值审计、语义审计，最后补一轮美国历史场景包审计。
# 适合 family-hybrid 主线的新候选第一轮筛查；只有这一步结论足够好，才继续跑 `release-review-fast`。
# 用法：`just formal-candidate-screen us_formal_family_hybrid_20260604T034053 us_formal_family_hybrid_20260604T064930`
formal-candidate-screen baseline_release_id candidate_release_id:
    ./scripts/formal-candidate-screen.ps1 -BaselineReleaseId {{baseline_release_id}} -CandidateReleaseId {{candidate_release_id}}

# 默认基于 SQLite 中最新的 persisted formal dataset 训练正式 bundle，并写出 bundle / manifest / evaluation 三份文件。
# 默认输出到忽略目录 artifacts/research/model-*/generated；如需回退旧的 prediction snapshot 过渡链路，可手动追加 `--dataset-source snapshot`。
formal-train:
    cargo run -p fc-worker -- research pipeline train-probability --market-scope financial_system

# 只加载 formal train/calibration/evaluation 数据并打印 split / topology repair 计数，不训练、不写 bundle。
# 适合先验证样本是否真的进入训练拓扑。
formal-train-dry-run:
    cargo run -p fc-worker -- research pipeline train-probability --market-scope financial_system --dry-run

# 和 `formal-train` 相同，但显式把 bundle / manifest 输出到版本化 generated 目录。
# 只在需要把该候选版作为仓库长期证据保留时使用。
formal-train-tracked:
    cargo run -p fc-worker -- research pipeline train-probability --market-scope financial_system --output-dir config/model-bundles/generated --manifest-dir config/model-releases/generated

# 使用新的 `interaction_tail_v1` 非线性交互/尾部特征形态训练候选 bundle。
# 适合在 formal main + 扩展数据集组合上验证“表达力增强后，runtime 提前量是否恢复”。
formal-train-interaction-tail:
    cargo run -p fc-worker -- research pipeline train-probability --market-scope financial_system --model-shape interaction_tail_v1

# 训练 `interaction_tail_v1`，并把产物显式输出到版本化 generated 目录。
formal-train-interaction-tail-tracked:
    cargo run -p fc-worker -- research pipeline train-probability --market-scope financial_system --model-shape interaction_tail_v1 --output-dir config/model-bundles/generated --manifest-dir config/model-releases/generated

# 自动解析最新的 formal main + ext_stress + ext_acute dataset key，
# 训练 `family_conditional_v1` overlay 候选，避免每次手工拼接长参数。
formal-train-family-overlay:
    ./scripts/formal-train-family-overlay.ps1

# 训练 family overlay，并把新 bundle / evaluation / manifest / log 固化到 retained-artifacts。
formal-train-family-overlay-retained:
    ./scripts/formal-train-family-overlay.ps1 -Retain

# 自动解析最新 main + ext_stress + ext_acute key，只做训练拓扑 dry-run 审计。
# 用来确认 2011 funding-stress 等 protected extension row 是否已进入 train_topology_repair。
formal-train-family-overlay-dry-run:
    ./scripts/formal-train-family-overlay.ps1 -DryRun

# 和 `formal-train-family-overlay` 相同，但把 bundle / manifest 显式写到版本化 generated 目录。
formal-train-family-overlay-tracked:
    ./scripts/formal-train-family-overlay.ps1 -Tracked

# 使用和 family overlay 相同的数据集拼装入口，但把 `60d` 基座退回 `interaction_tail_v1`，
# 只在 `5d/20d` 与 overlay 侧保留 family conditional 形态。
formal-train-family-hybrid:
    ./scripts/formal-train-family-overlay.ps1 -ModelShape family_hybrid_v1

# 训练 family-hybrid 候选，并在命令成功后自动固化其关键训练产物。
formal-train-family-hybrid-retained:
    ./scripts/formal-train-family-overlay.ps1 -ModelShape family_hybrid_v1 -Retain

# 以独立 crisis episode 均衡正向样本的权重训练 family-hybrid shadow 候选，并保留产物。
formal-train-family-hybrid-episode-balanced-retained:
    ./scripts/formal-train-family-overlay.ps1 -ModelShape family_hybrid_v1 -EpisodeBalanced -Retain

# 使用 family-hybrid 模型形态做训练拓扑 dry-run，不训练、不写 bundle。
formal-train-family-hybrid-dry-run:
    ./scripts/formal-train-family-overlay.ps1 -DryRun -ModelShape family_hybrid_v1

# 和 `formal-train-family-hybrid` 相同，但把 bundle / manifest 显式写到版本化 generated 目录。
formal-train-family-hybrid-tracked:
    ./scripts/formal-train-family-overlay.ps1 -Tracked -ModelShape family_hybrid_v1

# Leave-one-episode-out（LOEO）验证：对 formal dataset 中每个 >= 20 行的场景轮流整体留出，
# 重训后检查模型能否在该场景 crisis_start 之前报警。输出 JSON + Markdown 到 artifacts/research/loeo。
# 用法：`just formal-loeo`（可选追加 `--horizons 20,60 --min-rows-per-fold 20 --output-dir DIR`）。
formal-loeo:
    cargo run -p fc-worker -- research pipeline loeo --market-scope financial_system

# 一键训练、发布并激活 formal bundle，然后触发 API reload。
# 默认走最新 formal dataset；只有显式传 `--dataset-source snapshot` 时才回退旧链路。
# 这会把线上 probability_mode 从 heuristic 切到 formal_bundle_v1（若 bundle 可正常加载）。
formal-bootstrap:
    cargo run -p fc-worker -- research pipeline bootstrap-formal-release --market-scope financial_system

# 训练、发布并激活 `interaction_tail_v1` 候选 release。
# 适合在本地 API 上直接切换到下一代模型做 strict rebuild review 或面板联调。
formal-bootstrap-interaction-tail:
    cargo run -p fc-worker -- research pipeline bootstrap-formal-release --market-scope financial_system --model-shape interaction_tail_v1

# 停止 `just dev` 启动的 API 和 Web 服务。
stop:
    ./scripts/dev-stop.ps1

# 格式化全部 Rust 代码。
fmt:
    cargo fmt --all

# 检查 Rust 格式是否已满足仓库约束，不改文件。
fmt-check:
    cargo fmt --all -- --check

# 运行 Rust workspace 的全部测试。
test:
    cargo test --workspace

# 运行 Rust clippy，按 warning 即失败处理。
lint:
    cargo clippy --workspace --all-targets -- -D warnings

# 本地质量门禁：检查版本化工件目录是否混入未审计副产物。
verify-artifacts:
    ./scripts/artifact-status.ps1

# 本地治理门禁：如果直接改到了当前仓库前几位的大源码文件，要求先拆模块或显式说明原因。
verify-hotspots:
    ./scripts/hotspot-status.ps1

# 只启动后端 API，默认地址 http://127.0.0.1:18080。
api:
    cargo run -p fc-api

# 只运行 worker 的一次 demo 抓取流程。
worker:
    cargo run -p fc-worker

# 初始化本地 SQLite 数据库，默认路径 data/fc-local.sqlite。
db-init:
    cargo run -p fc-worker -- db init

# 写入本地 SQLite 所需的 FRED、Treasury 元数据和首批指标映射。
db-seed:
    cargo run -p fc-worker -- db seed

# 检查本地 SQLite 关键指标是否足够新鲜，避免把旧数据误当成当前市场值。
db-check:
    cargo run -p fc-worker -- db check

# 查看本地免费数据源最近是否真的抓取成功，以及最后成功的数据期。
# 页面数字异常时，先跑这个命令确认数据源是否新鲜、是否有连续失败。
refresh-status:
    cargo run -p fc-worker -- refresh status

# 一键刷新最近一段免费高频数据，并在 API 运行时自动触发 /api/system/reload。
# 默认跳过 World Bank 年频慢变量，保证日常刷新能在几分钟内完成。
# 这是日常维护本地评估库的首选入口；需要慢变量时再单独运行 `just backfill-world-bank`。
refresh-latest:
    cargo run -p fc-worker -- refresh latest-free --mvp-key-only --fast-lookback-days 14 --fred-chunk-days 15 --skip-world-bank
    ./scripts/dev-status.ps1

# 在日常刷新基础上追加 GDELT prototype 事件源。
# 同样默认跳过 World Bank，避免把“看当下”的刷新命令拖成慢任务。
refresh-latest-full:
    cargo run -p fc-worker -- refresh latest-free --skip-world-bank --include-gdelt
    ./scripts/dev-status.ps1

# 规则驱动的每日总结：直接读本地 SQLite 最新快照，生成结构化 JSON + Markdown 留档。
# 零外部依赖（纯 Python 标准库），不调用任何大模型；每份报告按 as_of 留档可追溯。
# 带 --fail-on-quality，质检不过时返回非零码，便于定时任务告警。
daily-summary:
    python ./scripts/daily-summary.py --db data/fc-local.sqlite --out-json data/daily-summary.json --archive-dir reports/daily-summary --fail-on-quality

# 每周 vintage 冻结：导出指标输入层（观测 + 元数据 + 水位）为带日期的档案。
# 只冻输入层；分析表可由冻结输入 + 管道版本重导出。见
# docs/roadmap/monitor-value-plan-20261214.md 一期。
vintage-freeze:
    python ./scripts/vintage-freeze.py --db data/fc-local.sqlite --out-root data/vintages

# 压力广度监测：六通道状态 + 驻留天数 + 历史广度分布（二期工件）。
stress-breadth:
    python ./scripts/stress-breadth.py --db data/fc-local.sqlite --out-json data/stress-breadth.json

# 条件基率卡：当前状态桶的历史结果分布 + held-out 时代敏感性检查（三期工件）。
conditional-base-rates:
    python ./scripts/conditional-base-rates.py --db data/fc-local.sqlite --out-json data/conditional-base-rates.json

# 跨国相对脆弱度排名（四期工件）：BIS 覆盖经济体信贷/GDP 水平 z 值排序。
relative-vulnerability:
    python ./scripts/relative-vulnerability.py --out-json data/relative-vulnerability.json

# 先刷新最新数据，再生成每日总结（推荐定时入口）。
refresh-and-summary:
    cargo run -p fc-worker -- refresh latest-free --mvp-key-only --fast-lookback-days 14 --fred-chunk-days 15 --skip-world-bank
    python ./scripts/daily-summary.py --db data/fc-local.sqlite --out-json data/daily-summary.json --archive-dir reports/daily-summary --fail-on-quality
    python ./scripts/risk-curve.py --db data/fc-local.sqlite --out-json data/risk-curve.json
    ./scripts/dev-status.ps1

# 生成全历史风险曲线数据（1960 至今月度评分 + 危机极点 + 当前位置），供决策面板图表使用。
# 零外部依赖，直接读本地 SQLite 历史回放评估点。
risk-curve:
    python ./scripts/risk-curve.py --db data/fc-local.sqlite --out-json data/risk-curve.json --report-dir reports/risk-curve

# 急性通道（P2）：速度类特征合成的快速预警通道，含效率前沿与双通道并集对比。
# 依赖 risk-curve.json（用于并集对比），因此两处都要跑。
acute-channel aggregation="top2":
    python ./scripts/acute-channel.py --db data/fc-local.sqlite --out-json data/acute-channel.json --aggregation {{aggregation}} --report-dir reports/acute-channel

# 风险曲线 + 急性通道一起重算（改特征/口径后用这个）。
risk-curve-all:
    python ./scripts/risk-curve.py --db data/fc-local.sqlite --out-json data/risk-curve.json --report-dir reports/risk-curve
    python ./scripts/acute-channel.py --db data/fc-local.sqlite --out-json data/acute-channel.json --aggregation top2 --report-dir reports/acute-channel

# P3 概率阶梯：把 5d/20d/60d 合成一条 hazard 曲线（单调由构造保证），并给 Brier/AUC/留一事件。
# 依赖 risk-curve.json 与 acute-channel.json 里的分数作为协变量，先跑 risk-curve-all。
probability-ladder loo="":
    python ./scripts/probability-ladder.py --db data/fc-local.sqlite --out-json data/probability-ladder.json --report-dir reports/probability-ladder {{ if loo == "1" { "--loo" } else { "" } }}

# ---- 研究管线（P4 报警 / P5 跨国）----
# 只产出研究产物，不改生产模型、不改面板。结论与口径见 docs/research/crisis-warning-findings-ledger.md
# 依赖：先跑 `just risk-curve-all`（提供 risk-curve.json 与 acute-channel.json）。

# P4 报警机制：分层校准 + 迟滞去抖 + conformal 阈值（#021）。
alarm-policy:
    python ./scripts/alarm-policy.py --db data/fc-local.sqlite --out-json data/alarm-policy.json --report-dir reports/alarm-policy

# 去同期化：压力水平 vs 压力增速的差分对照（#022，结论已被 #024 降级为「取舍」）。
lead-ladder:
    python ./scripts/lead-ladder.py --db data/fc-local.sqlite --out-json data/lead-ladder.json --report-dir reports/lead-ladder

# 预算制报警：扩展窗口秩/z 变换 + 信用自适应预算状态机（#023，唯一幸存的报警机制）。
alarm-budget:
    python ./scripts/alarm-budget.py --db data/fc-local.sqlite --out-json data/alarm-budget.json --report-dir reports/alarm-budget

# 指标口径迁移：把历史召回全部换成「精确率 + 命中窗数 + 双零假设」重算（#024）。
# 依赖 alarm-policy / lead-ladder / alarm-budget 的产物，先跑前三个。
metric-audit:
    python ./scripts/metric-audit.py --out-json data/metric-audit.json --report-dir reports/metric-audit

# P5 前置：核算跨国可用样本量（#025）。只读 data/external/p5/，不联网。
p5-feasibility:
    python ./scripts/p5-feasibility.py

# P5-D 两场冲击横截面判别（#027）。
p5-cross-section:
    python ./scripts/p5-cross-section.py

# P5-F 12 队列验证（#028）。
p5-cohort:
    python ./scripts/p5-cohort.py

# 刷新 P5 外部快照（BIS / World Bank / Reinhart）。会覆盖 data/external/p5/ 同名文件。
p5-fetch:
    python ./scripts/p5-fetch-external.py

# 研究管线全跑一遍（顺序有依赖，勿颠倒）。
research-all: risk-curve-all alarm-policy lead-ladder alarm-budget metric-audit
    python ./scripts/p5-feasibility.py
    python ./scripts/p5-cross-section.py
    python ./scripts/p5-cohort.py

# 调整"对比度曲线"参数重算（只影响展示层，不改原始评分）。
# k 为幂次（越大危机越尖），pct 为低端锚点分位（越小平静期压得越平）。
risk-curve-tune k="2.2" pct="0.20":
    python ./scripts/risk-curve.py --db data/fc-local.sqlite --out-json data/risk-curve.json --contrast-k {{k}} --contrast-anchor-pct {{pct}} --report-dir reports/risk-curve

# 注册 Windows 计划任务，定时执行数据刷新 + 健康报告 + 部署检查。
# Interval 格式：ISO 8601 持续时间，默认 PT1H（每小时）。
# 示例：just schedule-refresh PT30M（每 30 分钟）, just schedule-refresh PT2H（每 2 小时）。
schedule-refresh interval PT1H:
    ./scripts/schedule-refresh.ps1 -Interval "{{interval}}"

# 卸载定时刷新任务。
schedule-refresh-uninstall:
    ./scripts/schedule-refresh.ps1 -Uninstall

# 无需 API key，使用 FRED 图表 CSV 回填历史数据到本地 SQLite。
backfill-fred:
    cargo run -p fc-worker -- backfill fred

# 无需 API key，使用 FRED 图表 CSV 回填指定日期范围的历史数据。
backfill-fred-range start end:
    cargo run -p fc-worker -- backfill fred --start {{start}} --end {{end}}

# 可选增强：使用官方 FRED API 回填历史数据，需要先设置 FRED_API_KEY。
backfill-fred-api:
    cargo run -p fc-worker -- backfill fred --api

# 可选增强：使用官方 FRED API 回填指定日期范围，需要先设置 FRED_API_KEY。
backfill-fred-api-range start end:
    cargo run -p fc-worker -- backfill fred --api --start {{start}} --end {{end}}

# 无需 API key，使用美国财政部官方收益率曲线作为利率数据兜底源。
backfill-treasury-yield:
    cargo run -p fc-worker -- backfill treasury-yield

# 无需 API key，回填指定日期范围的美国财政部收益率曲线。
backfill-treasury-yield-range start end:
    cargo run -p fc-worker -- backfill treasury-yield --start {{start}} --end {{end}}

# 无需 API key，回填 World Bank 年频慢变量。
backfill-world-bank:
    cargo run -p fc-worker -- backfill world-bank

# 无需 API key，回填指定日期范围的 World Bank 年频慢变量。
backfill-world-bank-range start end:
    cargo run -p fc-worker -- backfill world-bank --start {{start}} --end {{end}}

# 无需 API key，回填 SEC EDGAR 银行/金融机构公告事件，并写入本地告警。
backfill-sec-edgar:
    cargo run -p fc-worker -- backfill sec-edgar

# 无需 API key，按日期范围回填 SEC EDGAR 公告事件。
backfill-sec-edgar-range start end:
    cargo run -p fc-worker -- backfill sec-edgar --start {{start}} --end {{end}}

# 无需 API key，回填 GDELT 金融压力新闻聚合序列。
# 当前属于 prototype 信号，建议按需手动回填，不默认放进 refresh-latest。
backfill-gdelt:
    cargo run -p fc-worker -- backfill gdelt

# 无需 API key，按日期范围回填 GDELT 新闻聚合序列。
backfill-gdelt-range start end:
    cargo run -p fc-worker -- backfill gdelt --start {{start}} --end {{end}}

# 无需 API key，回填日元套息监控所需的 USDJPY 历史数据。
# 当前优先使用 BOJ 官方 USDJPY；失败时自动回退到 FRED 免费序列。
backfill-jpy-carry:
    cargo run -p fc-worker -- backfill jpy-carry

# 无需 API key，回填指定日期范围的 USDJPY 历史数据。
backfill-jpy-carry-range start end:
    cargo run -p fc-worker -- backfill jpy-carry --start {{start}} --end {{end}}

# 无需 API key，直接回填 BOJ 官方 USDJPY 历史数据。
backfill-boj-fx:
    cargo run -p fc-worker -- backfill boj --dataset fx-daily

# 无需 API key，按日期范围回填 BOJ 官方 USDJPY 历史数据。
backfill-boj-fx-range start end:
    cargo run -p fc-worker -- backfill boj --dataset fx-daily --start {{start}} --end {{end}}

# 无需 API key，回填 BOJ 官方无担保隔夜拆借利率。
backfill-boj-money-market:
    cargo run -p fc-worker -- backfill boj --dataset money-market

# 无需 API key，按日期范围回填 BOJ 官方无担保隔夜拆借利率。
backfill-boj-money-market-range start end:
    cargo run -p fc-worker -- backfill boj --dataset money-market --start {{start}} --end {{end}}

# 初始化本地 SQLite，并写入元数据。
bootstrap-sqlite:
    cargo run -p fc-worker -- db init
    cargo run -p fc-worker -- db seed

# 为“真实历史回测”准备长区间免费历史库。
# 默认会从 2006 年开始回填 FRED / Treasury / BOJ / World Bank，并补近年的 SEC EDGAR。
backfill-backtest-history:
    ./scripts/backfill-backtest-history.ps1

# 指定日期范围构建长区间历史库，便于跑真实历史回测。
backfill-backtest-history-range start end:
    ./scripts/backfill-backtest-history.ps1 -CoreStart {{start}} -End {{end}}

# 安装前端依赖。首次运行前端前需要执行一次。
web-install:
    cd apps/web; npm install

# 只启动前端 Vite 开发服务器，默认地址 http://127.0.0.1:5173。
web-dev:
    cd apps/web; npm run dev

# 构建前端生产包。
web-build:
    cd apps/web; npm run build

# 运行前端测试。
web-test:
    cd apps/web; npm run test

# 以 watch 模式运行前端测试。
web-test-watch:
    cd apps/web; npm run test:watch

# 常用检查：格式检查、Rust 测试、前端测试、前端构建。
check-all: fmt-check test web-test web-build

# 完整本地门禁：版本化工件审计、Rust 格式检查、测试、clippy、前端构建。
verify: verify-artifacts verify-hotspots fmt-check test lint web-build
