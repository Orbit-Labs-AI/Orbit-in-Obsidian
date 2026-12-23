---
added: 2026-11-22
updated: 2026-12-23
---

# 平台说明

[English](platform-notes.md) | 简体中文

这里记录代码所依赖、离线测试又无法证明的 Obsidian、Electron、Chromium、Git 和 GitHub 的事实：离线测试用的是替身。每条都写明代码在哪里用到它，以及怎样得知：“读到”指在所说的程序里读到，“见过”指确实发生过。这些程序有变化时，重新核对受影响的事实，并在同一次改动里更正这一页。Orbit 自己怎样搭起来，见[架构](architecture.zh-CN.md)。

源码：各条事实提到的文件

## Obsidian

### 加载和卸载插件

1. `loadPlugin` 先把插件放进 `app.plugins.plugins`，再等待 `load()`；对已经在里面的实例，直接返回，什么都不加载（在 1.15.1 里读到）。因此，`onload` 失败之后再次 `enablePlugin(id)`，对坏掉的实例也会返回 `true`。必须先 `disablePlugin(id)`；如果卸载也失败，还要删掉这一项（`orbit-sync/src/config-apply.js`）。只有真正启动的插件，它的 `styles.css` 才会加进页面。
2. Obsidian 在 `onunload` 之前就移除插件的视图类型，从而关闭它的视图。卸载时不能再写入的插件，要先在 `unload()` 里做标记，Orbit Notify 就是这样。
3. 一次改动可能触发 `onExternalSettingsChange` 两次：Orbit Sync 写入插件的 `data.json` 后会调用，Obsidian 自己也可能调用。所以调用两次也不能出问题。
4. Obsidian 关闭时不会卸载插件，`onunload()` 从不执行（在 1.15.1 里读到）。它发出工作区事件 `quit`，附带一个列表，监听者可以往里加入工作；Obsidian 等这些工作做完就退出。`orbit-core/runtime/quit.js` 的 `onQuit(app, save)` 等待各个插件保存剩下的内容，全部加起来最多 3 秒。
5. Obsidian 加载布局时，通过 `workspace.readWorkspaceFile()` 只读一次 `workspace.json`。Orbit Sync 在自己的 `onload` 里替换这个方法，直到它第一次被调用为止，在内存里并入团队的侧边栏（`orbit-sync/src/layout-sync.js`）。`workspace.changeLayout` 会重建主区域的标签页，并清空编辑器的撤销历史，所以 Orbit Sync 只在成员要求时调用它。
6. 功能区图标的 ID 包含它的标题：`addRibbonIcon(icon, title, …)` 保存为 `<plugin id>:<title>`，布局里的 `left-ribbon.hiddenItems` 用的就是它。标题如果翻译，不同语言的设备就会有不同的 ID。因此 Board、Notify 和 Projects 用英文标题（`Orbit Board`、`Orbit Notify`、`Orbit Projects`），只翻译 `aria-label`；Orbit Sync 把旧版本里翻译过的 ID 当作英文的来读。
7. 文件和文件夹菜单里 Obsidian 自带的菜单项没有固定的 ID。Orbit Split View 要在这些菜单项执行之前询问编辑规则，靠分区和图标找到它们：`danger` 里的 `lucide-trash-2` 或 `lucide-edit-3`，`action` 里的 `lucide-folder-tree` 或 `lucide-files`，`action-primary` 里的 `lucide-folder-plus`（`split-explorer/src/collab/policy.js`）。以后的 Obsidian 如果改动它们，分区 `danger` 里的菜单项按删除处理，其他的直接执行，不再询问。
8. 移动端没有 `node:https`、`dns` 和 `net`。这时网页卡片改用 `requestUrl`，只检查写在链接里的地址。
9. Obsidian 启动时逐个加载插件，并等待每个 `onload` 完成，然后才列出知识库、读取缓存、重新打开标签页（在 1.15.1 和 1.16.2 里读到）。等待超过 3 秒，它会提议关闭正在等的插件。所以，插件在 `onload` 里放进知识库的文件，标签页打开时已经在了：被中断的拉取取走的页面，Orbit Sync 就在这时放回（`orbit-sync/src/returned-pages.js`）。

