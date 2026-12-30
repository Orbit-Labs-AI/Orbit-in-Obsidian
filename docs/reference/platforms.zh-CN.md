# 各平台支持情况

[English](platforms.md) | 简体中文 | [参考索引](README.zh-CN.md)

由 `src/modules/*/features.ts` 中的 `platforms`、`platformsZh` 字段与模块契约中的双语平台说明生成。未填写 `platforms` 的功能按未声明计数，不宣称其可用。

## 各模块平台覆盖概览

| 模块 | 功能总数 | 全平台 | 有差异 | 未声明 |
| --- | ---: | ---: | ---: | ---: |
| [`access`](access.zh-CN.md) | 34 | 28 | 6 | 0 |
| [`activity`](activity.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`agent`](agent.zh-CN.md) | 17 | 15 | 2 | 0 |
| [`alphaino`](alphaino.zh-CN.md) | 14 | 12 | 2 | 0 |
| [`anchor`](anchor.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`auth`](auth.zh-CN.md) | 13 | 11 | 2 | 0 |
| [`board`](board.zh-CN.md) | 41 | 36 | 5 | 0 |
| [`calendar`](calendar.zh-CN.md) | 13 | 11 | 2 | 0 |
| [`card`](card.zh-CN.md) | 24 | 12 | 12 | 0 |
| [`cite`](cite.zh-CN.md) | 17 | 16 | 1 | 0 |
| [`comment`](comment.zh-CN.md) | 26 | 23 | 3 | 0 |
| [`component`](component.zh-CN.md) | 10 | 10 | 0 | 0 |
| [`compose`](compose.zh-CN.md) | 13 | 10 | 3 | 0 |
| [`config`](config.zh-CN.md) | 16 | 14 | 2 | 0 |
| [`context`](context.zh-CN.md) | 4 | 4 | 0 | 0 |
| [`decision`](decision.zh-CN.md) | 37 | 37 | 0 | 0 |
| [`delivery`](delivery.zh-CN.md) | 7 | 7 | 0 | 0 |
| [`detail`](detail.zh-CN.md) | 13 | 11 | 2 | 0 |
| [`diagram`](diagram.zh-CN.md) | 17 | 13 | 4 | 0 |
| [`docmodel`](docmodel.zh-CN.md) | 13 | 13 | 0 | 0 |
| [`document`](document.zh-CN.md) | 10 | 9 | 1 | 0 |
| [`editor`](editor.zh-CN.md) | 10 | 8 | 2 | 0 |
| [`embed`](embed.zh-CN.md) | 11 | 9 | 2 | 0 |
| `events` | 2 | 2 | 0 | 0 |
| [`export`](export.zh-CN.md) | 17 | 7 | 10 | 0 |
| [`flow`](flow.zh-CN.md) | 6 | 6 | 0 | 0 |
| [`flow-gate`](flow-gate.zh-CN.md) | 1 | 1 | 0 | 0 |
| [`forge`](forge.zh-CN.md) | 38 | 34 | 4 | 0 |
| [`genui`](genui.zh-CN.md) | 9 | 9 | 0 | 0 |
| [`git`](git.zh-CN.md) | 27 | 0 | 27 | 0 |
| [`graph`](graph.zh-CN.md) | 15 | 13 | 2 | 0 |
| [`guard`](guard.zh-CN.md) | 18 | 8 | 10 | 0 |
| [`history`](history.zh-CN.md) | 8 | 7 | 1 | 0 |
| `host` | 7 | 3 | 4 | 0 |
| [`identity`](identity.zh-CN.md) | 20 | 19 | 1 | 0 |
| [`inbox`](inbox.zh-CN.md) | 33 | 33 | 0 | 0 |
| `jobs` | 4 | 3 | 1 | 0 |
| [`layout`](layout.zh-CN.md) | 8 | 4 | 4 | 0 |
| [`lifecycle`](lifecycle.zh-CN.md) | 11 | 10 | 1 | 0 |
| [`lint`](lint.zh-CN.md) | 10 | 10 | 0 | 0 |
| [`logs`](logs.zh-CN.md) | 6 | 5 | 1 | 0 |
| [`memory`](memory.zh-CN.md) | 15 | 15 | 0 | 0 |
| [`mention`](mention.zh-CN.md) | 17 | 16 | 1 | 0 |
| [`message`](message.zh-CN.md) | 21 | 21 | 0 | 0 |
| [`metrics`](metrics.zh-CN.md) | 42 | 39 | 3 | 0 |
| [`model`](model.zh-CN.md) | 10 | 8 | 2 | 0 |
| [`notify`](notify.zh-CN.md) | 20 | 14 | 6 | 0 |
| [`obsidian-sync`](obsidian-sync.zh-CN.md) | 4 | 4 | 0 | 0 |
| [`ops`](ops.zh-CN.md) | 9 | 9 | 0 | 0 |
| [`project`](project.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`property`](property.zh-CN.md) | 12 | 11 | 1 | 0 |
| [`review`](review.zh-CN.md) | 28 | 26 | 2 | 0 |
| [`runtime`](runtime.zh-CN.md) | 9 | 9 | 0 | 0 |
| [`search`](search.zh-CN.md) | 22 | 16 | 6 | 0 |
| [`split`](split.zh-CN.md) | 26 | 22 | 4 | 0 |
| [`store`](store.zh-CN.md) | 35 | 35 | 0 | 0 |
| [`sync`](sync.zh-CN.md) | 32 | 21 | 11 | 0 |
| [`system`](system.zh-CN.md) | 31 | 12 | 19 | 0 |
| [`task`](task.zh-CN.md) | 52 | 51 | 1 | 0 |
| [`telemetry`](telemetry.zh-CN.md) | 3 | 2 | 1 | 0 |
| [`template`](template.zh-CN.md) | 13 | 13 | 0 | 0 |
| [`tool`](tool.zh-CN.md) | 6 | 5 | 1 | 0 |
| [`transfer`](transfer.zh-CN.md) | 13 | 4 | 9 | 0 |
| [`ui`](ui.zh-CN.md) | 18 | 17 | 1 | 0 |
| 合计 | 1074 | 886 | 188 | 0 |

