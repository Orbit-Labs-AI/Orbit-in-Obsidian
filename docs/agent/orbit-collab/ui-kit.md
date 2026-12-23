---
added: 2026-12-23
---

# UI kit

English | [简体中文](ui-kit.zh-CN.md)

The plugins draw their interface with one set of functions and styles. This page says which part is for what, and what the caller has to do. The gallery of the end-to-end scenario `kit`, `Obsidian/orbit-collab-core/e2e/scenarios/30-kit.mjs`, shows how they look, except pickers, date fields and keyed lists. Orbit Cards and Diagrams draw without the kit; their stylesheets read its tokens, each with a fallback.

Source: in `Obsidian/orbit-core/` the folders `ui/` and `styles/`, and the files of `collab/`, `markdown/` and `runtime/` that the tables name

## Rules for every part

1. Buttons, chips, rows, menus, popovers and switches come from the kit. Code outside `orbit-core/ui/` makes no button by hand, writes no class of a kit control and marks nothing as busy; a plugin's `styles.css` gives no control a look of its own. The tests `rule-kit-controls` and `rule-busy-markup` refuse new exceptions.
2. A part takes its parent first, draws in the parent's document and returns its element or an object with `el`. The tables show the main options only.
3. The caller hands over translated text. It enters the page as text, never as HTML.
4. A control without visible words needs a name: `tooltip` for `button`, `label` for the others.
5. `onChange`, `onInput` and `onToggle` report what the member did. Setting a value from code never calls them.
6. For the kit's own words a plugin registers `common.js` of `orbit-core/locales/collab/`, for tiles and charts also `ui-widgets.js`, for the date picker `ui-dialogs.js`. The other modules register theirs.
7. What the kit lacks is added to it: the function, its classes in `orbit-core/styles/`, its words in `orbit-core/locales/shared/`, an example in the gallery, a row here.

## What the caller owes

| When | The caller |
| --- | --- |
| The plugin unloads | Calls `closeOverlays(this)` of `floating.js`, then `releaseKitStyles(this)` of `kit-styles-runtime.js` |
| A view closes, or draws a part again | Ends the old part with its `destroy()`, `dispose()` or `disconnect()`. Otherwise charts, long lists and `rowNav` go on watching their elements |
| A key closes or sends something | Leaves the key alone when `composingKey(event)` of `ui/composition.js` is true: it belongs to an input method, such as the Escape that closes the list of candidates. A dialog of its own with a text field extends `typingModal(Modal)` from the same file, because Obsidian closes a dialog on that Escape. `dialog`, the pickers and `floating` do both already |
| The language changes | Draws again on `orbit-language:changed`. A part keeps the words it was given. A view that makes its parts only once calls `rebuildView(this)` of `runtime/visibility.js`: the tab opens once more, as after a move |
| Another account signs in | Calls `showToAuthor(dialog, { actor, author, head })` of `collab/open-draft.js` once a dialog with fields is drawn, saves only as the `author` that it returns, and calls its `end()` when the text is saved or the dialog closes. Another account sees one sentence instead of the fields; when the author is back, so are they. A view that is drawn again for each account keeps one draft for each |
| A dialog closes with words that were not saved | May offer them back with `offerDraft(target, { owner, authors, actor, run, reopen })` of `collab/closed-draft.js`: for 10 seconds, or until the author is back when another account is signed in |
| The tab moves to another window | Calls `rebuildWhenMoved(this)` in `onOpen()`. A part's timers and observers belong to the window it was drawn in, so the tab opens once more in the new one. What is not saved yet goes along in `getEphemeralState()` |
| The view is hidden | Leaves work to `whenVisible(view, work)` until the view shows, and a repeated check to `pollWhileVisible(work, { intervalMs, view })`. Both end with the view |
| An action or a load fails | Throws `memberError(text, cause)` of `runtime/error-text.js`, a refusal (`requestRefusal`), or an error whose message is in a catalog. Of any other error `dialog`, `loadSurface`, `composer` and the pickers say only that it did not work; the diagnostics get the rest. A view or notice of its own shows `actionError(err, win, event, action)` of `ui/action-error.js`: the same words, with the cause recorded under `event`. A function that other plugins call does its work in `inActionWords(work)` of the same file, so that they can show the reason |

