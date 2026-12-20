# cn-frontier · DSH Desktop 官方 bundle

## 工作方式

DSH Desktop 是一个长驻进程，多个会话共享同一个宿主进程；`process.cwd()` 是 profile 目录，不是用户当前项目。本 bundle 的编译入口 `packages/adapters/src/dsh.ts` 做了以下绑定：

- **每个会话一个工作区**：提示段与工具调用都用 `exec.agent.session`（缺失时回退到 `agents.currentInitiator().session`）向 `workingDirectory.get(session)` 取当前会话的本地工作区；要求绝对路径。远端执行主机（`workingDirectory.host(session)` 有值）保持 `BLOCKED`，不会把本机路径套到远端。
- **可选白名单**：设置 `CN_FRONTIER_TRUSTED_ROOT` 后，只有真实路径相同的会话工作区才启用；不设置时，用户在桌面选择的本地工作区就是授权范围。
- **9 个工具**：`frontier_route_task`、`frontier_compile_profile`、`frontier_review_answer`、`frontier_review_gate`、`frontier_evidence_check`、`frontier_delivery_stamp`、`frontier_mode`、`frontier_list_profiles`、`frontier_run_bench_summary`。参数校验与执行仍全部走上游 `invoke()`。
- **动态契约**：系统提示段按调用会话的工作区编译，并在末尾写明四档交付等级和“fixture 不等于 live 盲审”。无法取得工作区或配置损坏时输出 `Review is blocked.`，工具返回 `BLOCKED`。

## 自动证据检查与界面标注

`dsh.ts` 监听宿主的 `session/event`（`turn/start`）与 `agent/turn-stopping`：

1. 回合开始记录该会话工作区指纹。
2. 回合结束若工作区发生变化，自动运行 `autoEvidenceCheck`（存在受跟踪的 Node 测试时运行确定性检查并封存回执）；若未变化或工作区不可读，按裸答处理。
3. 回合中显式调用 `frontier_evidence_check` 或 `frontier_review_gate` 时，用其结果记录本轮等级；回合结束时会重新核对指纹，若检查后代码又被改动，证据作废并按裸答/重新检查处理。
4. 回合中显式调用 `frontier_review_answer` 时，用其真实结果记录本轮等级：只有 `status=PASSED`、`reviewMode=cross_family` 且回答回执验签通过才记为 `cross_family`（徽标显示 **交付等级：跨族盲审**）；`REJECTED` / `SKIPPED` / `BLOCKED` 一律记为裸答并保留具体原因。徽标只读取本轮工具结果，模型自称复核过不会改变徽标。

## 回答级跨族复核（`frontier_review_answer`）

- 输入 `{ answer, requirement? }`：`answer` 是准备交付的完整答复正文，`requirement` 是用户原始要求要点。工具用 `liveConfig` 选一个与作答模型**不同家族**的已配置模型（`deepseek` 家族的作答模型为默认假设，可用 `CN_FRONTIER_AUTHOR_ID` 声明；没有可用异族模型时返回 `BLOCKED: no_cross_family_reviewer`，不会降级为同族）。
- 复核模型必须返回严格 JSON `{verdict, blockingIssues, confidence}`；`reject` 时返回 `REJECTED` 与阻断项，不写回执；`pass` 时把回执追加到 `<workspace>/.cn-frontier/answer-receipts.jsonl`（工作区根不可写时回退到 `~/.cn-frontier/workspaces/<key>/answer-receipts.jsonl`，可用 `CN_FRONTIER_STATE_DIR` 改根）。回执绑定 `answerHash`（SHA-256）、`requirementHash`、作答模型/复核模型与家族、`verdict` 与 `confidence`，并带 `receiptHash` 自校验；篡改或回答文本被改动后校验失败。
- 这里**没有 fixture 路径**：无密钥、无可用模型、网络失败、输出不合契约（重试后）都是 `BLOCKED`，客户端一律显示裸答。系统提示要求模型在复核模式下每轮最终答复前调用本工具；此为指令级约束 + 诚实徽标，不是宿主层的回合阻断门禁（宿主不会拦截模型直接发出的文本）。

`client.js` 在 `conversation.chat.turnTail` 槽位显示 `/cn-frontier/delivery?session=…&turn=…` 的结果：

| 标签 | 含义 |
| --- | --- |
| 裸答 | 本轮没有可用证据或回执，模型回答未经验证 |
| 单族自查 | 同家族复核或测试通过；不等于跨族盲审 |
| 跨族盲审 | 另一模型家族的 live 复核通过并绑定回执（回答级：`frontier_review_answer` 封存的回答回执；代码级：live 跨族 `frontier_review_gate` 回执） |
| 带证据哈希 | 有封存的测试与变更证据回执；同时应说明复核等级 |

读取失败、未知等级或没有回执时，客户端保守显示 `裸答 · 未复核`。客户端自己不会升级等级。`data-cn-frontier-delivery` 属性带当前等级，`title` 含完整说明。

