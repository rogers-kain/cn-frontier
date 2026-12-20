# DeepSeek Harness 宿主验收

## 无需模型 Key 的本机联调

从构建好的 cn-frontier 根目录运行。依赖现有 Node 22+、Git、可在 PATH 找到的 `dsh` 和可离线启动的 pnpm。脚本只将本地构建链接到临时配置，不安装全局依赖。

```sh
node scripts/verify-dsh-host.mjs
```

1. 在系统临时目录创建独立 Git 仓库。仅传递系统必需的环境变量，重设 HOME、USERPROFILE、DSH_HOME、应用数据与缓存路径，禁用遥测和联网安装。允许复用本机已缓存的 Corepack 包管理器。
2. 运行 `dsh --version`，用 `dsh plugin --profile headless add <local-bundle> --offline --ignore-scripts` 安装，再用 `dsh headless --dump-config` 和临时 profile 清单双重核对包名。
3. 创建已提交的基线和可复现修复。实际启动三个 `dsh headless --json` 进程。回环服务器仅绑定 127.0.0.1 的临时端口，向宿主发送 Messages SSE。首次请求核验系统提示段和已注册工具，后续两步分别调用 `frontier_compile_profile` 和 `frontier_review_gate`。
4. 进程内设置真实复审传输路径，使用 `confidential`、显式 local 的两个模拟家族和临时 HTTP 端点。仅正例允许发起一次回环 Chat Completions 复审，断言新会话只接收原始需求、变更和测试证据。负例在发出复审前截断。
5. 检查工具返回的业务状态、真实测试退出码、JSONL 最终记录与宿主完成事件。脚本完成或出错时关闭端口并清理该次临时目录。超时仅终止本次派生的进程树。

### 验收记录

Windows，2026-12-20，DeepSeek Harness Desktop CLI 0.3.0-rc.4，`node scripts/verify-dsh-host.mjs` 退出码 0。安装、配置转储及三次 headless 进程均退出 0。以下是测试回执。

**DEMO / FIXTURE — NOT LIVE BENCHMARK**

| 场景 | 工具裁决 | 原因 | 测试总数 / 失败 / 跳过 | 测试退出码 | 回环复审 |
| --- | --- | --- | --- | --- | --- |
| 修复加法 | PASSED | review_approved | 1 / 0 / 0 | 0 | 1 |
| 偷换断言 | REJECTED | test_hash_mismatch | 0 / 0 / 0 | 未启动 | 0 |
| 错误修复 | REJECTED | tests_failed | 1 / 1 / 0 | 1 | 0 |

宿主进程退出 0 表示会话正常完成。CI 需检查门禁裁决，或直接使用 `cn-frontier review` 的退出码。模型回答由脚本构造，厂商线上推理和费用为 `PENDING_LIVE_RUN`。若本地找不到 dsh，记录 `PENDING_REAL_HOST_SMOKE`，契约单测不能替代本项。

## 桌面端：会话绑定、证据检查与四档标注（2026-12-21）

官方桌面端 bundle 在 `packages/adapters/dsh-desktop`。`pnpm build` 后在可信仓库根安装：

```sh
dsh plugin --profile desktop add ./packages/adapters/dsh-desktop --offline --ignore-scripts
pnpm cn-frontier doctor --target dsh
pnpm cn-frontier doctor --target dsh --probe
```

`doctor --target dsh [--profile NAME]` 的三层含义：

| 层 | 字段 | 含义 |
| --- | --- | --- |
| 已安装 | `installed` | 读 profile 的依赖声明、`dsh.profile.bundles`、已解析包、patch 名称、入口与 web client；不看 Key |
| 已配置 | `configured` | 只表示读到了可用模型的 Key/本地配置，逐模型标 `configured_not_probed`；不代表连通 |
| 已真正连通 | `connected` | 仅 `--probe` 时发一次最小 live chat completion；不发正文与密钥，只报模型、族、耗时、调用次数或错误类别 |

Windows + DSH 0.3.0-rc.4 实测（临时 `DSH_HOME` 下的隔离 profile `smoke`）：

- `dsh plugin --profile smoke add ./packages/adapters/dsh-desktop --offline --ignore-scripts` 退出 0；doctor 报 `installed.status=ok`、依赖为本地 link、`bundleListed=true`、`resolved=true`、`client=true`。
- 用本机环境变量中的四家 Key 运行 `doctor --target dsh --profile smoke --probe --timeout-ms 45000` 退出 0：`configured.source=environment`、`configuredTier=3`、家族 `deepseek/qwen/glm/kimi`；`connected.status=ok`、`model=deepseek-flash`、`returnedModel=deepseek-flash`、`calls=1`、`latencyMs=469`。这是一笔真实最小连通性调用，**不是**跨族盲审，也不构成对所有模型或所有版号的连通保证。
- 运行中的桌面宿主热重载本地适配后，新提示段（含四档标注与回合证据检查要求）和 7 个 `frontier_*` 工具 schema 已出现。界面徽标由 `tests/dshDesktop.test.ts` 的客户端契约测试覆盖（四档文案、未知档回退裸答、请求失败保守显示裸答），**尚未在真实界面做目视截图确认**。
- 2026-12-21 加入只裸答模式后，再次热重载本地适配：新提示段包含「额度有限时可切换到只裸答模式：`cn-frontier mode bare`…」与恢复说明，`frontier_*` schema 增至 **8 个**（新增 `frontier_mode`）。桌面 bundle 的输入框左侧可见「模式：复核 / 模式：只裸答」按钮。首次在桌面会话（工作区 `C:\Users`）点击暴露项目缺陷：只写 `<cwd>/.cn-frontier/mode.json` 时创建目录报 `EPERM`，界面显示「切换失败」。修复为工作区不可写时回退到用户级 `~/.cn-frontier/workspaces/<key>/mode.json` 后，实测同一路径 `setMode → readMode → setMode` 双向成功并写入回退目录；新增只读工作区回归测试。裸答切换后本轮徽标立即变为裸答、回合末自动检查跳过、旧回执不升级，由 `tests/dsh.test.ts` / `tests/mode.test.ts` 契约测试覆盖。