## Controls

From `ui-kit.js`; `collab/ui-kit.js` adds `avatarStack` and `avatarFilter`.

| Helper | For | The caller |
| --- | --- | --- |
| `button(parent, { label, icon, variant, onClick })` | An action with a label. `variant` is `primary`, `soft`, `quiet`, `danger`, `link`, `primary danger` or `quiet danger` | Gives `tooltip` if there is no `label` |
| `iconButton(parent, { icon, label, onClick, pressed, expand })` | An action whose icon is enough. With `expand` the label slides out on hover and focus | Always gives `label` |
| `inlineLink(parent, { label, onClick, action })` | A link inside a sentence | Sets `action` if it does something instead of leading somewhere |
| `switchControl(parent, { value, onChange, label })` | One thing, on or off | |
| `segmented(parent, { options, value, onChange, label })` | One choice of a few that all stay in view, such as tabs | `set(id)`, `setCount(id, n)`, `destroy()` |
| `search(parent, { placeholder, onInput, delay })` | A text filter. `onInput` waits until an input method has finished a word | `set(text)`, `destroy()` |
| `filterChip(parent, { field, value, onOpen, onRemove })`, `valueChip(parent, { value, onOpen, onRemove })` | A filter that is on; a value that needs no field name | Opens the popover at the button that `onOpen` gets |
| `toolbar(parent, { sub })` | The row at the top of a view: `start` says what is shown, `end` holds the tools and, last, the main action. `sub` makes a second row | Marks what may go into **More** with `data-fold`, lowest number first. Calls `fit()` when a control comes, goes or changes its words; `destroy()` |
| `statusIcon(parent, status)`, `priorityIcon(parent, priority)`, `STATUS_TONES`, `PRIORITY_TONES` | The marks of a task's status and priority; tones for chips | |
| `glyph(parent, name)`, `iconBox(parent, icon)`, `fillIcon(holder, name)` | One of Obsidian's icons alone | |
| `el(parent, tag, className, text)`, `relativeTime(ms)` | Any element that is not a control; a moment in words, once | |
| `spinner(parent)`, `docOf`, `winOf`, `setAttrs`, `restoreAttr`, `on`, `listenBook`, `svgEl`, `SVG_NS`, `clampNum`, `reducedMotion` | Building new kit parts; elsewhere `runBusy` shows the spinner | |

From `controls.js`, except `avatarStack` and `avatarFilter`:

| Name | For | The caller |
| --- | --- | --- |
| `menuButton(parent, { label, value, options, onChange })` | One choice of many: the button shows it, a click opens the menu. From 9 options on it has a search | `set(id)`, `setOptions(list)`, `destroy()` |
| `chip(parent, { text, tone, hex, icon })` | A state, a label or a priority with its colour | |
| `kind(parent, { icon, label, tone })`, `dot(parent, { tone, label })`, `count(parent, value)`, `kbd(parent, keys)` | What kind of thing a row is; something new; a number; keys as this computer writes them | |
| `inlineMark(parent, { icon, text, onClick })`, `actionBar(parent, { actions })` | A small remark inside a line; the small buttons of a row that show on hover | |
| `banner(parent, { tone, text, actions, onClose })` | A message that stays above a surface | `set(changes)`, `remove()` |
| `errorState(parent, { title, detail, retry })` | A surface that cannot be shown; a load area has its own | `remove()` |
| `freshness(parent, { state, at, onRefresh })` | The refresh button that says how old the data is or what is wrong | `set({ state, at })`, `destroy()` |
| `liveTime(element, at)` | A relative time that stays right | `set(at)`. It ends when the element has left the page |
| `newItemsPill(parent, { count, onClick })` | New rows that wait above a list | `set(count)` |
| `personChip(parent, id, { label, avatar })`, `avatarStack(parent, logins, { renderPerson })`, `avatarFilter(parent, { logins, onChange, renderPerson })` | A person with a name; several people; a filter by people | Hands over what draws an avatar, such as Identity's `renderPerson` |

## Lists

