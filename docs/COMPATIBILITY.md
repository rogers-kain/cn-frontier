# 兼容性记录

2026-12-20 核对；2026-12-21 补 DeepSeek Harness 桌面端 bundle、回合证据检查与界面四档标注，以及 WorkBuddy 官方本地插件与项目级「只裸答 / 复核」切换。检测器只读 PATH、包或 Windows 安装元数据，并检查指定模型环境变量是否存在。读不到版本时保留草稿。可用 `--host-version` 声明缺失的版本，已识别的不兼容版本仍会阻止写入。详见[桌面实测、费用和失败案例](DESKTOP_HOSTS.md)。

| 宿主 | 版本候选 | Tools | Prompts | Rules | Config | 实机状态 |
| --- | --- | --- | --- | --- | --- | --- |
| DeepSeek Harness (`dsh`) | 0.3.0-rc.4 | Cordis 注册 9 个工具（含 `frontier_mode`、回答级复核 `frontier_review_answer`、证据检查与交付盖章） | 系统提示段（逐会话动态编译） | 自动注入 | `packages/adapters/dsh-desktop` 官方桌面 bundle；`dsh-plugin` 保留无头接入 | Windows 桌面端已验隔离安装、三层 doctor、真实模型连通探测（1 次最小请求）与工具/提示热重载；headless 回环联调见验收记录；完整跨族 live 盲审、界面目视与其他平台/版号待验 |
| WorkBuddy | 5.13.2 官方本地插件校验通过 | MCP 10 个工具（官方本地插件与旧导出器同源） | 5 个命令模板，UI 待验 | 技能 `SKILL.md` 显式附加；旧导出器出 RULES.md | 官方本地插件（marketplace 登记 + 项目绑定）；旧 user / project 导出草稿、models 补丁 | 官方 validator 通过（仅 local-process 警告）；隔离配置目录安装、绑定、`doctor`、启动器 stdio 往返已测；桌面插件市场安装、真实会话与自动触发待验；随附引擎旧版项目连接器已测 |
| OpenCode | 2.x | stdio 计算器已验 | 服务提供，UI 待验 | AGENTS.md | opencode.jsonc | Desktop 2.6.5 随附 CLI 独立会话，回环及真实模型已测 |
| Cline | 3.x | stdio | 服务提供，UI 待验 | .clinerules/cn-frontier.md | cline_mcp_settings.json | PENDING_REAL_HOST_SMOKE |
| Claude Code | 2.x | stdio | 服务提供，UI 待验 | CLAUDE.md | .mcp.json | PENDING_REAL_HOST_SMOKE |
| 通用 MCP、Cursor、Trae 等 | 未知宿主通用导出 | stdio | 服务提供，UI 待验 | Markdown | mcp.json、检查单 | PENDING_REAL_HOST_SMOKE |
| MCP 协议 | 2025-11-25，另兼容三个较早版本 | 10 个工具 | 5 个模板 | Markdown | stdio JSON-RPC | Node 子进程握手、列表、调用和失败分支已测 |
| Git / CI | Node ≥ 22 | CLI | 规则编译 | Markdown | JSON | 本地临时 Git 仓验证，远程 CI 待验 |

客户端可使用工具并不代表一定展示 Prompt 菜单。通用规则和客户端配置会写到指定导出目录，既有配置需自行核对合并。WorkBuddy 仅允许显式目标与确认版本下的追加写入。版本候选以 [检测器](../packages/adapters/src/detect.ts) 为准，未知目标使用通用导出。启动命令和路径见 [各客户端](CLIENTS.md)、[WorkBuddy](WORKBUDDY.md) 与 [MCP](../packages/adapters/mcp-server/README.md)。

## 通过宿主分层执行

WorkBuddy 5.13.2 和 OpenCode 2.6.5 的 Windows 随附引擎已各做两类验证。其一是真实宿主配本地模拟模型，覆盖同族、分歧、跨家族多数和不透明别名拒绝。其二是宿主发起、受限桥接至千问、智谱和 Kimi 的计费任务，见[逐题实测](HOST_TEAMS.md)。`host-run` 在一次性配置中执行，MCP 只开放一个计算器。正常导出在 0.4.0 实测时为 9 个工具和 5 个提示；本版新增 `frontier_mode` 后为 10 个工具，随附引擎整份导出复测待补。压缩会话指令仅支持 WorkBuddy。

