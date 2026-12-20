# 接到现有宿主

从可信项目根目录运行 CLI。下列命令把文件写入独立目录，适合先看变更再合并。对于全新的工作区，可把 `--out` 改为 `.`。如检测到目标文件已经存在，导出器会在写入前拒绝本次覆盖。

```sh
cn-frontier compile --client opencode --task code --out .cn-frontier/opencode
cn-frontier compile --client cline --task code --out .cn-frontier/cline
cn-frontier compile --client claude-code --task code --out .cn-frontier/claude
cn-frontier compile --client generic --task code --out .cn-frontier/generic
```

从源码运行时，把命令名替换为 `node /path/to/cn-frontier/dist/packages/adapters/src/cli.js`。导出的 stdio 启动项使用本机 Node 和已构建 CLI 的绝对路径，无需全局安装。路径中可能有本机用户名，分享前请改用接收方环境。迁移机器或重新安装后请重新导出，或在有可靠 PATH 的环境中将启动命令改成 `cn-frontier mcp`。配置不会复制上游地址、Key 或密钥变量值。

## 各客户端如何加载

| 客户端 | 项目规则 | 挂载方式 |
| --- | --- | --- |
| OpenCode v2 | `AGENTS.md` | 合并 `opencode.jsonc` 下的 `mcp.servers.cn-frontier`，在项目根目录运行 OpenCode |
| Cline | `.clinerules/cn-frontier.md` | 在扩展的 MCP 配置中合并 `cline_mcp_settings.json` 的同名条目；CLI 可设置 `CLINE_MCP_SETTINGS_PATH` 指向该文件 |
| Claude Code | `CLAUDE.md` | 合并项目 `.mcp.json`，核对启动路径后在客户端确认项目级服务 |
| 通用 MCP | `cn-frontier.rules.md` | 合并 `mcp.json` 的 `mcpServers` 对象。`--client mcp` 输出这两份文件 |
| Cursor、Trae、未知宿主 | `cn-frontier.rules.md` | 回退到通用导出，另附 `CHECKLIST.md`。按客户端实际设置位置合并，未声称原生联调 |
| dsh | `cn-frontier.rules.md` | 同时导出可读 JSON 补丁；桌面端首选官方 bundle `packages/adapters/dsh-desktop`（按会话工作区绑定，含回合证据检查与界面四档标注），用法见 [桌面端说明](../packages/adapters/dsh-desktop/docs/DETAIL.md) 与 [宿主验收](DSH_E2E_CHECKLIST.md) |
| CI | `cn-frontier.rules.md` | `cn-frontier.rules.json` 提供提示词、参数和路由策略供现有流水线消费，门禁仍由 `review` 的退出码决定 |

原有规则请保留并检查是否存在冲突。OpenCode 工作区若已有 `opencode.json`，请合并到原有文件。Cline 不会自动加载工作区根目录的 MCP 配置，单独指定 CLI 配置时也要保留现有服务。

## 接线检查

1. 先运行 `cn-frontier doctor`，核对模型、Tier、数据分级与复核模式。确认客户端的 MCP 子进程工作目录是预期的 Git 项目根目录。dsh 桌面端另用 `cn-frontier doctor --target dsh` 分开核对「已安装 / 已配置 Key / 是否真实连通」；只有加 `--probe` 才发起一次最小真实请求，可能产生少量费用。
2. 在客户端列出工具，调用 `frontier_list_profiles` 和 `frontier_route_task`，再检查 `frontier_compile_profile` 返回的任务规则。所选模型与客户端实际运行模型须由宿主或操作者对齐。
3. 仅在可信工作区授权复核。`frontier_review_gate` 会执行项目测试，客户端不可传入任意 shell 命令。离线夹具不会签发真实云端复核结果。`frontier_run_bench_summary` 仅读取已生成快照。
4. 未确认兼容版本时，先保留更新草稿。导出文件和 stdio 协议测试的通过范围见 [兼容性记录](COMPATIBILITY.md)。变更部署或权限后，重新检查数据出站与可用凭据。

### 参考规范

2026-12-20 核对 [OpenCode 项目指令](https://opencode.ai/docs/instructions/)、[OpenCode MCP 本地服务](https://opencode.ai/docs/mcp-servers/)、[Cline 工作区规则](https://docs.cline.bot/customization/cline-rules)、[Cline MCP 概览](https://docs.cline.bot/mcp/mcp-overview)、[Claude Code 记忆](https://code.claude.com/docs/en/memory.md) 和 [Claude Code MCP 作用域](https://code.claude.com/docs/en/mcp.md)。
