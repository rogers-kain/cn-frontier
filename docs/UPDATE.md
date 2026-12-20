# 从本地发行包更新

```sh
cn-frontier doctor
cn-frontier update --dry-run
cn-frontier update
cn-frontier rollback
```

更新只读取本次安装随附的 `release.json`、`profiles/` 和 `presets/`。离线状态无法知道公共注册表是否已有更新版本。要使用另一份已发布资源，把经过核实的发行包解压到独立目录，再提供通过独立可信渠道获得的清单摘要。

```sh
cn-frontier update --source path/to/package --sha256 TRUSTED_MANIFEST_DIGEST --target generic --dry-run
cn-frontier update --source path/to/package --sha256 TRUSTED_MANIFEST_DIGEST --target generic
```

## 探测和草稿

`HarnessDetector` 只读 PATH 条目、相邻包描述或 Windows 版本资源，检查模型来源变量是否存在。先按 dsh、WorkBuddy、OpenCode、Cline、Claude Code 的顺序查找 PATH。未命中时再查 Windows 的用户 Programs 和 Program Files 安装目录，WorkBuddy 也查系统盘根目录。OpenCode 使用随附 CLI 的版本文件，WorkBuddy 使用当前激活记录与对应应用程序。自定义安装位置可能需要 `--target` 和 `--host-version X.Y.Z`。已检测到的未验证版本不能靠声明旧版本解除草稿限制。未验证主版本只在独立目录生成 draft。没有匹配宿主时输出 generic 的 MCP、Rules 和清单。

预览显示资源前后 SHA-256、提示摘要、配置模式、可用状态与写入范围。没有可用模型时仍能生成配置草稿，留意 `usable`。模型列表不包含原始凭据。实际接入需核对[兼容性](COMPATIBILITY.md)。

## 原子切换

1. 校验清单、发行文件、Schema 和家族。拒绝未知路径、缺失家族、文件摘要变化和需要程序升级的 Schema。默认包的信任来自安装来源，外部包须显式固定清单。
2. 用实际可用模型、风险默认值和本地覆盖生成规则。所有新文件进入 `.cn-frontier/updates/<版本标识>/`，其中 `rules/` 用于接入宿主。WorkBuddy 默认只生成连接器和合并草稿。任何版本均不自动写入外部宿主配置。
3. 保存 `previous.json`，再通过同目录重命名原子替换 `active.json`。读取路径会再次校验每项资源。执行 doctor 的配置与画像检查，遇异常立即恢复旧指针。自检不调用模型，也不会通过扫描源码来验证探针。
4. 新启动的 CLI 和 MCP 会应用生效画像。已运行的宿主需重启该会话。已手动复制到外部的配置请单独核对差异。连续调用 rollback 可逐级返回，首次更新的前一版为软件内置资源。

`.cn-frontier.json`、Key 引用和 `local-profiles/` 独立保留。回退发布包不覆盖这些文件。WorkBuddy 手动写入与探针旧画像分别有独立备份，恢复方法见[WorkBuddy](WORKBUDDY.md)和[维护者指南](MAINTAINERS.md)。异常终止遗留 `writer.lock` 时先核实原进程已经结束并备份当前目录，再移走该锁。禁止多个写入器争用同一目录。
