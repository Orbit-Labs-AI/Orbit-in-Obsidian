# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Orbit Split View (Split Explorer before 0.1.0), newest first. A routine release raises only the last version number; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines).

## Unreleased
Split Explorer becomes **Orbit Split View**: three panes instead of a pile of top-level folders, one row each, and records and AI audits in views of their own (toward Orbit Collab 0.1.0, installed in TeamHub as development build 0.1.0-dev.4). Development build 0.1.0-dev.4 adds logs and agent docs by tag, a unified view, **Move to…**, a guardrail for top-level folders and drag and drop that the plugin decides.

### Changed

- **The name.** The plugin is called Orbit Split View in its manifest, settings, commands and notices. Its ID `orbit-split-explorer`, its folder, settings, `.split-explorer`, the history and the API object stay, so installs and settings carry over.
- **Panes, the new default layout.** The left sidebar stacks three file lists, all visible at once: Files (upper pane), a second list (middle pane) and the Agent list (lower pane), the last two in tab groups without tab headers. The setting `switcher`'s first group of top-level folders is the upper pane's, the other groups and every unnamed top-level Human folder the middle pane's. Each pane has one row: its folder icons on the left, its actions on the right (New, right-click for New folder; Records and AI audits and research in the upper and middle panes; More with New folder, the sort orders, collapse or expand all and auto-reveal), in place of Obsidian's buttons. A folder icon lists that folder as the pane's root without its row or an indentation; clicking it again lists all of the pane's folders; a click in one pane never changes another. Each pane keeps its folder per device, at first its first folder. Missing panes are created and second copies closed a second after a layout change (views carry `splitPane` in their view state); first heights are about 35, 40 and 25 percent. **Layout: Two lists** keeps the earlier layout; a saved `switch` (the single list with one switcher of the first development builds) becomes Panes.
- **Records and AI audits in place.** Records and AI audits and research, and folders that hold only them, are folded away in the upper and middle panes (and in both lists in Two lists). Two buttons in each of those panes' rows, **Records** (`history`) and **AI audits and research** (`scan-search`), show that kind in place, inside folders as they are open, quieter and with a small dot; no folder opens or closes, only the folders that hold such items are listed again (their children in Obsidian's virtual tree), and the first visible row keeps its place. The buttons are independent and per pane; the Agent pane lists every kind. A folder's menu shows or folds away just that folder's records or audits (**Show the records here** / **Fold the records here away**), kept per device (local storage `split-explorer-reveals`) and across renames. The folder-row clock and count, the dashed line and the **Show all records** button of the earlier development build are gone, and so is the build that listed only records and opened every folder on the way.

- **Logs and Agent docs (0.1.0-dev.4).** Records are now called logs (日志) and AI audits and research agent docs (Agent 文档) in the view buttons, commands, menus and **Check an item**. The command IDs `show-records` and `show-audits`, the rule lines `record:` and `audit:` and the API kinds `record` and `audit` stay.
- **Drag and drop decided by the plugin (0.1.0-dev.4).** Inside the lists, items dropped on a folder row go into that folder, on a file row into its folder, and on the empty area into the pane's current top-level folder (the vault root only in the unified view; a pane that shows several folders says 「请拖到一个文件夹上」 / "Drop onto a folder"). The highlight names the real destination, a closed folder opens after 700 ms of hover, and a multi-selection moves together. A folder never moves into itself or a folder inside it (「文件夹不能移入自身或其中的文件夹」), and a drop that changes nothing says 「已在此处」 ("Already here"). Files dragged from the system are refused where they would land at the vault root. Each drop is one entry in the history, and Undo reverses it.
- **Listing folder by folder (0.1.0-dev.4).** Vault events list again only the folders they touch, once per frame, and keep the scroll position and the open folders; property and tag changes are listed together 120 ms after they stop (at most a second later). A full refresh happens only for settings, rule edits and language changes. Pane folder lists are cached, the 2-second polling timer is gone, and the link repair after a move reads from the cache and skips notes without relative links. Measured in an isolated Obsidian 1.15 vault of 163 folders and 913 notes: 200 new notes 699 → 411 ms, moving a folder of 300 files 417 → 149 ms.

