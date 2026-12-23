# Orbit in Obsidian Personal

English | [简体中文](./README.zh-CN.md)

Orbit in Obsidian Personal is eight Obsidian plugins (six offline core + two optional network add-ons) for one person's vault: structured tasks with an inline detail pane, a single-user Choice Log, reviews of pages your agents wrote, to-dos with due-date banners, the history of each note, comments on your notes, single-user document lifecycle and attachment auto-registry, offline diagrams, a file explorer split into your own notes and your agents' files, standalone PDF export, plus optional personal Projects and Link Cards.

Every task, choice, review and notification in it is yours. So nothing names a person: there are no accounts, no assignees or authors, and an `@name` in a note is plain text. The vault does not have to be a Git repository, and syncing stays with whatever you already use, such as Obsidian Sync.

**Current version: 0.0.11.** Obsidian desktop 1.14 or newer; earlier releases were checked on Obsidian 1.15.0 and 1.15.1 on macOS.

| Plugin | In Obsidian's list | Tier | What it does |
| --- | --- | --- | --- |
| `orbit-personal` | Orbit in Obsidian Personal | Offline core | The record service behind the other plugins: structured Task DB, Choice Log, document lifecycle & attachment registry, reminders, reviews, comments, note history, agent bridge, text width slider and getting started guide. |
| `orbit-board` | Orbit Board | Offline core | Your tasks in list, table, board and whiteboard layouts with an inline detail pane; note checkboxes; Choice Log tab; Reviews tab; Comments tab. |
| `orbit-notify` | Orbit Notify | Offline core | To-dos for due/overdue tasks, pages waiting for review and Choice Log revisits, with system banners; agent notices; agent comments; **My activity** and local writing statistics; extensible inbox providers. |
| `orbit-split-explorer` | Orbit Split View | Offline core | The file explorer in a Human and an Agent section over the same folders, with top-level folder icons, drag-and-drop moves, archiving, reviews list and undo history. |
| `orbit-diagrams` | Orbit Diagrams | Offline core | Renders Mermaid and Pele diagrams cleanly offline in Reading view and Live Preview (zero UI Kit stylesheet overhead). |
| `orbit-pdf` | Orbit PDF | Offline core | Standalone PDF export that looks like the note on screen (works even without Orbit in Obsidian Personal enabled), with CJK support, live preview, page ranges, bookmarks, headers and footers. |
| `orbit-projects` | Orbit Projects | Optional (`--with-network`) | Personal repository workspace stored in `Orbit/projects.json` with GitHub Issue/PR status, inline diffs, sanitized publications in `Orbit/data/publications/`, and Notify alerts. |
| `orbit-tweet-card` | Orbit Cards | Optional (`--with-network`) | Turns X/Twitter and web links into offline-cached cards with private/Fake-IP refusal and zero UI Kit stylesheet overhead. |

## Requirements

- Obsidian desktop 1.14 or newer (the plugins are desktop only). Obsidian 1.15.0 and 1.15.1 on macOS are the versions earlier releases were checked on; Windows and Linux are not checked.
- Node.js 22.19 or newer, to build and install from this repository. No other dependency, no network access for the six offline core plugins.
- A vault that does not run the Orbit suite for shared vaults (Orbit in Obsidian Team). The installer refuses a vault that has Orbit Sync, Orbit Decisions, Orbit Comments or Orbit Identity. Orbit in Obsidian Personal keeps its own comments and optional personal Projects.
- Git, only if you want Git commits in a note's history. `gh` CLI (or a GitHub token), only if you opt into `orbit-projects` via `--with-network`.
- No folder named `Orbit` at the top of the vault, unless Orbit in Obsidian Personal created it: the plugins keep their files there.

## Install

From a clone of this repository:

```sh
cd "Orbit-in-Obsidian/Obsidian/orbit-personal"
node build.mjs
node install.mjs "/path/to/your vault" --enable
```

Add `--with-network` to also install and enable the two optional network add-ons (`orbit-projects` and `orbit-tweet-card`).

Or unpack `orbit-personal-0.0.11.zip` from the [release](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases/tag/orbit-personal-v0.0.11) and run its `install.mjs` the same way; without Node.js, copy the plugin folders into `<vault>/.obsidian/plugins/` yourself and turn them on.

The installer copies `main.js`, `manifest.json` and `styles.css` of each plugin into `<vault>/.obsidian/plugins/<id>/`. It keeps every `data.json` and changes no note. Its options:

| Option | Effect | Default |
| --- | --- | --- |
| `--enable` | Adds the installed plugins to `community-plugins.json`; restart Obsidian to load them. Without it, turn them on in **Settings → Community plugins**, Orbit in Obsidian Personal first. | off |
| `--with-network` | Also installs (and enables with `--enable`) the two optional network plugins: `orbit-projects` and `orbit-tweet-card`. | off (six offline core plugins only) |
| `--projects <folder>` | The folder whose subfolders Board offers as projects of a task. | every top-level folder is offered |
| `--exclude <folder>` | A folder whose notes are not read for checkboxes; repeat it for several. You can change this later in Board (**Scan scope…**). | none |
| `--from <folder>` | Where the built plugins are. | `dist/` |
| `--config <name>` | The vault's configuration folder. | `.obsidian` |

To update, build or unpack the new version, run `install.mjs` again and restart Obsidian.

### Coming from 0.0.1

Version 0.0.1 kept its records in a folder named `Collaboration/` and your task list in a folder named `我 (@me)` or `Me (@me)`, and its record service had the plugin ID `orbit-identity`. Run the installer of this version on the vault and restart Obsidian:

- The installer replaces the plugin folder `orbit-identity` with `orbit-personal` and carries your language, reminder and text width settings and your excluded folders over.
- At their first start the plugins move your tasks into `Orbit/任务.md` (closed ones into `Orbit/已完成任务 <year> Q<n>.md`), Split View's history into `Orbit/data/explorer/` and canvases exported from Board into `Orbit/画布/`. Fields that named a person are left behind. The old task list is found by its own properties, also when you moved it.
- With Obsidian Sync, update one device first and let it sync before you start the others: each device waits up to a minute for Sync before it moves anything, so it receives the first device's result instead of repeating the move.
- `Collaboration/` and the Orbit files of the old task folder go to the `.trash` folder of the vault, whatever you chose for deleted files in **Settings → Files and links**, so nothing is deleted for good. A folder that holds only Orbit's files goes in one piece; a file that you added to those folders stays where it is. Delete them from `.trash` when you no longer want them.
- To-dos that are open at the first start count as known: the update itself raises no banner.
- Read marks and snoozes of 0.0.1 are not carried over: a to-do that is still open shows once more.

## What you get

### Getting started

The first time Orbit in Obsidian Personal starts in a vault, a short guide shows the plugins that arrived and your first steps: a task, what needs you in Notify, the history of a note and your agents, each with a button that takes you there. It opens by itself once; after you close it, open it again with the command **Open the getting started guide** or in Orbit in Obsidian Personal's settings (**Getting started**). A vault that held Orbit in Obsidian Personal before is not interrupted by an update.

### Tasks

- **Open Board** from the ribbon or with the command **Open board**. **New task** creates a task with a title, description, status, due date, priority, labels, project, repeat cycle, parent, related tasks and prerequisites.
- Your tasks live in structured per-device JSONL files under `Orbit/data/tasks/<YYYY-MM>/local--<device>.jsonl`, so two synced devices never collide. Any existing legacy `Orbit/任务.md` is migrated losslessly once on start.
- Board has four layouts (list, table, board, whiteboard) with an inline detail pane, grouping, sorting, filters, search, plus **Choices**, **Reviews**, and **Comments** tabs. Your view choices are kept on the device.
- The switch **Checkboxes of notes** adds every checkbox (`- [ ]`) of the notes in the scan scope. A checkbox has a title and a state; ticking it in Board ticks it in the note. Renaming it in Board replaces the text of its line; a checkbox whose line is longer than 300 characters is renamed only in its note, so nothing is cut.

### Reviews

A page waits for your review when its properties hold `status: review`. Your agents set that through the request `review.request`, or you set it yourself.

| `status` | `orbit_review` | Meaning |
| --- | --- | --- |
| `review` | absent or `pending` | Waits for your review |
| `review` | `changes-requested` | You asked for changes; the page waits for its writer |
| `review` | `revised` | Revised; waits for your review again |
| absent | `approved` | Approved, with the date in `orbit_reviewed` |

Board's **Reviews** tab, a to-do in Notify and Split View's review list show these pages; **Approve** and **Request changes** are one click. A step changes only those properties and nothing in the page's text. It goes through Obsidian's own property writer, which may rewrite a list such as `tags: [a, b]` in its block form, as it does when you edit a property in Obsidian.

### History of a note

**Show the history of this note** (in a note's menu, the file explorer's menu and the command list) opens the versions of the note in one timeline, newest first, with the comparison that Orbit in Obsidian Team shows for its edit history: the words added and removed, the properties changed, one column or side by side, and **Highlight in the note**. The versions come from what already keeps them:

- **Git**: every commit that changed the note, also across renames, and **Not committed** for what changed since the last commit. The vault may be the repository or a folder inside one. Orbit only reads Git (`git rev-parse`, `git log`, `git cat-file`, `git check-ignore`) and never writes into the repository; a note that Git ignores, or a vault without a repository, has no Git versions.
- **Obsidian Sync**: the versions that Sync keeps of the note, also across renames, each read when you open it. When Sync cannot answer, the page says so and shows the other sources.
- **File recovery**: the snapshots of Obsidian's File recovery core plugin, when it is on.

