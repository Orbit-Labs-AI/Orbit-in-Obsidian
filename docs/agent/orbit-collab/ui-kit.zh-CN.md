---
added: 2026-12-23
---

# 界面组件库

[English](ui-kit.md) | 简体中文

各插件用同一套函数和样式绘制界面。本页说明什么情况用哪个组件，以及调用方要做什么。组件的样子见端到端场景 `kit`（`Obsidian/orbit-collab-core/e2e/scenarios/30-kit.mjs`）里的组件展示页，但选择器、日期输入框和按键值更新的列表不在其中。Orbit Cards 和 Diagrams 不用组件库绘制界面；它们的样式表会读取组件库的样式变量，每处都写了备用值。

源码：`Obsidian/orbit-core/` 里的 `ui/` 和 `styles/` 文件夹，以及各表格提到的 `collab/`、`markdown/` 和 `runtime/` 里的文件

## 通用规则

1. 按钮、小标签、行、菜单、弹出层和开关都用组件库里的。`orbit-core/ui/` 以外的代码不手写按钮，不写组件库控件的类名，也不自己标记忙碌状态；插件的 `styles.css` 不给控件另设外观。测试 `rule-kit-controls` 和 `rule-busy-markup` 不允许增加例外。
2. 组件的第一个参数是父元素。组件画在父元素所在的文档里，返回自己的元素，或一个带 `el` 的对象。表格只列出主要选项。
3. 调用方传入译好的文字。文字按纯文本写入页面，绝不会当作 HTML。
4. 没有可见文字的控件要有名称：`button` 用 `tooltip`，其他控件用 `label`。
5. `onChange`、`onInput` 和 `onToggle` 报告成员做了什么。用代码设置值时不会调用它们。
6. 组件库自带的文字需要词典，由插件登记 `orbit-core/locales/collab/` 里的文件：`common.js` 必须登记，用到磁贴和图表时加上 `ui-widgets.js`，用到日期选择器时加上 `ui-dialogs.js`。其他模块会自己登记。
7. 组件库缺少的东西，就补进组件库：函数、`orbit-core/styles/` 里的类、`orbit-core/locales/shared/` 里的文字、展示页上的示例，以及本页表格里的一行。

## 调用方要做的事

| 时机 | 调用方 |
| --- | --- |
| 插件卸载 | 先调用 `floating.js` 的 `closeOverlays(this)`，再调用 `kit-styles-runtime.js` 的 `releaseKitStyles(this)` |
| 视图关闭，或重新绘制某个组件 | 用旧组件的 `destroy()`、`dispose()` 或 `disconnect()` 结束它。否则图表、长列表和 `rowNav` 会继续监视各自的元素 |
| 按键会关闭或发送内容 | `ui/composition.js` 的 `composingKey(event)` 为 true 时不处理这个按键：它属于输入法，例如用来关掉候选框的 Escape。自己写的、带输入框的对话框要继承同一文件里的 `typingModal(Modal)`，因为 Obsidian 收到这个 Escape 会关闭对话框。`dialog`、各种选择器和 `floating` 已经做好这两点 |
| 语言改变 | 收到 `orbit-language:changed` 时重新绘制。组件一直显示当初传入的文字。只创建一次组件的视图调用 `runtime/visibility.js` 的 `rebuildView(this)`：标签页会重新打开一次，和移动窗口之后一样 |
| 登录了另一个账号 | 带输入框的对话框画好后，调用一次 `collab/open-draft.js` 的 `showToAuthor(dialog, { actor, author, head })`；只以它返回的 `author` 的名义保存；文字已保存或对话框关闭时调用它的 `end()`。另一个账号看到的是一句话，不是这些输入框；作者回来后，输入框也会回来。每换一个账号就重新绘制的视图，为每个账号各留一份草稿 |
| 对话框关闭时还有未保存的文字 | 可以用 `collab/closed-draft.js` 的 `offerDraft(target, { owner, authors, actor, run, reopen })` 提供找回：保留 10 秒；如果这时登录的是另一个账号，则一直留到作者回来 |
| 标签页移到另一个窗口 | 在 `onOpen()` 里调用 `rebuildWhenMoved(this)`。组件的计时器和观察器属于绘制它的那个窗口，所以标签页会在新窗口里重新打开一次。还没保存的内容通过 `getEphemeralState()` 带过去 |
| 视图隐藏 | 把工作交给 `whenVisible(view, work)`，等视图显示时再做；需要反复检查的事交给 `pollWhileVisible(work, { intervalMs, view })`。两者都随视图结束 |
| 操作或加载失败 | 抛出 `runtime/error-text.js` 的 `memberError(text, cause)`、一次拒绝（`requestRefusal`），或者消息已收进词典的错误。遇到其他错误，`dialog`、`loadSurface`、`composer` 和选择对话框只说没有成功，详细情况记入诊断。自己的界面或通知用 `ui/action-error.js` 的 `actionError(err, win, event, action)` 取得同样的文字，原因以 `event` 记入诊断。供其他插件调用的函数用同一文件的 `inActionWords(work)` 执行，对方才能把原因显示出来 |

