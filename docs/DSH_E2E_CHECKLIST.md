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
