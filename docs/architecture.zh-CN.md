# Orbit in Obsidian 代码架构

[English](architecture.md) | 简体中文

要修改任务的截止日期，可以在看板上改，也可以请 AlphainO 修改或运行脚本。如图所示，这些请求调用同一个操作。内核先核对权限，必要时请你确认。如果核对期间任务有了变化，写入前还要重新检查最新版本。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/architecture-overview-zh-dark.svg">
  <img src="assets/readme/architecture-overview-zh-light.svg" alt="四种来源提出同一项修改：你在看板上改日期、AlphainO、命令行脚本、经 MCP 接入的程序。它们汇成一条路，依次经过找到操作、核对权限、必要时请你确认、写入四关，每一关都可能停下并说明原因；写入以后看板、笔记、收件箱和其他设备一起更新。" width="100%">
</picture>

Orbit 只有一个插件，源码在 `Obsidian/orbit/`。模块不能导入其他模块的实现。要让其他模块使用某项功能，在契约中声明操作、事件、信号、设置、记录集合或扩展点。需要复用的纯函数放在 `src/shared/`，共用界面组件放在 `src/ui/`。

## 分层依赖图

箭头从发起导入的层指向允许导入的层。虚线表示只能导入类型或只能动态导入。例如，模块可以使用平台层的类型，但不能加载桌面端代码。[导入规则](../Obsidian/orbit/scripts/policy.ts)还限制了外部依赖，见下表。

```mermaid
flowchart TB
  MAIN["入口：src/main.ts"] --> REG["注册：src/modules/index.ts、usage.ts"]
  MAIN --> UI["界面：src/ui/（Preact + Signals）"]
  MAIN --> PLAT["平台：src/platform/"]
  MAIN --> CON["契约：src/contracts/"]
  MAIN --> KERN["内核：src/kernel/"]
  MAIN --> SH["共享：src/shared/"]

  REG --> MOD["模块：src/modules/*/（互相不导入）"]
  REG --> CON
  REG --> KERN

  MOD --> UI
  MOD --> CON
  MOD --> KERN
  MOD --> SH
  MOD -. "仅类型" .-> PLAT

  UI --> CON
  UI --> KERN
  UI --> SH

  PLAT -. "动态导入" .-> DESK["桌面：src/platform/desktop/（Node + Electron）"]
  PLAT --> CON
  PLAT --> KERN
  PLAT --> SH

  DESK --> PLAT
  DESK --> CON
  DESK --> KERN
  DESK --> SH

  WORK["Worker：src/workers/（Pi Durable + docx）"] --> KERN
  WORK --> SH
  WORK -. "仅类型" .-> CON

  CON --> KERN
  KERN --> SH
  SH -. "仅类型" .-> CON
```

## 源码分层

下表路径均相对于 `Obsidian/orbit/`。同一层内的文件可以相互导入，注册层内部和不同模块目录之间除外。宿主包指 `obsidian` 和 `hostPackages` 中逐一列出的 CodeMirror 与 Lezer 包，不含这两个命名空间下的其他包。