## 控件

来自 `ui-kit.js`；`collab/ui-kit.js` 在此之外还提供 `avatarStack` 和 `avatarFilter`。

| 函数 | 用途 | 调用方 |
| --- | --- | --- |
| `button(parent, { label, icon, variant, onClick })` | 带文字的操作按钮。`variant` 可以是 `primary`、`soft`、`quiet`、`danger`、`link`、`primary danger` 或 `quiet danger` | 没有 `label` 时要给 `tooltip` |
| `iconButton(parent, { icon, label, onClick, pressed, expand })` | 看图标就明白的操作。设了 `expand`，悬停或获得焦点时会滑出文字 | 一定要给 `label` |
| `inlineLink(parent, { label, onClick, action })` | 句子里的链接 | 点击后执行操作而不是跳转时，要设置 `action` |
| `switchControl(parent, { value, onChange, label })` | 打开或关闭某一项 | |
| `segmented(parent, { options, value, onChange, label })` | 从几个一直可见的选项里选一个，例如标签页 | `set(id)`、`setCount(id, n)`、`destroy()` |
| `search(parent, { placeholder, onInput, delay })` | 按文字筛选。使用输入法时，等一个词输完才调用 `onInput` | `set(text)`、`destroy()` |
| `filterChip(parent, { field, value, onOpen, onRemove })`、`valueChip(parent, { value, onOpen, onRemove })` | 正在生效的筛选条件；不需要字段名的值 | 在 `onOpen` 收到的按钮旁打开弹出层 |
| `toolbar(parent, { sub })` | 视图顶部的一行：`start` 说明显示的是什么，`end` 放工具，主要操作放在最后。`sub` 用来加第二行 | 用 `data-fold` 标出可以收进**更多**的控件，数字小的先收。控件增减或文字改变时调用 `fit()`；`destroy()` |
| `statusIcon(parent, status)`、`priorityIcon(parent, priority)`、`STATUS_TONES`、`PRIORITY_TONES` | 任务状态和优先级的图标；小标签的色调 | |
| `glyph(parent, name)`、`iconBox(parent, icon)`、`fillIcon(holder, name)` | 单独一个 Obsidian 图标 | |
| `el(parent, tag, className, text)`、`relativeTime(ms)` | 控件以外的任何元素；把某个时刻写成文字，之后不再更新 | |
| `spinner(parent)`、`docOf`、`winOf`、`setAttrs`、`restoreAttr`、`on`、`listenBook`、`svgEl`、`SVG_NS`、`clampNum`、`reducedMotion` | 给组件库编写新组件；其他地方由 `runBusy` 显示转圈图标 | |

来自 `controls.js`，`avatarStack` 和 `avatarFilter` 除外：

