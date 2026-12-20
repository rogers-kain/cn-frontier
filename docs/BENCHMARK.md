# 从证据门禁到版本漂移

## 复核一个仓库

在可信 Git 根执行。默认比较 HEAD 与已跟踪工作树，涵盖暂存和未暂存变更。分支 CI 传入可信合并基点作为 `--base`。新增源码先用 `git add -N path/to/file` 使其进入差异。只接受有可审差异、可核验结果和完整基线的运行。

```sh
cn-frontier review --mode fixture --requirement "余额变动不得丢失小数"
cn-frontier review --mode live --base HEAD --author deepseek-flash --requirement "余额变动不得丢失小数"
cn-frontier review --mode live --base HEAD --tests tests/billing.test.js --requirement "验收退款" -- node --test --test-reporter=tap tests/billing.test.js
```

- 默认锁定 tests、spec、__tests__ 等目录与 test/spec 文件，`--tests` 用逗号补充精确路径。默认运行匹配的 .test.js、.spec.js 及 cjs/mjs 变体。测试须先在独立的可信提交建立或更新。哈希按文件字节计算，跨平台建议锁定 LF。外部命令使用可执行文件与参数向量，不经命令行解释器。仅在审核过的可信项目执行。
- 支持 Node TAP 汇总或包含 numTotalTests、numFailedTests、numPendingTests 和可选 numTodoTests 的单个 JSON 对象。多份冲突摘要、没有统计、跳过、失败、非零退出和测试哈希变化均拒绝。默认锁定冻结全部测试，对部分套件指定命令时覆盖范围由调用方负责。
- `--author` 应与实际产出变更的配置 ID 一致。省略时按当前路由推断，并在 roles 标记。仅凭提交无法确定编写者。作者解释不会进入独立复核请求。盲审拒绝不一致字段与重复键。模型没有权力覆盖确定性拒绝。fixture 模式只验证本地证据，禁止用它证明线上审批。
- `.cn-frontier/review.jsonl` 记录状态机、裁决和脱敏证据。CLI 返回 0、1、2 分别表示通过、拒绝和阻塞。无法执行、配置错误、缺少强制异源家族、请求超时或缺少可信账单会阻塞相应策略。
- 编译时可传 `--context contract.json`。文件含 `contract` 对象（字符串 requirement、字符串数组 acceptance 和 prohibitions）、按时间顺序排列的字符串数组 history 和整数 maxChars。保留完整契约和最新连续历史。固定部分无法放下时拒绝。传 `--tool-json args.txt --schema trusted-schema.json` 可测试工具参数修复。Schema 必须来自受信源。

## 回放与实测

```sh
pnpm cn-frontier bench run --mode fixture --concurrency 2
pnpm cn-frontier report --mode fixture
pnpm check:reports .cn-frontier/fixture
```

离线输出统一标记 **DEMO / FIXTURE — NOT LIVE BENCHMARK**。故意向两臂提供相同反例与有效解。校验器能否拦截反例由独立测试验证，每题的正解和反例都要跑。该演练不测模型智能，耗时、单价与实际 token 数均无线上含义。另见[四家直连的实测记录](LIVE_RUN.md)。

真实运行需自行核对批准的模型、费用、数据分级和出站地址。将 `--mode fixture` 改为 `--mode live`。每个可用国产配置跑一组 single-baseline，orchestrated-kit 按题路由作者和复审者。前沿参考臂通过单独的 `reference` 模型对象声明，提供 id、family、baseUrl、apiKeyEnv 和可选计价版本信息。无可用配置时在 skipped 中记录。参考模型不参与国产家族分级。

