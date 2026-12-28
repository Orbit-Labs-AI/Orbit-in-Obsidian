# Orbit in Obsidian

[English](README.md) | 简体中文

> [!CAUTION]
> 本开发指南由智能体编写，尚待人工审核。

`orbit` 插件可在 Obsidian 1.15.0 及以上版本的桌面端和手机端加载，目前尚未注册任何功能。原有的十个插件仍单独构建。npm 仓库没有 1.15 版的类型声明，因此类型检查使用此前发布的 1.14.4 版，防止误用新版接口。

## 构建与测试

在仓库根目录用 Node.js 22.19 或更高版本及 npm 运行以下命令。测试直接运行 TypeScript 源文件。

```sh
npm ci --ignore-scripts
npm run typecheck
npm run check:boundaries
npm run check:budgets
npm run build -- --out Obsidian/orbit/dist
npm test -- bundle
npm run test:changed -- --base HEAD~1
npm run check:docs
node Obsidian/orbit/test/e2e/lifecycle.mjs
```

输出目录必须是新目录或空目录。只分发 `main.js`、`manifest.json` 和可选的 `styles.css`，不要提交构建目录中的这些文件。[构建脚本](scripts/build.ts)会逐一检查文件是否超出已审核的字节预算或 5,000,000 字节的同步上限。可在 `src/ui/` 下添加样式表入口 `styles.css`，本地 `@import` 引用的样式会一同打包。

在 `npm test --` 后指定测试文件或文件名片段，不筛选时运行全部离线测试。按改动选取测试的命令会沿源码和测试辅助文件的导入关系查找受影响的测试，包括类型导入和动态导入。最后一条命令需要 Obsidian 桌面端，只在[隔离测试环境](../orbit-collab-core/docs/testing.zh-CN.md)中运行，分别检查单独加载、模拟手机以及与原有插件同时加载的情况。

## 代码放在哪里

`src/main.ts` 负责组装插件。各目录可以导入自身文件。[导入规则](scripts/policy.ts)还允许以下依赖：

| `src/` 下的目录 | 还可以导入 |
| --- | --- |
| `shared/` | 无。只用标准 ECMAScript，不使用 DOM、Obsidian 或 Node 全局对象。 |
| `kernel/` | `shared` |
| `platform/` | `kernel`、`shared`、Obsidian。只有 `platform/desktop/` 可导入 Node 或 Electron。仅在桌面端从平台代码用路径为字面量的 `import()` 加载该目录的代码。 |
| `ui/` | `kernel`、`shared`、Obsidian |
| `modules/<id>/` | `kernel`、`ui`、`shared`，以及通过 `import type` 从 `platform` 导入的类型。禁止导入其他模块。 |
| `workers/` | `kernel`、`shared` |

- 模块： 新建 `src/modules/<id>/`，在对应的 `test/modules/<id>/` 中添加 `*.test.ts` 文件。使用 ES 模块，显式写出导入路径的 `.ts` 后缀，只用 Node 可直接剥离类型的语法。
- 工作线程： 新建 `src/workers/<id>.ts`。平台代码将线程 ID 传给[工作线程创建函数](src/platform/worker.ts)，释放资源时终止线程。线程代码内嵌于 `main.js`，通过 Blob 运行。
- 依赖： 检查许可证、手机端兼容性和打包体积。在根目录运行 `npm install --save-exact --ignore-scripts <name>@<version>`。开发工具加上 `--save-dev`。每个运行时导入只在所属层通过 `npm:<specifier>` 放行，为该边界添加测试，并一同提交根目录的包清单和锁文件。