| 源码位置 | 职责 | 允许导入的外部依赖 |
| --- | --- | --- |
| `src/main.ts` | 检查 ES2024 和 Web Locks 支持情况，连接 Obsidian，注册视图和命令，启动模块注册表 | 宿主包 |
| `src/modules/index.ts`、`src/modules/usage.ts` | 向内核注册模块，并为每类记录接入权限检查 | 无 |
| `src/modules/*/` | 实现各模块的功能、记录、视图和弹窗 | 无 |
| `src/ui/` | 提供共用的界面框架、编辑器、字段、弹窗、设置行和基础组件 | 宿主包、`preact`、`@preact/signals` |
| `src/platform/` | 为桌面端和移动端适配宿主服务、存储、导出、同步与网络访问 | 宿主包，以及静态导入的 `fflate` |
| `src/platform/desktop/` | 隔离 Git、子进程、PDF 打印、保存弹窗、通过 HTTPS 查询 DNS 和命令行桥接等桌面端功能 | 宿主包、Node.js 内置模块、Electron |
| `src/workers/` | 在 `alphaino.ts` 中用 Pi Durable 运行 AlphainO。`index/`、`metrics/` 和 `word/` 分别处理索引、统计和 Word 文档导出 | `@earendil-works/pi-durable`、`@earendil-works/pi-ai`、`@earendil-works/pi-schema`、`@earendil-works/chord`、`docx`、`docx/math` |
| `src/contracts/` | 声明带类型的记录结构、操作、事件、信号、命令、设置和权限检查规则 | 无 |
| `src/kernel/` | 在 `gate.ts` 中检查权限，执行声明的操作，把修改存为事件，调度后台工作并通知订阅方 | 无 |
| `src/shared/` | 解析 Markdown，检查外发内容是否含私密数据，处理路径和示意图，不依赖 DOM 或 Node 接口 | `yaml` |

## 运行时模块注册模型

`features.ts` 中的条目描述功能。功能与[实现代码的对应关系](../Obsidian/orbit/registry/README.zh-CN.md)来自声明、`refs` 中对已有声明的引用，或条目自身的 `code` 字段，登记这些信息不会加载模块。要确认运行了哪些模块，先看[运行时注册表](../Obsidian/orbit/src/modules/index.ts)。

- 契约标有 `fixed: true` 的模块始终启用，包括 `access`、`component`、`config`、`docmodel`、`document`、`editor`、`export`、`flow-gate`、`guard`、`identity`、`transfer` 和 `ui`。可选模块由空间设置或个人设置控制。
- `src/modules/` 下的 `runtime`、`ops`、`events`、`jobs` 和 `host` 目录描述内核和宿主服务。注册表不把它们当作可选模块加载。
- 直接分发的构建如果包含使用数据功能，会通过[单独的注册表](../Obsidian/orbit/src/modules/usage.ts)加入 `telemetry`。标准注册表不加载它。

宿主响应启动、唤醒和仓库文件事件。模块订阅变化，无需彼此轮询。内核把写入操作记入同一份事件存储，通过事件流通知订阅方。

## 自动检查

在 Git 仓库根目录运行以下命令：

- `npm run check:boundaries` 检查导入关系，拒绝 `require()`、缺少 `.ts` 扩展名的本地导入和外部包重导出。只有获准的读取器能直接读取仓库，只有 `telemetry` 能在模块级声明 `net`，`wholeStay` 订阅也须符合范围限制。
- `npm run typecheck` 检查桌面端和移动端的 TypeScript 类型。移动端配置不引入 Node 类型。
- `npm run check:budgets` 在内存中编译，验证清单，只允许产出 `manifest.json`、`main.js` 和 `styles.css`，并检查 `THIRD_PARTY_NOTICES.txt`、列出各部分体积。要把文件写入 `dist/`，请运行 `npm run build`。

完整列表见[验证命令](contributing-checks.zh-CN.md#验证命令)。要检查生成的参考页是否与声明一致，除了运行 `npm run check:docs`，还要运行 `node Obsidian/orbit/scripts/docs.ts --check --release`。

## 相关文档

- [Wiki](wiki/README.zh-CN.md)：每个模块做什么、怎样工作、和谁配合。
- [第 1 章 Orbit 的内部结构](wiki/01-architecture-kernel-store.zh-CN.md)：内核、存储和归档怎样工作。
- [从 Agent 和脚本调用 Orbit](wiki/api-operations-index.zh-CN.md)：权限分级、MCP、命令行和版本核对。
- [模块编写指南](../Obsidian/orbit/src/kernel/README.zh-CN.md)：如何在内核上声明记录、操作、守卫和后续执行器。
- [参与贡献](../CONTRIBUTING.zh-CN.md) 与 [检查、钩子与持续集成](contributing-checks.zh-CN.md)：开发环境配置、主题分支流程与 CI 检查。
