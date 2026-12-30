# 常见问题

[English](faq.md) | 简体中文

这里用简短问答回答关于统一插件的常见疑问。文中每个链接都指向已对照当前代码核对的页面。

## 原来的团队版和个人版去哪了？

它们被同一个插件 Orbit in Obsidian（插件 ID 为 `orbit`，源码包目录为 `Obsidian/orbit/`）取代，不再分别有团队版和个人版安装包。原来只有个人版具备的功能，例如更丰富的 PDF 排版选项和不依赖 Git 的笔记历史，都已作为模块放进同一个插件里。笔记仍是 Markdown 文件，Orbit 自身的结构化记录保存在 `Orbit-Ob/` 下。

## 一个人用 Orbit 会看见同事相关界面吗，它怎么判断我在团队里？

在个人空间中，Orbit 不显示同事名单、任务分配或团队成员登录提示。仓库属于个人空间还是团队空间，是由仓库里的记录识别的，而不是靠安装包开关切换；**通用** 设置下的 **工作空间** 一行会显示该仓库属于谁；在电脑上，也可以从这里把个人仓库变成团队空间。如果你打开一个已经存有团队记录的仓库，Orbit 会自动按团队空间对待。如果你一个人和 Agent 一起工作，你本人和你的 Agent 就是你的身份。

## 我的笔记会被锁死在专有格式里吗？

