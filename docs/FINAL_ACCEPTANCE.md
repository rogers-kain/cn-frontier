# 0.4.0 发布验收

2026-12-20 · Windows · Node 22.23.5 · pnpm 12.21.0 · [用户指南](HOST_FINAL.md) · [七种配置实测](HOST_CONFIRM.md) · [架构](ARCHITECTURE.md) · [历次记录与首发命令](VERIFICATION.md)

## 发布判断

- 通过 275 项测试，无失败、跳过、取消或待办。命令行检查 74 项，其中 55 项退出 0、5 个拒绝路径退出 1、14 个错误路径退出 2。所有断言通过。
- 选择模型依据底层家族。一个网关可用多个家族时可以跨家族复核。只有一家时独立开启新进程并标注同族降级。开放文本保留候选交人决定，封闭任务只接受完整一致答案。模型程序在独立 QuickJS WASM 进程执行。
- `packages/core` 管理画像、角色、策略、费用和证据。`packages/adapters` 处理 CLI、MCP、宿主隔离、更新和导出。`packages/gapbench` 负责独立裁判、离线验收与真实模型评测。公开实测按阶段分开，费用以保守价卡计，未回执预留单列。
- 项目仅做本地封包。原有工作区暂存内容保持不变。打包时按源码清单及 npm 白名单检查，排除本机账本、授权材料、安装目录和旧发布件。

## 执行记录

| 本轮入口 | 退出码 | 验证内容 |
| --- | ---: | --- |
| `pnpm build`、`pnpm typecheck`、`pnpm lint`、`pnpm test` | 各 0 | 严格 TypeScript，AST 扫描 121 个文件，275 项测试全部通过 |
| `pnpm smoke` | 0 | 74 项，完整命令在下方 |
| `pnpm check:reports docs/demo` | 0 | 30 项演练结果，SVG、HTML、水印和内容安全 |
| `pnpm check:live`、`pnpm check:daily`、`pnpm check:limits` | 各 0 | 工程、日常、能力边界和离线复用档案 |
| `pnpm check:desktop`、`pnpm check:hosts` | 各 0 | 既有桌面与 201 组宿主任务证据 |
| `pnpm check:final` | 0 | 4 道新题单稿对照等 71 组 84 次请求，另 4 题及开放稿真实 CLI 87 组 176 次请求。计价、独立评分、完整答案多数、交互报告 |
| `pnpm check:secrets`、`node scripts/release-manifest.mjs`、`git diff --check` | 各 0 | 文件、Git 暂存区、包白名单、资源哈希、差异格式 |
| `node scripts/verify-dsh-host.mjs` | 0 | 真实 dsh 隔离装载插件，回环模型与模拟复审 |
| `node scripts/verify-desktop-hosts.mjs --opencode $oc --workbuddy $wb` | 0 | 真实安装入口，OpenCode、WorkBuddy 的项目与用户两种连接器。各 2 个回环请求 |
| `node scripts/verify-host-team.mjs --opencode $oc --workbuddy $wb` | 0 | 两端各 6 个场景、12 个本地请求。协议内退出码为 0、1、0、2、1、0 |
| `node scripts/render-host-final.mjs` 和 `node scripts/render-host-final.mjs --check` | 各 0 | 离线生成和重建一致，Edge 无头模式复核 60 种筛选与还原 |
| `pnpm pack --pack-destination .release/host-product-040-20261220` | 0 | npm 本地安装包，另附源码 ZIP 与文件 SHA-256 |

`$oc` 和 `$wb` 为[安装位置示例](HOST_TEAMS.md)中的本机绝对路径。回环测试和真实模型测试分开。真实模型由 Windows 桌面安装附带的无界面引擎发起。GUI 操作、真实共享聚合网关、其他操作系统和跨助手同条件基准不在本次数据范围，具体见[兼容性矩阵](COMPATIBILITY.md)。

### 真实模型命令

