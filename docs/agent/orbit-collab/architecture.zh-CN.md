---
added: 2026-12-23
---

# 架构

[English](architecture.md) | 简体中文

团队版是怎样搭起来的：有哪些包，10 个插件怎样互相调用，Obsidian 启动时发生什么，一处改动怎样传到各个视图，一个插件怎样打包成一个文件，以及为什么这样做。保存了什么、谁能改，写在各个契约页里，例如[协作存储](contract/store.zh-CN.md)和[协作日志](contract/journal.zh-CN.md)。代码所依赖的 Obsidian、Electron、Git 和 GitHub 的事实，写在[平台说明](platform-notes.zh-CN.md)里。

源码：`Obsidian/orbit-collab-core/suite.json`、`Obsidian/orbit-collab-core/build.mjs`、`Obsidian/orbit-core/build/bundler.mjs`、`Obsidian/orbit-core/runtime/capabilities.js`、`Obsidian/orbit-core/runtime/router.js`、`Obsidian/orbit-core/runtime/shared.js`、`Obsidian/orbit-core/runtime/startup.js`、`Obsidian/orbit-core/runtime/change-bus.js`、`Obsidian/orbit-core/runtime/frame.js`、`Obsidian/orbit-core/runtime/visibility.js`、`Obsidian/orbit-core/ui/load-state.js`、`Obsidian/orbit-core/ui/kit-styles-runtime.js`

## 包

| `Obsidian/` 里的文件夹 | 里面是什么 |
| --- | --- |
| `orbit-core` | 两个版本共用的部分：启动、调度和语言，文件和 Git，笔记正文，界面组件库，统计，协作日志，评论，项目，文件浏览器 |
| `orbit-collab-core` | 只有团队版需要的部分：它的服务、构建、供 Agent 使用的命令行，以及测试 |
| 10 个插件，见下表 | 各自的命令、视图和设置 |
| `orbit-testkit` | Obsidian、磁盘、时钟和 Git 的替身；只有测试会加载 |
| `installer` | 给成员用的一步安装程序 |

