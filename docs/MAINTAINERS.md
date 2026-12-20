# 维护模型画像

默认只处理本地文件。对外模型请求需要明确执行 `update --probe` 或 `calibrate` 并同时传入预算和调用上限。两条命令都只使用内置合成微题，不扫描业务仓库。`watch` 读取人工选定的公开供给文件，`export-profile` 和 `propose-update` 生成本地待审包。工具不会推送分支、发起 PR、自动合并或静默轮询模型服务。

## 先做无费用演练

从仓库根运行下列命令。测试在临时目录启动仅绑定 `127.0.0.1` 的模拟服务，子命令使用最小环境，不继承真实模型变量。

```sh
pnpm build
node --test dist/tests/maintenance.test.js
```

该测试覆盖静态价目缺失、调用及金额不足、保密策略、重定向、usage 缺失、模型抖动、先验扫描和整条 CLI 链路。回环响应只用于验证行为。独立线上观测见[探针与校准](LIVE_RUN.md)。

## 公开供给目录

准备本地 JSON 文件 `supply.json`，包含本次核对范围的全部聊天模型。下面是用于说明字段的截短样例。若直接提交截短列表，其他模型都会成为待核对的下线候选。

```json
{
  "data": [
    { "id": "qwen-private-preview", "family": "qwen" },
    { "id": "deepseek-flash", "version": "deepseek-flash-review-snapshot" }
  ]
}
```

```sh
pnpm cn-frontier watch --catalog supply.json --out .cn-frontier/catalog-review
```

- 接受 OpenAI 风格 `data`、`models` 或数组根。数组元素可以是模型 ID 或带 `id` 的对象。可选 `family` 用于声明不透明别名。新别名替代原别名时可写 `previousId`，须匹配已知基线。`version` 可明确指定供应方的版本字符串。
- 以生效的家族模板 `modelVersion` 为基线，忽略本地通用占位。新增、变更、缺失分别记为 `added`、`changed`、`retired`。未知模型按保守的 local 模板起草，并不确认其本地部署。拒绝空目录、重复模型、血缘歧义及与模型 ID 冲突的家族。
- `watch.json` 给出本次草稿清单。每份画像强制 `verified: false`，价格重置为未知，能力标签需人工复核。下线候选须排除供应商分页、区域与账户权限的影响。别名未变的权重更新仅靠目录无法识别，须比较后续真实运行。
- 重用同一输出目录时，以最新 `watch.json` 所列文件为准。要保留多次审核记录，请为每次任务选择独立目录。

## 合成探针

在受信的 `.cn-frontier.json` 中选定唯一的 `models[].id`。计费信息须显式填入对应模型的 `pricing`。所需字段为 `currency`、`hit`、`miss`、`output`、`lastVerifiedAt` 和 `sourceNote`。三个单价均为每百万 token，来源要能核验，日期格式为 YYYY-MM-DD。本地部署也需要确认自己的费用口径。禁止用零代替未知价格。

以下命令会按已配置端点调用模型。将 `MODEL_ID` 和 `BUDGET` 替换成选定模型及获准的单次命令总预算，金额单位同其价目。先预览常规更新，再单独决定是否发送探针。

```sh
pnpm cn-frontier update --target ci --dry-run
pnpm cn-frontier update --target ci --probe --model MODEL_ID --max-budget BUDGET --max-calls 4
```

- 合成题要求从固定含税金额换算整数元并识别缺失值。按 0.2、0.8、0.8、0.2 的顺序各采样一次。GLM-5.4 与 Kimi K3.1 Pro 省略温度参数，标记 `not_tested_fixed_reasoning`。只记录识别到的前导思考标签、剥离后 JSON 合法性、精确核数结果、温度观察、用量成本摘要和时间。原始回答和推理内容不落盘。不会把普通 JSON 输出视为已证实的原生 JSON 模式支持。
- 相同温度的重复结果不一致标为 `unstable`。稳定且两个温度文本不同标为 `difference_observed`，否则为 `no_observed_difference`。差异可能来自格式或调度抖动。只有低温重复正确、高温出现错误且组内稳定时才建议低温参数。端点如果拒绝显式温度，命令停下，不会换端点重试。
- 结果写至 `.cn-frontier/maintenance/probe/probe.json`。画像写至 `local-profiles/<模型 ID 的 SHA-256>.json`，对应模型和底层家族一致时参与后续编译。明文模型名、声明版本和价目备注可能涉及内部信息，请将该目录留在本机。严禁将其整体提交。
- 原本地画像在替换前归档至 `local-profiles/history/<模型 ID 的 SHA-256>/<内容摘要>.json`。`rollback` 只切换发布包指针，本地覆盖独立管理。需要恢复时将同一部署的归档复制回对应画像文件，然后再执行 `compile`。移出当前画像文件即可停用覆盖。若多个端点共用相同的模型 ID，请先改为明确、互不冲突的 ID。

