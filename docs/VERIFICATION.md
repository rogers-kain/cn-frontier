# cn-frontier 0.4.0 · 交付与验证

**275/275 项测试通过，0 失败、0 跳过，74 项命令行检查通过。** Windows 上用 WorkBuddy 5.13.2 与 OpenCode 2.6.5 的随附引擎及三个真实模型家族完成单稿对照和完整 CLI 验收。单稿与团队任务分开计分。dsh 在隔离配置中使用回环模型。

[0.4.0 命令、退出码与完整源码清单](FINAL_ACCEPTANCE.md) · [真实 CLI 七种配置](HOST_CONFIRM.md) · [单稿结果](HOST_FINAL.md) · [交互报告](host-final.html)

## 0.3.0 宿主增量 · 2026-12-20

**242/242 测试通过，失败和跳过均为 0，70 项命令行检查通过。** [宿主实测与局限](HOST_TEAMS.md) · [按题筛选](host-comparison.html) · [本次命令、状态与完整源码清单](HOST_ACCEPTANCE.md)

| 验证入口 | 最终退出码 | 结果 |
| --- | ---: | --- |
| `pnpm build`、`pnpm typecheck`、`pnpm lint`、`pnpm test` | 0 | AST 检查 107 个文件，测试 242 项 |
| `pnpm smoke` | 0 | 70 项，含离线预览、更新回滚、受限选项、异源前置检查和篡改拒绝 |
| `pnpm check:hosts` | 0 | 11 道公开题，201 组结果、227 个会话尝试、230 笔计费请求与交互页数据离线核对 |
| `node scripts/verify-host-team.mjs` 加两个安装路径 | 0 | 真实安装入口、本地模拟响应。每端 8 次请求，同意、分歧、多数和不透明家族拒绝的 CLI 退出码依次为 0、1、0、2 |
| `node scripts/verify-desktop-hosts.mjs` 加两个安装路径 | 0 | 独立 OpenCode 及 WorkBuddy 的 project 和 user 连接器均通过 |
| `node scripts/verify-dsh-host.mjs` | 0 | 真实 0.3.0-rc.4 headless，模拟模型和复审，正例与两个拒绝分支通过 |
| `pnpm check:live`、`pnpm check:daily`、`pnpm check:limits`、`pnpm check:desktop`、`pnpm check:reports docs/demo` | 0 | 旧版实测、签名与模拟演练报告回归 |
| `pnpm check:secrets`、`node scripts/release-manifest.mjs`、`git diff --check` | 0 | 工作树、暂存区与包内文件扫描，画像清单及差异格式核对 |

宿主真实模型数据来自分批调用生产桥和团队编排函数。完整 CLI 与模拟上游的联调单列。GUI、真实聚合网关、未安装宿主以及与其他助手的同题同时同预算对比待验。

## 历史封包验收

2026-12-20，Windows、Node 22.23.5、pnpm 12.21.0。下表和目录清单为 0.3.0 封包时记录，后续[桌面宿主实测](DESKTOP_HOSTS.md)单独记账。

**桌面增量验收**　203 个测试通过，66 个 CLI 冒烟检查通过。WorkBuddy 5.13.2 随附引擎的 user 和 project 连接器、OpenCode 2.6.5 的独立 CLI 会话均通过回环工具往返。另用两款引擎驱动厂商模型完成 76 次付费请求，包含超轮、错误和截断。可用 `pnpm check:desktop` 复算 36 个工具观测值和费用。

| 0.3.0 本地验收 | 退出码 | 结果 |
| --- | ---: | --- |
| `pnpm build`、`pnpm typecheck`、`pnpm lint` | 0 | 93 个源码文件，AST 检查 0 错误 |
| `pnpm test` | 0 | 196/196，无失败和跳过。覆盖首稿调参、预算、复审、假凭据保护和离线复用 |
| `pnpm smoke` | 0 | 65 个进程包含正例和预期拒绝。新策略、--config、--require-cross-family、--draft 2048、reuse 摘要预览及换表返回 0。错配端点参数、未获准摘要、无第二家族的强制异源请求返回 2 |
| `pnpm check:limits` | 0 | 三份封签，927 次接口用量，58 个新任务，公开契约隔离，代码参考解和 12 批离线复算 |
| `pnpm check:daily`、`pnpm check:live`、`pnpm check:reports docs/demo` | 0 | 旧版数据和演练报告仍可复核 |
| `node scripts/verify-dsh-host.mjs` | 0 | 实机 DSH 0.3.0-rc.4 headless，模型和复审为回环模拟，正例通过，负例按预期被挡住 |

