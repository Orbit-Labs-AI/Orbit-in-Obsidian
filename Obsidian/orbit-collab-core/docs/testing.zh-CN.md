---
added: 2026-10-23
updated: 2026-12-23
---

# Orbit in Obsidian 团队版测试指南

[English](testing.md) | 简体中文

先写能稳定复现故障的离线测试。如果结果取决于 Obsidian 本身，或需要多台设备同时运行插件，就用隔离的端到端测试环境。数据全部虚构。测试时不要操作成员正在使用的 Obsidian，不要连接它的 CLI 套接字，也不要打开共享或个人知识库。

## 离线测试

在仓库根目录运行[构建与检查](development.zh-CN.md#构建与检查)。发布前不加筛选条件，跑完整套测试。`pnpm --dir Obsidian/orbit-collab-core test` 先检查构建产物，再运行 `test/run-suites.mjs`，不会重新构建。

运行器在 `orbit-testkit`、`orbit-core`、`orbit-collab-core` 和 10 个团队版插件的 `test/` 下查找匹配 `*.test.js`、`*.test.cjs` 或 `*.test.mjs` 的文件。每个文件在独立的 Node 进程中运行，每个测试限时 60 秒。文件的最后一项测试结束后，运行器按 `test/budgets/lingering-handles.json` 核对残留的计时器和其他句柄。直接运行 `node --test` 不会加载这项检查。

```sh
node Obsidian/orbit-collab-core/test/run-suites.mjs --changed --list
node Obsidian/orbit-collab-core/test/run-suites.mjs --changed HEAD~1
node Obsidian/orbit-collab-core/test/run-suites.mjs --module Obsidian/orbit-core/storage
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-board --alone --shuffle 42 --slowest 5
```

- `--changed [ref]` 比较工作区和指定提交（默认 `HEAD`），包括已暂存、未暂存和未跟踪的文件。`--module <path>` 指定仓库中的文件或文件夹，可以用绝对路径或相对于当前目录的路径。多个条件取并集，包名限定查找范围。加 `--list` 只列出文件，不执行。
- 第一次运行可能会选中所有测试。测试文件完整运行并通过后，运行器把观察到的模块加载、文件读取和目录列举记在 `.orbit-test-impact/`，其中包括 Node 子进程的操作。记录缺失、损坏或过期时，会重跑相应测试。运行失败或按名称筛选时不覆盖记录。改了插件源码，还会选中读取打包文件的测试，请先重新构建。记录无法涵盖测试没走过的代码路径，所以只在开发时筛选。
- `--alone` 为每个文件单独创建一个空文件夹，既作工作目录也放临时文件，跑完自动清理。`--shuffle [seed]` 打乱文件顺序和文件内的测试顺序。用同一版本的 Node 和输出的种子可以重放。此选项要求 Node 支持 `--test-random-seed`。`--slowest [n]` 列出耗时最长的测试文件及毫秒数，默认列出 10 个。

## 编写离线测试

只选用[测试工具包](../../orbit-testkit/README.zh-CN.md)中复现问题所需的部分。工具包的示例本身就作为测试运行。把新测试放在对应包的 `test/` 文件夹中，用要验证的行为命名。

| 要确认的问题 | 做法 |
| --- | --- |
| 模块返回的值对不对？ | 用 `test/load.cjs` 的 `createSandbox()`，再把相对于 `Obsidian/` 的路径传给 `source(path)`。只用模块导出的接口，不要往源码后面追加代码去取私有名称。 |
| 延迟写入会不会覆盖后来的编辑？ | 用 `createClock()` 控制时间，用 `createMemoryDisk()` 模拟磁盘故障，或用 `explore()` 改变操作顺序。保留能复现故障的顺序，也保留探索其他顺序的测试。 |
| 中断后还剩下什么？ | `everyCrash()` 在写入过程的不同位置中断程序，再用同一块磁盘重启。检查重新读取时能看到什么。 |
| 设备上的结果是否一致？ | `createTeam(t)` 用本地 Git 克隆运行同步引擎。核对两端的文字。 |
| 插件能否卸载干净？ | 用 `await compose({ files, plugins })` 创建宿主，随即注册 `t.after(() => host.dispose())`。清理时会检查残留的监听器、请求、未关闭的文件和计时器。 |

比较路径、ID 或文字等小值。要确认是不是同一个对象，用 `assert.ok(actual === expected, "same view")`。不要让断言打印整个视图、应用、文档或宿主对象。

离线测试不用实际耗时判定成败：统计操作次数，用 `process.cpuUsage()` 比较两种输入规模下的 CPU 用量，或推进测试时钟来检查延时。

## 隔离端到端测试

以下命令都在 `Obsidian/orbit-collab-core/` 下运行。需要 Node.js 22.19 或更新版本、`PATH` 中的 Git 2.38 或更新版本，以及 Obsidian 桌面版。macOS 默认使用 `/Applications/Obsidian.app`，也可用 `ORBIT_E2E_OBSIDIAN_APP` 另行指定。其他平台使用 `ORBIT_E2E_OBSIDIAN_BIN` 或 `obsidian`。宿主用 `ps` 检查进程，只设置可执行文件路径不等于测过 Windows。

```sh
node e2e/run.mjs --list
node e2e/run.mjs smoke
node e2e/run.mjs
node e2e/run.mjs --fixture teamhub
node e2e/run.mjs --fixture teamhub --from "<ref>" upgrade
node e2e/run.mjs --compare "<ref>"
```

把 `<ref>` 换成可信的本地提交或标签。`--list` 加载场景模块并列出名称、环境和标题，不启动 Obsidian。`--help` 列出选项。先运行 `smoke`，确认一篇笔记能在 2 台设备间同步。

| 选择方式 | 运行内容 |
| --- | --- |
| 不指定名称 | 运行所选环境下的常规场景，不包括 `smoke`、升级和性能测试。默认的 `classic` 使用存储结构 1，`--fixture teamhub` 使用存储结构 2。两者都是虚构的知识库。 |
| 在选项后写名称 | 只运行点名的场景，顺序以运行器发现它们的次序为准。环境不对会报错，不会跳过。 |
| `--from <ref>` | 运行升级场景，每个场景都从指定构建版本开始，使用全新的环境。`upgrade` 检查从上一构建版本升级。要重现某项功能刚加入时的升级过程，就选尚无标题所指功能的起始版本。同一个提交未必适合所有升级测试。 |
| `--fixture teamhub startup` | 单独测量当前工作区的版本。这个场景不能和其他场景一起跑。 |
| `--compare <ref>` | 先测指定提交的性能，再测当前工作区的版本，分别使用独立环境。默认用 `teamhub`，不能和 `--from` 合用。 |

### 隔离范围

`e2e/env.mjs` 创建一个临时 Git 裸仓库作为远端，每台用到的设备各有一个克隆。`maint` 是维护者。`bob1` 和 `bob2` 登录同一个账号 `bob`。每台设备都有自己的主目录、Git 配置、应用配置目录和调试端口。构建产物放在临时环境中。旧版本的源码用 `git archive` 取出，不切换分支。

- 使用系统临时目录，或把 `ORBIT_E2E_TMP` 指向已有的文件夹，位置须在知识库、Git 工作区和 Orbit Labs 工作区之外。`--sync-json <file>` 只用虚构的设置。运行器会改副本中的维护者列表。
- 预留 9350 到 9359 端口，或把 `ORBIT_E2E_PORT_BASE` 设为 1024 到 65520 之间的整数，另选连续 10 个端口。遇到占用的端口，相应宿主会拒绝启动。
- `e2e/host.mjs` 带上 `--user-data-dir` 和 `--use-mock-keychain` 启动独立的应用实例，通过 Chrome DevTools Protocol 操作。窗口默认隐藏，设 `ORBIT_E2E_VISIBLE=1` 可以观看。宿主记录横幅和剪贴板写入，把系统废纸篓操作重定向到自己的配置目录。
- 需要 GitHub 时，用 `e2e/mock-github.mjs` 的 `startMockGitHub()`。它在本机回环地址上提供虚构的仓库，记录请求，还能模拟错误或限流。不要提供真实的令牌、账号或远端。

## 编写场景

在 `e2e/scenarios/` 下添加一个 `.mjs` 文件。`name` 不能重复，用小写字母和数字，词间可用连字符。`title` 简短说明预期结果。指定 `fixture`，`devices` 只列出用到的设备。例如：

```js
export default {
  name: "same-login-at-start",
  title: "Both devices recognize the same member at startup",
  fixture: "teamhub",
  devices: ["bob1", "bob2"],
  async run(ctx) {
    const actors = [ctx.setup.bob1.actor, ctx.setup.bob2.actor];
    ctx.check("both devices identify bob", actors.every(login => login === "bob"), actors);
  },
};
```

`ctx.setup` 记录启动时的情况。运行中的应用用 `ctx.hosts.bob1` 访问，克隆和配置目录从 `ctx.device("bob1")` 取得。`e2e/lib.mjs` 提供 `writeNote()`、`syncNow()`、`readDisk()` 等函数。拉取后先等文件出现在 Obsidian 的索引中，再像 `00-smoke.mjs` 那样，把成员看到的文字与磁盘上的文件对照。

1. 要检查一项功能有没有报错，先确认它确实存在。只有缺少必要条件时才用 `ctx.require(ok, reason)`。它会以 `BLOCKED` 结束场景，除非此前已有检查失败。功能存在却不能正常工作，应该判为失败，不是缺少条件。
2. 用 `ctx.check(label, ok, evidence)` 记录结果。检查不成立会让场景失败，但不会中止执行。正常返回却没有检查项也算失败。用 `ctx.step(title, fn)` 计时，`ctx.note(text)` 补充说明，`ctx.consoleErrors(host, pattern)` 查看新增的控制台错误，`ctx.shot(host, name)` 截图。
3. 常规场景共用同一次启动的环境，能看到之前的提交。改设置或暂停同步时就注册 `ctx.defer(cleanup)`。清理函数按注册的逆序执行，每个限时 30 秒。宿主重置时会尝试关闭对话框，恢复视口、主题、侧边栏和启用的插件，不会撤销提交或恢复同步。
4. 默认限时 600000 毫秒，不合适时再设 `timeout`。等待用 `ctx.sleep`，同时留意 `ctx.signal`。超时后，该场景不能再调用宿主。如果场景在接下来的 30 秒内结束，延后执行的清理函数仍可在新的作用域中运行。否则整次运行停止。不要指望中断后还会执行清理函数。

必须单独运行的场景设置 `alone: true`，安装下一构建版本的场景设置 `upgrade: true`，性能测量设置 `perf: true`。升级时先关闭对话框，让成员的设备进入空闲状态，再等插件重新加载。筛选、超时和清理逻辑见 `e2e/runner.mjs`。

## 查看结果

在临时目录下打开输出中所指的 `orbit-e2e-results/<timestamp>/`，对照 `results.json` 和 `run.log`。查看 `setup`、每个场景的检查项和证据、`cleanups`、`reset`、`notRun` 和 `broken`。即使场景状态为通过，记录中仍可能有清理错误。逐台检查 `teardown`：`gone` 和 `portClosed` 都应为真。查看截图、设备日志及生成的控制台错误文件。

| 退出码 | 含义 |
| --- | --- |
| 0 | 选中的场景运行成功。 |
| 1 | 检查或测试环境出错，或未能确认宿主退出。 |
| 2 | 有场景因条件不足而受阻且没有失败项，或参数有误、没有匹配的场景。 |
| 128 加信号编号 | 运行被中断。 |

通常只删除环境，保留结果。`--keep` 可保留环境供检查。检查完毕，用输出中的根目录和原来的临时目录运行 `node e2e/env.mjs destroy <root>` 删除它。`--keep-results <n>` 会清理该临时目录中较早的结果文件夹。只对自己的运行使用。

测量性能时，查看 `perf.json` 中的样本和注意事项。限值见 `e2e/perf-budget.json`。`ORBIT_E2E_PERF_REPEAT` 设置重复采样次数，默认为 3。运行 `startup` 时，`ORBIT_E2E_STARTUP_PARTS` 可从 `starts`、`launches`、`interactions`、`propagation` 和 `idle` 中选取部分项目，用逗号分隔。`ORBIT_E2E_PROPAGATION_TRIALS` 设置试验次数，默认为 3。报告中要说明做了哪些限制。

## 指南截图

`e2e/guide.mjs` 用同一套隔离宿主、`teamhub` 环境和中文界面，在 `maint` 和 `bob1` 上模拟一个虚构团队。选择知识库之外、只有自己能写入的输出文件夹。浅色和深色截图的文件名相同，须分开存放。

```sh
node e2e/guide.mjs --list
node e2e/guide.mjs --out "<dir>" --only guide-dialog,display-name
node e2e/guide.mjs --out "<other-dir>" --theme dark
node e2e/guide.mjs --markdown --out "<dir>"
```

1. 用 `--list` 查看 ID、所属区域、设备和标题。把 `<dir>` 和 `<other-dir>` 换成输出路径。不加 `--only` 就截取全部图片。功能有变动时，重拍所在区域。只重拍一部分时，`guide.json` 仍会保留其他尚在使用的条目，所以要核对本次真正拍成了哪些图。
2. 新增截图可参考 `e2e/guide/shots/start.mjs`。新区域要在 `shots/index.mjs` 注册。给截图指定唯一的 `id`、标题 `title` 和准备函数 `prepare(ctx)`。选择 `device`（默认 `bob1`），在 `steps` 中写 2 到 6 步，每步都有 `target` 和中文 `text`。优先使用稳定的选择器或控件的准确名称。用 `clip` 指定范围，`pointer` 触发悬停，`cleanup` 撤销改动。
3. `guide/annotate.mjs` 测量目标位置，画出带编号的标记，截图后重新核对位置。逐张查看 PNG，检查裁切、重叠、缺字和编号顺序。失败时 `.failed/` 下可能留有现场截图。修正选择器或准备步骤后重拍。
4. `--markdown` 根据清单输出图片链接和带编号的步骤，不启动应用，也不修改页面。请按目标页的位置检查链接。

反复调整时，`--watch` 让宿主保持运行。在 `<dir>/.requests/` 放入内容为 `{"shots":["guide-dialog"]}` 之类的 JSON 文件，读取对应的 `.answer.json`。用同样方法发出 `{"quit":true}`，确认两行退出记录。修改宿主辅助函数或初始数据后要重新启动。

## 测试边界

模拟的 DOM 不是浏览器，调用 API 也不能证明菜单可用。测试环境记录的是通知请求，不是操作系统的实际投递结果。本地 Git 远端测到的是调度耗时，不是网络延迟。回环服务不能证明真实 GitHub 的行为。模拟焦点和关闭后台限速也不能重现设备休眠。报告实际用过的宿主版本、平台和用例，并注明哪些受阻或没有运行。
