# 0.4.0 · 在 WorkBuddy 与 OpenCode 里交付日常任务

[对照图表](host-final.html) · [按家族数量复核](HOST_CONFIRM.md) · [命令与发布验收](FINAL_ACCEPTANCE.md) · [上一轮对照](HOST_TEAMS.md)

## 先试一个任务

在源码根目录用 Node 22 及以上版本配合 pnpm 完成构建。下面的两次任务预览和证据回放全部离线。使用已安装的 CLI 时可将 `pnpm cn-frontier` 换成 `cn-frontier`，示例路径相对包根目录。

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm cn-frontier host-run --target workbuddy --brief docs/examples/public-brief.txt --config docs/examples/host-team.json
pnpm cn-frontier host-run --target opencode --input docs/host-confirm/service.json --config docs/examples/host-team.json
pnpm check:final
```

| 想完成的事 | 使用方法 | 看什么 |
| --- | --- | --- |
| 给居民写一则临时改址通知 | [公开原文](examples/public-brief.txt) 用 `--brief` 传入 | 直接保留原始要求。两份合法候选不同就列在 `alternatives` 中。即使相同也交人工定稿 |
| 核准退款、计划排班或按规定筛选 | 复制[公开示例](host-confirm/)并修改 `question`、`fields` 和可选的 `rows`，用 `--input` 指定 | 核对顺序、数值、单位和边界。结构不合法时拒收。各家族独立计算，按完整答案比较 |
| 只用一家模型 | 在[配置](examples/host-team.json)中保留可用部署，对应环境变量由凭据管理器注入 | 默认质量模式另开进程同族复核，记录 `same_family_degraded` |
| 有两个不同家族 | 保留两家，必要时加 `--require-cross-family` | `cross_family`。两份封闭答案冲突时查看 `disputed`，交人工核准 |
| 有三个以上家族 | 同一聚合网关可填多个底层家族 | 正常一致仅用两家。分歧时第三家盲算。确认输出到顶时可消耗该席位补位，见下文 |
| 节省日常成本 | 加 `--goal efficiency` | 简单低风险任务可省一次复核。中等题保留复核。WorkBuddy 的自动程序任务会精简临时指令 |

`--input` 与 `--brief` 必须二选一。原文仅支持用户指定的本地 UTF-8 纯文本，可有 BOM，最多 8,000 个 UTF-16 单元、21,000 字节。系统直接组织成待人工审核的中文写作任务，无需付费生成任务描述。对需要精确自动核验的题目，请写出结果字段。程序输入示例验证使用 `assist`。

### 看懂预览

- `configuredTier` 反映配置，`availableTier` 反映存在的环境变量和本地部署。无可用部署时显示 `planBasis: configured_only` 和阻断原因。预览无法得知余额、鉴权或服务状态。真实运行排除空白云凭据。
- `plan.minRequests` 表示完整交付至少需要的请求数，`maxRequests` 计入有条件的第三人、程序回退或计算器后续回答。`humanReview` 指必须由人定稿的任务。任何封闭题仍可能因分歧转交人工。
- `costEnvelope.ceilingCNY` 将所有角色、可选重试及默认输出 4,096 都按极值计算。没有可信价卡则为 null。它是保守上限。实际使用可按回执再算。
- `--strategy auto` 根据任务选程序或直答。`balanced` 要求直答，核算允许单轮计算器。`execute` 对适用领域要求交程序。只有 WorkBuddy 支持显式 `--compact-host`。默认质量模式不精简宿主指令。

### 在已安装的宿主中执行

**下方示例会产生费用。** 先核实配置文件中的官方地址、模型权限、人民币价卡和允许的开销。配置只保存环境变量名。只传可公开材料，题面可能出现在本机命令行和日志中。示例上限在同一账本累计。

```powershell
$limits = @('--runtime','auto','--mode','live','--config','docs/examples/host-team.json','--max-budget','5','--max-calls','12','--max-output','4096','--budget-file','.cn-frontier/host-spend.json')
pnpm cn-frontier host-run --target workbuddy --input docs/host-holdout/decision.json --goal efficiency @limits
pnpm cn-frontier host-run --target opencode --brief docs/examples/public-brief.txt @limits
```

`auto` 只选择 Windows 上唯一匹配已测元数据的 WorkBuddy 5.13.2（引擎 2.185.0）或 OpenCode Desktop 2.6.5。也可指定经核实的本机绝对路径，参见[安装与回环自检](HOST_TEAMS.md)。每次对话都使用临时用户目录和空项目。不会改动当前桌面会话的模型配置。

- 退出 0 表示预览成功或交付了结果。真实正确性仍须由任务验收确认。
- 退出 1 表示交人工。开放题可取回两份文案。封闭题没有共识时不给出强行拼接的答案。
- 退出 2 表示输入、授权、预算或执行被阻断。先按 `spend` 核对本次请求、预留和余额，`budget` 是累计数。用量缺失保留全额预留。更改配置、价卡或账本上限前先对账。

## 如何应对真实失败

- **程序稿格式**。在 8 KiB 上限内用 TypeScript 语法树识别同步函数体、单一 JS 代码块、函数或箭头包装和仅有 body 的 JSON。含多份程序、歧义包装、重复键或敏感值的稿件拒收。程序只进独立 QuickJS WASM 进程，执行限 300 毫秒、16 MiB，无宿主文件和网络。
- **成本与截断**。规则相同且列名同序的表格，只在节省超过 160 字节时以列名和行值展示。执行仍接收原始对象。程序格式、执行或字段失败可以全新会话回退一次，精简稿先恢复完整指令。鉴权、传输或计费异常直接停止。对已核实回执、底层家族匹配、明确因长度达到输出上限的自动程序任务，若有未使用的第三家且未锁定失效的作者，可以用它独立补位。补位后不再仲裁。截断稿不能投票，任何请求都不会自动增加用户授权上限。
- **规则遗漏**。在支持的千问北京官方部署上，无工具直答按字段使用严格 JSON Schema。简单阅读或客服题遇到例外、硬性否决时，给 1,024 个思考 token。中等题使用 2,048。合计受输出上限限制。GLM 和 Kimi 使用相应型号支持的低推理档。推理用量包含在输出内，不重复计价。

## 四道独立新题的单稿对照

2026-12-20。两款 Windows 随附引擎分别驱动 Qwen4 Max、GLM-5.4、Kimi K3.1 Pro。各模型使用官方端点。同一宿主、模型、题面各取一次受控对照和一次增强首稿，合计 48 次。宿主构建会话并提交请求，受限桥负责转发并校验最终事件。批处理复用生产执行模块。完整 CLI 的真实任务请看[七种配置实测](HOST_CONFIRM.md)。

对照关闭本项目增强，保留相同的空工作区、任务、输出上限和受限通信。增强组用 `auto`，WorkBuddy 另用精简宿主指令。两组的实现摘要不同，反映分阶段迭代。每个组合只测一次，不能把差异拆分归因给某条提示或推广到其他任务。GUI 没有参与。

| 分组 | 受控对照 | 增强 |
| --- | ---: | ---: |
| 全部配对 | 8/24 | 22/24 |
| 双方有可判分答案 | 8/17 | 16/17 |
| WorkBuddy | 4/12 | 12/12 |
| OpenCode | 4/12 | 10/12 |
| 千问 | 4/8 | 8/8 |
| 智谱 | 2/8 | 6/8 |
| Kimi | 2/8 | 8/8 |
| 积分流水 | 2/6 | 5/6 |
| 奖金分摊 | 6/6 | 6/6 |
| 物资装车 | 0/6 | 6/6 |
| 用电排期 | 0/6 | 5/6 |

在 24 对中，14 对由失败变为通过，8 对均通过，2 对均失败。对照答错 9 次、输出截断 5 次、2 次未取得服务回执。增强提交了 24 份可判分答案，智谱在 OpenCode 上的流水和排期各错一次。后来另开会话由智谱起草，千问独立复算。只有排期因分歧请 Kimi 仲裁。两题复测均通过，两份新首稿也均正确。复测不回填首轮数据。

| 费用口径 | 对照估算 | 增强估算 | 变化 |
| --- | ---: | ---: | ---: |
| 全 24 对，含无回执预留 | ¥3.948780 | ¥1.824419 | −53.8% |
| 双方用量齐全 22 对，含对照截断 | ¥2.618516 | ¥1.633472 | −37.6% |
| 双方可判分 17 对 | ¥1.587106 | ¥1.361945 | −14.2% |
| 双方通过 8 对 | ¥0.561951 | ¥0.576282 | +2.6% |

命中输入也按全价估算。每百万输入与输出单价上界，千问为 12 与 36 元，智谱为 10 与 32 元，Kimi 为 26 与 75 元。千问这八对的费用从 ¥0.708024 增至 ¥0.809352。上表各行重叠。只有供应商账户账单能确认实际扣费。

### 其他试验与对账

| 批次 | 记录 | 请求 | 保守占用 |
| --- | ---: | ---: | ---: |
| 单稿对照与增强 | 48 | 48 | ¥5.773199 |
| WorkBuddy 精简与回退 | 9 | 10 | ¥0.531156 |
| 奖金分摊分档复算 | 6 | 14 | ¥0.661168 |
| 两个错题独立复测 | 2 | 6 | ¥0.581686 |
| 千问格式约束与否决规则 | 6 | 6 | ¥0.204192 |
| 合计 | 71 | 84 | ¥7.751401 |

- 上轮 WorkBuddy 的九个相同组合，完整指令通过 9/9，¥0.940504。旧精简通过 6/9，¥0.322170。本轮新精简通过 9/9，含一次回退，较上轮完整指令低 43.5%。分批执行，采样时间不同。
- 奖金分摊按家族数量分别通过 1/2、2/2、2/2。OpenCode 有一次第三家投票纠正错误首稿。千问在两端都复原了固定模板，但两端都漏判借阅否决条件。加上逐项检查与思考预算后，原题两端复测均过。
- 全批次为两次缺失用量回执的请求预留 ¥1.330264。其余 ¥6.421137 由用量和价卡上界得到。只公开合成题、评分结果、用量和摘要，保留失败，不公开认证材料、宿主日志、推理文字和候选程序。

用 `pnpm check:final` 离线核对[题目](host-holdout/)、[判题器](../scripts/grade-host-holdout.mjs)、[公开记录](host-final.jsonl)和[可筛选报告](host-final.html)。技术依据见[腾讯 CLI](https://www.codebuddy.cn/docs/cli/cli-reference)、[OpenCode 配置](https://opencode.ai/config.json)、[智谱推理档位](https://docs.bigmodel.cn/cn/guide/start/migrate-to-glm-new.md)、[千问结构化输出](https://help.aliyun.com/zh/model-studio/json-mode)和[Kimi 生成参数](https://platform.kimi.com/docs/api/chat.md)。
