# Orbit in Obsidian Personal: design

English | [简体中文](design.zh-CN.md)

This is the contract of Orbit in Obsidian Personal: the rules of the product, the files it writes, and the rules its code follows. The [README](../README.md) is the guide for the person who uses it. The [development guide](development.md) covers building, checking and releasing.

## One person

Orbit in Obsidian Personal serves one person in their own vault. Every task, choice, review and notice is theirs, so the product has no notion of other people:

- **No people.** No account, login, member, author, assignee, owner, permission or administrator: not in the interface, not in a file, not in a request of an agent.
- **No `@`.** An `@name` in a note is plain text. Nothing highlights, completes or stores mentions.
- **No team features.** No votes, no discussions, no posts, no shared settings, no member folders and no sync engine. Git is only read.
- **No team wording.** No text of the interface says team, collaboration, member, assignee, owner, author, mention, permission, decision, vote, maintainer or admin (Chinese: 团队, 协作, 成员, 负责人, 所有者, 作者, 提及, 权限, 决策, 投票, 讨论, 分配, 与我相关, 维护者, 管理员). Comment (评论) is allowed. The build checks this.

No code keeps an identity, with one exception. A comment record names its writer as the records of the Team edition do, with the placeholder `me` for the person. The placeholder is the same in every vault, names nobody and is never shown. So one reader serves both editions.

## Plugins

| ID | Name | Installed | Holds |
| --- | --- | --- | --- |
| `orbit-personal` | Orbit in Obsidian Personal | always | The record service: store, tasks, choices, archive and attachments, properties of notes, reminders, reviews, comments, history of a note, settings, requests of agents, text width, guide |
| `orbit-board` | Orbit Board | always | Tasks as list, table, board and whiteboard, with the details beside them; the tabs for choices, reviews and comments |
| `orbit-notify` | Orbit Notify | always | To-dos, notices and comments of agents, system banners, rows of other plugins, the change log and the statistics |
| `orbit-split-explorer` | Orbit Split View | always | The file explorer with a Human and an Agent section |
| `orbit-diagrams` | Orbit Diagrams | always | Mermaid diagrams, heatmaps and folder maps |
| `orbit-pdf` | Orbit PDF | always | The PDF export; works without `orbit-personal` |
| `orbit-projects` | Orbit Projects | `--with-network` | Folders connected to GitHub repositories; publishing a note as an issue |
| `orbit-tweet-card` | Orbit Cards | `--with-network` | Links shown as cards |

Other plugins reach the record service as `app.plugins.plugins["orbit-personal"]?.api`, on every use, and check `version === 1`. Its parts are `workspace` (tasks), `choices`, `reviews`, `lifecycle`, `comments`, `properties` (their order), `router` and `request`.

- `api.status()` gives `{ state, message }`. `state` is `starting`, `ready`, `failed` (the start stopped, `message` says why, and a refresh tries again) or `stopped` (the plugin was turned off). `api.ready()` is true only for `ready`.
- `api.settle()` runs what is due at once: the reading of changed task files and the scan of changed notes. Without a change it reads nothing. Board calls it before an action. `api.refresh()` reads the stored tasks and the vault again and serves an explicit refresh.
- A change of a note is followed by a scan after 250 ms, a change of a task file by a new reading after 80 ms.
- `orbit-personal:changed` fires when the state or the problems change, `orbit-workspace:changed` for tasks, `orbit-choices:changed`, `orbit-reviews:changed`, `orbit-personal:comments` and `orbit-lifecycle:changed` for the others.

The router, `app[Symbol.for("orbit.shared.v1")].router`, opens places across plugins. `orbit-personal` registers `changes.open`; Board registers `board.openTask`, `board.openChoice` and `board.openSection`. Orbit Projects registers no route; other plugins use its `api`.

## Storage

Everything that Orbit keeps in the vault is in one folder at its top, `Orbit/`, except the rules of Split View. What a person opens is at the top of the folder; what only the plugins read is in `Orbit/data/`.

### Places

Paths come from `place(key)` in `core/store-layout.js`. No other module spells one.

