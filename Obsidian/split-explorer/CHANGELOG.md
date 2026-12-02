# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Orbit Split View (Split Explorer before 0.1.0), newest first. A routine release raises only the last version number; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines).

## Unreleased

Split Explorer becomes **Orbit Split View**: three panes instead of a pile of top-level folders, one row each, and records and AI audits in views of their own (toward Orbit Collab 0.1.0; the changes below are part of its development builds, the newest being 0.1.0-dev.12). Development build 0.1.0-dev.4 adds logs and agent docs by tag, a unified view, **Move to…**, a guardrail for top-level folders and drag and drop that the plugin decides.

### Development build 0.1.0-dev.12

#### Changed

- The middle and Agent panes are created only when you turn the split on, run Show Agent section, change the layout or the switcher in this device's settings, or on a new device's first start; with the Agent pane closed the split is off and Files lists everything, and with the middle pane closed the upper pane lists every switcher folder.
- A team settings change that arrives by sync (layout, switcher, Agent list position) no longer rebuilds this device's panes; the team layout or your own action does. The one exception is a new device's first session. Orbit Sync applies the team's settings after its trust check, which can end after the first-run set-up ran at idle; when they reach a device without settings of its own later in that session, the set-up adds the panes they ask for, once, unless you closed the Agent pane. A new member's middle pane therefore appears without a restart.

#### Fixed

- Split View no longer changes the stored heights of the sidebar panes: folding the Agent pane, turning the split back on or editing the switcher leaves the team layout as it is, and while the Agent pane is folded the divider above it is hidden.
- Renaming a folder right after a sync, or during an Orbit Sync cycle, moves its rules and hidden-item lines to the new name instead of leaving them on the old one; after a sync pull fails, renames you make right away are followed at once (rules, hidden items, history) instead of being ignored for up to a minute.
- A change made in the first seconds after Obsidian starts is the one that Undo last change undoes, not an older one; a restore whose preview went stale says that the split changed after the preview instead of reporting a YAML error.
- A note's relative link no longer points at an older archived file after archiving into a folder that already holds a file of that name, and after a move a note's relative links keep pointing at the files they pointed at, even when the new folder holds another file of that name.
- When two devices make the same edit to a line of `.split-explorer`, the edits merge instead of reporting a conflict.
- The Delete key refuses a top-level folder also while the split is off, and Obsidian's own Move folder to…, Make a copy and New folder with N items are disabled for members on a top-level folder, like rename and delete.
- The 待审阅 (To review) switch shows that it is on, also to screen readers.
- The upper pane's 待审阅 button keeps its count, and still hides without Orbit Identity, after the pane's row is drawn again (when the switcher changes or the middle pane opens or closes, as on a new device); before, the count went to the replaced button and the new one showed none.
- Split View's language follows Orbit Identity's setting and switches at once; its own language row reads "Follows Orbit Identity", and command names follow the language too.
- File operations are no longer all refused while Orbit Identity is still loading its access rules, and when Identity no longer knows the account, the device stops using the previous account's maintainer rights and review counts.
- The "Team" label next to shared settings is styled.
- Member folders bound only by `orbit-member-folder.json` serve as the place for new items, and another account's folder is no longer used after switching accounts.
- The old `.split-explorer-history` moves into the store only on a maintainer's device once every device runs a build that reads the store, and unreadable lines are no longer copied.
- Protected paths are judged as Orbit Identity judges them, so a folder whose name has accented letters is recognized as protected whichever Unicode form its name is written in.

#### Improved

- Split View starts with one read of its settings, leaves the history tidy-up and the hidden-item scan until Obsidian is idle, creates no panes while Obsidian starts, and awaits two reads in `onload` instead of seven.
- The history window and the settings' Recent changes show placeholder rows at once and fill in the entries when they have loaded; Save, Resolve, Share and similar buttons in the settings respond at once, refuse a second click while working, and come back after a failure with the draft kept.
- A file change re-lists only the folders it touches, saving a note no longer re-lists every folder while the explorer sorts by name, opening files no longer redraws the pane rows, and access-rule changes no longer redraw the panes.
- Collaboration changes that leave the review records alone no longer recheck every page for 待审阅, and a count change updates only the button; a change of the team settings file is read once after 300 ms, and enabling an unrelated plugin no longer reloads the configuration.
- While Orbit Sync runs, writing rules or history no longer makes Obsidian Git refresh; on a device without Orbit Sync, Obsidian Git is still told as before.
- Path suggestions in large vaults, and Undo and Restore on long histories, are faster.
- If an Obsidian update changes an internal that Split View hooks, it falls back to Obsidian's own behaviour and records this in diagnostics instead of breaking the file list.
- The member root accepts one folder name and re-opens your folders right after a change; the panes example shows the current top-level folders.