## 各模块平台差异

### 权限 (`access`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `access.commit-exceptions` | 允许受限笔记上符合条件的局部写入 | 平板、手机 | 不可用 | 暂留无权修改归电脑上的 Git 处理；手机通过 Obsidian Sync 接收结果 |
| `access.commit-hold` | 同步时暂留无权修改并在获权后自动发送 | 平板、手机 | 不可用 | 被暂留的更改归电脑上的 Git 处理；手机通过 Obsidian Sync 接收结果 |
| `access.crossings` | 向维护者列出越过编辑规则的历史提交 | 平板、手机 | 不可用 | 历史提交在电脑上从 Git 读取 |
| `access.explorer-hints` | 在文件列表悬停显示文件夹所有者并检查规则 | 平板、手机 | 换一种方式 | 通过文件夹菜单打开“所有者与权限”；触摸屏没有悬停提示 |
| `access.history` | 按编辑批次分页查看笔记与文件夹记录 | 平板、手机 | 换一种方式 | 打开“修改记录”或“动态”；Git 编辑批次在电脑上分组查看 |
| `access.wait-together` | 将改名与互换路径的受限修改捆绑等待 | 平板、手机 | 不可用 | 被暂留的更改归电脑上的 Git 处理；手机通过 Obsidian Sync 接收结果 |

### 动态 (`activity`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `activity.history-catchup` | 从 Git 只读恢复近期动态并在新设备静默追平 | 平板、手机 | 换一种方式 | 手机和平板没有 Git，因此页面只显示这台设备自己记下的内容 |

### Agent (`agent`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `agent.programs` | 让其他 Agent 程序在 Orbit 里工作 | 平板、手机 | 换一种方式 | 显示你电脑上的程序并通过跨设备投递调用它们；手机或平板上不运行外部程序 |
| `agent.swarm` | 以 Swarm 将请求分给多个 Agent | 平板、手机 | 换一种方式 | 在这里运行 AlphainO 子任务，或通过跨设备投递请求你的电脑；外部程序子任务在电脑上运行 |

### AlphainO (`alphaino`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `alphaino.attach` | 把文件、图片或段落交给对话 | 手机 | 换一种方式 | 按钮会打开手机自带的照片和文件选择器 |
| `alphaino.kept-passage` | 所问的原文保持标记 | 手机 | 换一种方式 | 原文段落以文字显示在输入框上方，因为抽屉会遮住笔记 |

### 锚点 (`anchor`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `anchor.follow-versions` | 沿修改记录找到原文 | 平板、手机 | 换一种方式 | 手机或平板没有 Git，因此通过 Obsidian Sync、文件恢复和 Orbit 保存的版本来查找 |

### 账号 (`auth`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `auth.github-auto` | 打开 GitHub 视图时自动尝试连接 | 平板、手机 | 换一种方式 | 输入访问令牌，而不是使用桌面端的登录程序。 |
| `auth.github-connect` | 选择方式连接 GitHub 账号 | 平板、手机 | 换一种方式 | 输入访问令牌，而不是使用桌面端的登录程序。 |

### 看板 (`board`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `board.belongs` | 按项目和笔记找 | 平板、手机 | 换一种方式 | 宽度低于 860 px 时，项目和笔记通过按钮覆盖在列表上方打开 |
| `board.in-place` | 在行内修改 | 手机 | 换一种方式 | 长按条目可在菜单中修改，打开任务可修改全部内容 |
| `board.keyboard` | 键盘和读屏软件 | 平板、手机 | 换一种方式 | 每项键盘操作都能在条目菜单中找到；连接键盘时这些按键同样有效 |
| `board.layout-table` | 表格 | 手机 | 换一种方式 | 宽度低于 510 px 时，列表取代表格 |
| `board.swimlanes` | 泳道 | 手机 | 换一种方式 | 宽度低于 510 px 时，各泳道以标题形式显示在唯一展开的列里 |

### 日历与提醒 (`calendar`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `calendar.dialog` | 我的提醒：状态栏铃铛和命令 | 平板、手机 | 换一种方式 | 使用“我的提醒”命令；手机没有状态栏 |
| `calendar.file` | 把日程存为 .ics 文件 | 平板、手机 | 换一种方式 | 文件会放进仓库，并从那里共享 |