| 名称 | 用途 | 调用方 |
| --- | --- | --- |
| `menuButton(parent, { label, value, options, onChange })` | 从许多选项里选一个：按钮显示当前选项，点击打开菜单。选项有 9 个或更多时带搜索框 | `set(id)`、`setOptions(list)`、`destroy()` |
| `chip(parent, { text, tone, hex, icon })` | 带颜色的状态、标签或优先级 | |
| `kind(parent, { icon, label, tone })`、`dot(parent, { tone, label })`、`count(parent, value)`、`kbd(parent, keys)` | 这一行是哪类内容；有新内容；数量；按这台电脑的写法显示的按键 | |
| `inlineMark(parent, { icon, text, onClick })`、`actionBar(parent, { actions })` | 一行文字里的小备注；悬停在一行上时出现的小按钮 | |
| `banner(parent, { tone, text, actions, onClose })` | 一直停留在内容上方的消息 | `set(changes)`、`remove()` |
| `errorState(parent, { title, detail, retry })` | 内容无法显示时用；加载区域有自己的错误提示 | `remove()` |
| `freshness(parent, { state, at, onRefresh })` | 刷新按钮，同时说明数据是多久以前的，或出了什么问题 | `set({ state, at })`、`destroy()` |
| `liveTime(element, at)` | 会自动更新的相对时间 | `set(at)`。元素离开页面后自动结束 |
| `newItemsPill(parent, { count, onClick })` | 列表上方有新行等待显示 | `set(count)` |
| `personChip(parent, id, { label, avatar })`、`avatarStack(parent, logins, { renderPerson })`、`avatarFilter(parent, { logins, onChange, renderPerson })` | 带名字的一个人；几个人；按人筛选 | 传入绘制头像的函数，例如 Identity 的 `renderPerson` |

## 列表

| 函数 | 用途 | 调用方 |
| --- | --- | --- |
| `rows(parent, { cols })`、`row(list, { selected, onOpen })`、`cell(row, className, text)` | 分列的列表；`cols` 是 CSS 网格的列模板。点击一行或按 Enter 会打开它；操作的是行内的控件，或者点击只是结束了文字选择时，不会打开 | `className` 是单元格的种类，例如 `mod-title`、`mod-meta` 或 `mod-num` |
| `group(parent, { key, title, count, open, onToggle })` | 列表里可以折叠的一组 | 往 `body` 里填内容，在 `onToggle` 里记住是展开还是折叠 |
| `empty(parent, { icon, text, action })` | 没有内容可显示 | |

| 名称 | 模块 | 用途 | 调用方 |
| --- | --- | --- | --- |
| `keyedList(container, { key, sig, create, update })` | `keyed-list.js` | 成员正在看时也会变化的列表。`set(items)` 只画新的行和 `sig` 变了的行，先一次画 24 行，其余分小批画，焦点保持不变 | 把一行显示的全部内容都算进 `sig`；`dispose()` |
| 这种列表的 `around(change, opening)` | `keyed-list.js` | 列表周围的改动和它的 `set()` 一起做，例如有了第一行才展开的分区：所有内容只移动一次 | 在 `change` 返回前做完改动。`opening` 是同时展开的其他空列表 |
| 这种列表的 `redraw(item, { context })` | `keyed-list.js` | 不等下一次 `set()`，先让一行显示某个值，例如还在保存的修改。列表会记住它，所以修改被拒绝时，下一次 `set()` 会把这一行画回来 | 不绕过列表自己画行。`item` 的 `sig` 要与它显示的内容一致 |
| `sentinel(parent, { root, more, label })` | `windowed-list.js` | 自行绘制各行的列表，靠它加载下一页 | 每次绘制后调用 `update(left)`；`disconnect()` |
| `rowNav(container, { rowSelector, onOpen, onToggle })` | `row-nav.js` | 用方向键在列表里移动，按 Tab 键时整个列表只停一次 | 像 `keyedList` 那样给每一行设置 `data-key`；`dispose()` |
| `optimisticLayer({ app })`、`optimistic(layer, { key, patch, write })` | `optimistic.js` | 还没保存就先显示的修改，保存失败时退回原样 | 绘制 `layer.apply(key, record)` 的结果，`layer.onChange(listener)` 通知时重新绘制；写入失败时说明原因；`dispose()` |
| `timeline(parent, { label })` | `timeline.js` | 对话或历史，例如拉取请求的评论 | `set(items)`、`dispose()` |

组件库没有能拖动各行的列表；Orbit Board 有一个，即 `sortableList`。

