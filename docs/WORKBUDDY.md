# WorkBuddy 接入

本页有两条接入路径：**推荐的官方本地插件**（技能 + stdio MCP 连接器，按项目绑定）和**兼容的 Custom Connector 导出器**（用户/项目两份 JSON 示例、规则与模型补丁草稿）。旧路径在 Windows 5.13.2 随附引擎 2.185.0 中实测注册了当时的 9 个工具和 5 个命令；本版新增 `frontier_mode` 后 MCP 为 10 个工具，随附引擎的整份导出复测尚未重跑。

## 官方本地插件（推荐）

官方插件位于 [`packages/adapters/workbuddy-plugin/cn-frontier`](../packages/adapters/workbuddy-plugin/cn-frontier/README.md)，包含 `.codebuddy-plugin/plugin.json`、`mcp.json`、技能 `skills/cn-frontier/SKILL.md`、图标、README 和启动器。安装脚本把插件、已编译的 `dist/`、`profiles/`、`presets/` 以及运行所需的生产依赖复制到 WorkBuddy 本地插件市场目录，不修改 WorkBuddy 的已安装状态。

在已构建的源码根运行（项目需已有 `.cn-frontier.json`）：

```sh
pnpm build
node scripts/install-workbuddy-plugin.mjs --workspace <项目目录> [--review-mode fixture|live]
cn-frontier doctor --target workbuddy
cn-frontier doctor --target workbuddy --probe
```

- 默认写入 `$WORKBUDDY_CONFIG_DIR/plugins/marketplaces/workbuddy-plugins-local/cn-frontier`（未设置时 `~/.workbuddy`），并更新该本地市场的 `.codebuddy-plugin/marketplace.json`；`WORKBUDDY_CONFIG_DIR` 可指向隔离目录。脚本只登记市场条目，不伪造 `installed_plugins.json`。
- 安装后需在 **WorkBuddy 插件市场** 找到并安装/启用本地插件 `cn-frontier`，然后新开会话或重连连接器。桌面插件的市场安装与真实会话使用尚未实测，见下方“验证状态”。
- WorkBuddy 以插件目录启动 MCP 进程，因此启动器不靠 `process.cwd()` 选项目：它读取 `CN_FRONTIER_WORKSPACE`（绝对路径，一次性覆盖）或 `~/.cn-frontier/workbuddy-workspace.json`（`CN_FRONTIER_HOME` 可改根目录）。换项目或复核级别用 `cn-frontier workbuddy-bind --dir <项目> [--review-mode fixture|live]`，随后重连连接器；`fixture` 是默认值，只跑本地检查，永远不算 live 跨族盲审。`live` 需要项目或其环境里已配置模型 Key，可能产生费用。
- 插件通过同一份 `instructions()` 暴露 10 个 MCP 工具（`frontier_route_task`、`frontier_compile_profile`、`frontier_review_gate`、`frontier_evidence_check`、`frontier_delivery_stamp`、`frontier_mode`、`frontier_list_profiles`、`frontier_run_bench_summary`、`frontier_calculate`、`frontier_prepare_work`）。技能会在交付前调用 `frontier_delivery_stamp` 并写出实际等级；`fixture` 不得说成跨族盲审。
- `doctor --target workbuddy [--probe [--model ID] [--timeout-ms N]]` 分开报告四层：**插件**（`registered` / `installedInHost` / 文件校验等）、**项目绑定**（工作区、复核模式）、**已配置 Key**（`configured_not_probed`，不发送请求）、**已真正连通**（只有显式 `--probe` 才发一次最小 chat completion，可能少量计费；不输出密钥或回复正文）。低层通过不代表高层已验。

### 只裸答（省额度）

```sh
cn-frontier mode bare       # 这个项目只直接作答
cn-frontier mode status     # 查看当前模式
cn-frontier mode guarded    # 恢复复核流程
```