- 通过率以该臂所有题目为分母，含被拒绝和阻塞的尝试。基线一次生成，补强臂使用有界重试，先判题再按需复核。两者调用次数与费用可能不同。不存在自动给失败臂补分。出现 BLOCKED 时保留完整记录并退出 2，应先处理环境问题再公开。
- 每道题使用独立的受限环境。参数 `--concurrency` 取 1 到 16，默认 2。受限端点可设 1。`--timeout-ms` 限定每个会话的模型调用时间，`--retries` 受画像和程序上限共同约束，`--max-cost` 按单题单臂处理，按请求预估和已返回用量检查，不能替代整次运行的累计预算。探针和校准则会在发送前独立预留双预算。
- 默认写入 `.cn-frontier/<mode>/`，或显式指定 `--out`。完整运行包含 trace.jsonl、snapshot.json、pareto.svg、failures.svg 和 report.html。重跑前会把原产物归档到 history 子目录。未完成时加 `--resume` 继续。相同配置、题目、预算、程序及画像摘要才可继续。只恢复完整结果，断电时已发送但无结果的请求可能重新计费。先向服务方确认账单。损坏的哈希链必须保留待查。
- 单项成本为 (命中输入 × hit + 未命中输入 × miss + 输出 × output) / 1000000。逐次计入重试与复审。供应方未给缓存拆分且两档不同、价目缺失、用量不全或混币种时记为 null，不假设免费。Kimi K3.1 Pro 官方端点省略零命中字段的约定和 Qwen4 Max 不确定命中价的区间画法见[价目说明](LIVE_RUN.md)。按币种分区，只给完整成本画点。前沿选成本不高且通过率严格改善的观测。相同坐标看图下明细。价格、日期、来源和版本字段见[画像指南](PROFILES.md)。
- `pnpm cn-frontier report --mode live --out docs/latest --readme README.md` 只更新唯一标记块。发布时保留被引用的 SVG。自定义输入用 `--trace path/to/trace.jsonl`，模式以原始记录为准。

## 累计预算与中断恢复

下例与[实测配置](live/replication.json)一样使用人民币价卡。须事先核对价格、生效时段、区域及模型别名。默认初始化只填写引用，不写历史价格。没有可靠上界时应停在离线模式。

```sh
cn-frontier bench run --mode live --max-budget 5 --max-calls 120 --max-output 4096 --budget-file .cn-frontier/spend.json
```

- 仅显式使用 `--mode live` 时才会向模型发送题目。调用累计模式需要同时传金额和次数，省略账本路径时用 `.cn-frontier/spend.json`，省略输出上限时用 4096。直接执行不带预算的 `bench run --mode live` 仍会调用可用模型，且没有总额保护。默认回放不使用账本。
- 计费模式限单份文本生成，拒绝联网搜索、并行候选等未定价参数。每次请求预留输入上限为请求 JSON 的 UTF-8 字节数加 2048，超过 32768 拒绝。输出按声明上限加 64 预留，金额向上取整至微元。实际用量返回后按较高输入价结算，SDK 的 `allowed` 可声明部署白名单和更高单价。账本记录 `heldOrCharged`，成本图按返回的命中与未命中用量另算。
- 金额、次数和账本贯穿并发基线、补强、复审及重试。`update --probe` 和 `calibrate` 需显式传同一路径、金额和次数才会共享这笔额度。缺失用量的请求保留全部预留，成功响应无用量或超出可信边界会冻结账本。先核对供应方计费记录。额外产品、私有分词策略与网关附加费应在服务侧限额。
- 续跑时传完全相同的配置、账本和 `--resume`。更换空账本、篡改账本或修改总额将被拒绝。账本的 `.lock` 保护并发写入。异常退出后须先在原主机核实锁中 PID 的进程已结束，确认没有其他写入，保留账本和未返回请求的预留，再将残留锁文件改名归档。切勿清空账本来恢复任务。

## 封签与独立验证

每条事件包含前一摘要。完整快照同时绑定任务集、配置摘要、结果及事件链尾。live 在发布时加 Ed25519 签名。缺省生成一次性密钥且不落盘，公钥嵌入快照。正式发布用受保护的签名文件和独立渠道固定的公钥。

```sh
cn-frontier bench run --mode live --sign-key path/to/private.pem
cn-frontier report --trace runs/release/trace.jsonl --public-key path/to/trusted-public.pem --out docs/reproduced
cn-frontier drift --before runs/old/snapshot.json --after runs/new/snapshot.json --public-key path/to/trusted-public.pem --out drift.md
```

私钥由操作者安全保管，务必放在仓库外。独立验签能检测内容替换，证明受信签名者认可该快照。不能证明端点真的运行指定权重，也无法阻止有签署权的人制造结果。社区可信发布应同时保存不可变 CI 回执、计费证据、确切部署版本和第三方复跑。

漂移比较要求模式和题目摘要一致。按家族与共有任务比较，同族多条基线优先用唯一模型 ID 配对。无法区分的部署保留未配对状态。运行指纹差异会提示跨配置，价目区间重叠不报成本上升。工具题发生过格式畸形的题数除以该臂全部工具题数，包含成功修复的记录。报告列出通过率、成本、畸形率、具体改善与退化任务。出现退化题、畸形率升高或可比成本升高时给出告警。厂商别名可能未改，单次观测无法区分版本漂移、服务波动和随机性，正式结论需重复运行。