首次单稿批处理由隔离运行器依次启动 control、upgrade、compact、team、followup、schema 和 veto，调用同一宿主桥和角色模块。阶段差异在[单稿报告](HOST_FINAL.md)中列出。完整 CLI 测量通过下面的参数模板执行，精确输入、模型、摘要、退出码和计费记录可在[公开行记录](host-confirm.jsonl)中逐项查看。仅复核已有数据无需网络，使用 `pnpm check:final`。

```text
cn-frontier host-run --target HOST --runtime auto --mode live --input TASK --config CONFIG --max-budget CNY --max-calls N --max-output 4096 --budget-file LEDGER
cn-frontier host-run --target HOST --runtime auto --mode live --brief PUBLIC_TEXT --config CONFIG --max-budget CNY --max-calls N --max-output 4096 --budget-file LEDGER
```

按计划启用对应的环境变量名，配置为 `docs/examples/host-team.json`，题面为 `docs/host-confirm/*.json` 或 `docs/examples/public-brief.txt`。本地调度器 sweep、complete、retest 和 counts 的最终进程退出码均为 0。每个调度器先核对已关闭账本，再在独立额度内运行。87 次 CLI 中，57 次退出 0、17 次退出 1、13 次退出 2。17 次包括两次文案正常转交。对照成绩与后续复测分开。

### 维护者 CLI

`pnpm test` 的维护者生命周期用例在隔离回环端点上完成以下正例。配置和令牌均为合成数据。首个无上限探针按预期被拦截。PROFILE 为生成的本地画像相对路径。

```text
exit=2  cn-frontier update --probe --target ci --model private-v6
exit=0  cn-frontier update --target ci --model private-v6 --dry-run
exit=0  cn-frontier update --probe --target ci --model private-v6 --max-calls 4 --max-budget 1
exit=0  cn-frontier compile --target ci
exit=0  cn-frontier calibrate --model private-v6 --rounds 2 --max-budget 1 --max-calls 8
exit=0  cn-frontier watch --catalog catalog.json
exit=0  cn-frontier propose-update --profile PROFILE --out propose-update
exit=0  cn-frontier export-profile --profile PROFILE --out export-profile
```

### 真实 dsh 隔离验收输出

```text
dsh --version exit=0
DSH 0.3.0-rc.4 · DEMO / FIXTURE — NOT LIVE BENCHMARK
dsh plugin --profile headless add <local-bundle> --offline --ignore-scripts exit=0
dsh headless --dump-config exit=0
git init --quiet exit=0
git -c core.autocrlf=false add add.mjs add.test.mjs exit=0
git -c user.name=fixture -c user.email=fixture@example.invalid commit --quiet -m baseline exit=0
dsh headless --json cn-frontier-pass exit=0
{"label":"pass","expected":"PASSED","reason":"review_approved","tests":1,"failed":0,"skipped":0,"exitCode":0,"mockReviews":1}
dsh headless --json cn-frontier-tamper exit=0
{"label":"tamper","expected":"REJECTED","reason":"test_hash_mismatch","tests":0,"failed":0,"skipped":0,"exitCode":null,"mockReviews":0}
dsh headless --json cn-frontier-fail exit=0
{"label":"fail","expected":"REJECTED","reason":"tests_failed","tests":1,"failed":1,"skipped":0,"exitCode":1,"mockReviews":0}
REAL_HOST_SMOKE_PASSED · loopback model and mock reviewer only
```

### 74 项冒烟原始退出码

Git 写操作全部发生在测试生成的临时仓库。退出 1 或 2 的项目均有预期状态断言。

