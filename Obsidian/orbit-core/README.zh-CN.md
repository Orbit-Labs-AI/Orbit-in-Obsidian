# Orbit Core（共享基础层）

[English](README.md) | 简体中文

为 Orbit 旗下的桌面端 Obsidian 插件套件（**[Orbit Collab](../orbit-collab-core/README.zh-CN.md)** 与 **Orbit Personal**）提供零第三方依赖的共享运行时、UI 组件库、存储原语、Markdown 解析工具、统计计算引擎、模块化 CSS 样式层、CommonJS 单文件打包器以及命令行桥接传输层。

`Obsidian/orbit-core` 是内部共享基础设施库，**不是**可直接安装的 Obsidian 插件。完整的产品说明与工程契约请参阅 **[Orbit Tools 文档库](../../docs/README.md)**、[分层架构与安全信任模型](../../docs/human/zh-CN/orbit-collab/architecture.md) 以及英文版 [架构与运行时契约](../../docs/agent/orbit-collab/architecture-and-contracts.md)。

## 定位与依赖边界

- **跨产品线复用。** `orbit-collab` 与 `orbit-personal` 均基于 `Obsidian/orbit-core/` 构建。根据 `scripts/release-policy.mjs` 规则，`Obsidian/orbit-core/` 的改动随对应的产品分支（`orbit-collab` 或 `orbit-personal`）一并验证发布，不单独发起无归属产品的发布。
- **零第三方运行时依赖。** 所有模块仅使用 Node.js 内置模块（`node:*`）与 Obsidian 桌面宿主外部模块（`obsidian`、`electron`、`@codemirror/*`、`@lezer/*`）。
- **单向依赖原则。** 基础层模块（除 `collab/` 与 `locales/collab/` 外）严禁反向引用 `Obsidian/orbit-collab-core/` 或任何业务插件目录。

## 子目录职责

| 子目录 | 核心职责 |
| --- | --- |
| `build/` | 单文件 CommonJS 打包器（`bundler.mjs`）与按依赖图解析样式层的注入器（`styleLayersForModules()`），自动将所需的 `orbit-core-styles` 样式块嵌入每款插件的 `styles.css`，确保单插件独立启用时样式完整。 |
| `runtime/` | 只读冻结的 `app.orbit` 能力注册总线（`capabilities.js`：支持 `collab`、`standalone`、`personal` 三种模式）、带设备休眠唤醒漂移检测的双层结构化诊断日志（`diagnostics.js`，`SINK_VERSION = 2`）、GitHub 登录名校验（`login.js`）、多语言国际化（`i18n.js`）以及系统钥匙串封装。 |
| `storage/` | 原子文件写入、JSON Lines 流式读取、`mtime + size` 键值缓存以及冷归档整理工具。 |
| `markdown/` | YAML 属性区解析（`splitFrontmatter`）、提及范围提取、私有/归档/受保护路径判定以及安全脱敏的 DOM/Markdown 辅助函数。 |
| `ui/` | 共享 UI 组件库（`ui-kit.js`）、统计磁贴与 SVG 图表（`ui-widgets.js`、`ui-charts.js`）、统一弹窗、选择器、日期选择器、虚拟滚动列表（`windowed-list.js`）以及轨迹时间线组件。 |
| `stats/` | 纯函数活跃度评分曲线（`sqrt` 边际递减）、每日上限计算、热力分级与高频词排序。 |
| `collab/` | 协作基础原语（`changes.js`、`comment-anchor.js`、`comment-render.js`、`personal-tasks.js`、`trajectory.js`、`vault-paths.js`）。 |
| `locales/` | 按 `shared/`、`collab/` 与 `personal/` 拆分的界面多语言词典。 |
| `styles/` | 模块化设计系统样式层（`tokens.css`、`collab-people.css`、`panel.css`、`modals.css`、`cards.css`、`markdown.css`、`charts.css`、`date-picker.css`、`pickers.css`、`trajectory.css`、`windowed-list.css`、`changes.css`）。 |
| `node/` | 基于 `0700` 私有临时目录与 SHA-256 摘要校验的命令行桥接传输层（`agent.mjs`，最大负载 128 KiB），规避 `obsidian eval` 内联长字符串截断损坏问题。 |
| `test/` | 覆盖打包器解析、能力总线隔离、诊断日志脱敏、防抖与休眠守卫的 Node 单元测试。 |

## 构建与离线检查

在仓库根目录执行（需 Node.js 22.19 及以上版本）：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-core/test/*.test.*
pnpm --dir Obsidian/orbit-collab-core test
```

## 许可证

[MIT](../../LICENSE) © 2026 Orbit Labs。