## 对话框和浮层

| 函数 | 用途 | 调用方 |
| --- | --- | --- |
| `popover(anchor, build, { placement })`、`popSection(panel, title)`、`popRow(section, { label, checked, onClick })` | 控件旁边的选项和筛选。对同一个锚点元素再次调用会关闭它 | 在 `build(panel, close)` 里绘制内容 |

| 名称 | 模块 | 用途 | 调用方 |
| --- | --- | --- | --- |
| `dialog(app, { title, size, primary, cancel })` | `structures.js` | 带一个主要操作的对话框。操作完成后关闭，除非操作失败或返回 `false` | 调用 `open()`；在 `primary.run(handle)` 里返回这项工作的 Promise。`load(run, { render })` 用来填充正文 |
| `props(parent, rows)`、`disclosure(parent, { title, note, build })`、`meta(parent, items)` | `structures.js` | 名称和对应的值；可以折叠的详情；一行简要信息 | `set(rows)`；`dispose()`；`update(items)` |
| `confirm(anchor, { title, text, confirmLabel })` | `overlay.js` | 执行操作前的询问 | 等待结果：`true` 或 `false` |
| `toast(target, { text, action })` | `overlay.js` | 会自动消失的消息，设 `timeoutMs: 0` 时一直保留到被关闭，也不会被后来的消息挤掉；最多带一个操作，例如**撤销**；`onClose(reason)` 说明它为什么消失 | |
| `floating(anchor, build, { kind, placement, dismiss })` | `floating.js` | 其他各种浮层；弹出层、菜单和 `confirm` 都以它为基础 | |

1. 新的浮层会关闭同一窗口里的其他浮层，只有两种例外：自己的锚点元素所在的浮层，以及点击外部时不一定关闭的浮层。悬停提示只关闭其他悬停提示。
2. 按 Escape 或点击外部会关闭最上面的浮层；按 Escape 后，焦点回到锚点元素。锚点元素离开页面时，浮层也会关闭。
3. 单纯的操作列表用 Obsidian 自己的 `Menu`。

## 加载

来自 `loading.js`；`createLoadState` 在 `load-state.js` 里。

| 名称 | 用途 | 调用方 |
| --- | --- | --- |
| `createLoadState({ onChange })` | 一次加载进行到哪一步。新的 `request(run)` 取代旧的；连续 15 秒没有收到进度就算加载失败 | 耗时较长的 `run({ signal, progress })` 要报告进度；`destroy()` |
| `loadSurface(surface, { skeleton, render, retry })` | 显示加载情况的区域：占位骨架、内容、空状态，或带**重试**的错误。重新加载时，原来的内容仍然显示 | 在 `onChange` 里调用 `update(snapshot)`；`destroy()` |
| `skeleton(parent, { shape })`、`progressLine(host)`、`statusLine(parent)`、`reveal(nodes)` | 单独使用这种区域的某个部分 | `remove()`；`done()`；`set(text, { tone })`；`cancel()` |
| `runBusy(control, task, { onSlow })` | 所有需要花时间的按钮：再按一次不起作用，时间长了才出现转圈图标 | 任务会写入数据时传入 `onSlow`；不传的话，15 秒后算作失败 |
| `markPending(node)`、`markFailed(node, { retry })`、`clearMark(node)` | 正在保存或没能保存的行 | |
| `saveErrText(error, window)` | 保存失败时显示的文字：能读懂的原因，否则是**未保存。** 起因记入诊断 | |

## 选择器和表单项

表中没有写明其他文件的，都来自 `pickers.js`。表单项返回自己的元素，元素带有 `value`、`disabled` 和 `focus()`。重新绘制 `comboField` 或 `tokenField` 时，先用旧的 `editDraft()` 取出没打完的文字和焦点，再交给新的 `restoreDraft(draft)` 恢复。离开这样的表单项，就是接受里面的文字；`comboField` 只接受已有的名称。所以，在 `onOpen()` 里恢复草稿的对话框要把自己的 `hasInitialInputFocus` 设为 `false`，否则 Obsidian 会把焦点移到第一个控件。表单项随视图移到另一个窗口，不算离开。

