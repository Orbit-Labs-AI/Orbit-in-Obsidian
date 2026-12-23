# Orbit in Obsidian Personal: design

What Orbit in Obsidian Personal is from 0.0.2 on, and the rules its code follows. The user guide is the [README](../README.md); [development.md](./development.md) covers building, checking and releasing.

## One person

Orbit in Obsidian Personal serves one person in their own vault. Every task, every review and every notification is theirs, so the product has no notion of other people:

- **No people.** No account, login, member, author, assignee, owner, creator, editor, reviewer list, permission, admin or maintainer: not in the interface, not in a file the plugins write, not in a request an agent sends.
- **No `@`.** An `@name` in a note is plain text. Nothing parses, highlights, completes or stores mentions.
- **No team features.** No decisions or votes, no discussion threads of a team, no posts, no team settings, no device readiness, no folder owners, no member folders, no releases, no sync engine. Comments on the person's own notes (see [Comments](#comments)) are the one exception, from 0.1.0; Git is only read, by the history page.
- **No team wording.** No interface text, generated file or command says team, collaboration, member, assignee, owner, author, mention, permission, decision or vote (Chinese: 团队, 协作, 成员, 负责人, 所有者, 作者, 提及, 权限, 决策, 投票, 讨论, 分配, 与我相关). The one exception is the word comment (评论), which the comments on the person's own notes need (from 0.1.0); 讨论 stays banned.

The code keeps no identity, with one exception: comment records name their writer as the Team's records do, with the fixed placeholder `me` for the person (the same in every vault; it names nobody and is never shown), so one read model serves both editions and records can move to a team vault later.

## Plugins

| ID | Name | Tier | Holds |
| --- | --- | --- | --- |
| `orbit-personal` | Orbit in Obsidian Personal | Offline core | The record service: the store, structured Task DB, Choice Log, document lifecycle & attachment registry, vault scan, reminders, reviews, comments, shared router, settings, agent bridge, text width slider, note history and getting started guide |
| `orbit-board` | Orbit Board | Offline core | Tasks (list, table, board, whiteboard) with inline detail pane, Choices tab, Reviews tab and Comments tab |
| `orbit-notify` | Orbit Notify | Offline core | To-dos, Choice Log revisits, notices from agents, comments, extensible `registerProvider` sections, system banners, the activity view with async change log and local statistics |
| `orbit-split-explorer` | Orbit Split View | Offline core | The file explorer in a Human and an Agent section |
| `orbit-diagrams` | Orbit Diagrams | Offline core | Offline Mermaid and Pele diagram renderer (zero UI Kit CSS) |
| `orbit-pdf` | Orbit PDF | Offline core | Standalone PDF export: hidden print window, preview dialog, Obsidian export replacement (works without `orbit-personal`) |
| `orbit-projects` | Orbit Projects | Optional (`--with-network`) | Personal repository workspace (`Orbit/projects.json`), GitHub Issue/PR status & inline diffs, sanitized publications (`Orbit/data/publications/`), Notify provider |
| `orbit-tweet-card` | Orbit Cards | Optional (`--with-network`) | Cached X/Twitter and web link cards with private/Fake-IP refusal (zero UI Kit CSS) |

Board, Notify, Split View and Projects reach the record service as `app.plugins.plugins["orbit-personal"]?.api` on every use and share the cross-plugin router on `app[Symbol.for("orbit.shared.v1")].router`. Orbit PDF runs standalone even without `orbit-personal` enabled, falling back to Obsidian's UI language and reading its own bundled kit. Orbit Diagrams and Orbit Cards carry zero UI Kit stylesheet rules.

The record service's state is `api.status()`: `{ state, message }` with `state` one of `starting`, `ready`, `failed` (the start stopped; `message` says why, and a refresh tries again) or `stopped` (the plugin was turned off). `api.ready()` stays true only for `ready`. `orbit-personal:changed` fires as soon as the first scan is in, before the reminder state of the person's devices has loaded. `api.settle()` runs a scan that is due at once (a vault event is followed by a scan 900 ms later) and otherwise reads nothing; Board calls it before an action. `api.refresh()` reads the vault again and serves an explicit refresh only.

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
    comments/<YYYY-MM>/<event>.json  comments: one file per comment, reply or change, written once
