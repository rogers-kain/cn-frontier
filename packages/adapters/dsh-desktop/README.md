# dsh-cn-frontier-desktop

cn-frontier 的 DeepSeek Harness（DSH）桌面官方 bundle。

它把提示、工具执行与回合证据检查绑定到**当前会话自己的工作区**（不再使用桌面宿主进程的 `process.cwd()`），并在每条完成的回答下方显示交付等级：

`裸答` / `单族自查` / `跨族盲审` / `带证据哈希`

输入框左侧另有一个会话级一键按钮 **模式：复核 / 模式：只裸答**：点一下切到省额度的只裸答模式（不路由、不复核、不跑测试、不写回执），再点一下恢复复核；切换失败或被环境变量锁定时会明确显示，不会假装成功。只用 CLI 时可运行 `cn-frontier mode bare|guarded|status`。

## 安装（先构建仓库）

```sh
pnpm build
dsh plugin --profile desktop add ./packages/adapters/dsh-desktop --offline --ignore-scripts
```

重启该 profile 的 DSH 后生效。卸载：

```sh
dsh plugin --profile desktop remove dsh-cn-frontier-desktop
```

## 自检：三层分别报告

```sh
cn-frontier doctor --target dsh
cn-frontier doctor --target dsh --probe
```

- `dsh.installed`：profile 是否声明并列出该 bundle、包能否解析、入口与补丁是否存在。
- `dsh.configured`：模型配置是否有效、对应 Key 环境变量是否存在（只报变量名，不打印值）。
- `dsh.connected`：默认 `not_probed`；只有显式 `--probe` 才向路由选中的模型发起**一次**最小 Chat Completions 请求并核验非空回答。可能产生少量费用；返回不包含回复正文或密钥。

各层独立，`configured: ok` 不能当作 `connected: ok`，离线 fixture 通过也不能当作真实模型盲审。详细边界见 [docs/DETAIL.md](docs/DETAIL.md)。