0.4.0 在上述两个版本支持 `--runtime auto`。实机验证覆盖单家族、两家族冲突、三家族多数、不透明别名拦截、`--brief` 文案候选和不同程序格式的归一化。公开原文仅供一次性对话，开放稿件需要人工定稿。`--runtime auto` 按受信本地目录及版本元数据筛选，找不到唯一安装时拒绝自动选择。此许可与宿主配置写入分开判断。见[新版宿主实测](HOST_FINAL.md)。

两款 GUI 的操作、自动接管既有对话和其他系统的进程隔离仍为 PENDING_REAL_HOST_SMOKE。未对 dsh 宣称这批模型的实测收益。

## WorkBuddy 官方本地插件与两种交付模式（2026-12-21）

1. `packages/adapters/workbuddy-plugin/cn-frontier` 是官方本地插件包：`.codebuddy-plugin/plugin.json`、`mcp.json`、技能 `skills/cn-frontier/SKILL.md`、图标与启动器。`scripts/install-workbuddy-plugin.mjs --workspace <项目>` 复制插件和运行所需构建产物到 `$WORKBUDDY_CONFIG_DIR/plugins/marketplaces/workbuddy-plugins-local/cn-frontier`，只 update 本地市场清单，不伪造宿主已安装状态。插件市场内的安装/启用仍需用户在 WorkBuddy 界面完成。
2. WorkBuddy 用插件目录启动 MCP 进程，启动器按 `CN_FRONTIER_WORKSPACE` 或 `~/.cn-frontier/workbuddy-workspace.json` 选可信项目；后者由 `cn-frontier workbuddy-bind --dir PROJECT [--review-mode fixture|live]` 原子更新。默认 `fixture` 只跑本地检查，`live` 需要项目已有可用模型凭据并接受费用。启动器不依赖宿主进程目录，也不把任意未绑定目录当工作区。
3. 官方插件规范（5.13.2）不支持本地 hooks 或聊天徽标插槽。因此 WorkBuddy 侧没有 DSH 那样的回合结束自动证据检查与界面四档徽标：技能要求模型在交付前调用 `frontier_delivery_stamp` 并把实际等级写进正文；不调用时不能自称已盖章。`doctor --target workbuddy [--probe]` 分开报告插件文件/登记（`installed.installedInHost` 区分宿主实际安装）、项目绑定、已配置 Key 与真实连通。
4. 交付模式按项目优先保存在 `.cn-frontier/mode.json`（`CN_FRONTIER_MODE=bare|guarded` 可覆盖单进程树），DSH 与 WorkBuddy 共用。若工作区根目录不可写（如桌面会话开在 `C:\Users`，创建 `.cn-frontier` 报 `EPERM`），自动回退到按规范化工作区路径哈希命名的用户级状态 `~/.cn-frontier/workspaces/<key>/mode.json`（根可用 `CN_FRONTIER_STATE_DIR` 覆盖）：读取先本地、后回退，已有状态原地更新。用 `cn-frontier mode bare|guarded|status`、桌面按钮或 `frontier_mode` 工具切换。`bare` = 只裸答：不调用路由/复核/证据检查，不跑测试、不写回执，付费 live 操作拒绝，离线计算器允许；`delivery_stamp` 返回「裸答 / 未复核」（`bare_mode`），旧回执不升级；CLI `review`、`assist`、`bench run --mode live`、`host-run --mode live`、`update --probe`、`calibrate`、`watch`、`doctor --probe`、`init --probe` 等在 bare 下均拒绝。默认 `guarded` 行为不变。
5. 2026-12-21 验证：`tests/mode.test.ts` 覆盖模式默认值、环境覆盖、损坏/符号链接防护、工具拦截、旧回执不升级、提示词切换、DSH turn hook 跳过检查与 WorkBuddy 绑定 launcher；`tests/workbuddyPlugin.test.ts` 在隔离配置目录安装并用启动器跑 MCP 握手/工具列表；官方 `validate_plugin.py` 对模板及安装后的目录均为 valid（仅 local-process connector warning）；`doctor --target workbuddy` 在隔离目录报告 `installed.registered=true`、`installedInHost=false`、`binding.status=ok`。**未验**：真实 WorkBuddy 桌面插件市场安装/启用与会话内自动技能行为；旧导出器的 10 工具版本也未在随附引擎重跑。

