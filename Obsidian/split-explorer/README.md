# Orbit Split View

English | [简体中文](README.zh-CN.md) · [Product guide](../../docs/human/en-US/orbit-collab/navigation-and-content.md) · [Agent specifications](../../docs/agent/orbit-collab/README.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D1.14%20desktop-7C3AED?logo=obsidian&logoColor=white)](#requirements)

**One vault, three panes: two tiers of your team's folders and one for your agents, each one row high, and no extra folders.**

Orbit Split View (formerly Split Explorer; plugin ID `orbit-split-explorer`) is an Obsidian plugin for vaults that people share with AI agents, and part of the Team edition of Orbit in Obsidian. It splits the file explorer into a **Human** and an **Agent** section. By default the left sidebar shows three panes at once: the upper and middle panes each list their own top-level Human folders, chosen with one horizontally scrollable row of fixed 26 px folder icons, and the lower pane lists the Agent section; the **Two lists** layout keeps Agent in a list of its own below Files instead. Both sections show the vault's real folders; each lists only the files that belong to it, together with the folders that lead to them. Nothing is moved and no "Agent" or "Human" folders are created, so the folder structure stays as deep as it was. Hidden items such as `.claude` are shown too, in the Agent section by default; rules and a history for undo and restore live in files you can share through Git. The plugin is bundled from `src/` by `Obsidian/orbit-collab-core/build.mjs` with standalone `orbit-core-styles` CSS layers, so it works either inside the Team edition or on its own.

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Panes](#panes)
- [Unified view](#unified-view)
- [Moving and top-level folders](#moving-and-top-level-folders)
- [Logs and Agent docs](#logs-and-agent-docs)
- [Hidden items](#hidden-items)
- [History, undo and restore](#history-undo-and-restore)
- [Sharing through Git](#sharing-through-git)
- [Settings and commands](#settings-and-commands)
- [Data and privacy](#data-and-privacy)
- [Development and tests](#development-and-tests)
- [Limitations](#limitations)
- [Uninstalling](#uninstalling)

## What it does

- **Three tiers instead of a pile of folders.** The upper pane holds one group of top-level folders (for example 公司, 团队 and 知识与指南), the middle pane the next (for example 产品与研发, 市场与增长, 商务与销售, 品牌与设计 and 其他职能), the lower pane Agent. Each pane has one row: its folder icons on the left, its actions on the right. A click lists only that folder in its pane, as the pane's root, without touching the other panes; a second click lists all of the pane's folders. In the member root, 团队 by default, your own folders open and the other members' close. See [Panes](#panes).
- **Tool files out of sight.** **Hidden file types**, for example `json`, keeps files of those types out of every pane and list; search and links still reach them.
- **Newest first.** Folders and files whose names begin with a date, such as meeting notes `2026-11-07.md` or iteration records `2026-10-29-Feature 2.md`, are listed newest first.
- **Two sections, the same folders.** A note about a project can sit in the Human section while its agent instructions sit in the Agent section, both under the same project folder. A folder appears in each section that has something inside it; an empty folder stays in the section it belongs to.
- **Notes say where they belong.** A note with the property `workspace: agent` goes to the Agent section, `workspace: human` to the Human section. Agents can set the property themselves when they write notes, and any tool that reads front matter sees it.
- **Rules for folders and other files.** Agent rules, written like `.gitignore`, send whole folders, file types or names to the Agent section; a line starting with `!` sends them back. The vault keeps its shared rules in a `.split-explorer` file, and each device can add rules of its own. `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` start in Agent.
- **Dragging works as in Obsidian.** Drop files, folders or a selection on a folder in the list, or on a folder's icon in a pane's row, and they move into that folder on disk; dropped in the other section, they also belong to that section afterwards. Drop them on the Agent pane's empty area (in Two lists, on a section's **Agent** or **Human** label), or right-click and choose **Move to Agent section** or **Move to Human section**, to change only their section. **Move to…** picks any folder from a list. Notes and folders created from a section's buttons or menus stay in that section.
- **One tree when you need it.** A switch next to Files, Search and Bookmarks shows the whole vault in one classic tree on this device, without changing the shared layout; see [Unified view](#unified-view).
- **Top-level folders stay put.** In a team vault only the maintainers create, rename, move or delete top-level folders or put items at the vault root; see [Moving and top-level folders](#moving-and-top-level-folders).
- **Archiving keeps the folder path.** Items dropped into the archive folder (`Archive` by default), or archived from their menu, go to `Archive/<their path>`, reusing archived folders that are already there. No folder is ever created twice.
- **Logs and Agent docs, one click away.** Iteration records, change logs, daily summaries (logs) and agent research, audits and analyses (Agent docs) keep their section and their folder, but the list folds them away. Two buttons in a pane's row, **Logs** and **Agent docs**, show them in place, inside the folders as you have them open, and a folder's menu shows just that folder's. A note's tag `orbit/log` or `orbit/agent` names it; lines such as `record: Changelog/` and `audit: AI Audits/` in `.split-explorer` name untagged pages and whole folders, and right-click → **Set as log** or **Set as agent doc** writes one.
- **Every drop can be undone.** Each drop, archive and section change is one entry in the history; Undo moves the items back, removes the folders it created and restores properties and rules, or refuses when that is no longer safe.
- **Hidden items, in Agent by default.** Files and folders whose names start with a dot, such as `.claude`, `.agents` or `.github`, are listed in the Agent section without any setup. Each device can turn this off, choose Human instead or make exceptions; Git data, Obsidian's settings and trash, the history and system files always stay hidden.
- **Undo with safety checks.** While enabled, a history records moves and saved rules edits. Undo one change, preview going back to before it, or restore a split you saved, subject to the safeguards below.
- **Made for Git.** The rules and the history are plain files you can track and sync through Git, with optional Git-plugin integration.
- **Settings that explain themselves.** A status card and the core switches come first, then the classification, hidden-item, history and Git settings; complex settings show their default and examples to unfold. **Check an item** tells for any file or folder which property, rule line or default places it.
- **The rest of the explorer keeps working.** The list is Obsidian's own file explorer, with its sorting (via right-click **Pane options**), drag and drop, renaming and context menus — including Obsidian's full folder menu (such as Orbit Projects **Open project workspace** and **Bind GitHub repository…**) on both folder rows and folder switcher icons. **Reveal file in navigation**, breadcrumbs and folder bookmarks switch to the view that lists the item (its top-level folder or Agent, and its records or audit view), and the open file is highlighted only where it is listed.
- **Fits your vault.** Theme styles apply to both sections, icons from the [Iconic](https://github.com/gfxholo/iconic) plugin appear in both, and the plugin defaults to Simplified Chinese. Settings offer English or Follow Obsidian; Chinese labels, commands and settings use 人工 and 智能体, without changing stored `human`/`agent` values.

### Which section an item is in

1. A note's own property (`workspace: agent` or `workspace: human`; the property name can be changed, and case does not matter).
2. Otherwise the Agent rules that match the item itself: first the vault's rules, then this device's. When several lines match, the last one wins, so a device's own line beats the vault's.
3. Otherwise, for a hidden item shown by default, the section chosen next to **Show hidden items**: Agent unless you change it. This applies to the outermost item whose name starts with a dot, such as `.claude` or `Projects/App/.vscode`; what is inside it follows it like the contents of any folder. A hidden item that a line under **Hidden items** lists follows its folder instead, as in 0.0.3.
4. Otherwise the section of the folder it is in, and so on up to the vault root, where everything is Human.

The nearest level decides: a note's property beats a rule for its folder, and a rule for a subfolder beats one for its parent. **Settings → Orbit Split View → Check an item** tells for any path which of these decides it. [Record and audit lines](#logs-and-agent-docs) never change an item's section.

The **Property** name is a per-device setting. Changing it does not migrate existing notes or rename their properties; use the same property name on every device sharing the split.

### Agent rules

One pattern per line, matched without regard to case:

| Pattern | Matches |
| --- | --- |
| `AGENTS.md` | Every item named `AGENTS.md`, at any depth (no slash: a name) |
| `*.prompt.md` | Every name ending in `.prompt.md` |
| `/00-System` | The folder `00-System` at the vault root, and everything in it (a slash: a path from the root) |
| `Projects/*/Specs` | `Specs` one level below any folder in `Projects`; `*` stays within one folder |
| `Projects/**/Specs` | `Specs` at any depth below `Projects`; `**` crosses folders |
| `Logs/` | Folders named `Logs`, at any depth; a trailing slash limits a pattern to folders |
| `!/00-System/Templates` | Sends that folder back to Human, overriding `/00-System` above it |
| `# note` | A comment |

### Rules for the whole vault

A `.split-explorer` file at the vault root holds rules for everyone who has the vault, for example everyone who clones it from Git. It uses the same patterns, one per line:

```text
# Orbit Split View: Agent rules for this vault, written as in .gitignore
/00-System
!/00-System/Templates
```

- Edit it in **Settings → Orbit Split View → Agent rules for this vault** and press **Save**, or use any editor or agent; Obsidian hides files whose names start with a dot. The plugin notices changes on disk, such as a Git pull, at once. Settings textareas keep drafts until you choose **Save** or **Discard draft**; see [Settings and commands](#settings-and-commands).
- Moving a folder or a file that is not a note writes the file, unless **Save moves in** is set to **This device only**: the move removes the lines that name exactly that item, in this vault's rules and in this device's, and adds one to this vault's rules only when the other rules and the item's folder would not already put it where you moved it. If a pattern on this device still overrides it, this device gets a line as well. A file that a move creates starts with the comment line shown above.
- The plugin also writes the file when you save that box, when you rename or move a folder or file named in it inside Obsidian, so that the line follows, and when you undo or restore a change. Comments, blank lines and line endings are kept.

## Requirements

- Obsidian 1.14 or newer on desktop, with the core **Files** plugin turned on. The 0.0.3 hidden-folder, history and settings smoke checks used Obsidian 1.14.4 on macOS in an isolated synthetic vault; 0.0.4 was not checked in Obsidian. See the [test record](docs/testing.md).
- Optional: the [Git plugin](https://github.com/Vinzent03/obsidian-git) (Obsidian Git), to commit and sync the rules and the history from inside Obsidian. Prior-session checks used version 2.41.1.

## Installation

Build from the repository root and copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/orbit-split-explorer/`, or let the script do it:

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools
node Obsidian/orbit-collab-core/build.mjs
./Obsidian/split-explorer/install.sh /path/to/vault
```

Then, in Obsidian, open **Settings → Community plugins**, reload the list of installed plugins (or restart Obsidian) and turn on **Orbit Split View**. The middle and Agent panes open below Files, at about 40 and 25 percent of the sidebar's height; drag the dividers to resize them, and Obsidian keeps your heights. With **Layout: Two lists**, the Agent section opens below Files instead, at about a third of the sidebar's height; drag the divider to resize it, or put it above Files in the settings. Updating works the same way; the script never touches the vault's `data.json`. Restart Obsidian, or turn the plugin off and on, to load a new version.

## Usage

- **Drag items to a folder.** Drop files, folders or a selection on a folder row to move them into that folder on disk, on a file row to move them into that file's folder, or on the empty part of their own list to move them into the pane's current top-level folder (a list that shows several top-level folders asks you to drop onto a folder; only the [unified view](#unified-view) moves items to the vault root, and only for maintainers). Dropped on the empty part of the *other* list, they only change section, as on its label: nothing moves on disk, and a notice offers Undo. The highlight names the folder the items will go to, a closed folder opens after 700 ms of hover, and links to the moved items are updated. Wherever they are dropped, the items afterwards belong to the section of the list they were dropped in, also within one list: a note's property or an item's rule line is set or removed only when the folder it landed in would put it elsewhere. A folder dropped on its own row in the other list (folders can appear in both) only changes its section. Rule lines naming moved items follow them, and are removed when the new folder already gives the same section, for example inside `/Archive`; likewise a moved note's `workspace` property, also inside a moved folder, is removed when it only repeats what the new place gives. A moved note's own relative Markdown links (`[text](path)` and embeds) that no longer resolve from its new folder are pointed at their targets again, keeping their `<…>` or `%20` style; Obsidian updates the links that point at moved items. Drops made while the previous one is still moving wait their turn instead of being refused, and each is its own history entry. A file whose name is taken in the target folder gets a number, as in Obsidian (`Note 1.md`); a folder whose name is taken stays where it is, so no second folder of that name appears.
- **Change only the section.** Drop items on the empty area of the other section's pane (in Two lists, on the other list's **Agent** or **Human** label), or right-click → **Move to Agent section** / **Move to Human section**: nothing moves on disk. With several items selected, the menu offers to move those that are not already there. A command does the same for the open file.
- **Archive.** Drop items from outside the archive folder (**Archive folder**, `Archive` by default) on it or on any folder inside it, or right-click → **Archive (keep the folder path)**. Each item goes to `Archive/<its current path>`: `Projects/App/Notes.md` to `Archive/Projects/App/Notes.md`. Archived folders that already exist are reused, missing ones are created, and a folder that is already archived takes the dropped folder's contents one by one, after which the emptied folder is removed (it stays, with a notice, while it still holds files Obsidian does not list, such as `.DS_Store`). A file name that is taken gets the date, `Notes (归档 2026-10-23).md` (in English, `archived`), then a number. Archived items belong to the archive's section. Items already in the archive move exactly where they are dropped.
- **What moving changes.** Moving a note sets its property, or removes it when the note's folder already puts it in the target section. Moving a folder, an image or any other file that is not a note adds a line such as `/Projects/Specs` (or `!/Projects/Specs` for Human) to this vault's `.split-explorer`, or to this device's rules when **Save moves in** says so, and removes it when it is no longer needed. Rule lines, the device's and the vault's, follow renames and moves made inside Obsidian.
- **Create where you work.** Each pane remembers one folder for new items: the folder of the row you last clicked, right-clicked or moved to with the keyboard there (a file's row counts as its folder). Opening the file or working in another pane does not change it; it follows a rename, and it is dropped when the folder is deleted or leaves the pane, when the pane shows another top-level folder, and when you right-click the pane's empty area. **New note** and **New folder** (the **New** button in the row, right-click it for a folder, or right-click the pane header row or empty area for **Pane options**) create there. Without such a folder, a pane that shows one top-level folder creates in it; a pane that shows several, and the Agent pane, open a picker of that pane's folders. A folder's menu creates in that folder, and a file's menu has **New note here** and **New folder here**. Obsidian's own commands and other plugins (**New note**, Mod+N, the **New folder** command, **New folder with the selected items**, Templater, new canvases and bases) create in the same folder while a pane has the focus; with the focus in a note, Obsidian's location for new notes stays. Whatever creates it, the new item belongs to the pane's section and is shown there. A note created this way gets its property right away; with Templater's folder templates, the template is still applied and the property is kept.
- **Have agents file their notes.** Ask your agents, for example in `AGENTS.md`, to start the notes they write for themselves with:

  ```yaml
  ---
  workspace: agent
  ---
  ```

- **The Orbit store stays in Agent.** The Team edition of Orbit in Obsidian's store folders, `Agent/collaboration` and `collaboration` (where Orbit Collab 0.0.6 moves it; `Collaboration` in any letter case counts too), are always listed in the Agent section, whatever the rules say; items inside follow them unless their own property or rule places them elsewhere.
- **Undo a change.** Run **Undo the last section change**, or open the history; see [History, undo and restore](#history-undo-and-restore).
- **Turn the split off.** Turn off **Split the file explorer** in the settings (in Two lists, or close the Agent section's tab): the middle and Agent panes close and Files lists everything again, with Obsidian's own buttons. The same switch, or the command **Show Agent section**, brings it back.

Every drop in either list is made by Orbit Split View and recorded as one change, so **Undo** reverses it: the items move back to where they were (following later renames), the folders the drop created are removed if they are empty, and properties and rule lines are restored. If something has since taken an item's old place, or an item is gone, Undo moves nothing and says which items changed. Drags that start outside the two lists, such as search results, bookmarks, tabs or files from the system's file manager, are left to Obsidian, and so are drags from the lists into a note, which insert a link.

## Panes

A vault for a team soon has many top-level folders, and a list that shows all of them buries the one you work in. With **Layout: Panes**, the default, the left sidebar stacks three file lists that are all visible at once: the upper pane is Files, the middle pane and the Agent pane are further lists below it, in tab groups of their own whose tab headers are hidden.

- **Three tiers.** The upper and middle panes list Human items, each from its own top-level folders; the lower pane lists the Agent section. Each pane shows exactly one row above its list.
- **The row.** On the left, the pane's folder icons sit in a horizontally scrollable strip of fixed `26 px` targets (the Agent pane shows a small robot mark): scrolling the mouse wheel over the strip moves horizontally, and when icons overflow a narrow sidebar, left/right chevron steppers, edge fade masks, and a `+N` hidden-count badge appear instead of shrinking the icons. Each icon names its folder in a tooltip, the chosen one looks like an active tab, and right-clicking a folder icon opens Obsidian's full folder menu for that folder (including **Orbit Projects** actions). On the right, the compact action buttons replace Obsidian's header toolbar: **New** (a click makes a new note in the pane's folder, a right-click offers **New folder**), **To review**, **Logs** and **Agent docs** (upper and middle panes; see [Logs and Agent docs](#logs-and-agent-docs)). Right-clicking the pane header row or empty list area opens **Pane options** (**New folder**, the sort orders, **Collapse all**, **Expand all** and **Auto-reveal current file**).
- **Heights and folds.** Each pane keeps the height you give it, on this device and for your GitHub account, to the pixel: after a restart, after a pane is opened again, and when Orbit Sync brings or merges a team layout. Drag the line between two panes, or press Tab until the line has the focus and use the arrow keys (16 px a step, with Shift 96 px), Page Up and Page Down (96 px) or Home and End (as far as it goes); a screen reader hears both heights. The mark at the start of a pane's row (the robot on the Agent pane's) is a button that folds the pane down to its row: the nearest open pane below it, or else above it, takes the space, and no other line moves. Click it again, or run **Fold or unfold the upper pane**, **Fold or unfold the middle pane** or **Fold or unfold the Agent pane**, to unfold the pane to the height it had, also after a drag elsewhere while it was folded. From 0.1.0-dev.19 the mark is hidden, in its place and still focusable, until the pointer nears the left end of the pane's row or the mark has keyboard focus; on a folded pane and on touch devices it always shows. Folding changes no stored height, and Split View writes neither heights nor folds into the vault. A device that has never folded a pane starts with the Agent pane folded.
- **A folder icon** lists that top-level folder's Human items as the pane's root: its own row is gone and its contents are not indented. Click it again to list all of the pane's folders as top-level rows (the upper pane then also lists the files at the vault root). Each pane keeps its own choice per device, at first its first folder; a click in one pane never changes another.
- **Which folders.** **Settings → Orbit Split View → Folders of the panes** takes one `folder = icon` per line, with a [Lucide](https://lucide.dev/icons/) icon name, and a blank line between groups. The first group is the upper pane's; the other groups, and every top-level Human folder the setting does not name (with the icon `folder`), are the middle pane's, so nothing becomes unreachable. Folders that do not exist are skipped and an unknown icon shows as `folder`. Empty, the default, puts every top-level Human folder in the upper pane, and there is no middle pane. For the Orbit Labs vault today and as planned:

  ```text
  团队 = users
  知识库 = library
  指南 = compass

  项目 = folder-kanban
  ```

  ```text
  公司 = building-2
  团队 = users
  知识与指南 = library

  产品与研发 = code
  市场与增长 = trending-up
  商务与销售 = handshake
  品牌与设计 = palette
  其他职能 = briefcase
  ```

- **Your own folders.** Choosing the **Member root** (`团队` by default), in whichever pane lists it, opens the folders of the member that Orbit Identity names and closes the other members'. A member's folders are those Orbit in Obsidian Team bound to the GitHub login (an `orbit-member-folder.json` with that `login`, as in `团队/成员与分工/<alias> (@<login>)/` and `团队/进展汇报/周报/<alias> (@<login>)/`) and folders named `<alias> (@<login>)`, also directly in the member root. This happens each time the folder is chosen; afterwards the folders open and close as you click them.
- **Icons are drop targets.** Items dropped on a folder icon move into that folder, exactly as on its row: with the section, history and Undo.
- **Reveal and create.** **Reveal file in navigation**, breadcrumbs and bookmarks reveal the item in the pane that lists it, switching that pane to the item's top-level folder unless it lists all of its folders; the other panes stay as they are. New items go to the pane's folder when no folder was clicked.
- **The panes stay put.** The middle and Agent panes are created only when you turn the split on, change the layout or the switcher in this device's settings, run **Show Agent section**, or once on a new device's first start, when Obsidian is idle; never at startup, never on a layout change and never from a setting that arrives by sync (layout, switcher, Agent list position), which the team layout or your own action applies instead. The one exception is a new device's first session: when the team's settings reach a device without settings of its own after that set-up (Orbit Sync applies them after its trust check), the set-up adds the panes they ask for, once, unless you closed the Agent pane, so the middle pane appears without a restart. With the Agent pane closed the split is off and Files lists everything; with the middle pane closed the upper pane lists every switcher folder. The panes' views record their tier as `splitPane` in their view state, and panes it creates get first heights of about 35, 40 and 25 percent. The middle pane exists only while it has folders.
- **Newest first.** In every pane and list, among folders and among files, names that begin with a date (`YYYY-MM-DD`, `YYYYMMDD` or `YYYY-MM`, then the end, a space, a hyphen or an underscore) are listed newest first, in the places dated names held; folders stay before files and other names keep Obsidian's order. Turn **Newest first** off in the settings for Obsidian's order.
- **Two lists.** **Layout: Two lists** brings back the earlier layout: Agent in its own list below or above Files, with **Human** and **Agent** labels and Obsidian's own buttons (plus the Logs and Agent docs buttons), and no middle pane.

## Unified view

Sometimes you want the whole vault in one tree, for example to move a folder from one tier to another. A switch in the left sidebar's top tab row, right after **Files**, **Search** and **Bookmarks**, does that on this device (tooltip **Unified view**; while it is on, **Split view**, and its icon is accented):

- **One tree.** Files lists every top-level folder, Human, Agent and Archive, at full height, as Obsidian's classic file explorer does. The middle and Agent panes are hidden, not closed.
- **Move anywhere.** Drag and drop works across top-level folders, and the list's empty area is the vault root (for maintainers; see [Moving and top-level folders](#moving-and-top-level-folders)).
- **Per device.** The choice is kept on this device (local storage `split-explorer-unified`) through reloads and layout changes. Switching changes only how the sidebar is drawn: the panes' stored heights and the layout that Orbit Sync shares with the team stay as they were.
- **When.** The switch is offered in the Panes layout while the split is on. The command **Switch between the split view and the unified view** does the same.

## Moving and top-level folders

- **Move to…** Right-click a file, a folder or a selection and choose **Move to…** (**Move {n} items to…**), or run **Move the current file to…**: a picker lists every folder with its full path, top-level folders first; type to filter. The move works like a drop: links are updated, a move into the archive keeps the folder path, and it is one change that **Undo** reverses.
- **Drops land where the highlight says.** On a folder row the items go into that folder, on a file row into its folder, and on the empty area into the pane's current top-level folder; a pane that shows several top-level folders says **Drop onto a folder**. A closed folder opens after 700 ms of hover. A folder never moves into itself or into a folder inside it, and a drop that would change nothing says **Already here**. Files dragged in from the system are refused where they would land at the vault root.
- **Top-level folders belong to the maintainers.** In a team vault only the maintainers create, rename, move, copy or delete a top-level folder, or put items at the vault root, through the lists: by dropping, **Move to…**, **Archive**, **New note** or **New folder** at the root, renaming (menu or F2), the Delete key or Obsidian's own menu items. A member's new item never lands at the vault root or in a protected path, also through Obsidian's own commands and other plugins: it goes to the upper pane's folder for new items, else to the member's own folder under the member root, else it is not created and the reason is shown. A member sees **Top-level folders are managed by the maintainers; please contact @…**, with the maintainers' names. The maintainers are the `maintainers` in `Tools/obsidian/sync.json` (or `tools/obsidian/sync.json`; `yhyfhgs` when the file names none), else those of Orbit Sync's team settings; a vault with neither has no guard. Your GitHub login comes from Orbit Identity; until it is known, and while the maintainers are being read, you count as a member. This guards the lists, not the disk: Orbit Sync's protected paths keep members' commits away from the maintainers' files.
- **Protected paths.** The same applies to the paths in the team's `Tools/obsidian/protection.json`, the file Orbit Sync uses: members cannot move, rename, delete or archive items into or out of them through the lists, and **Move to…** does not offer protected folders. A member sees **This place is managed by the maintainers; please contact @…**.
- **Folder owners and permissions.** When Orbit Identity offers the team's owners and permissions (`Tools/obsidian/access.json`), every one of these checks asks it first, and it also answers for protected paths. Where the team enforces its rules, a member who may not change a place sees **@… is in charge here; please contact @…** and nothing happens; while the rules only remind, the change goes on and one notice says who is in charge. The top-level guard stays Split View's own. A file's or folder's menu offers **Owners and permissions…**, which opens Identity's dialog; a folder bound to a project by Orbit Projects also offers **Open the project workspace**. A folder's row names who is in charge there in its tooltip: the owners that Identity's rules give the folder, also those of a folder above it, which are marked "inherited from" that folder, and its duty. Without Orbit Identity, or with an older one, the plugin keeps its own checks.

## Logs and Agent docs

Some notes are written to be kept rather than read every day: logs (iteration records, change logs, agent completion logs and daily summaries) and Agent docs (agent research, audits and analyses). They belong with their project and stay in their section, Human or Agent, but listed among the project's other pages they bury those pages. Orbit Split View gives each kind a view of its own. The code and the rule lines still call them records (`record`) and audits (`audit`):

- **`Types` first (0.1.0-dev.17).** A note whose `Types` property holds `Log` or `Changelog` is a log, one with `Research` or `Summary` an Agent doc, and one with any other type (`Guide`, `Plan`, `Design`, `Meeting`, `Report`, `Content`, `Board`, `Note`) stays in the main view, even inside a log or Agent doc folder. Without `Types`, the tags below decide.
- **Tags first.** A note whose front matter `tags` hold `orbit/log` is a log, one with `orbit/agent` an Agent doc: as a list or as text, with or without `#`, in any letter case; child tags such as `orbit/log/weekly` count too, tags in the note's text do not. Tags win over the lines below, which name untagged pages and whole folders.

  ```yaml
  ---
  tags: [orbit/log]
  ---
  ```

- **Left out of the list.** Records, audit items and folders that hold only such items are not listed, in every pane and list. Nothing else moves, so no row jumps.
- **To review.** A third switch in the upper and middle panes' rows, left of **Logs** (an inbox), counts the pages that wait for your review in that pane's folders, whatever kind of page they are and wherever they lie: in closed folders, among the logs and Agent docs, in the Agent section, at the vault root (upper pane). These are exactly the pages that Orbit Board's Reviews tab lists as waiting for you, as Orbit Identity's review service decides: an agent page (`origin: agent`) under review (`status: review`) waits for the reviewers in its `orbit_reviewers` while its review is pending or revised, also in a second or later round after a revision, and for the authors in its `Author` list while changes are requested (`orbit_review: changes-requested`), or for the member who asked for the review when no member wrote the page; an approved, archived or excluded page waits for nobody. The button shows their number (99+ at most), is dimmed when none waits and looks pressed while on. A click shows only those pages, in place of the pane's tree: one row per page with its name, its folder in a muted second line and a chip for **Changes requested** or a later **Round n**, in the order of the tree, 30 rows at a time. Click a row to open the page (Mod-click or a middle click in a new tab), right-click for the file's menu, drag it into a note to link it, or use ↑, ↓ and Enter. While the list shows, **Logs** and **Agent docs** do not apply. Click the switch again, or a folder icon, and the tree comes back exactly as it was: its scroll position, open folders and the other two switches. With nothing waiting the list says so. The count and the list follow review steps, added or removed reviewers, moves, renames and deletions, also those that Orbit Sync brings from other devices, and changes of the folders Identity reviews, within a second or two. The command **Show the pages waiting for my review** does the same for the pane used last. The switch needs Orbit Identity, which knows your GitHub login and decides the reviews; without it the switch is hidden.
- **Two buttons, in place.** **Logs** (a clock) and **Agent docs** (a magnifier) sit in the upper and middle panes' rows (in Two lists, after Obsidian's own buttons in each list). Each shows its kind in place in that pane, inside the folders as they are, quieter than the other items and with a small dot after the name; nothing opens or closes, only the folders that hold such items are listed again, and the row at the top of the list stays where it is. Click the pressed button again to fold them away the same way. The two are independent, each pane has its own, and the Agent pane lists every kind. The commands **Show logs** and **Show agent docs** do the same for the pane used last.
- **One folder at a time.** Right-click a folder that holds records or audit items and choose **Show the records here** / **Fold the records here away** (or the same for AI audits and research): only that folder's own records, and the folders that hold only records, are listed or folded away, in every list that shows the folder. Each device remembers which folders show theirs, also across renames; the buttons work on top of it.
- **Still one step away.** Search, the quick switcher, links and bookmarks open them as usual. **Reveal file in navigation**, and a note created where it would be folded away, show the records (or audits) of the folder it is folded into. While the list's filter box has text, records and audit items are listed too, so that the filter finds them.
- **Lines say what they are.** A line `record: <pattern>` in `.split-explorer` (or in this device's rules) marks records, `audit: <pattern>` marks AI audits and research, and `record: !<pattern>` or `audit: !<pattern>` makes an item ordinary again. The pattern is written like an [Agent rule](#agent-rules). **The last line that matches an item decides, whichever kind it names**: in `record: Logs/` followed by `audit: /Projects/App/Logs`, that folder holds audits. An item that no line matches takes its folder's kind, so everything inside a folder of records is a record, unless a line for an item inside says otherwise:

  | Line | Means |
  | --- | --- |
  | `record: Changelog/` | Every folder named `Changelog`, at any depth, with everything in it, is a record |
  | `record: /Daily` | The folder `Daily` at the vault root |
  | `record: *.log.md` | Every note whose name ends in `.log.md` |
  | `audit: AI 审计/` | Every folder named `AI 审计` holds AI audits and research |
  | `record: !/Projects/App/Changelog/Overview.md` | This note is an ordinary item, listed with its folder's other items |

- **From the menu.** Right-click files or folders and choose **Set as log** or **Set as agent doc**, or **No longer a log** / **No longer an agent doc**. For a note this adds or removes the type in its `Types` property (`Log` or `Research`; from 0.1.0-dev.17, which also drops the old `orbit/log` or `orbit/agent` tag), on every device; **No longer …** is offered for a note only while its tag alone makes it one. For a folder or another file, like a move, it writes or removes a line where **Save moves in** says, and the change is in the history, so it can be undone. In a team vault where `.split-explorer` is protected or the team shares the plugin's rules, a member's device writes no rule lines (Orbit Sync would undo them): for a folder or another file that is not a note, setting the kind or moving it to the other section is refused with **This place is managed by the maintainers**.
- **They keep their section.** Record and audit lines never move anything to the other section and never change a note's properties: a Human record is still Human, also for `api.sectionOf`. Lines naming a path follow renames and moves made in Obsidian, like the other rule lines.
- **Check an item** in the settings says whether an item is a log or an Agent doc and which tag or line makes it one.
- **Older builds.** Builds before records (0.0.7 and earlier) read `record:` and `audit:` lines as patterns that match nothing, so the split stays the same everywhere; they list everything. 0.1.0 development builds before audits read `audit:` lines the same way.

## Hidden items

Obsidian leaves out files and folders whose names start with a dot, and agents keep a lot there: `.claude` holds Claude Code's commands, agents and skills, `.agents` and `.codex` hold other agents' files, and `.github` holds workflows and Copilot instructions. Orbit Split View shows them in the Agent section, without any setup:

- **Show hidden items**, one of the core features in the settings, is on by default on every device. Every file and folder whose name starts with a dot, at any depth, is listed with what it contains. The choice beside the switch, **In Agent** (the default) or **In Human**, places the hidden items that no property or rule places; what is inside a hidden folder follows that folder. Turned off, only the hidden items you choose below are shown, as in 0.0.3. Without Orbit Sync the switch and the section are kept per device; where Orbit Sync shares the team settings (as in the Orbit Labs vault), every device follows the maintainers' choice. A rule line in `.split-explorer` places a hidden item the same way on every device.
- **Never shown**, whatever the settings say: `.git` at any depth, Obsidian's configured settings folder (normally `.obsidian`), `.split-explorer-history` and Obsidian's `.trash` folder at the vault root, `.DS_Store` files, and `Thumbs.db` files inside hidden folders. They hold Git data, settings, deleted files, the history and system files that other plugins must not index or change. The check ignores case: `.GIT`, for example, cannot bypass it.
- **Exceptions on this device.** **Settings → Orbit Split View → Hidden items** lists the hidden folders at the vault root. **Default** follows the switch. **Show in Agent** or **Show in Human** keeps a folder listed in that section even with the switch off, and moves it there with a rule line when needed, as any move does. **Hidden** leaves it out. Going back to **Default** also moves the folder to where the defaults put it, as any move does, removing the rule lines that name it.
- **Hidden item patterns**, below the folders, hold the same choices as lines and take more, written like the Agent rules. A line starting with `!` hides what it matches inside hidden items, with everything in it: `!.venv` hides every `.venv` folder, and `!node_modules` hides dependency folders inside hidden folders, such as `.pi/node_modules`. A line without `!` shows matching items even with the switch off; an item listed this way is placed by its rules and folder, not by the default section, so lines saved by 0.0.3 keep their meaning. Text edits require **Save**; **Discard draft** reloads the current list. Literal paths follow renames and moves made inside Obsidian.
- **Large or private folders.** Everything shown is indexed by Obsidian on this device, and its search and other plugins see it. Hide dependency and cache folders, such as `node_modules`, `.venv` or `.cache`, and files with secrets, such as `.env`, with a `!` line or **Hidden**: tens of thousands of indexed files slow Obsidian down, and sync or AI plugins could read them.
- Shown items are part of the vault on this device. Notes in them open in the editor, appear in search, the graph and links, and can be moved, renamed and dragged like any other. Files that Obsidian cannot open, such as JSON or YAML, are listed only when **Files and links → Detect all file extensions** is on.
- The choices are kept on this device. Hiding an item again, or turning the plugin off, takes it out of the vault in Obsidian: nothing changes on disk, and notes from it that are open close as they would if they were deleted.
- **Coming from 0.0.3.** Saved lines keep their meaning: `!` lines still hide, and other lines still show their items and place them by rules and folder. Setting a folder back to **Hidden** in 0.0.3 removed its line instead of writing one, so such a folder is shown now; choose **Hidden** again.

## History, undo and restore

With recording enabled, Orbit Split View records changes it writes to the split: moves, whether by dragging, a menu or a command, including the files and folders a drop moved or created on disk; items created in a section; rules saved in the settings; rules shared from a device; undos and restores. The records are separate monthly JSON Lines journals per device. In a vault with the Orbit collaboration store (a root folder `collaboration`, in any letter case, that holds `store.json`) they are in `<store>/log/explorer/<YYYY-MM>/<device-id>.jsonl`, which no list shows; otherwise in `.split-explorer-history/` at the vault root, named `YYYY-MM-<device-id>.jsonl`. With a store, both places are read and only the store is written: each device leaves a last entry in its file in `.split-explorer-history/` that keeps older builds from restoring across the entries they cannot see, and once every device record in the store names build `0.0.9+2026.11.11-dev.5` or later, a maintainer's device moves the remaining files into the store and removes the old folder; lines that no build reads are not copied. Each device removes its own journals older than three months, once a month at most and while Obsidian is idle after the start; splits saved with a name move into its newest journal and are kept. A rename is recorded only when a kept entry names the renamed path. Random per-device IDs reduce conflicts; copied device identities can still make two installations write the same journal. Each record holds its time, the device and, if you gave one, your name.

- **Undo** reverts one change. A note is reverted only if its current property exactly matches the recorded post-change key and value (or absence), not merely the same section. Rules use an ordered reverse patch that preserves later non-overlapping edits; ambiguous or overlapping edits are skipped and reported. **Redo**, on an undo, applies the change again. **Undo the last section change** undoes this device's latest change; run it again to go further back.
- **Restore…** previews reversing a change and the later recorded changes. On a saved split, it restores the recorded vault rules and note properties, plus device rules only on the device that saved it. Unlike Undo, an explicit restore can replace later edits within that scope; it does not reset every note currently in the vault.
- **Save the current split** keeps a restore point with an optional name, both rule lists, the configured property name and the section property of each note that has one on this device. Restoring it touches only the recorded note paths: notes without the property then, notes added later and notes not indexed at capture time, including hidden notes visible only on another device, keep their properties. Splits saved by earlier builds also record `null` for notes without the property, and restoring them clears it on those notes. Restored rules can still change which section those notes inherit. An initial snapshot is also saved before the first recorded change.
- Undo and restore follow renames made in Obsidian, so a folder renamed since is still found. They are recorded too, so a restore can itself be undone.
- Malformed, incomplete or newer-format records are not actionable, and restore refuses to cross them. A snapshot saved with a different property name cannot be restored under the current property setting.
- Failed writes are reported, not advertised as saved. If note or rule writes succeed but the history append fails, changes may remain without an undo record; fix the error, then save a new restore point.
- Open the history with **Settings → Orbit Split View → Show the history** or the command **Show the history of section changes**; the settings also list the five latest changes. The history window and the settings' recent changes show placeholder rows at once and fill in the entries when they have loaded. **Keep a change history** turns recording off, after which nothing is written to the folder. Re-enable it to undo or restore, so those actions can also be recorded and undone.

## Sharing through Git

To share the split, track and commit the notes (which hold their properties), `.split-explorer` (vault rules) and the history (`<store>/log/explorer/` with the Orbit collaboration store, else `.split-explorer-history/`). Git-plugin integration does not enable automatic commits or sync, override ignore rules, or guarantee that untracked files are included. Your Git and Git-plugin configuration still decide what is committed and synced.

From the vault's Git repository, check ignores, status and tracked paths before relying on sync:

```sh
git check-ignore -v -- .split-explorer .split-explorer-history/
git status --short --untracked-files=all
git ls-files -- .split-explorer .split-explorer-history/
```

Repeat `git check-ignore -v --` and `git ls-files --` with the actual note and journal-file paths too: a child file can be ignored even when its directory is not. `check-ignore` prints matching ignore rules (exit 1 means none matched). Resolve unintended ignores and add the intended files to Git.

- **Automatic commits.** The Git plugin's **Auto commit-and-sync after stopping file edits** waits for edits that Obsidian reports, and Obsidian reports none for files whose names start with a dot. After writing `.split-explorer` or history, Orbit Split View nudges that timer when available. You must enable automatic commits/sync yourself; timer-based and interval-based commits still obey the Git plugin's settings and Git's ignore/tracking rules.
- **Pulled changes apply at once.** When a pull brings a changed `.split-explorer`, the split follows; pulled history appears in the history window. An unfinished settings draft is kept, but saving stale rules is refused.
- **Two devices, one file.** If two devices change `.split-explorer` between syncs, Git may report a merge conflict. Orbit Split View then applies the lines from both sides and says so, and **Settings → Orbit Split View → Agent rules for this vault → Keep both sides** removes the conflict markers. To have Git keep both sides itself, **Settings → Orbit Split View → Git → Add to .gitattributes** adds the line `.split-explorer merge=union`. Review the resulting rule order: the last matching line wins. Separate random per-device monthly history journals reduce conflicts, but copied device identities can still conflict.
- Vaults often keep plugin settings (`data.json`) out of Git, as the Orbit Labs team vault does, so this device's rules stay on this device. **Share this device's rules** moves them into `.split-explorer`. Set the same **Property** name on each device; sharing rules does not migrate note properties.

## Settings and commands

**Settings → Orbit Split View** opens with a status card: whether the split is on, which layout it uses (and in Two lists where the Agent section is), how many logs and Agent docs there are, how many files each section lists and how many hidden items are shown. The **Core features** follow as highlighted cards, each with one sentence on what turning it on or off does; then **Classification**, **Hidden items**, **History** and **Git**, with the language in a small row at the end. Complex settings show their default value, an explanation in small print and examples to unfold. The vault-rules, device-rules and hidden-pattern textareas use explicit **Save** / **Discard draft**, not delayed autosave. Drafts survive settings redraws and incoming Git changes. If the underlying rules or hidden-item selections changed while you edited, Save refuses the stale draft instead of overwriting them: copy any text you need, discard to reload the current list, then edit again. Failed rule/settings writes keep the draft and report an error. Already-queued settings saves that include a failed earlier edit are rejected too; retry after the queue finishes.

Settings:

| Setting | What it does | Default |
| --- | --- | --- |
| **Core features** | | |
| Split the file explorer | Show the Agent section next to Files; turned off, Files lists everything | On once installed |
| Show hidden items | List every file and folder whose name starts with a dot, apart from the protected ones, in the section chosen beside the switch: **In Agent** or **In Human**. Turned off, only the exceptions under **Hidden items** are shown; see [Hidden items](#hidden-items) | On, In Agent |
| Keep a change history | Record changes in the history (`<store>/log/explorer/` with the Orbit collaboration store, else `.split-explorer-history/`); see [History, undo and restore](#history-undo-and-restore) | On |
| Layout | **Panes**: upper, middle and Agent panes; **Two lists**: Agent in a list of its own; see [Panes](#panes). A saved `switch` (the single list of the first 0.1.0 builds) becomes Panes | Panes |
| Newest first | Names that begin with a date are listed newest first; see [Panes](#panes) | On |
| Hidden file types | Extensions, without the dot and separated by spaces or commas, whose files no pane or list shows, such as `json` for tool data like `orbit-member-folder.json` when **Detect all file extensions** is on. Search, the quick switcher and links still find them | Empty |
| Section labels | Two lists only: show **Human** and **Agent** above the two lists; the labels are also drop targets | On |
| Agent section position | Two lists only: below Files or above Files; changing it moves an open Agent section | Below Files |
| **Panes** | Shown in the Panes layout | |
| Folders of the panes | `folder = icon` per line, a blank line between groups; the first group is the upper pane's; see [Panes](#panes) | Empty: every top-level Human folder in the upper pane |
| Member root | The top-level folder whose view opens your own folders; empty turns this off | `团队` |
| **Classification** | The order that decides an item's section, as in [Which section an item is in](#which-section-an-item-is-in) | |
| Property | The note property that names a section; its value is `agent` or `human`. Changing the name does not migrate notes; use the same name on every device | `workspace` |
| Save moves in | Where moving a folder or a file that is not a note saves its rule line: **This vault (.split-explorer)** or **This device only** | This vault |
| Archive folder | Drops into this folder from outside it keep their folder path; see [Usage](#usage). Empty turns archiving off | `Archive` |
| Agent rules for this vault | Patterns kept in `.split-explorer` at the vault root, shared with everyone who has the vault; see [Rules for the whole vault](#rules-for-the-whole-vault). It also holds the `record:` and `audit:` lines of [logs and Agent docs](#logs-and-agent-docs). While the box is empty, no file is created | Empty |
| Agent rules on this device | Patterns kept in this device's plugin settings, applied after the vault's; see [Agent rules](#agent-rules) | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` |
| Share this device's rules | Moves this device's rule lines into `.split-explorer` | — |
| Check an item | Type a path to see its section and the property, rule line or default that decides it, or why a hidden item is not shown | — |
| **Hidden items** | | |
| A hidden folder at the vault root | **Default**, **Show in Agent**, **Show in Human** or **Hidden**; see [Hidden items](#hidden-items) | Default |
| Hidden item patterns | Names and paths, one per line: a line starting with `!` hides matches inside hidden items with their contents, other lines show matches even with **Show hidden items** off | Empty |
| **History** | | |
| Your name in the history | Shown next to this device's changes, for example a GitHub account; without it, the device's ID. While Orbit Identity runs, its GitHub login is used instead | Empty |
| Show the history | Opens the history window | — |
| Save the current split | Saves a restore point | — |
| Recent changes | The five latest changes, with **Undo** and **Restore…** | — |
| **Git** | | |
| Merge .split-explorer line by line | Adds `.split-explorer merge=union` to `.gitattributes`; see [Sharing through Git](#sharing-through-git) | — |
| **At the end** | | |
| Language | Simplified Chinese, English, or Follow Obsidian. While Orbit Identity runs, the language follows its setting and switches at once, and this row reads "Follows Orbit Identity" and is disabled | Simplified Chinese |

**In the Team edition of Orbit in Obsidian.** Orbit Split View works on its own and adapts when the other Orbit plugins run: the language follows Orbit Identity's (and changes live), the history names changes by the member's GitHub login from Orbit Identity, the member root opens that member's folders, which Orbit in Obsidian Team binds to the login, and where Orbit Sync shares this plugin's settings with the team, every setting except **Your name in the history** and **Keep a change history** is a team setting. The settings page marks those with a **Team** label and says who manages them; on a member's device they cannot be changed there, and new team values apply at once, without reloading the plugin.

Commands:

- **Show Agent section**
- **Fold or unfold the upper pane**
- **Fold or unfold the middle pane**
- **Fold or unfold the Agent pane**
- **Move current file to Agent section**
- **Move current file to Human section**
- **Undo the last section change**
- **Show the history of section changes**
- **Save the current split**
- **Show logs**
- **Show agent docs**
- **Show the pages waiting for my review**
- **Switch between the split view and the unified view**
- **Move the current file to…**

## Data and privacy

- The plugin makes no network requests. The Git plugin does its own syncing; Orbit Split View only nudges its commit timer and never commits, pulls or pushes itself or enables automatic sync.
- This device's settings and rules, including the property name, whether hidden items are shown and in which section, the hidden item patterns and your name in the history, are stored in `.obsidian/plugins/orbit-split-explorer/data.json`. Vaults that keep plugin `data.json` files out of Git, as the Orbit Labs team vault does, keep these per device.
- The vault's rules are stored in `.split-explorer` at the vault root; note properties live in the notes. Git shares them only when the corresponding files are tracked, committed and synced.
- The history (in `<store>/log/explorer/` with the Orbit collaboration store, else in `.split-explorer-history/`) holds, for each change, its time, a random ID for the device, the name you gave, the paths of the items moved or renamed, the rule texts before and after, and the property values before and after. A saved split holds both rule lists, the configured property name and the section property of each note that has one. Each device removes its own journals after three months, except splits saved with a name. Everyone with these files can read them. **Keep a change history** stops new records; delete the journals to remove old ones.
- Setting a note as a log or an agent doc, or no longer, changes only its `Types` property (from 0.1.0-dev.17; earlier builds the `orbit/log` or `orbit/agent` entry of its `tags`). A new `workspace`, `Types` or `tags` key goes where Orbit Identity's canonical property order puts it, when Identity offers that order.
- Notes change only when you move one, or undo or restore a change: a single property is added, changed or removed through Obsidian's own front matter editing. A note whose front matter is not valid YAML is left untouched, and a notice says so.
- Shown hidden items enter the vault on this device only, so Obsidian's search and other plugins there see them too. With **Show hidden items** on, the default, that includes every hidden file that is not protected, such as a `.env` file; hide files and folders that hold secrets with a `!` line or **Hidden**. `.gitattributes` changes only when you press its button.
- Obsidian's local storage holds nine per-device values for the vault: whether the unified view is on; the folders that show their own records or audits; whether the Agent pane is folded (`0` once it was unfolded) and its height before folding; whether this device left its last entry in `.split-explorer-history/` after the history moved to the store; a flag recording that the Agent section has been opened once in Two lists, so that closing it is respected, the random device ID used in the history, the folder each pane shows, and whether the split was turned off in Panes. Which folders listed their records in the 0.1.0 development builds is removed from it. Whether the records or audit view is on is not stored.

## Development and tests

From suite 0.0.3 on, Orbit Split View is developed on the `orbit-collab` branch, bundled from `src/` into `main.js` and `styles.css` by `node Obsidian/orbit-collab-core/build.mjs`, and reaches `main` only through the suite's release pull requests (tag `orbit-collab-v<suite version>`); see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines). Node.js 22.19 or newer runs the tests:

```sh
cd Obsidian/split-explorer
npm test
```

The tests cover rule parsing and matching, renames and moves of rule lines in this vault's rules and this device's, Git conflict markers, sharing a device's rules, how notes, folders and empty folders are sorted into sections and what explains each, which hidden paths are shown, the adapter wrapper that indexes them, reading the history and planning undos, restores and saved splits across renames, the descriptions of history entries, settings validation, the English and Chinese strings, the method wrapping that the plugin relies on, and the release metadata. The existing host-check claims are **prior-session evidence**: Obsidian 1.14.4 on macOS in separate test vaults, with the Things theme, Iconic 1.1.10 and Templater 2.25.1 for 0.0.1/0.0.2, and with the Git plugin 2.41.1 and two clones for earlier unreleased work. They do not verify the current changes. **Current checks for 0.0.4** (the language default, hidden items shown by default and the settings layout): 105 offline tests passed, 0 failed, 0 skipped, with Node.js 26.12.0 on macOS on 2026-10-22. Earlier isolated Obsidian 1.14.4 smoke checks covered hidden-note opening, moves, undo, snapshot restore, settings drafts and unload cleanup; those host checks were not repeated for 0.0.4, so the new settings page, light and dark themes and vaults with large hidden folders have not been checked in Obsidian. Actual Git-plugin commit/pull/push and multi-machine sync remain unverified for this change. The [test record](docs/testing.md) is the place for actual checks and remaining gaps; the [development record](docs/development.md) explains the decisions.

## Limitations

- Drops are made by the plugin: it finds the folder under the pointer through the explorer's rows (`fileItems`, checked against Obsidian 1.14.4) and moves items with Obsidian's file manager. Without those rows, drops are left to Obsidian, which then only moves items, without section changes or a history entry.
- **New note** and **New folder** in a pane are redirected by wrapping the explorer's `createAbstractFile` and following the rows the tree focuses (`tree.setFocusedItem`); Obsidian's own commands and other plugins by wrapping the file manager's `getNewFileParent`, `createNewFile` and `createNewFolder` (all checked against Obsidian 1.15.0). Without them, Obsidian picks the folder. A plugin that creates files with `vault.create` directly is not redirected.
- Other plugins can ask which section a path is in: `app.plugins.plugins['orbit-split-explorer'].api.sectionOf(path)` returns `'human'`, `'agent'` or `null` for a path that is not a vault path. A path not in the vault yet gets the section its rules or nearest existing folder give it. It answers by the classification also while the split is off. `api.isRecord(path)` returns whether a path is a [record](#logs-and-agent-docs) (`true` or `false`, or `null` for a path that is not a vault path), and `api.kindOf(path)` returns `'record'`, `'audit'` or `null` (an ordinary item, or a path that is not a vault path); `api.version` is 3. `api.paneFolders()` (read-only, for folder maps in Orbit Diagrams) returns the top-level folder paths of each pane, `{ upper, middle, agent }`, in the Panes layout and `null` otherwise; the workspace event `orbit-split-view:changed` fires when Split View's settings change.
- A folder chosen in a pane becomes the pane's root because the plugin returns its items for the vault root, which Obsidian 1.15.0 and 1.14.4 then list at the root. In Panes, Obsidian's own header buttons are hidden by a style; buttons that other plugins add there are hidden with them. The Pane options context menu calls the explorer's own sort, collapse and auto-reveal methods.
- A shared workspace layout written by a device with Two lists or an older build (such as Orbit Sync's team layout) can lack the middle pane, or bring a second Agent list; the panes are put right about a second after it is applied. A device whose build does not know the middle pane shows it as an empty "plugin no longer active" tab.
- In Panes there is no single list of the whole Human section: each Human item is in the upper or the middle pane. The [unified view](#unified-view) lists the whole vault in one tree instead.
- **To review** counts no page in the Agent pane's own top-level folders, since the Agent pane has no such switch.
- The guard on top-level folders covers the lists and Obsidian's menus while the plugin runs; a script, an agent or Git can still change top-level folders. Members' commits are guarded by Orbit Sync's protected paths.
- Obsidian has no public API for filtering its file explorer, so the plugin wraps five methods of the explorer that it checked against Obsidian 1.14.4. If an update removes them, the plugin stays off and says so; an update that changes what they do could still need a new version of the plugin.
- Showing hidden items wraps one method of Obsidian's file system adapter, also checked against Obsidian 1.14.4. Without it, the hidden-item settings say so and nothing hidden is shown. Other plugins see shown items arrive as new files and leave as deleted ones; a plugin that acts on new files may act on them.
- Hidden items are shown with everything inside them, and there is no size limit. A dependency or cache folder inside a dot folder, such as `.pi/node_modules`, can add tens of thousands of files to Obsidian's index, slowing startup, search and the file explorer, until a `!` line or **Hidden** excludes it. Finding hidden items also lists every folder of the vault on disk when the plugin starts and whenever hidden-item settings change.
- Desktop only; Obsidian on phones and tablets ignores the plugin and shows the usual Files list.
- Rule lines and literal paths in the hidden item patterns follow renames made in Obsidian, not renames or moves made outside it (for example by a script, an agent or Git). Old lines remain until you update them. Notes keep their property wherever they move.
- Undo and restore find items by path, following recorded Obsidian renames; missing paths are skipped and reported. Changes outside Orbit Split View are not recorded. Undo requires exact property values and a safe ordered rule reversal; an explicit restore can replace later edits only within its recorded scope. New or previously unindexed note paths are not cleared by a saved split. Times come from each device's clock.
- Nudging the Git plugin's commit timer uses a non-public API inspected against version 2.41.1 in a prior session. If unavailable, use the Git plugin's own configured/manual commit and sync actions; neither a timer nor a later note edit guarantees inclusion of ignored or untracked files.
- Obsidian Sync skips files and folders whose names start with a dot, so it carries neither `.split-explorer` nor the history; vaults kept in sync by Obsidian Sync rely on each device's rules.
- In Two lists, plugins other than Iconic that decorate the file explorer may only reach the Human section.

## Uninstalling

Turn the plugin off in **Settings → Community plugins**, which also hides shown hidden items again, in Two lists close the Agent tab (it then reads "Plugin no longer active"), and delete `<vault>/.obsidian/plugins/orbit-split-explorer/`, which also holds the settings and this device's rules. Delete `.split-explorer` and `.split-explorer-history/` at the vault root too if nobody else uses them, and the `.split-explorer merge=union` line in `.gitattributes` if you added it. Notes keep any `workspace` property you set; search for `[workspace:agent]` or `[workspace:human]` to find them.

## License

[MIT](../../LICENSE)