#### For agents and developers

- `api.paneFolders()` → `{ upper, middle, agent }` of top-level folder paths, or `null` while the split is off or in the Lists layout; `sectionOf(path)` of a folder below an Agent root is Agent unless a property or rule line says otherwise. A settings change, and opening or closing the middle pane, fire `orbit-split-view:changed` and publish `settings { plugin: "orbit-split-explorer" }` on the change bus.
- A rename is a pull echo only when an `orbit-sync:pulling` in flight, or an `orbit-sync:pulled` less than 2 s ago, names its old path in `deleted` and its new path in `added`; a failed pull closes the announced pull by its `before`. Split View no longer reads `orbit-sync:changed` for renames.
- Device-local keys: `split-explorer-agent-height` is no longer written (still read for the default fold); `split-explorer-set-up` may hold `pending` during a first run; new `split-explorer-history-pruned`. Disabling or updating Split View no longer leaves a diagnostics timer; the classifier no longer adds properties to Obsidian's file objects.

### Changed

- **The explorer core is shared with Orbit Personal (0.1.0-dev.10).** The explorer core (`explorer-core.js`, the classifier, rules, hidden filters, history, disk moves, modals, settings and hooks) and its stylesheet now live once in `Obsidian/orbit-core/split-explorer/` and `Obsidian/orbit-core/styles/split-explorer.css`, byte-identical on the `orbit-collab` and `orbit-personal` branches; `src/collab/` and `src/plugin.js` adapt it to the team suite. Panes, rules, hidden files, history and settings work as before. The history now compares the size of this device's own history file before it ignores a file event for it, so a change that another tool makes to that file within 1.5 seconds of an own write reloads the history. Notes with `orbit_kind: tasks` (Orbit Personal's task list) are skipped by the link repair after a move, like the member task files.

- **Removed the broken inline filter button, fixed switch-icon menus, review badges and archive drops, and cut refresh latency 5.5x (0.1.0-dev.9).** Removed the pane toolbar's `[data-action="filter"]` button and `.split-explorer-filter` bar that passed a string to Obsidian 1.15's predicate-only `Tree.setSearchFilter` and exposed hidden `record`/`audit` files, while keeping native search predicate pass-through. Right-clicking `.split-explorer-switch` folder icons now opens `folderMenu`; single-file `orbit-reviews:changed` updates refresh the **To review** badge at once; `moveRefusal` validates the destination on `Archive/` icon drops; and per-view folder caching plus DOM row diffing cut steady-state DOM writes from 27,320 to 0 (5.5x composite refresh speedup).

- **The name.** The plugin is called Orbit Split View in its manifest, settings, commands and notices. Its ID `orbit-split-explorer`, its folder, settings, `.split-explorer`, the history and the API object stay, so installs and settings carry over.
- **Panes, the new default layout.** The left sidebar stacks three file lists, all visible at once: Files (upper pane), a second list (middle pane) and the Agent list (lower pane), the last two in tab groups without tab headers. The setting `switcher`'s first group of top-level folders is the upper pane's, the other groups and every unnamed top-level Human folder the middle pane's. Each pane has one row: its folder icons on the left, its actions on the right (New, right-click for New folder; Records and AI audits and research in the upper and middle panes; More with New folder, the sort orders, collapse or expand all and auto-reveal), in place of Obsidian's buttons. A folder icon lists that folder as the pane's root without its row or an indentation; clicking it again lists all of the pane's folders; a click in one pane never changes another. Each pane keeps its folder per device, at first its first folder. Missing panes are created and second copies closed a second after a layout change (views carry `splitPane` in their view state); first heights are about 35, 40 and 25 percent. **Layout: Two lists** keeps the earlier layout; a saved `switch` (the single list with one switcher of the first development builds) becomes Panes.
- **Records and AI audits in place.** Records and AI audits and research, and folders that hold only them, are folded away in the upper and middle panes (and in both lists in Two lists). Two buttons in each of those panes' rows, **Records** (`history`) and **AI audits and research** (`scan-search`), show that kind in place, inside folders as they are open, quieter and with a small dot; no folder opens or closes, only the folders that hold such items are listed again (their children in Obsidian's virtual tree), and the first visible row keeps its place. The buttons are independent and per pane; the Agent pane lists every kind. A folder's menu shows or folds away just that folder's records or audits (**Show the records here** / **Fold the records here away**), kept per device (local storage `split-explorer-reveals`) and across renames. The folder-row clock and count, the dashed line and the **Show all records** button of the earlier development build are gone, and so is the build that listed only records and opened every folder on the way.