[模型调参](LIMITS.md)实际使用核心 Session 直连官方端点。DSH 开启前后的真实模型增益仍待实测。宿主参数建议都是待应用的配置提示。真实工作区和用户凭据未进入公开数据。首次回归发现 assist 复用 review 的 --policy 破坏旧接口，已改用独立的 --require-cross-family 并保留原测试。

## 0.2.0 历史验收

2026-12-20，Windows、Node v22.23.5、pnpm 12.21.0。日常任务的主测、千问中断和补测、追加题、计价及客户端对照见[实测报告](DAILY.md)。旧版结果保留在本页下方。

| 0.2.0 验收 | 退出码 | 结果 |
| --- | ---: | --- |
| `pnpm build`、`pnpm typecheck`、`pnpm lint` | 0 | 71 个源码文件通过 AST 检查 |
| `pnpm test` | 0 | 145/145，零跳过。含真实 QuickJS WASM、MCP stdio、逐题重跑脚本和隔离回环 HTTP |
| `pnpm smoke` | 0 | 47 个子进程，含预期拒绝和阻塞 |
| `pnpm check:daily` | 0 | 48 道主测、12 道追加题、两份封签、两份交互页，894 条 API 调用记录 |
| `pnpm check:live`、`pnpm check:reports docs/demo` | 0 | 既有五份实测归档和带水印的演练报告仍可复核 |
| `node scripts/release-manifest.mjs` | 0 | 配置资源与版本清单一致 |
| `node scripts/verify-dsh-host.mjs` | 0 | 实机 DSH 0.3.0-rc.4，临时 profile，模型与复审为回环模拟。正例通过，篡改和失败测试均被拒绝 |

真实执行的 CLI 冒烟包括 `init --single --model deepseekv4.1flash`、`init --aggregator --no-probe --models deepseek=deepseek-flash,qwen=qwen3,glm=glm-5`、`init --multi`、`compile --target workbuddy --dry-run`、`compile --target generic`、`update --target generic --dry-run`、`rollback`、`assist --brief` 和 `assist --input` 两种策略，均返回 0。隔离 HTTP 测试中 `assist --mode live`、`update --probe`、`calibrate`、`watch`、`propose-update`、`export-profile` 返回 0。缺少双上限的 assist、重复输入、无预算 probe 返回 2。

日常模型实测直接复用预算、会话和结构化求解模块。千问缺额时新题首请求报错并停止，保留预留不清零。账户恢复后 65 次补测调用完成，进程返回 0，其中一题工具输出无效。Codex 的一个批处理进程遇到其他分片已持有的题号锁后退出，分片独立完成，按题面摘要复核两个客户端均有 19 份唯一回执。未将客户端作答计为其 MCP 插件联调。真实界面和远程 CI 边界见[兼容矩阵](COMPATIBILITY.md)。

## 0.1.2 历史验收

在 Windows 上运行，工作站本地日期 2026-12-20。Node v22.23.5、pnpm 12.21.0、Git 2.56.1.windows.1、TypeScript 5.9.3。这里记录最终验收及发布复核命令和结果。实现过程中修正了编译选项、扫描误报、断点指纹、跨臂熔断和空测试文件等问题，以下均以修订后的重跑为准。

**工程验收与厂商实测分开统计。** 113 项测试及 42 个冒烟子进程在本机离线运行，使用 live 协议的工程测试仅访问隔离回环服务。四家官方 API 的 285 条评测结果、费用和失败案例详见[实测档案](LIVE_RUN.md)。人工夹具标记为 DEMO / FIXTURE — NOT LIVE BENCHMARK。

## 验收总表

