# Orbit in Obsidian

[English](README.md) | 简体中文

> [!CAUTION]
> 本开发指南由智能体编写，尚待人工审核。

`orbit` 插件可在 Obsidian 1.15.0 及以上版本的桌面端和手机端加载。[宿主](src/platform/host/README.zh-CN.md)为每个仓库和应用配置文件的组合打开一个内核。[设备服务](src/platform/services/README.zh-CN.md)说明了手机端不支持哪些功能，以及如何处理文件变动和退出。只有[模块清单](src/modules/index.ts)可以直接导入各模块。原有的十个插件仍单独构建。npm 仓库没有 1.15 版的类型声明，因此类型检查使用此前发布的 1.14.4 版，防止误用新版接口。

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

`npm run build` 会替换 `Obsidian/orbit/dist/`。如需指定其他输出目录，请运行 `npm run build -- --out <folder>`，指定新目录或空目录。只分发 `main.js`、`manifest.json` 和可选的 `styles.css`，不要提交构建目录中的这些文件。[构建脚本](scripts/build.ts)会逐一检查文件是否超出已审核的字节预算或 5,000,000 字节的同步上限。可在 `src/ui/` 下添加样式表入口 `styles.css`，本地 `@import` 引用的样式会一同打包。

在 `npm test --` 后指定测试文件或文件名片段，不筛选时运行全部离线测试。测试程序支持 TypeScript 和 JavaScript 的 `*.test.*` 文件，包括 `.mjs` 与 `.cjs`，会在跑完所有批次后再报告失败。`test:changed` 会沿导入关系追踪本包和相邻包的辅助文件，包括类型导入和动态导入。用 `new URL("./note.md", import.meta.url)` 引用测试数据；如果 `test/` 下改动的数据文件找不到导入者，就运行最近一级包含测试的目录下的测试。

最后两条命令需要 Obsidian 桌面端。第二条接受 `ways`、`states`、`offered`、`lost`、`team`、`restart`、`note` 或 `phone` 之一，在隔离的仓库中检查样例模块。第一条使用的[隔离测试环境](../orbit-collab-core/docs/testing.zh-CN.md)会检查桌面端的导入，并在单独加载、模拟手机以及与原有插件同时加载时，检查反复重载后是否残留节点、监听器或全局变量。

## 代码放在哪里

`src/main.ts` 负责组装插件。各目录可以导入自身文件。[导入规则](scripts/policy.ts)列出了 Obsidian 提供的 CodeMirror 和 Lezer 包。这些包的导入规则与 `obsidian` 相同，构建时不打入插件。禁止重新导出外部包。各目录还可导入以下依赖：

| `src/` 下的目录 | 还可以导入 |
| --- | --- |
| `shared/` | 无。只用标准 ECMAScript，不使用 DOM、Obsidian 或 Node 全局对象。 |
| `kernel/` | `shared` |
| `platform/` | `kernel`、`shared`、Obsidian。只有 `platform/desktop/` 可导入 Node 或 Electron。仅在桌面端从平台代码用路径为字面量的 `import()` 加载该目录的代码。 |
| `ui/` | `kernel`、`shared`、Obsidian、`preact` 和 `@preact/signals` |
| `modules/<id>/` | `kernel`、`ui`、`shared`，以及通过 `import type` 从 `platform` 导入的类型。禁止导入其他模块。 |
| `workers/` | `kernel`、`shared` |

- 模块： 新建 `src/modules/<id>/`，在对应的 `test/modules/<id>/` 中添加 `*.test.ts` 文件。在 `src/modules/index.ts` 中为该模块登记一项 `{ of, load }`。使用 ES 模块，显式写出导入路径的 `.ts` 后缀，只用 Node 可直接剥离类型的语法。
- 界面： 在模块的契约中声明视图、弹窗、命令、功能区图标、菜单项和代码块。[界面外壳](src/ui/shell/shell.ts)负责把它们放进 Obsidian，并随模块一起移除。操作通过 [`ui.host`](src/ui/host.ts) 的 `context.use(screens).open(view, input)` 打开已声明的视图或弹窗；该服务还提供当前打开的笔记，以及自行打开弹窗时所需的窗口。只有当操作此时此地能由这个人用这份输入执行时，才会提供对应的功能区图标、命令或菜单项；按下时会再问一次，如果答案变了，会说明原因。缺少输入时，会打开以该操作为 `main` 的弹窗，前提是弹窗接受已有的输入。视图必须有输入而保存的输入已不适用时，不会调用该视图：界面会说明找不到之前的内容，如果模块恰好有一个只读操作的功能区图标，就以它作为返回的入口。不属于当前工作区的内容从不提及名称：沿着 `when`、`when.module` 和 `needs`，由 [`belongs`](src/ui/belongs.ts) 给出唯一的答案。这类代码块保持纯文本，命令、图标和菜单项不注册，已保存的视图只显示 Orbit 的标志和一句中性的话，在内核得知工作区之前也是如此；视图的输入仍保留在布局中。菜单打开期间被撤下的菜单项会被拒绝，且不提及名称。带有 `needs: "note"` 的命令只在打开笔记时提供；它始终留在 Obsidian 的快捷键列表中，没有打开笔记时按下快捷键会说明缺少什么。`hotkey` 是命令最初的快捷键，除非用户已把这组按键分配给其他命令。组件和 `screens` 只从 [`src/ui/index.ts`](src/ui/index.ts) 导入。标为 `at: "file"` 或 `at: "editor"` 的菜单项出现在 Obsidian 的菜单中，并收到 `{ path }`。需要就地说明的拒绝请用 `await` 接住，其余拒绝由界面外壳用短提示说明。[样例](test/ui/shell/sample.ts)包含以上每一种用法。
- 工作线程： 新建 `src/workers/<id>.ts`。辅助文件放在子目录中，只有直接放在 `src/workers/` 下的文件才会成为工作线程入口。平台代码将线程 ID 传给[工作线程创建函数](src/platform/worker.ts)，释放资源时终止线程。线程代码内嵌于 `main.js`，通过 Blob 运行。
- 依赖： 检查许可证、手机端兼容性和打包体积。在根目录运行 `npm install --save-exact --ignore-scripts <name>@<version>`。开发工具加上 `--save-dev`。每个运行时导入只在所属层通过 `npm:<specifier>` 放行，为该边界添加测试，并一同提交根目录的包清单和锁文件。