输入框左侧还有会话级的一键模式按钮（`conversation.input.left` 槽位）：正常显示 **模式：复核**，点击后切换为本会话工作区的 `bare`，按钮变为 **模式：只裸答**；再点一次恢复复核。切换请求为 `POST /cn-frontier/mode?session=…&mode=bare|guarded`，服务端通过 `workingDirectory.get(session)` 解析会话自己的项目并写入 `.cn-frontier/mode.json`；若工作区根目录不可写（如 DSH 桌面会话的工作区是 `C:\Users`，创建目录报 `EPERM`），自动改存到按规范化工作区路径哈希命名的用户级 `~/.cn-frontier/workspaces/<key>/mode.json`（根可用 `CN_FRONTIER_STATE_DIR` 覆盖），读取先看本地状态再看回退状态。若 `CN_FRONTIER_MODE` 锁定了进程树，按钮置灰并说明被锁定；请求失败时按钮保留旧模式并显示「切换失败」及原因，不会假装切换成功。切换成功后广播 `cn-frontier:mode-changed`，本会话的交付徽标立即刷新为当前模式对应的 **裸答 / 未复核**（恢复时重新按证据计算）。

## 只裸答模式（省额度）

每个项目可在 `.cn-frontier/mode.json` 保存 `guarded`（默认复核流程）或 `bare`（只直接回答）；若工作区根目录不可写则回退到用户级 `~/.cn-frontier/workspaces/<key>/mode.json`（`CN_FRONTIER_STATE_DIR` 可改根）。用 `cn-frontier mode bare|guarded|status`、桌面按钮或会话中的 `frontier_mode` 工具切换，`CN_FRONTIER_MODE=bare|guarded` 可临时覆盖单个进程树。该设置与 WorkBuddy 共用。

- `bare` 时系统提示只要求直接作答，不注入路由、复核或证据检查流程；`frontier_route_task` / `frontier_compile_profile` 返回模式说明且不编译复核契约，`frontier_review_gate` / `frontier_evidence_check` 直接拒绝（不跑测试、不调用模型、不写回执），付费 live 操作同样拒绝；离线计算器仍可用。
- `frontier_delivery_stamp` 与界面路由始终返回 **裸答 · 未复核**（`reason: bare_mode`），即使旧代码版本留有更高等级的回执也不升级。
- 回合末钩子检测到 bare 时不运行自动证据检查，直接记裸答；会话中调用 `frontier_mode` 切到 bare 的当轮也会以裸答覆盖本轮记录。恢复 `guarded` 后从下一轮重新按正常流程记录，旧回执是否有效仍由原有代码/测试绑定校验决定。
- `tests/mode.test.ts`、`tests/dsh.test.ts`、`tests/dshDesktop.test.ts` 与 `tests/answer.test.ts` 覆盖切换、拦截、旧回执不升级、回合钩子、回答级复核（通过 / 拒绝 / 同族阻断 / 裸答跳过 / 非法输出 / 篡改回执），以及一键按钮的读取 / 点击 / 失败 / 锁定 / 广播行为。

## 安装与构建

本 bundle 的 `index.js` 引用同一仓库的构建产物 `dist/packages/adapters/src/dsh.js`，所以安装前先在仓库根运行 `pnpm build`，并保持该仓库可访问（本地 `dsh plugin add` 是链接安装）。

```sh
pnpm build
dsh plugin --profile desktop add ./packages/adapters/dsh-desktop --offline --ignore-scripts
```

`dsh plugin add` 会把 `dsh-cn-frontier-desktop` 写入 profile 的依赖与 `dsh.profile.bundles`，并合入 `dsh.bundle.patch`（插入 id 为 `cn-frontier` 的插件行）。

## 三层自检

```sh
cn-frontier doctor --target dsh [--profile NAME]
cn-frontier doctor --target dsh --probe [--model ID] [--timeout-ms N]
```

- `installed`：检查 profile 清单、`dsh.profile.bundles`、`node_modules` 解析、bundle 补丁、主入口与 `client.js`。
- `configured`：校验 `.cn-frontier.json` 或环境变量给出的模型配置，列出每个模型的 `readiness`（例如 `configured_not_probed` / `missing_key`）。不发送请求。
- `connected`：默认 `not_probed`。`--probe` 仅在配置可用时向路由选中的作者模型发送**一次**最小请求（`max_tokens: 512`、不重试），成功条件是收到非空回答；只返回故障类别/安全细节码，不返回回复内容、密钥或原始错误体。只有这一层成功才说明与模型端点实际连通。

## 边界

- `frontier_review_gate` 默认仍是 offline fixture；fixture 回执的复核等级只能是「单族自查」，**不会**显示为跨族盲审。带证据哈希只说明存在与当前代码、测试绑定的封存回执；若它来自 fixture，徽标会同时标出「单族自查」。真实盲审需要设置 `CN_FRONTIER_REVIEW_MODE=live`（以及作者、模型与预算配置）。
- 自动检查由回合结束钩子触发，但模型仍可能不调用 `frontier_delivery_stamp`；界面徽标只陈述**本轮实际记录到的证据等级**，不代表每个论点都被复核。
- 证据检查和门禁在本地执行受跟踪的 Node 测试；不可信代码不应在含真实凭据的环境里运行。工具不读取宿主内部路径或凭据库，只在配置需要时使用环境变量里的模型 Key。
- 仅在 DSH Desktop 0.3.0-rc.4 / Windows 实测；其他版号与 macOS / Linux 待验。