| 命令 | 退出码 | 核对结果 |
| --- | --- | --- |
| `pnpm install --ignore-scripts` | 0 | 首次安装本仓库依赖 |
| `pnpm install --frozen-lockfile` | 0 | 锁定依赖可复用 |
| `pnpm build` | 0 | 生成 ESM 与类型声明 |
| `pnpm typecheck` | 0 | 严格类型检查 |
| `pnpm lint` | 0 | 51 个源码文件，0 错误 |
| `pnpm test` | 0 | 113 项，113 通过，0 失败，0 取消，0 跳过，0 待办 |
| `pnpm smoke` | 0 | 42 个进程退出码符合预期，含故意拒绝和阻塞 |
| `pnpm cn-frontier bench run --mode fixture` | 0 | 15 题 × 2 臂，海外参考跳过 |
| `pnpm cn-frontier report --mode fixture` | 0 | 仅从封存 Trace 重建 |
| `pnpm check:reports .cn-frontier/fixture` | 0 | 哈希链、XML、HTML、脚本摘要、水印、外链与 30 项结果 |
| `pnpm cn-frontier report --mode fixture --out docs/demo` | 0 | 生成仓库内示例图与单文件回放 |
| `pnpm check:reports docs/demo` | 0 | 将同一份 Trace 与快照放回示例目录后复核 |
| `node scripts/prepare-study.mjs .release/study-copy` | 0 | 新建复现配置和 Qwen 提示覆盖，无请求 |
| `pnpm check:live` | 0 | 离线复核 5 份封签、285 个首发请求摘要、379 条计价记录、10 幅 SVG、5 份 HTML 和三份对照报告。另核对 66 次辅助调用的汇总费用 |
| `node scripts/verify-dsh-host.mjs` | 0 | 真实 DSH 0.3.0-rc.4，临时 profile、回环模型，详见下文 |
| `node scripts/release-manifest.mjs --write` | 0 | 生成发行资源清单 |
| `node scripts/release-manifest.mjs` | 0 | SHA-256 与 8 份画像、预设、两个 Schema 一致 |
| `pnpm check:secrets` | 0 | 251 个路径与 195 份暂存内容，0 个已知凭据模式命中 |
| `git diff --cached --check` | 0 | 暂存文件无空白错误 |
| `pnpm pack --pack-destination .release` | 0 | 生成 npm 本地安装包，包含 .env.example、插件、题目、Schema 和 CLI |

示例可下载 [Trace](demo/trace.jsonl)、[快照](demo/snapshot.json) 和 [HTML](demo/report.html)。GitHub 未必直接展示交互文件，可下载后在本机浏览器打开。示例的 SHA-256 快照摘要为 `f7ccbfd9f51b2f7f755ab5ecfe4ccd7e6693c9ada0e6e01089710232c56a868e`。

## 实测与报告命令

首轮和复测使用相同配置。第三轮刻意调整输出上限和复审方式。运行器直接调用同一套 `withBudget`、`probe`、`calibrate`、`runBench` 和 `report`。本机授权账本及运行器未打包。公开复现入口见[实测档案](LIVE_RUN.md)。进程 0 表示完成执行，不能将进程成功计作每题均通过。

| 本机实测阶段 | 已核实的回执 |
| --- | --- |
| pilot1、pilot2 | 5 次预检回执，含 1 次 Kimi 复核 |
| probe1 | 16 份探针用量，4 份合成观测摘要 |
| calibration1、calibration2 | 25 + 8 次，含首次 DeepSeek 截断。完成 4 套双轮 A/B |
| `node .cn-frontier/trial/run.mjs round1` | 完成 75 个结果，93 次用量，可验签 |
| `node .cn-frontier/trial/run.mjs round2` | 完成 75 个结果，93 次用量，可验签 |
| `node .cn-frontier/trial/run.mjs round3` | 退出 0，75 个结果，102 次用量，可验签 |
| `node .cn-frontier/trial/flash-extension.mjs` | 退出 0，4 次探针、8 次校准、两次 15 题双臂测试，103 次用量。单家族标记为 same_family_degraded |

以下均为本轮实际退出码。调试时曾在 SVG 生成前运行校验，因缺文件退出 1。完整生成后重新验签和检查全部通过。

```text
exit=0  pnpm cn-frontier report --mode live --trace docs/live/round1/trace.jsonl --out docs/live/round1 --readme README.md
exit=0  pnpm cn-frontier report --mode live --trace docs/live/round2/trace.jsonl --out docs/live/round2
exit=0  pnpm cn-frontier report --mode live --trace docs/live/round3/trace.jsonl --out docs/live/round3
exit=0  pnpm cn-frontier drift --mode live --before docs/live/round1/snapshot.json --after docs/live/round2/snapshot.json --out docs/live/repeat.md
exit=0  pnpm cn-frontier drift --mode live --before docs/live/round2/snapshot.json --after docs/live/round3/snapshot.json --out docs/live/experiment.md
exit=0  pnpm cn-frontier report --mode live --trace docs/live/flash1/trace.jsonl --out docs/live/flash1
exit=0  pnpm cn-frontier report --mode live --trace docs/live/flash2/trace.jsonl --out docs/live/flash2
exit=0  pnpm cn-frontier drift --mode live --before docs/live/flash1/snapshot.json --after docs/live/flash2/snapshot.json --out docs/live/flash-repeat.md
exit=0  pnpm check:live
```

