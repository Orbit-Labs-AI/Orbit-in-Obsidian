# Orbit in Obsidian 代码架构

[English](architecture.md) | 简体中文

Orbit in Obsidian 是一个插件，源码在 `Obsidian/orbit/`。所有模块都建在同一个精简的内核上，只通过契约里声明的操作、事件、信号和扩展点配合。模块之间不能互相导入代码，越界的导入在静态检查时就会被拒绝。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/architecture-overview-zh-dark.svg">
  <img src="assets/readme/architecture-overview-zh-light.svg" alt="四种来源提出同一项修改：你在看板上改日期、AlphainO、命令行脚本、经 MCP 接入的程序。它们汇成一条路，依次经过找到操作、核对权限、必要时请你确认、写入四关，每一关都可能停下并说明原因；写入以后看板、笔记、收件箱和其他设备一起更新。" width="100%">
</picture>

## 分层依赖图

下面的 Mermaid 依赖图对应 `Obsidian/orbit/scripts/policy.ts` 与 `Obsidian/orbit/scripts/boundaries.ts` 强制执行的真实导入规则。实线箭头表示允许的静态导入，虚线箭头表示动态导入或仅类型导入边界。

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

下表路径均相对于 `Obsidian/orbit/`。在仓库根目录运行 `npm run check:boundaries`，即可按 `Obsidian/orbit/scripts/policy.ts` 校验整个源码树的导入关系。

| 分层 | 路径 | 职责 | 允许导入 |
| --- | --- | --- | --- |
| 入口层 | `src/main.ts` | 校验 ES2024 与 Web Locks，连接 Obsidian，注册视图和命令，启动模块注册表 | `kernel`、`contracts`、`platform`、`ui`、`shared`、`registry`、`obsidian` |
| 注册层 | `src/modules/index.ts`、`src/modules/usage.ts` | 将已注册的运行时模块接入内核，并绑定记录级访问守卫 | `kernel`、`contracts`、`modules` |
| 模块层 | `src/modules/*/` | 实现各模块的功能、记录、视图和弹窗 | 仅限自身目录、`kernel`、`contracts`、`ui`、`shared`、`platform`（仅类型） |
| 界面层 | `src/ui/` | 基于 Preact 与 Signals 的共享外壳、编辑器、字段、弹窗、设置行与界面组件 | `ui`、`kernel`、`contracts`、`shared`、`obsidian`、`preact`、`@preact/signals` |
| 平台层 | `src/platform/` | 跨桌面端与移动端共用的宿主、存储、导出、同步与网络适配器 | `platform`、`kernel`、`contracts`、`shared`、`obsidian`、`desktop`（动态）、`fflate`（静态） |
| 桌面层 | `src/platform/desktop/` | 隔离 Node.js 与 Electron 调用（Git、子进程、PDF 打印、保存弹窗、DoH 校验、CLI 桥接） | `desktop`、`platform`、`kernel`、`contracts`、`shared`、`obsidian`、Node.js 内置模块与 Electron |
| Worker 层 | `src/workers/` | 基于 Pi Durable 的后台 Worker（`alphaino.ts`）及索引、统计与 Word 导出辅助目录 | `workers`、`kernel`、`shared`、`contracts`（仅类型）、`@earendil-works/pi-durable`、`@earendil-works/pi-ai`、`@earendil-works/pi-schema`、`@earendil-works/chord`、`docx`、`docx/math` |
| 契约层 | `src/contracts/` | 声明带类型的记录结构、操作、事件、信号、命令、设置与守卫 | `contracts`、`kernel` |
| 内核层 | `src/kernel/` | 声明运行时、权限检查（`gate.ts`）、事件溯源存储、后台工作调度器与后续执行器 | `kernel`、`shared` |
| 共享层 | `src/shared/` | 不依赖 DOM 或 Node API 的纯 ECMAScript 算法（Markdown 解析器、外发隐私核验器、路径与示意图工具） | `shared`、`contracts`（仅类型）、`yaml` |

`Obsidian/orbit/scripts/policy.ts` 中的 `obsidian` 宿主包集合涵盖 `obsidian`、`@codemirror/*` 与 `@lezer/*`。

## 运行时模块注册模型