| 名称 | 用途 | 调用方 |
| --- | --- | --- |
| `openListPicker(app, { title, items, multiple, onApply })` | 从列表里选择的对话框，带搜索。`onApply` 失败时保持打开 | |
| `pickTasks(app, { tasks, onApply })`、`pickNotes(app, { onApply })`、`pickDecision(app, { decisions, onApply })` | 同样的对话框，分别选择任务、笔记和决策；最后一个在 `collab/pickers.js` 里 | |
| `pickMember(app, choose)`、`pickMembers(app, initial, choose)` | 选择成员，来自 `collab/people.js` | |
| `comboField(parent, { value, options, onChange, label })` | 一个值，已有的或新的 | 保存前先调用 `acceptKnown()`：返回 `false` 表示键入了新名称但还没确认。`destroy()` |
| `tokenField(parent, { value, suggestions, onChange, label })` | 几个自由填写的值，例如标签 | `destroy()` |
| `chipList(parent, { items, onRemove })` | 已经选中的内容 | |
| `frequencyField(parent, { value, onChange, label })`、`formatFrequency(text)` | 多久重复一次；把它写成文字 | |
| `dateField(parent, { value, onChange, label })`、`openDatePicker(anchor, { value, onPick, onClear, reference })` | 表单里的日期；在其他地方弹出的日历。控件会重画时，`anchor` 传一直在的卡片，`reference` 返回卡片里当前的控件；点卡片的其他地方会关掉日历。来自 `date-picker.js`；值写作 `YYYY-MM-DD`，年份从 2000 到 2100 | |
| `formatDate(value)`、`parseDate(text)` | 把日期写成文字；把键入的 `tomorrow`、`下周一` 等文字换成日期。来自 `date-picker.js` | |

## 图表

磁贴和数字在 `ui-widgets.js` 里，图形在 `ui-charts.js` 里。

| 名称 | 用途 | 调用方 |
| --- | --- | --- |
| `widgetGrid(parent, { label, editing, onReorder })`、`widget(grid, { id, title, sizes, onResize })` | 由成员自己排列的一组磁贴 | 保存顺序和大小；`setBusy(on)`、`setEmpty(text)`；`destroy()` |
| `stat(parent, { label, value, unit, delta })`、`delta(parent, { value, good })` | 一个数字；它的变化。`good` 说明往哪个方向变是好事 | |
| `barList(parent, { items })`、`segmentBar(parent, { parts, label })`、`meter(parent, { value, max, label })` | 排行；整体的各个部分；占了多少 | 调用第二个的 `destroy()` |
| `dataTable(parent, { columns, rows })` | 完整的数字，点击表头排序 | `destroy()` |
| `sparkline(parent, { values })`、`lineChart(parent, { x, series })`、`columnChart(parent, { x, series, stacked })` | 没有坐标轴的走势；带坐标轴的走势；用柱子表示的数量 | 折线要断开的地方传入 `null` |
| `calendarHeatmap(parent, { days, onPick })`、`punchCard(parent, { matrix })` | 每天一个值；一周里每天每小时一个值 | |
| `network(parent, { nodes, links, onPick })`、`wordCloud(parent, { words, onPick })` | 事物之间的联系；最常出现的词 | |

每种图形都有 `update(changes)` 和 `destroy()`。元素有了大小才会绘制；调用方传入 `size` 时立即绘制。自己画图时可以用 `legend`、`chartTip`、`formatNumber`、`formatPercent`，以及颜色 `--orbit-ui-data-1` 到 `--orbit-ui-data-8`。

## 文字