Each version shows its source, and the rail filters by source. A note without versions says what would give it one. A note over 1 MiB is listed without a comparison. A comment shows as a mark on the version that was current when it was written. When locating a comment, Orbit skips snapshots whose text is unavailable and continues with the next readable version.

### Comments

You and your agents comment on a passage of a note: a sentence, several paragraphs across headings, a heading with its section, an image, a formula or a code block as a whole, or the whole note. Each comment starts a thread that you and your agents answer, resolve and reopen. A comment that an agent wrote carries the tags `@<harness>/<model>` and `@Agent`; yours show 你 (You) and no tag.

- Select text and press the comment button beside it, or use **Comment on selected source text** (Mod+Shift+M) or the editor's menu. **Comment on a structure** (Mod+Shift+K) picks a whole paragraph, list, code block, table, formula or image with the arrow keys; Enter comments. **Comment on active document** comments on the whole note.
- Every note has the comment margin on its right, with two page buttons at its top: the comments of the note and its history. Cards follow their passages; a click opens the thread to reply, edit, resolve, reopen or delete. In a narrow pane the margin folds into the two buttons. **Show comments in the sidebar** lists the threads of the note with filters (open, resolved, all; mine, agents, detached).
- Select text in a comment and press Cmd+C on macOS or Ctrl+C on Windows or Linux to copy a passage. To copy a whole comment or reply, choose **Copy comment** on the margin card, in the thread, or in the notification. It copies the original Markdown, including links, line breaks and text beyond the preview.

- Orbit Notify's **Comments** tab lists every comment and reply that your agents wrote, newest first and unread first, with the passage and its place (the note, the heading and the line). **Reply** answers as you, **Resolve** resolves the thread, and a click opens the note with the passage selected. Read marks follow you to your other devices.
- A thread follows its note when you rename or move the note in Obsidian. A note you put into the trash, or that Git or Obsidian Sync takes away and brings back, keeps its threads, also when it comes back to the place it had before an archive move.
- Every note takes comments, in archive and private folders too. Only Orbit's own files under `Orbit/` and a note whose path holds a `#` or a name that starts or ends with a dot take none.
- The margin's width and folding are kept in Orbit in Obsidian Personal's settings file; "show resolved" is kept per device.

### To-dos and banners

- Orbit Notify's panel (the bell in the ribbon) has three tabs. **To-do** lists tasks of your task list that are due within three days or overdue, and pages that wait for your review. **Notices** lists what your agents sent. **Comments** lists what your agents commented and answered on your notes (see [Comments](#comments)).
- Page reviews show the full note title and folder path. Both wrap to fit the sidebar.
- A new to-do or notice raises one system banner; a click on it opens the task or the page. Due-date banners repeat once a day while the task is open. Turn banners off in the plugin's settings, where the banner test and the macOS permission are too.
- A task without a due date raises no to-do.

### My activity