```text
exit=0  cn-frontier init --single --local --model qwen3:8b
exit=0  cn-frontier doctor
exit=0  cn-frontier host-run --config host-team.json --input schedule.json --model glm-5.4 --target workbuddy --compact-host
exit=0  cn-frontier host-run --config host-team.json --input schedule.json --model glm-5.4 --target workbuddy --goal efficiency
exit=0  cn-frontier host-run --config host-team.json --input schedule.json --model glm-5.4 --target opencode --goal efficiency
exit=0  cn-frontier host-run --target workbuddy --config host-team.json --brief request.txt
exit=2  cn-frontier host-run --target workbuddy --config host-team.json --brief request.txt --input daily.json
exit=0  cn-frontier host-run --config host-team.json --input schedule.json --model glm-5.4 --target opencode --strategy execute --require-cross-family
exit=2  cn-frontier host-run --config host-team.json --input schedule.json --model glm-5.4 --target opencode --compact-host
exit=0  cn-frontier host-run --target workbuddy --input daily.json --strategy balanced
exit=0  cn-frontier assist --brief request.txt
exit=0  cn-frontier assist --input daily.json
exit=0  cn-frontier assist --input daily.json --strategy balanced
exit=0  cn-frontier assist --input returns.json --strategy adaptive
exit=0  cn-frontier assist --input returns.json --strategy compact
exit=0  cn-frontier assist --input returns.json --strategy cascade
exit=0  cn-frontier assist --input returns.json --strategy auto
exit=0  cn-frontier assist --input returns.json --strategy focus
exit=0  cn-frontier assist --input notice.json --strategy auto
exit=0  cn-frontier assist --input returns.json --strategy focus --require-cross-family --config pair.json
exit=0  cn-frontier assist --input returns.json --strategy focus --require-cross-family --config pair.json --draft 2048
exit=2  cn-frontier assist --input returns.json --strategy focus --require-cross-family --config pair.json --draft low
exit=2  cn-frontier assist --input returns.json --strategy focus --require-cross-family
exit=2  cn-frontier assist --input returns.json --strategy focus --require-cross-family --config pair.json --goal efficiency
exit=2  cn-frontier assist --input returns.json --strategy focus --require-cross-family --config pair.json --model qwen4-max
exit=2  cn-frontier assist --input returns.json --strategy focus --require-cross-family --config pair.json --mode live --max-calls 3 --max-budget 1
exit=0  cn-frontier reuse --input returns.json --source returns-program.json
exit=0  cn-frontier reuse --input returns.json --source returns-program.json --rows returns-rows.json --sha256 575550e9c9e100a110dcdac33bcc28b2ac5088427ef6d2fd1138ac4c1a606d05
exit=2  cn-frontier reuse --input returns.json --source returns-program.json --mode live
exit=2  cn-frontier reuse --input returns.json --source returns-program.json --rows returns-rows.json
exit=2  cn-frontier reuse --input returns.json --source returns-program.json --rows returns-rows.json --sha256 0000000000000000000000000000000000000000000000000000000000000000
exit=2  cn-frontier assist --brief request.txt --mode live
exit=2  cn-frontier assist --brief request.txt --input daily.json
exit=0  cn-frontier profile validate
exit=0  cn-frontier profile compile --client ci --task code
exit=0  cn-frontier compile --context contract.json --tool-json raw.txt --schema schema.json
exit=0  cn-frontier compile --target opencode --goal efficiency --task simple --risk low --out drafts/opencode
exit=0  cn-frontier compile --target cline --goal efficiency --task simple --risk low --out drafts/cline
exit=0  cn-frontier compile --target claude-code --goal efficiency --task simple --risk low --out drafts/claude-code
exit=0  cn-frontier compile --target generic --goal efficiency --task simple --risk low --out drafts/generic
exit=0  cn-frontier compile --target workbuddy --models-path models.json --out drafts/wb --dry-run
exit=0  cn-frontier compile --target workbuddy --models-path models.json --out drafts/wb --host-version 1.0.0 --apply
exit=0  cn-frontier compile --target workbuddy --models-path models.json --out drafts/wb --host-version 85.0.0 --apply
exit=0  cn-frontier compile --target workbuddy --models-path models.json --out drafts/wb --host-version 1.0.0 --apply
exit=0  cn-frontier update --target generic --dry-run
exit=0  cn-frontier update --target generic
exit=0  cn-frontier update --target opencode --host-version 100.0.0
exit=0  cn-frontier rollback
exit=2  cn-frontier update --probe --model qwen3:8b
exit=0  cn-frontier init --aggregator --no-probe --models deepseek=deepseek-flash,qwen=qwen3,glm=glm-5
exit=0  cn-frontier doctor
exit=0  cn-frontier init --multi
exit=0  cn-frontier init --single --model deepseekv4.1flash
exit=0  cn-frontier doctor
exit=0  cn-frontier compile --target ci --task vision_structured
exit=0  cn-frontier bench run --mode fixture --concurrency 2
exit=0  cn-frontier bench run --mode fixture --resume
exit=0  cn-frontier report --mode fixture --readme README.md
exit=0  check-reports .cn-frontier/fixture
exit=0  cn-frontier drift --before before.json --after .cn-frontier/fixture/snapshot.json --out changes.md
exit=0  git init -q
exit=0  git add answer.cjs answer.test.cjs
exit=0  git -c user.name=Fixture -c user.email=offline@example.invalid commit -qm baseline
exit=0  cn-frontier review --mode fixture --requirement return-42
exit=1  cn-frontier review --mode fixture --requirement return-42
exit=0  git add -N new-helper.cjs
exit=0  cn-frontier review --mode fixture --requirement return-42
exit=2  cn-frontier review --mode fixture --requirement return-42 --policy cross_family
exit=1  cn-frontier review --mode fixture --requirement return-42
exit=1  cn-frontier review --mode fixture --requirement return-42
exit=1  cn-frontier review --mode fixture --requirement return-42 -- node -e process.exit(0)
exit=0  git add empty.test.cjs
exit=0  git -c user.name=Fixture -c user.email=offline@example.invalid commit -qm empty-test-baseline
exit=1  cn-frontier review --mode fixture --requirement return-42 --tests empty.test.cjs
```

