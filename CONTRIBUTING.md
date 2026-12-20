# 贡献指南

请从独立分支提交，一个改动说明一个可复现的问题。项目采用 Apache-2.0。提交代码或夹具前确认有权按同一许可证分发。默认只运行本地测试，不要求真实模型账号。

## 本地检查

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm lint
pnpm test
pnpm smoke
pnpm cn-frontier bench run --mode fixture
pnpm check:reports .cn-frontier/fixture
node scripts/release-manifest.mjs
pnpm check:secrets
```

请在源码变化后重建。Windows、macOS 和 Linux 使用 Node 22 或更新版本。遇到失败附最小复现、预期与真实退出码，不上传业务内容或凭据。有本地 DeepSeek Harness 时额外执行 `node scripts/verify-dsh-host.mjs`。

## 三类贡献

1. **新题**。按[题目规范](docs/TASK_SPEC.md)新建目录，给出清晰需求、正反例、可锁定的确定性裁判、拒绝原因及独立测试。不要使用生产数据。更改锁文件的 PR 需单独说明每一项变化。
2. **画像**。先读[模型模板](docs/PROFILES.md)和[维护流程](docs/MAINTAINERS.md)。明确厂商原始链接、区域、版号与核对日期。实测前一律保持 `verified: false`。审核通过的资源变化用 `node scripts/release-manifest.mjs --write` 更新清单，并将差异一并提交。不要只为通过摘要检查而改锁。
3. **实测**。独立分支新增 `runs/<date>-<run-id>/trace.jsonl`、`snapshot.json` 和说明，保留完整事件、版本、计价来源、异常及失败项。按[复核流程](docs/BENCHMARK.md)验签并附可重复命令与受信公钥来源。不得提交私人端点、密钥、工作区源码或原始模型输出。发现泄密风险时放弃该工件，清理后重跑，不手改签名行。第三方报告须标示贡献者、授权与复核状态。

合并前请说明行为变化和兼容边界。涉及客户端启动、外发、远端工作流和新增依赖的改动需解释必要性、隔离方式与恢复办法。所有待审包均由人审核，工具不代表维护者提交 PR。