### 链接卡片 (`card`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `card.agent` | 允许 Agent 切换、调宽与刷新链接卡片 | 平板、手机 | 换一种方式 | Agent 会标记需要更新的卡片，由人逐张轻点更新 |
| `card.github` | GitHub 条目、Git 仓库与提交链接卡片 | 平板、手机 | 换一种方式 | 轻点卡片后才加载 |
| `card.github-private` | 经 GitHub 连接显示私有 Git 仓库链接卡片 | 平板、手机 | 不可用 | Orbit 只在电脑上登录 GitHub；卡片会说明这一点并打开相应页面 |
| `card.load-policy` | 按需请求、并发限制与超时重试 | 平板、手机 | 换一种方式 | 未保留的卡片会等你轻点后再加载，因为设备上无法检查重定向 |
| `card.menu` | 链接卡片菜单与卡片/链接切换命令 | 平板、手机 | 换一种方式 | 长按卡片或按它的按钮；手机上菜单从底部弹出 |
| `card.refresh` | 重新加载当前笔记的链接卡片 | 平板、手机 | 换一种方式 | 卡片会被标记，轻点即可逐张更新 |
| `card.safe-fetch` | 限制链接卡片仅抓取公开 HTTPS 地址 | 平板、手机 | 换一种方式 | 设备上无法检查地址，因此未轻点那张卡片前不会加载任何内容 |
| `card.web` | 通用网页链接卡片 | 平板、手机 | 换一种方式 | 轻点卡片后才加载，图片还需再轻点一次 |
| `card.width` | 拖拽调整链接卡片宽度并跨设备同步 | 手机 | 换一种方式 | 在菜单的“宽度”中选择“加宽”或“变窄”，因为卡片在手机上占满宽度 |
| `card.x-article` | X 长文、社区注释与无裁切媒体排版 | 平板、手机 | 换一种方式 | 每张图片都需轻点后才加载 |
| `card.x-fetch` | 无需账号获取 X 帖子内容 | 平板、手机 | 换一种方式 | 轻点一次只发起一次请求，因此纯文字方式需要再轻点一次 |
| `card.x-post` | X 帖子链接卡片 | 平板、手机 | 换一种方式 | 轻点后才加载帖文，每张图片还需再轻点一次 |

### 文献引用 (`cite`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `cite.zotero` | 查找这台电脑上的 Zotero | 平板、手机 | 换一种方式 | 在仓库里搜索 Zotero 导出文件，或使用已经保存的参考文献。 |

### 评论 (`comment`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `comment.exact-selection` | 准确选中原文 | 平板、手机 | 换一种方式 | 在阅读视图和编辑器中使用触摸选区手柄 |
| `comment.margin` | 在页边显示评论 | 手机 | 换一种方式 | 轻点标记的词句或旁边的小标记，会以底部抽屉打开讨论串，右侧抽屉则列出这篇笔记的全部讨论串 |
| `comment.write` | 对原文、笔记或条目写评论 | 平板、手机 | 换一种方式 | 长按词句，再轻点屏幕下沿避开选择菜单的“评论”；快捷键需要外接键盘。手机上点按块名称可打开菜单更改选区 |

### 块复用 (`compose`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `compose.choose` | 选择去处 | 平板、手机 | 换一种方式 | 在键盘上方的底部抽屉中选取；无需拖拽 |
| `compose.drag` | 在两栏之间拖动块 | 手机 | 换一种方式 | 在选区的菜单中选择“移到另一篇笔记” |
| `compose.drag` | 在两栏之间拖动块 | 平板 | 换一种方式 | 在选区的菜单中选择“移到另一篇笔记” |
| `compose.move` | 把块移到另一篇笔记 | 平板、手机 | 换一种方式 | 在键盘上方的底部抽屉中选取；无需拖拽 |

### 设置 (`config`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `config.device-sync-choice` | 本机同步选择持久化 | 平板、手机 | 换一种方式 | 设备选择只保存在本机，并使用 Obsidian Sync 而不是在本机运行 Git |
| `config.obsidian-shared` | 团队共享 Obsidian 应用设置与主题 | 平板、手机 | 换一种方式 | Obsidian Sync 同步这台设备支持的应用设置；Git 校验在电脑上进行 |

### 详情 (`detail`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `detail.beside` | 并排打开两条 | 手机 | 换一种方式 | 改为就地打开，并保留返回入口 |
| `detail.beside` | 并排打开两条 | 平板 | 换一种方式 | 宽度低于 1,040 px 时改为就地打开，并保留返回入口 |
| `detail.side` | 把详情固定在侧边 | 手机 | 换一种方式 | 侧边栏就是 Obsidian 的抽屉 |

