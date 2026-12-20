# 兼容性记录

2026-12-20 核对；2026-12-21 补 DeepSeek Harness 桌面端 bundle、回合证据检查与界面四档标注。检测器只读 PATH、包或 Windows 安装元数据，并检查指定模型环境变量是否存在。读不到版本时保留草稿。可用 `--host-version` 声明缺失的版本，已识别的不兼容版本仍会阻止写入。详见[桌面实测、费用和失败案例](DESKTOP_HOSTS.md)。

| 宿主 | 版本候选 | Tools | Prompts | Rules | Config | 实机状态 |
| --- | --- | --- | --- | --- | --- | --- |
| DeepSeek Harness (`dsh`) | 0.3.0-rc.4 | Cordis 注册 7 个工具（含证据检查与交付盖章） | 系统提示段（逐会话动态编译） | 自动注入 | `packages/adapters/dsh-desktop` 官方桌面 bundle；`dsh-plugin` 保留无头接入 | Windows 桌面端已验隔离安装、三层 doctor、真实模型连通探测（1 次最小请求）与工具/提示热重载；headless 回环联调见验收记录；完整跨族 live 盲审、界面目视与其他平台/版号待验 |
| WorkBuddy | 1.x 合成写入测试，5.x 仅草稿 | 两个作用域各注册 9 个工具 | 5 个命令注册，UI 待验 | 显式附加 | user / project 草稿、models 补丁 | 5.13.2 随附引擎 2.185.0，回环及真实模型项目连接器已测 |
| OpenCode | 2.x | stdio 计算器已验 | 服务提供，UI 待验 | AGENTS.md | opencode.jsonc | Desktop 2.6.5 随附 CLI 独立会话，回环及真实模型已测 |
| Cline | 3.x | stdio | 服务提供，UI 待验 | .clinerules/cn-frontier.md | cline_mcp_settings.json | PENDING_REAL_HOST_SMOKE |
| Claude Code | 2.x | stdio | 服务提供，UI 待验 | CLAUDE.md | .mcp.json | PENDING_REAL_HOST_SMOKE |
| 通用 MCP、Cursor、Trae 等 | 未知宿主通用导出 | stdio | 服务提供，UI 待验 | Markdown | mcp.json、检查单 | PENDING_REAL_HOST_SMOKE |
| MCP 协议 | 2025-11-25，另兼容三个较早版本 | 9 个工具 | 5 个模板 | Markdown | stdio JSON-RPC | Node 子进程握手、列表、调用和失败分支已测 |
| Git / CI | Node ≥ 22 | CLI | 规则编译 | Markdown | JSON | 本地临时 Git 仓验证，远程 CI 待验 |

客户端可使用工具并不代表一定展示 Prompt 菜单。通用规则和客户端配置会写到指定导出目录，既有配置需自行核对合并。WorkBuddy 仅允许显式目标与确认版本下的追加写入。版本候选以 [检测器](../packages/adapters/src/detect.ts) 为准，未知目标使用通用导出。启动命令和路径见 [各客户端](CLIENTS.md)、[WorkBuddy](WORKBUDDY.md) 与 [MCP](../packages/adapters/mcp-server/README.md)。

## 通过宿主分层执行

WorkBuddy 5.13.2 和 OpenCode 2.6.5 的 Windows 随附引擎已各做两类验证。其一是真实宿主配本地模拟模型，覆盖同族、分歧、跨家族多数和不透明别名拒绝。其二是宿主发起、受限桥接至千问、智谱和 Kimi 的计费任务，见[逐题实测](HOST_TEAMS.md)。`host-run` 在一次性配置中执行，MCP 只开放一个计算器。正常导出的 9 个工具和 5 个提示保持独立。压缩会话指令仅支持 WorkBuddy。

0.4.0 在上述两个版本支持 `--runtime auto`。实机验证覆盖单家族、两家族冲突、三家族多数、不透明别名拦截、`--brief` 文案候选和不同程序格式的归一化。公开原文仅供一次性对话，开放稿件需要人工定稿。`--runtime auto` 按受信本地目录及版本元数据筛选，找不到唯一安装时拒绝自动选择。此许可与宿主配置写入分开判断。见[新版宿主实测](HOST_FINAL.md)。

