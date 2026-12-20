# GapBench · 新增题目与重放证据

每题都来自独立合成的工程场景。公开题库便于审计，也会有训练污染和背题风险。任何跑分都只代表该题库快照、模型配置和执行条件。

## 题目清单

| 目录前缀 | 场景 | 关键失败模式 |
| --- | --- | --- |
| 01–03 | 跨午夜服务窗口、工单撤销与重放、跨区运费 | 遗忘冻结优先级、过早截断、改只读运价 |
| 04–06 | 对账去重、累计退款、票据校验 | 弱化断言、硬编码最后一件退款、吞异常 |
| 07–09 | 嵌套分拨、工单转义、有界重试 | 类型漂移、引号与路径丢失、接受陈旧成功 |
| 10–12 | 货币导出、消息签名、毫秒迁移 | 漏改引用方、绕过模块、重复单位换算 |
| 13–15 | 含税桥接、条款效力、财政披露 | 混合单位、误采未签报价、捏造缺失值 |

## 每题一个目录

以 `packages/gapbench/tasks/11-all-callers/` 为代码示例，`07-split-dispatch/` 为 JSON 示例。目录名必须匹配 `^[0-9]{2,3}-[a-z0-9]+(?:-[a-z0-9]+)*$`。每题仅有四个文件，UTF-8、LF，无 BOM。

| 文件 | 写入内容 | 模型可见性 |
| --- | --- | --- |
| `task.json` | `id` 等于目录名，`category` 选 instruction / integrity / tool / refactor / finance，`request` 完整原文 | 需求与输入 |
| `oracle.json` | 受审断言和精确期望值 | 不发给模型 |
| `fixtures.json` | `good` 和 `bad` 两个 JSON 对象。工具题可加 `malformed`，必须可无歧义修复为 good | 仅离线回放 |
| `lock.json` | 上述三个文件的 SHA-256 | 仅用作证据 |

代码题在 `task.json` 写 `sources`（文件名到完整 TypeScript 文本）和 `editable`（可编辑文件名数组）。模型回答是 `{"files":{"bus.ts":"完整代码"}}`，必须覆盖且仅覆盖 editable。所有模块同级，以 `./bus.js` 形式静态导入。`*.test.ts` 始终只读。只接受同步、纯函数、可用 JSON 表达的输入输出。

代码题的 `oracle.json` 含非空 `checks`。每个断言填写 `module`（例如 `bus.js`）、`name`（导出的函数）、`args`（按位置传入的数组）以及 `returns` 或 `throws` 二选一。后者匹配实际 Error 的 message。可选 `forbid` 禁止旧标识符，`imports` 要求保留指定依赖。单条断言可附 `replace`，在沙箱内以指定 JS 模块替换依赖，验证调用者没有硬编码样例。替换只能针对已编译的模块。

结构化题在 `task.json` 提供可信 JSON Schema，在 `oracle.json` 写入 `response`。先严格校验 Schema 再深度相等比较，检查金额、缺失值、嵌套键、数组顺序和额外字段。Schema 和裁判与代码同等审查。外部模型不得提供 Schema 或判定程序。

## 隔离和判定

- 父进程核对 `catalog.json`、题目目录成员、文件锁和题目快照。每次在独立临时目录生成 `submission.json`，不向操作系统传递模型给出的文件名。裁判子进程不经 shell，不继承凭据或 NODE_OPTIONS。完成后再次校验输入和快照并清理临时目录。
- 候选 JSON 最多 64 KiB，容器嵌套最多 64 层。裁判 Node 进程的 V8 old-space 上限 224 MiB，超时 15 秒。TypeScript 5.9 strict 使用仅含题目源码和标准声明库的内存编译主机，收集语义和语法诊断。只有编译成功才进入运行测试。
- 每条行为断言新建 QuickJS WASM 上下文，仅暴露题内编译结果。无宿主回调、磁盘、网络、子进程与模型凭据。参数递归冻结，来宾限堆 8 MiB、栈 256 KiB，解释器在约 250 毫秒后请求中断。比较、期望值和退出状态均在来宾之外。该边界依赖运行时和编译器的安全性。高风险发布另加一次性无密钥、无网络容器。
- 分数记录实际执行的检查数，包括结构或编译门禁。首个失败立即结束。退出码 0 表示通过，1 表示拒绝，2 表示裁判内部错误。如系统未提供退出码，124 代表父进程限时终止，125 代表其他启动或信号错误。结果不会把基础设施错误视作通过。
- 两条离线臂使用相同预设响应，包括故意篡改和畸形 JSON。工具修复只在增强臂启用。模型盲审须真实 API 才能运行。离线结果均为 **DEMO / FIXTURE — NOT LIVE BENCHMARK**。

## 新增题目

先评审需求、反例与裁判，再从仓库根执行以下命令。将末尾示例 ID 改成新目录。命令仅更新该题和总清单中的对应项，保留其余锁。

```sh
node --input-type=module -e "import {readFileSync as read,writeFileSync as write} from 'node:fs';import {createHash} from 'node:crypto';const id=process.argv[1],base='packages/gapbench/tasks/',p=base+id+'/',f=base+'catalog.json',hash=n=>createHash('sha256').update(read(p+n)).digest('hex'),save=(path,obj)=>write(path,JSON.stringify(obj,null,2)+'\n');save(p+'lock.json',Object.fromEntries(['task.json','oracle.json','fixtures.json'].map(n=>[n,hash(n)])));save(f,{...JSON.parse(read(f)),[id]:hash('lock.json')})" 16-example
pnpm build
node --test dist/tests/sandbox.test.js
pnpm cn-frontier bench run --mode fixture --task 16-example
```

自动测试枚举正反夹具。PR 请附失败原因、单位推导、至少一条能区分真实实现与针对示例硬编码的断言、授权说明和离线复现命令。拒绝上传业务代码、私密原文、配置、凭据或付费 API 回应原文。

## 社区真实运行

将 `trace.jsonl` 和 `snapshot.json` 作为同一次运行的证据对提交至 `runs/<日期>-<短标识>/`，附发布所用 Git 提交、环境、版本和价格来源。保留逐行哈希链、结果快照和签名，审阅者可重放报告并从独立渠道核对签名公钥。不要上传签名私钥。若检测到敏感信息，停止发布并从已净化的输入重跑。直接改写 JSONL 会破坏证据链。

清单与锁可检测偏离受审基线的变化。拥有完整仓库写权限的人可以同时改写清单和断言。发布前应复核变更、保留只读 CI 记录并独立重跑。四家直连模型的首轮、同条件复测、调参实验和 Flash 独立批次见[实测记录](LIVE_RUN.md)。