也可以让模型在 WorkBuddy 中调用 `frontier_mode` 工具切换。模式优先保存在项目的 `.cn-frontier/mode.json`；工作区根目录不可写时自动回退到按规范化工作区路径命名的用户级 `~/.cn-frontier/workspaces/<key>/mode.json`（`CN_FRONTIER_STATE_DIR` 可改根），DSH 与 WorkBuddy 对同一项目共用：`bare` 时技能直接回答，不调用路由/复核/证据检查；`review_gate`、`evidence_check` 及付费 `live` 操作直接返回拒绝，不跑测试、不调用模型、不写回执，离线计算器仍可用；`frontier_delivery_stamp` 始终返回 **裸答 · 未复核**（旧回执不会让它升级）。`CN_FRONTIER_MODE=bare|guarded` 可覆盖单个进程树。裸答省掉的是核验开销，答案不再有核验保证。

WorkBuddy 的本地插件规范只支持技能与 MCP，不支持 hooks 或聊天徽标插槽。因此这里**不会自动给每条回答加界面标签**，也不会在回合结束自动跑证据检查；等级由技能显式调用工具后写入正文。需要每回合徽标时请用 DSH 桌面端。

### 验证状态（2026-12-21）

- 官方插件包通过 WorkBuddy 5.13.2 自带 `skill-plugin-creator` 的 `validate_plugin.py`：valid，仅一条 warning（无 auth 的 local-process connector 需要更严格人工审查）。
- 隔离 `WORKBUDDY_CONFIG_DIR` 中运行安装脚本成功，落盘后的插件再次通过官方校验；`doctor --target workbuddy` 显示 `installed.registered=true`、`installedInHost=false`（如实表示宿主尚未安装）、`binding.status=ok`、`configured.source=environment`、`connected.status=not_probed`。
- `tests/workbuddyPlugin.test.ts` 通过隔离配置目录验证市场登记、绑定与启动器 MCP 握手/工具列表；`tests/mode.test.ts` 覆盖裸答切换、拦截与旧回执不升级。
- **未验**：WorkBuddy 桌面插件市场的真实安装/启用、真实会话内的自动技能触发与界面显示；这些需要 GUI 实测，不能把随附引擎的结果当作桌面已完成。

## 随附引擎与旧版导出器

可用 [host-run](HOST_FINAL.md) 独立启动随附引擎，在一次性项目内完成分层复算。实测包含智谱、千问和 Kimi。此路径不会写入当前桌面会话的 models.json。默认质量模式保留完整指令，`--goal efficiency` 加默认 `auto` 在程序题自动精简。精简程序稿若因格式、执行或字段校验失败，最多再开一次完整指令会话。

在已构建的源码目录里先预览计划。下列两条均不会发出请求。

```sh
pnpm cn-frontier host-run --target workbuddy --brief docs/examples/public-brief.txt --config docs/examples/host-team.json
pnpm cn-frontier host-run --target workbuddy --input docs/host-confirm/tables.json --config docs/examples/host-team.json --goal efficiency
```

真实任务使用 `--runtime auto` 可定位已核实的 Windows 5.13.2 安装。开放稿件交人工核准，退出码 1 对应需要审核。

## 从可信工作区导出

```sh
cn-frontier doctor --target workbuddy
cn-frontier compile --target workbuddy --task audit_strict --dry-run
```

默认输出到 `.cn-frontier/exports/workbuddy/`。路径和模型 URL 可能包含本机或企业信息，请保留在本地。可用 `--out` 指定空目录。导出时若已有文件内容不同，保留原文件并中止。重复导出相同内容不会覆盖草稿。

| 文件 | 用法 |
| --- | --- |
| `connector.user.json` | 用户范围示例，stdio 的工作目录固定为导出时的可信项目根 |
| `connector.project.json` | 在目标项目选择项目范围，工作目录固定为导出时的可信项目根。5.13.2 随附引擎实测无法展开旧版 `${workspaceFolder}`，请在空目录重新导出 |
| `RULES.md` | 在任务说明或宿主支持的规则入口中使用。保留现有项目约束 |
| `models.json.patch` | `models` 提供拟合并的公开字段，`metadata` 供人工核对版本与上下文上限，后者不会写进宿主 |

