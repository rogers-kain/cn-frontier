# 模型画像与接入

随包的八份画像是可编辑的路由假设。`verified: false` 表示整份画像的能力与约束尚未逐条核验。已有[四家特定型号的实测](LIVE_RUN.md)，结果不外推到全家族。`snapshotAt` 记录模板整理日期。`modelVersion` 在初始模板中可以只是别名，无法证明网关后面的实际权重。发布对比结果前请记录精确模型版本、计费来源和任务快照。

## DeepSeek V4.1 Flash

2026-12-20 核对[官方价目及模型版本](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)和[更新日志](https://api-docs.deepseek.com/zh-cn/updates/)。直连时服务接收 `deepseek-flash`。版本记录为 `DeepSeek-V4.1-Flash-1214`。滚动别名的真实版本仍须定期核对。配置中的 `version` 可更新为核实后的版本字符串。

- 在官方根地址或其 `/v1` 下，`deepseekv4.1flash`、`deepseek-v4.1-flash`、1214 全名和两个历史 Flash 别名都映射为 `deepseek-flash`。同一端点的重复映射会拒绝。第三方网关保留实际模型 ID，不能假设它已升级至 1214。
- Flash 为 `fast`，Pro 为 `flagship`。同时配两者时，低风险机械工作可选 Flash，高风险代码任务优先 Pro。它们只有一个底层家族，默认独立新会话复审，强制异源时需要再配其他家族。单独直连 Flash 可参考[实测配置](live/flash.json)，其中已填写历史错峰价，复跑前必须核价。
- Flash 支持图像输入，V4 Pro 为纯文本。视觉任务先筛选声明可接收图片的模型，缺少匹配项则拒绝。WorkBuddy 新增条目使用对应能力标志，既有条目的手动设置保留。该能力声明来自官方文档，本次实测只覆盖文本与结构化输出。
- 预算模式下 Flash 使用 `max_tokens` 和低推理强度，探测温度时关闭思考。参见[思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/)与[请求格式](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/)。

## 从一个可用模型开始

在可信仓库根目录任选一种方式。命令示例使用已在 PATH 中的 `cn-frontier`。从源码构建后也可以用 `node /path/to/cn-frontier/dist/packages/adapters/src/cli.js` 替换它。命令从进程环境取值，`.env.example` 仅列出变量名。请通过系统密钥管理器或 CI Secret 设置变量。

```sh
cn-frontier init --single --family deepseek --model deepseek-flash
cn-frontier init --single --local --base-url http://127.0.0.1:11434/v1 --model qwen3:8b
cn-frontier init --aggregator --probe
cn-frontier init --aggregator --models 'deepseek=ep-primary,qwen=ep-audit,glm=ep-plan'
cn-frontier init --multi
```

初始化不覆盖现有 `.cn-frontier.json` 或 `.env.example`。不带本地配置时，工具尝试按当前环境组装直连、聚合和本地模型。完全没有变量时采用 DeepSeek 模板；仅有 `OLLAMA_BASE_URL` 或 `VLLM_BASE_URL` 时采用 `qwen3:8b` 示例。真实调用前请将示例换成已部署的模型。

| 来源 | 地址变量 | 凭据变量 |
| --- | --- | --- |
| 聚合网关 | `CN_FRONTIER_AGGREGATOR_BASE_URL` | `CN_FRONTIER_AGGREGATOR_API_KEY` |
| DeepSeek | `DEEPSEEK_BASE_URL` | `DEEPSEEK_API_KEY` |
| 通义千问 | `QWEN_BASE_URL` | `DASHSCOPE_API_KEY` |
| 智谱 | `GLM_BASE_URL` | `ZHIPU_API_KEY` |
| 月之暗面 | `KIMI_BASE_URL` | `MOONSHOT_API_KEY` |
| 本地 | `OLLAMA_BASE_URL` 或 `VLLM_BASE_URL` | 自管服务可手工设置 `apiKeyEnv` |

## 一把聚合 Key 的家族边界

`baseUrl` 保存完整 API 前缀，允许 HTTPS，回环地址也允许 HTTP。聚合器只提供域名时默认补 `/v1`。自定义 `/api/v3`、`/compatible-mode/v1` 等路径会保留。不要把域名、Key、模型尺寸或部署商当成家族标识。

```json
{
  "dataLevel": "internal",
  "models": [
    {
      "family": "deepseek",
      "id": "deepseek-ai/DeepSeek-V4-Flash",
      "baseUrl": "https://api.siliconflow.cn/v1",
      "apiKeyEnv": "CN_FRONTIER_AGGREGATOR_API_KEY",
      "speedClass": "fast"
    },
    {
      "family": "qwen",
      "id": "Qwen/Qwen3-32B",
      "baseUrl": "https://api.siliconflow.cn/v1",
      "apiKeyEnv": "CN_FRONTIER_AGGREGATOR_API_KEY"
    }
  ]
}
```

上例展示双家族配置，模型可用性以账号权限为准。`init --aggregator` 在环境中明确设置聚合地址时自动探测；通过命令行提供地址时请加 `--probe`。`--no-probe` 或 `--models` 跳过探测。未指定任何地址时使用 `oneapi.example.invalid` 占位，防止向未经指定的供应商发送密钥。仅从指定前缀读取 `GET /models`，不跟随重定向，不发送聊天请求。遇到超时、缺少凭据、禁止探测、未知格式或无法识别任何家族时保留可编辑模板。预设见 [aggregators.json](../presets/aggregators.json)。

- 探测只接受 OpenAI 格式的 `data[].id`。按响应顺序保留每个可识别家族第一个候选。检查所选模型是否适合当前任务，并手动补齐同族的快慢档位。
- 离线体检只检查密钥变量名是否存在。空值也会被识别为已设置，请在环境中移除未使用的变量，避免影响可用性判断。
- 只在模型 ID 最后一个路径段执行 `idPattern`。跳过常见语音、图像生成、向量、重排模型和家族歧义；不透明的 `ep-…` 部署名需要人工确认家族。配置的家族与可识别模型冲突时拒绝加载。网关可任意重命名模型，维护者须核对其真实来源。
- 使用 `cn-frontier doctor` 对照 `configuredTier` 和 `tier`。前者取决于配置，后者排除了缺密钥、占位和数据策略禁用项，无可用模型时为 `null`。`configured_not_probed` 仅表明满足本地条件，不能证明网络可达或账号有权调用。
- `reference` 与单个模型的字段相同，单独供可选参考臂使用。国产模型的路由与 Tier 不包含它。
- `public`、`internal`、`sensitive`、`confidential` 由仓库维护者按数据分级选择。最后一级只接受显式 `local: true`、回环地址与本地权重。务必确认服务不会转发上游。不要在不可信仓库执行携带凭据的命令。

## 选择路由与计价口径

| 条件 | 行为 |
| --- | --- |
| 同一已识别家族或未知本地权重 | Tier 1。使用独立会话复审，标注 `same_family_degraded` |
| 两个不同家族 | Tier 2。作者和审阅者来自不同家族，标注 `cross_family` |
| 至少三个不同家族 | Tier 3。在上述门禁外提供七个任务角色的专家分派 |

混合已知与未知本地权重时，只用已知家族计算跨族路由。推荐按新增能力标签数量排序。标签和快慢档位只指导调度，不构成速度或质量测量。

默认目标 `quality`。选择 `efficiency` 时，简单提取、格式整理、机械任务优先匹配快模型。复杂规划、重构、严格核数和高风险任务优先升档并要求复审。手动给模型填写 `speedClass` 为 `fast`、`balanced` 或 `flagship` 可覆盖名称推断。没有高档模型时仍要求复审，并保留实际的同源标记。

单个模型可附 `version` 与 `pricing`。后者必须整体填写，单位为每百万 token，`currency` 使用三位大写币种代码。`hit` 代表命中缓存的输入单价，`miss` 代表未命中的输入单价，`output` 为输出单价。`lastVerifiedAt` 使用 YYYY-MM-DD 日历日期，`sourceNote` 标注可追溯的价目、区域、时段和档位。未知时省略整个 `pricing`。峰谷或阶梯计价跨段时应拆分运行并独立对账。

## 调整补丁与做 A/B 验证

[Schema](../profiles/schema.json) 和 Ajv 运行时校验共同限制字段。`supportsToolCalling`、`supportsReasoning`、`supportsImageInput` 和 `supportsJsonMode` 是宿主接入建议。未验证模板中 `false` 表示保守关闭，`true` 也需要确认具体部署。空的 `temperature`、`rpm`、`concurrency` 表示未声明上限或默认值。

| `patches` 开关 | 影响 |
| --- | --- |
| `systemPatch`、`modePrefix` | 独立控制家族系统文本和严谨／中文长文前缀 |
| `temperature` | 控制是否下发显式配置的温度 |
| `stripThinking` | 只剥离回答开头声明的思考标签，保留 JSON 内的正文 |
| `stripFence`、`closeContainers` | 控制去围栏与补容器闭合符，不猜测缺失字符串或字段 |
| `safeCoercion` | 仅依可信 schema 转换可无损往返的数值和布尔字符串 |
| `retryFeedback` | 控制格式失败时是否进行有限的错误回喂 |
| `compactContext` | 控制是否丢弃旧历史；保留需求、验收、禁令，契约本身超限则拒绝 |

`repair` 中的修复能力与对应开关须同时开启。关闭修复仍会校验结构、重复键、危险键和嵌套深度。建议每次只改一个开关，在同一题目集、部署、用量上限和计费口径下复跑。用离线夹具验证机制，性能结论须附独立的真实证据。

程序接口 `withProfiles(families, localByModelId, callback)` 将通过校验的家族覆盖与本机探测结果限制在本次异步调用链。相同 ID 且家族一致的本机画像优先于家族更新，最后回退到随包画像。`withPresets` 供已核验的更新包使用。不要把模型返回的内容直接当成 Schema、画像或更新包。

## 一手资料

以下链接在 2026-12-20 整理，仅用于核对协议和模板选择。仅[历史实测配置](live/replication.json)列出当次选定的四个型号、地区与计费口径。`cacheHitCeiling: true` 要求命中与未命中费率都填输入上界，有命中时禁止按精确定价绘点。

- [DeepSeek 模型及峰谷计价](https://api-docs.deepseek.com/quick_start/pricing/) · [思考模式](https://api-docs.deepseek.com/guides/thinking_mode/) · [缓存用量字段](https://api-docs.deepseek.com/api/create-chat-completion/)
- [百炼 OpenAI 兼容接口](https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope) · [可选模型目录](https://help.aliyun.com/zh/model-studio/models)。按地域匹配 Key 和业务空间地址。
- [智谱](https://docs.bigmodel.cn/cn/guide/develop/openai/introduction) · [Kimi](https://platform.kimi.com/docs/get-api-key) · [MiniMax](https://platform.minimax.cn/docs/api-reference/text-openai-api)
- [硅基流动模型列表](https://docs.siliconflow.cn/docs/api/models-get) · [火山方舟地址与鉴权](https://docs.volcengine.com/docs/ark/base-url-and-authentication?lang=zh) · [New API 模型列表](https://docs2.newapi.pro/en/docs/api/ai-model/models/list/listmodels)
- [Ollama OpenAI 兼容接口](https://docs.ollama.com/api/openai-compatibility)。回环服务也可能连接云端。
