# Orbit Split View development record

How Orbit Split View (named Split Explorer before 0.1.0) came about and how it changed, newest first: what was asked, what was decided and why, what went wrong and what is still open. Release notes for users are in the [changelog](../CHANGELOG.md); the [test record](testing.md) lists what was checked for the current version.

## Process

- From suite 0.0.3 on, Split Explorer (Orbit Split View from 0.1.0) is part of the Orbit collaboration suite, Orbit Collab: it is developed on the `orbit-collab` branch, and `main` receives it only through the suite's release pull requests, merged with a merge commit and tagged `orbit-collab-v<suite version>`. It was released on its own up to `split-explorer-v0.0.4`; its former `split-explorer` branch was deleted on 2026-10-29.
- A routine release raises only the last number, for example 0.0.1 → 0.0.2, and may happen often. Raising the middle number (0.x.0) is a periodic milestone that needs `yhyfhgs`'s explicit approval; 1.0.0 is never released on anyone's initiative.
- The Orbit Labs team vault (TeamHub) carries a copy of each released version in `.obsidian/plugins/orbit-split-explorer/`, byte for byte the tagged files, and team members receive it through their Git sync on `collab`.

## Versions

| Version | Date | Pull request | Tag | Summary |
|---|---|---|---|---|
| 0.0.4 | 2026-10-22 | [#63](https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/63) | `split-explorer-v0.0.4` | Hidden items shown in Agent by default, a clearer settings page, Simplified Chinese by default |
| 0.0.3 | 2026-10-19 | [#59](https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/59) | `split-explorer-v0.0.3` | Opt-in hidden folders, Git-syncable history and guarded undo/restore, explicit settings drafts |
| 0.0.2 | 2026-10-17 | [#41](https://github.com/Orbit-Labs-AI/orbit-tools/pull/41) | `split-explorer-v0.0.2` | Agent rules for the whole vault in `.split-explorer` |
| 0.0.1 | 2026-10-17 | [#40](https://github.com/Orbit-Labs-AI/orbit-tools/pull/40) | `split-explorer-v0.0.1` | First version: Human and Agent sections, sorted by property or rule, with items dragged between them |

## Unreleased — 2026-11-09: logs by tag, unified view, Move to… and the top-level guardrail (0.1.0-dev.4)

### Scope

Development build 0.1.0-dev.4 of Orbit Collab (commit 9ea304b): logs and agent docs named by front matter tags, a per-device unified view, **Move to…**, a guardrail that keeps top-level folders with the maintainers, drag and drop decided by the plugin, and folder-by-folder listing instead of whole-tree sorts.

### Decisions

- **Tags first, lines as the fallback.** `tagKindOf` reads `tags` or `tag` (a list or text split at commas and spaces, `#` and case ignored; a child tag counts) and names `orbit/log` a `record` and `orbit/agent` an `audit`. The classifier asks it before the kind lines (`readTagKind`, cached per note in `tagKinds`), so the API kinds, the history type `fold` and API version 3 stay. A note whose tags decide is not offered **Set as …** / **No longer …**: only its tags change it. The interface says 日志 / Agent 文档 (Logs / Agent docs); the command IDs `show-records` and `show-audits` stay.
- **The unified view changes classes only.** `setUnified` saves `split-explorer-unified` in local storage and `applyUnified` toggles `split-explorer-unified` on `body` and `split-explorer-unified-hidden` on the tab groups that hold only the middle or Agent pane, whose dividers are hidden too, so a drag there cannot store a hidden pane's height as zero. No leaf closes and no tab group resizes, so the serialized layout that Orbit Sync captures stays the same. `paintTopSwitch` puts the switch after the top tab group's headers again after every layout change, since Obsidian rebuilds that row. It is offered only in Panes with the split on (`canUnify`).
- **The plugin decides drops.** Capturing `dragover`, `dragenter` and `drop` on the explorer container runs before Obsidian's handlers; `dropDecision` names the target (folder row, file row's folder, the pane's top-level folder on the empty area, the vault root only in the unified view), sets the drag manager's action and hover element, and opens a closed folder after `HOVER_OPEN_MS` (700 ms). A refused drop shows no highlight. Every drop goes through `runDrop` inside `exclusive`, so it is one history entry. **Move to…** uses the same path through a `FuzzySuggestModal` (`folderPicker`).
- **Maintainers from the vault.** `loadMaintainers` reads `maintainers` from `<Tools>/obsidian/sync.json` (`Tools` first, else `tools` in any case; Orbit Sync's default `yhyfhgs` when the key is missing), else Orbit Sync's team settings; with neither, nothing is guarded. The login comes from Identity (`getActor()`, else `identity.get`); an unknown login counts as a member. `guardMenu` disables Obsidian's own rename, delete, copy and move entries for a top-level folder; the plugin's own entries are marked `splitExplorerOwn`.
- **Folder by folder.** Vault events mark the folders they touch, which are listed again once per frame (`list.events`); tag and property changes wait `RELIST_MS` (120 ms, at most a second, `list.items`). A full refresh runs only for settings, rule edits and language changes. Pane folder lists are cached per classification generation, and the 2-second interval is gone. Relinking after a move reads cached text, skips notes without relative links and yields every `YIELD_MS` (12 ms).
- **Renames.** A folder's contents report their renames right after the folder's; `carriedRename` skips them, since the folder's rename already carried their lines and its history entry covers them. A rename that only changes the case changes no rule line and writes no history, because every device that receives it through Git would otherwise write both.
- **Diagnostics.** `report` pushes to `app.orbitDiagnostics` (version 1) when it exists; `timed` reports operations of `SLOW_MS` (100 ms) or more. Paths, counts and timings only.

### Measured

Isolated Obsidian 1.15, 163 folders and 913 notes: 200 note creations 699 → 411 ms; moving a folder of 300 files 417 → 149 ms (main-thread script 85 → 15 ms); load and first render 283 → 270 ms; no full sort during a real drop and its undo.

### Open

- The guardrail covers the lists and Obsidian's menus; scripts, agents and Git are guarded only by Orbit Sync's protected paths on members' devices.
- When a member moves a folder or another file that is not a note between sections, the rule line goes to `.split-explorer` by default. If the team's `protection.json` protects that file, Orbit Sync on a member's device keeps the change aside and restores the team's version; for members such rule changes would then better default to **This device only**.

## Unreleased — 2026-11-09: records and audits in place

### Request

`yhyfhgs` found the records and audit views too jarring: switching should keep the earlier per-folder way as well as a global toggle, should not expand everything, should update incrementally instead of refreshing the list, and should keep the reader's place, so that the switch can be followed.

### Decisions

- **In place, not a view of its own.** A pane's button now adds its kind to the ordinary items (`modes[pane] = {record, audit}`, independent); 29c6039's "only this kind, open the path" and its fold restoring are gone.
- **Per folder.** The folder an item is folded into is the parent of the outermost item on its path that is not an ordinary item (`homeOf`, Feature 6's rule). A folder's menu toggles `<kind>:<folder>` in `split-explorer-reveals` (local storage), which follows folder renames. The buttons apply on top of it.
- **Incremental.** `refreshFolders` re-lists only the root and the folders that hold the kind (`vc.sort()`, or the root's `vChildren.setChildren`), invalidates them in `infinityScroll` and calls `compute()` once, then scrolls so the first visible row keeps its offset. No folder's collapsed state changes, and no full sort runs. Hiding by CSS alone would break the virtual list's heights.
- **Quieter rows.** `markKind` adds `split-explorer-record` / `split-explorer-audit` to rows listed in place: faint text and a dot after the name, no height change.

### Open

- Not checked in Obsidian: the scroll anchoring and the virtual tree after a partial re-list.

## Unreleased — 2026-11-09: three panes and newest first

### Request

After the lead session's isolated check of the single list, `yhyfhgs` rejected it the same day: it shows only one kind of folder at a time. In their words, the eight top-level folders split 3+5: the three are the upper tier, the five the middle tier, and Agent the lower tier, a division of the whole sidebar rather than one set of buttons switching everything in sync. Each tier should have only one row: folder sub-views on the left, action buttons on the right, with the five native buttons simplified. Meeting times, and every other file involving time, should be listed newest first.

### Decisions

- **Three explorer leaves, not one list.** Files stays the upper pane; the middle pane is a new view type `split-explorer-middle`, built like the Agent view from the core explorer's creator, and the Agent view is the lower pane. A distinct type (plus `splitPane` in `getState`) lets saved layouts and Orbit Sync's `layout.json` carry the panes like any leaf: applying a layout recreates them by type, so no duplicate arises from the plugin, and a missing or doubled pane is put right by `ensurePanes` one second after a `layout-change` (debounced), after whoever applied the layout has checked it. The middle pane exists only while it has folders, so a vault without groups keeps two panes.
- **One row per pane.** The row sits before Obsidian's nav header; the header's native buttons are hidden by a style on the pane (`split-explorer-pane`), and the actions call the explorer's own methods (`onCreateNewNoteClick`, `onCreateNewFolderClick`, `setSortOrder`, `tree.setCollapseAll`, `onToggleAutoReveal`, read in Obsidian 1.15.0's `app.js`). New note and New folder go through `headerClick`, so `createAbstractFile` puts them in the pane's folder as before. The panes' tab groups get `split-explorer-pane-group`, which hides their tab header only while the group holds that one leaf. The row never wraps; icons may shrink.
- **Independent scopes.** Scopes are per pane (`split-explorer-scopes`: `{upper, middle}`; `''` lists all of the pane's folders). Without a saved value a pane shows its first folder. The overview of the upper pane also lists files at the vault root, so they stay reachable: there is no whole Human list in this layout.
- **Groups to panes.** The `switcher` text keeps its format: the first group is the upper pane's, the rest and every unnamed top-level Human folder the middle pane's. Empty text puts everything in the upper pane.
- **Modes per pane.** Each pane has its own records or audit view and folder openings (`modes[pane]`, `restoreFolds` per view); the Agent pane has no buttons and lists every kind, so Agent records stay reachable. In Two lists both lists keep their own modes and native buttons.
- **Newest first.** `newestFirst` reorders the explorer's sorted items in `getSortedFolderItems`: among folders, and among files, the items whose (base) names begin with `YYYY-MM-DD`, `YYYYMMDD` or `YYYY-MM` followed by the end, a space, a hyphen or an underscore are put in descending date order into the slots dated items held, so folders stay first and other names keep Obsidian's order. A month alone sorts after the days of that month. It applies in every pane and list, also with the split off, and is a team setting.
- **Layout values.** `panes` replaces `switch`; a saved `switch` is read as `panes`. `lists` stays because its code paths are separate and cheap.

### Open

- Not checked in Obsidian: the three panes, hidden tab headers, the row's fit at 260–300 px, the More menu and the panes' repair after Orbit Sync applies a team layout.
- A member device that applies a `layout.json` with the middle pane before it has this build shows that leaf as "plugin no longer active" until the build arrives; the maintainer should install the build before capturing a layout with three panes.

## Unreleased — 2026-11-09: Orbit Split View, switch views, record and audit views (single list replaced the same day)

The single list with one switcher described here was replaced by three panes the same day (above); the rest stands.

### Request

Later on 2026-11-09 `yhyfhgs` asked for the plugin to be renamed Orbit Split View as part of the Orbit collaboration suite, and for three changes. The top-level folders 公司, 团队, 知识库 and 指南 should form one level at the top, each with an icon like the Agent robot, centered, switching the folder list with one click so that first-level folders stop piling up; in 团队 the member's own folders should show by default, through Orbit Identity. The five functions 产品与研发, 市场与增长, 商务与销售, 品牌与设计 and 其他职能 form the second level, five icons side by side, "the core part". Iteration records and version logs must stay hideable, but the morning's design (clicking beside a folder, with rows jumping) was not elegant enough: two buttons after the five buttons of the New note row should switch to a records view and an AI audit and research view. Finally the view had too many layers (an Agent icon, then buttons, then the Agent label); the split should be lean and show the folder structure.

### Decisions

- **One list, a switcher.** The default layout `switch` drops the Agent leaf and the labels: Files gets one icon row above Obsidian's nav header, and the Agent icon shows the Agent section in the same list (`viewSection` answers Agent for it). Two chrome rows remain: the switcher and Obsidian's buttons. The old layout stays as `layout: lists`, because the code paths already existed and members may prefer it; it costs a `layout` check in a few places.
- **A folder as the list's root.** Obsidian 1.15.0's `sort()` calls `vc.sort()` for every folder item and then `getSortedFolderItems(root)` for the tree's root, and `vChildren.setChildren` re-parents items to the owner. Returning the chosen folder's items for the root, and nothing for the folder itself, therefore lists them at the root level without the folder's row and without indentation, using only the method that was already wrapped. Leaving the view sorts again and Obsidian re-parents them back.
- **Configuration as text.** `switcher` holds `folder = icon` lines with blank lines between groups, parsed by `parseSwitcher`; it is a team setting like every key but `author` and `history`. Unlisted top-level Human folders always get icons in a last group so nothing is unreachable, and an empty text means one group. Icons use `setIcon`; an icon that draws nothing falls back to `folder`. The defaults stay empty because the plugin also works outside TeamHub; the README and the settings show the Orbit Labs examples.
- **The member's folders.** Bindings are read from `orbit-member-folder.json` (core `member-folders.js`, `{schema, login, token, kind}`) anywhere below the member root, plus folder names ending in `(@login)`, which covers today's `团队/成员与分工/` and `团队/进展汇报/周报/` and a future `团队/<alias> (@<login>)/`. They open once each time the member root is chosen (and once at start or when Orbit Identity loads), so the member can still close them.
- **Scope per device.** What the switcher shows is in local storage (`split-explorer-scope`), like open folders. Turning the split off in Switch views is per device too (`split-explorer-split-off`), as closing the Agent tab was.
- **Agent leaves from shared layouts.** Orbit Sync's team layout may still contain the Agent leaf. In Switch views the plugin closes Agent leaves at start and, after a `layout-change`, one second later (debounced), so that a layout apply can verify its result first; a maintainer device then captures a layout without it.
- **Records and audits as modes.** A mode (`null`, `record`, `audit`) filters every list: `Classifier.masksOf` keeps, for each folder, the sections it holds ordinary items, records and audits for, and `visible(item, section, mode)` lists a folder that leads to an item of that kind. The mode lives in memory, not in storage: a list that opens in a records view after a restart would look empty. Nothing is drawn into rows, so nothing jumps.
- **One ordered list of kind lines.** `record:` and `audit:` lines are parsed together (`parseKindRules`); the last line that matches an item at its own level decides, whichever prefix it has, and `!` of either prefix makes the item ordinary. Without a match an item takes its folder's kind. This keeps "the later line wins" true for both kinds and lets `record: !` lines from the morning keep their meaning. Released builds (0.0.7 and before) and the morning's build skip nothing but read `audit: …` as an anchored or name pattern that starts with `audit: `, which no vault path matches, so they list everything as before.
- **History.** Marks are still entries of type `fold` (`record`: set or unset; `as: "audit"` for audits), so entries written by the morning's build stay readable and undoable; the morning's build describes an audit entry as a record entry. The history format stays version 1.
- **API version 3** adds `kindOf(path)`; `isRecord(path)` is unchanged.
- **Reveal.** A reveal switches the mode to the item's (`modeFor`) and the switcher to its top-level folder or Agent (`scopeTo`); while the whole Human list shows, a Human item is revealed there without switching, since it is already listed. Root-level files reveal in the whole Human list.

### Open

- Checked offline only; the switcher, the re-parenting of a folder's items and the member folders have not been seen in Obsidian yet. Obsidian 1.14 was not looked at.
- Literal `record:` and `audit:` lines follow moves but are not pruned when the new folder already gives the same kind (`pruneLines` handles section lines only).
- Released builds do not move `audit:` lines on renames (they move `record:` lines only from the morning's build on), so a rename made on an old build leaves an `audit:` line naming the old path.

## Unreleased — 2026-11-09: records fold away (replaced the same day)

The folding UI below was replaced the same day by the record and audit views above; the record lines, `isRecord` and the `fold` history type remain.

### Request

On 2026-11-09 `yhyfhgs` reported that development and research produce many AI-written documents meant for people and many iteration records, such as change logs, and that their number grows quickly, so splitting the sidebar into Human and Agent is no longer enough. Iteration records and similar content should be hidden in some way while staying easy to open: they should not be expanded in the sidebar together with the other documents. They still belong to Human, not Agent.

### Decisions

- **Folded in place, not a third section.** Records stay in their folder and their section. A third list would take them away from their project and add a third value to every move, undo, restore and `api.sectionOf` answer; folding needs none of that, and a Human record stays Human everywhere.
- **Record lines in the rules file.** `record: <pattern>` and `record: !<pattern>` lines live in `.split-explorer` (or a device's rules), so the shared file, its union merge, its live reload, rename following and the history's rule changes all work for them unchanged. The pattern is an Agent rule's pattern; the last matching line wins and a folder's state is inherited. Builds before records parse these lines as patterns that match nothing. No note property: marking the existing records would have rewritten about a hundred reviewed pages, and folder names (`迭代记录/`, `change log/`) already say what a record is.
- **What a folder folds away.** Its records, and its folders whose content in that section is all records (`Classifier.mainMaskOf`, like `maskOf` for sections), so a folder that holds only records disappears with them. Inside such a folder everything is listed. The number counts files, an empty folder of records once.
- **The number lives in the folder's row.** Obsidian 1.15's explorer is a virtual tree (`vChildren`, `infinityScroll`) that measures and positions its items, so the plugin adds no rows of its own: records are appended after the folder's other items, and the switch is an element in the folder's `selfEl` with Obsidian's `tree-item-flair-outer` style, kept current from `getSortedFolderItems`, which Obsidian calls for every folder on each sort. Records are quieter through `--nav-item-color`, so hover and the active file keep Obsidian's colours; the dashed line above the first record is a background, so no row changes height.
- **Per device, like open folders.** Which folders list their records is kept in Obsidian's local storage (`split-explorer-records`), never in the vault: one member opening a folder's records must not open them for everyone. Folder renames in Obsidian carry the state along.
- **Easy to open.** A header button (only in lists that have records) and a command list every record at once. An explicit **Reveal file in navigation** opens the records of the file's folder first; opening a record from a link (auto reveal) unfolds nothing, as asked. The filter box's callback is bound when the view is built, so a prototype patch cannot see it: the plugin wraps each list's `tree.setSearchFilter` and sorts again when a filter starts or ends, so the filter finds records.
- **Menu and history.** Folding from the menu writes or removes literal `record:` lines where **Save moves in** says (`recordRulesForFold`, like `vaultRulesForMove`) and records a `fold` entry with the rule changes, so Undo works; older builds show it as a change from a newer version. The history format stays version 1. `api` becomes version 2 with `isRecord(path)`.

### Open

- Records at the vault root have no number; the header button and Reveal file list them. (Moot after the record views.)
- Checked in Obsidian 1.15.0 only; devices on 1.14 run the same explorer methods but were not checked for this change.
- After a drop, literal `record:` lines follow the moved items but are not pruned when the new folder already gives the same record state (`pruneLines` handles section lines only).

## Unreleased — 2026-10-23: a member of the Orbit suite

### Request

On 2026-10-23 `yhyfhgs` asked for Split Explorer to join the Orbit collaboration suite and adapt to it, and for dragging between the Human and Agent sections to work like normal dragging: a drop into another folder moves the items there. Dropping into Archive should rebuild each item's original folder path inside Archive, reusing existing folders; every other drop lands exactly where it is dropped; no folder may ever be created twice; every move must be undoable. Dropping a project note on the Agent section used to set `workspace: agent` and make `项目` appear in the Agent section, which was wrong.

### Decisions

- **Obsidian keeps the drag, the plugin makes the drop.** Obsidian 1.14.4's explorer registers each folder row (`attachDropHandler(folder, el)`) with its drag manager, which highlights the row (`is-being-dragged-over`), opens a closed folder after 750 ms and names the action. That works across the two lists because the drag manager is global, so the plugin no longer intercepts `dragover` at all. It intercepts only `drop`, in the capture phase, for drags that started in one of the two lists, and finds the target as Obsidian does: the innermost folder row element (`view.fileItems[*].el`) around the pointer, else the vault root. Without `fileItems`, drops are left to Obsidian. Drops within a list are made by the plugin too, so that every drop is one history entry; after a follow-up decision on 2026-10-23 they also keep the list's section, like cross-list drops (moves go exactly where they are dropped, and the item stays where the user put it). A folder dropped on its own row in the other list only changes its section.
- **Section after a move, minimal writes.** After moving, an item dropped in the other list (or into the archive) gets the drop section through the same rules as a section move: the note's own property, or the item's rule line, is set or removed only when its new folder would put it elsewhere. Descendants of a moved folder keep their own properties and rules, as the nearest level decides. Label drops and menu moves still only change the section.
- **Plans before moves.** `planDrop` turns a drop into steps (`path`, `mkdir`, `rmdir`) checked one by one against what the vault would hold after the previous steps (`traceOps`, `checkOp`), comparing paths without case as macOS and Windows do. Nothing moves onto an existing item: a taken file name gets a number as in Obsidian, a taken folder name leaves the folder where it is, and Obsidian's adapter, which also refuses existing destinations, is a second guard. Archive drops target `<archive>/<path>`: missing folders are created, an existing archived folder is merged into child by child, the emptied source is removed with a non-recursive `rmdir` that fails if anything is left, and taken names get ` (归档 YYYY-MM-DD)` and then a number.
- **Moves in the history.** Changes gain the kinds `path` (`from`, `to`, `folder`), `mkdir` and `rmdir`, recorded in the order they ran; a drop records its moves before its property and rule changes, an undo after. `planRevert` undoes each entry's changes last first, so that paths are read where they were at that point; the moves of entries that stay in effect carry older paths forward like renames, and `traceOps` maps planned paths to where items are now. A move that cannot go back (the item is gone or its old place is taken) refuses the whole undo or restore, with or without force. Folders a drop created are removed only if empty. Renames that the plugin makes itself are not recorded as `rename` entries, and their rule lines are moved in the same change, so that undo restores the rules exactly. The history format stays version 1; older versions treat these entries as not actionable.
- **Suite adaptation without dependencies.** Orbit Identity's API is read on each use (`app.plugins.plugins["orbit-identity"].api`): `preferences().language` (or its settings until that exists) sets the language, `getActor()` the history author; `orbit-identity:preferences`, `orbit-language:changed`, `orbit-identity:loaded` and `orbit-identity:changed` refresh it. Orbit Sync's `api.teamSettings("orbit-split-explorer")` says which settings the team shares and whether this device may change them; `orbit-sync:team-settings` redraws the settings. `onExternalSettingsChange()` reads `data.json` again and applies it live; it does nothing when nothing changed, so Orbit Sync and Obsidian can both call it.

### Open

- Real mouse dragging, the native highlight and the auto-expand in both lists, the Undo notice and the locked team settings have not been checked inside Obsidian; see the [test record](testing.md).
- **Rule lines follow moves (follow-up).** TeamHub's `check_vault.py` rejects `.split-explorer` lines naming paths that do not exist, so literal lines naming a moved item, or a folder merged into an archived one (`rmdir` steps carry `into`), move with it in the same change, and a moved line is removed when the folder the item landed in already gives the same section without it (for example inside `/Archive`). Undo restores the rule text exactly.

## 0.0.4 — 2026-10-22: hidden items by default and a shorter settings page

### Request

On 2026-10-20 `yhyfhgs` asked for every hidden item, a name starting with a dot, to be visible and managed by the Agent section by default, with no per-device setup, and for the settings page to be easier to read: a status card, the main switches set apart, and defaults and examples for the complex settings. Saved device data had to keep its meaning.

### Decisions

- **Shown by default, with a longer protected list.** The device setting `showHidden` (on by default, also when saved settings lack it) shows every hidden file and folder. This reverses 0.0.3's "an allow list, never everything" at the maintainer's request; the protection grows instead. `protectedPath` refuses `.git`, `.DS_Store` and `Thumbs.db` at any depth, the configured settings folder, and `.split-explorer-history` and Obsidian's `.trash` at the vault root, case-insensitively, before the show list is consulted. Turning the setting off restores 0.0.3's opt-in visibility.
- **`!` lines reach inside hidden folders.** Obsidian 1.14.4's adapter treats every path below a dot folder as hidden (its check walks all parents), so the wrapped `reconcileDeletion` also sees `.pi/node_modules/...`. A `!` line therefore hides any name it matches from the first dot name on, such as `!node_modules`: the way to keep large dependency or cache folders out. A positive line still has to match each dot name when the switch is off, as in 0.0.3.
- **A default section after the rules.** `hiddenSection` (Agent by default) places the outermost hidden item, the first name with a dot on its path, when no property or rule does; what is inside follows it like any folder's contents. The order is property, rules, hidden default, folder, Human. The default applies only to items shown by default: an item a show line names keeps that line's 0.0.3 meaning and is placed by rules and folder. That keeps saved "Show in Human" choices, which relied on the root being Human and wrote no rule, where they were. **Check an item** explains both cases.
- **Exceptions are explicit both ways.** Root folders offer Default, Show in Agent, Show in Human and Hidden. Hidden always writes a `!/path` line and a section a `/path` line, so a choice holds whichever way the switch is set; a section also moves the folder with a rule line when needed, as any move does. Default drops the folder's literal show lines and, through an ordinary recorded move, the literal rule lines naming it. A 0.0.3 Hidden choice that only removed a line cannot be told apart from no choice, so such a folder is shown after the update.
- **Unloading removes outermost items only.** Obsidian's folder deletion removes every descendant, so turning the plugin off queues one deletion per outermost hidden item rather than one per indexed file.
- **A settings page in groups of different weight.** A status card and a "Core features" group with an accent border, larger bold titles and one normal-size sentence come first; classification, hidden items, history, Git and the language follow. Complex settings show their default and two to four examples in a native `<details>` element, reusing the pattern examples. Drafts keep their explicit Save and Discard.

### Open

- Hidden trees are indexed whole, with no size limit or warning: a `node_modules` below a dot folder enters the vault until a `!` line or Hidden excludes it, and finding hidden items lists every folder on disk at startup and after each hidden-item settings change.
- Shown hidden files are visible to other plugins on the device, including files with secrets such as `.env`, unless excluded.
- These changes have not been checked inside Obsidian; see the [test record](testing.md).

## 0.0.3 — 2026-10-19

Earlier host observations below are prior-session evidence. Current offline regression tests and an isolated Obsidian 1.14.4 smoke check are recorded separately in the [test record](testing.md); current real Git-plugin synchronization and other host combinations remain unverified.

### Request

On 2026-10-18 `yhyfhgs` asked for three additions: to see hidden folders in Obsidian, such as the folders whose names start with a dot; to save the current Human and Agent split together with a history of its changes, so that changes can be rolled back, in records that the Git plugin can sync; and a more detailed settings page that is easy to understand and to operate. Folder moves previously stored only in per-device `data.json` cannot reach other devices when that settings file stays out of Git.

### Decisions

- **Hidden items enter the vault through the adapter.** Obsidian's file system adapter treats every path with a name starting with a dot as deleted: `listRecursiveChild` and `reconcileFile` call `reconcileDeletion` for them, and nothing else filters them (checked in Obsidian 1.14.4: the vault, the explorer's `onCreate` and `getSortedFolderItems` take whatever the adapter reports). The plugin wraps `reconcileDeletion` on the adapter instance: for a hidden path the settings list, it calls `reconcileFileInternal` instead, which indexes the file or the folder and lists its contents; a path gone from disk still goes through the original deletion. Obsidian's own scans and watchers then keep shown items current, so new hidden folders inside shown ones and changes on disk arrive without a scan of the plugin's own. Showing items in the vault, rather than drawing them only in the explorer, means notes in `.claude` open, link, search and move like any other; drawing would have needed file objects Obsidian does not know.
- **An allow list, never everything.** Hidden folders can be large or unsafe to index (`.git`, `.venv`, caches), so nothing is shown until the user names it. Names match at any depth and paths from the root, with `!` to hide again, the same syntax as the rules; each hidden name on a path needs a line of its own, so `.claude` does not bring `.claude/.cache` along. `.git` at any depth, Obsidian's configured settings folder and the history folder are refused case-insensitively, whatever the list says. Literal allowlist paths follow renames and moves inside Obsidian, not external filesystem moves. The list is per device because indexing costs memory and exposes notes to other plugins. Root-folder choices (**Hidden / Show in Agent / Show in Human**) update the list and, for a section, move the folder there. Turning the plugin off or hiding a folder uses the original deletion, which Obsidian reports to other plugins as deleted files.
- **Moves are saved in the vault.** Shared rules can travel through Git, provided the intended rules, notes and history files are tracked, committed and synced. Moving a folder or another file writes `.split-explorer` by default, removing lines for that exact path from device rules as well, since a device line would otherwise still win. **Save moves in → This device only** keeps 0.0.2's personal overrides. **Share this device's rules** appends device lines after vault lines so they keep winning, omitting an existing line only when every item's section stays unchanged.
- **A history per device and month.** Each change is one JSON line in `.split-explorer-history/<YYYY-MM>-<device>.jsonl`. Separate monthly journals for random device IDs reduce conflicts; they do not eliminate them, and copied device identities can write the same journal. The ID lives in Obsidian's local storage, with an optional display name in settings, rather than publishing a hostname. Entries record before/after vault rule text, device rule lines and note properties as `{ key, value }` or `null` for absence. Recorded Obsidian renames let older entries find their paths.
- **Undo and restore share a planner.** Undo works newest first. It restores rule text exactly when unchanged since the entry; otherwise an ordered reverse patch uses unambiguous surrounding lines to preserve later non-overlapping edits. It never appends removed rules at an arbitrary position: order determines precedence. Ambiguous or overlapping changes are skipped and reported. A note is undone only when its current property matches the recorded post-change key and value exactly, including casing and absence, not just its classified section. Later Obsidian renames carry paths and rule texts forward. Explicit **Restore** can replace later edits within the recorded scope; it previews reversing an entry and subsequent recorded changes. Undo and restore are recorded too; an undone undo is a redo.
- **Snapshots record observation, not an exhaustive vault inventory.** A saved split stores both rule lists, the configured property name and an entry for every indexed note with available metadata on the saving device, explicitly `null` for a known absent section property. Unavailable metadata is omitted rather than mistaken for absence. Restore touches only recorded/observed paths, following recorded renames, and device rules only on the saving device. New notes and notes unindexed at capture time (including hidden notes visible only on another device) keep their properties; restored rules may still affect their inherited sections. Legacy sparse snapshots restore only explicitly listed paths, never interpreting omitted paths as absent properties. An initial snapshot is saved before the first recorded change, subject to successful persistence.
- **Records from other devices are untrusted data.** A device can undo another device's vault rules and note changes, never that device's local rules. Malformed, incomplete or newer-format records are not actionable; restore cannot cross them. Changes outside Split Explorer are not journaled, avoiding duplicate records after pulls. Git can preserve them only if users commit them.
- **Property names are not migrated.** The configured property name is local to the device; changing it does not rename or copy existing note properties. Devices sharing the split need the same property name. A snapshot with a different property name is blocked rather than applied to the wrong property; undo also checks property compatibility.
- **The Git plugin is nudged, not driven.** Dotfile writes do not produce the vault edits that normally start the Git plugin's "commit after file edits stop" timer. After writing rules/history, Split Explorer calls `autoCommitDebouncer` when available and requests a status refresh; it never commits, pulls or pushes, nor enables automatic sync. This does not force ignored files into Git or guarantee inclusion of untracked files, even with interval-based commits. Verify `.split-explorer`, `.split-explorer-history/` and actual note/journal paths with the [README's ignore, status and tracking checks](../README.md#sharing-through-git). A rules conflict temporarily uses both sides; **Keep both sides** removes markers, and an optional `.split-explorer merge=union` attribute asks Git to do the same. The resulting order still needs review because the last matching rule wins.
- **Settings in groups, textareas as drafts.** Obsidian's `SettingGroup` groups sections, notes, folders and other files, hidden folders, history and Git. **Check an item** explains a path with its rule source and line number. Vault-rules, device-rules and hidden-items textareas require explicit **Save** / **Discard draft**, with no delayed autosave. Drafts survive redraws and incoming Git updates. Saving rules or hidden-item selections checks the draft's original list against the current list and rejects a stale edit; discarding reloads current values. Failed rule/settings writes leave the draft available.
- **Persistence can fail partway through.** Failed note, rule, settings or journal writes report errors rather than advertising a saved operation. Successful note/rule writes may remain when a later history append fails; the user must fix the error and save a new restore point. There is no atomic transaction across those files. Queued settings snapshots contain earlier optimistic edits, so a failed predecessor invalidates the dependent queue; fresh edits can be retried against the durable state after it drains.

### Problems found while testing

- Obsidian's front matter writer turns a flow list such as `tags: [a]` into a block list when it adds the property, so moving such a note and back does not restore its bytes exactly. This has been so since 0.0.1; the property itself is restored exactly.
- The history listed redoing a change as "Undid: Undid: …"; it now reads "Redid: …". Entries already undone offered **Undo** again, which could only report that nothing changed; they now offer **Restore…** only.
- The hidden folder settings offered the history folder itself; it is now never shown.
- Obsidian 1.14 opens the settings in a window of its own, and the latest changes sat too close to the groups around them, because a wrapper broke Obsidian's spacing between groups; the wrapper now restores it.

### Open

- Undo cannot follow renames made outside Obsidian, and finds a note moved outside Obsidian only by its old path.
- The history grows without limit; old monthly files can be deleted by hand.

## 0.0.2 — 2026-10-17

### Request

While planning the team vault's Agent and Human split on 2026-10-17, `yhyfhgs` asked for the split to look the same for every member: version 0.0.2 with a vault-level rules file, released and installed on the maintainer's machine. The team vault keeps plugin `data.json` files out of Git, so 0.0.1's rules stayed on each device and members saw only the `AGENTS.md` files in Agent.

### Decisions

- **A dotfile at the vault root.** `.split-explorer` sits beside `.gitignore`, where tools keep vault-wide configuration. It travels with Git and stays out of the lists it classifies, because Obsidian hides files whose names start with a dot. A visible note would also reach Obsidian Sync users, but would show up among the notes.
- **The vault's rules first, the device's after.** With the last-match-wins rule of `.gitignore`, a device's own line overrides the vault's at the same level, so a member can adjust their own view without editing shared configuration.
- **Moves stay on the device.** Dragging and the context menu write device lines, now computed against the vault's rules, so that a move against a vault rule adds an override and moving back removes it. The plugin writes the vault file only from its settings box and when a path named in it is renamed in Obsidian, the same way device lines follow renames; comments, blank lines and line endings are kept, and spaces around a hand-written line no longer stop a rename.
- **Watching the file.** Obsidian leaves dotfiles out of the vault index, but its file-system adapter reports every change on disk as a `raw` vault event, which Obsidian itself uses for configuration files such as `hotkeys.json`. The plugin reloads `.split-explorer` on that event, so a Git pull applies at once, and reads it before the first sort when Obsidian starts.

### Open

- Obsidian Sync skips files whose names start with a dot; vaults synced that way rely on each device's rules.
- The settings box does not refresh while the settings page is open if the file changes on disk; reopening the page shows the new text.

## 0.0.1 — 2026-10-17

### Request

On 2026-10-17 `yhyfhgs` asked for an Obsidian plugin that separates the file explorer into two lists, one for Agent and one for Human, as the upper and lower parts of the sidebar, preferably without creating Agent and Human folders inside existing folders, which would make the structure deeper. The request came with a screenshot of a personal vault: numbered top-level folders, several of them with Iconic icons.

Later the same day, after trying the first build, `yhyfhgs` asked for the Human section on top and the Agent section below it, for folders to be movable between the two sections, and for the plugin in the team vault, so that members receive it through `collab` and turn it on themselves. The team vault carries only released, tagged plugin files, so this became the 0.0.1 release.

### Decisions

- **Human on top, Agent below, by default.** The Agent section opens below Files, at about a third of the sidebar, because most work happens in the Human section. A setting puts it above instead and moves an open section at once. The section is recreated in its new place, and the expanded folders it saved are applied again once its tree is built (see below).
- **Dragging between the lists changes the section.** Users drag folders from one list to the other expecting them to move between sections, but Obsidian would move them into the folder under the pointer, or to the vault root when dropped on empty space. A drag that starts in one section and ends anywhere in the other section therefore only changes the items' section; capturing listeners on each section run before Obsidian's own drop handlers and stop them. Drags within a list, and drags that start anywhere else (search results, bookmarks, the system file manager), are left to Obsidian.
- **Two copies of Obsidian's explorer, not a new tree.** Each section is an instance of Obsidian's own file explorer view, so sorting, the filter box, drag and drop, renaming, context menus, keyboard navigation and other plugins' file menu items keep working. A tree drawn by the plugin would have had to reimplement all of that and would still differ in small ways.
- **Files is the Human section; the Agent section is a second view of the same class under its own type.** The plugin registers `split-explorer-agent` and builds it with the core explorer's own view constructor, changing only the type, title, icon and the tree id under which expanded folders are saved (`split-explorer-agent-unfold` instead of `file-explorer-unfold`, so the sections do not overwrite each other's folds). Turning the plugin off therefore returns Files to the complete list and leaves Obsidian's usual "Plugin no longer active" tab in place of the Agent section. Neither Obsidian 1.14.4's stylesheet nor the Things theme selects the explorer by view type, so both sections look the same.
- **Filtering wraps `getSortedFolderItems`.** Every folder row asks the view for its sorted children through this method, so wrapping it hides items from a section without touching the DOM or the explorer's virtual list. The explorer's own filter box then works on top of it. Four more methods are wrapped: `onFileOpen` and `revealActiveFile` (a section neither highlights nor expands the way to the other section's files), `revealInFolder` (same, for reveals) and `afterCreate` (see below). All five were checked in Obsidian 1.14.4's source; when any is missing the plugin stays off and shows a notice. Wrappers are uninstalled so that a wrapper added later by another plugin keeps working.
- **Which section: a note's property, then rules, then the folder; Human by default.** A property was chosen for notes because it travels with the note through moves made outside Obsidian (agents move files with shell commands and Git), because agents can write it when they create notes, and because Obsidian's metadata cache already indexes it. Folders and non-note files cannot carry properties, so they follow rules in `.gitignore` syntax, which both the maintainer and the agents already know; the last matching line wins as in `.gitignore`. The nearest level decides, so a note's property beats its folder's rule and a subfolder's rule beats its parent's. `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` start in Agent because they are agent instructions in every Orbit Labs repository. Keys and values ignore case, as Obsidian treats property names.
- **Folders appear where their contents are.** A section lists a folder when something inside it belongs there, so a project folder can appear in both sections with different contents. A folder with nothing to show (empty, or holding only files Files hides) stays in its own section, so it remains reachable. Folder masks are computed once per change and cached; 5,141 items take about 1 ms to classify.
- **Moves write as little as possible.** Moving a note sets the property, or removes it when the note's folder or rules already put it in the target section, so moving it back restores the original bytes. Moving a folder or other file adds an anchored line (`/path`, or `!/path` for Human) only when the other rules and the folder would not already put it there, and replaces earlier lines for the same path. Anchoring keeps a top-level folder's line from matching folders of the same name elsewhere. Rule lines follow renames made in Obsidian.
- **A moved or new note shows in its section at once.** Obsidian re-reads front matter shortly after a write, so a moved note is kept in its new section until the property is read back (at most ten seconds). These pending moves are keyed by the file object, which keeps its identity through a rename, and writes to one note run in order, so a quick move back cannot be overtaken by the first write.
- **Items created in a section stay there.** Without this, a note created with the Agent section's **New note** button would immediately appear in Human. The `afterCreate` wrapper gives the new note its property, or the new folder a rule, before the explorer sorts it, so a new folder's inline rename starts in the section it was created from. Templater 2.25 merges a folder template's front matter into the existing front matter, so the template still applies.
- **The split is on only while an Agent section is open.** Closing the Agent tab shows everything in Files again, so no file is ever unreachable. The section opens by itself only the first time the plugin runs on a device (a flag in Obsidian's local storage), so closing it is respected; **Show Agent section** brings it back next to Files at about a third of the height.
- **Reveals go to the right section.** The core **Reveal file in navigation** command, breadcrumbs and folder bookmarks only know the first Files view. The plugin routes items that belong to Agent, and folders that appear only there, to the Agent section.
- **Iconic.** Iconic draws its icons into a single file explorer: the last one it finds. When Iconic is installed, the plugin asks Iconic's file icon manager to paint the Agent section too, watches the Agent section for new rows the way Iconic watches its own, and repaints when Iconic repaints, so changed icons appear in both. This touches three of Iconic's methods, is checked against Iconic 1.1.10, and does nothing when they are missing.
- **Desktop only, Obsidian 1.14 or newer.** The wrapped methods were checked against 1.14.4 only, and mobile sidebars do not split into stacked groups the way the desktop sidebar does.

### Problems found while testing

- Iconic sets up its explorer support only once the layout is ready, after Split Explorer has started, so at first the Agent section had no icons. A cheap check every two seconds now attaches as soon as Iconic's manager exists, which also covers Iconic being turned on later.
- A Files view that loaded before the plugin keeps calling the original `onFileOpen` from its event handler, so it kept an Agent file as its active item. Nothing showed, because the row was not in its list, but it was wrong state. `revealActiveFile` is now wrapped as well, and every file open calls `onFileOpen` again through the patch.
- The multi-select menu said "Move 1 items"; it now uses the singular.
- The rules box in the settings wrapped long paths; it now spans the full width with one rule per line in a monospace font.
- Moving the Agent section to the other side of Files lost its expanded folders. The new view loads before its list is on screen, so it applied its saved folds to an empty tree; they were still stored and are now applied again once the tree is built.

### Open

- Folders renamed or moved outside Obsidian lose their rule line. Storing folder assignments with the folder itself, for example in a small file inside it, would survive such moves but adds a file to every assigned folder.
- Not yet tried on mobile, Windows or Linux, on Obsidian versions other than 1.14.4, or with explorer plugins other than Iconic.
- Possible settings: custom section names, and folder rules shared through the vault for teams (rules are now per device where `data.json` is not synced).
