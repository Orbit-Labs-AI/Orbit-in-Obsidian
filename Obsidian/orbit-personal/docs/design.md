# Orbit Personal: design

What Orbit Personal is from 0.0.2 on, and the rules its code follows. The user guide is the [README](../README.md); [development.md](development.md) covers building, checking and releasing.

## One person

Orbit Personal serves one person in their own vault. Every task, every review and every notification is theirs, so the product has no notion of other people:

- **No people.** No account, login, member, author, assignee, owner, creator, editor, reviewer list, permission, admin or maintainer: not in the interface, not in a file the plugins write, not in a request an agent sends.
- **No `@`.** An `@name` in a note is plain text. Nothing parses, highlights, completes or stores mentions.
- **No team features.** No decisions or votes, no comments or discussion threads, no posts, no team settings, no device readiness, no folder owners, no member folders, no releases, no sync engine, no Git.
- **No team wording.** No interface text, generated file or command says team, collaboration, member, assignee, owner, author, mention, permission, decision, vote or comment (Chinese: 团队, 协作, 成员, 负责人, 所有者, 作者, 提及, 权限, 决策, 投票, 评论, 讨论, 分配, 与我相关).

The code keeps no identity at all, not even a fixed one: there is no "current user" value to pass around, to write or to show.

## Plugins

| ID | Name | Holds |
| --- | --- | --- |
| `orbit-personal` | Orbit Personal | The record service: the store, the vault scan, tasks, reminders, reviews, settings, the agent requests, the text width slider |
| `orbit-board` | Orbit Board | Tasks (list, table, board, whiteboard) and the Reviews tab |
| `orbit-notify` | Orbit Notify | To-dos, notices from agents, system banners, the activity view with its change log |
| `orbit-split-explorer` | Orbit Split View | The file explorer in a Human and an Agent section |
| `orbit-pdf` | Orbit PDF | The export of notes to PDF: the hidden print window, the export dialog with its preview, and the replacement of Obsidian's own export |

Board, Notify and Split View reach the record service as `app.plugins.plugins["orbit-personal"]?.api` on every use. Orbit PDF takes only two things from it: the interface language and the styles of the interface kit, which its dialog is drawn with.

## Storage

Everything Orbit keeps in the vault is in one folder at the vault root, `Orbit/`. What a person opens is at its top; what only the plugins read is in `Orbit/data/`.

```text
Orbit/
  store.json                         marker: {"schema": 1, "store": "orbit-personal", "layout": 1}
  README.md                          one page: what this folder holds
  任务.md                             the task list (edit tasks in Board)
  已完成任务 <YYYY> Q<n>.md            closed tasks of a quarter, rolled out of the task list
  画布/                               canvases exported from Board (created on first export)
  data/
    scope.json                       the folders that are read for checkboxes, when the person changed the default
    history/<YYYY-MM>/<device>.jsonl task changes, one JSON line each, appended by that device
    explorer/<YYYY-MM>/<device>.jsonl Split View's change history, appended by that device
    state/<name>--<device>.json      what follows the person to their other devices: reminder receipts, read marks,
                                     snoozes, the last visit of the activity view
    state/whiteboard--<device>.jsonl whiteboard positions
```

