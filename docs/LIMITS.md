# 把难度、正确率和费用放在一起看

2026-12-20 北京时间 · cn-frontier 0.3.0 · [离线交互对照](limits/index.html) · [首轮数据](limits/summary.json) · [追加数据](limits/followup-summary.json)

**调用路径**　这批 927 次接口请求由 cn-frontier 核心的 Session 直连厂商官方 API。它们没有通过 DSH 或其他宿主。真实 DSH 的独立联调使用回环模型与模拟复审，验证范围见[验收记录](VERIFICATION.md)。

**日常对账、汇总和排程先用 Flash 的默认执行优先。千问或 GLM 做多步题可以试 focus。** 两个家族都能用时，千问写、Flash 审在 10 道新题上首次全过，但最高档 4 题从首轮 4/4 降到复测 2/4。重要结果仍要用独立数据或程序验算。规则长期不变的重复工作，审核一次程序，再用 `reuse` 本地复算，省去逐批请求。

## 先试用

在已完成构建的源码根目录，以下命令都不调用模型。npm 包用户可以从包内 docs/examples 取示例，用已安装的 cn-frontier 替代 pnpm cn-frontier。

```sh
pnpm cn-frontier assist --input docs/examples/returns.json --config docs/examples/qwen-flash.json --strategy focus --require-cross-family
pnpm cn-frontier assist --input docs/examples/notice.json --strategy focus
node scripts/run-limits.mjs --model pair --arm focus --split confirm
```

第一条预览应显示作者 qwen4-max、复审 deepseek-flash、reviewMode 为 cross_family。离线只检查映射。实际运行时指定 `--require-cross-family` 会要求质量模式和两个可用家族，缺一个就在请求前停止。不指定时允许单模型，并显示 `same_family_degraded`。同家族不同型号不算异源。实际可用性与资费以账户为准。

**下面这条命令会计费。** 只在确认两家均可处理所提供材料、环境变量 DASHSCOPE_API_KEY 和 DEEPSEEK_API_KEY 已设置、[示例配置](examples/qwen-flash.json)中的预算价高于实际单价时执行。示例面向公开合成材料。只使用自己信任的配置，其中的端点会接收相应的授权请求。外部配置只在本次 assist 生效，不覆盖项目配置。

```sh
pnpm cn-frontier assist --input docs/examples/returns.json --config docs/examples/qwen-flash.json --strategy focus --require-cross-family --mode live --max-output 8192 --max-budget 2 --max-calls 10 --timeout-ms 300000
```

默认累计账本在 .cn-frontier/assist-spend.json。预算保守预留，每次调用前按最大输入及输出核对。账本额度和次数不能随下一次调用任意改变。只提供一个模型时去掉跨族约束，单独选择 `--model qwen4-max` 或 `--model deepseek-flash`。写作给出 `textRules` 时检查字数、必含和禁用段落、首尾。不评文字美感。程序任务在 `logic` 领域声明 1–8 个公开输入输出示例。每个候选要通过断网 QuickJS WASM 样例测试再接受复审。错误和异议最多触发两次修复。公开例子不保证泛化。

## 只改首稿参数，收益有多大

最后一轮复用同样 10 题，固定 focus 题面、提示、沙箱和复审，控制首稿参数。千问始终用北京直连 qwen4-max。单次上限 8,192，除非特别说明。以下是同一批题的调参结果，尚未拿另一批全新题验证最优档位。

| 模型与设置 | 通过 | 调用 | 总费用 ¥ | 每通过一题 ¥ |
| --- | ---: | ---: | ---: | ---: |
| 千问 control，全程关闭思考 | 4/10 | 27 | 0.654–0.761 | 0.1634–0.1903 |
| 千问首稿 1,024 | 8/10 | 25 | 1.042–1.047 | 0.1302–0.1309 |
| 千问首稿 2,048 | 10/10 | 25 | 1.087–1.256 | 0.1087–0.1256 |
| Flash 程序题，首稿关思考，限 3,072 | 3/4 | 10 | 0.091 | 0.0303 |
| Flash 程序题，首稿关思考，限 8,192 | 0/4 | 15 | 0.212 | 无通过题 |
| Flash 程序题，首稿 low，限 8,192 | 3/4 | 14 | 0.232 | 0.0772 |
| Flash 办公与运算，首稿 low | 5/6 | 15 | 0.154 | 0.0308 |
| Flash 办公与运算，首稿关思考 | 6/6 | 22 | 0.119 | 0.0199 |