### 文件

1. 外部写入之后，例如 Orbit Sync 的拉取，或者 Agent 的改动，Obsidian 的文件索引和元数据缓存可能一时还给出旧的正文和日期。在 macOS 上的端到端测试环境里，`syncNow()` 完成 20 到 54 毫秒之后，知识库才列出拉取的文件，负载高时更晚；Orbit Sync 暂停期间用 Git 拉取，甚至可能没有任何事件（见过）。因此，协作日志直接从磁盘读取传给 `refresh({ paths })` 的文件，工作区重新读取 `orbit-sync:pulled` 点名的笔记，历史在拉取之后重新列出文件夹，端到端场景会等到 `getAbstractFileByPath` 找到文件。审阅步骤写入的属性，在索引给出的正文和被替换的正文不同之前，一直有效。
2. 磁盘出错时，`adapter.exists(path)` 一律返回 `false`，文件被锁定（`EBUSY`）或没有访问权限（`EPERM`）也一样。`stat()` 只在路径不存在时返回 `null`，其他情况抛错；`list()` 和 `read()` 会抛错（在 1.15.1 里读到）。代码要因为“缺少某样东西”而行动时，用 `orbit-core/storage/absent.js` 的 `isAbsent()` 或 `fileText()` 判断。把读不了的文件夹当成空的，曾经让 Orbit Sync 把搬到一半的协作存储共享出去（见过）。
3. Obsidian 在 `adapter.queue(work)` 里逐个执行文件操作：每次读取、写入、`process()`、`stat()` 和更新索引都要排队。一次操作超过 60 秒，Obsidian 就放弃它、继续下一个，尽管那项工作可能还在进行。`vault.process()` 在同一次排队里读取、取得新正文、写入，所以 Obsidian 自己的操作不会插进来；但改动文件的 Git 命令会，页面随后就变回旧正文，只多出这次编辑。编辑器的保存也要排队，所以可能落在一次更晚开始的拉取之后。改名连同更新链接在另一个队列 `fileManager.updateQueue` 里排队；Obsidian 询问是否更新链接时，这个队列一直被占着。
4. `orbit-sync/src/landing.js` 让 Orbit Sync 能在两个队列里排队。`write(work)` 在文件队列里执行改动文件的工作；这项工作依赖的检查，要放在同一个 `write()` 里。`holdRenames()` 最多等正在进行的改名 10 秒，之后让后面的改名等待，直到索引显示拉取的文件，最多 30 秒。顺序固定：先是引擎的锁，再是改名队列，最后是文件队列。需要 Orbit Sync 停下来的工作，先取得[占用](contract/sync.zh-CN.md#占用)，再做第一次文件操作。占着其中一个队列的代码，从不等待引擎（`hold()`、`pause()`、`idle()`、`sync()`）；`write()` 里的工作从不调用适配器，否则会等待自己。这两个队列都是 Obsidian 1.15.1 的内部实现；缺少其中一个时，工作立即执行，诊断记录会说明这一点。
5. Obsidian 从内存写 `app.json`、`appearance.json`、`core-plugins.json` 和 `community-plugins.json`，在调用 `app.vault`、`app.internalPlugins` 或 `app.plugins` 的 `requestSaveConfig()` 之后 0.5 到 1 秒写入。每次启动后，即使什么都没改，它也会写一次；插件清单则从不重新读取（在 1.15.1 和 1.16.2 里读到）。拉取如果恰好落在这一秒内，旧文件就会盖在上面，维护者的设备还会把它们发给全队。`requestSaveConfig.run()` 会立即写入正在等待的内容并返回 Promise，没有等待的保存时什么都不返回；Obsidian 关闭时也这样调用。`orbit-sync/src/landing.js` 的 `write()` 在排队之前，三个都会调用。Obsidian 1.15.1 只有在 `app.json` 或 `appearance.json` 比它自己上次保存的时间更新时，才会重新读取这两个文件；1.16.2 不看时间，总会读取。因此 `orbit-sync/src/vault-files.js` 的 `put()` 把设置文件夹里文件的时间设为落地的时刻再加一毫秒，而不是 Git 准备好它的时刻。
5. Obsidian 在任何插件运行之前就读取 `community-plugins.json`、`app.json` 和 `appearance.json`，大约一秒后再按内存里的内容保存一次。那时不在的文件按空文件处理，里面原有的内容就没有了，所有插件都一直关着；缺少 `main.js` 或 `manifest.json` 的插件则加载不了（在 1.15.1 和 1.16.2 里读到）。事后 Orbit 的任何部分都补救不了。因此 Orbit Sync 替换设置文件夹里的文件时，从不让它的名称空着（`orbit-sync/src/replace-file.js` 的 `replaceAtOnce`）。
6. `adapter.write()`、`adapter.process()`、`vault.process()` 和插件的 `saveData()` 先清空文件，再用第二次操作写入内容（`fs.promises.writeFile`，在 1.15.1 里读到）。Obsidian 在两者之间退出，文件就是空的，或者只有半个。必须经得起这种情况的内容，要先写在旁边再改名：`orbit-core/storage/vault-paths.js` 的 `atomicWriteFile`，设置文件夹里则用 Orbit Sync 的 `putFile`。Orbit 插件自己的设置仍用 `saveData()` 保存，因为 Obsidian 会记下这次写入的时间；损坏的文件由 `plugin-data.js` 保留并提示。

### 链接

1. `fileManager.renameFile()` 先记下整个知识库的每个链接及其在正文中的位置，位置取自元数据缓存；然后改名；再把每个链接写到记下的位置，不看那里现在是什么，遇到第一个写不了的页面就停下（在 1.15.1 里读到）。期间被拉取或其他程序改过的页面，正文会被链接覆盖：2026-12-08，一次发生在拉取期间的改名损坏了 12 个页面（见过）。
2. 因此，Orbit Identity 从加载到卸载期间替换 `metadataCache.updateInternalLinks`（`orbit-collab-core/link-guard.js`）。只有记下的正文还在原处，它才写入链接，并在写入的同一次 `vault.process` 里检查；笔记正文、笔记属性和白板卡片都这样处理。跳过的页面如果还链接到旧位置，会有通知点名。写不了的页面不会拦住其他页面；改名随后以 `LINKS_NOT_UPDATED` 失败，`error.paths` 列出这些页面，但文件已经到了新位置。计算位置时不算字节顺序标记。
3. Obsidian 修改标题的对话框不受这层保护：它用 `vault.process` 改写自己页面里的链接。
4. 元数据缓存每次处理完排队的链接，就会发出 `resolved`。Obsidian 第一次读取知识库时，两个文件之间也会这样，所以这个事件不能说明所有链接都已知道。能说明的是 `metadataCache.isCacheClean()`；`onCleanCache(work)` 会在那时执行传入的工作（在 1.15.1 和 1.16.2 里读到）。两者都是内部实现，只有 `orbit-core/runtime/metadata-index.js` 使用它们；缺少其中一个时，按索引还没建完处理。每次有文件改动后，索引也会有片刻不完整，所以马上需要答案的地方用 `isIndexCompleteSoon(app)`，它最多等 3 秒。

### 打开的笔记

1. `TextFileView.save()` 在写入之前，就把 `data` 和 `lastSavedData` 设为新正文。只有写入失败时，才把 `lastSavedData` 改回来，显示通知，并把正文交给文件恢复；标签页随后停在原来的笔记上。标签页关闭或切换到别的笔记之前会执行 `save(true)`，它在写入后清空视图，所以写入期间输入的内容会丢失（在 1.15.1 里读到）。因此，Orbit Sync 在写入之后才移动窗格的基准；标签页即将切换、又有新输入时，再保存一次（`orbit-sync/src/open-notes.js`）。
2. 同一篇笔记的窗格会互相复制整份正文。输入停下 10 毫秒后，`onInternalDataChange()` 把窗格的正文交给 `onQuickPreview`，这个文件的其他视图都会采用它，哪怕自己也有新输入。在这 10 毫秒内保存，就不会复制。在白板卡片或嵌入里编辑的笔记，在 `save(text)` 里立即传出；只有显示整篇笔记时，它才接收别处的正文，并且拿新版本与自己上次加载的正文比较，而不是与显示的内容比较（在 1.15.1 里读到）。Orbit Sync 改为只传递改动的部分（`orbit-sync/src/pane-talk.js`）。
3. 笔记还有未保存的输入时被重新读取，`loadFileInternal()` 用近似匹配把这些输入放进新正文（在 1.15.1 里读到）。位置移动太远的输入会丢掉，Obsidian 的通知只说文件有变化（见过：在它们上面加入 1,200 个字符）。Orbit Sync 按行和词合并，合不上的内容留下记录（`orbit-sync/src/note-merge.js`）。
4. `MarkdownRenderer.render(app, text, el, sourcePath, component)` 传给后处理器的，是 `sourcePath` 和一个返回 `null` 的 `getSectionInfo`（在 1.15.1 里读到）。后处理器因此分不清一段文字是不属于笔记（例如评论），还是属于笔记、只是 Obsidian 还没解析到。所以 Orbit Cards 只在编辑器里、嵌入内容里，或者 `getSectionInfo` 能在笔记里找到的地方改动链接（`tweet-card/src/live-preview.js`）。
5. 画布有自己的视图，是 `isPlaintext = false` 的 `TextFileView`。文件变化时，`loadFileInternal()` 采用新正文，丢掉还没保存的内容，没有通知。`getViewData()` 写出的是 `canvas.data`：每次松手都会更新它，进行中的拖动不会。在卡片里打的字，1.16.2 会立刻写进去；1.15.1 要等卡片自己的保存运行（`node.child.requestSave`，从第一个等待保存的字算起 2 秒），或者成员离开这张卡片，才会写进去。`requestSave.run()` 会立即运行正在等待的保存，没有等待的保存时什么都不做。`canvas.setData()` 会增加一个撤销步骤，还会在传入的对象里补上连线缺少的方向，所以视图显示的正文可能和收到的不同。新建的画布是空文件。这个类没有导出，由 `viewRegistry.viewByType.canvas` 里的函数创建（以上都在 1.15.1 和 1.16.2 里读到）。Orbit Sync 像保护窗格一样保护它（`orbit-sync/src/open-notes.js`、`canvas-view.js`）。`.base` 文件的视图也是 `isPlaintext = false`，目前没有保护。

### 文件列表

1. 在 1.15.1 里，文件列表的视图是普通的 `View`：工具栏（`.nav-header`）和列表（`.nav-files-container`）都直接放在 `containerEl` 里。在 1.16.2 里它是 `ItemView`：工具栏仍在 `containerEl` 里，列表却放进了 `contentEl`（在 1.15.1 和 1.16.2 里读到，也见过）。所以 Split View 用两个名称区分这两处：`paneBoxOf(view)` 是工具栏所在的元素，分栏的标题行也放在这里；`containerOf(view)` 是列表所在的元素（`orbit-core/split-explorer/explorer-core.js`）。只有在 1.15.1 里，两者才是同一个元素。

### 图表

1. 从 Obsidian 1.15 起，`mermaid` 代码块由 Pele（`lib/pele.min.js`）绘制：Obsidian 1.15.0 用 Pele 1.8.0，Obsidian 1.15.1 用 Pele 1.13.0。画第一个图表时，Obsidian 才加载它。Pele 1.13.0 是普通脚本，最外层的 `var` 会给全局变量 `pele` 赋值，所以窗口上的访问器能截住它。Diagrams 就这样包装 Pele，启动时不加载它（`diagrams/src/plugin.js` 的 `watchPeleGlobal` 和 `installPeleWrapper`）。依据是 Obsidian 1.15.1 的 `app.js`，以及在 V8 里运行这个脚本。有些 Obsidian 1.15 版本锁定了 `pele` 或冻结了它的函数；这时 Diagrams 不改动 Pele。
2. Obsidian 的后处理器把代码块换成 `div.mermaid`，再调用 `pele.mount(element, text, options)`；在白板里，`options.zoom` 是 `false`。它保留 `mount` 返回的对象：主题改变、元素重新回到页面时，调用它的 `refresh()`；用已有的图表显示改过的代码块时，调用 `update(text)`（在 1.15.1 里读到）。因此 `diagrams/src/plugin.js` 的 `DiagramHandle` 也有这两个方法。
3. 1.15 的 `loadMermaid()` 等待 Pele，然后返回一个替身，有 Mermaid 平常的函数，但没有 `registerExternalDiagrams`（在 1.15.1 里读到）。`diagrams/src/plugin.js` 的 `peleOf` 就靠这一点区分两种绘图程序。
4. Obsidian 的 `app.css` 用 `--mermaid-…` 设定每个颜色 `--pele-…`（在 1.15.1 里读到）。Diagrams 给图表配色时只设 `--mermaid-…`，所以换主题时不用重新绘制。热力图会重新绘制。
5. 图表自己的 front matter 会盖过传给 Pele 的 `config`，而且按整个小节覆盖，不是按单个键：图表设了 `sequence.wrap`，就会丢掉插件的 `mirrorActors: false`，参与者会显示两遍（见过：运行 Pele 1.13.0）。
6. Pele 的函数没有 setter，所以包装是一个继承 Pele 的新对象。它画的图没有 `id`。
7. Pele 的类名不是公开接口。Diagrams 的样式表用到其中 13 个，还有私有变量 `--_r`。Pele 1.13.0 里都有；在那里显示成什么样，还没在屏幕上检查过。
8. Obsidian 1.14 用 Mermaid 11.13 绘图，`mermaid.registerExternalDiagrams` 注册的类型会保留到 Obsidian 退出。所以热力图总是由正在运行的插件绘制（`diagrams/src/heatmap.js`）。没有 Mermaid 11.13，所以没能重新核对。
9. 图片菜单里的复制项，会把 PNG 和 JPEG 以外的格式也按 `image/png` 写进剪贴板，因此失败（在 1.15.1 里读到）。`orbit-core/ui/image-clipboard.js` 靠分区 `image` 和图标 `lucide-copy` 找到这一项，改为生成 PNG。

### 存储和网络

1. `app.saveLocalStorage` 和 `app.loadLocalStorage` 把值留在一台设备上，只对一个知识库有效，从不同步。草稿、设备 ID、视图的选择和小的快照都放在这里。
2. `app.secretStorage` 只接受由小写字母、数字和连字符组成的 ID；用含 `:` 的 ID 保存的密钥，重启后就没了。Orbit Projects 把令牌保存在 `orbit-projects-github-<login>` 下，同时仍读取旧版本的 ID（`orbit-projects/src/auth.js`）。
3. `requestUrl` 走 Chromium 的网络，用它的 DNS 缓存、连接、代理、PAC 文件和虚拟网卡。Node 的 `https` 则向操作系统查地址，在使用假地址的代理后面，会得到 `198.18.0.0/15` 里的地址。因此 Orbit Cards 用 `requestUrl` 访问 X 和 GitHub 的固定主机，用 `https` 访问网页，并在那里检查每个地址，拒绝保留地址（`tweet-card/src/fetch.js`）。
4. 在 macOS 上，Obsidian 的命令行按 8 KiB 一段读取输入（在 1.14.4 和 1.14.5 里核对过）。被切成两半的字符会变成 U+FFFD。所以 [Agent 桥](agent-bridge-reference.zh-CN.md)只发送 ASCII，请求本身放在临时文件里传递。

## Electron 和 Chromium

1. Mac 休眠时计时器不走，所以为截止时间设的计时器会在唤醒后迟到。因此提醒和投票至少每 15 分钟重新检查一次；Orbit Sync 给 Git 设的时限只算没有休眠的时间，以 5 秒为一步，某一步晚了 30 秒以上，就算作休眠。
2. 隐藏或最小化的窗口收不到 `requestAnimationFrame`，计时器也会变慢，最慢每分钟一次。所以 `orbit-core/runtime/frame.js` 的调度器不等帧也会继续，等待视图的工作则在视图重新显示时执行（`orbit-core/runtime/visibility.js`）。在隐藏的窗口里，Git 时限的一步可能晚 30 秒以上，被当成休眠；卡住的命令因此要等更久才会被停下。这是读代码发现的，没有测量过。
3. Mac 休眠时 `performance.now()` 会停，Windows 休眠时却不停。诊断记录会拿它和挂钟时间比较，也监听 Electron 的 `suspend` 和 `resume`（`orbit-core/runtime/diagnostics.js`）。
4. 被其他窗口挡住的窗口也会漏掉帧，除非程序启动时带上 `--disable-renderer-backgrounding`、`--disable-backgrounding-occluded-windows` 和 `--disable-background-timer-throttling`。端到端测试环境启动 Obsidian 时带着这些参数，在 macOS 上还用 `open -g`，这样不会抢走焦点。因此它对后台窗口测得的时间偏短。
5. 输入法组字时，它的按键仍然触发 `keydown`。用来关掉候选框的 Escape，`key` 是 `Escape`，`isComposing` 为 true（见过：在 Chrome 里用 DevTools 开始组字，没有用真正的输入法试过）。Obsidian 像对待其他按键一样把它交给按键作用域，对话框会通过 `Modal.onEscapeKey` 关闭（在 1.15.1 和 1.16.2 里读到）。所以由 `orbit-core/ui/composition.js` 里的 `composingKey` 认出这类按键，`typingModal` 则覆盖这个方法。
6. 在 Windows 上，别的程序能不能重命名或删除一个文件，由打开它的程序决定，而且对这个文件的每个名称都一样。杀毒软件和搜索索引会打开刚写好或刚改名的文件，所以可能 `fs.rename` 成功，紧接着的 `fs.unlink` 却以 `EPERM` 或 `EBUSY` 失败。删除也可能已经成功，名称却还在，而且谁都打不开，直到最后一个读它的程序关闭它。因此，先取走再删除文件的代码，必须记下这个文件已经用完；Orbit Sync 在 `orbit-sync/src/vault-files.js` 里这样做。以上是 Windows 文档的说法；测试模拟了这种情况，没有在 Windows 电脑上实测。
7. 在 Windows 上，`fs.rename` 到一个已有的文件时，和 Mac 上一样，一步就替换掉它。别的程序打开着旧文件又不允许删除时，会以 `EPERM` 或 `EBUSY` 拒绝；旧文件标为只读时，会以 `EPERM` 拒绝。Git for Windows 会先去掉只读标记，`orbit-sync/src/replace-file.js` 的 `renameOver` 也这样做。普通 `stat()` 给出的 `ino` 在那里是舍入过的数，两个文件可能相同；只有 `stat(file, { bigint: true })` 能分清它们（Node 文档的说法）。测试模拟了这两种情况，都没有在 Windows 电脑上实测。
8. 在 Mac 上，Obsidian 退出后，它启动的进程会继续运行。在 Windows 上，这些进程随它一起结束，因为 Node 把它们放进一个由 Windows 关闭的作业里（从 libuv 的源码得知，没有在 Windows 电脑上核对）。所以，改写知识库文件的 Git 命令在那里可能停在删掉旧文件、还没写好新文件的时候。因此 Orbit Sync 只让 Git 写进它自己的文件夹，再由自己把文件放进知识库。

## Git

1. `git merge-tree --write-tree` 合并时不动文件，需要 Git 2.38。Git 更旧时，Orbit Sync 把这台设备交给 Obsidian Git。
2. 在 macOS 上，`/usr/bin/git` 每次调用都要用 `xcrun` 找开发者工具。`orbit-core/node/git-binary.js` 只找一次 Xcode 或 Command Line Tools 里真正的 Git；在测量的那台电脑上，每个进程因此快了约 7 毫秒。
3. 设了 `http.lowSpeedLimit=1000` 和 `http.lowSpeedTime=20`，Git 会结束连续 20 秒每秒不到 1,000 字节的传输。服务器如果工作得更久而不发送数据，也可能因此被切断；还没有对 GitHub 验证过。
4. `http.proactiveAuth=basic` 在第一次请求时就带上凭据，每次通过 HTTPS 拉取和推送都省下一个来回；不认识这个键的 Git 会忽略它。服务器拒绝时，Orbit Sync 把这一点记在 `.git/orbit-sync/transport.json` 里，之后不再使用。
5. `git cat-file --batch` 返回的内容可能超过 Orbit Sync 从一个进程接收的 256 MiB，超出时按普通失败处理。因此 `orbit-sync/src/git.js` 的 `catBlobs` 按大小分批读取。
6. `git diff --no-renames` 把改名的文件列为删除和新增。事件 `orbit-sync:pulling` 和 `orbit-sync:pulled` 也是这种形式。
7. 用 `git commit-graph write --reachable --changed-paths` 写好之后，历史再长，`git log -- <path>` 也很快。Orbit Sync 每天整理仓库时写一次。
8. 在 Windows 上，文件夹可以是目录联接（`mklink /J`）。Git for Windows 把它当作普通文件夹，只有真正的符号链接才算链接；Node 的 `lstat` 却把两者都报告为符号链接，而 `rmdir` 删掉的是联接本身，不管目标里还有什么。对 Git 不会走进去的文件夹，`git check-ignore -q -- ./<folder>/x` 返回 128；`orbit-sync/src/folders-on-the-way.js` 就这样询问，Orbit Sync 里凡是需要知道的地方都问这个模块。以上在 Git for Windows 和 libuv 的源代码里读到；测试模拟了这种情况，没有在 Windows 电脑上核对。

## GitHub

1. `304 Not Modified` 的回答没有 `Link` 头。因此保存的页面保留上次 `200` 的 `Link`，否则列表会在第一页就结束。
2. 一个提交的检查结果分页返回，请求不要求更多时，每页 30 条。Orbit Projects 读取全部，每页 100 条（`orbit-core/projects/repo-states.js`）。
3. GraphQL 在 github.com 上位于 `<api>/graphql`；在 GitHub Enterprise 上位于 `/api/graphql`，而不是 `/api/v3`。
4. 普通 API、GraphQL 和搜索各有自己的请求次数上限，另外还有次级限流。Orbit Projects 在后台分别留出 300、300 和 5 次不用；遇到次级限流时等待 60 秒，之后逐渐加长，最多 10 分钟（`orbit-core/projects/rate.js`）。
5. 分支没有移动时，带 `If-None-Match` 的 `GET /repos/{o}/{r}/git/ref/heads/{branch}` 返回 `304`。别的主机或代理可能忽略这个条件。如果有 3 次回答说有变化，SHA 却相同，Orbit Sync 就不再这样询问，直到团队设置改变或 Obsidian 重新启动。
6. 细粒度令牌需要这些权限：评论、审阅、表情回应、分配和标签要 Issues 和 Pull requests（写入）；Contents 用来读取分支和提交（读取），合并和发布则要写入。它读不到检查结果：GitHub 只把 Checks 权限开放给 GitHub App（[REST API，check runs](https://docs.github.com/en/rest/checks/runs)），所以用它连接时不显示检查标记。带 `repo` 权限的经典令牌和 GitHub CLI 的登录可以读到。**粘贴令牌**旁边的说明写的也是这些（`orbit-projects/src/auth.js`）。
7. GitHub 把压缩过的 `200` 的 ETag 标为弱标签（`W/"x"`），在 `304` 里则写成 `"x"`。因此 `orbit-core/projects/pages.js` 比较标签时去掉 `W/`，这也是 RFC 9110 对 `If-None-Match` 的要求。如果按文字比较，每个 `304` 之后都会再发一次完整请求（见过：2026-12，2 台设备保存的内容里，同一页有两种写法）。
8. 议题列表的 `next` 链接在 `page=<n>` 旁边带有 `after=<cursor>`，而且没有 `last`；拉取请求列表有页码和 `last`。读取页面时，照链接原样使用（见过：2026-12 保存的链接）。
9. `GET /search/issues` 不给 ETag，所以每次查询都计入搜索的次数上限（见过：2026-12，2 台设备保存的内容）。
10. GitHub 每次回答都会重新签名 `body_html` 里附件图片的地址，所以即使没人编辑，一页评论也可能不同。读取页面时比较的是页面里有哪些行，不比较内容。这是 GitHub 文档里写明的行为，这里没有测量。
11. 电脑休眠期间，保持打开的连接如果被服务器或路由器关闭，下次使用时会以 `ECONNRESET` 失败。`orbit-projects/src/github.js` 的 `createTransport` 随后关闭空闲的连接，并把 `GET` 再发一次（见过：用这台电脑上的中继试过，没有用休眠的 Mac 试过）。
