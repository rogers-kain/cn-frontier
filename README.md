# cn-frontier

### 用不了 Claude / GPT？让纯国产模型，也敢放心交差。

> 封号、绑不了卡、内网合规不让出境——**你只能用 DeepSeek / 千问 / 智谱 / Kimi。**
>
> **是不是经常碰上这种崩溃瞬间**：那条“大肥鱼”信誓旦旦拍胸脯说*“全部搞定、验证通过！”*，结果你一跑——**悄悄算错、漏掉例外、甚至根本没验过。**
>
> **`cn-frontier` 专治这三件事——不造新聊天壳、不搬家，直接挂进你正在用的 `dsh` / `WorkBuddy` / `OpenCode` / `Cline` / 任意 MCP：集各家所长，从多家里按专长精挑最多 3 家上场，靠「隔离实算 + 铁证门禁 + 跨家族盲审」，稳稳把活交出去。**

**三平台实测一眼看（`WorkBuddy` / `OpenCode` / `dsh`，全数据可离线核验）**

| 复杂题正确交付率 | 偏难真实业务题错交付 | 三家族每份正确答案成本 | 接入门槛 |
| :---: | :---: | :---: | :---: |
| **`25.9% → 87.0%`**<br><sub>648 组三平台实测，整体 68.5% → 94.4%</sub> | **`7/12 → 0/24`**<br><sub>含 DeepSeek V4.1 Flash，8192 无截断</sub> | **`¥0.159`**<br><sub>比单模型增强 ¥0.190 更省</sub> | **`1 个 Key 即用`**<br><sub>支持聚合网关与本地 Ollama</sub> |