千问 2,048 档第 5 档复测 3/4，9 次调用，¥0.536–0.587，confirm-work-f 再次计数出错。Flash low 第 5 档程序复测 1/2，6 次调用，¥0.113。Flash 关思考同时使用 temperature 0，low 不设温度。上限改变的两组都存在生成波动，无法证明扩大窗口本身导致退步。控制组 control 会关闭千问修复时的思考，而 `--draft off` 仅影响首稿。

**建议**　复杂核算、编程和多约束任务先单独试千问 2,048，再视费用和独立校验结果取舍。以下命令离线预览。显式数值档要求总输出上限至少再加 512 个 token。Flash 程序题需质量优先时选 low。可自动验算的简单提取才考虑 off。不要把每阶段思考都关掉。工作流仍需可执行样例、业务约束和独立复核。

```sh
pnpm cn-frontier assist --input docs/examples/returns.json --config docs/examples/qwen-flash.json --model qwen4-max --strategy focus --draft 2048
pnpm cn-frontier assist --input docs/examples/returns.json --config docs/examples/qwen-flash.json --model deepseek-flash --strategy focus --draft low
node scripts/run-limits.mjs --model qwen --arm focus --draft 2048 --split confirm
```

模型和官方端点需要同时匹配。网关、别名或不兼容模型会拒绝强制选档。未指定时使用原策略，避免破坏已有请求。千问单模型 2,048 的成绩不能套用到双家族流程，后者试验使用千问 1,024 首稿。DSH 与 MCP 的 frontier_compile_profile 返回 tuning 建议，标记 direct_api_only 与 applied 为 false。参数是否真正生效应以宿主发出的请求为准。

## 重复表格零模型调用

[示例规则](examples/returns.json)按订单统计净额与正余额订单数，退款用负数分。提供[人工编写的程序](examples/returns-program.json)方便直接复现，亦可传入已检查的 assist 程序结果 JSON。先核查源码、字段、边界和公开样例，再把预览得到的摘要保存在独立可信位置。不要每次都从待执行的文件动态计算批准值。

```sh
pnpm cn-frontier reuse --input docs/examples/returns.json --source docs/examples/returns-program.json
pnpm cn-frontier reuse --input docs/examples/returns.json --source docs/examples/returns-program.json --rows docs/examples/returns-rows.json --sha256 575550e9c9e100a110dcdac33bcc28b2ac5088427ef6d2fd1138ac4c1a606d05
```

新表输出应为 net 4300、open 1、calls 0、reviewMode null。每批先核对绑定程序和任务的摘要，再用隔离进程复跑三个公开样例，最后执行新表并校验字段。新表 JSON 只含 rows 数组，最多 500 行，题面加新表最多 23,500 字节。程序不超过 8 KiB，单次计算限 300 ms 和 16 MiB。运行 `node scripts/check-reuse.mjs` 用 12 批共 6,000 行合成数据与单独的 BigInt 分组计算对照，12/12 一致。这不包含初次开发、审核和本地计算时间成本。

## 新增 10 道难题

在程序与策略定稿后，由独立角色另出 4 道程序题、4 道运算题、2 道办公题，难度第 3 至 5 档，各档 3、3、4 题。三款模型同题并行。每格按整题计分，未交付和未通过隐藏检查均计失败。各策略都计入失败和重试费用。延迟为逐题耗时相加，含本地判分，不能当作并行的墙钟时间。

| 模型与策略 | 通过 | 调用 | 估算总费用 ¥ | 每通过一题 ¥ | 累计秒 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Flash classic | 8 | 20 | 0.485 | 0.0606 | 445 |
| Flash focus | 8 | 25 | 0.245 | 0.0306 | 233 |
| 千问 classic | 5 | 21 | 0.701–0.719 | 0.1401–0.1437 | 180 |
| 千问 control，关闭思考 | 4 | 27 | 0.654–0.761 | 0.1634–0.1903 | 163 |
| 千问 focus | 8 | 25 | 1.042–1.047 | 0.1302–0.1309 | 303 |
| 千问 focus + Flash 审 | 10 | 34 | 1.159–1.257 | 0.1159–0.1257 | 468 |
| GLM classic | 6 | 19 | 1.177 | 0.1962 | 323 |
| GLM focus | 9 | 29 | 1.374 | 0.1526 | 376 |