要确认哪些模块在启动时运行，请查阅 `src/modules/index.ts`；仅在 `features.ts` 中声明功能不会注册模块。在 `src/modules/` 下的目录中：

- 已注册的运行时模块通过 `src/modules/index.ts` 加载，包括始终启用的固定模块（`access`、`component`、`config`、`docmodel`、`document`、`editor`、`export`、`guard`、`identity`、`transfer`、`ui`）以及可按工作空间或个人设置启用或停用的可选模块。
- 内核与宿主子系统目录（`runtime`、`ops`、`events`、`jobs`、`host`）定义内核与宿主的基础契约及功能清单，不由可选模块加载器动态启停。
- 按需启用的遥测契约（`telemetry`）在发布配置明确启用前保持未注册于 `src/modules/index.ts`。

模块之间禁止轮询：宿主仅响应启动、唤醒与仓库文件事件，经由单一事件溯源存储提交写入，并严格通过内核事件流唤醒订阅方。

## 自动检查

每项架构约束都由本地和 CI 脚本自动检查，不靠人工记忆：

| 命令 | 检查脚本 | 强制校验内容 |
| --- | --- | --- |
| `npm run check:boundaries` | `Obsidian/orbit/scripts/boundaries.ts` | 拦截跨模块导入、`require()`、未以 `.ts` 结尾的本地导入、外部包重导出、位于 `policy.ts` 白名单之外的 `vault.read` / `vault.cachedRead` / `vault.readBinary` / `vault.adapter.read*` 调用、非 `telemetry` 模块在操作外声明 `net`，以及未受控的 `wholeStay` 订阅。 |
| `npm run typecheck` | `tsc -p Obsidian/orbit && node Obsidian/orbit/scripts/mobile.ts` | 同时执行桌面端与移动端（`tsconfig.mobile.json`）严格 TypeScript 检查，确保移动端构建不包含任何 Node.js 或 Electron 类型。 |
| `npm run check:budgets` | `Obsidian/orbit/scripts/build.ts --check` | 构建产物至 `Obsidian/orbit/dist/`，只允许产出 `manifest.json`、`main.js` 与 `styles.css`，拒绝多余文件并校验产物体积预算。 |
| `npm run check:settings` | `Obsidian/orbit/scripts/check-settings.ts` | 校验每项设置声明、搜索关键词、默认值与作用域是否与统一设置登记表一致。 |
| `npm run check:registry` | `Obsidian/orbit/scripts/registry.ts` | 校验模块目录、功能清单、规范词汇表（`words.jsonl`）与旧版迁移记录。 |
| `npm run check:docs` | `Obsidian/orbit/scripts/docs.ts --check` | 检查中英双语结构对齐、行内代码跨度一致、数字一致、加粗标点规范、指南索引与参考文档时效。 |
| `npm run check:look` | `Obsidian/orbit/scripts/look/build.ts --check` | 核验编译后的视觉令牌与样式表是否与源令牌保持一致。 |
| `npm run check:craft` | `Obsidian/orbit/scripts/craft.ts` | 检查 `Obsidian/orbit/` 源码规范与代码整洁度规则。 |
| `npm run check:notices` | `Obsidian/orbit/scripts/notices.ts --check` | 核验 `THIRD_PARTY_NOTICES.txt` 与打包引入的第三方许可证清单一致。 |
| `npm run check:public` | `scripts/public-readiness.mjs --check-public` | 核验公开发布就绪状态、元数据与仓库合规检查。 |

## 相关文档

- [Wiki](wiki/README.zh-CN.md)：每个模块做什么、怎样工作、和谁配合。
- [第 1 章 Orbit 的内部结构](wiki/01-architecture-kernel-store.zh-CN.md)：内核、存储和归档怎样工作。
- [从 Agent 和脚本调用 Orbit](wiki/api-operations-index.zh-CN.md)：权限分级、MCP、命令行和版本核对。
- [模块编写指南](../Obsidian/orbit/src/kernel/README.zh-CN.md)：如何在内核上声明记录、操作、守卫和后续执行器。
- [参与贡献](../CONTRIBUTING.zh-CN.md) 与 [检查、钩子与持续集成](contributing-checks.zh-CN.md)：开发环境配置、主题分支流程与 CI 检查。