| 名称 | 模块 | 用途 | 调用方 |
| --- | --- | --- | --- |
| `createLiveEditor(app, parent, { component, value, onChange })` | `live-editor.js` | 看起来和实时预览一样的 Markdown 输入框 | 传入 `component`，输入框随它一起结束；`getValue()`、`setValue(text)` |
| `composer(parent, { app, component, draftKey, onSubmit })` | `timeline.js` | 回复框。草稿留在这台设备上，`draftKey` 相同的回复框共用一份 | 在 `onSubmit(action, text)` 里返回发送的 Promise；结果是 `false` 或出错时，文字会保留。`dispose()` |
| `diffView(parent, { patch, path, mode })`、`parsePatch(text)` | `diff-view.js` | 逐个文件列出的 Git 补丁 | `dispose()` |
| `lineDiff(before, after)`、`wordRanges(before, after)` | `diff.js` | 2 段文字之间改了什么，分别按行和按词比较 | |
| `excerptLines(text, start, end)`、`quoteMarkdown(text, from, to)` | `collab/excerpt.js` | 从笔记里取出后仍能正常显示的一段：几行所在的完整块，行号从 0 数起；选中的内容 | |
| `openPlace(app, target, { event })`、`revealInNote(app, target, { newLeaf })` | `collab/reveal.js` | 打开笔记并定位到某处，那里会闪一下。`openPlace` 还会识别鼠标中键和修饰键 | 笔记不在时会抛出错误，需要捕获 |
| `flashElement(element)` | `collab/flash.js` | 指出某一行或某张卡片在哪里 | |
| `renderSafeMarkdown(app, markdown, container)` | `markdown/safe-markdown.js` | 别人写的 Markdown | 要用自己的方式清理结果的代码，依次调用 `escapeHtmlOutsideCode`、`renderEscaped` 和 `sanitizeRenderedDom`，不直接用 Obsidian 的 `MarkdownRenderer` |
| `guardedPostProcessor(app, plugin, fn)` | `runtime/post-processor.js` | 所有 Markdown 后处理器都要用：没有它，一次错误就会让笔记的那一部分停止绘制。测试 `rule-diagnostics` 会检查 | 注册它返回的函数；`plugin` 是插件 ID |

## 样式

1. 颜色、间距、大小和时长都用 `tokens.css` 里的样式变量。它们随主题变化；开启“减少动态效果”后，过渡时长为 0 毫秒。`motion.test.mjs` 列出了过渡可以改变哪些属性。
2. 组件会带上自己的样式层。自己写组件库类名的代码要调用 `kit-styles-runtime.js` 的 `registerKitLayer(layer, readers)` 和 `ensureKitStyles(element, layer)`。`orbit-core/styles/` 里的每个文件属于 1 个样式层。
3. 插件只能在自己的类之下修改组件库的类，选择器的优先级要高于组件库的选择器。测试 `rule-kit-overrides` 会比较两者。

## 查找控件用的属性

端到端场景和成员指南的截图靠属性查找控件，因为文字会变。

| 属性 | 说明什么 | 由谁设置 |
| --- | --- | --- |
| `data-action` | 按钮做什么 | 组件库给自己的按钮设置，例如 `cancel`、`confirm`、`dismiss`、`retry` 和 `refresh`；其他按钮由调用方设置，多半写在选项的 `action` 里 |
| `data-field` | 输入框里填什么 | 调用方，多半写在选项的 `field` 里；选择器和菜单的搜索框是 `search` |
| `data-tab` | 视图的哪个标签页 | 调用方，设在 `segmented` 的选项上 |
| `data-id`、`data-key` | 哪个选项；哪一行、哪个条目或哪一组 | 组件库，取自 `id` 和 `key` |

加载区域还带有 `data-load-phase`，磁贴还带有 `data-widget`。给这类属性改名之前，先在 `Obsidian/orbit-collab-core/` 的 `e2e/scenarios/` 和 `e2e/guide/shots/` 里搜索：离线测试不运行这些文件。

## 状态栏

各插件的 `styles.css` 用 CSS 的 `order` 固定各项的位置，不管哪个插件先启动。没有设置它的项，例如 Obsidian 自己的，排在前面。

| 顺序 | 内容 | 插件 |
| --- | --- | --- |
| 50 | 当前笔记的优先级 | Orbit Identity |
| 60 | 正文宽度 | Orbit Identity |
| 101 | 当前成员 | Orbit Identity |
| 102 | 未完成的待办 | Orbit Notify；它关闭时由 Orbit Identity 显示 |
| 103 | 同步状态 | Orbit Sync |
