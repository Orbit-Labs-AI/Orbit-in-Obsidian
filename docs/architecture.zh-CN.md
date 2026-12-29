# Orbit in Obsidian 代码架构

[English](architecture.md) | 简体中文

统一插件位于 `Obsidian/orbit/`。所有功能建立在一个精简内核之上，只通过声明的契约、操作、事件和扩展点协作。模块之间禁止直接互相导入。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/architecture.zh-CN-dark.svg">
  <img src="assets/architecture.zh-CN-light.svg" alt="Orbit in Obsidian 代码分层与 scripts/policy.ts 强制检查的依赖方向">
</picture>

## 目录分层

下表数量对应当前分支上的 `Obsidian/orbit/src/`。允许的依赖方向由 `Obsidian/orbit/scripts/policy.ts` 定义，并通过 `npm run check:boundaries` 自动检查。

| 分层 | 路径 | 数量 | 职责 | 允许导入 |
| --- | --- | --- | --- | --- |
| 入口层 | `src/main.ts` | 1 个文件 | 连接 Obsidian，注册视图和命令，启动模块注册表 | `kernel`、`contracts`、`platform`、`ui`、`shared`、`registry`、`obsidian` |
| 注册层 | `src/modules/index.ts` | 1 个文件 | 接入已启用模块，并绑定记录访问规则 | `kernel`、`contracts`、`modules` |
| 模块层 | `src/modules/*/` | 56 个目录（41 个已注册） | 实现功能逻辑、记录、视图和声明 | 仅限自身目录、`kernel`、`contracts`、`ui`、`shared`、`platform`（仅类型）、`docx`（动态或类型） |
| 界面层 | `src/ui/` | 6 个子目录（60 个组件） | 基于 Preact 和 Signals 的外壳、编辑器、字段、弹窗、设置行与组件 | `ui`、`kernel`、`contracts`、`shared`、`obsidian`、`preact`、`@preact/signals` |
| 平台层 | `src/platform/` | 6 个子目录（不含 `desktop`） | 宿主、存储、导出、同步与网络适配器 | `platform`、`kernel`、`contracts`、`shared`、`obsidian`、`desktop`（动态）、`fflate` |
| 桌面层 | `src/platform/desktop/` | 1 个子目录 | 隔离 Node.js 与 Electron 调用（Git、进程、打印、保存弹窗、DNS） | `desktop`、`platform`、`kernel`、`contracts`、`shared`、`obsidian`、Node 与 Electron |
| Worker 层 | `src/workers/` | 1 个入口（3 个辅助子目录） | 基于 Pi Durable 的后台 Worker（`alphaino.ts`）及索引、指标辅助目录 | `workers`、`kernel`、`shared`、`contracts`（仅类型）、`@earendil-works/*` |
| 契约层 | `src/contracts/` | 59 个文件 | 声明各模块的记录结构、操作、事件、守卫和设置 | `contracts`、`kernel` |
| 内核层 | `src/kernel/` | 10 个文件 | 声明解析、权限门禁、存储访问、任务调度与后续执行器 | `kernel`、`shared` |
| 共享层 | `src/shared/` | 36 项 | 纯 ECMAScript 工具函数，不依赖 DOM 或 Node | `shared`、`contracts`（仅类型）、`yaml` |

`src/modules/` 下目前有 15 个目录仅包含功能声明（`features.ts`）或部分实现，尚未接入 `src/modules/index.ts`。

## 自动强制的边界规则

- 禁止模块间直接导入：`npm run check:boundaries` 会拒绝任何从一个模块目录指向另一个模块目录的导入。共享逻辑应放入 `src/contracts/`、`src/shared/`、`src/ui/` 或通过声明的扩展点提供。
- 库文件读取须经隐私检查器：直接调用 Obsidian 读取方法（`vault.read`、`vault.cachedRead`、`vault.readBinary`、`vault.adapter.read`、`vault.adapter.readBinary`）仅允许出现在 `Obsidian/orbit/scripts/policy.ts` 列出的读取器中。
- 隔离桌面端依赖：Node.js 内置模块与 Electron 模块只允许出现在 `src/platform/desktop/`，并由 `src/platform/` 动态导入，以便移动端类型检查（`Obsidian/orbit/tsconfig.mobile.json`）排除 Node 类型。
- 构建体积与第三方声明：`npm run build` 将四个产物输出至 `Obsidian/orbit/dist/`（或 `--out <dir>`），`npm run check:budgets` 执行 `Obsidian/orbit/scripts/build.ts` 中的体积上限：`manifest.json`（2,000 字节）、`main.js`（4,960,000 字节）和 `styles.css`（250,000 字节）；`THIRD_PARTY_NOTICES.txt` 由 `npm run check:notices` 校验。

## 相关文档

- [模块编写指南](../Obsidian/orbit/src/kernel/README.zh-CN.md)：如何在内核上声明记录、操作、守卫和后续执行器。
- [参与贡献](../CONTRIBUTING.zh-CN.md)：十分钟上手与提交流程。
- [检查、钩子与持续集成](contributing-checks.zh-CN.md)：命令、文档规范与标签规则。
- [旧版多插件架构](agent/orbit-collab/architecture.zh-CN.md)：旧插件目录仍在仓库期间保留供对照。
