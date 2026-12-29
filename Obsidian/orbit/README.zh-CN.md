# Orbit in Obsidian

[English](README.md) | 简体中文

> [!CAUTION]
> 本开发指南由智能体编写，尚待人工审核。

`orbit` 插件可在 Obsidian 1.15.0 及以上版本的桌面端和手机端加载。[宿主](src/platform/host/README.zh-CN.md)为每个仓库和应用配置文件的组合打开一个内核。[设备服务](src/platform/services/README.zh-CN.md)说明了手机端不支持哪些功能，以及如何处理文件变动和退出。只有[模块清单](src/modules/index.ts)可以直接导入各模块。原有的十个插件仍单独构建。npm 仓库没有 1.15 版的类型声明，因此类型检查使用此前发布的 1.14.4 版，防止误用新版接口。

## 个人工作区的决策

用“新建决策”记下问题，弹窗会保持打开。添加选项和各自的优缺点，选中一项或选择“写下别的决定”。可以写下理由，设定复盘日期。选项有变动时，请看过再选。理由草稿会跟着问题保留。按“作出决定”才会保存结果。

“重新决定”会让依赖该决策的任务重新等待。选好后，输入框会显示上次的理由。可以修改，也可以清空，让新决定不带理由。新决策可以源自或取代之前的决策。用“打开决策”搜索列表，或从归档和回收站恢复决策。

Agent 可以用 `decision.create` 和 `decision.update` 准备问题，用 `decision.get` 和 `decision.list` 查看决策。对于已经作出的决定，Agent 得请本人重新打开后才能修改。只有本人点按才能调用 `decision.conclude`，并且需要带上[决策契约](src/contracts/decision.ts)返回的措辞标识。调用 `decision.conclude` 时省略理由，就不会记录理由。任务可以把决策列为前置条件。[任务契约](src/contracts/task.ts)通过 `task.ties` 给任务和看板提供同一结果。

## 构建与测试

在仓库根目录用 Node.js 22.19 或更高版本及 npm 运行以下命令。测试直接运行 TypeScript 源文件。严格类型检查启用了 `noUncheckedIndexedAccess`。即使桌面端的依赖引用了 Node 类型，手机端的检查仍会排除 Node 全局变量。

```sh
npm ci --ignore-scripts
npm run typecheck
npm run check:boundaries
npm run check:budgets
npm run build
npm test -- bundle
npm run test:changed -- --base HEAD~1
npm run check:docs
node Obsidian/orbit/test/e2e/lifecycle.mjs
node Obsidian/orbit/test/ui/shell/obsidian.app.check.ts ways
```

`npm run build` 会替换 `Obsidian/orbit/dist/`。如需指定其他输出目录，请运行 `npm run build -- --out <folder>`，指定新目录或空目录。只分发 `main.js`、`manifest.json` 和可选的 `styles.css`，不要提交构建目录中的这些文件。[构建脚本](scripts/build.ts)对 `main.js` 统一执行 4,000,000 字节的预算，对其他文件执行各自的预算，并检查每个文件是否超过 5,000,000 字节的同步上限。可在 `src/ui/` 下添加样式表入口 `styles.css`，本地 `@import` 引用的样式会一同打包。

在 `npm test --` 后指定测试文件或文件名片段，不筛选时运行全部离线测试。测试程序支持 TypeScript 和 JavaScript 的 `*.test.*` 文件，包括 `.mjs` 与 `.cjs`，会在跑完所有批次后再报告失败。`test:changed` 会沿导入关系（包括类型导入与动态导入）追踪本包及相邻包的辅助文件，并直接由 Node 解析相对 CommonJS `require()`（`createRequire(importer).resolve`）以及本地 `new URL(..., import.meta.url)` 文件或目录引用（`URL` 与 `fileURLToPath`）。已删除的文件和目录仍会匹配引用它们的调用方；修改 `.snapshot` 会同时选中所属测试和读取该目录的测试。用 `new URL("./note.md", import.meta.url)` 引用测试数据；拿不准时会退到上一级测试套件，并列出所有没有已知读取者的改动文件。

