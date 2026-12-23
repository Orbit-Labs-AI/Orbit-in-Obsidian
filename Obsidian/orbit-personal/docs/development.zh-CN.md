# Orbit in Obsidian 个人效率版：开发

[English](development.md) | 简体中文

本页说明怎样修改、构建、检查和发布 Orbit in Obsidian 个人效率版。[README](../README.zh-CN.md) 是给使用者的指南，[设计](design.zh-CN.md)写明产品和文件的规则，仓库的[发布流程](../../../docs/releases.zh-CN.md)写明版本和发布的规则。

需要 Node.js 22.19 或更新版本。没有 npm 依赖，测试也不需要网络。

## 源码结构

| 部分 | 内容 |
| --- | --- |
| `core/` | 几个插件共用的内容：存储的位置（`store-layout.js`）、任务的状态和优先级（`constants.js`）、旧任务清单的读取（`personal-tasks.js`）、任务图（`task-graph.js`）、选择记录和审阅的状态（`choice-state.js`、`review-state.js`）、属性的顺序（`property-order.js`）、Obsidian 的索引还没有读到的笔记（`unread-notes.js`）、安全的 Markdown（`safe-markdown.js`），以及通往共用核心的简短入口（`excerpt.js`、`reveal.js`） |
| `plugins/orbit-personal/src/` | 记录服务。`plugin.js` 负责启动和接收请求；`store-start.js` 和 `store-pages.js` 建立存储；`settings-tab.js`、`guide.js`、`maintenance.js`、`ui.js` 和 `catalog.js` 是它的界面 |
| – 任务 | `workspace.js`，以及 `device-lines.js`、`checkbox-lines.js`、`history-store.js`、`board-layout.js` 和 `canvas.js` |
| – 选择记录、审阅、提醒 | `choice-service.js`、`review.js`、`reminders.js` |
| – 归档和附件 | `lifecycle-service.js` |
| – 属性 | `property-plan.js`、`property-service.js`、`property-dialog.js`、`properties.js` |
| – 评论 | `comment-store.js`、`comment-service.js`、`comment-interface.js` |
| – 笔记的历史 | `history-source.js`、`history-git.js`、`history-sync.js`、`history-recovery.js`、`history-changes.js`、`history-cache.js` |
| `plugins/orbit-board/src/` | `plugin.js`、列表和看板列（`tasks-panel.js`）、详情以及选择记录、审阅和评论标签页（`detail-pane.js`、`pane-form.js`）、白板（`whiteboard-panel.js`）、`view-options.js`、`ui.js`、`catalog.js` |
| `plugins/orbit-notify/src/` | `plugin.js`、面板（`view.js`、`notify-sections.js`、`todos.js`）、个人动态（`activity-view.js`、`activity-rows.js`）、改动日志和字数统计（`change-log.js`）、统计（`stats-data.js`、`stats-own.js`、`stats-view.js`、`stats-widgets.js`）、设备上的文件（`device-file.js`）、`catalog.js`，以及由构建写入的 `native-notification.js` |
| `plugins/orbit-split-explorer/src/` | `../orbit-core/split-explorer/` 之上的适配器：`plugin.js`、`personal-suite.js`、`personal-reviews.js`、`personal-strings.js` |
| `plugins/orbit-diagrams/src/` | `plugin.js`、`heatmap.js`、`folder-map.js` |
| `plugins/orbit-pdf/src/` | `plugin.js`、`dialog.js`、`preview.js`、`print-document.js`、`cjk-text.js`、`catalog.js` |
| `plugins/orbit-projects/src/` | `plugin.js`、`view.js`、`github.js`、`auth.js`、`bindings.js`、`publish.js`、`publish-run.js`、`catalog.js` |
| `plugins/orbit-tweet-card/src/` | `plugin.js`、`links.js`、`fetch.js`、`policy.js`、`render.js`、`store.js` |
| `agent.mjs`、`install.mjs`、`build.mjs` | Agent 的请求桥、安装程序、构建 |
| `suite.json`、`package.json` | 版本和日期；每个插件的 `manifest.json` 都写同一个版本 |
| `test/`、`e2e/` | 测试，以及在 Obsidian 里运行的场景 |
| `../orbit-core/` | 两个版本共用的内容：运行时、存储、Markdown、界面组件和样式、统计、评论、Split View 的核心、界面文字、打包工具 |
| `../orbit-testkit/` | 组成测试的部件 |