### 示意图 (`diagram`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `diagram.buttons` | 按一下放大示意图，悬停时可复制 | 平板、手机 | 换一种方式 | 轻点后放大显示示意图，复制和保存按钮就在其中 |
| `diagram.copy-any-image` | 将其他格式图片转为 PNG 后复制 | 平板、手机 | 换一种方式 | 从文件菜单转换，并在移动端 WebView 允许写入图片时通过浏览器剪贴板 API 写入 PNG |
| `diagram.copy-image` | 一键复制示意图为 PNG 图片 | 平板、手机 | 换一种方式 | 在移动端 WebView 允许写入图片时，通过浏览器剪贴板 API 而不是 Electron 原生剪贴板写入 PNG |
| `diagram.full-view` | 全尺寸缩放查看示意图 | 平板、手机 | 换一种方式 | 单指平移，双指捏合缩放，或使用常驻的底部控制栏 |

### 笔记与文件 (`document`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `document.pulled-renames` | 识别同步拉取带来的重命名 | 平板、手机 | 不可用 | 拉取到的重命名在电脑上从 Git 读取；手机通过 Obsidian Sync 接收移动后的文件 |

### 编辑器 (`editor`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `editor.paste-in-field` | 在输入框中粘贴图片与网页 | 平板、手机 | 换一种方式 | 从系统菜单粘贴，或通过移动端工具栏插入图片；文件拖放仅在系统支持的地方有效 |
| `editor.submit-keys` | 发送与离开的按键 | 平板、手机 | 换一种方式 | 直接轻点“发送”“询问”和面板按钮；外接键盘上 Mod+Enter、Escape、Tab 和“聚焦笔记面板”命令可用，F6 仅在桌面端可用 |

### 嵌入条目 (`embed`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `embed.act` | 在正文里处理条目 | 平板、手机 | 换一种方式 | 长按链接打开菜单，手机上菜单以底部抽屉呈现 |
| `embed.form` | 改变条目的显示 | 平板、手机 | 换一种方式 | 长按条目打开菜单，手机上菜单以底部抽屉呈现 |

### 导出 (`export`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `export.markdown` | 导出为 Markdown | 平板、手机 | 换一种方式 | 在仓库里生成一个压缩包，而不是在电脑上生成文件夹 |
| `export.pdf-batch` | 批量导出多篇笔记为 PDF | 平板、手机 | 不可用 | Obsidian 移动端的 PDF 导出一次只能导出一篇笔记；多篇请使用 Word |
| `export.pdf-dialog` | 带实时预览的 PDF 导出弹窗 | 平板、手机 | 换一种方式 | 为 Obsidian 1.16+ 原生 PDF 导出预览排好版的 HTML 页面，不支持页码范围；较旧的 Obsidian 仍使用 Word |
| `export.pdf-engine` | 按屏幕样式打印 PDF | 平板、手机 | 换一种方式 | 把 Orbit 排好版的 HTML 页面交给 Obsidian 1.16+ 原生的 printToPdf，无需桌面打印窗口 |
| `export.pdf-header` | PDF 页眉与页脚 | 平板、手机 | 不可用 | Obsidian 移动端原生 PDF 导出不支持 CSS 页眉和页脚 |
| `export.pdf-links` | PDF 书签与内部链接 | 平板、手机 | 换一种方式 | 在 Obsidian 1.16+ 上保留内部链接和仓库名称提醒，但不生成 PDF 大纲书签 |
| `export.pdf-paper` | PDF 纸张、版式与分页 | 平板、手机 | 换一种方式 | 使用 Obsidian 1.16+ 原生的纸张预设（A3、A4、A5、Letter、Legal、Tabloid）、方向、边距、缩放、主题和分页，不支持自定义或单页尺寸 |
| `export.pdf-quick` | 沿用上次选项快速导出与脚本调用 | 平板、手机 | 换一种方式 | 手机上打开导出对话框，把笔记交给 Obsidian 的 PDF 导出面板 |
| `export.pdf-replace` | 替换自带 PDF 导出并记住上次选项 | 平板、手机 | 换一种方式 | 在 Obsidian 1.16 或更高版本上替换自带的移动端 PDF 导出，并在本机记住选项 |
| `export.word` | 导出为 Word 文档 | 平板、手机 | 换一种方式 | 把 Word 文件保存到仓库里，而不是桌面文件夹 |

### GitHub (`forge`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `forge.keyboard` | GitHub 视图键盘快捷键导航 | 平板、手机 | 换一种方式 | 使用对应的屏幕控件，或连接键盘。 |
| `forge.publish-pr` | 将笔记发布为 GitHub 拉取请求 | 平板、手机 | 换一种方式 | 手机和平板上最多附带 10 MB 的图片，而不是 50 MB。 |
| `forge.remote-head` | 为同步模块提供远端分支头探测提示 | 平板、手机 | 不可用 | Git 抓取只在电脑上运行。 |
| `forge.settings` | GitHub 连接、自托管地址与文件夹绑定设置 | 平板、手机 | 换一种方式 | 使用访问令牌连接，而不是 GitHub CLI 或 Git。 |

