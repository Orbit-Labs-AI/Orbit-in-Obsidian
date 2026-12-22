# Orbit Core（共享基础层）

[English](README.md) | 简体中文

为 Orbit 旗下的桌面端 Obsidian 插件套件（**[Orbit in Obsidian 团队协作版](../orbit-collab-core/README.zh-CN.md)** 与 **Orbit in Obsidian 个人效率版**）提供零第三方依赖的共享运行时、UI 组件库、存储原语、Markdown 解析工具、统计计算引擎、模块化 CSS 样式层、CommonJS 单文件打包器以及命令行桥接传输层。

`Obsidian/orbit-core` 是内部共享基础设施库，**不是**可直接安装的 Obsidian 插件。完整的产品说明与工程契约请参阅 **[Orbit in Obsidian 文档库](../../docs/README.md)**、[功能全景手册](../../docs/human/zh-CN/orbit-collab/features.md)、[分层架构与安全信任模型](../../docs/human/zh-CN/orbit-collab/architecture.md) 以及英文版 [架构与运行时契约](../../docs/agent/orbit-collab/architecture-and-contracts.md)。

## 定位与依赖边界

- **跨产品线复用。** `orbit-collab` 与 `orbit-personal` 均基于 `Obsidian/orbit-core/` 构建。根据 `scripts/release-policy.mjs` 规则，`Obsidian/orbit-core/` 的改动随对应的产品分支（`orbit-collab` 或 `orbit-personal`）一并验证发布，不单独发起无归属产品的发布。
- **零第三方运行时依赖。** 所有模块仅使用 Node.js 内置模块（`node:*`）与 Obsidian 桌面宿主外部模块（`obsidian`、`electron`、`@codemirror/*`、`@lezer/*`）。
- **单向依赖原则。** 这里的模块，包括 `collab/`，都不引用 `Obsidian/orbit-collab-core/` 或任何插件目录。在内部，模块只引用自己的文件夹和排在前面的文件夹：最前面是 `locales/` 和 `styles/`，然后依次是 `runtime/`，`storage/`、`node/` 和 `tasks/`，`markdown/`，`ui/`，`stats/` 和 `collab/`，最后是 `comments/`、`projects/` 和 `split-explorer/`。同一层的文件夹互不引用。[有测试检查这些规则](../orbit-collab-core/docs/development.md#代码结构)。

## 子目录职责

| 子目录 | 核心职责 |
| --- | --- |
| `build/` | 单文件 CommonJS 打包器（`bundler.mjs`）：去掉所打包每个模块的注释，在证明语法树除原始文本外不变后把文本转义为 ASCII，并把被 require 的 `.css` 文件变成包内的字符串模块，因此每款插件的 `styles.css` 只含自己的规则；`outputs.mjs` 列出构建生成的文件，`comments.mjs` 是注释规则工具（`--check`、`--fix`），`ascii.mjs` 负责转义与证明，`install-lib.mjs` 负责安装。`readBuildLabel` 读取 Identity 的 `BUILD`，因此每个包以及组件库样式表的构建标记为 `<套件版本>+<BUILD>`；每次安装新构建都要提升 `BUILD`。 |
| `runtime/` | 只读冻结的 `app.orbit` 能力注册总线（`capabilities.js`：支持 `collab`、`standalone`、`personal` 三种模式；注册是原子的，提供者会替换自己过期的注册，类实例以其自身注册）、每个应用一个休眠检测器的双层结构化诊断日志（`diagnostics.js`，`SINK_VERSION = 2`）、GitHub 登录名校验（`login.js`：`LOGIN_RE`、`validLogin`）、多语言国际化（`i18n.js`：词典可以是对象，也可以是在第一次查中文时才执行的函数；`languageResolver`、`normalizeLanguage`），以及调度运行时：`frame.js`（每个窗口一个帧、空闲和轮次调度器，`sliceWork`）、`schedule.js`（`frameBatched`：取最新参数，使用给定或当前活动窗口，100 毫秒兜底，隐藏窗口重新显示时立即执行）、`startup.js`（启动调度器及其里程碑）、`change-bus.js`（每个应用一个变更总线）、`visibility.js`（窗口或视图隐藏时等待的工作）和 `error-fields.js`。 |
| `storage/` | 跨设备账户状态（`account-state.js`，先合并原有记录，再替换本机文件）、存储区位置（`store-layout.js`）、库路径校验与原子写入（`vault-paths.js`）、按文件原有排版写回 JSON（`json-layout.js`，画布沿用 Obsidian 自己的分行）以及设备本地快照（`view-snapshot.js`，永不进 Git 或 `data.json`）。 |
| `markdown/` | 单遍 OID 缓存文档 AST（`doc-ast.js`）、防原型污染 YAML 属性解析（`frontmatter.js`）、代码块/公式/`%%` 保护规则（`fences.js`）、任务扫描（`markdown.js`）以及加固的安全 DOM/Markdown 渲染器（`safe-markdown.js`）。 |
| `projects/` | 双端通用的 GitHub 项目工作区引擎（`entities`、`store`、`engine`、`safe-gfm`、`smart-bind`、`widgets`、`projects.css`），供团队版与个人版复用。 |
| `comments/` | 版本无关的页边评论轨道、多块结构选择、讨论串、草稿箱与评论侧栏核心。 |
| `ui/` | 共享 UI 组件库（`ui-kit.js`）及其样式表注入器（`kit-styles.js`）；加载状态与加载外观（`load-state.js`、`loading.js`：占位骨架、进度线、`runBusy`、`loadSurface`）；浮层（`floating.js`、`overlay.js`：浮动面板、确认框、浮动通知、`closeOverlays`）；控件（`controls.js`）、结构（`structures.js`：对话框、属性、折叠区和元信息）、时间线与输入框（`timeline.js`）、差异视图（`diff-view.js`）；按键更新、可键盘导航和分批加载的列表（`keyed-list.js`、`row-nav.js`、`windowed-list.js`）；乐观更新（`optimistic.js`）；统计磁贴与支持增量 `.update()` 更新的 SVG 图表（`ui-widgets.js`、`ui-charts.js`）；选择器、日期选择器，以及审阅步骤与轨迹（`trajectory.js`、`stepButtons`）。 |
| `stats/` | 纯函数活跃度评分曲线（`sqrt` 边际递减）、每日上限计算、热力分级、高频词排序，以及跨模式复用的统计仪表盘视图与磁贴（`stats-view.js`、`stats-widgets.js`）。 |
| `tasks/` | 参数化有向无环任务依赖图引擎（`task-graph.js`），带精确签名缓存和 `prepare()`。 |
| `split-explorer/` | 跨模式共享的分栏文件浏览器核心（`explorer-core.js`、前缀字典树路径分类器 `classifier.js`、右键面板菜单、横向滚动文件夹栏、磁盘移动、隐藏规则与 JSONL 历史记录），由 Collab 与 Personal 轻量适配层继承扩展。 |
| `collab/` | 协作基础原语（`changes.js` 与 `changes-view.js`、`closed-draft.js` 与 `open-draft.js`（关掉的对话框把没保存的内容还给谁，开着的显示给谁）、`comment-anchor.js`、`comment-render.js`、`edit-refusal.js`、`flash.js`、`mentions.js`、`personal-tasks.js`、`properties.js` 与 `property-order.js`、`resend.js`、`review-waits.js`、`team-rules.js`（团队规则文件的含义）、`trajectory.js`、`vault-paths.js`）。 |
| `locales/` | 按 `shared/`、`collab/` 与 `personal/` 拆分的界面多语言词典。 |
| `styles/` | 组件库的样式层（`tokens.css`、`panel.css`、`modals.css`、`cards.css`、`markdown.css`、`loading.css`、`overlay.css`、`controls.css`、`collab-people.css`、`structures.css`、`charts.css`、`stats.css`、`date-picker.css`、`pickers.css`、`trajectory.css`、`windowed-list.css`、`changes.css`、`diff-view.css`、`timeline.css`、`split-explorer.css`、`flash.css`），由 `ui/kit-styles.js` 以每个文档一份样式表的方式注入；插件的样式表只含自己的规则。 |
| `node/` | 基于 `0700` 私有临时目录与 SHA-256 摘要校验的命令行桥接传输层（`agent.mjs`，请求最大 1 MiB），规避 `obsidian eval` 内联长字符串截断损坏问题；Git 读取器（`git-history.js`）、笔记历史共用的改名追踪（`git-lineage.js`）、Git 程序规则（`git-binary.js`：可信位置、干净的环境变量、在 macOS 上一次解析系统转接程序）以及 `git-ignores.js`。 |
| `test/` | 覆盖打包器解析、能力总线隔离、诊断日志脱敏与休眠守卫、动效与组件库样式规则、具名导入检查（`core-named-imports.test.mjs`）以及核心工具的 Node 单元测试。 |

如果账户记录的时间比本机晚了一天多，Orbit 会保留这条记录，但暂不合并。等本机时间赶上，下次读取或修改时会重新合并这些记录，已被后续操作替代的旧版本除外。

设备文件读取失败后，Orbit 先等 2 秒重试，再等 10 秒，此后每 60 秒重试一次（`storage/store-retry.js`）。退出时，尚未保存的标记、标签页变动、白板移动和诊断记录合计最多等 3 秒（`runtime/quit.js`）。

## 构建与离线检查

在仓库根目录执行（需 Node.js 22.19 及以上版本）：

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-core/test/*.test.*
pnpm --dir Obsidian/orbit-collab-core test
node scripts/sync-orbit-core.mjs --from orbit-collab --check
```

## 许可证

[MIT](../../LICENSE) © 2026 Orbit Labs。