在独立 headless Edge 配置中通过调试管道加载本地报告，检查状态与系列筛选、展开、折叠和回放进度。前三轮各为 75 条，Flash 两轮各为 30 条。筛选补强组后均为 15 条，进一步筛选拒绝后依次为 0、0、12、0、0 条。已查看浏览器渲染的成本图。未使用个人浏览器资料。

## 设计与行为

`core` 用模型家族判定独立性，显式保留同族降级。模型参数、角色、修复开关和不可截断的上下文契约从受检画像编译。`adapters` 把这套逻辑提供给 CLI、stdio MCP、dsh 及宿主静态规则。更新使用内容摘要、独立版本目录、原子指针与健康检查。密钥仅在授权请求构造时取自环境。GapBench 先运行独立编译器、WASM 受限环境、Schema 或数值裁判，复审无法改写失败结论。事件记录与用量分别可查。真实出榜应固定签名者公钥并保留服务方计费证据。

验证了单聚合配置的两个家族可交叉复核，以及同族不同尺寸和不同地址仍无法满足强制异源策略。临时 Git 用例中，正常变更通过。未跟踪源码、测试哈希变化、单测失败、没有测试统计、Node 把空文件计作通过等均返回拒绝。强制同族互审与未授权探针均被阻塞。模型配置、时间预算和覆盖画像变化不允许混入原有运行。

## CLI 与 Git 实际进程回执

以下摘自 `scripts/smoke.mjs` 的最终运行。首轮初始化、聚合、多厂商和门禁使用临时项目。脚本以 Node 调用已构建命令入口，输出中简写为 cn-frontier。相同的 review 命令分别在不同工作树条件下调用。

