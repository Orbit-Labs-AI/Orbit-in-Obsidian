# Orbit in Obsidian 代码架构

[English](architecture.md) | 简体中文

Orbit in Obsidian 0.1.0-dev.24 以单一统一插件形态位于 `Obsidian/orbit/`。全部 63 个源码模块目录均构建在 1 个精简内核之上，仅通过声明的契约、操作、事件、信号与扩展点协作；同级模块之间严禁直接互相导入，任何越界导入都会在静态检查阶段被拒绝。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/architecture-overview-zh-dark.svg">
  <img src="assets/architecture-overview-zh-light.svg" alt="Orbit in Obsidian 分层架构总览：入口层、注册层、63 个模块、共享 UI、平台与桌面端隔离层、Pi Durable Worker、契约层、内核层与纯共享层。">
</picture>

## 分层依赖图

下面的 Mermaid 依赖图对应 `Obsidian/orbit/scripts/policy.ts` 与 `Obsidian/orbit/scripts/boundaries.ts` 强制执行的真实导入规则。实线箭头表示允许的静态导入，虚线箭头表示动态导入或仅类型导入边界。

```mermaid
flowchart TB
  MAIN["Entry: src/main.ts"] --> REG["Registry: src/modules/index.ts, usage.ts"]
  MAIN --> UI["UI: src/ui/ (Preact + Signals)"]
  MAIN --> PLAT["Platform: src/platform/"]
  MAIN --> CON["Contracts: src/contracts/"]
  MAIN --> KERN["Kernel: src/kernel/"]
  MAIN --> SH["Shared: src/shared/"]

  REG --> MOD["Modules: src/modules/*/ (63 folders, no sibling imports)"]
  REG --> CON
  REG --> KERN

  MOD --> UI
  MOD --> CON
  MOD --> KERN
  MOD --> SH
  MOD -. "type-only" .-> PLAT

  UI --> CON
  UI --> KERN
  UI --> SH

  PLAT -. "dynamic import" .-> DESK["Desktop: src/platform/desktop/ (Node + Electron)"]
  PLAT --> CON
  PLAT --> KERN
  PLAT --> SH

  DESK --> PLAT
  DESK --> CON
  DESK --> KERN
  DESK --> SH

  WORK["Workers: src/workers/ (Pi Durable + docx)"] --> KERN
  WORK --> SH
  WORK -. "type-only" .-> CON

  CON --> KERN
  KERN --> SH
  SH -. "type-only" .-> CON
```

## 10 层源码目录边界

下表路径均相对于 `Obsidian/orbit/`。在仓库根目录运行 `npm run check:boundaries`，即可按 `Obsidian/orbit/scripts/policy.ts` 校验整个源码树的导入关系。

| 分层 | 路径 | 职责 | 允许导入 |
| --- | --- | --- | --- |
| 入口层 | `src/main.ts` | 校验 ES2024 与 Web Locks，连接 Obsidian，注册视图和命令，启动模块注册表 | `kernel`、`contracts`、`platform`、`ui`、`shared`、`registry`、`obsidian` |
| 注册层 | `src/modules/index.ts`、`src/modules/usage.ts` | 将 57 个已注册运行时模块接入内核，并绑定记录级访问守卫 | `kernel`、`contracts`、`modules` |
| 模块层 | `src/modules/*/` | 实现覆盖 63 个模块目录的功能逻辑、记录、视图、弹窗与契约实现 | 仅限自身目录、`kernel`、`contracts`、`ui`、`shared`、`platform`（仅类型） |
| 界面层 | `src/ui/` | 基于 Preact 与 Signals 的共享外壳、编辑器、字段、弹窗、设置行与界面组件 | `ui`、`kernel`、`contracts`、`shared`、`obsidian`、`preact`、`@preact/signals` |
| 平台层 | `src/platform/` | 跨桌面端与移动端共用的宿主、存储、导出、同步与网络适配器 | `platform`、`kernel`、`contracts`、`shared`、`obsidian`、`desktop`（动态）、`fflate`（静态） |
| 桌面层 | `src/platform/desktop/` | 隔离 Node.js 与 Electron 调用（Git、子进程、PDF 打印、保存弹窗、DoH 校验、CLI 桥接） | `desktop`、`platform`、`kernel`、`contracts`、`shared`、`obsidian`、Node.js 内置模块与 Electron |
| Worker 层 | `src/workers/` | 基于 Pi Durable 的后台 Worker（`alphaino.ts`）及索引、统计与 Word 导出辅助目录 | `workers`、`kernel`、`shared`、`contracts`（仅类型）、`@earendil-works/pi-durable`、`@earendil-works/pi-ai`、`@earendil-works/pi-schema`、`@earendil-works/chord`、`docx`、`docx/math` |
| 契约层 | `src/contracts/` | 声明带类型的记录结构、779 项操作、48 个事件、32 个信号、112 条命令、126 项设置与守卫 | `contracts`、`kernel` |
| 内核层 | `src/kernel/` | 声明运行时、权限门禁（`gate.ts`）、事件溯源存储、后台工作调度器与后续执行器 | `kernel`、`shared` |
| 共享层 | `src/shared/` | 不依赖 DOM 或 Node API 的纯 ECMAScript 算法（4 层 Markdown 解析器、外发隐私核验器、路径与示意图工具） | `shared`、`contracts`（仅类型）、`yaml` |

