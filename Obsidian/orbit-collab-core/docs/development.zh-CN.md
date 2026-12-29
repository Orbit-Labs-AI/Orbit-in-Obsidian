---
added: 2026-10-23
updated: 2026-12-29
---

# Orbit in Obsidian 团队版开发规范

[English](development.md) | 简体中文

各台设备更新的时间不同，成员在这期间还会继续编辑。修复问题后，既要能读磁盘上已有的记录，也要能处理尚未更新的设备接下来发来的修改。本页的命令都在仓库根目录运行。

## 从反馈到修改

1. 记下构建版本、操作步骤和成员期望的结果。只读查看[诊断记录](#查看诊断记录)、相关的 Git 历史和冲突记录，不改动知识库。不要把成员的原文、设置或凭据放进测试或提交里。
2. 用虚构的数据复现问题。先写一条测试，确认它在修复前会因为同一个原因失败。遇到竞态，就控制读写顺序。检查每台设备上最后留下的文字，不能只看返回值。
3. 分头工作前先约定记录格式、公开接口和各个文件由谁修改。共用的规则只写一遍，放在它所处理的数据旁边。两个版本都用的规则放在 `orbit-core`，只有团队版插件共用的规则可以放在 `orbit-collab-core`。
4. 开发统一插件时，从 `next` 建立主题分支；修复现有的团队协作版时，从 `orbit-collab` 建立。同步更新相关规范、指南和包的 README，英文和简体中文一起提交。成员看得见的改动，在中英文[更新日志](../CHANGELOG.zh-CN.md)的未发布部分各记一次。
5. [运行检查](#构建与检查)，报告提交号、结果、跳过的项目和失败的项目。每完成一项改动就用明确的路径提交，标题为 `<type>(orbit-collab): <summary>`，末尾加 `Assisted-by: <agent>:<model>`。保留合并提交，不改写已发布的历史。

## 查看诊断记录

在设备上运行 Obsidian 时，通过 Agent 桥向 Identity 查询。下面的请求从内存中取出 Orbit Sync 最近的 20 条错误，按收到的先后顺序返回：

```json
{"operation":"diagnostics.recent","plugin":"orbit-sync","level":"error","limit":20}
```

- `diagnostics.recent` 还可以按事件名前缀（`event`）和起始时间（`since`，ISO 格式）筛选。`limit` 默认为 100，取值范围是 1 到 500。
- `diagnostics.stats` 返回统计数，包括待写入的 `pending` 和丢弃的 `dropped`，以及当月共享文件的路径 `file`。未配置时路径为 `null`。要对照多台设备，就按月份、登录名和设备查看 `place("diagnostics")` 下的 JSON Lines 文件，核对时间和构建版本。性能记录通常只保存在本机。
- `diagnostics.flush` 会请求写入待保存的记录，返回写入数 `written`。只读排查时不要调用，它可能写入知识库。

新增后台操作时，用 `createLogger()` 记录出错或耗时过长的情况。可以记路径、数量和耗时，不记笔记正文和秘密信息。卸载时调用日志对象的 `dispose()`。见 `orbit-identity/src/request-router.js` 和 `orbit-core/runtime/diagnostics.js`。

## 版本兼容

- 两个方向都要测试：新版本能读旧记录，旧版本遇到新数据能跳过而不报错。如果旧版本会误读，就先关闭新格式的写入，等维护者核对 `place("devices")` 中的构建版本。要逐台设备核对，不能只按成员核对。例外须经维护者批准，并把操作说明写在更新日志“重大更新”的最前面。
- 各设备需要反复更新的记录按设备分文件，即使 2 台设备用的是同一账号。例如 Identity 的 `recordDevice()` 写入 `<login>--<device>.json`。缓存留在本机。团队可能给文件夹改名，路径要从 `store-layout.js` 和 `vault-paths.js` 取得。
- 排序、筛选等视图选择按账号保存在本机，见 `orbit-board/src/view-options.js` 中的 `saveLocalStorage`。设置团队默认值必须另有明确的操作。如果 Orbit Sync 会更新插件的 `data.json`，就实现 `onExternalSettingsChange()`，让新设置无需重新加载插件即可生效。
- 插件视图需要重绘时，不要用 `dirty`、`isDirty` 或 `semaphores.dirty` 作标记。Orbit Sync 的 `pluginBusy()` 会以为还有修改没保存，可能推迟更新。

<a id="structure-of-the-code"></a>

## 代码结构

依赖只朝一个方向：模块只能引用自己的文件夹，以及排在前面各层的文件夹。同一层的文件夹互不引用。

| 层 | 文件夹 | 内容 |
| --- | --- | --- |
| 1 | `orbit-core/locales`、`styles` | 词条和样式表，不引用其他文件夹 |
| 2 | `orbit-core/runtime` | 启动、调度、变更总线、能力注册、诊断、语言 |
| 3 | `orbit-core/storage`、`node`、`tasks` | 路径与文件、Git、任务图 |
| 4 | `orbit-core/markdown` | 笔记正文 |
| 5 | `orbit-core/ui` | 界面组件 |
| 6 | `orbit-core/stats`、`collab` | 统计；团队记录及其显示 |
| 7 | `orbit-core/comments`、`projects`、`split-explorer` | 两个版本都有的大块界面 |
| 8 | `orbit-collab-core` | 团队版的服务 |
| 9 | 10 个插件 | 命令、视图和设置；插件之间不互相引用 |

`orbit-core/build` 里是工具，不在这个顺序里。顺序只写在一处：`test/helpers/import-graph.mjs` 的 `CORE_LAYERS`。`orbit-core` 新增文件夹时，在那里给它定好位置。

`orbit-collab-core/test` 里的下列测试会拦住破坏结构的新代码：

| 测试 | 什么会失败 | 应该怎么做 |
| --- | --- | --- |
| `rule-core-boundaries` | 引用后面的层，或同一层的另一个文件夹 | 把两边都要用的部分移到更前面的层，或由调用方传入 |
| `rule-import-cycles` | 引用绕一圈又回到自己，写在函数里的 `require` 也算 | 把两边都要用的部分放进第三个模块 |
| `rule-foreign-methods` | 把别的文件的方法抄到一个类上，或用这个类的 `this` 去调用 | 写成自带状态的对象，需要什么就按名字传入，像 `orbit-sync/src/held-config.js` 的 `HeldConfig` 那样，再去调用它 |
| `rule-repeated-methods` | 一个类里，或类和混入它的部分之间，有两个同名的方法：后一个会悄悄替换前一个 | 给其中一个换个名称；需要包装时，先读出类自己的方法，再调用它 |
| `rule-plugin-interfaces` | 读取另一个 Orbit 插件的私有字段 | 在对方的 `api` 里加一个函数 |
| `rule-plugin-interfaces` | 在 `orbit-core` 里写插件 ID | 由插件或版本传入 `api`，或用 `runtime/capabilities.js` 注册 |
| `rule-registry-keys` | 第二个模块又写了一遍同一个 `Symbol.for(…)` 名称 | 向拥有它的模块要这个键，或直接要键下的内容 |
| `rule-event-senders` | 等待一个没有任何代码发出的 `orbit-…:…` 事件 | 改用发送方实际使用的名称 |
| `rule-module-reach` | 没有插件加载的模块，个人版翻译词表除外 | 和用到它的改动一起加入 |
| `rule-module-reach` | 只把别的模块转出去的模块 | 直接引用真正写着代码的模块 |
| `rule-module-size` | 超过 1,000 行的模块，词条目录除外 | 有自己的状态或规则的部分独立成模块，并写一条不需要宿主就能加载它的测试 |
| `rule-unbound-names` | 没有声明、没有从别的模块引入、也不是宿主提供的名称 | 补上引入；第一次用到的宿主名称，加进测试里的 `HOST_NAMES` |

把调用转给另一个对象没有问题：Split View 里的 `this.suite.propertyOrder()` 用的是 suite 自己的 `this`。

已有的例外列在 `test/allowlists/<package>.json` 里。新代码不能增加例外。解决旧问题时，在同一次改动中删去对应条目：运行 `ORBIT_RATCHET=lower node --test <file>` 即可。代码搬到别的文件时，手工把对应的行一起搬过去。

## 规则与预算

把规则写成测试标题、静态检查或运行时检查，不写代码注释。`Obsidian/orbit-collab-core/test/` 下的 `rule-*.test.mjs` 文件列出了检查项。新增检查时，先给出一小段应该失败的例子和一段应该通过的例子。

| 改动范围 | 要检查的规则 | 测试 |
| --- | --- | --- |
| 启动 | 第一次 `await` 前注册视图、命令和侧边栏图标。先画出视图，再加载数据。 | `rule-startup` |
| 控件 | 控件和忙碌状态都用界面组件库，帧调度走 `frame.js`。 | `rule-kit-controls`、`rule-busy-markup`、`rule-frame-timing` |
| 界面文字 | 每个英文键都要有中文译文，占位符保持一致。 | `rule-catalogs` |
| Agent 桥请求 | 路由、操作名和参考文档保持一致。 | `rule-agent-operations`、`rule-bridge-reference` |
| 源文件 | 在允许的位置只保留首行的解释器声明，或以 `/*!` 开头、含 `SPDX-License-Identifier:` 的许可证声明。 | `comment-policy` |

`node Obsidian/orbit-core/build/comments.mjs --check <path>` 列出注释。把 `--check` 换成 `--fix` 可去掉注释。工具会先逐个检查结果再写回，遇到拒绝写回的文件要人工核对。

预算是在测试宿主上测得的上限，不代表成员设备上的实际速度。`startup-budget` 检查打包文件和样式表的字节数、加载时执行的模块，以及 `onload` 等待的工作。`resource-budget` 统计周期性计时器和卸载后残留的资源。`render-budget` 统计创建元素、读取布局等工作量。`bundle-architecture` 检查一起打包的模块、样式和译文。见 `test/budgets/` 和 `test/helpers/measure-budgets.mjs`。

```sh
node Obsidian/orbit-collab-core/test/helpers/measure-budgets.mjs orbit-board
node Obsidian/orbit-collab-core/test/run-suites.mjs --lower-ratchets
```

第一条命令只报告实测值、上限和目标值，不改文件。测试按上限判断，不按目标值判断。合并或清理代码并重新构建后，在机器空闲时运行第二条命令。它会运行测试，在有改善的地方下调上限、缩短例外清单。请检查差异。如果确实需要上调预算，用 `node Obsidian/orbit-collab-core/test/helpers/measure-budgets.mjs --rebase orbit-board` 只重测相应的包，单独提交并说明原因。

## 构建与检查

使用 Node.js 22.19 或更新版本。分发前，在 `Obsidian/orbit-identity/src/plugin.js` 中设置不重复的 `BUILD`：`YYYY.MM.DD` 或 `YYYY.MM.DD-dev.N`。打包文件和界面组件库的样式表用 `<suite version>+<BUILD>` 标识构建版本，不用 Git 提交号。两者都要记下。

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
git diff --check
```

`build.mjs` 从各插件的 `src/plugin.js` 构建 `plugins.mjs` 中的 10 个插件。要改就改源码，不改 `main.js` 或已安装的副本。生成文件过期时，`--check` 会报错。如果有意改动插件版本，`--sync-suite` 会把清单中的版本写入 `suite.json` 并重新构建。套件版本必须与 Identity 一致。改动版本号前，请先看[版本规则](../../../docs/releases.zh-CN.md#orbit-collab-的版本号)。

用整合后的构建版本运行[隔离场景](testing.zh-CN.md)。运行 `upgrade` 时指定上一构建版本的提交号，其他升级场景可能需要更早的提交。只报告实际试过的平台和用例。不要在共享或个人知识库里测试。

## 安装构建版本

获得授权后才能安装，使用已检查的提交。先关闭目标知识库。知识库及其配置文件夹必须已经存在，都不能是符号链接。

```sh
node Obsidian/orbit-collab-core/install.mjs "/path/to/vault" --enable
```

`install.mjs` 默认从当前工作区取出全部 10 个插件的构建产物。`--enable` 会把插件 ID 加入 `community-plugins.json`，不加这个选项就不改启用列表。要更新已有的插件文件夹，加 `--replace`。安装程序在其中只替换 `main.js`、`manifest.json` 和 `styles.css`，保留设置。如果知识库里装的是个人效率版，它会拒绝安装。

- 需要单独的输出目录时，先正常构建，再加 `--out <dir>` 构建，安装时用 `--from <dir>`。配置文件夹不是 `.obsidian` 时用 `--config <name>` 指定。可重复使用 `--plugin <id-or-folder>` 选择多个插件。
- `orbit-core/build/install-lib.mjs` 先暂存并核对文件，再执行替换。失败时先读提示再重试。如果无法还原所有文件，先不要打开知识库，从提示指定的文件夹里找回原件。
- 重新打开后，核对已启用的插件及其版本、Identity 设备记录中的构建标识和最近的错误。文件已复制到磁盘，不代表新版本已经在运行。