- A device writes only files that carry its own device ID, so two devices of the person never write the same file and a sync tool has nothing to merge. Readers combine the devices' files; the newest value wins.
- The task list is found by its property `orbit_kind: tasks`, not by its path: the person may move or rename it. A new one is created at `Orbit/任务.md`.
- Device-local data never enters the vault: diagnostics (`<config>/plugins/orbit-personal/diagnostics/<YYYY-MM>.jsonl`), scan and index caches (the plugin folders), Notify's change log (`<config>/plugins/orbit-notify/activity/<device>/`) and Notify's delivery state (`<config>/plugins/orbit-notify/delivery/<device>.json`: which banners were sent, and the notices from agents). A plugin's `data.json` holds only what the person sets, because a sync tool may carry it to other devices.
- A device removes its own history files after 24 months (task history and Split View's history).
- Nothing else is created: no README per folder, no catalog, no empty folders for features that are not used.
- One file lies outside `Orbit/` by design: `.split-explorer` at the vault root, the person's rules for the Agent section. Split View writes it only when the person saves the split, and it is meant to be the same on every device, so the last save wins. Without the record service Split View also keeps its history in `.split-explorer-history/` at the vault root; it moves into `Orbit/data/explorer/` once the store exists.
- Paths go through `core/store-layout.js` (`place(key)`, `inStore(path)`). No other module spells a store path.

### Places (`core/store-layout.js`)

| Key | Path |
| --- | --- |
| `root` | `Orbit` |
| `marker` | `Orbit/store.json` |
| `readme` | `Orbit/README.md` |
| `tasks` | `Orbit/任务.md` (default place of a new task list) |
| `canvases` | `Orbit/画布` |
| `data` | `Orbit/data` |
| `scope` | `Orbit/data/scope.json` |
| `history` | `Orbit/data/history` |
| `explorer` | `Orbit/data/explorer` |
| `state` | `Orbit/data/state` |

## Tasks

- A task is a block of the task list: an `<!-- orbit-task:{json} -->` line, a checkbox line `- [ ] title ^orbit-<id>`, a meta line and a content region, inside `<!-- orbit-tasks:begin -->` … `<!-- orbit-tasks:end -->`, under one of six status sections.
- Task fields: `id`, `title`, `status` (`backlog`, `todo`, `in-progress`, `in-review`, `done`, `canceled`), `priority`, `due`, `labels`, `project`, `cycle`, `parentId`, `related`, `blockedBy`, `links`, `note`, `rank`, `archived`, `createdAt`, `updatedAt`, `version`. Nothing about people.
- The task list's properties: `orbit_kind: tasks`; a quarter page adds `orbit_period: <YYYY>-Q<n>`.
- Every checkbox (`- [ ]`) of a note in the scan scope is listed as well. Its text is read as it is; `@name` and `#tag` mean nothing. Board can tick it and rename it; a checkbox whose line is longer than a title (300 characters) is renamed only in its note, so no text is cut.
- Board shows the task list by default; a switch adds the notes' checkboxes. There is no "related to me".

## Reviews

A page waits for the person's review when its properties hold `status: review`. `orbit_review` tells the step:

| `status` | `orbit_review` | Meaning |
| --- | --- | --- |
| `review` | absent or `pending` | Waits for review |
| `review` | `changes-requested` | The person asked for changes; waits for the writer (an agent) |
| `review` | `revised` | Revised; waits for review again |
| absent | `approved` | Approved (`orbit_reviewed: <YYYY-MM-DD>`) |

The person approves or asks for changes with one click (Board's Reviews tab, Notify, Split View's review list). An agent sends a page with the request `review.request` and reports a revision with `review.revised`. A step changes only these properties, through Obsidian's own front matter writer; it never reorders other properties and writes no line into the page's text. There are no reviewer lists, no rounds of several reviewers and no decision records.

## Reminders and notifications

- To-do: a task of the task list that is due within three days or overdue, and a page that waits for review.
- Notices: what an agent sends with `notify.review`.
- One system banner for a new to-do or notice; due-date banners once a day.
- The activity view lists what changed in the vault, as "Me" (changes made in Obsidian on this device) or "Outside" (everything else), from Notify's change log.

## Agent requests

`agent.mjs` sends one JSON request to the running plugins. Operations: `workspace.query`, `workspace.scan`, `task.create`, `task.update`, `task.toggle`, `task.link`, `task.unlink`, `scope.get`, `scope.set`, `reminders.list`, `review.list`, `review.get`, `review.request`, `review.revised`, `review.approve`, `review.changes`, `diagnostics.recent`, `diagnostics.stats`, `diagnostics.flush`, `maintenance.rebuild`, and Notify's `notify.review`, `notify.list`, `notify.read`.

## PDF export

Orbit PDF exports notes to PDF. Its rule is one sentence: the PDF looks like the note on screen.

- **The same renderer and the same styles.** A note is rendered by Obsidian's own Markdown renderer into a hidden window, inside the same chain of elements that the reading view uses, with every block in a `div.el-<tag>` as the reading view has it. The app's style sheets are copied in from their text, because rules read back from the browser lose declarations. Rules for `screen` are kept and rules for `print` are dropped; the person can ask for the theme's print rules. The window is in standard layout mode, as the app is.
- **Paper is CSS.** Page size, margins, the page background, the header and the footer are an `@page` rule with margin boxes. Electron prints the window; the outline comes from the headings. What cannot scroll on paper is made to fit: tables, formulas and long code lines.
- **Text in every script.** On macOS the app draws Chinese, Japanese and Korean text with a hidden system font that cannot be stored in a PDF. The print window names public fonts at the end of every font list (`src/fonts.js`).
- **The dialog shows the result.** The preview is the printed file, drawn by the PDF reader that Obsidian ships. The note is rendered once; a changed option lays it out and prints it again. A page range belongs to one export and is not remembered; the other options are remembered in the plugin's `data.json`.
- **Obsidian's own export is replaced, not removed.** The entry in a note's menu, the File menu entry and the command all call one method of the note view. Orbit PDF replaces that method while it is on and puts the original back when it is turned off.
- **Nothing in the vault.** Orbit PDF writes the PDF where the person saves it, preview files in the system's temporary folder, and its settings. It reads no record of the store and writes none.
- **Obsidian's internals.** The hidden window (opened with the app's window token from Obsidian 1.15.1 on) and the print request are the ones Obsidian's own export uses. They are not in the public plugin interface; `src/print-document.js` is the one place that knows them.