| Helper | For | The caller |
| --- | --- | --- |
| `rows(parent, { cols })`, `row(list, { selected, onOpen })`, `cell(row, className, text)` | A list in columns; `cols` is a CSS grid template. A row opens on click and Enter, but not from a control inside it or when the click ends a selection | `className` is the kind of cell, such as `mod-title`, `mod-meta` or `mod-num` |
| `group(parent, { key, title, count, open, onToggle })` | A part of a list that folds | Fills `body`, remembers the state in `onToggle` |
| `empty(parent, { icon, text, action })` | Nothing to show | |

| Name | Module | For | The caller |
| --- | --- | --- | --- |
| `keyedList(container, { key, sig, create, update })` | `keyed-list.js` | A list that changes while people read it. `set(items)` draws only new rows and those whose `sig` changed, 24 at once and the rest in small steps, and keeps the focus | Puts all that a row shows into `sig`; `dispose()` |
| `around(change, opening)` of such a list | `keyed-list.js` | A change around the list together with its `set()`, such as a section that opens for its first row: everything moves once | Is done when `change` returns. `opening`: other empty lists that open with it |
| `redraw(item, { context })` of such a list | `keyed-list.js` | One row shows a value before the next `set()`, such as a change that is still being saved. The list remembers it, so the next `set()` draws the row back when the change was refused | Never draws a row past the list. Gives `item` the `sig` of what it shows |
| `sentinel(parent, { root, more, label })` | `windowed-list.js` | The next page of a list that draws its own rows | `update(left)` after every drawing; `disconnect()` |
| `rowNav(container, { rowSelector, onOpen, onToggle })` | `row-nav.js` | Arrow keys in a list that is one stop for Tab | Gives each row a `data-key`, as `keyedList` does; `dispose()` |
| `optimisticLayer({ app })`, `optimistic(layer, { key, patch, write })` | `optimistic.js` | An edit that shows before it is saved and goes back if that fails | Draws `layer.apply(key, record)`, again on `layer.onChange(listener)`; tells why a write failed; `dispose()` |
| `timeline(parent, { label })` | `timeline.js` | A conversation or history, such as a pull request's comments | `set(items)`, `dispose()` |

The kit has no list whose rows can be dragged; Orbit Board has one, `sortableList`.

## Dialogs and overlays

| Helper | For | The caller |
| --- | --- | --- |
| `popover(anchor, build, { placement })`, `popSection(panel, title)`, `popRow(section, { label, checked, onClick })` | Options and filters beside a control. A second call for the same anchor closes it | Draws it in `build(panel, close)` |

| Name | Module | For | The caller |
| --- | --- | --- | --- |
| `dialog(app, { title, size, primary, cancel })` | `structures.js` | A window with one main action. It closes when the action is done, unless that fails or gives `false` | Calls `open()`; returns the promise of the work from `primary.run(handle)`. `load(run, { render })` fills the body |
| `props(parent, rows)`, `disclosure(parent, { title, note, build })`, `meta(parent, items)` | `structures.js` | Names with values; details that fold; a line of facts | `set(rows)`; `dispose()`; `update(items)` |
| `confirm(anchor, { title, text, confirmLabel })` | `overlay.js` | A question before an action | Waits for `true` or `false` |
| `toast(target, { text, action })` | `overlay.js` | News that goes by itself, or stays with `timeoutMs: 0` and is then never pushed out by a newer one; at most one action, such as **Undo**; `onClose(reason)` tells why it went | |
| `floating(anchor, build, { kind, placement, dismiss })` | `floating.js` | Every other overlay; popovers, menus and `confirm` are built on it | |

1. A new overlay closes the others in its window, except those that hold its anchor or do not close on every click outside. A tooltip closes only tooltips.
2. Escape and a click outside close the topmost one; Escape puts the focus back on the anchor. An overlay also closes when its anchor leaves the page.
3. A plain list of actions is Obsidian's own `Menu`.

## Loading

From `loading.js`; `createLoadState` is in `load-state.js`.