- **Logs and Agent docs (0.1.0-dev.4).** Records are now called logs (日志) and AI audits and research agent docs (Agent 文档) in the view buttons, commands, menus and **Check an item**. The command IDs `show-records` and `show-audits`, the rule lines `record:` and `audit:` and the API kinds `record` and `audit` stay.
- **Drag and drop decided by the plugin (0.1.0-dev.4).** Inside the lists, items dropped on a folder row go into that folder, on a file row into its folder, and on the empty area into the pane's current top-level folder (the vault root only in the unified view; a pane that shows several folders says 「请拖到一个文件夹上」 / "Drop onto a folder"). The highlight names the real destination, a closed folder opens after 700 ms of hover, and a multi-selection moves together. A folder never moves into itself or a folder inside it (「文件夹不能移入自身或其中的文件夹」), and a drop that changes nothing says 「已在此处」 ("Already here"). Files dragged from the system are refused where they would land at the vault root. Each drop is one entry in the history, and Undo reverses it.
- **Listing folder by folder (0.1.0-dev.4).** Vault events list again only the folders they touch, once per frame, and keep the scroll position and the open folders; property and tag changes are listed together 120 ms after they stop (at most a second later). A full refresh happens only for settings, rule edits and language changes. Pane folder lists are cached, the 2-second polling timer is gone, and the link repair after a move reads from the cache and skips notes without relative links. Measured in an isolated Obsidian 1.15 vault of 163 folders and 913 notes: 200 new notes 699 → 411 ms, moving a folder of 300 files 417 → 149 ms.
- **To review shows only the waiting pages (0.1.0-dev.6).** A click on the switch replaces the pane's tree with a list of just the pages that wait for your review, in the tree's order and 30 rows at a time: each row gives the page's name, its folder in a muted second line and a chip for **Changes requested** or a later **Round n**. A click opens the page (Mod-click or a middle click in a new tab), a right-click shows its file menu, a row can be dragged into a note, and ↑, ↓ and Enter work. **Logs** and **Agent docs** do not apply meanwhile. Clicking the switch again, or a folder icon, brings the tree back exactly as it was (scroll position, open folders, the other two switches); with nothing waiting the list says so.

### Added

- **A hook for tests (0.1.0-dev.6).** Each pane's button for a new note carries `data-action="new"`, which tests and the guide's screenshots use.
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

- **Moving a note with CRLF line ends repairs only its prose links (0.1.0-dev.10).** Earlier builds did not recognize the front matter and the code fences of a note whose lines end in CRLF, so after a move they could rewrite relative links inside its front matter, its fenced code and Orbit's member task files. Such a note is now read like any other: only the links in its text are repaired, and its line ends stay as they were.

- **The emptied old history folder is removed on Obsidian 1.15 (after 0.1.0-dev.6).** After a device moved its change history from `.split-explorer-history/` into the store, removing the emptied folder failed on Obsidian 1.15 (`EISDIR`: that version refuses to remove a folder without the recursive option), so the folder stayed and the device logged "could not move the history into the store" at every start. The folder is now removed. Found while building Orbit Personal, which carries the same fix from its 0.0.1.
- **To review counts every page that waits for you (0.1.0-dev.6).** The switch counted only the logs and agent docs that the other two switches fold away, so most pages under review were missing from its number. It now counts every page in the pane's folders that waits for your review, whatever kind of page it is and wherever it lies (in closed folders, in the Agent section, at the vault root in the upper pane), exactly as Orbit Board's Reviews tab lists it: Orbit Identity's review service decides each page (archived and excluded pages wait for nobody), a revised page waits again in its next round, requested changes wait for the page's authors (or, on a page no member wrote, for the member who asked for the review), and the two panes' numbers add up to the Board's. The number follows review steps, reviewers, moves, renames, deletions, sync and changes of the folders Identity reviews within a second or two, asking Identity only about the page that changed. Without Orbit Identity the switch is hidden.
- **Folder tooltips name who is in charge, also from a folder above (0.1.0-dev.6).** A folder row's tooltip named owners only when the folder had a rule of its own. It now names the owners that Identity's effective rule gives the folder, those of a folder above marked 「继承自 \<folder>」 ("inherited from \<folder>"), with the duty, worked out when the pointer comes to the row and again after the rules change, never while the rows are drawn.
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

- **Archiving keeps the folder path.** Items dropped into the archive folder (the new **Archive folder** setting, `Archive` by default) from outside it, or archived with the new menu item **Archive (keep the folder path)**, go to `Archive/<their path>`. Existing archived folders are reused and merged into one by one, missing ones are created, an emptied source folder is removed, and a taken file name gets a space and `(归档 YYYY-MM-DD)` (in English `(archived YYYY-MM-DD)`) and then a number. Nothing is ever overwritten.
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
