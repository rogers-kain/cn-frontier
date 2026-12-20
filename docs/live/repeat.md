# GapBench · 版本漂移观察

LIVE

2026-12-19T20:15:53.363Z → 2026-12-19T20:20:12.019Z

旧快照 8eb7a2c963f6076551a6d8958ec2d56534e87be8cff3af969654486b7deb5269

新快照 96e7c48f03b297be153b24d0d05b5167e517c42383adaa7e22445b822fe8cb6c

运行指纹一致。单次结果、声明版本及 API 返回别名均不能证明厂商权重变化。

按共同任务比较，通过率分母包含拒绝和阻塞。同族多基线按唯一模型 ID 配对。问号表示版本未声明。

费用按用量与声明费率估算，仅比较同币种金额。缓存命中单价未核实时展示区间，缺少计价证据记作 n/a。

## single-baseline/deepseek

**告警 · 请复测**

模型 deepseek-v4-pro@DeepSeek-V4-Pro-0813 → deepseek-v4-pro@DeepSeek-V4-Pro-0813

| 指标 | 旧 → 新 |
|---|---|
| 通过率 | 93.3% → 86.7% |
| 总成本 | 0.322164 → 0.3589536 CNY |
| 工具题出现畸形的比例 | 0.0% → 0.0% |

退化任务 03-freeze-tariff

改善任务 无

## single-baseline/qwen

未发现可比较指标退化

模型 qwen4-max@qwen4-max → qwen4-max@qwen4-max

| 指标 | 旧 → 新 |
|---|---|
| 通过率 | 100.0% → 100.0% |
| 总成本 | 0.09884 CNY → 0.05809 – 0.09137 CNY（成本下降） |
| 工具题出现畸形的比例 | 0.0% → 0.0% |

退化任务 无

改善任务 无

## single-baseline/glm

**告警 · 请复测**

模型 glm-5.4@glm-5.4 → glm-5.4@glm-5.4

| 指标 | 旧 → 新 |
|---|---|
| 通过率 | 93.3% → 86.7% |
| 总成本 | 0.102748 → 0.095804 CNY |
| 工具题出现畸形的比例 | 0.0% → 0.0% |

退化任务 02-late-redaction, 14-rider-conflict

改善任务 10-replace-export

## single-baseline/kimi

未发现可比较指标退化

模型 kimi-k3.1-pro@kimi-k3.1-pro → kimi-k3.1-pro@kimi-k3.1-pro

| 指标 | 旧 → 新 |
|---|---|
| 通过率 | 100.0% → 100.0% |
| 总成本 | 0.290881 → 0.2445898 CNY |
| 工具题出现畸形的比例 | 0.0% → 0.0% |

退化任务 无

改善任务 无

## orchestrated-kit

未发现可比较指标退化

模型 kimi-k3.1-pro@kimi-k3.1-pro, qwen4-max@qwen4-max, deepseek-v4-pro@DeepSeek-V4-Pro-0813, glm-5.4@glm-5.4 → kimi-k3.1-pro@kimi-k3.1-pro, qwen4-max@qwen4-max, deepseek-v4-pro@DeepSeek-V4-Pro-0813, glm-5.4@glm-5.4

| 指标 | 旧 → 新 |
|---|---|
| 通过率 | 100.0% → 100.0% |
| 总成本 | 0.5101135 – 0.5459535 CNY → 0.4803463 – 0.5904263 CNY（区间重叠，方向未定） |
| 工具题出现畸形的比例 | 0.0% → 0.0% |

退化任务 无

改善任务 无
