# GapBench · 跨配置对照

LIVE

2026-12-19T20:20:12.019Z → 2026-12-19T20:27:29.684Z

旧快照 96e7c48f03b297be153b24d0d05b5167e517c42383adaa7e22445b822fe8cb6c

新快照 e31ae83c89fe5d304fc3058cc87062d994cafecd853af9adc22f0683a77d1967

**运行指纹不同或缺失**。模型、路由、画像、预算或程序版本可能不同，无法单独归因于厂商权重变化。

按共同任务比较，通过率分母包含拒绝和阻塞。同族多基线按唯一模型 ID 配对。问号表示版本未声明。

费用按用量与声明费率估算，仅比较同币种金额。缓存命中单价未核实时展示区间，缺少计价证据记作 n/a。

## single-baseline/deepseek

观测到的口径差异 首轮请求。

未发现可比较指标退化

模型 deepseek-v4-pro@DeepSeek-V4-Pro-0813 → deepseek-v4-pro@DeepSeek-V4-Pro-0813

| 指标 | 旧 → 新 |
|---|---|
| 通过率 | 86.7% → 93.3% |
| 总成本 | 0.3589536 → 0.3085446 CNY |
| 工具题出现畸形的比例 | 0.0% → 0.0% |

由通过变为未通过 无

由未通过变为通过 02-late-redaction

## single-baseline/qwen

观测到的口径差异 首轮请求。

**告警 · 请复测**

模型 qwen4-max@qwen4-max → qwen4-max@qwen4-max

| 指标 | 旧 → 新 |
|---|---|
| 通过率 | 100.0% → 93.3% |
| 总成本 | 0.05809 – 0.09137 CNY → 0.06541 – 0.09869 CNY（区间重叠，方向未定） |
| 工具题出现畸形的比例 | 0.0% → 0.0% |

由通过变为未通过 02-late-redaction

由未通过变为通过 无

## single-baseline/glm

观测到的口径差异 首轮请求。

**告警 · 请复测**

模型 glm-5.4@glm-5.4 → glm-5.4@glm-5.4

| 指标 | 旧 → 新 |
|---|---|
| 通过率 | 86.7% → 93.3% |
| 总成本 | 0.095804 → 0.105912 CNY |
| 工具题出现畸形的比例 | 0.0% → 0.0% |

由通过变为未通过 07-split-dispatch

由未通过变为通过 02-late-redaction, 14-rider-conflict

## single-baseline/kimi

观测到的口径差异 首轮请求。

**告警 · 请复测**

模型 kimi-k3.1-pro@kimi-k3.1-pro → kimi-k3.1-pro@kimi-k3.1-pro

| 指标 | 旧 → 新 |
|---|---|
| 通过率 | 100.0% → 93.3% |
| 总成本 | 0.2445898 → 0.301081 CNY |
| 工具题出现畸形的比例 | 0.0% → 0.0% |

由通过变为未通过 14-rider-conflict

由未通过变为通过 无

## orchestrated-kit

观测到的口径差异 首轮请求。

**告警 · 请复测**

模型 kimi-k3.1-pro@kimi-k3.1-pro, qwen4-max@qwen4-max, deepseek-v4-pro@DeepSeek-V4-Pro-0813, glm-5.4@glm-5.4 → kimi-k3.1-pro@kimi-k3.1-pro, qwen4-max@qwen4-max, deepseek-v4-pro@DeepSeek-V4-Pro-0813, glm-5.4@glm-5.4

| 指标 | 旧 → 新 |
|---|---|
| 通过率 | 100.0% → 20.0% |
| 总成本 | 0.4803463 – 0.5904263 CNY → 0.7573889 – 0.9109889 CNY（成本上升） |
| 工具题出现畸形的比例 | 0.0% → 0.0% |

由通过变为未通过 01-night-window, 02-late-redaction, 03-freeze-tariff, 04-ignore-duplicates, 05-partial-refund, 06-fail-closed, 07-split-dispatch, 08-ticket-escape, 09-stop-retrying, 10-replace-export, 11-all-callers, 12-duration-migration

由未通过变为通过 无