只有一个插件使用的模块，放在那个插件的 `src/` 里。模块之间用相对路径的 `require` 引用。

`../orbit-core/` 和 `../orbit-testkit/` 来自分支 `orbit-collab`，从不在这里修改。`npm run sync:core` 把它们取过来。`node ../../scripts/sync-orbit-core.mjs --from orbit-collab --check` 会说明两边是否相同。

## 构建

`node build.mjs` 打包每个插件，写入 `dist/<plugin id>/`，其中有 `main.js`、`manifest.json` 和 `styles.css`；旁边是 `agent.mjs` 和 `suite.json`。`--out <folder>` 写到另一个文件夹。`dist/` 不提交。打包工具先证明程序没有变化，再去掉注释，并把文字转义成 ASCII。

不带选项的构建还会写入 `plugins/orbit-notify/src/native-notification.js`，它是 `Pi/pi-notify/shared/notification.js` 的副本。

出现以下情况时，构建会停止：

- `require` 写了不存在的文件，或者打包结果无法解析；
- 清单里的 `id` 与文件夹名不同，或者 `version` 与 `suite.json` 里的不同；
- 样式表重复了界面组件的规则，或者 Orbit Diagrams 或 Orbit Cards 带上了界面组件的样式表；
- 模块里写有 `child_process`，但 `PROCESS_MODULES` 没有列出它；
- 插件包里有 `orbit-core/collab/` 或 `orbit-core/locales/collab/` 的模块，但 `SHARED_COLLAB_MODULES` 没有列出它；
- 界面文字里有[设计](design.zh-CN.md#只有一个人)禁用的词；
- `--check` 或 `--out` 发现通知代码的副本已经过期（请运行 `node build.mjs`）。

`node build.mjs --check` 在内存里完成以上所有检查，不写入任何文件。

## 测试

| 命令 | 作用 |
| --- | --- |
| `npm run check` | 检查每个源文件的语法，然后运行 `node build.mjs --check` |
| `npm test` | 先运行 `npm run check`，再运行每个 `test/*.test.mjs` |
| `node --test test/pdf-*.test.mjs` | 运行一部分测试 |

- 涉及多个模块的测试，用[测试工具包](../../orbit-testkit/README.zh-CN.md)加载真实的插件：库建在内存里的磁盘上，时钟由测试推动，窗口带有 DOM，还有一个能启动和停止插件的 Obsidian 替身。磁盘可以在任何一次写入时失败，第二台设备也可以在同样的文件上工作。
- `test/helpers/` 里的辅助模块把这些组合起来：`personal-host.mjs` 启动记录服务，`files-device.mjs` 启动记录服务和 Split View，`cards.mjs` 启动 Orbit Cards，`pdf-app.mjs` 启动 Orbit PDF。
- 有些测试守住代码规则：没有注释，模块从别处取用的每个名称都存在，每条文字都有中文，插件包里没有不该有的内容。
- 关于速度的测试只数做了多少工作，例如读了多少文件、扫描了多少字符，从不计时。
- 修复从一个在旧代码上会失败的测试开始。

## 修改时的规则

- 先读[设计](design.zh-CN.md)。它是契约：只有一个人，没有人名，没有 `@`，存储只有一个文件夹。
- 存储的路径只写在 `core/store-layout.js` 里，新的位置要加到[设计里的表格](design.zh-CN.md#位置)。
- 设备只写带有自己 ID 的文件。几台设备都会写的文件，改动前要重新读取，并一次替换完成。改动笔记要通过 `orbit-core/storage/open-editor.js`，这样还没保存的输入会保留。
- 读不出来的文件不是空文件。保留已知的内容，说明情况，然后重新读取（`orbit-core/storage/store-retry.js`、`orbit-core/runtime/record-file.js`、`orbit-core/runtime/plugin-data.js`）。
- 界面文字写成 `t("English text")`，中文放在 `../orbit-core/locales/personal/` 或插件的 `src/catalog.js` 里。最后一处使用去掉时，也去掉这条文字。
- 新的 Agent 请求要写进设计里的表格和 README。
- 不写注释。在仓库根目录运行 `node Obsidian/orbit-core/build/comments.mjs --fix Obsidian/orbit-personal` 可以去掉它们。
- 在同一个提交里更新文档，英文和中文都要改，并在更新日志的 `## Unreleased` 下写一条。

## 端到端场景

构建要在单独的 Obsidian 里检查：它有自己的主文件夹、配置和调试端口，库也是为这次运行建立的。绝不使用真实的库。

```sh
ORBIT_E2E_PORT_BASE=9700 ORBIT_E2E_TMP=/private/tmp/orbit-e2e-personal node e2e/run.mjs history comments
```

| 变量 | 含义 |
| --- | --- |
| `ORBIT_E2E_PORT_BASE` | 十个空闲端口中的第一个；必填 |
| `ORBIT_E2E_TMP` | 不在任何 Git 工作区和任何库里的文件夹；必填 |
| `ORBIT_PERSONAL_OLD` | 解压后的上一个发布包；`update` 必填 |
| `ORBIT_E2E_OBSIDIAN_APP` | macOS 上的 Obsidian，不在 `/Applications/Obsidian.app` 时填写 |
| `ORBIT_E2E_OBSIDIAN_BIN` | 其他系统上的 Obsidian 程序 |
| `ORBIT_E2E_HOST` | 不用 `../orbit-collab-core/e2e/` 里的 `host.mjs` 时，填写另一个 |

不写名称时，运行所有场景：

| 场景 | 经过哪些内容 |
| --- | --- |
| `history` | 历史页面：使用 Git、文件恢复和 Obsidian Sync 的替身，以及没有任何来源时 |
| `comments` | Agent 的评论、它们在 Orbit Notify 里的条目、一次改名，以及互相交换文件的两个库 |
| `comment-copy` | 复制一段文字和整条评论 |
| `margin` | 页边、评论选中的文字和一个结构、侧栏、归档和恢复的笔记 |
| `thread` | 在评论组视图里回复、编辑、删除、解决和重新打开 |
| `follow` | 对一个后来被改写的段落的评论 |
| `guide` | 新库里的指南，以及更新过的库里的指南 |
| `properties` | 整理全部笔记属性的窗口、撤销，以及 Agent 的请求 |
| `pdf` | Orbit PDF：与笔记对比外观、页码范围、多篇笔记、窗口，以及读不出来的设置文件 |
| `update` | 从上一个版本更新，检查它留下的所有内容，以及一台仍停在那个版本的设备 |
| `journey-personal-full` | 一次运行里的任务、选择记录、评论、归档和提醒 |

- 每次运行都会构建插件，并在 `ORBIT_E2E_TMP` 下的新文件夹里写入 `results/results.json`、截图和 Obsidian 的日志。`--keep` 会把构建结果也留下。
- 场景安装的是六个离线插件。Orbit Projects 和 Orbit Cards 没有场景。
- 这些库把删除的文件放进自己的 `.trash`；除了 `guide`，启动时指南都是关闭的。
- 对 Obsidian 来说，后台的窗口可能不是活动窗口。在主窗口里按键之前，先把它设为活动窗口。
- 从第二次启动起，Obsidian 才会在布局就绪之前加载插件。
- Orbit PDF 依赖 Obsidian 没有公开的部分。Obsidian 每出一个新版本，都要运行 `pdf`。
- 运行之后，检查测试配置的所有进程都已结束。

## 发布

Orbit in Obsidian 个人效率版从分支 `orbit-personal` 发布，通过拉取请求进入 `main`，标签是 `orbit-personal-v<version>`。步骤和检查见[发布流程](../../../docs/releases.zh-CN.md)。

1. 在写有版本的十个文件里，把最后一位数字加一：`package.json`、`suite.json` 和八个插件的 `manifest.json`。在 `suite.json` 里写上日期。
2. 在两份 README 里写上同一个版本：当前版本、压缩包的名称和发布页的链接。
3. 在 `CHANGELOG.md` 和 `CHANGELOG.zh-CN.md` 里，给这个版本的一节写上日期。
4. 运行 `npm test` 和各个场景，并更新一个由上个版本写成的库。
5. 合并之后，从打了标签的提交构建压缩包：

```sh
node build.mjs
stage="$(mktemp -d)/orbit-personal-<version>"
mkdir -p "$stage" && cp -R dist install.mjs README.md README.zh-CN.md ../../LICENSE "$stage/"
(cd "$(dirname "$stage")" && zip -r -X "orbit-personal-<version>.zip" "orbit-personal-<version>")
```

GitHub 发布只带这一个压缩包：`install.mjs`、两份 README、许可证，以及 `dist/`，里面是八个插件、`agent.mjs` 和 `suite.json`。