`node Obsidian/orbit/test/modules/config/connected.app.check.ts` 在 Obsidian 中检查设置、首页和查找，可选部分为 `kept`、`off`、`first`、`again`、`find`、`looks-en`、`looks-zh`、`ways-one`、`ways-six` 和 `ways-ribbon`。在 `kept`、`off` 或 `find` 后加上 `-own`，设置会在独立窗口中打开，这也是 Obsidian 的默认方式。

`node Obsidian/orbit/test/modules/export/settings.app.check.ts` 在 Obsidian 中以英文和中文检查导出的两项设置：接管 `orbit-pdf` 原来保存的值，修改后“导出为 PDF”立即生效。

最后两条命令需要 Obsidian 桌面端。第二条接受 `ways`、`states`、`offered`、`lost`、`team`、`restart`、`note` 或 `phone` 之一，在隔离的仓库中检查样例模块。改用 `detail` 可检查 `detail.open` 返回后任务页是否仍能接收更新并启动任务。第一条使用的[隔离测试环境](../orbit-collab-core/docs/testing.zh-CN.md)会检查桌面端的导入，并在单独加载、模拟手机以及与原有插件同时加载时，检查反复重载后是否残留节点、监听器或全局变量。

## 测量安装后的插件

在仓库根目录运行 `npm run --silent measure` 可得到 JSON 结果。命令比较 `2d147f669` 的十个团队版插件、当前[正式构建](scripts/build.ts)和不装社区插件的情况。统计安装文件的未压缩字节数，包含清单；产品源码按 JS、TS 和 CSS 的实际行数统计，包括尚未启用的模块，不计测试、工具和打包生成的副本。若本地克隆没有旧提交，先获取它。也可用 `--legacy <folder>` 指定从旧提交提取的 `Obsidian` 目录；命令会用摘要核对安装文件。

实机模式需要空闲的 Mac、Clang、Git 和 Obsidian 桌面端。它们使用[隔离测试环境](../orbit-collab-core/docs/testing.zh-CN.md)，每次新建配置文件和本地 Git 远端，使用相同的 1,000 篇合成笔记。不接受已有知识库的路径。以下参数接在 `npm run --silent measure --` 后：

- `--mode verify` 检查样本、交互和计数器，不报告性能。
- `--mode start` 交替跑三轮，每次先首次启动再重启。从进程创建时开始计时。首次启动包括打开和信任知识库。Orbit 读出任务就算响应；未装插件时以布局可用为准。索引完成后，连续观察到应用和子进程的 CPU 用量低达三秒，才认定这段时间已开始空闲，不以定时器触发为准。
- `--mode exercise` 加入 1,000 项任务，测到画面可见的时间及这段时间内渲染主线程上最长的任务。打开再关闭看板、任务弹窗和设置，比较循环 20 次前后保留的内存。未装插件时只测设置；旧插件没有统一的设置搜索。
- `--mode closed --variant legacy` 测一次十分钟的空闲。依次换成 `candidate` 和 `bare`，再分别用 `--mode board` 测新旧插件。空闲时间之外要另留准备和清理的时间。`--minutes 5` 只测五分钟，不据此估算十分钟。CPU 和唤醒次数涵盖应用进程及其已退出的子进程。文件读取和程序启动只统计渲染进程调用的接口，不是全系统事件。

首次启动时，三个环境中的笔记相同，都没有任务。在 `exercise`、`board` 和 `closed` 模式下，第二次启动会读取按各自原生格式创建的一千项任务。未装插件的基线只有笔记。安装空闲计数器时可能需要重新加载窗口，不能用空闲测量的记录比较启动时间。

每轮依次单独收集 legacy、candidate、bare 的空闲记录，测三轮。`--mode combine file1.json file2.json …` 会检查记录能否放在一起比较，再报告范围和中位数。打开看板时，基线仍用未装插件且未打开看板的记录。JSON 中，`overBare` 比较新插件各次结果与同轮基线的差，`absolute` 直接检查实测值，`worst` 是这些差值或实测值中的最大值。使用 `--check` 时，只要有指标超限、样本不足以判断，或构建比较中新版行数超过旧版一半，命令就会以失败状态退出。正式构建仍会检查每个文件各自的上限。