### Git (`git`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `git.ask-github` | 检查前先询问 GitHub 远端提示 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.auto-cycle` | Git 自动提交、拉取与推送 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 或共享文件夹把更改发送到你的电脑。在这里查看它的备份回执。 |
| `git.busy-files` | 被占用的拉取文件稍后写入 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.check-interval` | 动态调整与自定义 Git 检查间隔 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.commit-message` | 生成易读的 Git 提交标题 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 或共享文件夹把更改发送到你的电脑。在这里查看它的备份回执。 |
| `git.fast-records` | 协作记录秒级优先推送 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.first-push` | 安全初始化新 Git 仓库首次推送 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.fixed-branch` | 锁定同步分支与上游 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.gitignore-block` | 维护受管 .gitignore 块 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.half-moves` | 新名称不可同步时保留旧路径 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.idle-cost` | 空闲检查避免额外启动 Git 扫描 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.interrupted-pull` | 补完因中断停下的 Git 拉取 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.letter-case-rename` | 跨平台传播仅改大小写的重命名 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.linked-folder` | 保持符号链接文件夹原样 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.live-backup` | Git 实时备份 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 或共享文件夹把更改发送到你的电脑。在这里查看它的备份回执。 |
| `git.name-clash` | 拦截大小写冲突的同名文件 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.obsidian-git-handover` | 接管与恢复 Obsidian Git 自动定时器 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.own-repository` | 隔离终端环境变量并清理 Git 进程 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.program` | 定位本机 Git 程序路径 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.quiet-state` | 低优先级内部文件攒批提交 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.renames-known` | 先单独提交已知重命名再提交编辑 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.repository-forms` | 支持工作树、reftable 与空 Git 仓库 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.safe-stops` | Git 仓库处于异常时安全停机提示 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.saved-states` | 查看 Git 备份版本 | 平板、手机 | 换一种方式 | 打开“修改记录”查看保存在这台设备上的版本。Git 版本在电脑上。 |
| `git.set-aside-copies` | 拉取遇阻时为本机未跟踪文件保存保护副本 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.stale-lock` | 清理残留的 Git 锁文件 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |
| `git.worktrees` | 查看 Git 工作树 | 平板、手机 | 不可用 | 请在电脑上使用 Git。手机和平板无法启动 Git。 |

### 关联 (`graph`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `graph.connect-by-line` | 拖线建立关联 | 手机 | 换一种方式 | 在选定的任务上，“等待…”会打开任务列表供选择；手机上没有画线的空间 |
| `graph.map` | 依赖图 | 手机 | 换一种方式 | 竖屏时每一步都有标题，下面列出任务，日期和负责人、项目和来源等成对信息排在任务名称下方；横屏时显示整张关联图 |

### 保护 (`guard`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `guard.found-team` | 建立团队空间 | 平板、手机 | 不可用 | 建立团队空间只在装有 Git 的电脑上运行。 |
| `guard.git-attributes` | 保护 Git 属性文件与二进制文件 | 平板、手机 | 不可用 | 只有装有 Git 的电脑才会检查 .gitattributes 和 Git 二进制过滤器。 |
| `guard.git-hook` | 受保护路径的 Git 提交前钩子 | 平板、手机 | 不可用 | Git 提交前钩子只在装有 Git 的电脑上运行。 |
| `guard.hold-unverified-config` | 暂不采用未经核实的设置与构建 | 平板、手机 | 换一种方式 | Orbit 自己的团队设置在所有设备上使用签名的 Orbit 记录；经 Git 同步的 .obsidian 设置和构建只在装有 Git 的电脑上暂缓采用。 |
| `guard.install-personal-preflight` | 安装前校验已有个人仓库结构 | 平板、手机 | 不可用 | 命令行安装程序在 macOS、Windows 和 Linux 上运行；手机和平板上的 Obsidian 会在启动时检查仓库。 |
| `guard.install-team-vault` | 防止安装程序误改受管团队仓库 | 平板、手机 | 不可用 | 命令行安装程序在 macOS、Windows 和 Linux 上运行；手机和平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装。 |
| `guard.maintainer-signatures` | 校验维护者签名与固定密钥指纹 | 平板、手机 | 不可用 | SSH 提交签名和 Git 签名校验只在装有 Git 的电脑上运行；手机和平板通过签名的设备密钥校验维护者操作。 |
| `guard.private-folder` | 私有文件夹隔离与防泄露 | 平板、手机 | 换一种方式 | 文件夹仍会隔离。使用 Git 的团队空间只能在电脑上写入私密内容，且须确认 Git 已排除该文件夹、没有跟踪它，完整历史中也从未出现过它。 |
| `guard.private-sort` | 自动将忽略文件移入私有文件夹 | 平板、手机 | 不可用 | 自动整理被 Git 忽略的文件只在装有 Git 的电脑上运行。 |
| `guard.unapproved-plugins` | 阻止未经维护者同意的插件运行 | 平板、手机 | 不可用 | 经 Git 同步的插件构建只在装有 Git 的电脑上校验；Obsidian 移动端直接通过 Obsidian 安装插件。 |

### 历史 (`history`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `history.git-source` | 读取 Git 历史来源 | 平板、手机 | 不可用 | 手机和平板没有 Git。请在电脑上查看 Git 中的版本。 |