### Added

- **To review (0.1.0-dev.5).** A third switch in the upper and middle panes' rows, left of **Logs**, lists in place the logs and agent docs that wait for you as Orbit Board's Reviews tab counts them (agent pages with `status: review` whose reviewers name you while pending or revised, or whose `Author` names you while changes are requested), opening the folders on the way and closing them again; it shows how many wait in the pane and is dimmed when none does. Command **Show the pages waiting for my review** (`show-review`).
- **Owners and permissions (0.1.0-dev.5).** With Orbit Identity's folder rules, every create, move, rename and delete check asks Identity first: an enforced refusal says **@… is in charge here; please contact @…**, a rule that only reminds lets the change go on with one notice. Menus offer **Owners and permissions…** and, for a folder bound to a project, **Open the project workspace**; a folder with its own owners rule names them in its row's tooltip. New `workspace` and `tags` keys follow Identity's canonical property order when it offers one.
- **The Agent pane starts folded (0.1.0-dev.5).** A device that never used the robot starts with the Agent pane folded to its row; its height is remembered first, so no pane size and no shared team layout changes. Devices that folded or unfolded it before keep their choice.
- **Faster lists (0.1.0-dev.5).** Vault events for files no list shows (the store's JSON records arrive by the thousand) no longer reclassify the vault or sort anything; other creations, deletions and renames forget only what they touch. A full sort skips the folders a pane never shows, one whole-vault walk replaces two, and each file open runs the reveal once.
- **A smaller history, in the store (0.1.0-dev.5).** With the Orbit collaboration store in layout 2, the history is written to `<store>/log/explorer/<YYYY-MM>/<device>.jsonl` (never listed) and read from both places; a maintainer's device moves `.split-explorer-history/` there once every device runs this build or later. Each device removes its own journals older than three months (named saved splits are kept), renames are recorded only when a kept entry names the path, saved splits leave out notes without the property, and an append no longer reads the whole journal.
- **Pane folders for other plugins.** `api.paneFolders()` returns `{ upper, middle, agent }` top-level folder paths in the Panes layout (else `null`), and the workspace event `orbit-split-view:changed` fires when the settings change; Orbit Diagrams' folder maps use both.
- **Fold the Agent pane.** The robot on the Agent pane's row is a button that folds the pane to that row and unfolds it to its earlier height; kept per device (local storage `split-explorer-agent-folded`), kept through shared layouts and the panes' repair, and the leaf stays open.
- **Hidden file types** (team setting `hiddenExtensions`, extensions without the dot, empty by default): files of those types are not listed in any pane or list, for example `json` for Orbit Collab's `orbit-member-folder.json` in vaults that show all file types. Search, the quick switcher and links are unchanged.
- **Newest first** (team setting `newestFirst`, on): among folders and among files, names that begin with a date (YYYY-MM-DD, YYYYMMDD or YYYY-MM) are listed newest first in every pane and list, such as meeting notes and iteration records; other names keep Obsidian's order.
- **The panes' folders** (team setting `switcher`): one `folder = icon` per line with a Lucide icon, a blank line between groups; the first group is the upper pane's. Missing folders are skipped, unknown icons show as `folder`, and unlisted top-level Human folders follow in the middle pane, so nothing becomes unreachable; empty means every top-level Human folder in the upper pane and no middle pane.
- **Your own folders.** Choosing the member root (team setting `memberRoot`, `团队` by default), in whichever pane lists it, opens the folders that Orbit Collab binds to the member's GitHub login from Orbit Identity (`orbit-member-folder.json`) or that are named `<alias> (@<login>)`, and closes the other members'.
- **Icons are drop targets.** A folder icon moves dropped items into that folder like its row, with history and Undo.
- **Reveal and create follow the panes.** Reveal file in navigation, breadcrumbs and bookmarks reveal the item in the pane that lists it, switching that pane to the item's top-level folder (unless it lists all of its folders) and to its records or audit view; New creates in the pane's folder when no folder was clicked.
- **Audit lines.** `audit: <pattern>` and `audit: !<pattern>` work like record lines; the last matching line of either kind decides, and `!` makes an item ordinary. Builds before them read these lines as patterns that match nothing.
- **Menu, commands and API.** **Set as record**, **Set as AI audit and research** and their removals write or remove a line where **Save moves in** says, as undoable history entries of type `fold` (`as: "audit"` for audits). The commands **Show records** and **Show AI audits and research** replace **Show or fold away all records**. `api.kindOf(path)` returns `"record"`, `"audit"` or `null`; `api.isRecord(path)` stays; `api.version` is 3.
- **Logs and agent docs by tag (0.1.0-dev.4).** A note is a log when its front matter `tags` (or `tag`) holds `orbit/log`, and an agent doc when it holds `orbit/agent`: as a list or as text separated by commas or spaces, with or without `#`, in any case; child tags such as `orbit/log/weekly` count, inline tags do not. Tags win over `record:` and `audit:` lines, which stay for untagged pages and whole folders. **Check an item** says when a tag decides; **Set as …** and **No longer …** are not offered for such notes, since only their tags change them.
- **Unified view (0.1.0-dev.4).** A switch in the left sidebar's top tab row, right after Files, Search and Bookmarks (tooltip 「切换为统一视图」 / "Unified view" and 「切换为分栏视图」 / "Split view"), turns the three panes into one classic tree of every top-level folder (Human, Agent and Archive) in Files, at full height; drag and drop then works across top-level folders. The command **Switch between the split view and the unified view** (`toggle-unified-view`) does the same. It is offered in the Panes layout while the split is on, kept per device (local storage `split-explorer-unified`) through reloads and layout changes, and changes only CSS classes: the stored pane heights and the shared layout stay as they were.
- **Move to… (0.1.0-dev.4).** **Move to…** (「移动到…」, 「把 N 项移动到…」) in the menus of files, folders and multi-selections, and the command **Move the current file to…** (`move-to-folder`), open a fuzzy picker of every folder, top-level folders first, with full paths; the vault root is offered only to maintainers. A move goes the way of a drop: links update, a move into the archive keeps the folder path, and it is one entry that Undo reverses.
- **Top-level folders for maintainers only (0.1.0-dev.4).** Only the team's maintainers create, rename, move, copy or delete a top-level folder, or put items at the vault root, through the lists, in both views: drops, **Move to…**, **Archive**, New note and New folder at the root, renaming (menu and F2), the Delete key and Obsidian's own rename, delete, copy and move menu items. The maintainers come from `maintainers` in `Tools/obsidian/sync.json` (or `tools/obsidian/sync.json`; `yhyfhgs` when the file names none), else from Orbit Sync's team settings; a vault with neither has no guard. The login comes from Orbit Identity, and a member whose login is not known yet counts as a member. Members see 「一级文件夹由维护者管理，请联系 @yhyfhgs」 ("Top-level folders are managed by the maintainers; please contact @yhyfhgs"), with the team's maintainers named.
- **Diagnostics (0.1.0-dev.4).** While Orbit Collab provides the suite's diagnostics (`app.orbitDiagnostics`), failed moves, link repairs and listings and unreadable maintainer lists are reported, and so are drops, view switches and listings that take 100 ms or more; never note text.
- **Protected paths for members (0.1.0-dev.4).** Split View reads `<Tools>/obsidian/protection.json` (the file Orbit Sync uses; reloaded when it changes, a missing or invalid file protects nothing). Members cannot move, rename, delete or archive items into or out of protected paths in either view: drops, folder icons, **Move to…** (protected folders are not offered), **Archive**, renaming in place and the Delete key. They see 「这里由维护者管理，请联系 @…」 ("This place is managed by the maintainers; please contact @…"). Maintainers are not affected.

### Fixed

- **New items land where you work (0.1.0-dev.5).** Each pane keeps one folder for new items: the folder of the row last clicked, right-clicked or moved to with the keyboard there (a file's row counts as its folder), kept when the file opens and when another pane takes the focus, following renames and dropped when the folder goes, the pane shows another top-level folder or its empty area is right-clicked. **New note** and **New folder** create there, also from the empty area's menu, which used the vault root; without such a folder a pane that shows several top-level folders, and the Agent pane, offer their folders in a picker instead of Obsidian's default location or the vault root. File rows get **New note here** and **New folder here**.
- **Obsidian's own commands and other plugins follow the pane (0.1.0-dev.5).** **New note** (Mod+N), the **New folder** command, **New folder with the selected items**, Templater, new canvases and bases create in the focused pane's folder and give the item that pane's section; the new folder's rename starts in the pane that lists it. With the focus in a note, Obsidian's location for new notes stays. A member's new item never lands at the vault root or in a protected path: it goes to the upper pane's folder, else the member's own folder, else it is refused with the reason.
- **No rule lines that Orbit Sync undoes (0.1.0-dev.5).** On a member's device where `.split-explorer` is protected or the team shares the rules, moving a folder or another file that is not a note to the other section, marking one as a log or agent doc, creating a folder that would need a rule line and following renames no longer write rule lines that Orbit Sync reverted; the member is told why and nothing is recorded. **Set as log / agent doc** and **No longer …** now add or remove the `orbit/log` or `orbit/agent` tag of a note on every device.
- **Members until the maintainers are known (0.1.0-dev.5).** While the maintainer list is still being read, the device counts as a member instead of a maintainer; a vault without a team stays unguarded.
- **Folders that hold only hidden files (0.1.0-dev.5).** A folder whose files are all of hidden types (such as the store's month folders of JSON records) is no longer listed as an empty folder; a really empty folder still is.
- **One row per pane after a layout is applied again (0.1.0-dev.4 incremental build).** Applying a layout (Orbit Sync's team layout at startup, **Apply team layout**, or any `workspace.changeLayout`) builds the sidebar's tab groups anew. The middle and Agent panes then showed Obsidian's tab header above their own row, and in the folded Agent pane that header covered the robot, so the pane could not be unfolded. Every layout change now hides the header of the panes' tab groups again.
- **No second set of panes after an update (0.1.0-dev.4).** When the plugin was reloaded (an update through Orbit Sync, or turned off and on), Obsidian reopened the middle and Agent panes a moment after the plugin had already created new ones, so the sidebar showed two of each with squeezed heights. A reloaded plugin now waits up to 1.5 s for the panes to come back and keeps their heights; a copy that still appears is closed by the repair two seconds later.
- **A folder rename is one history entry (0.1.0-dev.4).** Renaming a folder recorded an entry for each item inside it; now only the folder's entry is written, which already covers its contents.
- **Case-only renames (0.1.0-dev.4).** A rename that only changes the letter case (`memory` → `Memory`) no longer rewrites `.split-explorer` or writes history, so the devices that receive it through Git stay quiet.
- **The store in either spelling (0.1.0-dev.4).** `Collaboration/` counts as the Agent section like `collaboration/`: the store root matches without regard to case.
- **No re-sort after a drop (0.1.0-dev.4).** A drop no longer sorts every list again when no rule changed.

## 0.0.7 — 2026-10-29
Split Explorer keeps the Orbit collaboration store in the Agent section.

- **The Orbit store is agent data.** The collaboration store folders, `Agent/collaboration` and `collaboration`, always appear in the Agent section, whatever the rules say, so the store keeps its place when the team moves it to the vault root.

## 0.0.6 — 2026-10-26
Round 6 ("Bug Fix 3"): drags between the Human and Agent sections keep links working, never land at the vault root by accident and never leave redundant properties behind.

### Fixed

- **Moved notes keep their own links.** After a drop, undo or restore, a moved note's relative Markdown links and embeds that no longer resolve from its new folder point at their targets again, also inside moved folders and for targets moved in the same drop. Only links that worked before the move and fail after it change, in their own `<…>` or `%20` style; the repair is not a history entry. It changes prose only: front matter, code (fenced, indented, inline), `$$` math and HTML comments stay as written, and Orbit-managed member task and board notes are left to Board.
- **Drops on the other list's empty area only change the section** (as on its label) instead of moving the items to the vault root; a notice offers Undo, and a notice says so when it fails. The empty area of the item's own list still means the vault root, as in Obsidian.
- **No redundant `workspace` properties.** A moved note, also one inside a moved folder, loses a `workspace` property that only repeats what its new place gives, in the same history entry, so Undo restores it. A needed `workspace` property is written at its place in the suite's property order instead of at the end.
- **New folder and New note create where you are.** In a section they create in the folder you last clicked there within the last five minutes (never inside the archive folder; New folder also falls back to the open file's folder), not at the vault root, and the Agent section no longer writes a root rule line for a new folder.
- **Quick drops wait instead of failing.** A drop, undo or restore made while the previous one is still moving waits for it; each drop stays one undoable entry.

### Added

- `api.sectionOf(path)` (`plugin.api`, version 1): `"human"`, `"agent"` or `null`, so other suite plugins (Identity's contributors) follow the sections.

## 0.0.5 — 2026-10-23
Split Explorer joins the Orbit collaboration suite: dragging works like normal dragging, archiving keeps folder paths and every drop can be undone.

### Added

- **Archiving keeps the folder path.** Items dropped into the archive folder (the new **Archive folder** setting, `Archive` by default) from outside it, or archived with the new menu item **Archive (keep the folder path)**, go to `Archive/<their path>`. Existing archived folders are reused and merged into one by one, missing ones are created, an emptied source folder is removed, and a taken file name gets ` (归档 YYYY-MM-DD)` (in English ` (archived YYYY-MM-DD)`) and then a number. Nothing is ever overwritten.
- **Every drop is one undoable change.** The history records the files and folders a drop moved, created or removed together with its property and rule changes. **Undo** moves the items back, removes the folders the drop created when they are empty and restores properties and rules; it refuses, and moves nothing, when an item is gone or its old place is taken. A notice after a drop between the lists or into the archive offers **Undo**.
- **Suite adaptation.** With Orbit Identity running, the language follows its setting live and the history names changes by the member's GitHub login. With Orbit Sync sharing the plugin's settings, the settings page marks team settings with **Team**, says who manages them and locks them on members' devices; team settings received from Orbit Sync apply at once (`onExternalSettingsChange`). Without the other Orbit plugins nothing changes.

### Changed

- **Dragging between the lists moves items into the folder under the pointer.** A drop on a folder row moves the items into that folder on disk (with links updated), a drop on a file row into its folder and a drop on the empty part of a list to the vault root; the items then belong to the section they were dropped in, writing a property or rule line only when their new folder would put them elsewhere. Dropping on a section label still changes only the section. Before, a drop anywhere in the other list only changed the section, so a note from `项目` dropped into the Agent list made `项目` appear in both lists.
- **Native drag feedback.** Obsidian's own highlight on the folder under the pointer and its opening of a folder after a short hover now work in both lists; the highlight of the whole list is gone.
- **No duplicate folders.** A dropped folder whose name is taken in the target folder stays where it is, with a notice.
- **Drops keep the list's section, within a list too.** An item dropped into a folder of the other section stays in the list it was dropped in (a property or rule line is written only when needed). A folder dropped on its own row in the other list changes only its section.
- **Archive paths reuse the spelling of existing folders.** When an archived folder exists with different letter case (`Archive/projects` for `Projects/…`), archived items go into it under its own spelling, so no second folder that differs only in case appears; new folders keep the item's spelling.
- **Rule lines follow moves.** Literal lines in this vault's and this device's rules that name a moved item, or a folder merged into the archive, move with it, and are removed when the new folder already gives the same section (for example inside `/Archive`), so no line names a path that is gone. Undo restores them exactly.

## 0.0.4 — 2026-10-22

Hidden items shown in the Agent section by default, a clearer settings page, and Simplified Chinese by default.

### Added

- **Hidden items are shown by default, in the Agent section.** The new core setting **Show hidden items** is on by default on every device, including devices that already have saved settings. Every file and folder whose name starts with a dot is listed, at any depth and with what it contains, in the section chosen beside the switch (**In Agent** by default, or **In Human**) unless a property or rule places it; what is inside a hidden folder follows that folder. **Check an item** names this reason. Turn the switch off to show only the hidden items you choose, as before.

### Changed

- **Simplified Chinese by default.** The interface defaults to Simplified Chinese, with an explicit English / Follow Obsidian language preference. Chinese section labels, commands, settings and explanations consistently use 人工 and 智能体; stored section values and rules stay unchanged. Restart to refresh command names.
- **More paths are never shown.** Besides `.git`, Obsidian's settings folder and `.split-explorer-history`, Split Explorer now always hides Obsidian's `.trash` folder at the vault root, `.DS_Store` files and `Thumbs.db` files inside hidden folders, and the settings say why.
- **Hidden-item settings became exceptions.** Each hidden folder at the vault root offers **Default**, **Show in Agent**, **Show in Human** or **Hidden**. **Hidden items to show** became **Hidden item patterns**: lines without `!` show items even with the switch off, and `!` lines now also hide what they match inside hidden folders, for example `!node_modules`. Choosing **Hidden** always writes a `!` line.
- **A clearer settings page.** A status card shows whether the split is on, where the Agent section is, how many files each section lists and how many hidden items are shown. The **Core features** follow as highlighted cards, each with one sentence on what turning it on or off does; then **Classification**, **Hidden items**, **History** and **Git**, with the language at the end. Complex settings show their default, an explanation and examples to unfold.

### Notes

- **What to check after updating.** Saved lines keep their meaning: `!` lines still hide, and other lines still show their items and place them by rules and folder. A folder set back to **Hidden** in 0.0.3 kept no line, so it is shown now; choose **Hidden** again.
- Hide large or private hidden folders and files, such as `node_modules`, `.venv`, `.cache` or `.env`, with a `!` line or **Hidden**: everything shown is indexed by Obsidian and visible to other plugins on that device.

## 0.0.3 — 2026-10-19

Hidden folders, a split that travels with the vault, and a history that can be undone.

### Added

- **Hidden folders.** Obsidian leaves out files and folders whose names start with a dot. **Settings → Split Explorer → Hidden folders** lists those at the vault root, such as `.claude` or `.github`, and shows the ones you choose in the Agent or Human section; names and paths in a list reach folders at any depth. Shown folders are listed, opened and sorted like any other, on this device only. `.git`, Obsidian's settings folder and the history are protected case-insensitively and never shown; literal allowlist paths follow Obsidian renames. Turning the plugin off hides everything again.
- **A change history with undo and restore.** While enabled, moves, saved rules edits, undos and restores are recorded in `.split-explorer-history/` at the vault root. Separate random per-device monthly journals reduce Git conflicts, but copied device identities can still conflict. **Undo** reverts one change with safety checks; **Restore** previews a return to before a recorded change; **Save the current split** keeps a restore point, and an initial snapshot precedes the first recorded change. The history window, the settings and the new commands **Undo the last section change**, **Show the history of section changes** and **Save the current split** offer them.
- **Settings that explain themselves.** The settings page is grouped into sections, notes, folders and other files, hidden folders, history and Git, with a status line, a **Split the file explorer** switch, pattern examples, the latest changes, and **Check an item**, which says which property or rule line places a file or folder.
- **Sharing a device's rules.** **Share this device's rules** moves the rule lines that only this device has into `.split-explorer`.
- **Working with the Git plugin.** Split Explorer's writes nudge the Git plugin's "commit after file edits stop" timer when available; dotfiles do not trigger it on their own. This does not enable automatic sync or guarantee that ignored/untracked files are included. A button adds `.split-explorer merge=union` to `.gitattributes`, so that Git merges two devices' rule changes line by line. A Git merge conflict in `.split-explorer` is reported, the lines from both sides apply until it is resolved, and **Keep both sides** removes the markers; review the resulting rule order.

### Changed

- **Moves are saved in the vault.** Moving a folder or a file that is not a note now writes its rule line to `.split-explorer`, so the split can travel with the vault through Git. **Save moves in → This device only** keeps the behaviour of 0.0.2. A `.split-explorer` that a move creates starts with a comment line that says what the file is.
- **Explicit textarea drafts.** Vault rules, device rules and hidden items now use **Save** / **Discard draft**, without delayed autosave. Drafts survive redraws and Git updates; saving stale rules or hidden-item selections is refused if the underlying list changed. Failed rule/settings writes retain the draft and report an error instead of claiming it was saved. Queued settings snapshots depending on a failed earlier edit are rejected too, preventing accidental persistence of a failed move's rule removal.
- **Safer history actions.** Undo checks the exact post-change property key/value (or absence) and uses ordered rule reverse patches to preserve later non-overlapping edits; ambiguous overlap is skipped. Malformed, incomplete or newer-format records are not actionable, and restore cannot cross them. Unreadable journals block history actions instead of being treated as complete. Undo and restore require recording to be enabled.
- **Snapshots cover observed notes only.** Indexed notes with available metadata have entries, with explicit `null` for known absence; notes with unavailable metadata are omitted rather than treated as having no property. Snapshot restores touch only recorded paths: new notes and notes not indexed at capture time, including different hidden-folder visibility, keep their properties. Legacy sparse snapshots restore only explicitly listed paths; restored rules may still change inherited sections.

### Notes

- Rule lines that 0.0.1 and 0.0.2 saved on a device stay on that device until **Share this device's rules** moves them to the vault.
- Changing the **Property** setting does not migrate existing notes. Use the same property name on every device; a snapshot with a different property name cannot be restored under the current setting.
- Failed writes are not advertised as saved. If a note/rule write succeeds but its history append fails, the change may remain without an undo record; fix the error and save a new restore point.
- Verify that `.split-explorer`, `.split-explorer-history/` and the notes you want to share are tracked and not unintentionally ignored; the [Git guide](README.md#sharing-through-git) provides `git check-ignore -v -- .split-explorer .split-explorer-history/` and status checks.
- Obsidian Sync skips files and folders whose names start with a dot, so it carries neither `.split-explorer` nor the history.

## 0.0.2 — 2026-10-17

Agent rules that the whole vault shares.

### Added

- **Rules for the whole vault.** A `.split-explorer` file at the vault root holds Agent rules for everyone who has the vault, for example through Git. Its rules apply before each device's own, so a device's line still wins. Edit it in **Settings → Split Explorer → Agent rules for this vault**, or with any editor or agent; changes on disk, such as a Git pull, apply at once.

### Changed

- The settings show two rule boxes: the vault's rules and this device's rules (until now simply "Agent rules").
- Renaming or moving a folder or file in Obsidian also updates the lines that name it in `.split-explorer`, keeping comments, blank lines and line endings.
- Moving an item against a vault rule adds a line to this device's rules that overrides it; moving it back removes that line again.

### Notes

- Obsidian Sync skips files whose names start with a dot, so it does not carry `.split-explorer`.

## 0.0.1 — 2026-10-17

The first version.

### Added

- **Two sections, no new folders.** The Files list becomes the Human section, with an Agent section below it (or above it, as a setting chooses). Both show the vault's real folders; each lists only the files that belong to it, with the folders needed to reach them.
- **Notes sorted by a property.** A note with `workspace: agent` or `workspace: human` goes to that section. Agents can set the property themselves when they write notes.
- **Folders and other files sorted by rules.** Agent rules in the settings use `.gitignore` patterns; `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` start in Agent. Anything without a property or rule follows its folder, and everything else is Human.
- **Moving between sections.** Drag files, folders or a selection from one list into the other, right-click and choose **Move to Agent section** or **Move to Human section**, drop items on a section's label, or use the commands. Nothing moves on disk. Notes and folders created from a section stay in it.
- **Works with Iconic.** Custom file and folder icons from the Iconic plugin also appear in the Agent section.