`Obsidian/orbit/scripts/policy.ts` 中的 `obsidian` 宿主包集合涵盖 `obsidian`、`@codemirror/*` 与 `@lezer/*`。

## 运行时模块注册模型

要确认哪些模块在启动时运行，请查阅 `src/modules/index.ts`；仅在 `features.ts` 中声明功能不会注册模块。在 `src/modules/` 下的全部 63 个目录中：

- **57 个已注册运行时模块**通过 `src/modules/index.ts` 加载，包含 11 个始终开启的固定模块（`access`、`component`、`config`、`docmodel`、`document`、`editor`、`export`、`guard`、`identity`、`transfer`、`ui`）以及 46 个可按空间或个人偏好开关的可选模块。
- **5 个内核与宿主子系统目录**（`runtime`、`ops`、`events`、`jobs`、`host`）定义内核与宿主的基础契约及功能清单，不由可选模块加载器动态启停。
- **1 个按需启用的遥测契约**（`telemetry`）在发布配置明确开启前保持未注册于 `src/modules/index.ts`。

模块之间禁止轮询：宿主仅响应启动、唤醒与仓库文件事件，经由单一事件溯源存储提交写入，并严格通过内核事件流唤醒订阅方。

## 自动强制的检查体系

每一项架构约束均由本地与 CI 脚本自动核验，而非依赖人工记忆：

| 命令 | 检查脚本 | 强制校验内容 |
| --- | --- | --- |
| `npm run check:boundaries` | `Obsidian/orbit/scripts/boundaries.ts` | 拦截跨模块导入、`require()`、未以 `.ts` 结尾的本地导入、外部包重导出、位于 `policy.ts` 白名单之外的 `vault.read` / `vault.cachedRead` / `vault.readBinary` / `vault.adapter.read*` 调用、非 `telemetry` 模块在操作外声明 `net`，以及未受控的 `wholeStay` 订阅。 |
| `npm run typecheck` | `tsc -p Obsidian/orbit && node Obsidian/orbit/scripts/mobile.ts` | 同时执行桌面端与移动端（`tsconfig.mobile.json`）严格 TypeScript 检查，确保移动端构建不包含任何 Node.js 或 Electron 类型。 |
| `npm run check:budgets` | `Obsidian/orbit/scripts/build.ts --check` | 构建产物至 `Obsidian/orbit/dist/`，只允许产出 `manifest.json`、`main.js` 与 `styles.css`，拒绝多余文件并校验产物体积预算。 |
| `npm run check:settings` | `Obsidian/orbit/scripts/check-settings.ts` | 校验每项设置声明、搜索关键词、默认值与作用域是否与统一设置登记表一致。 |
| `npm run check:registry` | `Obsidian/orbit/scripts/registry.ts` | 校验模块目录、功能清单、规范词汇表（`words.jsonl`）与旧版迁移记录。 |
| `npm run check:docs` | `Obsidian/orbit/scripts/docs.ts --check` | 检查中英双语结构对齐、行内代码跨度一致、数字一致、加粗标点规范、指南索引与参考文档时效。 |
| `npm run check:look` | `Obsidian/orbit/scripts/look/build.ts --check` | 核验编译后的视觉令牌与样式表是否与源令牌保持一致。 |
| `npm run check:craft` | `Obsidian/orbit/scripts/craft.ts` | 检查 `Obsidian/orbit/` 源码规范与代码整洁度约束。 |
| `npm run check:notices` | `Obsidian/orbit/scripts/notices.ts --check` | 核验 `THIRD_PARTY_NOTICES.txt` 与打包引入的第三方许可证清单一致。 |
| `npm run check:public` | `scripts/public-readiness.mjs --check-public` | 核验公开发布就绪状态、元数据与仓库合规门禁。 |

## 相关文档

- [文档 Wiki 总索引](wiki/README.zh-CN.md)：按角色阅读路径与 63 模块总目录。
- [第 01 章：架构、内核与存储](wiki/01-architecture-kernel-store.zh-CN.md)：内核执行模型、存储与生命周期详解。
- [接口、操作、事件、MCP 与 CLI 总索引](wiki/api-operations-index.zh-CN.md)：契约实时统计、权限分级与多通道调用协议。
- [模块编写指南](../Obsidian/orbit/src/kernel/README.zh-CN.md)：如何在内核上声明记录、操作、守卫和后续执行器。
- [参与贡献](../CONTRIBUTING.zh-CN.md) 与 [检查、钩子与持续集成](contributing-checks.zh-CN.md)：开发环境配置、主题分支流程与 CI 门禁。