[English](README.en.md) · [30 秒上手](#30-秒极速上手) · [648 组实测与分模型拆解](#一三平台-648-组实测含分模型拆解) · [偏难场景前后对比](#二偏难真实场景三宿主实测含-deepseek-v41-flash) · [接入现有助手](#接入已有-harness) · [安全边界](SECURITY.md)

### DSH 桌面端真机实拍：点一下，复核 ↔ 只裸答

同一台 `DeepSeek Harness` 桌面端、同一个 `DeepSeek-V4.1-Flash High`、同一个问题，输入框左侧一键切换：

| **`● 模式：复核`**（25 秒 · ≈¥0.0613 · 🔵 `交付等级：跨族盲审`） | **`● 模式：只裸答`**（12 秒 · ≈¥0.0504 · ⚪ `交付等级：裸答 · 未复核`） |
| :---: | :---: |
| ![DSH 桌面端 复核模式 跨族盲审](https://github.com/rogers-kain/cn-frontier/releases/download/v0.4.0/dsh-mode-guarded.jpg) | ![DSH 桌面端 只裸答模式 未复核](https://github.com/rogers-kain/cn-frontier/releases/download/v0.4.0/dsh-mode-bare.jpg) |

---

## 你是不是也卡在这些瞬间？

- **“AI 心算的账我根本不敢信”** → 电商净结算、阶梯满减、多约束排班、节假日 SLA 审批等带表格任务，不再让模型靠蒙：改写同步 JS 函数体，放进本机 **QuickJS WASM** 隔离沙箱跑出精确整数结果。
- **“‘大肥鱼’自信地说修好了，一跑全崩”** → 代码任务锁住测试基线防偷改断言，必须交真实退出码、测试命中数与文件哈希，再换**另一家底层家族**只看「需求 + 实际 diff + 测试日志」盲审。
- **“模型装了一堆，全叫来吵架又慢又贵”** → **集各家所长，多家精挑 3 家**：配 7 家甚至更多国产模型时，路由器按 7 类专长（代码/工具/长文/抽取/核数/写作/视觉）自动挑出最合适的 **`主答 + 异源复核 + 备用裁判`**，不拖速度、不烧冤枉钱。
- **“我就一个国产账号 / 一个聚合 Key”** → 1 个 Key（Tier 1）照样享受方言补丁 + 隔离实算 + 独立新会话自查；同一个聚合网关里只要映射不同 `family`，一样解锁真跨家族盲审（Tier 2/3）。
- **“我不想再学第 101 个新软件”** → 提供 CLI、原生 `dsh` 桌面/无头插件、官方 `WorkBuddy` 本地插件、11 个 MCP Tools + 5 个 Prompts，以及 `OpenCode` / `Cline` / `Claude Code` / 通用导出器——**你继续用顺手的，它只在背后把关；额度紧张时点一下桌面按钮或跑一行命令就能切回只裸答。**

---

## 一、三平台 648 组实测（含分模型拆解）

基于 `CN-Frontier-0.4.0-分模型实测.zip`（2026-12-20，Windows，已通过离线脚本 `verify.mjs` **648/648 组、18 题**全量校验）：3 款真实宿主（`WorkBuddy` / `OpenCode` / `dsh`）× 18 道封闭可验算合成题（简单/中等/复杂各 6 题）× 3 轮主答轮换 × 4 种模式，共 **1,188 次请求**。

> **口径说明**：本批三款宿主均通过**自备厂商 API Key 经本地回环桥转发**（未消耗 WorkBuddy 账号自带额度），`dsh` 由独立评测驱动加载 `dsh` 插件，未使用 DeepSeek，输出上限 `4096` token（对照含 15 次截断 + 6 次缺回执）。按上界价卡估算 ¥80.64 + 未结预留 ¥4.80 = **¥85.45**。

### 1. 总体与难度提升（含首稿 vs 终稿拆解）

> **读表先看这一句，别被“终稿变低”误导：**
>
> 单/双模型的简单、中等题“终稿”低于裸跑，**不是越改越差**——看**首稿**，中等题三组增强（`87.0%～90.7%`）全部高于裸跑（`85.2%`）；只是强开复核后**没有第 3 家裁决**，遇分歧会被主动拦下交给人工（计入分母当未交付），从而把**双模型错交付压到 `0`**。补上第 3 家后，**三模型终稿三档全面反超（简单 `98.1%` / 中等 `98.1%` / 复杂 `87.0%`）**；简单题日常直接加 `--goal efficiency` 跳过多余复核即可。

| 模式 | 首稿正确 | 最终正确交付 | 简单题（首稿 → 终稿） | 中等题（首稿 → 终稿） | 复杂题（首稿 → 终稿） | 错交付 / 分歧 / 阻断 | 元 / 正确交付 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 对照（裸跑） | 111/162（68.5%） | 111/162（68.5%） | 94.4%（错 3） | 85.2%（错 8） | 25.9%（错 19） | 30 / 0 / 21 | ¥0.129 |
| 单模型增强 | **145/162（89.5%，+21.0）** | 131/162（80.9%） | 92.6% → 90.7%（分歧 2） | **88.9%** → 83.3%（分歧 8） | **87.0%** → 68.5%（分歧 7） | 4 / 17 / 10 | ¥0.190 |
| 双模型合作 | **149/162（92.0%，+23.5）** | 125/162（77.2%） | 94.4% → 83.3%（分歧 9） | **90.7%** → 81.5%（分歧 10） | **90.7%** → 66.7%（分歧 13） | **0** / 32 / 5 | ¥0.175 |
| 三模型协作 | 142/162（87.7%，+19.1） | **153/162（94.4%）** | 92.6% → **98.1%**（分歧 1） | 87.0% → **98.1%**（分歧 0） | 83.3% → **87.0%**（分歧 2） | 1 / 3 / 5 | **¥0.159** |

- **为什么单/双模型简单、中等题“终稿”看起来更低？不是模型变笨了，是强制复核把分歧拦下来交给人了**：
  - 看**首稿**：中等题三组增强（`87.0%～90.7%`）**全部高于裸跑（`85.2%`）**；简单题双模型首稿与裸跑持平（`94.4%`），单/三模型仅差 1 题（`50/54` vs `51/54`）。
  - 看**错交付**：单/双模型虽然把部分分歧算进了“未交付”（拉低终稿比例），但**双模型在简单/中等/复杂三档都是 `0` 错交付**，**三模型加上第 3 家裁决后全部反超（简单 `98.1%`、中等 `98.1%`、复杂 `87.0%`）**。
- **真正拉爆复杂题的是增强首稿**（`25.9% → 87.0%～90.7%`）；`H1 书展排班 / H3 诊所装车 / H4 用电排期 / H5 双车配载` 裸跑全为 `0/9`。
- **三模型是唯一复核正收益且单价最低的方案**：仅 `32/162` 组实际动用第 3 家（多数投票纠正 14 份错首稿、改错 1 份对首稿），每份正确交付 **¥0.159**，比单/双模型都更省。
- **注**：裸跑只有一次作答，其“首稿”即终稿（`111/162，68.5%`），因此不写 `0`（避免失真）。

### 2. 分主答模型提升（每款每模式 54 次）

| 主答模型 | 原始单答 | 单模型增强 | 双模型合作 | 三模型协作 | 三模型元 / 正确 |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **千问 Qwen4 Max** (`qwen4-max`) | 72.2%（39/54） | 87.0%（47/54，+14.8） | 74.1%（40/54，+1.9） | **96.3%（52/54，+24.1）** | **¥0.147** |
| **智谱 GLM-5.4** (`glm-5.4`) | 64.8%（35/54） | 68.5%（37/54，+3.7） | 79.6%（43/54，+14.8） | **90.7%（49/54，+25.9）** | ¥0.160 |
| **Kimi K3.1 Pro** (`kimi-k3.1-pro`) | 68.5%（37/54） | 87.0%（47/54，+18.5） | 77.8%（42/54，+9.3） | **96.3%（52/54，+27.8）** | ¥0.170 |

- **双模型最互补组合**（配对同题同宿主原始单答）：
  - `Kimi 主答 + 智谱复核`：`16/30 → 25/30`（**+30.0 pp**，复杂题 `4/18 → 15/18`）
  - `智谱主答 + 千问复核`：`18/36 → 26/36`（**+22.2 pp**，复杂题 `4/18 → 11/18`）
  - `Kimi 主答 + 千问复核`：`21/24 → 17/24`（−16.7 pp，该组集中在简中题、因分歧转人工增多）

### 3. 分平台对比（每平台每模式 54 次）

| 平台 | 原始单答 | 单模型增强 | 双模型合作 | 三模型协作 |
| :--- | ---: | ---: | ---: | ---: |
| **WorkBuddy**（@genie 引擎） | 72.2%（39/54） | 87.0%（47/54） | 77.8%（42/54） | **94.4%（51/54）** |
| **OpenCode** | 70.4%（38/54） | 79.6%（43/54） | 81.5%（44/54） | **94.4%（51/54）** |
| **dsh**（独立驱动加载插件） | 63.0%（34/54） | 75.9%（41/54） | 72.2%（39/54） | **94.4%（51/54）** |

---

## 二、偏难真实场景三宿主实测（含 `DeepSeek V4.1 Flash`）

为消除 `4096` 截断影响并补齐 `DeepSeek V4.1 Flash`，新增 4 道贴近真实业务/研发的偏难场景题（由独立确定性脚本算出唯一真值，统一放宽 **`maxOutput = 8192`**，**0 次截断、0 次阻断、0 笔未结预留**）：

- **`R1`（`tables`，千问主答）**：跨境电商大促净结算对账（18 条去重回调 / 多币种汇率四舍五入 / 秒杀排除 / 满减券二选一 / 全额与部分退款佣金）
- **`R2`（`schedule`，智谱主答）**：多约束门店排班与最优并列计数（技能 + 请假 + 上限 + 防连班 + 双目标最小成本与极差 + 精确并列方案计数）
- **`R3`（`service`，DeepSeek V4.1 Flash 主答）**：研发变更单风控审批与工作日 SLA（无条件硬否决 + 冻结窗口双重例外 + `17:00` 截点与假期顺延）
- **`R4`（`decision`，Kimi 主答）**：多供应商阶梯报价采购优化（MOQ / 交期 / 不可拆单 / 产能上限 / 风险分散 + 免邮门槛 + 税额）

### 1. 初测（`v1`，36 组配对，68 次请求，上界总计 **¥6.02**）与定向修复后复验（`v2` 7 组 + `v3` 1 组）

> 复验发现三个代码级短板后已完成精准修复并通过全部构建/Lint/密钥扫描/单测（`279/279`）：
> 1. **`useProgram()` 补齐带表且无 `textRules` 的 `service` 任务**（`R3` 此类风控审批 + SLA 表格此前被迫心算）；
> 2. **`schedule` / `decision` / 带表且无 `textRules` 的 `service` 程序执行或格式失败时重试一次全新程序**，不再直接退回文本心算；
> 3. **`normalizeHostProgram()` 支持匿名 `function(rows) { ... }` 表达式外包解析**（`thinking: { type: 'disabled' }` 下 `deepseek-flash` 偶发产出匿名函数表达式，此前在顶层语句位置被 `ts.createSourceFile` 误判为 `format` 报错）。
>
> 下表「修复后合并口径」由 `v1` 未改动项 + `v2` 定向复跑 7 组（¥0.66）+ `v3` 单题复跑 1 组（`dsh/R3-single`，¥0.015）构成（非全 36 组独立重跑）。

| 模式 | `v1` 修复前（36 组） | `v1` 错交付 / 分歧 | **`v2/v3` 修复后（合并口径）** | `v2/v3` 错交付 / 分歧 |
| :--- | ---: | ---: | ---: | ---: |
| **对照（裸跑，8192）** | 5/12（41.7%） | **7 / 0** | 5/12（41.7%） | **7 / 0** |
| **单模型增强（`single`）** | 9/12（75.0%） | **0 / 3** | **12/12（100.0%）** | **0 / 0** |
| **三模型合作（`team3`）** | 10/12（83.3%） | **0 / 2** | **12/12（100.0%）** | **0 / 0** |

| 宿主 | 对照 | `single`（`v1 → v2/v3`） | `team3`（`v1 → v2`） | `v1` 费用 | `v2/v3` 复验费用 |
| :--- | ---: | ---: | ---: | ---: | ---: |
| **WorkBuddy** | 2/4 | `3/4 →` **4/4** | `4/4 →` **4/4**（`R3` 3→2 调一致） | ¥2.95 | ¥0.22 |
| **OpenCode** | 2/4 | `3/4 →` **4/4** | `2/4 →` **4/4**（`R2/R3` 全 2 调一致） | ¥1.61 | ¥0.25 |
| **dsh** | 1/4 | `3/4 → 3/4 →` **4/4** * | `4/4 →` **4/4** | ¥1.46 | ¥0.19 + ¥0.015 |

*\*已查明并修复：`v2/dsh/R3-single` 中并非 `dsh` 插件附加提示词问题，而是 `deepseek-flash` 在 `thinking: { type: 'disabled' }` 下输出了匿名 `function(rows) { ... }`，被旧版 `hostProgram.ts` 顶层语句解析误判为 `format` 并退回文本（当时触发分歧保护 `nextAction: "add_third_family"`，**0 错误交付**）。修复匿名函数解包并补齐 `service` 重试后，`v3/dsh/R3-single` 实测 `prog=2/2`（`fence`）、`2` 次请求、`8.9s`、**¥0.015** `agreement` 一次通过。*

### 2. `v1` 四家模型实测成本与特点（68 次请求）

| 模型 | 请求数 | 输入 token | 输出 token | 上界费用（元） | 本批观察 |
| :--- | ---: | ---: | ---: | ---: | :--- |
| **deepseek-flash**（V4.1 Flash） | 15 | 42,004 | 2,007 | **¥0.100** | 极便宜（≈¥0.0067/次）；裸做 `R3` 0/3，转程序或做裁决者又快又准 |
| **glm-5.4** | 17 | 39,681 | 20,778 | ¥1.062 | `R2` 裸跑漏 1 个并列最优解，进沙箱后稳拿满分 |
| **qwen4-max** | 18 | 55,485 | 31,050 | ¥1.784 | `R1` 裸算 0/3，进沙箱 3/3；任 `R3` 裁决者 3/3 全对 |
| **kimi-k3.1-pro** | 18 | 45,047 | 25,376 | ¥3.074 | 占总费 51%；`R4` 裸跑 3/3，但手算 `R3` 统计数仍偶发漏数 1 个 |

---

## 这个项目到底怎么玩？（直接抄作业）

> **一句话原则：别停留在“双模型”尴尬档——要么 1 个模型轻装跑，要么直接上 3+ 家族！**

| 玩法 | 适合谁 | 推荐配置 | 实测效果 |
| :--- | :--- | :--- | :--- |
| **玩法 ①：单模型轻装流** | 只有 1 个国产 Key 或本地 Ollama | 简单题加 `--goal efficiency`；难/算账/排班/SLA 题开默认增强（隔离程序实算 + 新会话自查） | `648` 组复杂题首稿 `25.9% → 87.0%`；偏难测试修复后 **`12/12`**、`0` 错交付 |
| **玩法 ②：多家精挑三家族（最推荐）** | 3 个及以上家族，或 1 个聚合 Key 映射多家 | 默认 `--goal quality`；**集各家所长，从多家里按专长精选 3 家**，平时只跑 2 家，**仅分歧时才请第 3 家独立裁决** | `648` 组终稿 **`94.4%`**（三档 `98.1%/98.1%/87.0%`），**¥0.159/正确反而比单/双更便宜**；偏难测试修复后 **`12/12`** |
| **过渡提示：不推荐双模型日常搭配** | 暂时只有 2 个家族 | 仅适合高危/金融审批（`648` 组实现 **`0` 错交付**），**不建议当日常提效主力** | 因缺第 3 家裁判，`32/162` 分歧只能交给人；补一个便宜第 3 家族（如 `deepseek-flash`，本批 ≈`¥0.0067`/次）即可直接升到玩法 ② |

- **推理模型防截断**：涉及 `Qwen4 / GLM-5.4 / Kimi-K3` 等推理模型时，建议配合 `--max-output 8192`（`host-run` 离线预览会在 `costEnvelope.recommendedMaxOutput` 中主动提示）。

### 能接入更多模型吗？

**能，但单次任务不会拉一堆模型一起吵架。**

- **模型池无限扩展**：`profiles/` 按 [JSON Schema](profiles/schema.json) 动态加载，零改核心代码即可新增家族或同家族多尺寸（`flash` + `pro`）。目前仓库已内置 **7 个国产家族 + 1 个本地未知权重**：
  - **已完成真实宿主评测（4 家）**：`deepseek`（`deepseek-flash`）、`qwen`（`qwen4-max`）、`glm`（`glm-5.4`）、`kimi`（`kimi-k3.1-pro`）
  - **已内置画像、待真机跑分（3 家 + 本地）**：`minimax`、`seed`（豆包）、`hunyuan`（混元）、`local`（Ollama / vLLM）
- **单题最多动态调用 3 个独立家族**：即使你配齐 7 个甚至更多家族，路由层会先按 7 类专长（`code` / `plan_tool` / `long_context` / `extract` / `audit_strict` / `cn_prose` / `vision_structured`）动态挑出最合适的 **`author` + 异源 `reviewer` + 备用 `judge`**——既吃到“人多各有绝活”的红利，又把耗时和费用锁死在最多 3 家的上限内。

---

## 30 秒极速上手

需要 Node.js ≥ 22、pnpm 和 Git。先构建并跑离线预览（全程零调用、零费用）：

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm cn-frontier host-run --target workbuddy --input docs/host-holdout/decision.json --config docs/examples/host-team.json
pnpm cn-frontier host-run --target opencode --input docs/host-holdout/decision.json --config docs/examples/host-team.json --goal efficiency
```

**按手头 API Key 三选一初始化**（环境变量名见 [.env.example](.env.example)，CLI 不自动读 `.env`）：

| ① 单模型 · Tier 1 | ② 单个聚合 Key · Tier 2/3 | ③ 多厂商直连 · 按现有 Key 生效 |
| --- | --- | --- |
| `pnpm cn-frontier init --single --model deepseek-flash`<br>本地：`pnpm cn-frontier init --single --local --model qwen3:8b` | 配置 `CN_FRONTIER_AGGREGATOR_BASE_URL` 与 `CN_FRONTIER_AGGREGATOR_API_KEY` 后运行：<br>`pnpm cn-frontier init --aggregator --probe` | `pnpm cn-frontier init --multi` |
| 保留方言补丁、工具修复、沙箱执行与新会话复审（标注 `same_family_degraded`） | 严格按归一化底层 **`family`** 判定同源/异源；同一 Key 映射 DeepSeek + Qwen 也能真跨家族盲审 | 2 家族即 `cross_family`，3+ 家族自动启用专家路由与第 3 家裁决 |

```sh
pnpm cn-frontier doctor                  # 查看 Tier、可用家族与下一家推荐
pnpm cn-frontier compile --target ci --task audit_strict
pnpm cn-frontier bench run --mode fixture # 离线演练 15 道工程微题
```

---

## 接入已有 Harness

通过**通用标准层（CLI + 11 个 MCP Tools + 5 个 MCP Prompts + Markdown Rules）+ 宿主导出器**适配现有生态：

| 宿主 | 从项目根执行 | 接入范围 |
| --- | --- | --- |
| **DeepSeek Harness (`dsh`)** | `node scripts/verify-dsh-host.mjs` | [桌面端 bundle、自检、回合证据检查与界面四档标注](packages/adapters/dsh-desktop/docs/DETAIL.md) · [宿主验收记录](docs/DSH_E2E_CHECKLIST.md) |
| **WorkBuddy** | `node scripts/install-workbuddy-plugin.mjs --workspace <项目>` | [官方本地插件（技能 + stdio MCP）、项目绑定、自检](docs/WORKBUDDY.md)；旧版 Custom Connector / Rules / `models.json` 补丁草稿仍保留 |
| **OpenCode** | `pnpm cn-frontier compile --target opencode --out .cn-frontier/open` | `AGENTS.md` 与 `opencode.jsonc` |
| **Cline** | `pnpm cn-frontier compile --target cline --out .cn-frontier/cline` | `.clinerules` 与 MCP 配置 |
| **Claude Code** | `pnpm cn-frontier compile --target claude-code --out .cn-frontier/claude` | `CLAUDE.md` 与 `.mcp.json` |
| **Cursor / Trae / Qoder / 其他兼容 MCP 的宿主** | `pnpm cn-frontier compile --target generic` | 通用 Markdown Rules、MCP JSON 与接入清单 |
| **任意 stdio MCP 客户端** | `node dist/packages/adapters/src/cli.js mcp` | [Tools 与 Prompts 说明](packages/adapters/mcp-server/README.md) |
| **Git Hook / GitHub / GitLab / Gitee CI** | `cn-frontier review --mode live --base HEAD --requirement "..."` | 锁定测试基线 + 真实退出码 + 异源盲审 |

[客户端加载路径](docs/CLIENTS.md) · [实际联调范围](docs/COMPATIBILITY.md) · [更新与回滚](docs/UPDATE.md)（`update --dry-run` / `rollback`，无后台联网）。

**DeepSeek Harness 桌面端**：先 `pnpm build`，再安装官方桌面 bundle：

```sh
dsh plugin --profile desktop add ./packages/adapters/dsh-desktop --offline --ignore-scripts
pnpm cn-frontier doctor --target dsh                       # 分开报告：已安装 / 已配置 Key / 尚未探测
pnpm cn-frontier doctor --target dsh --probe               # 仅此命令发起 1 次最小真实请求，可能产生少量费用
```

桌面端按**调用会话自己的工作区**绑定 **9 个工具**（含 `frontier_review_answer`、`frontier_evidence_check`、`frontier_delivery_stamp`、`frontier_mode`；stdio MCP 另含离线计算器与工作项预处理共 11 个）、提示段与回合证据检查，不再依赖宿主进程目录。复核模式下模型在最终答复前调用 `frontier_review_answer`，由另一家族的已配置模型对整段答复做 live 复核：只有 `PASSED` 且封存回答回执验签通过才把本轮徽标记为**跨族盲审**；同族、无密钥、复核被拒或失败一律按裸答显示（没有 fixture 路径）。回合结束时若工作区代码有变化且存在关联的 Node 测试，会自动跑一次证据检查；交付时每个回合下方标注**裸答 / 单族自查 / 跨族盲审 / 带证据哈希**（带哈希时同时标明复核等级）。离线 fixture 永远不算跨族盲审；没有证据或代码/测试已变化但未重验时按裸答显示。

输入框左侧另有一个会话级一键切换按钮 **`模式：复核` / `模式：只裸答`**（`conversation.input.left` 槽位，调用 `POST /cn-frontier/mode?session=…&mode=bare|guarded`）：点一下即可切到省额度的只裸答模式，再点一下恢复复核。若被 `CN_FRONTIER_MODE` 锁定会置灰并提示原因；切换失败则保留旧模式并显示「切换失败」，不会假装成功；切换成功后本会话交付徽标立即同步刷新。详见 [桌面端说明](packages/adapters/dsh-desktop/docs/DETAIL.md)。

**WorkBuddy 官方本地插件**：先 `pnpm build`，在已初始化（有 `.cn-frontier.json`）的可信项目里运行 `node scripts/install-workbuddy-plugin.mjs --workspace <项目>`，再在 WorkBuddy 的插件市场里安装/启用本地插件 `cn-frontier` 并新开会话。插件自带技能、11 个 MCP 工具和单项目绑定；`cn-frontier workbuddy-bind --dir <项目> [--review-mode fixture|live]` 可切换绑定的项目或复核级别，`cn-frontier doctor --target workbuddy [--probe]` 分开报告插件注册、项目绑定、已配置 Key 与真实连通。WorkBuddy 的本地插件规范不支持 hooks 或聊天徽标插槽，所以它不能像 DSH 桌面端那样自动给每条回答盖章；交付等级由技能在调用 `frontier_delivery_stamp` 后显式写出。官方校验器、隔离目录安装与 stdio 往返已测，桌面市场安装与真实会话仍待实测，详见 [WorkBuddy 接入](docs/WORKBUDDY.md)。

**额度不够时一键只裸答**：有三种入口——在 **DSH 桌面端输入框左侧直接点 `模式：复核 / 模式：只裸答`**，或在项目里运行 `cn-frontier mode bare`（恢复用 `cn-frontier mode guarded`，查看用 `cn-frontier mode status`），或让模型调用 `frontier_mode` 工具。模式优先保存在项目 `.cn-frontier/mode.json`，同一项目的 DSH 与 WorkBuddy 共用；若工作区根目录不可写（例如 DSH 桌面会话开在 `C:\Users`，创建 `.cn-frontier` 会报 `EPERM`），自动改存到按工作区路径哈希命名的用户级 `~/.cn-frontier/workspaces/<key>/mode.json`（`CN_FRONTIER_STATE_DIR` 可改存储根目录），读取先本地后回退。DSH 徽标显示 **裸答** 且回合末不再自动跑检查，WorkBuddy 技能直接作答；`review` / `evidence_check` / 付费 live 操作都会被拒绝，不调用模型、不跑测试、不写回执。离线计算器仍可用。`CN_FRONTIER_MODE=bare` 可只对一个进程树临时覆盖；`doctor` 会报告当前模式。裸答省掉的是核验开销，答案本身不再有核验保证。

---

## 代码门禁 & 历史基准存档

```sh
# 离线演练证据门禁
cn-frontier review --mode fixture --base HEAD --requirement "退款必须逐笔校验，保留异常分支"
# 真实跨家族盲审门禁（退出码：0 通过 / 1 拒绝 / 2 阻塞或配置错误）
cn-frontier review --mode live --author deepseek-flash --policy cross_family --base HEAD --requirement "退款必须逐笔校验，保留异常分支"
```

### 15 道工程微题（GapBench）独立存档

<!-- cn-frontier:start -->
LIVE · 2026-12-19T20:15:53.363Z · SHA-256 8eb7a2c963f6076551a6d8958ec2d56534e87be8cff3af969654486b7deb5269

![GapBench Pareto](docs/live/round1/pareto.svg)
<!-- cn-frontier:end -->

更多完整历史评测与离线复核命令：
- `0.4.0` 发布验收与七种配置实测：[HOST_FINAL.md](docs/HOST_FINAL.md) · [HOST_CONFIRM.md](docs/HOST_CONFIRM.md) · [FINAL_ACCEPTANCE.md](docs/FINAL_ACCEPTANCE.md)（`pnpm check:final`）
- `0.3.0` 复杂任务与成本边界：[LIMITS.md](docs/LIMITS.md) · [DESKTOP_HOSTS.md](docs/DESKTOP_HOSTS.md)（`pnpm check:limits`、`pnpm check:desktop`、`pnpm check:hosts`）
- `0.2.0` 中文日常任务 48+12 题：[DAILY.md](docs/DAILY.md)（`pnpm check:daily`）
- 四家直连与 DeepSeek V4.1 Flash 15 题：[LIVE_RUN.md](docs/LIVE_RUN.md)（`pnpm check:live`）
- 离线夹具演练：[demo/report.html](docs/demo/report.html)（`DEMO / FIXTURE — NOT LIVE BENCHMARK`）

---

## 已知边界（实话实说）

- **WorkBuddy 内置会员额度未测**：当前所有 WorkBuddy 实测均通过**自备厂商 API Key 经本地回环桥转发**；如目标是直接增强会员内置模型，需单独验收原生路径。
- **`dsh` 接入路径**：648 组与偏难场景评测均通过独立驱动加载 `dsh` 插件运行，`0.4.0` 的 `host-run` CLI 当前直接内置 `workbuddy` / `opencode` 两个目标。桌面端目前按 Windows + DSH 0.3.0-rc.4 验证了隔离安装、三层自检、真实模型连通探测、9 个工具/提示注册、`/cn-frontier/mode` 会话路由，以及真实桌面会话中 `模式：复核 → 跨族盲审`（25s / ≈¥0.0613）与 `模式：只裸答 → 裸答 · 未复核`（12s / ≈¥0.0504）的双向切换；其他版号/平台仍待单独验收。
- **题目覆盖范围**：现有实测聚焦**可精确验算的封闭任务与 15 道工程微题**，尚未覆盖大型遗留代码仓重构、桌面 GUI 操控与开放式长文创作。
- **画像状态**：未在全量真实生产场景复核的画像保持 `verified: false`；`v2`（7 组）与 `v3`（`dsh/R3-single` 1 组）定向复验仅覆盖受影响任务，不能视作新全量基线。
- **费用口径**：报告中所有金额均为按保守价卡估算的人民币上界，实际扣款以各厂商账单为准。

[架构设计](docs/ARCHITECTURE.md) · [维护者指南](docs/MAINTAINERS.md) · [贡献约定](CONTRIBUTING.md) · Apache-2.0 · [LICENSE](LICENSE)