| Key | Path | Holds |
| --- | --- | --- |
| `root` | `Orbit` | – |
| `marker` | `Orbit/store.json` | `{"schema": 1, "store": "orbit-personal", "layout": 1, "migratedSchema": 2}` |
| `readme` | `Orbit/README.md` | One page that says what the folder holds |
| `tasks` | `Orbit/任务.md` | The task list of 0.0.2 to 0.0.9, read once |
| `projects` | `Orbit/projects.json` | `{schema: 1, projects}`: the folders connected to GitHub |
| `canvases` | `Orbit/画布` | Canvases exported from Board |
| `data` | `Orbit/data` | – |
| `scope` | `Orbit/data/scope.json` | `{schema: 1, watchedFolders, excludedFolders}`, once the person changed it |
| `docMeta` | `Orbit/data/doc-meta.json` | Reserved; no code writes it |
| `attachments` | `Orbit/data/attachments.json` | `{schema: 1, updatedAt, assets}`: the attachments and the notes that use them |
| `tasksDb` | `Orbit/data/tasks` | `<YYYY-MM>/local--<device>.jsonl`: the tasks |
| `choices` | `Orbit/data/choices` | `<uuid>.json`: one file for each choice |
| `publications` | `Orbit/data/publications` | `<uuid>.json`: which note belongs to which issue |
| `history` | `Orbit/data/history` | `<YYYY-MM>/<device>.jsonl`: what changed in the tasks |
| `explorer` | `Orbit/data/explorer` | `<YYYY-MM>/<device>.jsonl`: the history of Split View |
| `state` | `Orbit/data/state` | `<name>--<device>.json`: what follows the person to other devices |
| `comments` | `Orbit/data/comments` | `<YYYY-MM>/<event>.json`: one file for each comment and change |

The names in `state/` are `personal` (which reminders were shown and acknowledged), `notify` (read marks, archived and put-off to-dos, the last visit of My activity), `lifecycle-ops` (what this device archived and deleted) and `whiteboard` (positions, a `.jsonl` file).

### Rules for files

- **One writer.** Tasks, task history, Split View's history and state files carry the ID of the device that writes them, and a comment change is a new file. So two devices never write the same file. Readers join the files of all devices.
- **Files that every device may write** are the choices, `scope.json`, `projects.json`, the publications and `attachments.json`. A choice and `projects.json` are read again before each change and replaced in one step.
- **A file that cannot be read** never counts as empty and is never written over. What was known stays, and Orbit reads the file again by itself: tasks, notes, comments and settings after 2, 10 and 60 seconds and then every minute. The status bar names what is wrong with tasks, notes, choices, the scan scope and settings. A file of archive records or statistics that holds no JSON is kept under a name with `unreadable`.
- **Settings.** A plugin's `data.json` holds only what the person sets, because a sync tool may carry it to other devices. If it cannot be read, the settings in use stay, and a copy is kept as `data.unreadable-<hash>.json` before anything replaces it.
- **Task history and Split View's history** keep 24 months. For the task history they count from the newest month that follows directly on another one and is not in the future, so a clock that was wrong once removes nothing. A device removes only its own files.
- **Nothing else is created**: no empty folders for features that are not used.

### Outside the store

- `.split-explorer` at the top of the vault holds the person's rules for the Agent section. It is meant to be the same on every device, so the last save wins. Without the record service, Split View keeps its history in `.split-explorer-history/` and moves it into `Orbit/data/explorer/` once the store exists.
- What belongs to one device never enters the vault's notes or the store:

  | Where, below `<config>/plugins/` | What |
  | --- | --- |
  | `orbit-personal/diagnostics/<YYYY-MM>.jsonl` | Diagnostic records, three months |
  | `orbit-personal/properties/last-run.json` | The way back of the last change of properties, and under `earlier` those before it, 50 in all |
  | `orbit-notify/activity/<device>/` | `log.jsonl`, `snapshot.json` and `stats/days.json` |
  | `orbit-notify/delivery/<device>.json` | The notices of agents, and which banners were sent |
  | `orbit-split-explorer/pending-drop-<device>.jsonl` | A move under way, for the case that Obsidian quits |
  | `orbit-tweet-card/cache.json` | Saved cards |
  | `orbit-projects/snapshots/` | The last lists read from GitHub |

- Obsidian's local storage holds the ID of the device, view choices, the width of the text, unsent comments, the last look at a note's history, and what Orbit Projects sent to GitHub but has not recorded yet.
- While it runs, the installer keeps the originals and a journal in `<config>/.orbit-personal-install-<random>/`. The folder is removed at the end. It stays only when something could not be put back. Orbit Projects and Orbit Cards are updated when they are installed, and turned on only with `--with-network`. The installer reads `scope.json` only when `--exclude` adds to it.