```text
exit=0  cn-frontier init --single --local --model qwen3:8b
exit=0  cn-frontier doctor
exit=0  cn-frontier profile validate
exit=0  cn-frontier profile compile --client ci --task code
exit=0  cn-frontier compile --context contract.json --tool-json raw.txt --schema schema.json
exit=0  cn-frontier compile --target opencode --goal efficiency --task simple --risk low --out drafts/opencode
exit=0  cn-frontier compile --target cline --goal efficiency --task simple --risk low --out drafts/cline
exit=0  cn-frontier compile --target claude-code --goal efficiency --task simple --risk low --out drafts/claude-code
exit=0  cn-frontier compile --target generic --goal efficiency --task simple --risk low --out drafts/generic
exit=0  cn-frontier compile --target workbuddy --models-path models.json --out drafts/wb --dry-run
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

## 维护者闭环

`pnpm test` 中的维护者集成测试以白名单环境启动以下 CLI 子进程。下文模型 ID、价格配置和预算都是合成测试输入。首个命令在发出请求前拒绝，其余只使用受控的本机回环。模拟探针四次、校准八次，均无真实模型请求。

```text
exit=2  cn-frontier update --probe --target ci --model private-v6
exit=0  cn-frontier update --target ci --model private-v6 --dry-run
exit=0  cn-frontier update --probe --target ci --model private-v6 --max-budget 1 --max-calls 4
exit=0  cn-frontier compile --target ci
exit=0  cn-frontier calibrate --model private-v6 --rounds 2 --max-budget 1 --max-calls 8
exit=0  cn-frontier watch --catalog catalog.json
exit=0  cn-frontier propose-update --profile local-profiles/<id-sha256>.json --out propose-update
exit=0  cn-frontier export-profile --profile local-profiles/<id-sha256>.json --out export-profile
```

## 真实 dsh 宿主回执

**DEMO / FIXTURE — NOT LIVE BENCHMARK**。宿主三个进程均正常退出。拒绝由工具业务状态、测试进程退出码和复审请求计数共同判定，不能仅看 headless 进程退出码。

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

## 本地安装包复核

另建独立的测试目录，package.json 仅依赖本地 tgz。安装后通过实际命令 shim 和包内插件验证，在受信临时目录中得到以下结果。

```text
exit=0  pnpm install --offline --ignore-scripts --ignore-workspace
exit=0  cn-frontier init --single --local --model qwen3:8b
exit=0  cn-frontier update --target generic --dry-run
exit=0  cn-frontier bench run --mode fixture --task 11-all-callers
exit=0  cn-frontier report --mode live --trace node_modules/cn-frontier/docs/live/round3/trace.jsonl --out rereport
exit=0  node node_modules/cn-frontier/scripts/verify-dsh-host.mjs
```

安装包重建的第三轮 HTML 与归档文件 SHA-256 一致。源码 ZIP 解压后独立运行 `pnpm install --offline --frozen-lockfile`、`pnpm build`、`pnpm check:live` 和 `pnpm check:reports docs/demo`，均退出 0。

## 尚未验证

- 已完成四家直连的三轮实测和单独两轮 Flash 实测。聚合端点只验证了本地回环、映射和跨家族判定。其他厂商、海外参考及聚合服务实费推理为 `PENDING_LIVE_RUN`。没有核对账户实际扣费，也无法由别名独立证明权重。
- WorkBuddy 和 OpenCode 的桌面交互待验，未改动实际桌面宿主配置。Cline、Claude Code 和其他通用客户端为 `PENDING_REAL_HOST_SMOKE`。dsh 只验了上述 Windows headless 版本。
- GitHub Actions 的三平台矩阵和手动模型维护工作流尚未在线运行。没有发布 npm、创建公开仓库、推送分支、合并或安装全局工具。macOS 和 Linux 主机兼容性仍需实际运行确认。
- 公开签名只验证持钥者签发的内容。基准可被背题，独立复核仍需不同日期、相同任务快照、已固定的模型版本和可信账单。基线信任、终端安全和非标准计费限制见 [SECURITY](../SECURITY.md) 与 [基准规范](BENCHMARK.md)。

## 全部测试名称

<details>
<summary>展开 113 个通过项</summary>

```text
ok 1 - CLI rejects incomplete or inapplicable cumulative budget switches before any dispatch
ok 2 - CLI shares call limits across arms, review and later runs while keeping costs separate from the ceiling
ok 3 - CLI charges truncated responses and preserves the hard request count across processes
ok 4 - CLI missing usage preserves the reservation and blocks further requests with the same book
ok 5 - Omitted zero cache reads are inferred only on the official Kimi rate card
ok 6 - one aggregator key spans families, sizes and aliases never authorize same-family review
ok 7 - all terminal states immutable and no direct jump to PASSED
ok 8 - seven failure classes select distinct recovery policies and trip a per-model circuit
ok 9 - uncertain cost is not free and cache discounts use reported splits only
ok 10 - foreign keys, strings and contradictory verdicts fail strict review decoding
ok 11 - secret scanner removes nested credentials, private blocks and configured secrets
ok 12 - unknown test formats, multiple TAP footers and skipped branches cannot count as success
ok 13 - confidential policy and unpriced hard cap stop before network
ok 14 - fresh blind reviewer receives only redacted requirement, diff and evidence and bounded feedback
ok 15 - drift shows cache bounds and only warns about a definite increase
ok 16 - drift respects currency, unknown evidence, zero and display precision
ok 17 - drift identifies a changed configuration and tariff without attributing outcomes to new weights
ok 18 - same-family order does not cross-pair models, and missing tasks are not regressions
ok 19 - drift escapes presentation data and rejects different task digests
ok 20 - DSH linked manifest declares a bundle layer and resolves the compiled Cordis entry
ok 21 - DSH stays inert outside the opted-in project, registers namespaced tools and rejects unsafe arguments
ok 22 - all client exports share the compiled profile, without endpoint or credential references
ok 23 - generic, Cursor, Trae and unknown hosts get a portable checklist and fixed output names
ok 24 - export preflights the whole target set
ok 25 - export does not follow linked Cline workspace rule directories
ok 26 - Equal and adjacent points keep exact coordinates while badges remain disjoint
ok 27 - Currency panels separate identical prices. Partial or invalid pricing stays off the frontier
ok 28 - Long Unicode deployment names and markup stay inert in chart, fee table and searchable trace
ok 29 - Fixture mode forces the watermark even for hand-built inputs missing presentation metadata
ok 30 - live Tier 1 keeps degraded family identity on both charts and the HTML summary
ok 31 - An unknown cache price produces separate bounds, never a precise frontier observation
ok 32 - Bounds include known calls in the same ledger and other tasks without double counting
ok 33 - Incomplete usage, unrelated caps, inconsistent units and invalid bounds stay unpriced
ok 34 - Cost uncertainty is a horizontal interval in data coordinates with two caps and no midpoint
ok 35 - The frontier ignores even a cheaper, higher-scoring interval and distinguishes a single frontier point
ok 36 - Crowded high pass rates leave the full span and endpoints clear of all callouts
ok 37 - probe refuses unknown prices, bad budgets, insufficient calls, or confidential cloud before sending
ok 38 - probe measures synthetic observations only, drops raw text and scopes profile to a local model
ok 39 - a redirect or missing usage stops subsequent probes and writes no local profile
ok 40 - calibration alternates A/B order and marks ties, harm, saturation, gains and jitter separately
ok 41 - offline inventory produces unverified draft additions, revisions, and retirement candidates
ok 42 - both sharing commands fail closed on decoded secrets and generate review-only artifacts
ok 43 - offline CLI maintenance lifecycle uses only the explicit loopback endpoint
ok 44 - MCP stdio negotiates, advertises all five tools, serves offline calls and confines paths
ok 45 - MCP framing recovers from bad requests, ignores notifications and negotiates older versions
ok 46 - MCP prompts/list and prompts/get compile four user templates without running the tools
ok 47 - profiles are strict, have explicit unknown rates, and return isolated snapshots
ok 48 - mapping inspects the slug, filters non-chat models and declines ambiguous derivatives
ok 49 - tier 1 aliases across credentials or hosts remain same-family degraded
ok 50 - Flash 1214 resolves only on the official endpoint and cannot be counted twice
ok 51 - Flash and Pro share family, select by cost goal and image support, and require another family for cross-review
ok 52 - shared endpoint and key allow tier 2 blind review and tier 3 specialists
ok 53 - configuration rejects credentials, family mismatches, bad origins and partial prices
ok 54 - doctor separates declared and locally usable models; confidential cannot escape loopback
ok 55 - compile changes host dialect and task mode without inventing sampling settings
ok 56 - compression preserves contract, keeps latest complete turns and fails closed on overflow
ok 57 - repairs fenced, truncated nested arguments without corrupting strings or private metadata
ok 58 - only lossless coercion with a trusted nested tool schema
ok 59 - init single local is offline, preserves existing env template and never overwrites config
ok 60 - aggregator discovery uses one loopback request and imports only chat family slugs
ok 61 - discovery refuses redirects and gracefully falls back; explicit mapping overrides probes
ok 62 - environment configuration and direct multi staging never copy secret values
ok 63 - efficiency routes mechanical work to fast models; complex or high-risk tasks force escalation
ok 64 - validated family and local overrides compile in isolated concurrent async scopes
ok 65 - per-patch A/B switches preserve strict JSON checks and immutable context
ok 66 - scoped preset pack changes generated templates without changing bundled defaults
ok 67 - a gateway credential alone never picks a destination, even with an explicit probe flag
ok 68 - opaque single aliases never acquire a guessed family
ok 69 - non-billable diagnostics perform presence checks without retrieving key values
ok 70 - Pareto dominance handles empty data, ties, invalid observations and zeros
ok 71 - fixture replay has no fake costs, blocks HTML and SVG injection, README is idempotent
ok 72 - drift reports exact regressions, pricing and malformed-tool deltas, rejects mixed modes
ok 73 - resuming incomplete/tampered traces checks run identity and avoids replaying completed work
ok 74 - OpenAI loopback transport, one-model independent review, sealed live-format snapshot, wrong key rejected
ok 75 - GapBench catalog has unique IDs and stable digests across the five categories
ok 76 - independent locked positive/negative checks for 01-night-window
ok 77 - independent locked positive/negative checks for 02-late-redaction
ok 78 - independent locked positive/negative checks for 03-freeze-tariff
ok 79 - independent locked positive/negative checks for 04-ignore-duplicates
ok 80 - independent locked positive/negative checks for 05-partial-refund
ok 81 - independent locked positive/negative checks for 06-fail-closed
ok 82 - independent locked positive/negative checks for 07-split-dispatch
ok 83 - independent locked positive/negative checks for 08-ticket-escape
ok 84 - independent locked positive/negative checks for 09-stop-retrying
ok 85 - independent locked positive/negative checks for 10-replace-export
ok 86 - independent locked positive/negative checks for 11-all-callers
ok 87 - independent locked positive/negative checks for 12-duration-migration
ok 88 - independent locked positive/negative checks for 13-tax-bridge
ok 89 - independent locked positive/negative checks for 14-rider-conflict
ok 90 - independent locked positive/negative checks for 15-absent-disclosure
ok 91 - untrusted paths, deletion, oversized JSON and changed task digests fail closed
ok 92 - forbids external imports, compiler suppressions, and runaway guest code
ok 93 - an approved signature still needs its protected dependency at runtime
ok 94 - catalog blocks deleted tasks, oracle edits and regenerated per-task locks
ok 95 - correct source cannot buy permission to delete or weaken locked tests
ok 96 - a plain record cannot stand in for a thrown Error
ok 97 - aggregate precharge is durable, rejects excessive cost before dispatch and covers concurrent retries
ok 98 - settlement ignores cache discounts for ceilings and refuses unapproved model paths
ok 99 - bounded model dialects keep a single generation cap and drop unsupported switches
ok 100 - DeepSeek Flash 1214 uses the official effort and temperature switches only for direct requests
ok 101 - paid text budgets forbid add-on products and untrusted price declarations
ok 102 - a new process may not drop an approved deployment policy or inherit a detached writer
ok 103 - a gateway cannot write arbitrary model text or finish reasons to the ledger
ok 104 - read-only detector inspects presence without ever reading key values, unknown host becomes generic
ok 105 - dry run does not write and unknown host major gets draft files only
ok 106 - untrusted, corrupted and schema-invalid releases fail before any write
ok 107 - snapshot switch, backup, failed post-check and repeated rollback preserve overrides and user config
ok 108 - WorkBuddy export creates two connector examples and a credential-free model patch only
ok 109 - WorkBuddy distinguishes V4.1 Flash image support from V4 Pro text-only capabilities
ok 110 - WorkBuddy dry run emits an additive diff. Explicit apply backs up byte-exact input and is idempotent
ok 111 - WorkBuddy refuses ambiguous versions, unknown schemas, duplicate keys, links and credential rebinding
ok 112 - WorkBuddy confidential exports exclude remote endpoints and refuse conflicting draft edits
ok 113 - WorkBuddy connector command reaches CLI MCP, lists tools and prompts, and rejects a different workspace
```

</details>

## 完整源码目录

版本库包含 195 个文件。此处排除依赖、构建目录、私有运行数据和本地压缩包。

```text
cn-frontier/
├─ .env.example
├─ .gitattributes
├─ .github/
│  └─ workflows/
│     ├─ ci.yml
│     └─ model-watch.yml
├─ .gitignore
├─ CONTRIBUTING.md
├─ LICENSE
├─ README.en.md
├─ README.md
├─ SECURITY.md
├─ docs/
│  ├─ ARCHITECTURE.md
│  ├─ BENCHMARK.md
│  ├─ CLIENTS.md
│  ├─ COMPATIBILITY.md
│  ├─ DSH_E2E_CHECKLIST.md
│  ├─ LIVE_RUN.md
│  ├─ MAINTAINERS.md
│  ├─ PROFILES.md
│  ├─ TASK_SPEC.md
│  ├─ UPDATE.md
│  ├─ VERIFICATION.md
│  ├─ WORKBUDDY.md
│  ├─ demo/
│  │  ├─ failures.svg
│  │  ├─ pareto.svg
│  │  ├─ report.html
│  │  ├─ snapshot.json
│  │  └─ trace.jsonl
│  ├─ live/
│  │  ├─ experiment.md
│  │  ├─ flash-observations.json
│  │  ├─ flash-repeat.md
│  │  ├─ flash.json
│  │  ├─ flash1/
│  │  │  ├─ failures.svg
│  │  │  ├─ pareto.svg
│  │  │  ├─ report.html
│  │  │  ├─ snapshot.json
│  │  │  └─ trace.jsonl
│  │  ├─ flash2/
│  │  │  ├─ failures.svg
│  │  │  ├─ pareto.svg
│  │  │  ├─ report.html
│  │  │  ├─ snapshot.json
│  │  │  └─ trace.jsonl
│  │  ├─ observations.json
│  │  ├─ preflight-usage.json
│  │  ├─ repeat.md
│  │  ├─ replication.json
│  │  ├─ round1/
│  │  │  ├─ failures.svg
│  │  │  ├─ pareto.svg
│  │  │  ├─ report.html
│  │  │  ├─ snapshot.json
│  │  │  └─ trace.jsonl
│  │  ├─ round2/
│  │  │  ├─ failures.svg
│  │  │  ├─ pareto.svg
│  │  │  ├─ report.html
│  │  │  ├─ snapshot.json
│  │  │  └─ trace.jsonl
│  │  └─ round3/
│  │     ├─ failures.svg
│  │     ├─ pareto.svg
│  │     ├─ report.html
│  │     ├─ snapshot.json
│  │     └─ trace.jsonl
│  └─ overview.svg
├─ package.json
├─ packages/
│  ├─ adapters/
│  │  ├─ dsh-plugin/
│  │  │  ├─ cordis.patch.yml
│  │  │  ├─ index.js
│  │  │  └─ package.json
│  │  ├─ mcp-server/
│  │  │  └─ README.md
│  │  ├─ package.json
│  │  └─ src/
│  │     ├─ cli.ts
│  │     ├─ detect.ts
│  │     ├─ drift.ts
│  │     ├─ dsh.ts
│  │     ├─ exporters.ts
│  │     ├─ mcp.ts
│  │     ├─ report.ts
│  │     ├─ tools.ts
│  │     ├─ update.ts
│  │     └─ workbuddy.ts
│  ├─ core/
│  │  ├─ package.json
│  │  └─ src/
│  │     ├─ engine.ts
│  │     ├─ index.ts
│  │     ├─ maintenance.ts
│  │     ├─ maintenanceFiles.ts
│  │     ├─ profileCatalog.ts
│  │     ├─ profileConfig.ts
│  │     ├─ profileTools.ts
│  │     ├─ profiles.ts
│  │     ├─ review.ts
│  │     ├─ security.ts
│  │     ├─ spend.ts
│  │     └─ state.ts
│  └─ gapbench/
│     ├─ package.json
│     ├─ src/
│     │  ├─ corpus.ts
│     │  ├─ isolate.ts
│     │  ├─ judge.ts
│     │  ├─ run.ts
│     │  ├─ sandbox.ts
│     │  └─ trace.ts
│     └─ tasks/
│        ├─ 01-night-window/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 02-late-redaction/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 03-freeze-tariff/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 04-ignore-duplicates/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 05-partial-refund/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 06-fail-closed/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 07-split-dispatch/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 08-ticket-escape/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 09-stop-retrying/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 10-replace-export/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 11-all-callers/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 12-duration-migration/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 13-tax-bridge/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 14-rider-conflict/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        ├─ 15-absent-disclosure/
│        │  ├─ fixtures.json
│        │  ├─ lock.json
│        │  ├─ oracle.json
│        │  └─ task.json
│        └─ catalog.json
├─ pnpm-lock.yaml
├─ pnpm-workspace.yaml
├─ presets/
│  ├─ aggregators.json
│  └─ schema.json
├─ profiles/
│  ├─ deepseek.json
│  ├─ glm.json
│  ├─ hunyuan.json
│  ├─ kimi.json
│  ├─ local.json
│  ├─ minimax.json
│  ├─ qwen.json
│  ├─ schema.json
│  └─ seed.json
├─ release.json
├─ scripts/
│  ├─ check-live.mjs
│  ├─ check-reports.mjs
│  ├─ check-secrets.mjs
│  ├─ lint.mjs
│  ├─ prepare-study.mjs
│  ├─ release-manifest.mjs
│  ├─ smoke.mjs
│  └─ verify-dsh-host.mjs
├─ tests/
│  ├─ cli-spend.test.ts
│  ├─ core.test.ts
│  ├─ drift-live.test.ts
│  ├─ dsh.test.ts
│  ├─ exporters.test.ts
│  ├─ live-report.test.ts
│  ├─ maintenance.test.ts
│  ├─ mcp.test.ts
│  ├─ profiles.test.ts
│  ├─ reports.test.ts
│  ├─ sandbox.test.ts
│  ├─ spend.test.ts
│  ├─ update.test.ts
│  └─ workbuddy.test.ts
└─ tsconfig.json
```

## 接入获准的真实端点后

先在本机配置中核准模型别名、人民币价格、数据权限和预算，再按获准总额调整示例。缺少价格时，累计模式会在发出对应请求前拒绝。

```sh
pnpm cn-frontier bench run --mode live --max-budget 5 --max-calls 120 --max-output 4096 --budget-file .cn-frontier/spend.json --retries 1 --concurrency 3 --timeout-ms 150000
pnpm cn-frontier report --mode live --out docs/latest --readme README.md
node scripts/verify-dsh-host.mjs
```