每次实测都要独占机器。如果有其他任务干扰，命令会以失败状态退出，把此前未受干扰的结果和 `rejected` 写入 JSON，不保留受干扰的样本。缺样本不等于零。只比较模式、时长、机器和输入摘要均相同的中位数和范围。安装包变小或启动变快，也可能是因为有些功能还没接入。

## 代码放在哪里

`src/main.ts` 负责组装插件。各目录可以导入自身文件。[导入规则](scripts/policy.ts)列出了 Obsidian 提供的 CodeMirror 和 Lezer 包。这些包的导入规则与 `obsidian` 相同，构建时不打入插件。禁止重新导出外部包。各目录还可导入以下依赖：

| `src/` 下的目录 | 还可以导入 |
| --- | --- |
| `main.ts` | `kernel`、`contracts`、`platform`、`ui`、`shared`、模块注册表和 Obsidian |
| `modules/index.ts` | `kernel`、`contracts` 和模块实现 |
| `contracts/` | `kernel`。仅含数据的模块声明。 |
| `shared/` | 仅限 `contracts` 中的类型。只用标准 ECMAScript，不使用 DOM、Obsidian、Node 全局对象或三斜线引用。 |
| `kernel/` | `shared` |
| `platform/` | `kernel`、`contracts`、`shared`、Obsidian。只有 `platform/desktop/` 可导入 Node 或 Electron。仅在桌面端从平台代码用路径为字面量的 `import()` 加载该目录的代码。边界检查拦截误写的 `import`、`import()`、`require`、宿主 `window.require` 和 `getBuiltinModule`，不追踪宿主别名或嵌套解构；手机端运行时由[隔离测试环境](../orbit-collab-core/docs/testing.zh-CN.md)中的模拟手机运行（`node Obsidian/orbit/test/e2e/lifecycle.mjs`）把关。 |
| `ui/` | `kernel`、`contracts`、`shared`、Obsidian、`preact` 和 `@preact/signals` |
| `modules/<id>/` | `kernel`、`contracts`、`ui`、`shared`，以及通过 `import type` 从 `platform` 导入的类型。禁止导入其他模块。 |
| `workers/` | `kernel`、`shared` 及 `contracts` 中的类型 |