### 宿主适配 (`host`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `host.atomic-write` | 串行且原子替换文件 | 平板、手机 | 换一种方式 | Orbit 会保留一份本机恢复副本，直到下次启动。 |
| `host.atomic-write` | 串行且原子替换文件 | Windows | 换一种方式 | Orbit 会保留一份本机恢复副本，直到下次启动。 |
| `host.cli-request` | 命令行发起操作请求 | 平板、手机 | 不可用 | Obsidian 命令行需要电脑；请在 Orbit 中使用相同的操作。 |
| `host.safe-fetch` | 检查公开网页的访问地址 | 平板、手机 | 换一种方式 | 轻点加载预览；这台设备无法校验每一次重定向。 |
| `host.unknown-outcome` | 写入结果未知时阻止盲目重试 | 平板、手机 | 不可用 | Obsidian 命令行需要电脑；请在 Orbit 中使用相同的操作。 |

### 身份 (`identity`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `identity.status` | 状态栏里的身份 | 平板、手机 | 换一种方式 | 从设置打开身份页面；Obsidian 只在电脑上显示状态栏 |

### 调度 (`jobs`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `jobs.git-budget` | 限制 Git 并发额度 | 平板、手机 | 不可用 | Git 子进程只在桌面端运行；移动端仓库通过 Obsidian Sync 或共享文件夹同步 |

### 窗口布局 (`layout`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `layout.sidebar-defaults` | 右侧边栏默认标签页与去重 | 平板、手机 | 换一种方式 | Orbit 不会在手机或平板上添加默认右侧栏标签页；请自行打开 Orbit 的标签页 |
| `layout.status-bar` | 状态栏条目与排序 | 平板、手机 | 不可用 | Obsidian 只在电脑上显示 Orbit 的状态栏项目 |
| `layout.team-sidebars` | 团队推荐侧边栏布局 | 平板、手机 | 不可用 | 团队侧边栏布局调整的是桌面窗口，只在电脑上生效 |
| `layout.text-width` | 正文宽度调节滑块与命令 | 平板、手机 | 换一种方式 | 通过命令面板或设置调整宽度，而不是状态栏滑块 |

### 归档与删除 (`lifecycle`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `lifecycle.restore` | 恢复笔记及关联内容 | 平板、手机 | 换一种方式 | 对于超过 20 MB 的文件，能否恢复取决于所选的 Obsidian 回收站设置。 |

### 日志与状态 (`logs`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `logs.report` | 复制问题报告 | 平板、手机 | 换一种方式 | 选项从底部抽屉打开；剪贴板不可用时可以直接选中文本 |

### 提及 (`mention`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `mention.ask-here` | 在笔记里提问 | 平板、手机 | 换一种方式 | 轻点等待中名字旁边的“询问”，或从菜单以底部抽屉打开询问框；连接键盘的平板上也可以用 Mod+Enter |

### 统计 (`metrics`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `metrics.commits` | 统计笔记提交次数与活跃天数 | 平板、手机 | 换一种方式 | 由本人的电脑读取 Git，数字随其他记录一起同步过来 |
| `metrics.git-word-delta` | 从 Git 历史统计可见正文修改字数 | 平板、手机 | 换一种方式 | 由本人的电脑读取 Git，数字随其他记录一起同步过来 |
| `metrics.incremental` | 统计缓存增量重算与口径失效检查 | 平板、手机 | 换一种方式 | 只统计本机的变化；来自 Git 的部分由本人的电脑统计 |

### 模型 (`model`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `model.own-server` | 使用自己的模型服务 | 平板、手机 | 不可用 | 运行本地模型服务器需要电脑；请改选受支持的网页服务商 |
| `model.search-models` | 选择搜索用的模型 | 平板、手机 | 不可用 | 语义搜索和排序模型需要电脑；关键词搜索仍然可用 |

### 通知 (`notify`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `notify.banner-preview` | 默认隐藏系统提示条正文预览以保护隐私 | 平板、手机 | 换一种方式 | 手机和平板不显示 Obsidian 通知横幅，因此 Orbit 会在人回来时在 Obsidian 内提醒 |
| `notify.banner-test` | 发送测试系统通知并确认可见性与系统设置 | Linux | 换一种方式 | 没有统一的设置页面可打开，因此 Orbit 会写明操作步骤 |
| `notify.banner-test` | 发送测试系统通知并确认可见性与系统设置 | 平板、手机 | 不可用 | 手机和平板不显示 Obsidian 通知横幅；设置页会说明这一点，以及 Orbit 改在何处提醒 |
| `notify.enable-native` | 在收件箱与设置中请求系统通知权限 | 平板、手机 | 不可用 | 手机和平板不显示 Obsidian 通知横幅 |
| `notify.native-open-focus` | 点击系统通知后聚焦窗口并核验当前身份再跳转 | 平板、手机 | 换一种方式 | 在 Obsidian 里轻点这条消息即可打开对应条目 |
| `notify.retry-native` | 解释系统通知失败原因并支持权限恢复后重试 | 平板、手机 | 不可用 | 手机和平板不显示 Obsidian 通知横幅，因此不存在失败的通知 |
| `notify.system-banners` | 将待处理更新合并为系统原生通知并保留收件箱条目 | 平板、手机 | 换一种方式 | 手机和平板不显示 Obsidian 通知横幅，因此 Orbit 会在人回来时在 Obsidian 内提醒 |

### 项目 (`project`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `project.legacy-records` | 接管旧项目和任务中的项目名称 | 平板、手机 | 换一种方式 | 由电脑迁移旧记录，随后这些记录会随同步到达这里 |