**Open my activity** (a command, and the megaphone in Notify's panel) opens one tab that lists what changed in the vault: notes created, edited, renamed, moved and deleted, attachments added, and your tasks and reviews. Choose the range (since your last visit, today, 7 or 30 days), group by day, source or folder, filter by type, search titles, and mark everything as seen.

The view shows two sources:

- **Me**: changes made in Obsidian on this device. An edit counts as yours when you typed in that note within the last 30 seconds; a new note when it opens right after it was created; a file added, renamed or deleted when it follows your own input within 3 seconds; and a save that follows your click or your own file operation within a second or two (a task ticked in Board, the links Obsidian rewrites after you rename a note).
- **Outside**: every other change. An agent or another program that writes files, your sync bringing another device's work, and whatever changed while Obsidian was closed (found at the next start by comparing the vault with its last known state).

That split is a best guess from timing, not a record of who wrote what. The log holds paths, times and the kind of change, never text, and keeps 120 days. It is per device: `log.jsonl` and `snapshot.json` in `<vault>/.obsidian/plugins/orbit-notify/activity/<device>/`, a folder that Obsidian Sync does not carry. "Since your last visit" counts from the time you last marked the view as seen, on any of your devices. A row opens the note; the earlier versions of a note are in its history (see [History of a note](#history-of-a-note)). Orbit Notify writes what it saw when Obsidian quits and when its window closes, so what you typed just before quitting still counts as yours, and it never holds Obsidian's quit up.

### Statistics

The switch at the start of My activity's toolbar (**Activity | Statistics**) turns the tab into a board of your vault's numbers for the last 7, 30 or 90 days or the last year. Click a day in the heatmap, in a chart or in the daily table to focus it: the figures and the keywords then show that day, and the chip under the toolbar takes you back.

- **Figures**: your words (and the net after what you removed), the pages you changed and the pages created, note changes and active days, words from outside, tasks completed and created, and reviews (approvals and requests for changes, with the pages sent for review). Each shows its change against the period before and its shape day by day.
- **Charts**: the activity heatmap of the past year, the trend of a metric, related folders (top-level folders that changed on the same days), active folders (where the words went, by source), keywords, active hours (weekday by hour), writing sources (Me and Outside, day by day), the vault overview (version, pages, words and changes; tasks by status; pages waiting for review), how the score works, and the daily details, which **Copy as CSV** puts on the clipboard.
- **Your board**: **Edit layout** lets you drag tiles, resize them and remove them; **Add widget** brings a tile back (Attachments is one more), **Restore default** the first board. A tile's ⋯ menu chooses what it shows and shows its numbers as a table. These choices stay on this device.

The **activity score** (0–100) adds up five parts. Each part counts a day up to its daily cap, turns the period into an amount per week and gets half of its points at a quarter of its weekly reference and all of them at the reference:

| Part | Points | What counts | Weekly reference | Daily cap |
| --- | --- | --- | --- | --- |
| Writing | 40 | words you added | 5,000 | 3,000 |
| Outside | 10 | words added from outside | 30,000 | 10,000 |
| Reviews | 15 | approvals and requests for changes | 5 | – |
| Tasks | 20 | tasks completed, and half of the tasks created | 8 | – |
| Rhythm | 15 | active days | 5 | – |

An active day is a day on which you changed a note in Obsidian on this device, created or completed a task, or took a review step; changes from outside alone do not make one, and neither does a day estimated from file times. The score shows how much you put in, not the quality of the work, and **How the score works** shows the formula with this period's numbers.

Words are counted on the visible text of a note's lines, by comparing the note before and after each change: properties, hidden blocks (`%% … %%`, `<!-- … -->`) and the targets of links never count, and a paragraph you moved adds nothing. How exact a change is counted depends on what Orbit still knows of the note before it:

- **Notes open in an editor and the 64 notes changed or opened last**: Orbit keeps their lines in memory (never on disk) and counts the words that changed in each line. Changing one word counts one word, and two edits in one line count only their own words; making a word bold, linking it, punctuation, ticking a box or renumbering a list counts nothing; a paragraph typed over several saves adds up to what you wrote.
- **Other notes** count whole lines: a changed line counts all its words as removed and added, unless only its links, list marker or task box changed.
- **A note that changed before Orbit read it** (while Obsidian was closed, or from outside right after it started) counts the difference of its word count once; its next changes count as above.
- **Drawings** (Excalidraw notes) count as note changes, without words or keywords.

**Keywords** count pages, not how often a word was written: a word counts once for a page and day, however often the page repeats it, and the words of a page's name count for that page too. A word shows only when a page's name holds it or when the text of at least three different pages holds it within the day or the period, so the subject matter of one long or imported text stays out of the cloud. Words of any subject (such as 可以 or 问题), numbers, version numbers and codes from file names never show. The keywords tile's ⓘ says this in short; its table counts each word's pages, a page once a day.

Word counts start the first time the statistics run on a device. The days before have no word counts: they come from the activity log where it has entries (note changes, tasks and reviews), and before that, up to a year back, from the notes' file times (pages created and changed), which the daily table marks with ≈. The heatmap shows those days by pages changed, and the score counts only days with real word counts. Days estimated from file times count in no figure, no comparison with the period before, and none of active folders, active hours, related folders and keywords: they show in the heatmap and, marked ≈, in the daily table. The line under the board says from which day the score counts and, in the first week after the first run, from which day word counts begin.

The statistics are kept beside the activity log, per device: `stats/<YYYY-MM>.json` (one file per month: the current month and the 13 months before it) and `stats/backfill.json` (the first run and the last entry counted) in `<vault>/.obsidian/plugins/orbit-notify/activity/<device>/`. They hold counts per day, the words added and removed per page, and each day's keywords: up to 400 per day, each with the number of pages it was written on and short keys of those pages (hashes of their paths, so that a page counts once). They never hold your text. The board shows up to 40 keywords of a day and 60 of a period, and the request `notify.stats` returns the same, unless it asks for `"keywords": false`.

### Split View

Orbit Split View shows the file explorer in two sections over the same folders: **Human** for your notes and **Agent** for your agents' files (`AGENTS.md`, the folders you name in the rules, notes with `workspace: agent`). It adds a row of icons for your top-level folders, drops that move files between the sections, archiving into a folder you choose, a list of the pages that wait for your review, and a change history with undo, kept for 24 months in `Orbit/data/explorer/`. `Orbit/` is always in the Agent section.

### PDF export

Orbit PDF exports a note to a PDF that looks like the note on screen. **Export to PDF** in a note's menu, in the File menu and in the command list opens it in place of Obsidian's own export. The file explorer's menu has **Export to PDF…** for a note, for several selected notes and for a folder.

- **The same look.** The note is rendered by Obsidian's own renderer with your theme, your CSS snippets and your fonts, in the layout of the reading view: callouts, tables, code, formulas, diagrams, embeds, highlights and footnotes come out as you see them. Styles that a theme keeps for printing are left out unless you turn them on.
- **Chinese, Japanese and Korean text.** On macOS Obsidian draws these scripts with a hidden system font that a PDF cannot hold, so an export can lose the characters. Orbit PDF names the public fonts (PingFang, Hiragino Sans, Apple SD Gothic Neo) behind every font list, and the text is in the file, selectable and searchable. You can choose another installed font, such as Songti SC.
- **A preview that is the result.** The dialog shows the finished PDF beside the options and prints it again after each change. Click a page to export from there and Shift-click a page to export up to there, or type a range such as `2-5, 8`.
- **Paper.** A3 to A5, B5, Letter, Legal, Tabloid, a size of your own or one long page without page breaks; portrait or landscape; margins; a scale, or **Same lines as the note**, which ends every line where the note view ends it.
- **Header and footer.** Three places each (left, center, right) that show nothing, the note's title, the date, the page number, the page number with the total, or your own text.
- **Bookmarks and links.** Headings become the PDF's outline. Links to headings and footnotes jump inside the file, links to other notes open them in Obsidian, and web links stay web links.
- **Page breaks.** Headings stay with their text; images, tables and code blocks stay on one page where they fit; a new page can start at each heading 1, each heading 1 and 2, or each horizontal line. Wide tables and formulas shrink to the page.
- **Several notes.** A folder or a selection becomes one PDF, or one PDF for each note.
- **Scripts.** `app.plugins.plugins["orbit-pdf"].exportFile("Folder/Note.md", "/path/note.pdf", { pageSize: "A5", pageRange: "2-5" })` exports without the dialog.

Orbit PDF writes nothing into your vault: the PDF goes where you save it, and the options you used last stay in the plugin's `data.json`. It brings the interface kit for its dialog itself and runs standalone even when Orbit in Obsidian Personal is turned off (taking the language from Orbit in Obsidian Personal when enabled, or from Obsidian's locale otherwise).

### Choice Log & Document Lifecycle

- **Choice Log**: Record personal choices, options, trade-offs, conclusions, and optional revisit reminders in `Orbit/data/choices/<uuid>.json`. Embed choices inside notes using ` ```orbit-choice ` blocks and track open or due revisits in Board's **Choices** tab and Notify.
- **Document Lifecycle & Attachment Registry**: Check backlinks, linked tasks, choices, and referenced attachments before archiving or restoring notes (works with or without Git). `Orbit/data/attachments.json` tracks attachment references and orphan files automatically.

### Diagrams, Projects & Link Cards

- **Orbit Diagrams** (offline core): Renders Mermaid and Pele diagrams cleanly in Reading view and Live Preview without shipping any UI Kit CSS.
- **Orbit Projects** (optional `--with-network`): Keeps personal repository workspaces in `Orbit/projects.json`, inspects GitHub Issues/PRs and diffs, exports sanitized snapshots to `Orbit/data/publications/`, and surfaces alerts in Notify.
- **Orbit Cards** (optional `--with-network`): Renders X/Twitter and web links as clean cached cards while refusing loopback, RFC1918, link-local, and Fake-IP (`198.18.0.0/15`) targets.

### Agents

Agents reach the plugins through the request bridge, `agent.mjs` (in the build folder and in the release archive), which needs the `obsidian` command-line tool on the PATH and Obsidian running with the vault:

```sh
node agent.mjs --vault "<vault name>" --path "/path/to/your vault" --input request.json
```

A request is one JSON object, for example `{"operation":"task.create","values":{"title":"Read the paper","due":"2026-11-20"}}`. The operations:

| Operations | For |
| --- | --- |
| `workspace.query`, `workspace.scan` | Reading the tasks and checkboxes; scanning the vault again |
| `task.create`, `task.update`, `task.toggle`, `task.link`, `task.unlink` | Tasks and their linked documents |
| `scope.get`, `scope.set` | The folders that are read for checkboxes |
| `reminders.list` | The to-dos |
| `review.list`, `review.get`, `review.request`, `review.revised`, `review.approve`, `review.changes` | Reviews: an agent sends a page with `review.request` and reports a revision with `review.revised` |
| `notify.review`, `notify.list`, `notify.read` | Notices: an agent tells you what it did and which pages or tasks to look at |
| `notify.stats` | The statistics of the last 7, 30, 90 or 365 days, as the board shows them, with the keywords (`"keywords": false` leaves them out) |
| `choice.list`, `choice.get`, `choice.create`, `choice.update`, `choice.conclude`, `choice.archive`, `choice.delete`, `choice.restore` | Choice Log: personal choices, trade-offs, conclusions and revisit dates |
| `lifecycle.impact`, `lifecycle.archive`, `lifecycle.restore`, `document.health`, `document.attachments` | Document lifecycle impact analysis, archive/restore and attachment registry |
| `comment.threads`, `comment.thread`, `comment.select`, `comment.post`, `comment.reply`, `comment.state`, `comment.query`, `comment.capture`, `comment.add`, `comment.edit`, `comment.resolve`, `comment.reattach`, `comment.open` | Comments: threads, passage selection, post, reply, edit, resolve, reattach and open |
| `diagnostics.recent`, `diagnostics.stats`, `diagnostics.flush`, `maintenance.rebuild` | Diagnostics and repair |

No request carries a name: there is nobody else to name.

The comment requests take Orbit in Obsidian Team's parameters and give its answers and error codes, so one agent works in both editions. A passage is chosen by a selector: `{"quote", "prefix", "suffix", "occurrence"}` (an exact quote), `{"start": {"quote"}, "end": {"quote"}}` (from one quote to another, across paragraphs and headings), `{"lines": {"from", "to"}}`, `{"heading": [titles]}` (a heading with its section), `{"block": {"kind", "heading", "occurrence"}}` (an image, a formula, a code block or another structure as a whole) or `{"document": true}`. A selector that matches several places fails with `ORBIT_COMMENT_SELECTOR_AMBIGUOUS` and lists the candidates, one that matches none with `ORBIT_COMMENT_SELECTOR_NOT_FOUND`; `comment.select` tries a selector without writing. Every write names the agent, `"agent": {"harness": "Claude Code", "model": "Opus 5.5"}`, and Orbit records the comment as written by that agent for you; a request cannot choose the writers. `comment.reply` and `comment.state` take the `expectedHeads` of the comment they change, as `comment.thread` returned them, and fail with `CONFLICT` when it changed since. For example:

```json
{"operation":"comment.post","path":"Notes/Plan.md","selector":{"start":{"quote":"First paragraph"},"end":{"quote":"Late delivery"}},"text":"Is the budget final?","agent":{"harness":"Claude Code","model":"Opus 5.5"}}
```

When an adapter may retry a reply on the same device, send three extra fields together with the usual `comment.reply` arguments. Generate a lowercase UUIDv4 `requestId` for the reply, copy the root's heads into `expectedTopicHeads`, and use the note's `documentHash` from `comment.select` as `expectedSourceHash`. Keep the target comment's heads in `expectedHeads`. Pass the current caller's harness and model, for example `{"harness":"Antigravity","model":"Gemini Neon"}`. Read the reply with that ID in the returned thread to confirm its `agent`.

After a timeout, retry on the same device with the original ID, thread, parent, text and agent. A matching saved reply is returned even if the note or thread has since changed. Reusing the ID for another writer or different content returns `CONFLICT`. A new write also returns `CONFLICT` if the note or either comment has changed, if the thread is resolved, while the thread waits for a change from another device, or while a comment file that Orbit set aside may hold the reply; retry once the vault has synced, or ask the person to check the comment files.

These three fields belong to Orbit in Obsidian Personal. Orbit in Obsidian Team's `comment.reply` does not use them and does not make a retry safe, so an adapter that serves both editions sends them only to Personal.

## What it writes in your vault

Everything Orbit keeps in the vault is in one folder at its top, `Orbit/`. What you open is at the top of that folder; what only the plugins read is in `Orbit/data/`.

```text
Orbit/
  store.json                              marks the folder as Orbit's
  README.md                               what this folder holds
  projects.json                           optional Orbit Projects workspace config
  画布/                                    canvases exported from Board (created on first export)
  data/
    tasks/<YYYY-MM>/local--<device>.jsonl structured Task DB, per device
    choices/<uuid>.json                   personal Choice Log records
    comments/<YYYY-MM>/<id>.json          one file for each comment and each change to it
    publications/<uuid>.json              optional Orbit Projects sanitized snapshots
    attachments.json                      attachment auto-registry manifest
    doc-meta.json                         document lifecycle metadata
    scope.json                            the folders read for checkboxes, once you changed the default
    history/<YYYY-MM>/<device>.jsonl      changes to tasks
    explorer/<YYYY-MM>/<device>.jsonl     Split View's change history
    state/<name>--<device>.json           what follows you to your other devices: reminder receipts, read marks,
                                          snoozes, your last visit of the activity view, whiteboard positions
```

- Each device writes only files that carry its own ID, or a new ID for each comment change, so two of your devices never write the same file and your sync has nothing to merge. If a temporary lock prevents Orbit from reading your marks, it keeps the existing file and tries again.
- **Your notes change only when you act on them through Orbit**: ticking or renaming a checkbox in Board rewrites that line and adds a block ID (`^orbit-…`); a review step changes the page's review properties; Split View writes the `workspace` property when you move a note to the other section, and Obsidian rewrites links to notes you move. Nothing is written into a note that you only type in.
- **`.obsidian/`**: each plugin's `data.json` (only what you set), and device-local files in the plugins' folders (diagnostics, caches, the activity log and its statistics, which banners were sent and the notices from your agents). Split View arranges the sidebar layout.
- **`.split-explorer`** at the vault root: your rules for the Agent section, written when you save the split. It is the one Orbit file outside `Orbit/`, so that every device shows the same split.
- Task history and Split View's history are kept for 24 months; each device removes its own older files.

No file that the plugins write holds a person's name or an account; a comment that an agent wrote records the agent program (its harness and model). The six offline core plugins make no network request. The only subprocesses allowed by the build are `git` (read-only history in `orbit-personal`) and optional `gh` CLI authentication inside opt-in `orbit-projects`; the build refuses any other module that names Node's `child_process`.

## Settings

- **Orbit in Obsidian Personal**: language (Simplified Chinese by default, or English), **Getting started** (opens the guide), local reminders, and the text width slider. The slider is inspired by [Editor Width Slider](https://github.com/MugishoMp/obsidian-editor-width-slider) by MugishoMp (MIT); written anew for the suite. Notes that already carry Editor Width Slider's `editor-width` keep their width.
- **Orbit Board**: no settings tab. View choices (layout, grouping, sorting, fields, filters) are kept per device; **Scan scope…** in Board's More menu chooses the folders that are read for checkboxes. `projectRoot` in the plugin's `data.json` (the installer's `--projects`) names the folder whose subfolders are offered as projects.
- **Orbit Notify**: system banners, the banner test, what a click opens, **Show my activity on start**, previews in banners, and one switch each for banners about page reviews and about agent notices.
- **Orbit Split View**: the folders and icons of the panes, the Agent rules, the archive folder and the history.
- **Orbit PDF**: whether it replaces Obsidian's own export, and extra CSS for exported files. Paper, content, header, footer and fonts are chosen in the export dialog, which remembers what you used last.

## Limits

- A scan reads the checkboxes of at most 5,000 notes and lists at most 10,000 items. When the scan scope holds more notes, it reads only the notes that Obsidian's index shows with a checkbox, and when more than 5,000 of them hold one, the 5,000 changed last; the checkboxes of notes beyond 10,000 items are left out. The task list and its quarter pages are always read. The status bar says when notes are left out; narrow the scan scope in Board (**More → Scan scope…**) to choose which. `Orbit/`, hidden folders and the files you excluded in Obsidian (**Settings → Files and links → Excluded files**) are never read.
- The activity log is per device: another device's changes arrive as **Outside** when your sync brings them. A rename made outside Obsidian is seen as a rename only when the file's size and modification time are unchanged; otherwise as a deletion and a new file.
- The statistics are per device too: each device counts what it saw, and the numbers of your devices are not added up. Days before the statistics' first run on a device have no word counts: they come from the activity log where it has entries, and from file times before that (marked ≈).
- A note that is neither open nor among the 64 changed last, or whose text Orbit cannot keep (more than 512 KiB in memory, or beyond 16 MiB for all kept notes together), counts whole changed lines, so editing a long paragraph there counts the paragraph as removed and written again.
- A second device: let your sync finish before you turn the plugins on there, so that `Orbit/` arrives instead of being created twice. With Obsidian Sync set up for the vault, the record service waits by itself, for up to a minute at the first start on a device, until Sync has nothing left to download; with any other sync tool it cannot know.
- If two of your devices move closed tasks into a quarter page at the same moment, a task can appear twice there. Delete one copy.
- A note renamed while Obsidian is closed is not followed: a task link that named it keeps the old path.
- Desktop only. Mobile devices sync the files but do not run the plugins.
- The history of a note reads Obsidian Sync's versions through Obsidian's own Sync plugin, whose interface is not public: a new Obsidian version can change it, and the history then says that Sync's versions cannot be read. It was checked against Obsidian 1.15, not with a real Sync account. File recovery's snapshots do not follow a rename.
- Comments are one file per change in `Orbit/data/comments/`; the first start on a device reads them all.

- Orbit PDF prints through the hidden window and the print request that Obsidian's own export uses. They are not part of Obsidian's public plugin interface, so a new Obsidian version can change them, as 1.15.1 did; Orbit PDF handles 1.15.0 and 1.15.1. Headers, footers and the page background need the Chromium of a recent Obsidian installer (Electron 33 or newer).
- On macOS the PingFang fonts are stored in a PDF as outlines; the text stays selectable and searchable. Choose Songti SC or another installed font to store a regular font. Orbit PDF is checked on macOS only.

## How it is built

`../orbit-core/` holds the shared runtime, UI, Markdown, stats, locale and build helpers in `personal` capability mode, `core/` holds Personal-specific helpers, and `plugins/<id>/` holds each plugin. `build.mjs` bundles them without comments and with their text escaped to ASCII, after proving that each module's program is unchanged; it verifies translation catalog coverage and refuses a bundle that can start a process other than through the Git reader of the history, an interface text that names a person or a shared feature, and a plugin stylesheet that repeats a rule of the interface kit. The kit's styles are not in the plugins' `styles.css` files: the shared code adds them to each window once, for all five plugins, and removes them when the last plugin is turned off. Orbit in Obsidian Personal was derived from Orbit Collab 0.1.0-dev.6 and keeps its own storage and product rules in [docs/design.md](docs/design.md); [docs/development.md](./docs/development.md) explains how to change, check and release it.

## Checks

```sh
cd "Orbit-in-Obsidian/Obsidian/orbit-personal"
npm run check
npm test
```

`npm run check` checks the syntax of every source file and builds in memory: every module resolves, every bundle parses, no module but the history's Git reader can start a process, every manifest carries the version of `suite.json`, translation catalogs cover used keys, no interface text holds a banned word, every plugin stylesheet holds its own rules only, and Notify's copy of the notification code matches its source in `Pi/pi-notify`. It needs no Obsidian and no network. `npm test` runs `npm run check` and the unit test suite (`test/*.test.mjs`), which also fails on any comment in the sources, tests and stylesheets.

For 0.0.2 the built plugins were also run in an isolated Obsidian 1.15.0 (its own profile, a synthetic vault without Git): the released 0.0.1 first, then the installer's update, a first start and a restart of this version, twice, and one short launch for the settings pages. Checked there: the tasks of 0.0.1 arrive in `Orbit/任务.md` without fields that name a person; the old folders and an exported canvas go where this guide says; no file under `Orbit/` and no settings file holds a name; no screen, dialog, settings page or command shows a banned word in Chinese or English; a page under review is approved in one step; a due task raises a to-do and one banner, and the update itself raises none; typed edits appear in My activity as Me, and edits by another program or while Obsidian was closed as Outside; a checkbox longer than a title is not cut; nothing is moved twice at a restart. Not checked: Windows and Linux, mobile, vaults near the scan limits in a running Obsidian, and several devices with a real sync service.

For 0.0.3 the build was run in an isolated Obsidian 1.15.1 (its own profile, a synthetic vault without Git): all five plugins loaded; Orbit PDF exported a sample note, two merged notes, a page range, one long page and a dark page; the print window was compared with the same note in the app's own note view (177 elements, their computed styles and the position of every block: no difference); the dialog was opened through Obsidian's own **Export to PDF**, its page range, header choices and export were exercised, in Chinese and in English.

For 0.0.4 the build was run in an isolated Obsidian 1.15.0 (its own profile, synthetic vaults without Git): the released 0.0.3 first, then the installer's update. Checked there: the statistics board opens with its tiles and no console error; text typed into notes is counted as typed, a word typed in three notes shows as a keyword with 3 pages, and a word typed six times in one note does not show; the mouse wheel scrolls the board while the pointer is over a tile; quitting right after typing exits Obsidian, and after a restart the day's numbers are neither lost nor doubled; a My activity tab that was in front at start loads. Independent reviews also ran the collector on a file-backed stand-in for a vault: the update from 0.0.3, interrupted writes, restarts in the middle of a day and a return to 0.0.3. Not checked: Cmd+Q from the macOS menu, Windows and Linux, pop-out windows, a real input method, a trackpad's momentum scrolling, and a vault with months of recorded days.

For 0.0.7 the build was run in an isolated Obsidian 1.15.1 on macOS (its own profile, synthetic vaults without Git: 380 notes, 310 tasks and 670 note checkboxes): a fresh install and two starts, then 0.0.6 followed by the installer's update. Checked there: the update keeps everything 0.0.6 wrote (tasks, reviews, snoozes and read marks, notices, statistics, the whiteboard, Split View's history, device choices and settings) and later starts migrate nothing; Obsidian's layout is ready 323–398 ms after the window starts with Notify's panel, Board or My activity in front; no statistics tile shows a spinner at start, after turning each plugin off and on in three orders, or after range changes and refreshes, and a read that never ends stops after 15 seconds with **Retry**; Board, Notify, the statistics, Split View, the PDF dialog with an export, and the settings tabs were used with real clicks and keys. Not checked: Windows and Linux, native menus, and a vault of more than 5,000 notes.

## Uninstall

Turn the five plugins off and delete their folders in `<vault>/.obsidian/plugins/`. Delete `Orbit/` if you no longer want your tasks and the records. Notes keep the block IDs that Board added and their review properties; both are harmless. Split View's rules file `.split-explorer` at the vault root can be deleted too.

## License

[MIT](../../LICENSE) © 2026 Orbit Labs.
