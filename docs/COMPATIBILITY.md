# 兼容性记录

2026-12-20 核对。检测器只读 PATH、包或 Windows 安装元数据，并检查指定模型环境变量是否存在。读不到版本时保留草稿。可用 `--host-version` 声明缺失的版本，已识别的不兼容版本仍会阻止写入。详见[桌面实测、费用和失败案例](DESKTOP_HOSTS.md)。

| 宿主 | 版本候选 | Tools | Prompts | Rules | Config | 实机状态 |
| --- | --- | --- | --- | --- | --- | --- |
| DeepSeek Harness | 0.3.0-rc.4 | Cordis 注册 5 个工具 | 系统提示段 | 自动注入 | 本地链接 dsh.bundle | Windows headless 已通过隔离联调，模型为回环桩 |
| WorkBuddy | 1.x 合成写入测试，5.x 仅草稿 | 两个作用域各注册 7 个工具 | 5 个命令注册，UI 待验 | 显式附加 | user / project 草稿、models 补丁 | 5.13.2 随附引擎 2.185.0，回环及真实模型项目连接器已测 |
| OpenCode | 2.x | stdio 计算器已验 | 服务提供，UI 待验 | AGENTS.md | opencode.jsonc | Desktop 2.6.5 随附 CLI 独立会话，回环及真实模型已测 |
| Cline | 3.x | stdio | 服务提供，UI 待验 | .clinerules/cn-frontier.md | cline_mcp_settings.json | PENDING_REAL_HOST_SMOKE |
| Claude Code | 2.x | stdio | 服务提供，UI 待验 | CLAUDE.md | .mcp.json | PENDING_REAL_HOST_SMOKE |
| 通用 MCP、Cursor、Trae 等 | 未知宿主通用导出 | stdio | 服务提供，UI 待验 | Markdown | mcp.json、检查单 | PENDING_REAL_HOST_SMOKE |
| MCP 协议 | 2025-11-25，另兼容三个较早版本 | 7 个工具 | 5 个模板 | Markdown | stdio JSON-RPC | Node 子进程握手、列表、调用和失败分支已测 |
| Git / CI | Node ≥ 22 | CLI | 规则编译 | Markdown | JSON | 本地临时 Git 仓验证，远程 CI 待验 |

客户端可使用工具并不代表一定展示 Prompt 菜单。通用规则和客户端配置会写到指定导出目录，既有配置需自行核对合并。WorkBuddy 仅允许显式目标与确认版本下的追加写入。版本候选以 [检测器](../packages/adapters/src/detect.ts) 为准，未知目标使用通用导出。启动命令和路径见 [各客户端](CLIENTS.md)、[WorkBuddy](WORKBUDDY.md) 与 [MCP](../packages/adapters/mcp-server/README.md)。

## 通过宿主分层执行

WorkBuddy 5.13.2 和 OpenCode 2.6.5 的 Windows 随附引擎已各做两类验证。其一是真实宿主配本地模拟模型，覆盖同族、分歧、跨家族多数和不透明别名拒绝。其二是宿主发起、受限桥接至千问、智谱和 Kimi 的计费任务，见[逐题实测](HOST_TEAMS.md)。`host-run` 在一次性配置中执行，MCP 只开放一个计算器。正常导出的 7 个工具和 5 个提示保持独立。压缩会话指令仅支持 WorkBuddy。

0.4.0 在上述两个版本支持 `--runtime auto`。实机验证覆盖单家族、两家族冲突、三家族多数、不透明别名拦截、`--brief` 文案候选和不同程序格式的归一化。公开原文仅供一次性对话，开放稿件需要人工定稿。`--runtime auto` 按受信本地目录及版本元数据筛选，找不到唯一安装时拒绝自动选择。此许可与宿主配置写入分开判断。见[新版宿主实测](HOST_FINAL.md)。

两款 GUI 的操作、自动接管既有对话和其他系统的进程隔离仍为 PENDING_REAL_HOST_SMOKE。未对 dsh 宣称这批模型的实测收益。

## dsh 生命周期与验证层次

1. 宿主读取 `dsh.bundle.patch`，插入唯一 `cn-frontier` 行，等待 tools 和 systemPrompt 服务后调用 `apply`。
2. 验证启动目录和 `CN_FRONTIER_TRUSTED_ROOT`。未显式选择当前目录时保持静默。成功后注册不插值的系统提示段和带 `frontier_` 前缀的工具。重启 profile 可刷新提示与版本。Cordis 在插件卸载时回收注册项。
3. 编译异常显示诊断提示，工具参数错误或工作目录变化返回 BLOCKED。门禁只在明确调用时执行。宿主侧流程没有强制拦截所有写入或所有会话结束事件。
4. [独立契约测试](../tests/dsh.test.ts) 检查入口、挂载、隔离与错误回退。[真实宿主脚本](DSH_E2E_CHECKLIST.md) 检查本机安装、配置、工具调用、回环异源复审、测试篡改及失败测试的实际回执。Desktop 图形界面、其他版号、真实模型调用与 macOS / Linux 的宿主行为仍待验。

## 线上边界

DeepSeek、百炼 Qwen、智谱 GLM 和 Moonshot Kimi 已经通过官方 API 完成[三轮 GapBench](LIVE_RUN.md)。另有两轮 DeepSeek V4.1 Flash 直连与 Tier 1 同家族复审实测。记录包含通过数、耗时和费用估算。模型权重、实际扣费、长上下文上限和限流策略未独立核实。聚合网关真实推理、海外参考和其他模型仍为 **PENDING_LIVE_RUN**。CLI 模式、外发审批和密钥策略见 [安全说明](../SECURITY.md)。宿主自身的模型、联网功能与日志不受本工具代管。