```

- A device writes only files that carry its own device ID, so two devices of the person never write the same file and a sync tool has nothing to merge. Readers combine the devices' files; the newest value wins.
- The task list is found by its property `orbit_kind: tasks`, not by its path: the person may move or rename it. A new one is created at `Orbit/任务.md`.
- Device-local data never enters the vault: diagnostics (`<config>/plugins/orbit-personal/diagnostics/<YYYY-MM>.jsonl`), scan and index caches (the plugin folders), Notify's change log (`<config>/plugins/orbit-notify/activity/<device>/`), Notify's statistics (`<config>/plugins/orbit-notify/activity/<device>/stats/<YYYY-MM>.json`, one file per month, and `stats/backfill.json`, which notes the first run) and Notify's delivery state (`<config>/plugins/orbit-notify/delivery/<device>.json`: which banners were sent, and the notices from agents). A plugin's `data.json` holds only what the person sets, because a sync tool may carry it to other devices.
- Notify's change log holds no text: paths, task IDs, times and kinds of change. Its `snapshot.json` keeps each watched file's modification time and size, and for a note whose words the statistics counted the number of its words (`[mtime, size, words]`). The statistics hold counts per day (note changes by source, pages created and deleted, attachments added, tasks created and completed, review steps, note changes by hour; per page the words added and removed by source) and the day's keywords (at most 400 words, each with the number of pages it was written on that day, whether a page's name holds it and short keys of those pages, hashes of their paths, at most 12), never lines or sentences; `stats/backfill.json` notes the first run and the last entry of the change log that was counted. Line fingerprints (hashes) and the lines of the notes open in an editor and of the 64 notes changed or opened last stay in memory for the session and are never written. A device keeps the current month of statistics and the 13 months before it, counted from the newest month it holds: a clock more than a month past that month removes nothing. Statistics files of a later version are neither read nor written, and a later `backfill.json` stops the counting. Files of version 1, whose keywords counted how often a word was written, are read without their keywords.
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
| `tasks` | `Orbit/任务.md` (legacy task list path, migrated once into `tasksDb`) |
| `projects` | `Orbit/projects.json` (optional Orbit Projects workspace config) |
| `canvases` | `Orbit/画布` |
| `data` | `Orbit/data` |
| `scope` | `Orbit/data/scope.json` |
| `docMeta` | `Orbit/data/doc-meta.json` |
| `attachments` | `Orbit/data/attachments.json` |
| `tasksDb` | `Orbit/data/tasks` (`<YYYY-MM>/local--<device>.jsonl`) |
| `choices` | `Orbit/data/choices` (`<uuid>.json`) |
| `publications` | `Orbit/data/publications` (`<uuid>.json`) |
| `history` | `Orbit/data/history` |
| `explorer` | `Orbit/data/explorer` |
| `state` | `Orbit/data/state` |
| `comments` | `Orbit/data/comments` |

## Tasks

- A task is a block of the task list: an `<!-- orbit-task:{json} -->` line, a checkbox line `- [ ] title ^orbit-<id>`, a meta line and a content region, inside `<!-- orbit-tasks:begin -->` … `<!-- orbit-tasks:end -->`, under one of six status sections.
- Task fields: `id`, `title`, `status` (`backlog`, `todo`, `in-progress`, `in-review`, `done`, `canceled`), `priority`, `due`, `labels`, `project`, `cycle`, `parentId`, `related`, `blockedBy`, `links`, `note`, `rank`, `archived`, `createdAt`, `updatedAt`, `version`. Nothing about people.
- The task list's properties: `orbit_kind: tasks`; a quarter page adds `orbit_period: <YYYY>-Q<n>`.
- Every checkbox (`- [ ]`) of a note in the scan scope is listed as well. Its text is read as it is; `@name` and `#tag` mean nothing. Board can tick it and rename it; a checkbox whose line is longer than a title (300 characters) is renamed only in its note, so no text is cut.
- Board shows the task list by default; a switch adds the notes' checkboxes. There is no "related to me".
- The task list and its quarter pages are always read. Of the other notes in the scan scope a scan reads at most 5,000 (`maxFiles` of the scope): over that, only the notes whose metadata in Obsidian's index shows a checkbox (or is not known yet), and of those the 5,000 changed last. The index lists at most 10,000 items; the checkboxes of further notes are left out. Either limit is the status issue `scope-size`, never an error that stops the start.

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
- Notify renders page review titles as literal filenames. Titles and folder paths wrap to the inbox width.