| Name | For | The caller |
| --- | --- | --- |
| `createLoadState({ onChange })` | What one load is doing. A newer `request(run)` replaces the older; after 15 s without news a load has failed | Reports progress in a long `run({ signal, progress })`; `destroy()` |
| `loadSurface(surface, { skeleton, render, retry })` | The area that shows it: a skeleton, the content, nothing, or an error with **Retry**. Content stays while it is loaded again | `update(snapshot)` in `onChange`; `destroy()` |
| `skeleton(parent, { shape })`, `progressLine(host)`, `statusLine(parent)`, `reveal(nodes)` | The pieces of such an area alone | `remove()`; `done()`; `set(text, { tone })`; `cancel()` |
| `runBusy(control, task, { onSlow })` | Every button whose work takes time: a second press does nothing, a spinner comes when it takes long | Passes `onSlow` if the task writes; without it the task counts as failed after 15 s |
| `markPending(node)`, `markFailed(node, { retry })`, `clearMark(node)` | A row that is being saved, or was not | |
| `saveErrText(error, window)` | The text of a save that failed: a readable reason, else **Not saved.** The cause goes to the diagnostics | |

## Pickers and fields

From `pickers.js`, unless the row names another file. A field returns its element, with `value`, `disabled` and `focus()`. Before a `comboField` or `tokenField` is drawn again, take its `editDraft()`; `restoreDraft(draft)` of the new one brings back half-typed text and the focus. Leaving such a field accepts its text; a `comboField` accepts only a known name. So a dialog that restores a draft in `onOpen()` sets its `hasInitialInputFocus` to `false`: otherwise Obsidian moves the focus to the first control. A field that moves to another window with its view has not been left.

| Name | For | The caller |
| --- | --- | --- |
| `openListPicker(app, { title, items, multiple, onApply })` | A dialog to choose from a list with a search. It stays open when `onApply` fails | |
| `pickTasks(app, { tasks, onApply })`, `pickNotes(app, { onApply })`, `pickDecision(app, { decisions, onApply })` | The same for tasks, notes and decisions; the last is in `collab/pickers.js` | |
| `pickMember(app, choose)`, `pickMembers(app, initial, choose)` | People, from `collab/people.js` | |
| `comboField(parent, { value, options, onChange, label })` | One value, known or new | Asks `acceptKnown()` before saving: `false` means a new name is typed but not confirmed. `destroy()` |
| `tokenField(parent, { value, suggestions, onChange, label })` | Several free values, such as labels | `destroy()` |
| `chipList(parent, { items, onRemove })` | What has been chosen | |
| `frequencyField(parent, { value, onChange, label })`, `formatFrequency(text)` | How often something repeats; the same in words | |
| `dateField(parent, { value, onChange, label })`, `openDatePicker(anchor, { value, onPick, onClear, reference })` | A date in a form; the calendar elsewhere. For a control that is drawn again, `anchor` is the card that stays and `reference` finds the control; a press elsewhere on the card closes the calendar. From `date-picker.js`; values are `YYYY-MM-DD`, years 2000 to 2100 | |
| `formatDate(value)`, `parseDate(text)` | A date in words; typed words such as `tomorrow` or `下周一` as a date. From `date-picker.js` | |

## Charts

Tiles and figures are in `ui-widgets.js`, drawings in `ui-charts.js`.

| Name | For | The caller |
| --- | --- | --- |
| `widgetGrid(parent, { label, editing, onReorder })`, `widget(grid, { id, title, sizes, onResize })` | A board of tiles that the member arranges | Saves order and sizes; `setBusy(on)`, `setEmpty(text)`; `destroy()` |
| `stat(parent, { label, value, unit, delta })`, `delta(parent, { value, good })` | One figure; its change. `good` says which direction is good | |
| `barList(parent, { items })`, `segmentBar(parent, { parts, label })`, `meter(parent, { value, max, label })` | A ranking; the parts of a whole; how full something is | `destroy()` of the second |
| `dataTable(parent, { columns, rows })` | Numbers in full, sorted by a click on the head | `destroy()` |
| `sparkline(parent, { values })`, `lineChart(parent, { x, series })`, `columnChart(parent, { x, series, stacked })` | A course without axes; courses with axes; amounts as columns | Gives `null` for a gap in a line |
| `calendarHeatmap(parent, { days, onPick })`, `punchCard(parent, { matrix })` | A value per day; a value per weekday and hour | |
| `network(parent, { nodes, links, onPick })`, `wordCloud(parent, { words, onPick })` | How things are linked; the most frequent words | |