不会。笔记仍是普通 Markdown 文件，较早的 `orbit-decision` 和 `orbit-choice` 代码块也能继续渲染而无需改写笔记。Orbit 把自身事件记录以 JSON 行形式存放在仓库内的 `Orbit-Ob/log/` 中，并生成 `Orbit-Ob/Tasks.md` 这类供人直接阅读的副本。请把 `Orbit-Ob/` 一并纳入备份，不要手工修改其中的内部文件。共享空间里的私密内容和设备密钥可能保存在仓库文件夹之外的本地 IndexedDB（`orbit:profile`）里；详见[数据存放位置](privacy.zh-CN.md#数据存放位置)。

## 今天可以把当前预览版装进我的主力仓库吗？

不可以。请新建一个只放虚构笔记的空白测试仓库；要预演迁移，也只能对整个仓库做一次性完整副本（包括 `.obsidian/`）并在暂停同步后操作。`0.1.0-dev.24` 是开发构建版本：尚未选定最终发布包，2026-12-30 查看到的托管 CI 运行均为跳过状态，且仍存在真实的数据丢失、权限和窄布局风险。测试前请先阅读[已知问题与尚未完成的内容](release-notes/0.1.0-dev.24.zh-CN.md#已知问题与尚未完成的内容)。

## 怎样从 10 插件团队套件或 8 插件个人版迁过来？

插件列表切换和记录导入必须在电脑上完成，手机和平板不会改写插件列表。

1. 保留旧插件文件夹不删，并让启用插件列表只保存在本机。旧版 Orbit 插件仍处于启用或运行状态时，Orbit 会保持休眠（单独的 `obsidian-git` 不会让它休眠）。
2. 点击状态栏的 **新版 Orbit 已暂停，查看切换方式** 打开 **切换 Orbit 插件**，查看 **详细信息**，确认预检无阻塞后再点击 **切换并重新加载**。
3. Obsidian 重新加载且 Orbit 正常启动后，运行 **查看旧版插件**，先选 **只检查** 核对数量，再点击 **导入旧记录**。
4. 要找回本机未发送的草稿，再点击 **导入本机旧草稿**。原来的插件文件、设置和草稿都会原样保留作备份，Orbit 替换 `community-plugins.json` 和 `hotkeys.json` 前也会先备份。

完整步骤见[更新与迁移](update.zh-CN.md)和[从旧版本换过来](guide/earlier.zh-CN.md)。

## Orbit 是开源软件吗，收费吗？

Orbit in Obsidian 是按 [MIT 许可证](../LICENSE) 提供的免费软件。向托管模型服务商发起的请求、超出套餐额度的 GitHub 用量或付费同步服务，可能按各自服务商的条款收费。在任何提示词发出前，Orbit 都会显示哪个服务商和账号将收到内容、估算价格和你的月度限额，并要求你同意。

## 可以直接用 Claude、ChatGPT 或 Google AI Ultra 订阅登录 AlphainO 吗？

目前在 AlphainO 自身内部不能直接这样登录。AlphainO 的直接模型账号只接受 API 密钥（`auth.accounts` 只允许 `api-key` 方式）或你自己的模型服务器。Anthropic 的订阅说明行写明 Anthropic 不允许其他程序用 Claude 订阅登录；在 `src/modules/auth/providers.ts` 中，Orbit 也未注册 OpenAI ChatGPT 或 Google AI Ultra 的直接登录入口。

在电脑上（已用 Pi 1.12 测试），你可以另外在 **其他 Agent 程序** 下添加 Pi 配置档案，登录 ChatGPT（Codex）、GitHub Copilot 或 Google AI Ultra 订阅，然后在呼叫 `@Pi` 时使用。该 Pi 档案通过在终端运行 Pi 自己的登录命令完成授权，密钥目录在仓库之外。它不会让 AlphainO 登录，也不会把令牌交给 AlphainO；当 Pi 未登录时，也不会自动改用 API 密钥扣费。详见[选择模型并限制费用](guide/models.zh-CN.md)。

## Orbit 断网时能用吗？

可以。笔记、任务、评论、决策、不依赖 Git 的审阅对比、关键词搜索、本地示意图以及 PDF、Word、Markdown 排版都在本地运行。联网请求和子进程在启用需要它们的功能之前保持关闭。已缓存的链接卡片在离线时仍可阅读；链接卡片的 “离线模式” 会停止这台设备上的自动联网抓取，但你仍可手动点按加载单张卡片。远程模型调用、在线刷新卡片、GitHub 数据以及 Git 远程同步则需要网络连接。

## 该用 Obsidian Sync 还是 Git，能不能两个一起用？

在**个人空间**中，双向文件同步只选一种载体：Obsidian Sync、Git 同步（`sync.git`）或者完全不同步。如果 Obsidian Sync 负责仓库同步，请关闭 Git 同步；你可以同时启用 **Git 实时备份**（`git.backup`，桌面端默认关闭），让 Git 只做单向快照并提供笔记历史，而不与 Obsidian Sync 争抢双向同步。

使用 Obsidian Sync 时，Orbit 会检查两项 Obsidian 原生设置，并且只在征得你同意后提供启用按钮：“同步所有其他文件类型”（操作 `obsidian-sync.enable-other-types`，让 `.jsonl` 事件日志随笔记一起到达）和 **冲突时另存一份**（操作 `obsidian-sync.enable-conflict-copies`，避免冲突时自动合并记录日志）。这两个操作都拒绝由 Agent 调用。同时请在每台设备上检查 Obsidian Sync 的排除文件夹列表。

在**团队空间**中，团队同步要求电脑上的 Git 和共享 Git 远程仓库；如果该仓库还连着 Obsidian Sync，必须先断开，Git 同步才能运行。要新建团队，请在电脑上打开**通用**设置，点**建立团队空间**。已经带有团队记录的仓库会自动作为团队空间打开。参见[让电脑保持同步](guide/devices.zh-CN.md)和[建立团队空间](guide/lead-start.zh-CN.md)。

## 使用 Git 或加入团队后，我的私密文件会怎样？

在个人空间的 Obsidian Sync 中，除非你主动在 Obsidian Sync 设置里排除，私密文件夹会同步到你的其他设备。Git 同步会跳过任意层级下名为 `private`、`私有` 或 `私人` 的文件夹，以及 `Orbit-Ob/private/` 和 `Orbit/private/`。在 Git 团队中，只有当 Orbit 能证明这两个私密目录已被忽略、未被跟踪，且在所有提交和引用日志历史中都不存在（要求非浅克隆）时，才会写入私密记录。在排除规则生效之前就已经推送过的文件，仍会留在远程 Git 历史中。完整规则见[团队 Git 排除与共享边界](privacy.zh-CN.md#团队-git-排除与共享边界)。

## Orbit 会上报使用数据吗？

用文档记载的 `npm run build` 命令构建出的包（以及仓库的发布与打包工作流，它们都不传 `--usage` 参数），完全不含使用数据上报模块、开关或上传地址；`npm run check:public` 会验证产物中不存在这些内容。

用 `--usage` 参数专门编译的直接构建包会包含上报模块，但 `telemetry.send`（**发送使用数据**）默认为 **关闭**。在首页窗口说明过该开关且由你主动打开之前，不会统计任何内容。一旦关闭，立即停止发送并清除未发送计数。在包含该模块的构建包中，**维护** → **看看发送过什么**（或操作 `telemetry.list-messages`）会逐字显示发送过的 JSON 原文。当前源码中的接收地址常量是回环地址 `http://127.0.0.1:8411`，负责人目标的接收服务器策略在公开发布前仍待对齐；详见[使用数据](privacy.zh-CN.md#使用数据)。

## 今天支持哪些平台？

桌面端最低版本为 Obsidian `1.15.0`，`manifest.json` 声明支持移动端（`isDesktopOnly` 为 false）。macOS 是主要开发和本地应用测试环境。Windows 和 Linux 能运行桌面构建，但用正式发布包完成的完整验证尚未结束。iPhone 和 iPad 具备移动端布局和适配功能，其中 Git、本地模型服务器、向量搜索模型和多笔记合并 PDF 导出保留在电脑上完成；用正式发布包做手机、平板实机验证仍待完成。Android 开发已暂停。详见[平台支持状态](../SUPPORT.zh-CN.md#平台支持状态)和[验证状态](release-notes/0.1.0-dev.24.zh-CN.md#验证状态)。

## Agent 能替我批准审阅、投有约束力的票，或同意把我的笔记发给模型吗？

不能。批准审阅、要求修改审阅、重新打开已通过的审阅以及推翻既有批准，都只能由人完成（`review.people-decide`）。授予模型发送同意（`model.create-consent`）限定只能由本人操作（`agent: "never"`）。在 Git 上确认批量删除也要求本人在窗口中对确切审阅过的版本确认，Agent 不能批准批次。Agent 可以把笔记提交审阅、把修改后的笔记标记为已修订以进入下一轮、起草供你批准的方案，以及按请求撤回模型发送同意。在**按席位会签**的审阅里，本轮提交人、其 Agent 代为提交的人以及 Agent 都不占席位。

## Claude Code、Codex 或其他外部 Agent 怎样通过 MCP 接入？

在电脑上打开 Orbit 设置中的 **Agent** → **其他程序**，点击 **连接程序** 接入。每个连接都有自己独立的具名密钥。本地 MCP 端点只监听 `127.0.0.1`，只接受带有效 `Authorization: Bearer` 令牌的 `/mcp` `POST` 请求，拒绝浏览器来源请求头和陌生主机请求头，并限制请求体不超过 1 MiB。外部程序只看到 `help`、`read` 和 `change` 三个工具，每次调用仍要经过 Orbit 的操作权限、版本检查与方案审批窗口。在同一个设置页断开程序即可立即吊销其访问权限。手机和平板不作为 MCP 宿主；参见[工具模块参考](reference/tool.zh-CN.md)和[接口索引](wiki/api-operations-index.zh-CN.md)。

## 原来各个插件的使用指南在哪里？

统一插件的现行指南位于 [docs/README.md](README.zh-CN.md)、[guide/](guide/start.zh-CN.md)、[reference/](reference/README.zh-CN.md) 和 [wiki/](wiki/README.zh-CN.md)。旧多插件成员指南与 Agent 契约（原 `docs/human/` 和 `docs/agent/orbit-collab/`）已归档到 `docs/archive/legacy-dev23/` 下，由 `docs/archive/README.md` 统一索引；旧插件文件夹保留在 `Obsidian/orbit/` 旁边并标注为已归档。不要在统一插件上照旧指南操作。

## 怎样彻底卸载 Orbit 或清理测试密钥？

要从测试仓库中只移除插件而保留笔记和 `Orbit-Ob/` 记录：

1. 打开 Orbit 的模型设置（**Agent** → **模型和账号**），在每个已连接账号上点击 **移除** 并在弹窗中确认。这会删除本机密钥存储里的密钥。如果密钥存储拒绝删除，该行会保持 **正在移除** 并提供 **再移除一次**，直到密钥被删掉。
2. 在 Obsidian **设置** → “第三方插件” 中关闭 Orbit in Obsidian，然后完全退出 Obsidian。
3. 删除 `<vault>/.obsidian/plugins/orbit/`。你的 Markdown 笔记和 `Orbit-Ob/` 都不受影响；只有当你也想删掉测试记录时，才另外删除 `Orbit-Ob/`。

仅删除插件文件夹并不会清除 `app.secretStorage` 中的密钥，也不会清除这台电脑上 IndexedDB（`orbit:profile`）里的设备身份或本地私密数据。删除一次性测试仓库文件夹只会删除该仓库的文件；要清除本应用配置档案里的 IndexedDB 数据，还需清除 Obsidian 的本地存储。若这些 API 密钥曾在一次性测试之外使用过，也请前往服务商网站吊销。