## Statistics

The activity view has a second view, the statistics (动态 | 统计): a board of tiles for the last 7, 30 or 90 days or the last year, over the whole vault. It has no ranking, no person and nothing to narrow to; the graph of related folders links top-level folders that changed on the same days. Everything in it is counted on this device, from this device's change log, and each device keeps its own numbers: they are never merged with another device's.

- **Two sources**, as the change log tells them apart (see [Reminders and notifications](#reminders-and-notifications)): Me (`local`) and Outside (agents, other programs, a sync tool, what changed while Obsidian was closed).
- **Words come from line comparisons.** A note's words are those of its visible text below the properties block: hidden blocks (`%% … %%`, `<!-- … -->`, also across lines) and the targets of links do not count. When the change log writes a batch, each note it added, edited or moved is read again and compared with the version counted before, in the first way that applies:
  1. *Text.* For the notes open in an editor and the 64 notes changed or opened last, the statistics keep the lines in memory, never on disk. The measure is the lines' size in memory (2 bytes per UTF-16 code unit): at most 512 KiB per note and 16 MiB in all, the notes open in an editor included. Over the total, the notes that are not open go first, oldest first; a note that does not fit, alone or beside the open notes, is not kept and not read again until it changes, and counts the second way. The lines are taken when a note opens or is first typed in, if the file on the disk still has the size and modification time that the change log knows, and after each comparison. Each removed line pairs with the added line that shares the longest start and end, and the pair is compared word by word (`core/stats.js` `lineDelta`): only the words that changed count, so one changed word counts one word and two edits in one line count their own words; a paragraph typed across several saves adds up; and a word made bold or linked, punctuation, a ticked box, a renumbered list or a link rewritten after a rename count nothing.
  2. *Fingerprint.* Every other note is read once after the start (notes up to 1 MiB, in idle moments) into a fingerprint of its lines in memory. A changed line counts all its words as removed and added, unless its visible words are the same (then only the difference of its words counts).
  3. *Net change.* A note with neither (it changed before it was read: while Obsidian was closed, or right after the start) counts the difference of its word count against the snapshot's, once.

  A moved paragraph counts nothing and properties count nothing; a new note counts all its words and a deleted note removes its words. A drawing (a note named `*.excalidraw.md`, or whose properties hold `excalidraw-plugin`) is no page of words: its saves count as note changes, without words, keywords or a page of the day.
- **Words are known from the first run on.** `stats/backfill.json` notes the day the statistics first ran on this device (`wordsFrom`) and the last entry of the change log that was counted. At every start the entries after it (a session of another build, up to the log's 120 days) get their counts, without words, also on a day that already has a record. Once, after the first reading of the notes, the days before the log's first entry and before the first run, at most 365 days back, are estimated from file times: a note created that day (its creation time) is a page created, a note last changed that day (its modification time) a changed page, both without words, because what was in the vault before counting began is nobody's writing of that day. These days are marked estimated (≈ in the daily table), and a day that has a record is never overwritten. While the first reading runs, the line under the board says so.
- **Recorded days only in what sums a period.** The figures and their comparison with the period before, active folders, active hours, related folders and the keywords of a period count the days that were recorded. A day estimated from file times shows in the heatmap (by pages changed) and as a row of the daily table (≈) only; a figure's line and the trend give it no value.
- **Keywords count pages, not occurrences.** The keyword cloud says what the person worked on, not what one long or imported text holds. A word counts once for a page and day, however often the page's new text repeats it, and the words of the page's name (its file name without `.md`) count for that page too; on one day a word counts on at most 12 pages. The value of a word in a day or a period is the sum of those pages. A word is kept only when a page's name holds it or when the new text of at least three different pages holds it within the day or the period, one page on several days being one page: the words of fewer pages are those pages' own subject matter (an article and its draft), not a subject of the work. Words of any subject (可以, 问题), numbers, version-like terms (`v0.0.7`, `0.1.0`) and file-name codes (`_v2_261110`, `h264`) are left out. A day's record keeps 400 words as `[word, pages, named, keys]`: on how many pages, 1 when a page's name holds the word, and the keys of those pages (`core/stats.js` `pathKey`, a hash of the path, joined by spaces), so that a page counts once a day and a period tells one page on several days from several pages; `rankTerms` sums the days. Over 400 words a day, the words on one page that no page's name holds give way, the page that holds the most of them first and its oldest first: one long or imported text cannot push out the words of other pages, and no word loses its place by where it falls in the alphabet. A page renamed keeps its keys of the rename's day under its new path (earlier days keep the old path's key, so across days a renamed page counts as two). The keywords tile's ⓘ gives the rule in short, and its table counts the pages written on. Obsidian's names for a note that has no name yet (Untitled, 未命名, with a number) give no name terms (`nameTermsOf` in `core/stats.js`).
- **The score** (活跃度, 0–100) is an open table, the same for every range:

  | Part | Weight | What counts | Weekly reference | Daily cap |
  | --- | --- | --- | --- | --- |
  | Writing | 40 | words the person added | 5,000 | 3,000 |
  | Outside | 10 | words added from outside | 30,000 | 10,000 |
  | Reviews | 15 | approvals and requests for changes | 5 | – |
  | Tasks | 20 | tasks completed, and half of the tasks created | 8 | – |
  | Rhythm | 15 | active days | 5 | – |

  A part counts each day up to its daily cap, turns the period's amount into an amount per week and scores its weight × √(amount per week ÷ weekly reference), at most its weight: half its weight at a quarter of the reference. The score adds the parts up. It reads only days with real word counts: from the first run on and not estimated, at least the last 7 days and at most the range; a day of that span before the first run counts as empty. A day of the heatmap shows its own score (the parts without the rhythm, scaled to 100, each against a fifth of its weekly reference); an estimated day or a day before the first run shows how many pages changed. The board says that the score reflects how much is put in, not the quality of the work.
- **An active day** is a day on which the person changed a note in Obsidian on this device, or created or completed a task, or took a review step. Changes from outside alone make no active day, and neither does a day estimated from file times (file times cannot say who changed a note). The heatmap counts active days and runs by the same rule (each day of its data says whether it was active).
- **Choices.** The view, the range, the layout, the hidden tiles and each tile's metric or table are this device's, in Obsidian's local storage (`orbit-notify-device`, field `activity`). The board reads when it is shown, and again, quietly, when the statistics report new numbers (at most every 10 seconds) while it is shown. Quiet reads join: news that comes while a read runs leads to one more read after it, never to a read that replaces it, and a quiet read never marks the Refresh button. A tab restored at start waits, showing the board's skeleton, until the change log has started (Obsidian has loaded the vault).
- **Loading.** The board is the shared `orbit-core/stats/stats-view.js` on the shared load state: `load({ days, refresh, onProgress, signal })` is `plugin.statsData`, which reports each stage as progress and stops when the board aborts the read. A read that stops reporting ends after 15 seconds with Retry. No tile holds a spinner of its own.
- **Start.** Notify opens the change log and then the statistics as two background tasks of the shared startup scheduler (`orbit-core/runtime/startup.js`) right after the layout is ready, never inside Obsidian's layout-ready callback, so the layout never waits for a pass over the vault.
- **Written on quit.** Orbit Notify writes the change log's open batch and the statistics on Obsidian's quit event and on the window's `pagehide`, and from `pagehide` on writes each change at once, because the save of an editor that a quit starts ends after the page hid. It never listens to `beforeunload`: with a plugin's listener there, Obsidian's quit, when it first has to save an editor, closes the window but leaves Obsidian running on macOS.

## Agent requests

`agent.mjs` sends one JSON request to the running plugins. Operations: `comment.threads`, `comment.thread`, `comment.select`, `comment.post`, `comment.reply`, `comment.state` (see [Comments](#comments)), `workspace.query`, `workspace.scan`, `task.create`, `task.update`, `task.toggle`, `task.link`, `task.unlink`, `scope.get`, `scope.set`, `reminders.list`, `review.list`, `review.get`, `review.request`, `review.revised`, `review.approve`, `review.changes`, `diagnostics.recent`, `diagnostics.stats`, `diagnostics.flush`, `maintenance.rebuild`, and Notify's `notify.review`, `notify.list`, `notify.read`, `notify.stats` (the statistics of 7, 30, 90 or 365 days, as the board reads them).

## Comments

The person comments on their own notes, and an agent comments, answers and resolves for the person. Each comment, reply and change is one JSON file, written once and never changed: `Orbit/data/comments/<YYYY-MM>/<event>.json` with `{schema: 1, id, entity: "comment", entityId, at, parents, patch}` (`plugins/orbit-personal/src/comment-store.js`). A device only adds files, so Obsidian Sync and Git never merge one; a temporary dot file, renamed into place, keeps a half-written file out of every reader.

- **Records.** The events of a comment fold into the record that Orbit in Obsidian Team's read model reads (`orbit-core/collab/comment-read-model.js`): `values` with the fields of Collab's one comment format (`documentId`, `parentId`, `anchor`, `text`, `resolved`, `deleted`, `authors`, `agent`, `origin`, `range`), `history`, `heads` and `conflicts`. A thread's first comment holds the anchor (the note and the passage), its range by both ends and, for a structure, its fingerprint; every comment and reply holds its origin (the version of the note, SHA-256 and Git blob ID, and the passage as it stood). The shared validators check every file; a file that does not validate, or one of a newer build, is set aside and the rest loads.
- **Writers.** `authors` is `["me"]` for the person and `["agent", "me"]` with `agent: {harness, model}` for an agent; a comment keeps the writers of its creation, and each later change records its own. The person's comments show no writer; an agent's show the tags `@<Harness>/<Model>` and `@Agent`.
- **Two devices.** Changes made at once on two devices both stay: the record has two heads, a field they set differently is a conflict, and the next change made over both heads settles it. A change whose earlier change has not arrived yet is held until it does.
- **Notes.** A thread follows its note when Obsidian renames or moves it (one change per thread, written by the device that saw it). Every note outside the store folder takes comments, archive and private folders included: the adapter gives `store: "Orbit"` and no `excluded`, so the shared anchor rule (`commentPath` in `orbit-core/collab/comment-anchor.js`) refuses only the store. The record service installs its edition (`useEdition`) at load, before the store reads any record, because the validators check anchors with it. A commented note moved into the store, deleted, or renamed outside Obsidian leaves its threads untouched at their last place, marked as a note that is gone. A note that comes back to that place has them again, and so does a note that comes back to a place the thread had before (a restore by Git or Obsidian Sync after an archive move, where no rename reaches this device): when the thread's current path holds no file, its earlier paths, newest first, are tried, and nothing is written. A `path` filter of `comment.threads` that names an earlier path finds the thread, whose output always gives the current path. The comment interface finds the places again when a file is created on a path a thread has or had. Nothing removes comments by itself, and the 24-month rule of device history does not apply: comments are the person's writing.
- **Agents** use `comment.threads`, `comment.thread`, `comment.select`, `comment.post`, `comment.reply` and `comment.state` with the parameters and answers of Orbit in Obsidian Team, so one agent works in both editions. `agent` is required to write; the writers are never taken from the request; `author` is not a filter (one person).
- **Retrying an agent reply.** Personal accepts an optional lowercase UUIDv4 `requestId` together with `expectedTopicHeads` and `expectedSourceHash` on `comment.reply`. It uses that ID as the reply ID. The writer comes from the explicit `agent`. A replay matches the creation event's thread, parent, text, harness and model. The comment store serializes this lookup with the first write on the local device. A new write is refused (`CONFLICT`) while the request ID, the thread or the parent waits for a missing earlier change, or while a set-aside file names the request ID or no entity at all; a set-aside file of another comment does not stop it. These fields are an exception to the shared parameters above: Orbit in Obsidian Team's `comment.reply` does not take them. See the [request fields](../README.md#agents).
- **Interface.** The margin with its two page buttons (comments, history), the editor and Reading view marks, the selection button, structure mode, the popover, the Comments sidebar and the thread view are Orbit in Obsidian Team's, from `orbit-core/comments/` (`CommentsCorePlugin` with an edition adapter, contract in that folder's README). `orbit-personal` hosts them as a child plugin (`PersonalComments` in `src/comment-interface.js`), so the record service's own `api`, settings and events stay as they are; its commands are `orbit-personal:comment-selection` (Mod+Shift+M), `comment-structure` (Mod+Shift+K), `comment-document`, `show-sidebar` and `toggle-margin`. The adapter: one person who may do everything (`can` is true), no texts about people (`replying-to` is empty; the person's comments are labelled 你/You), no Board view of comments (`board: false` hides the Board tool and bubble), no permanent deletion (`purge: false`: Delete marks a comment deleted and Restore brings it back, since files are only added), the history button opens the history page, the margin settings live under `comments` in `orbit-personal`'s `data.json`, and notes that take no comments (`hidden`) get no margin. `CommentInterface` gives the core the comment API over the store: the note's hash, places of threads found again after every change, captures with their range, and writes as the person with the heads read; an agent's tags never carry the person. The interface's stylesheet is `orbit-core/comments/styles.css`, which the build appends to `orbit-personal`'s `styles.css` (`SHARED_STYLESHEETS`).
- **Copying.** Copy comment reads the displayed record’s original Markdown and writes it to the clipboard of its window. The preview length and the ability to edit the comment do not affect copying.

## History of a note

The history page shows how a note changed, with the same detailed diff as Orbit in Obsidian Team's edit history: a rail of versions (newest first, a lane per source), the change of one version or of a range of versions, unified or side by side, with or without the properties, and **Highlight in the note**. It opens from the command **Show the history of this note** and from a note's file menu. The page is the shared view `orbit-core/collab/changes-view.js`; Orbit in Obsidian Personal registers its sources as the capability `changes` (`plugins/orbit-personal/src/history-source.js`), so the view never asks Git or Obsidian Sync itself.

A note's history comes from up to three sources, merged into one timeline by time; each version shows its source as its lane and in the filter (来源):

- **Git**, when the vault lies in a Git work tree (also inside a larger repository: the vault's place in it comes from `git rev-parse --show-toplevel --show-prefix`). The commits that changed the note, renames followed, grouped as Orbit in Obsidian Team groups them (one entry for the commits within 30 minutes); a note that entered the vault from elsewhere in the repository starts its history there. When the saved note differs from its version in the last commit, an entry **Not committed** (未提交) shows the difference. Orbit in Obsidian Personal reads Git only: `rev-parse`, `log`, `cat-file`, `check-ignore`, with the reader of Orbit in Obsidian Team (`orbit-core/node/git-history.js`: no shell, paths as arguments, a 15-second timeout, at most 1 MiB per version, optional locks off, no lazy fetch). It never stages, commits, fetches or pushes and never writes into `.git`.
- **Obsidian Sync**, when the Sync core plugin is on and connected to a remote vault: the versions that Sync keeps for the note, through the core plugin's own interface (`getRemoteVaultId`, `getHistory(path, last)`, `getContentForVersion(uid)`, as Obsidian 1.15's own version history calls them). The history pages as Obsidian does, follows a rename to the earlier path, and reads a version's text only when the page shows it. Each method is detected before use; without one the page says "Sync's version history is not available in this version of Obsidian." Usernames and email addresses of Sync's records are never read.
- **File recovery**, when that core plugin is on: the snapshots that it keeps of this device (by default every 5 minutes while a note changes, for 7 days), read with one read-only query of its database; identical snapshots in a row count once.

Without any source the page says what would give the note a history. Problems are states, never error boxes: Git not installed, no repository, no commits yet, a note that Git ignores or that no commit holds, a shallow clone (the history may stop early), Sync not connected, its history unreadable (offline). The view reads again 1.5 seconds after the note is saved or Git's HEAD moves. Nothing of the history is written anywhere.

## Getting started guide

- **Once, for a new vault.** The guide opens by itself when this start of Orbit in Obsidian Personal created the store (`ensureStore` found no marker). A vault that held a store before, an update or a second device whose store arrived by sync, records `existing` and opens nothing.
- **Recorded in the settings.** `guide` in `orbit-personal`'s `data.json`: `shown` when it opened by itself, `dismissed` when the person closed it (its button, Escape, a step's button), `existing` as above. Only a person's close records `dismissed`; an unload or a quit leaves `shown`, so the guide opens again at the next start. The command **Open the getting started guide** and the settings' **Getting started** open it whatever is recorded, in the main window (also from the Settings window).
- **Contents.** The plugins that arrived (enabled ones only) and four steps: a first task (done when a task exists), what needs you in Notify, the history of a note (its button needs an open note), and the agents. A step's button closes the guide and opens its place.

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
- The six offline core plugins make no network request. The build allows `child_process` only in `PROCESS_MODULES`: `orbit-core/node/git-history.js` inside `orbit-personal` (read-only `git` commands for note history) and the optional `gh` CLI authentication helper inside opt-in `orbit-projects`; `build.mjs` refuses any other module or bundle that names `child_process`. Obsidian Sync's versions are read through the Sync core plugin, which asks Obsidian's servers itself; Orbit opens no connection. Two things ask the operating system for something: **Open System Settings** in Notify opens the system's notification settings page, so the person can allow banners; and Orbit PDF shows the system's save dialog and, when the person wants it, opens the PDF it has just saved. Orbit PDF reads the app's own style sheet from the app's local address (`app://`), never from the web. Optional `orbit-tweet-card` refuses loopback, RFC1918, link-local and Fake-IP (`198.18.0.0/15`) targets before any fetch.
- No file the plugins write holds a field that names a person.
- No comments in code, tests or stylesheets, apart from a hashbang: names say what a thing is, a rule is a test, and rationale goes to the commit message or to these documents (`test/comment-policy.test.mjs`).
- A plugin's `styles.css` holds its own rules only. The kit's layers come from `orbit-core/ui/kit-styles.js`, once per window for all plugins; each plugin calls `closeOverlays(this)` and `releaseKitStyles(this)` when it unloads, so turning the plugins off removes the kit's styles.
- `onload` registers and awaits at most one batch of reads; a view paints in `onOpen` and loads afterwards; work after the layout is ready goes through the startup scheduler; a busy control goes through `runBusy`, a load through the shared load state.
- Interface text goes through `t()` (`orbit-core/runtime/i18n.js`) with the English text as key and the Chinese text in `orbit-core/locales/personal/` (and the shared catalogs it includes). A catalog holds only keys the code uses.
- A background failure becomes a status issue of the record service or a diagnostics record, never a popup.
- Derived from Orbit Collab 0.1.0-dev.6 (`orbit-collab` commit `7f999be`). Shared code lives in `orbit-core/` and comes from Orbit in Obsidian Team's tree with `npm run sync:core`. A bundle carries no module of `orbit-core/collab/` or `orbit-core/locales/collab/` except those that `SHARED_COLLAB_MODULES` in `build.mjs` lists for it, each free of people (today, in `orbit-personal`, the history page's `changes`, `changes-view`, `editing`, `excerpt`, `flash`, `person-style`, `reveal`, `ui-kit` and the comments' `agent-identity`, `agent-tags`, `anchor-follow`, `anchor-track` with its parts `passage-place`, `piece-index`, `row-match`, `row-weigh`, `text-rows` and `version-map`, `assignees` (always empty here: no record holds one), `closed-draft`, `comment-anchor`, `comment-origin`, `comment-read-model`, `comment-records`, `comment-render`, `comment-selector`, `document-state`, `history-source`, `identities`, `mentions`, `notification-links`, `structure`; in `orbit-notify`, `agent-identity`, `agent-tags`, `excerpt`, `flash`, `identities`, `person-style`, `reveal`; `orbit-core/comments/` is the comment interface itself); a change of that list is a change of this document.