在 **专家·技能·连接器 → 连接器 → 自定义连接器** 选择本机 stdio。按界面要求添加其中一份 JSON 的服务条目，核对 Node、已构建 CLI 和项目路径。只启用一个范围。若只提供用户级连接器，请保留固定工作目录和 `CN_FRONTIER_TRUSTED_ROOT`，在其他项目中停用。若界面只接受独立字段，分别填入 command、args、cwd 和 env。服务启动目录与信任路径不一致时会停止。

接通后先调用 `frontier_list_profiles`、`frontier_route_task`。支持 Prompts 的客户端还可选择 `compile_strict_audit`、`compile_cn_prose`、`blind_review_checklist` 和 `task_triage`。未提供 Prompts 入口时，用规则文件和 `frontier_compile_profile` 取得提示。项目范围、变量展开及 Prompts 的可见性取决于实际安装版本。服务自身通过 [stdio 协议往返测试](../packages/adapters/mcp-server/README.md)。

## 预览真实文件的差异

检查本机设置页记录的保存位置。国内版候选为 `~/.workbuddy/models.json`，历史 CodeBuddy 目录可能为 `~/.codebuddy/models.json`，国际版文档列出 `~/.workbuddy-ai/models.json`。**不会自动搜索这些路径。** 如目标不存在，先用宿主界面创建自定义模型，再指向已有文件。

```sh
cn-frontier compile --target workbuddy --models-path "$HOME/.workbuddy/models.json" --dry-run
```

- 无 `--models-path` 时，相对于空列表预览，`comparedExisting` 为 false。指定目标后，`diff` 只列出新增内容，不回显原文件、其他模型或凭据。若模型 ID 已存在但 URL 不同或缺失，`conflicts` 增加，整条跳过，防止已有凭据被改绑。
- 映射为 `id`、`name`、`vendor`、完整 Chat Completions `url`、`supportsToolCall`、`supportsImages` 和 `supportsReasoning`。能力取自所选画像，查看补丁中的 `profileVerified`。未核验标志是适配建议，需按真实服务校对。保留旧模型的显式 false、现有显示名称、可见模型名单及其他字段。
- 不填入或拷贝 Key。云模型需在宿主界面添加凭据。没有实测值的输入输出上限保持空占位。若已设置 `availableModels`，新增模型可能需要在 UI 中手动启用。confidential 配置仅导出显式 local 的回环模型，宿主本身的其他连接器及辅助模型仍需单独审查。

## 显式应用与回退

在已核实宿主版本、预览内容、拥有目标目录独占写入权且关闭宿主后，才使用以下命令。

```sh
cn-frontier compile --target workbuddy --models-path "$HOME/.workbuddy/models.json" --apply
```

若自动检测不到版号，可通过 `--host-version` 提供实际版本。CLI 将 1.x 作为本项目测试的兼容候选，未知版本保留草稿。该范围只经过模拟结构测试，不代表腾讯承诺兼容。文件必须为 UTF-8 严格 JSON、顶层含 `models` 数组，每项含唯一字符串 ID。若含 `version` 或 `schemaVersion`，合并器目前只接受已测试的 `"1.0.0"` 标记。其他版本请手动比对。拒绝链接、硬链接、重复模型、重复关键属性及超过 4 MB 的文件。

仅当确有变更时，先在目标旁创建并校验逐字节备份 `models.json.cn-frontier-<uuid>.bak`，再写入同目录临时文件。复读确认原文未变后原子替换。补丁采用插入式编辑，保留原始凭据和其他字段的文本表示。没有跨进程锁，应用期间不要并发修改文件。备份含原文件敏感内容，沿用所在目录的访问控制，勿提交到 Git。回退时先关闭宿主并核对备份路径，再用该次返回的 `backup` 文件还原目标。宿主配置回退独立于 `cn-frontier rollback`。

## 证据范围

2026-12-20 查阅腾讯 [WorkBuddy 自定义连接器](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Connector)、[模型配置](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Model) 与 [国际版模型配置](https://www.workbuddy.ai/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Model-Configuration)。连接器文档指向 [WorkBuddy Code IDE MCP 参考](https://www.codebuddy.cn/docs/ide/User-guide/MCP)，[models.json 字段表](https://www.codebuddy.cn/docs/ide/Features/models) 来自相关产品。字段复用和作用域示例需在具体 WorkBuddy 版本复核。
