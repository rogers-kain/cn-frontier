# 宿主增强验收记录

2026-12-20 · Windows · Node 22.23.5 · pnpm 12.21.0

[正确率与调用成本](HOST_TEAMS.md) · [架构](ARCHITECTURE.md) · [历史回归及三条首发命令](VERIFICATION.md)

## 范围与结果

- `packages/core` 管理模型家族与角色、预算、答案验证、盲算和完整答案多数。`packages/adapters` 提供宿主进程、计费桥和 MCP。`packages/gapbench` 保留工程题与离线验证。profiles 与 presets 继续使用已校验版本。
- `docs/host-tasks` 和 `docs/host-challenge` 只存可公开题面。独立评分器与运行时隔离。两份公开 JSONL 在 [离线检查器](../scripts/check-host-results.mjs) 固定摘要。脚本按实际批次顺序核对重复请求和费用，评估执行成败时不以进程退出替代答案检查。
- 付费批处理在隔离目录中使用与 `host-run` 相同的生产模块，另加本机授权账本检查及断点标志。私有预算、运行器与机器信息不随包发布。下表是实际工作包，不能把它们的退出码当作逐题答对的证据。每题可按[说明](HOST_TEAMS.md)单独通过 CLI 运行。

| 批次 | 本地运行器 | 组数 | 请求 | 用途 |
| --- | --- | ---: | ---: | --- |
| first | study.mjs | 96 | 100 | 八题三家双端对照及增强 |
| hard | hard.mjs | 36 | 35 | 三道挑战的对照及增强，保留一例启动受阻 |
| program | exec-hard.mjs | 18 | 18 | 挑战题隔离执行 |
| programfirst | exec-first.mjs | 24 | 24 | 四道常规题隔离执行 |
| team | auto-hard.mjs | 18 | 44 | 智谱起草，三档质量策略 |
| compact | compact.mjs | 9 | 9 | WorkBuddy 三题三家程序首稿，压缩系统指令 |

## 本轮验收入口和最终退出码

首轮 CLI 冒烟中的变量重名及扫描器对临时凭据写法的告警已修正，扫描规则保持不变。首次核账把两例截断导致的非零宿主退出当作成功终态要求，现已按实际中断分支核验。所有失败的模型回执都保留在公开记录中。

```text
0  pnpm build
0  pnpm typecheck
0  pnpm lint
0  pnpm test                         242 passed, 0 failed, 0 skipped
0  pnpm smoke                        70 expected exits
0  pnpm check:live
0  pnpm check:daily
0  pnpm check:limits
0  pnpm check:desktop
0  pnpm check:hosts
0  pnpm check:reports docs/demo
0  pnpm check:secrets
0  node scripts/release-manifest.mjs
0  git diff --check
0  node scripts/verify-dsh-host.mjs
0  node scripts/verify-desktop-hosts.mjs --opencode <oc> --workbuddy <wb>
0  node scripts/verify-host-team.mjs --opencode <oc> --workbuddy <wb>
```

两个宿主各做一次零费用的 CLI 测试序列，使用临时配置、回环模拟部署。Tier 1、Tier 2、Tier 3 以及强制异源但返回不透明别名分别以 0、1、0、2 退出。同族要求强制异源、跨家族调用额度过小都在启动前返回 2。DSH 以本地模拟模型验证正例与受锁测试篡改、失败测试拦截。实际安装路径和实测边界见 [使用说明](HOST_TEAMS.md)。

## 冒烟检查逐项回执

以下命令由脚本在一次性临时工作区执行。Git 操作只针对脚本新建的测试仓库。负例按预期返回非零。

```text
exit=0  cn-frontier init --single --local --model qwen3:8b
exit=0  cn-frontier doctor
exit=0  cn-frontier host-run --config host-team.json --input schedule.json --model glm-5.4 --target workbuddy --compact-host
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

## Source inventory (301)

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
docs/HOST_ACCEPTANCE.md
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
docs/examples/qwen-flash.json
docs/examples/returns-program.json
docs/examples/returns-rows.json
docs/examples/returns.json
docs/examples/stock.json
docs/host-challenge/reading.json
docs/host-challenge/schedule.json
docs/host-challenge/tables.json
docs/host-comparison.html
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
packages/adapters/src/detect.ts
packages/adapters/src/drift.ts
packages/adapters/src/dsh.ts
packages/adapters/src/exporters.ts
packages/adapters/src/hostBridge.ts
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
scripts/grade-host-challenge.mjs
scripts/grade-host-tasks.mjs
scripts/holdout.mjs
scripts/limits-chart.mjs
scripts/limits-dashboard.mjs
scripts/limits-study.mjs
scripts/lint.mjs
scripts/prepare-study.mjs
scripts/release-manifest.mjs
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
tests/drift-live.test.ts
tests/dsh.test.ts
tests/exporters.test.ts
tests/focus.test.ts
tests/hostBridge.test.ts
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