Every chart has `update(changes)` and `destroy()`. It draws when its element has a size, or at once when the caller passes `size`. For your own drawings there are `legend`, `chartTip`, `formatNumber`, `formatPercent` and the colours `--orbit-ui-data-1` to `--orbit-ui-data-8`.

## Text

| Name | Module | For | The caller |
| --- | --- | --- | --- |
| `createLiveEditor(app, parent, { component, value, onChange })` | `live-editor.js` | A Markdown field that looks like Live Preview | Gives the `component` with which it ends; `getValue()`, `setValue(text)` |
| `composer(parent, { app, component, draftKey, onSubmit })` | `timeline.js` | A reply box. Its draft stays on the device; boxes with the same `draftKey` share it | Returns the promise of the post from `onSubmit(action, text)`; `false` or an error keeps the text. `dispose()` |
| `diffView(parent, { patch, path, mode })`, `parsePatch(text)` | `diff-view.js` | A Git patch, file by file | `dispose()` |
| `lineDiff(before, after)`, `wordRanges(before, after)` | `diff.js` | What changed between 2 texts, by lines and by words | |
| `excerptLines(text, start, end)`, `quoteMarkdown(text, from, to)` | `collab/excerpt.js` | A piece of a note that still renders: the whole blocks around lines, counted from 0; a selection | |
| `openPlace(app, target, { event })`, `revealInNote(app, target, { newLeaf })` | `collab/reveal.js` | Opening a note at a place that then flashes. `openPlace` also heeds a middle click and modifier keys | Catches the error when the note is gone |
| `flashElement(element)` | `collab/flash.js` | Showing where a row or card is | |
| `renderSafeMarkdown(app, markdown, container)` | `markdown/safe-markdown.js` | Markdown that somebody else wrote | Code that cleans the result in its own way calls `escapeHtmlOutsideCode`, `renderEscaped` and `sanitizeRenderedDom` in this order, never Obsidian's `MarkdownRenderer` |
| `guardedPostProcessor(app, plugin, fn)` | `runtime/post-processor.js` | Every Markdown post-processor: without it an error ends the drawing of that part of the note. The test `rule-diagnostics` asks for it | Registers what it returns; `plugin` is the ID |

## Styles

1. Colours, distances, sizes and durations are the tokens in `tokens.css`. They follow the theme; under reduced motion transitions take 0 ms. `motion.test.mjs` lists what a transition may move.
2. A part brings its layer of the stylesheet along. Code that writes kit classes itself calls `registerKitLayer(layer, readers)` and `ensureKitStyles(element, layer)` of `kit-styles-runtime.js`. Each file in `orbit-core/styles/` belongs to 1 layer.
3. A plugin changes a kit class only below a class of its own, with a selector stronger than the kit's. The test `rule-kit-overrides` compares them.

## Hooks

The scenarios and the pictures of the members' guide find controls by attributes, because words change.

| Attribute | Says | Set by |
| --- | --- | --- |
| `data-action` | What a button does | The kit on its own buttons, such as `cancel`, `confirm`, `dismiss`, `retry` and `refresh`; the caller on all others, often as `action` in the options |
| `data-field` | What an input holds | The caller, often as `field` in the options; `search` in pickers and menus |
| `data-tab` | Which tab of a view | The caller, on the options of `segmented` |
| `data-id`, `data-key` | Which option; which row, entry or group | The kit, from `id` and `key` |

A load area also carries `data-load-phase`, a tile `data-widget`. Before you rename a hook, search `e2e/scenarios/` and `e2e/guide/shots/` in `Obsidian/orbit-collab-core/`: the offline tests do not run these.

## Status bar

A CSS `order` in each plugin's `styles.css` keeps the items in place, whichever plugin starts first. Items without one, such as Obsidian's, come before them.

| Order | Item | Plugin |
| --- | --- | --- |
| 50 | Priority of the open note | Orbit Identity |
| 60 | Text width | Orbit Identity |
| 101 | The member | Orbit Identity |
| 102 | Open to-dos | Orbit Notify; while it is off, Orbit Identity |
| 103 | State of the sync | Orbit Sync |