1. 引用只朝一个方向。插件可以引用 `orbit-collab-core` 和 `orbit-core`，不能引用别的插件；`orbit-collab-core` 引用 `orbit-core`；`orbit-core` 不引用前面这些。其他引用会被测试 `rule-core-boundaries` 拦下。`orbit-core` 内部的文件夹另有一套顺序，见[代码结构](../../../Obsidian/orbit-collab-core/docs/development.zh-CN.md#代码结构)。
2. Orbit in Obsidian 个人版在 `orbit-personal` 分支上，用的是同一份 `orbit-core`，由 `scripts/sync-orbit-core.mjs` 从 `orbit-collab` 复制过去，它的测试要加载的 `orbit-testkit` 也一起复制。`orbit-collab` 上也有文件夹 `orbit-personal`，但不在那里开发：团队版的发布如果改动了它，发布检查会拒绝。
3. 插件运行时只需要 Obsidian 和 Node 自带的东西，不需要任何 npm 包。
4. 每个插件在自己的 `manifest.json` 里有自己的版本号，`suite.json` 列出全部版本。套件的版本号就是 Orbit Identity 的版本号。某个插件的版本号和 `suite.json` 对不上时，构建会停下。

| 插件 | 文件夹 | ID | 负责什么 |
| --- | --- | --- | --- |
| Orbit Identity | `orbit-identity` | `orbit-identity` | 成员是谁、谁能编辑什么。它运行共用的服务：协作日志、任务、页面记录、审阅、提醒、改名、归档和删除 |
| Orbit Sync | `orbit-sync` | `orbit-sync` | 提交、拉取、合并和推送，并更新设置和插件 |
| Orbit Split View | `split-explorer` | `orbit-split-explorer` | 分栏的文件浏览器 |
| Orbit Board | `orbit-board` | `orbit-board` | 任务和留言板 |
| Orbit Comments | `orbit-comments` | `orbit-comments` | 页边的评论，以及笔记改了什么 |
| Orbit Decisions | `orbit-decisions` | `orbit-decisions` | 决策和投票 |
| Orbit Notify | `orbit-notify` | `orbit-notify` | 收件箱、待办和横幅，团队动态和统计 |
| Orbit Projects | `orbit-projects` | `orbit-projects` | 属于某个 GitHub 仓库的文件夹 |
| Orbit Cards | `tweet-card` | `orbit-tweet-card` | 把链接显示成卡片 |
| Diagrams | `diagrams` | `orbit-diagrams` | 图表配色、热力图和文件夹地图 |

## 插件怎样互相调用

1. 一个插件给别人用的，都在它的 `api` 里，这样读取：`app.plugins.plugins["orbit-identity"]?.api`。大多数都带有 `version`，说明怎样使用。除了 `api`，别的插件只能读 `manifest`、`onExternalSettingsChange` 和 `hasUnsavedWork`；其余部分每个构建版本都可能改动，新代码去读它们会被 `rule-plugin-interfaces` 拦下。`api` 在插件加载过程中出现，卸载时消失，所以每次用时都要重新读取，不要留着副本。没有它时，就不做需要它的事，或者说明缺了哪个插件。
2. Orbit Identity 还把自己的 `api` 和其中几部分按名字注册：`capabilities.js` 的 `getCapability(app, "access")` 给出这一部分；Identity 关闭时给出 `null`。名字有 `identity`、`access`、`reviews`、`properties`、`documentLifecycle`、`moves`、`references`、`changes` 和 `shared`。一个插件占着的名字，别的插件不能再注册。
3. 要在另一个插件里打开什么，用路由：`router.js` 的 `getRouter(app).open(route, payload)`。整个应用只有一个路由器，插件不另造一个。Orbit Board 注册了 `board.openTask` 和 `board.openDecision`，由 Orbit Decisions 和 Orbit Notify 打开。没有插件提供这个路由，或者那个插件没有打开时，`open()` 返回 `false`；出错则把错误交给调用方。更新进行中，旧版 Orbit Board 的路由可能找不到：先用 `has(route)` 问一下，没有就改用 Board 的 `api`。新的路由要和打开它的代码一起加。
4. `app.workspace` 上的事件告诉别的插件发生了什么，例如 `orbit-workspace:changed`。各个契约页列出自己主题的事件。等待一个没人发出的事件，会被 `rule-event-senders` 查出来。
5. 每个插件都是一个打包文件，每个模块在里面都有自己的一份，所以两个插件从不共用模块里的变量。整个应用或整个窗口只能有一份的东西，例如调度器、变更总线和界面组件库的样式表，挂在应用或窗口上，用 `Symbol.for("orbit.startup.v1")` 这样的键，所有打包文件都用同一份。每个键归一个模块所有，由 `rule-registry-keys` 检查。
6. Agent 通过 [Agent 桥](agent-bridge-reference.zh-CN.md)访问插件。

## 启动

1. Obsidian 逐个加载插件。因此，插件的 `onload` 先注册视图、命令和功能区图标，然后才第一次 `await`；之后也只等待读取这台设备上的文件，例如自己的设置。测试 `rule-startup` 和 `startup-budget` 保证这一点。
2. 要等 Obsidian 的布局就绪之后再做的工作，交给调度器：`startup.js` 的 `startupScheduler(app).schedule(task, options)`，不用 `onLayoutReady`。调度器按 `priority` 依次启动任务：先 `visible`，再 `user`，再 `background`，最后是 `idle`。
3. 任务可以在 `after` 里写明等哪些里程碑。里程碑只说明第一次尝试已经结束，失败了也算。任务等了 60 秒，或者等够自己的 `waitMs`，就照常运行，并从 `missed` 得知还缺什么。
4. 在里程碑 `idle` 之前，`gitSlot()` 最多同时给出 2 个 Git 名额。想提前运行 Git 的，先等到一个名额，用完归还。
5. 插件卸载时收回自己的里程碑。更新之后，其他插件会等新的里程碑。

| 里程碑 | 由谁发出 | 何时到达 |
| --- | --- | --- |
| `layout` | 调度器 | Obsidian 的布局就绪 |
| `identity:actor` | Orbit Identity | 已从 Git 读出成员的登录名 |
| `identity:journal` | Orbit Identity | 已读完协作日志 |
| `identity:workspace` | Orbit Identity | 已读完笔记里的任务 |
| `identity:reminders` | Orbit Identity | 提醒开始工作 |
| `sync:first-cycle` | Orbit Sync | 第一次同步结束，或者这台设备不同步 |
| `idle` | 调度器 | `idle` 之前的任务既没有在运行的，也没有能开始的；最迟在 `layout` 之后 30 秒 |

## 改动怎样传到视图

1. `change-bus.js` 的 `changeBus(app)` 把改动传出去。监听者说明要哪些种类；关心路径时，再说明哪些文件夹：`subscribe(kinds, listener, { paths })`。主窗口两帧之间发生的改动会合并起来，在下一帧传出。
2. 列表是 `null`，表示什么都可能变了，监听者要全部重新读取。`app.workspace` 上的事件没有附带内容时也一样。
3. 没有监听者时，总线什么都不保留。

| 种类 | 由谁发出 | 内容 |
| --- | --- | --- |
| `store.records` | Orbit Identity | 改动过的记录的 `keys` 和 `places` |
| `vault.content` | Orbit Identity | 任务或提及有变化的笔记的 `paths` |
| `vault.metadata` | Orbit Identity | 它读取任务的那些笔记里，正文或属性有变化的 `paths` |
| `identity.actor` | Orbit Identity | 没有内容：成员、维护者、成员名单或 Identity 的问题变了，请重新向它询问 |
| `git.head` | Orbit Sync；如果是别的程序移动了分支，则由监视仓库的插件发出 | `before`、`after`，由 Orbit Sync 提交时 `own` 为真，以及列表 `added`、`modified`、`deleted` |
| `sync.state` | Orbit Sync | `state` |
| `sync.delivery` | Orbit Sync | `paths` 和 `state`：`committed` 或 `pushed` |
| `settings` | 设置有变化的插件 | `plugin` |

## 帧与加载

1. `frame.js` 的 `frameScheduler(window)` 为每个窗口提供一个帧调度器；代码自己去申请帧，会被 `rule-frame-timing` 拦下。每一帧里，所有 `read` 都排在 `write` 前面，页面只需排版一次。`task` 在这一帧之后运行，`sliceWork` 把耗时的工作切成每段 8 毫秒。
2. 隐藏的窗口不会画帧，工作就不等帧，直接运行。只有看得见时才需要的工作，用 `whenVisible` 等到视图显示。
3. 视图的 `onOpen` 从不等待数据，由 `rule-startup` 检查。视图先显示这台设备上次保存的样子，或者占位骨架，再通过加载状态读取数据；加载状态总会结束，见[加载](ui-kit.zh-CN.md#加载)。

## 打包文件与样式表

1. `build.mjs` 把每个插件的 `src/plugin.js` 和它引用的所有模块打包成一个 `main.js`。它去掉注释，把 ASCII 以外的字符写成转义，并检查代码除此之外完全相同。遇到路径需要计算才能得出的 `require`，或者 Obsidian 和 Node 都不自带的模块，构建会停下。
2. 每个打包文件都带有构建标识 `<suite version>+<BUILD>`。`BUILD` 写在 `orbit-identity/src/plugin.js` 里。
3. 界面组件库的样式表作为文字放在打包文件里。插件的 `styles.css` 只写插件自己的规则；重复了组件库的规则，构建会停下。
4. 每个窗口里，组件库的每个样式层最多有一个 `<style>` 元素，由第一个需要这一层的部件加上。两个构建版本相遇时，保留较新的那份。最后一个使用组件库的插件卸载时，把它们一并移除。
5. 有几个文件是构建写出的副本（`Obsidian/orbit-core/build/outputs.mjs` 里的 `GENERATED_MIRRORS`）：两个版本的 `native-notification.js` 来自 `Obsidian/` 以外的 `Pi/pi-notify/shared/notification.js`，`orbit-comments/styles.css` 来自 `orbit-core/comments/styles.css`。要改就改来源，不要改副本。

## 什么存在哪里

团队共享的内容在知识库里，通过 Git 传递：记录在 `Collaboration/` 里，团队设置在 `Tools/obsidian/` 里。只属于一台设备的内容不进入 Git：设置和缓存在各插件的文件夹里，Orbit Sync 要记住的内容在 `.git/orbit-sync/` 里，草稿和视图状态在 Obsidian 的本地存储里，令牌在它的密钥存储里。同一位成员的所有设备必须一致的内容，例如哪些已读，放在 `Collaboration/` 里，每台设备一个文件。[协作存储](contract/store.zh-CN.md)页列出每个位置、由谁写入、何时消失。

## 为什么这样做

1. 共用的服务只在一个插件里运行。协作日志或任务要是有两份，就会把同样的文件读两遍，还会同时写入。
2. 缺了插件时，得到的是“没有”，而不是替身。一个什么都说“可以”的替身，会让插件在没人检查权限的地方写入。在有团队的知识库里，得不到回答的写入会被拒绝。
3. 只有一个调度器，并设有里程碑。否则 10 个插件会在 Obsidian 打开时各自启动 Git、各自读文件，还要各自用计时器猜别的插件什么时候准备好。
4. Orbit Identity 读不出协作日志、团队的范围设置或任务时，其余部分照常启动，下次有变化时再试失败的那一步。一个坏文件不会让整个套件停用到重启为止。
5. 插件共用的东西放在打包文件之外，因为 Orbit Sync 一次只更新一个插件，而且要等成员停下来。全部更新完之前，两个构建版本的打包文件同时在运行，必须用同一个调度器、同一条变更总线和同一份样式表。
6. 变更总线每帧只传一次。一次拉取可能同时改动几百个文件；这样，视图只画一次，而不是每个文件画一次。
7. 每个使用界面组件库的插件都自带它的样式，所以别的插件关闭时，它看起来也正常。
8. 一台设备的设置、缓存和视图状态不进入 Git。Orbit Sync 会在几秒内提交改动，每位成员都会收到；这些内容进入 Git，只会带来冲突和流量。