## dsh 生命周期与验证层次

1. 宿主读取 `dsh.bundle.patch`，插入唯一 `cn-frontier` 行，等待 tools、systemPrompt 与可选 webServer 服务后调用 `apply`。官方桌面 bundle 位于 `packages/adapters/dsh-desktop`；无头入口仍在 `packages/adapters/dsh-plugin`。
2. 工作目录按**调用会话的 workspace** 解析（`workingDirectory.get(session)`），每个会话各用各的项目根；旧的无会话环境回退到启动目录。远端 workspace 被拒绝，`CN_FRONTIER_TRUSTED_ROOT` 可再限定允许的根路径。成功后注册不插值的动态系统提示段（契约按会话编译）与带 `frontier_` 前缀的 10 个 MCP / 8 个 DSH 原生工具；Cordis 在插件卸载时回收注册项。
3. 编译异常显示诊断提示，工具参数错误、不可信工作区或工作目录变化返回 BLOCKED。`frontier_review_gate` 等显式工具仍只在明确调用时执行；此外 DSH 桌面端挂载 `session/event`：`turn/start` 记录本轮工作区指纹，`agent/turn-stopping` 在代码确有改动、存在关联的 Node 测试且尚无当前有效回执时自动运行一次证据检查（fixture），结果写成本轮 stamp。未改动或未运行测试时如实记裸答，不冒充已复核；它不会拦截宿主的任意写入，也不是对所有宿主生效的强制拦截器。工作区为 `bare` 时不跑自动检查，直接记 `bare_mode` 的裸答（调用 `frontier_mode` 切到 bare 时也会把该结果记入本轮记录，避免显示旧等级）。
4. `frontier_delivery_stamp` 与只读路由 `GET /cn-frontier/delivery?session=…&turn=…` 返回同一份回执判定；`client.js` 注册 `conversation.chat.turnTail` 插槽显示四档：**裸答 / 单族自查 / 跨族盲审 / 带证据哈希**，带哈希时同时写复核等级。只有 `mode=live` 且跨家族复核通过的有效回执才显示跨族盲审；fixture、缺少/过期或被篡改的回执不得升级显示。
5. `doctor --target dsh` 分开报告「已安装（profile/resolve/client）」「已配置 Key（`configured_not_probed`）」「已真正连通（只有显式 `--probe` 才发一次最小 chat completion，可能少量计费）」；不会输出密钥或模型回复正文。用法与实测见 [桌面端说明](../packages/adapters/dsh-desktop/docs/DETAIL.md) 与 [宿主验收记录](DSH_E2E_CHECKLIST.md)。
6. [契约测试](../tests/dsh.test.ts)、[桌面 bundle / 徽标 / doctor 测试](../tests/dshDesktop.test.ts)（另有 `dshDoctor.test.ts`、`delivery.test.ts`、`mode.test.ts`）检查会话绑定、四档文案与回退、三层自检、裸答切换与旧回执不升级，以及只读工作区回退到用户级状态后仍可双向切换。2026-12-21 Windows + DSH 0.3.0-rc.4：隔离 profile 安装成功；真实模型连通探测为 `deepseek-flash` 1 次调用成功；运行中的桌面宿主热重载后可见新提示段（含只裸答切换说明）与 **8 个** `frontier_*` 工具 schema、输入框左侧「模式：复核 / 模式：只裸答」按钮。首次真实点击暴露 `C:\Users` 工作区不可写导致切换失败，修复后同一工作区 `setMode('C:/Users', 'bare')` → `readMode` → `setMode('C:/Users', 'guarded')` 走用户级回退目录成功（回归测试覆盖）。**未验**：完整 live 跨族盲审、其他 DSH 版号与 macOS / Linux。

## 线上边界

DeepSeek、百炼 Qwen、智谱 GLM 和 Moonshot Kimi 已经通过官方 API 完成[三轮 GapBench](LIVE_RUN.md)。另有两轮 DeepSeek V4.1 Flash 直连与 Tier 1 同家族复审实测。记录包含通过数、耗时和费用估算。模型权重、实际扣费、长上下文上限和限流策略未独立核实。聚合网关真实推理、海外参考和其他模型仍为 **PENDING_LIVE_RUN**。CLI 模式、外发审批和密钥策略见 [安全说明](../SECURITY.md)。宿主自身的模型、联网功能与日志不受本工具代管。