两款 GUI 的操作、自动接管既有对话和其他系统的进程隔离仍为 PENDING_REAL_HOST_SMOKE。未对 dsh 宣称这批模型的实测收益。

## dsh 生命周期与验证层次

1. 宿主读取 `dsh.bundle.patch`，插入唯一 `cn-frontier` 行，等待 tools、systemPrompt 与可选 webServer 服务后调用 `apply`。官方桌面 bundle 位于 `packages/adapters/dsh-desktop`；无头入口仍在 `packages/adapters/dsh-plugin`。
2. 工作目录按**调用会话的 workspace** 解析（`workingDirectory.get(session)`），每个会话各用各的项目根；旧的无会话环境回退到启动目录。远端 workspace 被拒绝，`CN_FRONTIER_TRUSTED_ROOT` 可再限定允许的根路径。成功后注册不插值的动态系统提示段（契约按会话编译）与带 `frontier_` 前缀的 9 个 MCP / 7 个 DSH 原生工具；Cordis 在插件卸载时回收注册项。
3. 编译异常显示诊断提示，工具参数错误、不可信工作区或工作目录变化返回 BLOCKED。`frontier_review_gate` 等显式工具仍只在明确调用时执行；此外 DSH 桌面端挂载 `session/event`：`turn/start` 记录本轮工作区指纹，`agent/turn-stopping` 在代码确有改动、存在关联的 Node 测试且尚无当前有效回执时自动运行一次证据检查（fixture），结果写成本轮 stamp。未改动或未运行测试时如实记裸答，不冒充已复核；它不会拦截宿主的任意写入，也不是对所有宿主生效的强制拦截器。
4. `frontier_delivery_stamp` 与只读路由 `GET /cn-frontier/delivery?session=…&turn=…` 返回同一份回执判定；`client.js` 注册 `conversation.chat.turnTail` 插槽显示四档：**裸答 / 单族自查 / 跨族盲审 / 带证据哈希**，带哈希时同时写复核等级。只有 `mode=live` 且跨家族复核通过的有效回执才显示跨族盲审；fixture、缺少/过期或被篡改的回执不得升级显示。
5. `doctor --target dsh` 分开报告「已安装（profile/resolve/client）」「已配置 Key（`configured_not_probed`）」「已真正连通（只有显式 `--probe` 才发一次最小 chat completion，可能少量计费）」；不会输出密钥或模型回复正文。用法与实测见 [桌面端说明](../packages/adapters/dsh-desktop/docs/DETAIL.md) 与 [宿主验收记录](DSH_E2E_CHECKLIST.md)。
6. [契约测试](../tests/dsh.test.ts)、[桌面 bundle / 徽标 / doctor 测试](../tests/dshDesktop.test.ts)（另有 `dshDoctor.test.ts`、`delivery.test.ts`）检查会话绑定、四档文案与回退、三层自检。2026-12-21 Windows + DSH 0.3.0-rc.4：隔离 profile 安装成功；真实模型连通探测为 `deepseek-flash` 1 次调用成功；运行中的桌面宿主热重载后可见新提示段与 7 个工具。**未验**：完整 live 跨族盲审、徽标在真实界面的目视确认、其他 DSH 版号与 macOS / Linux。

## 线上边界

DeepSeek、百炼 Qwen、智谱 GLM 和 Moonshot Kimi 已经通过官方 API 完成[三轮 GapBench](LIVE_RUN.md)。另有两轮 DeepSeek V4.1 Flash 直连与 Tier 1 同家族复审实测。记录包含通过数、耗时和费用估算。模型权重、实际扣费、长上下文上限和限流策略未独立核实。聚合网关真实推理、海外参考和其他模型仍为 **PENDING_LIVE_RUN**。CLI 模式、外发审批和密钥策略见 [安全说明](../SECURITY.md)。宿主自身的模型、联网功能与日志不受本工具代管。