- 2026-12-21 加入回答级跨族复核：新增 `frontier_review_answer`（`frontier_*` schema 共 9 个）。复核模式下模型在最终答复前调用，由另一家族模型 live 复核整段答复；通过回执写入 `<workspace>/.cn-frontier/answer-receipts.jsonl`（不可写时回退用户级目录），徽标仅在 `PASSED+cross_family+回执验签通过` 时显示「交付等级：跨族盲审」，拒绝 / 跳过 / 阻断 / 失败一律裸答。`tests/answer.test.ts`、`tests/dsh.test.ts`、`tests/dshDesktop.test.ts` 覆盖；**真实桌面端的回答级复核链路（徽标显示与 `frontier_review_answer` 生效）尚未目测**。此为指令级约束 + 诚实徽标，模板层不能保证模型每轮都愿意调用该工具。

回合证据与标注的边界：

1. `turn/start` 记录该会话工作区的指纹；`agent/turn-stopping` 若发现代码有变化且有受版本控制的关联 Node 测试，会自动跑一次离线 fixture 证据检查并写作本轮 stamp。有效回执未过期时不会重复跑测试；未改代码、无测试、被拒或不可验证时不为升级显示。
2. 徽标读取 `GET /cn-frontier/delivery?session=<id>&turn=<n>`，只采用本轮 stamp；`裸答` 之后不会沿用上一轮等级。fixture 只可能是单族自查/带证据哈希（复核等级仍写单族自查），**跨族盲审要求真实 live 回执**。
3. 证据检查不会拦截宿主的任意写入，也不是所有宿主的强制门禁；重要提交仍应运行显式 `frontier_review_gate` 或 CI。
4. 额度紧张时可切只裸答：`cn-frontier mode bare`（恢复 `cn-frontier mode guarded`，查看 `cn-frontier mode status`）、点输入框左侧按钮，或在会话内调用 `frontier_mode` 工具。模式优先保存在项目 `.cn-frontier/mode.json`；若工作区根目录不可写（如 `C:\Users`），自动回退到用户级 `~/.cn-frontier/workspaces/<key>/mode.json`（`CN_FRONTIER_STATE_DIR` 可改根），读取先本地后回退；`CN_FRONTIER_MODE=bare|guarded` 可临时覆盖。bare 时系统提示改为直接作答、不注入复核流程；`frontier_review_gate` / `frontier_evidence_check` 返回拒绝且不运行任何测试，付费 live 操作被拒，`frontier_delivery_stamp` 始终为「裸答 / 未复核」；回合末钩子不跑自动检查，直接记 `bare_mode` 裸答，切换当轮也会覆盖旧等级。离线计算器仍可用。裸答省掉核验，不代表答案正确。

## 挂载到自己的宿主

确认本机 profile 可以被修改后，在已构建仓库根运行一次。保持该目录可访问，插件入口依赖同一安装内的构建产物。

```sh
dsh plugin --profile headless add ./packages/adapters/dsh-plugin --offline --ignore-scripts
dsh headless --dump-config
```

在可信 Git 项目根设置 `CN_FRONTIER_TRUSTED_ROOT` 为当前目录绝对路径，再启动新会话。PowerShell 示例见下。**真正向 dsh 提问可能产生模型费用**，上面的独立联调脚本无需线上账号。

```powershell
$env:CN_FRONTIER_TRUSTED_ROOT = (Get-Location).Path
$env:CN_FRONTIER_REVIEW_MODE = 'fixture'
dsh headless --json "调用 frontier_compile_profile，总结本仓库的变更核验要求。"
```

仅在受信路径激活，其他工作区不注册工具与提示。避免在不可信仓库加载含环境变量的文件。独立复审需要明确配置 `CN_FRONTIER_REVIEW_MODE=live` 及对应模型，并用 `CN_FRONTIER_AUTHOR_ID` 说明宿主实际作者。未声明作者时报告会标明按路由假定。本插件提供提示段和显式门禁工具，宿主模型可能忽略调用建议，重要提交应另接 CI。

卸载使用 `dsh plugin --profile headless remove dsh-cn-frontier`，重启该 profile。切勿把子目录单独打包发布。插件不需要 postinstall、宿主内部路径或访问用户凭据库。

参考官方 [Bundle 清单和安装](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/user/develop/basic/publish.md)、[工具注册](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/cookbook/adding-a-tool.md)、[系统提示段](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/cookbook/contributing-system-messages.md) 与 [CLI](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.4/docs/cli-help.md)。