- Flash 总费用降约 49.5%，两组各自错了不同的两题。GLM 每通过一题费用约降 22%，总费用上升。千问 focus 相比 control 多答对 4 题。control 只移除显式思考预算，保留相同的任务、提示、样例和审查流程，未固定供应商随机性。
- 千问写、Flash 审的收益还需要重复检验。取第 5 档全部四道题，首轮与复测各 13 次调用，首轮费用 ¥0.591–0.624，复测 ¥0.668–0.702。第二次 confirm-js-d 在交付前失败，confirm-work-f 通过复审却没通过独立评分。两轮均答对的只有两题。相同首发请求也可能得到不同结果。
- 一道容易误判的工单题要求扣除跨周末、午休与重叠的等待时间，再用更正后的优先级结算。两款模型能给出正确的超时名单，却算错逐单分钟与合计。重要计费和排班应核对原始明细，不能只审结论。

## 18 道首轮留出题

最初用于检验 auto。看过这批结果后才设计 focus，因此 focus 在本表的表现带有调参偏差。前四档每档 3 题，第五档 6 题。classic 的 4 道第 1–4 档编程题先行补测，余下 14 题在追加授权后完成，没有重复计费。

| 模型与策略 | 全部 /18 | 代码 /7 | 办公 /4 | 运算 /7 | 调用 | 估算 ¥ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Flash classic | 17 | 6 | 4 | 7 | 33 | 0.607 |
| Flash auto | 13 | 4 | 4 | 5 | 53 | 0.619 |
| Flash focus | 13 | 3 | 3 | 7 | 51 | 0.460 |
| 千问 classic | 10 | 3 | 3 | 4 | 38 | 1.127–1.145 |
| 千问 auto | 5 | 3 | 2 | 0 | 51 | 1.711–1.819 |
| 千问 focus | 16 | 5 | 4 | 7 | 47 | 1.855–1.888 |

auto 的千问有 12 题被拦下，1 题交付后出错。前四档四道程序题上 Flash 单次生成 4/4，auto 3/4，千问分别为 3/4 和 2/4。有效的审核也可能误拒，额外流程不能保证更高通过率。保留默认执行优先，实验选项需主动启用。

## 早期五模型与成本试验

每款用同样的 5 道开发题，各档一题。按整题通过数和总费用列出，不适合用于模型排名。Qwen4 Max 在这两组均关闭原生思考。部分程序通过公开例子，仍在测试未展示的递归或状态输入时出错。Pro 在 adaptive 里发生 7 次输出截断。

| 模型 | adaptive 通过 /5 | 费用 ¥ | compact 通过 /5 | 费用 ¥ |
| --- | ---: | ---: | ---: | ---: |
| DeepSeek V4.1 Flash | 4 | 0.164 | 3 | 0.123 |
| Qwen4 Max | 4 | 0.309–0.314 | 2 | 0.365–0.370 |
| GLM-5.4 | 1 | 0.368 | 4 | 0.277 |
| Kimi K3.1 Pro | 4 | 1.004 | 4 | 0.832 |
| DeepSeek V4 Pro | 1 | 1.210 | 2 | 0.852 |

同题 cascade 补测 Flash 4/5、¥0.121，千问 3/5、¥0.330–0.340。再取[日常任务](DAILY.md)每类编号 2 和 6 的 16 题，Flash 原流程 16/16，34 次调用、69,714 输出 token、¥0.289。将所有请求改为关闭思考后只有 12/16，42 次调用、12,260 输出 token、¥0.074。总费用省约 74%，错了排程、表格、决策与客服各一题。未将一律关闭思考设为默认值。

![Flash 在 24 道开发题上的成本与通过率](limits/development.svg)

前四档开发题共 24 道。classic 22 题，adaptive 和 cascade 各 21 题。用开发结果选择规则，按既有首发记录回放的 auto 有 24 题通过。这个数字来自事后选择，不是新增调用或独立验证。18 道留出题显示实际效果低得多。初期试验保留当时的截断重试、复审长度和封装处理，发布版已对重复截断熔断、JSON 重复键和无效复审收紧限制。首请求可复算，不能据此断言所有历史后续请求会完全相同。

## 各策略具体做什么