### 属性 (`property`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `property.normalize-all` | 预览并批量整理多篇笔记属性 | 平板、手机 | 换一种方式 | Obsidian 在后台中止的批量处理会停下来，按一下按钮即可继续 |

### 审阅 (`review`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `review.explorer-list` | 在分栏视图切换待核对笔记列表 | 手机 | 换一种方式 | 收件箱会列出相同的笔记 |
| `review.trajectory` | 在统一时间线查看修改、评论与结论 | 平板、手机 | 换一种方式 | 手机和平板没有 Git，因此使用来自 Obsidian Sync 的版本和保留的副本 |

### 搜索 (`search`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `search.files` | 搜索附件里的文字 | Linux | 换一种方式 | 按名称查找，Linux 不在本机识别图片和扫描页文字；macOS 或 Windows 电脑可在这台电脑上识别 |
| `search.files` | 搜索附件里的文字 | 平板、手机 | 换一种方式 | 手机和平板只搜索附件名称，不搜索正文，也不识别图片或扫描页中的文字。单独请求摘录时，可读取一个不超过 20 MB 的文件，支持带文字层的 PDF、Word 文档、白板和文本文件。 |
| `search.files` | 搜索附件里的文字 | Windows | 换一种方式 | Windows 文字识别只能识别本机已安装识别语言包中的文字，WebP 和 HEIC 图片还需要系统图像解码器；读不出的图片或页面仍按名称查找并在搜索中说明 |
| `search.keep-up` | 搜索随修改更新 | 平板、手机 | 换一种方式 | 有人搜索时才读取，而不是启动时读取，并在两分钟后释放 |
| `search.magnifier` | 放大镜打开 Orbit 的搜索 | 手机 | 换一种方式 | 搜索位于左侧抽屉中，没有快捷键 |
| `search.meaning` | 按意思查找 | 平板、手机 | 不可用 | 向量占用的内存超出手机可提供的范围；手机上仍可搜索词句、名称和拼音 |
| `search.open-place` | 在原处打开 | 平板、手机 | 换一种方式 | 没有第二个窗口，因此会打开新标签页 |
| `search.rerank` | 让模型重新排列结果 | 平板、手机 | 不可用 | 用自建模型服务器对搜索结果排序需要电脑 |

### 分栏视图 (`split`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `split.drag-drop` | 跨栏拖放移动与链接修复 | 平板、手机 | 换一种方式 | 长按条目，再选择“移动到文件夹…”；平板连接鼠标时可直接拖拽 |
| `split.hidden-items` | 显示隐藏项与记录文件夹 | 平板、手机 | 不可用 | 带点隐藏项只在电脑上的 Obsidian 中列出 |
| `split.keyboard-resize` | 键盘调整栏高与焦点隔离 | 平板、手机 | 换一种方式 | 用手指拖动分栏分隔条；连接键盘的设备可用方向键调整大小 |
| `split.paste-and-import` | 文件列表粘贴、复制与拖入导入检查 | 手机 | 换一种方式 | 手机上无法把文件拖进列表；请用“文件”应用把它们放进仓库文件夹 |

### 同步与备份 (`sync`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `sync.control-commands` | 立即同步、暂停与继续同步控制 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |
| `sync.damaged-device-choice` | 本机同步设置损坏时保持停用并询问 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |
| `sync.emptied-files` | 拦截崩溃后变空的笔记等待决定 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |
| `sync.exact-commit` | 严格提交已核查的字节内容 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |
| `sync.holds` | 大操作期间整批暂缓同步 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |
| `sync.long-pause-reminder` | 同步暂停超过一天时提醒 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |
| `sync.offline-retry` | 离线保留修改并退避重试 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |
| `sync.second-window-lock` | 同一仓库只由一个窗口同步 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |
| `sync.settled-check` | 重大操作前确认同步已对齐 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |
| `sync.skipped-files` | 列出未同步的文件及原因 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |
| `sync.wake` | 窗口回到前台或联网时立即同步 | 平板、手机 | 换一种方式 | 使用 Obsidian Sync 的副本和共享记录 |