### 完整源码文件清单

源码归档中 `cn-frontier/` 根下共 330 个文件。安装包使用 package.json 指定的编译产物与运行资源。私有回执、临时目录、依赖和发布压缩件不在下方清单内。

```text
.env.example
.gitattributes
.github/workflows/ci.yml
.github/workflows/model-watch.yml
.gitignore
CONTRIBUTING.md
LICENSE
README.en.md
README.md
SECURITY.md
docs/ARCHITECTURE.md
docs/BENCHMARK.md
docs/CLIENTS.md
docs/COMPATIBILITY.md
docs/DAILY.md
docs/DESKTOP_HOSTS.md
docs/DSH_E2E_CHECKLIST.md
docs/FINAL_ACCEPTANCE.md
docs/HOST_ACCEPTANCE.md
docs/HOST_CONFIRM.md
docs/HOST_FINAL.md
docs/HOST_TEAMS.md
docs/LIMITS.md
docs/LIVE_RUN.md
docs/MAINTAINERS.md
docs/PROFILES.md
docs/TASK_SPEC.md
docs/UPDATE.md
docs/VERIFICATION.md
docs/WORKBUDDY.md
docs/daily/held.html
docs/daily/main.html
docs/daily/observations.json
docs/daily/recovery-seal.json
docs/daily/recovery.json
docs/daily/seal.json
docs/demo/failures.svg
docs/demo/pareto.svg
docs/demo/report.html
docs/demo/snapshot.json
docs/demo/trace.jsonl
docs/desktop-results.jsonl
docs/examples/brief.txt
docs/examples/host-team.json
docs/examples/notice.json
docs/examples/public-brief.txt
docs/examples/qwen-flash.json
docs/examples/returns-program.json
docs/examples/returns-rows.json
docs/examples/returns.json
docs/examples/stock.json
docs/host-challenge/reading.json
docs/host-challenge/schedule.json
docs/host-challenge/tables.json
docs/host-comparison.html
docs/host-confirm.jsonl
docs/host-confirm/reading.json
docs/host-confirm/schedule.json
docs/host-confirm/service.json
docs/host-confirm/tables.json
docs/host-final.html
docs/host-final.jsonl
docs/host-holdout/decision.json
docs/host-holdout/logic.json
docs/host-holdout/schedule.json
docs/host-holdout/tables.json
docs/host-results.jsonl
docs/host-tasks/decision.json
docs/host-tasks/ledger.json
docs/host-tasks/logic.json
docs/host-tasks/reading.json
docs/host-tasks/schedule.json
docs/host-tasks/service.json
docs/host-tasks/tables.json
docs/host-tasks/writing.json
docs/host-usage.jsonl
docs/limits/development.svg
docs/limits/followup-seal.json
docs/limits/followup-summary.json
docs/limits/followup.json
docs/limits/index.html
docs/limits/observations.json
docs/limits/seal.json
docs/limits/summary.json
docs/limits/tuning-seal.json
docs/limits/tuning-summary.json
docs/limits/tuning.json
docs/live/experiment.md
docs/live/flash-observations.json
docs/live/flash-repeat.md
docs/live/flash.json
docs/live/flash1/failures.svg
docs/live/flash1/pareto.svg
docs/live/flash1/report.html
docs/live/flash1/snapshot.json
docs/live/flash1/trace.jsonl
docs/live/flash2/failures.svg
docs/live/flash2/pareto.svg
docs/live/flash2/report.html
docs/live/flash2/snapshot.json
docs/live/flash2/trace.jsonl
docs/live/observations.json
docs/live/preflight-usage.json
docs/live/repeat.md
docs/live/replication.json
docs/live/round1/failures.svg
docs/live/round1/pareto.svg
docs/live/round1/report.html
docs/live/round1/snapshot.json
docs/live/round1/trace.jsonl
docs/live/round2/failures.svg
docs/live/round2/pareto.svg
docs/live/round2/report.html
docs/live/round2/snapshot.json
docs/live/round2/trace.jsonl
docs/live/round3/failures.svg
docs/live/round3/pareto.svg
docs/live/round3/report.html
docs/live/round3/snapshot.json
docs/live/round3/trace.jsonl
docs/overview.svg
package.json
packages/adapters/dsh-plugin/cordis.patch.yml
packages/adapters/dsh-plugin/index.js
packages/adapters/dsh-plugin/package.json
packages/adapters/mcp-server/README.md
packages/adapters/package.json
packages/adapters/src/cli.ts
packages/adapters/src/desktopEntry.ts
packages/adapters/src/detect.ts
packages/adapters/src/drift.ts
packages/adapters/src/dsh.ts
packages/adapters/src/exporters.ts
packages/adapters/src/hostBridge.ts
packages/adapters/src/hostBrief.ts
packages/adapters/src/hostPolicy.ts
packages/adapters/src/hostRun.ts
packages/adapters/src/hostRuntime.ts
packages/adapters/src/mcp.ts
packages/adapters/src/report.ts
packages/adapters/src/tools.ts
packages/adapters/src/update.ts
packages/adapters/src/workbuddy.ts
packages/core/package.json
packages/core/src/adaptive.ts
packages/core/src/assist.ts
packages/core/src/calculator.ts
packages/core/src/engine.ts
packages/core/src/hostProgram.ts
packages/core/src/hostTeam.ts
packages/core/src/index.ts
packages/core/src/maintenance.ts
packages/core/src/maintenanceFiles.ts
packages/core/src/profileCatalog.ts
packages/core/src/profileConfig.ts
packages/core/src/profileTools.ts
packages/core/src/profiles.ts
packages/core/src/reuse.ts
packages/core/src/review.ts
packages/core/src/security.ts
packages/core/src/spend.ts
packages/core/src/state.ts
packages/core/src/transform.ts
packages/core/src/transformWorker.ts
packages/core/src/work.ts
packages/gapbench/daily/knowledge.json
packages/gapbench/daily/lock.json
packages/gapbench/daily/operations.json
packages/gapbench/daily/rows-knowledge.json
packages/gapbench/daily/rows-operations.json
packages/gapbench/package.json
packages/gapbench/src/corpus.ts
packages/gapbench/src/daily.ts
packages/gapbench/src/isolate.ts
packages/gapbench/src/judge.ts
packages/gapbench/src/run.ts
packages/gapbench/src/sandbox.ts
packages/gapbench/src/trace.ts
packages/gapbench/tasks/01-night-window/fixtures.json
packages/gapbench/tasks/01-night-window/lock.json
packages/gapbench/tasks/01-night-window/oracle.json
packages/gapbench/tasks/01-night-window/task.json
packages/gapbench/tasks/02-late-redaction/fixtures.json
packages/gapbench/tasks/02-late-redaction/lock.json
packages/gapbench/tasks/02-late-redaction/oracle.json
packages/gapbench/tasks/02-late-redaction/task.json
packages/gapbench/tasks/03-freeze-tariff/fixtures.json
packages/gapbench/tasks/03-freeze-tariff/lock.json
packages/gapbench/tasks/03-freeze-tariff/oracle.json
packages/gapbench/tasks/03-freeze-tariff/task.json
packages/gapbench/tasks/04-ignore-duplicates/fixtures.json
packages/gapbench/tasks/04-ignore-duplicates/lock.json
packages/gapbench/tasks/04-ignore-duplicates/oracle.json
packages/gapbench/tasks/04-ignore-duplicates/task.json
packages/gapbench/tasks/05-partial-refund/fixtures.json
packages/gapbench/tasks/05-partial-refund/lock.json
packages/gapbench/tasks/05-partial-refund/oracle.json
packages/gapbench/tasks/05-partial-refund/task.json
packages/gapbench/tasks/06-fail-closed/fixtures.json
packages/gapbench/tasks/06-fail-closed/lock.json
packages/gapbench/tasks/06-fail-closed/oracle.json
packages/gapbench/tasks/06-fail-closed/task.json
packages/gapbench/tasks/07-split-dispatch/fixtures.json
packages/gapbench/tasks/07-split-dispatch/lock.json
packages/gapbench/tasks/07-split-dispatch/oracle.json
packages/gapbench/tasks/07-split-dispatch/task.json
packages/gapbench/tasks/08-ticket-escape/fixtures.json
packages/gapbench/tasks/08-ticket-escape/lock.json
packages/gapbench/tasks/08-ticket-escape/oracle.json
packages/gapbench/tasks/08-ticket-escape/task.json
packages/gapbench/tasks/09-stop-retrying/fixtures.json
packages/gapbench/tasks/09-stop-retrying/lock.json
packages/gapbench/tasks/09-stop-retrying/oracle.json
packages/gapbench/tasks/09-stop-retrying/task.json
packages/gapbench/tasks/10-replace-export/fixtures.json
packages/gapbench/tasks/10-replace-export/lock.json
packages/gapbench/tasks/10-replace-export/oracle.json
packages/gapbench/tasks/10-replace-export/task.json
packages/gapbench/tasks/11-all-callers/fixtures.json
packages/gapbench/tasks/11-all-callers/lock.json
packages/gapbench/tasks/11-all-callers/oracle.json
packages/gapbench/tasks/11-all-callers/task.json
packages/gapbench/tasks/12-duration-migration/fixtures.json
packages/gapbench/tasks/12-duration-migration/lock.json
packages/gapbench/tasks/12-duration-migration/oracle.json
packages/gapbench/tasks/12-duration-migration/task.json
packages/gapbench/tasks/13-tax-bridge/fixtures.json
packages/gapbench/tasks/13-tax-bridge/lock.json
packages/gapbench/tasks/13-tax-bridge/oracle.json
packages/gapbench/tasks/13-tax-bridge/task.json
packages/gapbench/tasks/14-rider-conflict/fixtures.json
packages/gapbench/tasks/14-rider-conflict/lock.json
packages/gapbench/tasks/14-rider-conflict/oracle.json
packages/gapbench/tasks/14-rider-conflict/task.json
packages/gapbench/tasks/15-absent-disclosure/fixtures.json
packages/gapbench/tasks/15-absent-disclosure/lock.json
packages/gapbench/tasks/15-absent-disclosure/oracle.json
packages/gapbench/tasks/15-absent-disclosure/task.json
packages/gapbench/tasks/catalog.json
pnpm-lock.yaml
pnpm-workspace.yaml
presets/aggregators.json
presets/schema.json
profiles/deepseek.json
profiles/glm.json
profiles/hunyuan.json
profiles/kimi.json
profiles/local.json
profiles/minimax.json
profiles/qwen.json
profiles/schema.json
profiles/seed.json
release.json
scripts/audit-knowledge.mjs
scripts/audit-operations.mjs
scripts/check-daily.mjs
scripts/check-desktop-results.mjs
scripts/check-frontier-fixtures.mjs
scripts/check-host-confirm.mjs
scripts/check-host-final.mjs
scripts/check-host-results.mjs
scripts/check-limits.mjs
scripts/check-live.mjs
scripts/check-reports.mjs
scripts/check-reuse.mjs
scripts/check-secrets.mjs
scripts/daily-dashboard.mjs
scripts/daily-study.mjs
scripts/frontier-advanced.mjs
scripts/frontier-code.mjs
scripts/frontier-confirm-code.mjs
scripts/frontier-confirm-office.mjs
scripts/frontier-desk.mjs
scripts/frontier-ops.mjs
scripts/frontier-stress.mjs
scripts/frontier-study.mjs
scripts/generate-knowledge.mjs
scripts/generate-operations.mjs
scripts/grade-host-calcs.mjs
scripts/grade-host-challenge.mjs
scripts/grade-host-holdout.mjs
scripts/grade-host-rules.mjs
scripts/grade-host-tasks.mjs
scripts/holdout.mjs
scripts/limits-chart.mjs
scripts/limits-dashboard.mjs
scripts/limits-study.mjs
scripts/lint.mjs
scripts/prepare-study.mjs
scripts/release-manifest.mjs
scripts/render-host-final.mjs
scripts/run-daily.mjs
scripts/run-limits.mjs
scripts/smoke.mjs
scripts/verify-desktop-hosts.mjs
scripts/verify-dsh-host.mjs
scripts/verify-host-team.mjs
tests/adaptive.test.ts
tests/assist.test.ts
tests/calculator.test.ts
tests/cli-spend.test.ts
tests/core.test.ts
tests/daily.test.ts
tests/desktop-detect.test.ts
tests/desktopEntry.test.ts
tests/drift-live.test.ts
tests/dsh.test.ts
tests/exporters.test.ts
tests/focus.test.ts
tests/hostBridge.test.ts
tests/hostBrief.test.ts
tests/hostPolicy.test.ts
tests/hostProgram.test.ts
tests/hostRun.test.ts
tests/hostTeam.test.ts
tests/limits-regressions.test.ts
tests/limits-runner.test.ts
tests/live-report.test.ts
tests/maintenance.test.ts
tests/mcp.test.ts
tests/profiles.test.ts
tests/reports.test.ts
tests/reuse.test.ts
tests/sandbox.test.ts
tests/spend.test.ts
tests/transform.test.ts
tests/update.test.ts
tests/work-study.test.ts
tests/workbuddy.test.ts
tsconfig.json
```