- 契约： 新建 `src/contracts/<id>.ts`，放置仅含数据的模块声明和服务令牌。
- 模块： 新建 `src/modules/<id>/`，在对应的 `test/modules/<id>/` 中添加 `*.test.ts` 文件。在 `src/modules/index.ts` 中为该模块登记一项 `{ of, load }`。使用 ES 模块，显式写出导入路径的 `.ts` 后缀，只用 Node 可直接剥离类型的语法。
- 界面： 在模块的契约中声明视图、弹窗、命令、功能区图标、菜单项和代码块。[界面外壳](src/ui/shell/shell.ts)负责把它们放进 Obsidian，并随模块一起移除。操作通过 [`ui.host`](src/ui/host.ts) 的 `context.use(screens).open(view, input)` 打开已声明的视图或弹窗；该服务还提供当前打开的笔记，以及自行打开弹窗时所需的窗口。只有当操作此时此地能由这个人用这份输入执行时，才会提供对应的功能区图标、命令或菜单项；按下时会再问一次，如果答案变了，会说明原因。缺少输入时，会打开以该操作为 `main` 的弹窗，前提是弹窗接受已有的输入。视图必须有输入而保存的输入已不适用时，不会调用该视图：界面会说明找不到之前的内容，如果模块恰好有一个只读操作的功能区图标，就以它作为返回的入口。不属于当前工作区的内容从不提及名称：沿着 `when`、`when.module` 和 `needs`，由 [`belongs`](src/ui/belongs.ts) 给出唯一的答案。这类代码块保持纯文本，命令、图标和菜单项不注册，已保存的视图只显示 Orbit 的标志和一句中性的话，在内核得知工作区之前也是如此；视图的输入仍保留在布局中。菜单打开期间被撤下的菜单项会被拒绝，且不提及名称。带有 `needs: "note"` 的命令只在打开笔记时提供；它始终留在 Obsidian 的快捷键列表中，没有打开笔记时按下快捷键会说明缺少什么。`hotkey` 是命令最初的快捷键，除非用户已把这组按键分配给其他命令。组件和 `screens` 只从 [`src/ui/index.ts`](src/ui/index.ts) 导入。标为 `at: "file"` 或 `at: "editor"` 的菜单项出现在 Obsidian 的菜单中，并收到 `{ path }`。需要就地说明的拒绝请用 `await` 接住，其余拒绝由界面外壳用短提示说明。[样例](test/ui/shell/sample.ts)包含以上每一种用法。
- 设置： 在模块的契约中声明设置，为每个值写一句话（`says`），并注明位置（`at`）。文字来自[设置登记表](scripts/settings/register.jsonl)，问题、以前的设置和命令登记在同一目录，都由 `npm run check:settings` 检查。带 `first` 的设置还会出现在新设备只显示一次的首页上，之后它的 ID 记在 [`config.start`](src/contracts/config.ts) 的 `told` 中；必须等用户看过说明才能开始的事可以据此判断。命令使用其操作的名称；`needs: "note"` 表示只在打开笔记时提供，`hotkey` 是初始快捷键。
- 工作线程： 新建 `src/workers/<id>.ts`。辅助文件放在子目录中，只有直接放在 `src/workers/` 下的文件才会成为工作线程入口。平台代码将线程 ID 传给[工作线程创建函数](src/platform/worker.ts)，释放资源时终止线程。线程代码内嵌于 `main.js`，通过 Blob 运行。
- 依赖： 检查许可证、手机端兼容性和打包体积。在根目录运行 `npm install --save-exact --ignore-scripts <name>@<version>`。开发工具加上 `--save-dev`。每个运行时导入只在所属层通过 `npm:<specifier>` 放行，为该边界添加测试，并一同提交根目录的包清单和锁文件。

## 使用数据服务器

[`server/telemetry/`](server/telemetry/pulse.ts) 是在维护者的机器上单独运行的程序，从不属于插件。两者只共用 `src/shared/usage.ts`，即每条消息在两端都要通过的同一个检查。它需要 macOS、Node.js 26 和一块专门存放消息的磁盘，并且只监听 `127.0.0.1`。

```sh
node Obsidian/orbit/server/telemetry/pulse.ts init /Volumes/<disk>/orbit-pulse
node Obsidian/orbit/server/telemetry/pulse.ts password
node Obsidian/orbit/server/telemetry/pulse.ts build <version>.json <version>.map
node Obsidian/orbit/server/telemetry/pulse.ts serve
```

前两个命令只需运行一次：建立存储，并为维护者页面生成口令，口令只显示这一次。`build` 在版本发布之前登记它，`serve` 开始接收。不带命令运行时，程序会列出全部命令。

`npm test -- telemetry` 运行它的测试。另有三项较重的检查，用 `node --test` 按文件名运行：[`disk.load.check.ts`](test/server/telemetry/disk.load.check.ts) 会拔出、调换并写满一个磁盘映像，[`flood.load.check.ts`](test/server/telemetry/flood.load.check.ts) 用大量请求冲击服务器，[`day.load.check.ts`](test/server/telemetry/day.load.check.ts) 汇总数据最多的日子。

## 第三方数据许可声明

`src/shared/match/` 中内置的语言数据表不引入任何 npm 依赖，数据源自以下两个上游项目，完整英文许可证原文见 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt)：

- `src/shared/match/pinyin-data.ts`：收录自 Unicode 18.0.0 Unihan（<https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip>）的 8,105 个通用规范汉字（kTGH）及普通话读音（kTGHZ2013 与 kXHC1983），采用 `Unicode-3.0` 许可证。
- `src/shared/match/t2s-data.ts`：收录自 `opencc-js` 1.4.2 TSCharacters（源自 `opencc-data`，<https://github.com/nk2028/opencc-data>）的 2,974 组繁简对照，采用 `Apache-2.0` 许可证。