## Tasks

- **A task is a series of lines** in `Orbit/data/tasks/<YYYY-MM>/local--<device>.jsonl`. A line is `{schema: 1, op, id, at, rev, values, source}`, and `op` is `create`, `update`, `delete` or `migrate`. An `update` names its `changed` fields and also holds all values, so that 0.0.11 can read it.
- **Folding.** All lines of all devices are sorted by time. An `update` applies only its `changed` fields, so changes of different fields on two devices both stay. Each new line is stamped after the last known line of its task, so a slow clock cannot make a change void. Following a renamed note does not count as an edit and does not bring a deleted task back. A line that cannot be read is skipped and counted in the diagnostics; the rest of the file loads.
- **Fields**: `title`, `description`, `status`, `priority`, `due`, `labels`, `project`, `cycle`, `parentId`, `related`, `blockedBy`, `links`, `note`, `rank`, `archived`, `createdAt`, `updatedAt`. States: `backlog`, `todo`, `in-progress`, `in-review`, `done`, `canceled`. Priorities: `none`, `low`, `medium`, `high`, `urgent`. Any other field in a request is refused. A title has 1 to 300 characters on one line; a longer one is refused, not cut. A new due date must exist in the calendar.
- **Relations.** A new parent, prerequisite or related task is checked against the graph of tasks (`core/task-graph.js`), and a loop is refused. Relations that exist already stay, also when the other task was deleted.
- **`heads`** identify the state of a task that somebody saw. A change with other `expectedHeads` fails with `CONFLICT`.
- **Links follow.** When a note or folder is renamed in Obsidian, `note` and `links` of the tasks follow.
- **History.** Each change adds a line to `Orbit/data/history/`: `created`, `changed` or `removed`, with the fields before and after. A description over 240 characters is recorded as its hash.
- **The details in Board** follow changes from elsewhere, save only the fields that were edited, and offer Undo for unsaved text for ten seconds. If the same field changed elsewhere, the first Save shows the newer value and the second keeps the person's.

### Checkboxes of notes

- A checkbox (`- [ ]`) of a note is listed as a record of the kind `todo`. It has a title and one of three states: open, done (`x`) or canceled (`-`). `@name` and `#tag` in it are plain text.
- Checkboxes in code, formulas and hidden text are not listed; those in quotes and callouts are.
- Ticking and renaming change only the line and keep its block ID. Orbit adds no block ID. Both go through the open editor, so unsaved typing stays. Of two checkboxes that read the same, the right one is changed, or the change is refused.
- A checkbox with more than 300 characters is ticked but not renamed. A repeating checkbox (`🔁`) is ticked through the Tasks plugin; without it, the tick is refused.

### What is scanned

- A scan covers the notes in the scan scope: every note by default, without excluded folders, hidden folders, archive folders, `Orbit/` and the files excluded in Obsidian.
- Every note that Obsidian's index shows with a checkbox is read. Of the notes that the index does not know yet, the 5,000 changed last are read, and the status bar says so. A note over 2 MiB is set aside.

## Choices

- A choice is one file, `Orbit/data/choices/<uuid>.json`: `id`, `title`, `context`, `options`, `chosenId`, `rationale`, `status`, `priority`, `revisitAt`, `links` (`tasks`, `notes`, `choices`), `createdAt`, `updatedAt`, `history` (the last 50 steps), `deleted` and `rev`.
- `status` is `open`, `settled` or `archived`. Picking an option settles a choice; a choice without a picked option cannot be settled.
- 2 to 20 options, each with `label` (200 characters), `pros` and `cons` (1,000 each). A title has at most 300 characters, `context` and `rationale` 10,000 each. Text that is too long and a date that does not exist are refused, not changed.
- Of a file and a copy that a sync tool left beside it, the newer one counts. The older copy stays on the disk.
- An agent that sends options by their words keeps the IDs of the options that read the same, so the picked option stays the picked one.
- In a note, a choice is an `orbit-choice` code block that holds only the ID. The card is drawn from the file.
- Deleting marks a choice as deleted; `choice.restore` brings it back. The linked notes follow a rename in Obsidian.

## Reviews

A page waits for the person's review when its properties hold `status: review`. `orbit_review` tells the step:

| `status` | `orbit_review` | Meaning |
| --- | --- | --- |
| `review` | absent, `pending`, or `approved` from an earlier round | Waits for review |
| `review` | `changes-requested` | The person asked for changes; waits for the writer |
| `review` | `revised` | Revised; waits for review again |
| absent | `approved` | Approved (`orbit_reviewed: <YYYY-MM-DD>`) |

- The person approves or asks for changes in Board, Orbit Notify or Split View. An agent sends a page with `review.request` and reports a revision with `review.revised`.
- A step is decided on the page itself, not on Obsidian's index, and is written by Obsidian's own writer of properties through the open editor. It changes only these three properties and writes nothing into the text.
- An archived page is not under review. A page whose properties cannot be read is left alone, with a message.
- There are no lists of reviewers and no rounds.

## Properties of notes

One set of properties serves all notes: `added` and `updated` (dates), `Agent` (a list of `program · model`) and `Types` (a list out of twelve types). The [README](../README.md#properties-of-notes) says what each holds and which other names become one of them. The code is `property-plan.js` (pure: text in, text out), `property-service.js` (the vault) and `property-dialog.js` in `plugins/orbit-personal/src/`.

- **The order** of the properties that Orbit and Obsidian use is `ORDER` in `core/property-order.js`: `added`, `updated`, `Agent`, `Types`, `origin`, `status`, `orbit_review`, `orbit_reviewed`, `orbit_kind`, `orbit_period`, `workspace`, `aliases`, `tags`, `cssclasses`, `sources`, `editor-width`. The person's own properties follow in the order they had. Split View uses the same order.
- **Only the block of properties changes.** The text below stays byte for byte, with its line endings and its byte order mark.
- **What is not certain stays.** A value that cannot be read as its kind stays as written and is reported in `kept`. Two names with different dates are not joined. A block with a doubled property, a comment, a line that is no property, or more than 2,000 lines is refused as a whole, and so is one that Obsidian cannot read, or in which it would read another value afterwards.
- **What a run covers**: Markdown notes outside hidden folders, `Orbit/`, archive folders, files excluded in Obsidian, and the folders of templates (Templater and Obsidian's own plugin). Drawings of Excalidraw are left alone.
- **Tags that say nothing new** are found over the whole vault: a tag counts only when, in every note that has it, the title, the folders, `Agent` or `Types` say the same in whole words, and no text, query or base uses it. `orbit/log` and `orbit/agent` become `Types`.
- **The person decides.** The window lists every change before one is made. The person's own properties stay unless the person switches them on. Those in `ORDER` and every name that begins with `orbit_` are never offered.
- **The way back.** Before the first note changes, the old and the new blocks are written to `properties/last-run.json`; if that fails, no note is changed. Undo takes back the newest run and gives a block back only where the new one still stands, also in a note that was moved to another folder under the same name. The last 50 runs are kept. A note whose file is in use stays in the record for the next Undo.
- **While a run works**, a note that changed since it was read is skipped and named. Only one run works at a time.

## Reminders and notices

- **To-dos** are tasks that are due within three days or overdue, pages that wait for review, choices whose revisit date is within three days, and the rows that other plugins give through `api.provide(id, { list, onChange })` of Orbit Notify.
- **Notices** come from agents through `notify.review`. They stay for 30 days, at most 500, on the device that received them. The same `key`, or the same content, is kept once.
- **Banners**: one for something new, joined when several arrive together. The banner of a task or choice that is due comes again each day. A banner that the system refused is shown in the panel with **Retry**.
- **Marks follow the person** in `state/notify--<device>.json`: read, archived, put off, banner shown. **Remind tomorrow** reminds once on all devices, also of a to-do that was opened before. A page keeps its marks when it is renamed in Obsidian.

## My activity

- The change log is Orbit Notify's own, per device. A line of `log.jsonl` is a batch: a time, a source and changes (added, changed, renamed, deleted, a task created or completed, a step of a review). It holds paths and IDs, never text, and goes back 120 days.
- **Two sources.** `local` (Me) is a change that follows the person's own input in Obsidian on this device: typing in the note within 30 seconds, a new note opened within 5 seconds, a file added, renamed or deleted within 3 seconds of input, a save within 1.5 seconds of a click or of a button pressed with the keyboard, or within 2 seconds of the person's own file operation. The notes that the person puts in order count as theirs too; those of a request do not. `outside` is every other change. It is a guess from timing, and the interface says so.
- At the start, the vault is compared with `snapshot.json`, so changes made while Obsidian was closed appear as Outside. A rename is seen as one when size and time are the same.
- What is not written yet is written when Obsidian quits and when its window closes. Obsidian waits for that for at most three seconds.
- Moves are kept in the log but not listed.

## Statistics

The second view of My activity: a board of tiles for the last 7, 30 or 90 days or the last year. It has no ranking and no person, and no device's numbers are joined with another's.

- **One file**, `stats/days.json`: `{version: 2, last, days}`. A day holds counts by source, the words added and removed for each page, changes by hour, steps of tasks and reviews, and keywords. `last` is the last entry of the change log that was counted; at a start, the entries after it are counted without words. The file keeps 400 days. A file of a later version is neither read nor written.
- **Words** are those of the visible text: no properties, no hidden blocks, no targets of links. For the notes that are open and the 64 opened or changed last (each up to 512 KiB in memory), the lines before and after are compared, and only words that changed count; a moved line counts nothing. For all other notes, the difference between the word counts before and after counts. A new note counts all its words. Lines of notes stay in memory and are never written.
- **Drawings** (`*.excalidraw.md`) have no words.
- **Keywords** count pages. A change adds at most 40 words of a note, a day keeps 400, each as `[word, pages, named, keys]`, where a key is a hash of a path and at most 12 are kept. In a period, a word counts each page once. It shows when at least three pages hold it, or when the name of a page does. The board shows 40 keywords of a day and 60 of a period.
- **The score** (活跃度, 0 to 100) is the table in the [README](../README.md#statistics). A part counts each day up to its cap, turns the period into an amount per week, and scores its weight × √(amount ÷ weekly reference), at most its weight. It reads the days since the statistics know anything, at least the last 7 and at most the range. A single day is scored without the rhythm, scaled to 100, each part against a fifth of its weekly reference.
- **The board** is `orbit-core/stats/stats-view.js`. It reads when it is shown and when new numbers arrive while it is shown. A read that stops reporting ends after 15 seconds with **Retry**. Range, layout and tiles are kept on the device.
- **Start.** The change log and then the statistics start as background tasks after the layout is ready, so Obsidian never waits for them.

## Comments

The person comments on their own notes. An agent comments, answers and resolves for the person. Every comment, reply and change is one JSON file that is written once and never changed: `{schema: 1, id, entity: "comment", entityId, at, parents, patch}` (`plugins/orbit-personal/src/comment-store.js`).

- **Records.** The events of a comment fold into the record that the reader of the Team edition takes (`orbit-core/collab/comment-read-model.js`). The first comment of a thread holds the note and the passage; every comment holds the version of the note that it was written on. A comment has at most 20,000 characters, an event at most 64 KiB. A file that does not validate, or one of a newer build, is set aside, and the rest loads.
- **Reading again.** A comment file that cannot be read is read again after 2, 10 and 60 seconds. A note that cannot be read keeps the places of its comments.
- **Writers.** `authors` is `["me"]` for the person, and `["agent", "me"]` with `agent: {harness, model}` for an agent. The person's comments show 你 (You); an agent's show `@<Harness>/<Model>` and `@Agent`.
- **Two devices.** Changes made at once on two devices both stay. Each field takes the last change that no later change follows. For the open state, the note and the passage, the newest wins. If the two texts differ, or one device deleted the comment while the other edited it, the record has a conflict, and the person chooses. A change whose earlier change has not arrived yet is held until it does.
- **Notes.** A thread follows its note when Obsidian renames or moves it. Renames are handled one after the other, from the place where the thread stood before. A note that comes back to a place the thread had before has its comments again, without a write. Every note takes comments, archived and private ones included; Orbit's own files do not. Nothing removes comments by itself.
- **Passages.** A comment on a passage that was rewritten is followed through the versions of the note, from Git, Obsidian Sync and File recovery. The comments read every version (`history-changes.js`); only the history page joins those of half an hour. The sources are asked again 30 seconds after the first miss, when a source connects, and at most every five minutes, only while comments are looked at. When the passage cannot be told, the comment is detached.
- **Agents** use `comment.threads`, `comment.thread`, `comment.select`, `comment.post`, `comment.reply` and `comment.state`, with the fields and answers of the Team edition. The writers never come from the request, and `author` is not a filter. The other `comment.*` requests are the interface's own and write as the person.
- **Repeating a reply.** `requestId`, `expectedTopicHeads` and `expectedSourceHash` on `comment.reply` make a retry on the same device safe. `requestId` becomes the ID of the reply. A repeat must match the thread, the parent, the text, the harness and the model of the first event. A new write is refused with `CONFLICT` while the ID, the thread or the parent waits for an earlier change, or while a file that was set aside names the ID or no comment at all. The Team edition does not take these fields.
- **Interface.** The margin, the marks, the selection button, the structure mode, the sidebar and the thread view are those of `orbit-core/comments/`. `orbit-personal` hosts them as a child plugin with an adapter (`personalAdapter` in `comment-interface.js`): one person who may do everything, no texts about people, no Board view, no permanent deletion. A deleted comment can be taken back for eight seconds in the margin, the sidebar and the thread. Without replies it then leaves the lists: the sidebar, Board and `comment.threads` leave out a thread in which everything is deleted, while `comment.thread` still returns it. The build appends `orbit-core/comments/styles.css` to the plugin's stylesheet.

## History of a note

The page is the shared view `orbit-core/collab/changes-view.js`. `orbit-personal` registers its sources as the capability `changes` (`history-source.js`), so the view never asks Git or Obsidian Sync itself. The versions of all sources stand in one timeline, and each names its source.

- **Git**, when the vault lies in a work tree. The commits that changed the note are listed with renames followed; commits within 30 minutes are one entry. What is saved but not committed is an entry of its own. Orbit only reads, with `orbit-core/node/git-history.js`: no shell, paths as arguments, a limit of 15 seconds, no optional locks, no lazy fetch.
- **Obsidian Sync**, when it is on and connected, through the core plugin's own methods (`getHistory`, `getContentForVersion`). Each is looked for before it is used. The text of a version is read only when it is shown. Names and addresses in Sync's records are never read.
- **File recovery**, when that core plugin is on: its snapshots on this device, read only.
- **Limits.** A version over 1 MiB is not compared. The page shows the newest 300 versions and says so.
- **Problems are states, never error boxes**: Git is missing, there is no repository or no commit, the note is ignored, Sync is not connected or cannot be read. A note without versions says what would give it some.
- The view reads again 1.5 seconds after the note is saved or Git's HEAD moves. A commit that arrived after the last look counts as new. The history writes nothing into the vault; the time and the commit of the last look are kept in the device's local storage.

## Archive and attachments

- An archive moves files and folders into `Archive/<YYYY-MM>/`, or into the folder that a request names, which must lie inside an archive folder. A folder moves whole. A name that is taken gets a number.
- Relative links in the moved notes are adjusted, and a restore gives the original links back.
- A task or choice is archived with the last of its live notes and comes back with the first of them. One that the person archived is not brought back.
- `state/lifecycle-ops--<device>.json` holds the last 1,000 archives and deletions of the device. An entry is written before the first file moves. After a quit in the middle, the next start settles what happened, moves nothing more, and names what stayed. The file `lifecycle-ops.json` of earlier versions is read and never written.
- Moving a page out of the archive by hand counts as a restore. So does an unchanged file that is back at its old place after an archive or a `document.delete`, also when that happened while Obsidian was closed. A new page of that name does not, and a page that was edited meanwhile needs `lifecycle.restore`.
- A deletion uses the trash that the person chose in Obsidian.
- `attachments.json` is derived from the vault and written only when an attachment or its use changes. Notes, canvases and bases are no attachments. While a note or canvas cannot be read, nothing is collected as unused.

## Split View

Split View is the core of `orbit-core/split-explorer/` with an adapter: `personal-suite.js`, `personal-reviews.js` and `personal-strings.js`.

- The section of a file comes from, in this order: its property (`workspace` by default), the rules, whether it is hidden, its folder. `AGENTS.md` is a rule by default.
- `Types` decides whether a page is a log (`Log`, `Changelog`), an agent doc (`Research`, `Summary`) or an ordinary page (every other type). Without `Types`, the tags `orbit/log` and `orbit/agent` count, then the rules `record:` and `audit:`. Marking a page writes `Types`.
- `Orbit/` is always in the Agent section. The settings show no page about Git.

## Getting started guide

- The guide opens by itself when this start created the store. A vault that had a store before records `existing` and opens nothing.
- `guide` in the settings of `orbit-personal` is `shown` when it opened by itself, `dismissed` when the person closed it, or `existing`. If the plugin is turned off while it is open, `shown` stays, and it opens again at the next start.
- It lists the plugins that are turned on and four steps: a first task (done when there is a task), what needs the person, the history of a note, and the agents.

## PDF export

The rule is one sentence: the PDF looks like the note on screen.

- **The same renderer, the same styles.** Obsidian's own renderer draws the note into a hidden window, inside the same elements as Reading view. The app's stylesheets are copied from their text. Rules for `screen` are kept, rules for `print` dropped, unless the person asks for the print rules of the theme.
- **Paper is CSS.** Page size, margins, header and footer are an `@page` rule. Tables, formulas and long lines of code are made to fit.
- **Text in every script.** On macOS, the app draws Chinese, Japanese and Korean text with a hidden system font that a PDF cannot hold. The print window names public fonts after every font list (`src/print-document.js`).
- **After printing**, the file's bookmarks and character tables are corrected in an addition at its end (`src/print-document.js`, `src/cjk-text.js`), so that a search finds the characters that were written and not a radical that looks the same. The name of the font decides where fonts draw a radical in different ways.
- **The preview is the file.** Export waits for the preview of the options as they stand. The file is that preview, or its page range printed again. A page range belongs to one export and is not remembered.
- **One PDF for each note** exports whole notes and never replaces a file.
- **Obsidian's own export is replaced, not removed.** Orbit PDF replaces one method of the note view while it is on and puts it back when it is turned off.
- **Nothing in the vault.** Orbit PDF writes the PDF where the person saves it, preview files in the system's temporary folder, and its settings. A settings file that cannot be read is copied and never replaced by an export.
- **Obsidian's internals**: the hidden window and the print request are those of Obsidian's own export. `src/print-document.js` is the one place that knows them.

## Diagrams, projects and cards

- **Orbit Diagrams** colors the diagrams that Obsidian draws and adds two code blocks, `heatmap` and `orbit-folders`. It sends nothing.
- **Orbit Projects** reads `Orbit/projects.json` again before each change; a file that cannot be read is never written over. A connection follows when its folder is renamed. For the login it asks `gh auth token`, then `git credential fill`, then Obsidian's secret storage.
- **Publishing** sends the visible text of a note as one issue and updates that issue from then on. Hidden text, properties, queries (Dataview, Bases, Tasks, Obsidian's search and Orbit's own blocks), links and pictures of the vault, and addresses of this computer and its programs stay behind. Notes in private, hidden or Orbit's own folders are not published, also not to a default repository, unless the private folder itself is connected. What was sent and not recorded yet is kept on the device, so a lost answer does not open a second issue.
- **Orbit Cards** changes only links alone on their line, never examples in code, formulas, comments or properties, and never a title that the person wrote. Before each request it refuses addresses of the own computer and network, including `198.18.0.0/15`, and connects to the address that it checked. It keeps 300 cards.

## Requests of agents

`agent.mjs` sends one JSON request to the running plugins and prints the answer. `notify.*` goes to Orbit Notify, `projects.*` to Orbit Projects, `cards.*` to Orbit Cards, and everything else to `orbit-personal`. The [README](../README.md#agents) describes fields and answers. The complete list:

| Group | Requests |
| --- | --- |
| Tasks | `workspace.query`, `workspace.scan`, `workspace.canvas`, `workspace.migrate`, `task.create`, `task.update`, `task.toggle`, `task.link`, `task.unlink`, `history.query`, `board.layout.get`, `board.layout.set`, `scope.get`, `scope.set`, `reminders.list` |
| Choices | `choice.list`, `choice.get`, `choice.create`, `choice.update`, `choice.conclude`, `choice.archive`, `choice.delete`, `choice.restore` |
| Reviews | `review.list`, `review.get`, `review.request`, `review.revised`, `review.approve`, `review.changes` |
| Properties | `document.normalize`, `document.normalizeAll`, `document.undoNormalize` |
| Archive | `lifecycle.impact`, `lifecycle.archive`, `lifecycle.restore`, `lifecycle.scan`, `lifecycle.collect`, `lifecycle.health`, `document.archive`, `document.delete`, `document.restore`, `document.attachments`, `document.health` |
| Comments | `comment.threads`, `comment.thread`, `comment.select`, `comment.post`, `comment.reply`, `comment.state`, `comment.query`, `comment.capture`, `comment.add`, `comment.edit`, `comment.resolve`, `comment.reattach`, `comment.open` |
| Notices | `notify.review`, `notify.list`, `notify.read`, `notify.stats` |
| Projects | `projects.list`, `projects.set`, `projects.status` |
| Cards | `cards.switch`, `cards.resize`, `cards.refresh` |
| Upkeep | `diagnostics.recent`, `diagnostics.stats`, `diagnostics.flush`, `maintenance.rebuild` |

A refusal has a code that stays the same, such as `CONFLICT`, `NOT_FOUND`, `NOT_READY` or `INVALID_ARGUMENT`, and a sentence that may change.

## Vaults of earlier versions

- **0.0.2 to 0.0.9** kept the tasks in `Orbit/任务.md` and in quarter pages, which are found by the property `orbit_kind: tasks`. The first start takes them into `Orbit/data/tasks/` and removes them from the pages; other text on the pages stays. `migratedSchema: 2` in the marker says that this is done.
- **0.0.1** kept its records in `Collaboration/` and used the plugin ID `orbit-identity`. No code moves its records any more; 0.0.9 was the last version that did. The installer refuses such a vault, changes nothing and names the way: install 0.0.9, start Obsidian once, then install this version.
- With Obsidian Sync turned on, a first start waits for at most a minute until Sync has nothing left to download, so that a second device receives the store instead of making one.

## Code rules

- `core/` holds what two plugins share. A module that only one plugin uses lives in that plugin's `src/`.
- **Network.** The six offline plugins make no request. Obsidian Sync's versions are read through its core plugin. Orbit PDF reads the app's stylesheet from the app's own address (`app://`).
- **Processes.** Only two modules may name `child_process` (`PROCESS_MODULES` in `build.mjs`): `orbit-core/node/git-history.js` in `orbit-personal`, to read Git, and `plugins/orbit-projects/src/auth.js`, for the GitHub login. The build refuses any other.
- No file holds a field that names a person.
- No comments in code, tests or stylesheets, apart from a hashbang. Names say what a thing is, a rule is a test, and reasons go into the commit message or into these documents.
- A plugin's `styles.css` holds its own rules only. The styles of the kit come from `orbit-core/ui/kit-styles.js`, once for each window. Each plugin that uses the kit calls `closeOverlays(this)` and `releaseKitStyles(this)` when it unloads. Orbit Diagrams and Orbit Cards carry no kit stylesheet.
- `onload` awaits at most one batch of reads. A view paints first and loads afterwards. Work after the layout is ready goes through the startup scheduler, a busy control through `runBusy`.
- Text of the interface goes through `t()` (`orbit-core/runtime/i18n.js`) with the English text as the key. The Chinese is in `orbit-core/locales/personal/`, `orbit-core/locales/shared/` or the plugin's `src/catalog.js`. Split View, Orbit Diagrams and Orbit Cards keep both texts in tables beside their code.
- A failure in the background becomes a problem in the status bar or a diagnostic record, never a popup.
- Shared code lives in `orbit-core/` and comes from the Team edition's branch with `npm run sync:core`. A bundle carries no module of `orbit-core/collab/` or `orbit-core/locales/collab/` except those that `SHARED_COLLAB_MODULES` in `build.mjs` lists for it. A change of that list is a change of this document:

  | Plugin | Modules of `orbit-core/collab/` |
  | --- | --- |
  | `orbit-board` | `closed-draft` |
  | `orbit-notify` | `agent-identity`, `agent-tags`, `excerpt`, `flash`, `identities`, `person-style`, `reveal` |
  | `orbit-personal` | `agent-identity`, `agent-tags`, `anchor-follow`, `anchor-track`, `assignees` (always empty here), `changes`, `changes-view`, `closed-draft`, `comment-anchor`, `comment-origin`, `comment-read-model`, `comment-records`, `comment-render`, `comment-selector`, `document-state`, `editing`, `excerpt`, `flash`, `history-source`, `identities`, `mentions`, `notification-links`, `passage-place`, `person-style`, `piece-index`, `reveal`, `row-match`, `row-weigh`, `structure`, `text-rows`, `ui-kit`, `version-map` |