## Coming from 0.0.1

0.0.1 kept its records in `Collaboration/` and the task list in a folder named `<name> (@me)`, and its record service was the plugin `orbit-identity`. The first start of 0.0.2 moves what matters and puts the rest into the vault's `.trash` folder:

- the tasks of `任务与待办.md` and its quarter pages go into `Orbit/任务.md` and `Orbit/已完成任务 <YYYY> Q<n>.md`, without their people fields. The old documents are found by their own properties (`orbit_kind: personal-tasks`, `orbit_member: me`), wherever they are;
- canvases exported from Board (`Collaboration/records/canvases/`) go to `Orbit/画布/`;
- Split View's history goes to `Orbit/data/explorer/`;
- `Collaboration/` (only when its `store.json` says `"movedBy": "me"`, which 0.0.1 wrote) and the old task folder's Orbit files (`任务与待办.md`, `个人看板.md`, `orbit-member-folder.json`, the `周报` folder when it holds only its marker) go to the vault's `.trash` folder, a folder in one piece when it holds only Orbit's files; a file the person added there stays. A folder that still holds the person's files and lies inside `Orbit/` moves to the top of the vault.
- With Obsidian Sync set up, the start waits (at most a minute) until Sync has nothing left to download before it creates the store or moves old records, so a second device receives the first device's work.

The installer replaces the plugin folder `orbit-identity` by `orbit-personal` and carries the language and text width settings over.

## Code rules

- `core/` holds what two plugins share; a module only one plugin uses lives in that plugin's `src/`.
- No module starts a process, calls Git or makes a network request. `build.mjs` refuses a bundle that names `child_process`. Two things ask the operating system for something: **Open System Settings** in Notify opens the system's notification settings page, so the person can allow banners; and Orbit PDF shows the system's save dialog and, when the person wants it, opens the PDF it has just saved. Orbit PDF reads the app's own style sheet from the app's local address (`app://`), never from the web.
- No file the plugins write holds a field that names a person.
- Interface text goes through `t()` (`core/i18n.js`) with the English text as key and the Chinese text in `core/locales/`. A catalog holds only keys the code uses.
- A background failure becomes a status issue of the record service or a diagnostics record, never a popup.
- Derived from Orbit Collab 0.1.0-dev.6 (`orbit-collab` commit `7f999be`). The two code bases no longer follow each other: a fix that both need is made in both.