### 诊断与维护 (`system`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `system.build-rollback` | 启动失败后恢复上次可用版本 | 平板、手机 | 不可用 | 恢复失败的构建会在电脑上替换插件文件；手机或平板请在 Obsidian 中更新 Orbit |
| `system.bundle-build` | 统一单插件构建与版本校验 | 平板、手机 | 不可用 | 构建插件包需要在装有 Node 的电脑上运行 |
| `system.clean-shared` | 维护者一次提交清理过期共享文件 | 平板、手机 | 不可用 | 维护者清理共享文件只在电脑上进行 |
| `system.health-indicator` | 状态栏问题汇总与诊断入口 | 平板、手机 | 换一种方式 | 同样的问题可以从“设置 > 维护”打开；Obsidian 只在电脑上显示状态栏 |
| `system.install-dev` | 从本地源码目录安装构建产物 | 平板、手机 | 不可用 | 安装 Orbit 在电脑上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 |
| `system.install-downgrade` | 降级安装前强制确认 | 平板、手机 | 不可用 | 安装 Orbit 在电脑上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 |
| `system.install-dry-run` | 预演安装或卸载修改 | 平板、手机 | 不可用 | 安装 Orbit 在电脑上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 |
| `system.install-integrity` | 校验安装包下载与摘要完整性 | 平板、手机 | 不可用 | 安装 Orbit 在电脑上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 |
| `system.install-launcher` | 选择仓库并等待 Obsidian 退出后安装 | 平板、手机 | 不可用 | 启动器在 macOS、Linux 和 Windows 上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 Orbit |
| `system.install-legacy-single-archive` | 拒绝执行未校验单包安装脚本 | 平板、手机 | 不可用 | 安装 Orbit 在电脑上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 |
| `system.install-mixed-guard` | 阻止混装旧版并引导单插件接管 | 平板、手机 | 不可用 | 安装 Orbit 在电脑上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 |
| `system.install-network-opt-in` | 安装与升级保留可选联网模块选择 | 平板、手机 | 不可用 | 安装 Orbit 在电脑上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 |
| `system.install-offline` | 从本地离线发布文件夹安装 | 平板、手机 | 不可用 | 安装 Orbit 在电脑上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 |
| `system.install-recovery` | 安装失败或中断时自动回滚 | 平板、手机 | 不可用 | 安装 Orbit 在电脑上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 |
| `system.install-version` | 选择正式版、指定版本或开发预发布版 | 平板、手机 | 不可用 | 安装 Orbit 在电脑上运行；手机或平板请通过 Obsidian 的插件文件夹或 Obsidian Sync 安装 |
| `system.release-packaging` | 校验发布规则并打包发布资产 | 平板、手机 | 不可用 | 打包和检查发布版本在电脑上运行 |
| `system.test-runners` | 离线按模块测试与隔离宿主端到端验证 | 平板、手机 | 不可用 | 测试运行器在电脑上运行 |
| `system.uninstall-retain` | 卸载程序文件并保留全部设置与数据 | 平板、手机 | 不可用 | 移除 Orbit 程序文件通过电脑上的安装程序完成；手机或平板请在 Obsidian 中移除插件 |
| `system.verified-build-delivery` | 校验随仓库分发的完整构建并提示待重启 | 平板、手机 | 不可用 | 经 Git 同步的插件构建在装有 Git 的电脑上校验；手机或平板上由 Obsidian 直接安装插件 |

### 任务 (`task`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `task.open-source` | 打开任务的原文 | 平板、手机 | 换一种方式 | 选中文字后，从选择菜单里执行这条命令 |

### 使用数据 (`telemetry`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `telemetry.community-build` | 社区版不含使用数据 | 平板、手机 | 不可用 | 构建社区插件包需要在电脑上运行 |

### 工具 (`tool`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `tool.programs` | 让其他程序在这个仓库工作 | 平板、手机 | 不可用 | 手机或平板不会接入其他程序；这一步由本人的电脑完成 |

### 迁移 (`transfer`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `transfer.handoff-journal` | 切换时安全替换并备份原插件列表 | 平板、手机 | 换一种方式 | Obsidian 自己保存哪些插件已开启，这里仍可运行的两个旧插件也按同样方式重新开启 |
| `transfer.import-records` | 接管旧版记录并核对数量 | 平板、手机 | 换一种方式 | 由电脑迁移旧记录，随后这些记录会随同步到达这里 |
| `transfer.import-task-list` | 导入旧版任务清单 | 平板、手机 | 换一种方式 | 由电脑迁移旧记录，随后这些记录会随同步到达这里 |
| `transfer.keep-both-tasks` | 旧版重复转换冲突时保留两个任务 | 平板、手机 | 换一种方式 | 由电脑迁移旧记录，随后这些记录会随同步到达这里 |
| `transfer.legacy-personal-preflight` | 遇到不支持的 0.0.1 仓库时，在修改前停止升级 | 平板、手机 | 换一种方式 | 手机或平板不迁移记录，这一步由电脑完成 |
| `transfer.legacy-task-fields` | 读取旧任务笔记的作者与权限字段 | 平板、手机 | 换一种方式 | 由电脑迁移旧记录，随后这些记录会随同步到达这里 |
| `transfer.plugin-takeover` | 在重启时切换 Orbit 插件 | 平板、手机 | 换一种方式 | 手机和平板上可以查看切换条件。请在电脑上切换插件。 |
| `transfer.quarantine-unreadable-note` | 隔离损坏的旧任务笔记并指出位置 | 平板、手机 | 换一种方式 | 由电脑迁移旧记录，随后这些记录会随同步到达这里 |
| `transfer.quarterly-task-archive` | 读取按季度归档的旧已完成任务笔记 | 平板、手机 | 换一种方式 | 由电脑迁移旧记录，随后这些记录会随同步到达这里 |

### 界面基础 (`ui`)

| 功能 | 名称 | 平台 | 支持方式 | 方式或原因 |
| --- | --- | --- | --- | --- |
| `ui.move-window` | 跨窗口移动标签页或切换语言时保留现场 | 平板、手机 | 不可用 | 这些设备上的 Obsidian 只有一个窗口；重启和切换语言时页面同样会保留 |