| 名称 | 用法和边界 |
| --- | --- |
| classic | 评测试验对照，代码题仅给一次生成机会，其他题用原有 execute，文字规则在题面里。不能把这种单次代码生成当作正式复审。 |
| adaptive | 提供完整提示，适合时将重复表头压缩为列名和矩阵。Flash 直连先做短复核，格式无效才再审。 |
| compact | 简短提示。指定 DeepSeek 直连允许首稿关闭思考，限制至 3,072 个输出 token。 |
| cascade | 按题型控制快稿与短复核，先验证公开条件，失败后才追加工作。 |
| auto | 初版选择器。按模型、排程或决策领域和字段数在前述三个策略中选择。对 Flash 的代码任务至少四个字段，或其他程序任务至少六个字段，使用 adaptive。保留作复现对照。 |
| focus | 对有样例的程序索要纯函数体，附表运算提供原始行和 JSON body 约定，审查格式无效时允许一次重审。仅千问北京直连 qwen4-max 在需复核时使用 1,024 个思考 token，非截断修复升为 2,048，留不出 512 个回答 token 就关闭。复核不启用千问思考。 |
| control | 只用于评测，关闭 focus 的千问思考预算。 |

试验均在质量模式、单请求上限 8,192 输出 token、零传输重试下执行。GLM、Kimi 为低推理强度。DeepSeek 低推理或显式关闭。短复核的上限为 512 或 768。各档不是标准化难度量表。代码交付须通过全部独立用例，办公写作按事实和公开约束打分。无原始回答的评测只能验证保存的布尔结果与汇总，无法事后由第三方重判原答。未对 Codex、反重力或其他国产 Harness 运行这批题，旧版 60 题结果仅适用于[原对照](DAILY.md)。

## 成本与可复核性

三个封存阶段共 927 次真实调用，362 条试验记录，含同题多策略、历史日常子集和重复测试。新题库共 58 道，30 道开发、18 道留出、10 道追加。代码有 44 个公开样例和 130 个未发给模型的测试。只使用合成材料。模型所见为公开工作契约，参考答案和隐藏测试留在评分器。

前两阶段 836 次请求估算 ¥21.3254–21.7657，最后 91 次调参请求 ¥2.2991–2.5192，合计 ¥23.6245–24.2850。千问缓存命中按零到完整输入价计上下界。账本保守占用 ¥35.164930，加上此前 ¥33.196954 等于 ¥68.361884，包含历史 15 次无用量保留的 ¥5.434284。累计授权上限为 ¥70。未读取实际账户账单。试验分组有交叉，不能把各表金额再次累加。

价格单位为每百万 token 人民币，按命中输入、未命中输入、输出依次记录。2026-12-20 核对 [DeepSeek](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) 周日低谷 Flash 0.02 / 1 / 4、Pro 0.15 / 4.5 / 13.5，[千问](https://help.aliyun.com/zh/model-studio/qwen4-max) 0–10 / 10 / 30，[智谱](https://docs.bigmodel.cn/cn/guide/start/pricing.md) 2 / 8 / 28，[Kimi](https://platform.moonshot.cn/docs/pricing/chat) 1.3 / 13 / 68。费率和版本会变，运行前复核。相关参数见[千问兼容 API](https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions)和[DeepSeek 思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode)。

`pnpm check:limits` 核对题库、参考解、公开任务隔离、首发请求、结果布尔值、费用与图表。第一份[记录](limits/observations.json)及[封签](limits/seal.json)、追加[记录](limits/followup.json)及[封签](limits/followup-seal.json)、调参[记录](limits/tuning.json)及[封签](limits/tuning-seal.json)通过摘要串联。可从独立渠道固定公钥，用 `node scripts/check-limits.mjs 首轮公钥 追加公钥 调参公钥` 离线校验。自签名不能证明提供商身份、权重、实际扣款或发布者诚实。

需要重新实测时，从源码运行下面命令。必须使用新结果目录，跨轮复用同一预算文件和硬上限。示例仅供理解调用方式，实际消耗取决于模型和重试。不得把无用量故障算作免费。默认省略 live、预算和输出参数时只预览题量。

```sh
node scripts/run-limits.mjs --model pair --arm focus --split confirm --mode live --max-budget 5 --max-calls 55 --budget-file .cn-frontier/paired.json --out paired-results
```

实验思路参考[按难度分配推理量](https://arxiv.org/abs/2408.03314)、[模型级联](https://arxiv.org/abs/2305.05176)、[程序辅助计算](https://arxiv.org/abs/2211.10435)、[自我纠正的局限](https://arxiv.org/abs/2310.01798)与[终态验证](https://arxiv.org/abs/2406.12045)。上述百分比全部来自本项目，不能与其他榜单直接比较。
