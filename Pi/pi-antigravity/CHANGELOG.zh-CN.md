# 更新日志

[English](./CHANGELOG.md) | 简体中文

## 0.0.2 — 2026-12-02

### 新增

- 新增 `npm run link-host-types`，调用已有的宿主类型链接脚本，让编辑器或语言服务器通过 `tsconfig.json` 解析 Pi SDK。

### 修复

- 把 ACP 活动渲染器 `switch` 中间的三个参数辅助函数（`callIdArg`、`acpFileArg`、`acpQueryArg`）移到模块层级。它们此前声明在 `tool_start` 分支的 `return` 之后；行为不变，`tool_start` 分支现在在返回处结束。

### 变更

- 清除剩余静态检查问题，行为不变：会取消或结算条目的循环改为遍历集合的具名快照，删除未使用的代数计数器和文件标志，去掉多余的空列表判断，影子工具的参数类型改为 `unknown`。

## 0.0.1 — 2026-12-02

`@orbit-labs-ai/pi-antigravity` 首个 Orbit Labs 独立版本，基于 `@estebanforge/pi-antigravity-bridge@1.17.2`（提交 `28b0a52`；详见 [docs/upstream.md](docs/upstream.md)（英文））。

### 新增

- **实时回合中 steering 注入**：在 parked 的 `agy` 回合存活期间，将 Pi 插入的 steering 消息（文本与附带图片）直接随正在返回的 MCP 桥接工具结果注入，使模型从下一步起立即调整策略并生成单一完整回答。
- **慢工具轮询与桥接本地通道投递**：支持在 `bridge_poll_result`、`bridge_tool_info`、`activate_skill` 与升级回执返回时投递待发送的回合中 steering；仅包含审批门禁的回合在未触发后续桥接调用时无损回落至回合结束补发。
- **旧版配置原子无损迁移**：首次加载时通过临时文件与原子硬链接从 `~/.pi/agent/antigravity-bridge/` 单向复制配置、模型缓存与会话绑定至 `~/.pi/agent/pi-antigravity/`，避免并发启动覆盖，并在迁移前提供只读兜底读取；`/agy patch-cleanup` 同时兼容发现旧目录备份。
- **Orbit Labs 独立包与验证体系**：更名为 `@orbit-labs-ai/pi-antigravity`，MCP 服务器与 `/agy doctor` 动态读取 `package.json` 版本，统一 Pi Antigravity 界面标题，独立日志目录 `extensions-data/orbit-labs-ai/pi-antigravity`，新增可移植 `tsconfig.json`、完整中英文文档、上游选择性跟踪记录、严格类型检查脚本 `scripts/typecheck.mjs` 与 15 项离线单元/运行时/打包测试。

### 修复

- 修复 dead-turn 同时包含滞后工具结果与末尾 steering 消息时可能重复发送 steering 的问题。
- 在 `session_compact` 时清理 `steerCursors`，并在 `/tree`、`/fork`、`/compact` 缩短会话后自动丢弃过期游标。
- 为 `writeJsonAtomic` 增加随机临时文件后缀以防止同进程并发写入冲突，并将 `writeModelsCache` 统一迁移至 `writeJsonAtomic`。
- 修复 `scripts/typecheck.mjs` 对未导出 `./package.json` 的宿主依赖（如 `typebox`）的路径解析。
- 全面清零 `src/`、`extensions/`、测试与文档中的严格 TypeScript 及 `pi-lens` error/warning（包括 TypeBox schema 安全克隆、隔离目录原子写入、无 `Reflect.get` 的类型化 realm 标记、清理死代码与空 catch，以及消除非空断言与杂散 `console.*` 调用）。