## 限额和隐私边界

每次调用保守预留 `8192 × max(hit, miss) + (输出上限 + 64) × output` 再除以一百万。通常输出上限 256，官方 DeepSeek V4.1 Flash、DeepSeek V4 Pro、GLM-5.4 及 Kimi K3.1 Pro 使用 1024。使用共享账本时可通过 `--max-output` 进一步降低。按所需完整次数预留，向上取至小数点后九位。两项上限都必须足够，否则首个请求之前即拒绝。不会用前一轮节省的费用换取额外尝试。合成消息与模型 ID 合计最多 4096 个 UTF-8 字节，要求端点遵守 `max_tokens` 或 `max_completion_tokens` 的限制 并在约定输入预算内计算提示词和服务模板。关闭重试与重定向。缺少用量、超出约定用量或请求失败便停止后续操作。

默认每次命令独立预留。在探针、校准和评测多阶段合用授权时，使用相同的 `--budget-file`、`--max-budget` 和 `--max-calls`。累计模式要求 CNY 价目，详见[累计预算](BENCHMARK.md)。

这是基于使用方确认的价目与服务边界做的客户端限额。客户端无法约束提供商额外计价、忽略输出上限或暗中增加提示词。若需要支付侧硬封顶，应同时配置网关侧额度。没有可信的计费上界时不要发送请求。缓存拆分不明时实际成本保留 `null`，预留额继续有效。

`confidential` 只允许声明为本地且受信的回环服务，运维人员须确认它无云转发。模型认证由会话发送层在显式调用时从引用的环境变量构造请求头。不要把凭据写入配置、目录、命令参数、PR 或日志。

## 提示词补丁 A/B

```sh
pnpm cn-frontier calibrate --model MODEL_ID --patch modePrefix --rounds 2 --max-budget BUDGET --max-calls 4
pnpm cn-frontier calibrate --model MODEL_ID --rounds 2 --max-budget BUDGET --max-calls 8
```

`modePrefix` 使用核数题，`systemPatch` 使用嵌套工单题。A 为简短固定指令，B 仅追加随 npm 包发布的对应补丁。不会向模型发送工作区覆写文本。省略 `--patch` 时分别校准这两项。每项 2 至 10 轮，按 AB、BA 交替。输出 `.cn-frontier/maintenance/calibrate/calibration.json`，可用 `--out` 指定目录。

| 标记 | 复测解释 |
| --- | --- |
| `inconclusive_jitter` | 任一臂的判定出现抖动，暂缓建议 |
| `saturated_candidate` | 两臂持续满分，建议增加任务难度 |
| `retain_candidate` | 只有 B 持续通过 |
| `disable_candidate` | 两臂持续失败，或 B 稳定退化 |

两种微题只筛查对应提示词。工具修复、上下文、并发、计费与异源门禁另用专门回归测试。所有建议都需人工确认，命令不会自动关闭任何补丁。

## 待审包与人工发布

```sh
pnpm cn-frontier propose-update --profile profiles/qwen.json --out .cn-frontier/review
pnpm cn-frontier export-profile --profile profiles/qwen.json --out .cn-frontier/share
```

读入前后检查原始和 JSON 解码后的秘密模式，拒绝异常字段、危险内容及未清理的脱敏占位。检测到凭据时直接阻断且不回显。输出 `profile.json`、`patches.svg`、`PR.md` 与 `bundle.json`。SVG 只显示模板开关变化，标注未核验状态，不含虚构的跑分。清单记录各文件摘要。分享前需人工移除私有模型名、内网来源、个人信息和不宜公开的提示词。模式检测不能识别所有自定义凭据。

[手动工作流](../.github/workflows/model-watch.yml) 仅响应 `workflow_dispatch`。在待审分支下加入已核准的公开 `catalog/<文件名>.json`，触发时只填文件名。工作流按锁文件安装依赖，读取该文件，生成草稿和待审包，将生成文件保留为 GitHub Actions Artifact 七天。工作流只申请仓库只读权限，不配置模型密钥。未在 GitHub 实际执行此工作流。

参考 [GitHub 手动触发机制](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)、[DeepSeek 聊天接口参数](https://api-docs.deepseek.com/api/create-chat-completion) 与 [Node.js 22 fetch](https://nodejs.org/docs/latest-v22.x/api/globals.html#fetch)。接口特性以所选供应方为准。
