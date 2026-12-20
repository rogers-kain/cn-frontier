# cn-frontier MCP stdio

在可信 Git 项目根目录启动一个进程。客户端用 UTF-8、每行一个 JSON-RPC 2.0 消息。标准输出只写协议。服务不监听网络端口。通过 CLI 启动可加载当前项目激活的画像版本与本地覆盖。

```json
{
  "mcpServers": {
    "cn-frontier": {
      "command": "node",
      "args": ["/absolute/path/to/cn-frontier/dist/packages/adapters/src/cli.js", "mcp"],
      "cwd": "/absolute/path/to/trusted-repo",
      "env": {
        "CN_FRONTIER_TRUSTED_ROOT": "/absolute/path/to/trusted-repo",
        "CN_FRONTIER_REVIEW_MODE": "fixture"
      }
    }
  }
}
```

也可运行 `cn-frontier compile --target mcp --out .cn-frontier/mcp` 生成匹配当前机器的启动命令。客户端若不支持 `cwd`，需要在可信仓库根目录打开会话。设置 `CN_FRONTIER_TRUSTED_ROOT` 后，启动目录不符将拒绝服务。跨平台配置、项目规则和认证方式见 [CLIENTS](../../../docs/CLIENTS.md)。

## 协议

遵循 [2025-11-25 版 MCP 生命周期](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)、[Tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) 和 [Prompts](https://modelcontextprotocol.io/specification/2025-11-25/server/prompts)。也可协商 2025-06-18、2025-03-26、2024-11-05。收到 `initialize` 回应后发送 `notifications/initialized`。串行处理，单帧最多 262144 个 UTF-16 代码单元，无客户端可指定的任意文件或命令参数。不提供 HTTP、Resources、任务队列或取消通知处理。

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"example","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"frontier_route_task","arguments":{"task":"extract","risk":"low","goal":"efficiency"}}}
{"jsonrpc":"2.0","id":4,"method":"prompts/list"}
{"jsonrpc":"2.0","id":5,"method":"prompts/get","params":{"name":"compile_strict_audit","arguments":{"requirement":"核对含税总额与原文单位"}}}
```

| 工具 | 入参 | 返回 |
| --- | --- | --- |
| `frontier_calculate` | expression，十进制算式，可嵌入 `days(年,月,日,年,月,日)` | 本地计算 value。日期差含首不含尾，同年且不受闰日影响时可简写 `days(月,日,月,日)`，拒绝非法日期和反向区间 |
| `frontier_prepare_work` | item，严格 JSON 文本 | 离线检查任务并生成 balanced 工作协议，不运行脚本或计费 |
| `frontier_list_profiles` | 无 | 家族、能力与核验标记 |
| `frontier_route_task` | 可选 task、risk、goal | 配置上的 Tier、作者、复审者、专家与审查策略 |
| `frontier_compile_profile` | 同上，另可传 client | 规则、参数和路由 |
| `frontier_review_gate` | 必填 requirement，可选 policy 和 risk | status、reason、reviewMode、authorSource |
| `frontier_run_bench_summary` | 可选 mode，默认 fixture | 读取并校验既有快照，按对照臂汇总。live 签名仅验证自洽性，需另用 report 固定受信公钥 |

工具参数的合法枚举以 `tools/list` 返回的 Schema 为准。五个提示模板均可选传纯文本 `requirement`，不会运行任何工具。核数使用 `compile_strict_audit`，长文使用 `compile_cn_prose`，复审用 `blind_review_checklist`，分流用 `task_triage`，整理日常工作使用 `daily_work`。客户端不显示 Prompts 时仍可调用工具。

## 权限与结果

- `frontier_review_gate` 会执行本地测试。只在你信任的仓库开启，并保留宿主的调用确认。客户端无法更改基线、命令、目录或执行模式。提示词和工具参数仍经过宿主模型，勿输入凭据。
- 默认 `fixture` 只校验本地测试和 Git 证据。环境变量 `CN_FRONTIER_REVIEW_MODE=live` 明确启用模型调用，可能计费。用 `CN_FRONTIER_AUTHOR_ID` 指定宿主实际使用的模型 ID，未指定会按路由假定作者并标注 `assumed_from_route`。需要异源时传 `policy: "cross_family"`。
- 返回 `isError`、协议错误、`BLOCKED` 或 `REJECTED` 都不能签发放行。调用端应同时检查 `status`、`mode` 与 `reviewMode`。JSON-RPC 成功只表示收到了工具结果。
- `node dist/packages/adapters/src/mcp.js` 是直接使用内置画像的轻量测试入口。自动化验收用 `node --test dist/tests/mcp.test.js`，覆盖握手、工具、提示、边界输入、篡改快照和缺失仓库。
