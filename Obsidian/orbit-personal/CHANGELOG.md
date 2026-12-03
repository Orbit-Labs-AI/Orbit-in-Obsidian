# Changelog

English | [简体中文](./CHANGELOG.zh-CN.md)

All notable changes to Orbit Personal are recorded here. Versions follow the repository's [release workflow](../../docs/releases.md).

## Unreleased

Your notes get comments and a history: you and your agents comment on any passage, every note shows its comments in a margin with a button for its history, and the history page lays out every version that Git, Obsidian Sync or File recovery keeps. A short guide opens once in a new vault.

### Highlights

- **Comments**: Select a passage, or use structure mode for a whole paragraph, list, code block, table, formula or image, and write in the margin beside it. Reply, edit, resolve, reopen and delete in the thread; the Comments sidebar lists a note's threads with filters.
- **History**: **Show the history of this note** opens one timeline of the versions that Git, Obsidian Sync and File recovery keep, with the detailed comparison of Orbit Collab's edit history.
- **Agents**: Agents comment, reply, resolve and reopen for you through the request channel; their comments carry the tags @Harness/Model and @Agent, yours show 你 (You).

### Added

- **Orbit Personal**: Comments on notes, kept as one file per change under `Orbit/data/comments/`, so two of your devices never write the same file. A thread follows its note when you rename or move it in Obsidian; a deleted note keeps its threads. Commands **Comment on selected source text** (Mod+Shift+M), **Comment on a structure** (Mod+Shift+K), **Comment on active document**, **Show comments in the sidebar** and **Show comments in the margin**.
- **Orbit Personal**: Every note has a comment margin with two page buttons, its comments and its history; in a narrow pane the margin folds into the two buttons.
- **Orbit Personal**: The history page of a note: Git commits (also across renames) and the changes not committed yet, Obsidian Sync's versions, and File recovery's snapshots, in one timeline with each version's source and a filter by source. A note without versions says what would give it one. Open it from a note's menu, the file explorer's menu or the command list.
- **Orbit Personal**: A getting started guide opens once in a vault where Orbit Personal starts for the first time: the plugins that arrived and your first steps. It never interrupts an update; **Open the getting started guide** and **Getting started** in the settings open it again.
- **Notify**: A **Comments** tab lists the comments and replies your agents write on your notes, unread first, with the passage and its place; **Reply** answers as you, **Resolve** resolves, and a click opens the note with the passage selected.

### Changed

- **Orbit Personal**: The installer still refuses a vault that runs Orbit Collab's Orbit Comments, now that Orbit Personal keeps comments of its own.
- **Developers and agents**: New requests `comment.threads`, `comment.thread`, `comment.select`, `comment.post`, `comment.reply` and `comment.state`, with Orbit Collab's parameters, answers and error codes; a write names the agent (`{"harness", "model"}`) and changes take the `expectedHeads` they read. Comment records use Orbit Collab's one format (writers, origin and range in every record).
- **Developers and agents**: Orbit Personal starts one program, `git`, and only with read commands, to read a note's history; the build refuses `child_process` in any other module or bundle. The comment interface comes from the shared `orbit-core/comments` with a Personal adapter, and the bundle carries exactly the shared modules that `docs/design.md` lists.
- **Developers and agents**: The shared core is synced from Orbit Collab's integrated tree. The offline tests grow from 64 to 103, and hidden end-to-end scenarios in `e2e/` cover the history page, comments, the guide, the margin, the thread view and the update from 0.0.8.

### Notes

- **Coming from 0.0.8**: Install this version with its `install.mjs` over 0.0.8. Your tasks, reviews, to-dos, Split View state and settings stay as they are, the store's layout does not change, and nothing under `Orbit/` is rewritten. Going back to 0.0.8 still works; it ignores `Orbit/data/comments/`.
- Every note takes comments, in archive and private folders too; only Orbit's own files under `Orbit/` take none.
- Obsidian Sync's versions are read through Obsidian's own Sync plugin, whose interface is not public; this was checked against Obsidian 1.15, not with a real Sync account.

## 0.0.8 — 2026-12-03

Orbit Personal takes the cleaned shared core and clears every finding of the static checks; what you see and do stays the same.

### Fixed

- **PDF**: Exporting a folder to separate PDFs names each file after its note without the characters a file name may not hold, as the save dialog already did for a single export, and stops with a message when the chosen folder is not an absolute path.

### Changed

- **Developers and agents**: The task list finds a task's anchor line, and Orbit PDF the outline references of an exported file, with fixed patterns instead of regular expressions built from data; the shared core drops a list item's indent and finds a block anchor without them, and passes plugin names to `console.error` as arguments. The exemptions written for the Semgrep rule ids, which no longer matched anything, are gone. Unused bindings, needless escapes and the deprecated `substr` are cleaned up without changing behavior. The 64 offline tests pass.

## 0.0.7 — 2026-11-22

Orbit Personal moves onto the round's shared core: one interface kit stylesheet per window, loading states that always end, and a build that strips comments. It also removes the statistics spinner that never stopped, the freezes of long task lists and the start failure of large vaults.

### Fixed

- **Notify**: The statistics tiles no longer show a spinner that never stops; whether it showed used to depend on the order in which the plugins loaded.
- **Notify**: A button in My activity no longer stays disabled and spinning when its task ends after the view redrew, and new numbers that arrive while the statistics read never mark the Refresh button.
- **Board**: Ticking, moving or renaming a task no longer freezes Obsidian for seconds in a task list of 150 or more tasks: the list is read in one pass however many tasks it holds.
- **Orbit Personal**: In a vault of more than 5,000 notes the record service starts: it reads the notes that hold checkboxes (the 5,000 changed last when more hold one) and says so in the status bar, instead of refusing to start and to take new tasks.
- **Notify**: When Orbit Personal cannot start, the notifications panel shows the reason instead of saying forever that it is still starting.
- **PDF**: Scrolling through the preview of a long PDF no longer keeps every page in memory (about 1.5 GB for 100 pages); at most 8 pages stay drawn, each within 6 million pixels.
- **Board**: On the whiteboard, a card that you drag while a relation edit lands no longer stops the Board from redrawing, cancelling a second drag keeps the card's first move, a layout save during a drag no longer fails, Tidy layout always needs two presses, **Remove relation** works with the pointer, and a card you just moved no longer jumps back when an older layout arrives.
- **Board**: The filter chips keep the keyboard focus when the Board redraws.
- **Board**: The task details show the task's title, description and subtask titles again instead of "Preview unavailable. Open the source to read this content."
- **PDF**: The first export after Obsidian starts no longer stays at "Rendering the note…"; it did when no note had shown math in the session.

### Changed

- **Board**: Opening the Board and each Board action no longer read the whole vault first; an action waits only for a scan that is already due. **Refresh** still reads the vault again.
- **Board**: The task pickers (parent, subtasks, prerequisites, related tasks) open without delay in large task lists: they check each task against one graph instead of rebuilding it per task.
- **Board, Notify**: Tasks and to-dos appear as soon as the tasks are read, without waiting for the reminder state of your devices.
- **Notify**: Obsidian's layout is ready sooner: My activity's change log and statistics start right after it instead of inside it, and files moved or folders renamed while Obsidian was closed are paired and listed with work in proportion to their number.
- **Notify**: The notifications panel shows its frame at once and fills in the to-dos when they are read; My activity shows the outline of its rows while it reads.
- **Interface**: The five plugins share one interface kit stylesheet that each window gets once; turning the plugins off removes it. Each plugin's `styles.css` holds only its own rules (Notify's drops 71 rules: 57 that the kit now holds and 14 for parts that are no longer drawn).
- **PDF**: Orbit PDF brings the interface kit for its dialog itself; it still needs Orbit Personal for the interface language.
- **Developers and agents**: The record service's API gains `status()` (`starting`, `ready`, `failed` with the reason, `stopped`) and `settle()`. The build strips comments from bundles and escapes them to ASCII after proving the program unchanged, writes Notify's copy of the notification code from `Pi/pi-notify`, and refuses a plugin stylesheet with kit rules. The sources, tests and stylesheets hold no comments, and the offline tests grow from 17 to 64, with performance tests that count work instead of time.

## 0.0.6 — 2026-11-15

Orbit Personal completes single-source consolidation with `Obsidian/orbit-core/` so that UI, Split View and performance upgrades automatically apply across collaborative, personal and standalone local offline modes, removes redundant Split View buttons, and speeds up the Statistics dashboard and Orbit Board.

### Changed

- **Single-source `orbit-core` consolidation across all modes.** Unified the Statistics dashboard (`orbit-core/stats/{stats-view,stats-widgets}.js`), shared charts and widgets (`orbit-core/ui/{ui-charts,ui-widgets}.js`), the task-graph DAG engine (`orbit-core/tasks/task-graph.js`), and the Split Explorer core and stylesheet (`orbit-core/split-explorer/*.js`, `orbit-core/styles/split-explorer.css`) into `Obsidian/orbit-core/`. Replaced duplicated plugin copies in `orbit-split-explorer/src/`, `orbit-notify/src/` and `core/task-graph.js` with thin mode adapters, added `scripts/sync-orbit-core.mjs` (`npm run sync:core`) for branch-isolated `orbit-core` synchronization, and added anti-shadow regression tests in `test/build-and-core.test.mjs`.

### Fixed

- **Orbit Split View pane toolbar and folder switcher.** Inherited the latest `SplitExplorerCorePlugin` chrome and prefix-trie classifier from `orbit-core`: removed the redundant `...` (`more-horizontal`) and broken `🔍` (`search` / filter) buttons from Split View panes, added right-click context-menu pane controls and horizontal folder-bar scrolling with overflow indicators, and preserved `CRLF` line endings and `orbit_kind: tasks` protection during `relinkMoved`.
- **Statistics dashboard and collector speedups (`orbit-notify`).** Upgraded the Statistics view to incremental per-widget updates (`ctx.onUpdate`), `sliceMemo` series caching and scoped `ResizeObserver` chart rendering (`scopedChart`), plus the fast character-code word scanner in `orbit-core/stats/stats.js`. Added zero-clone `ChangeStats.readView()` and memoized `ChangeStats.totals()` (tracked by `ChangeLog.filesVersion`), removed per-day temporary array allocations in `stats-data.js`, memoized `taskFacts` across unchanged workspace revisions, and fast-rejected stale `stat` checks in `noteShown()`.
- **Orbit Board filtering and grouping speedups (`orbit-board`).** Memoized `OrbitBoardView.visibleTasks()` across `renderData` / `renderCounts` / `renderProgress` passes for identical task snapshots and filters, and replaced `O(G * N)` per-group filtering in `taskGroups()` with single-pass `O(N)` group bucketing.

## 0.0.5 — 2026-11-14

Orbit Personal moves onto the shared `Obsidian/orbit-core/` foundation in `personal` mode, hardens the build and installer, modularizes Orbit Split View, and ships security, reliability and UI fixes across all five plugins.

### Changed

- **Unified `orbit-core` foundation.** Removed duplicated utility, UI, chart, Markdown, stats, diagnostics, i18n, locale and per-device state modules in `core/` and plugins (`orbit-board` pickers/live-editor, `orbit-personal` text width), and wired all plugins onto shared `Obsidian/orbit-core/` modules via `capabilities` in `personal` mode. Kept Personal-specific constants (`core/constants.js`), `core/pdf-i18n.js` for `orbit-pdf`, and all `plugins/orbit-pdf/src/**` sources unchanged.
- **Deterministic builds and i18n coverage checks.** `build.mjs` now delegates to `orbit-core/build/bundler.mjs` with deterministic `SUITE_BUILD` stamps (independent of Git commit hashes so `build.mjs --check` stays reproducible), handles spread `...require(...)` tokenization, collects shared CSS layers, rejects `child_process` and banned shared-vault wording, and verifies via `evaluateBundleTranslators` that registered locale catalogs cover every `t()` key used in each bundle (including `orbit-split-explorer`, which now registers the Personal `common` catalog, plus added Chinese translations for board `Rank` and dynamic task/scope validation errors in `orbit-core/locales/personal/{board,tasks}.js`).
- **Hardened installer (`install.mjs`).** Wired `install.mjs` onto `orbit-core/build/install-lib.mjs` (and matching standalone archive fallback) to verify canonical containment inside the vault, refuse symlinks on vaults, config folders, plugin directories and target files, and perform atomic staged swaps with backup rollback while keeping each plugin's `data.json`.
- **Modular Orbit Split View (`orbit-split-explorer`).** Split the monolithic root `main.js` into 17 bundled `src/*.js` modules using shared `orbit-core` frontmatter and property ordering (`PERSONAL_PROPERTY_ORDER`).
- **Offline unit tests.** Added `test/build-and-core.test.mjs`, `test/board-and-notify.test.mjs` and `test/split-explorer.test.mjs`, executed by `npm test`, alongside standalone `Obsidian/orbit-core/test/*.test.*` suites.

### Fixed

- **Markdown and protocol sanitization.** Added `core/safe-markdown.js` on top of `orbit-core/markdown/safe-markdown.js` to escape raw HTML outside nested fences and strip unsafe attributes and protocols (`obsidian://`, `javascript:`, unsafe `data:`).
- **UTF-8 state bounds and CLI agent bridge.** `ReplicatedState` (`orbit-core/storage/account-state.js`) now enforces UTF-8 byte limits on CJK payloads without requiring a login and halts background retries cleanly on read-only overflow. `agent.mjs` now uses the hardened `orbit-core/node/agent.mjs` bridge (`runCli('personal')`).
- **Tasks, rollback and optimistic check conflicts.** `core/personal-tasks.js` masks fenced code blocks accurately while preserving line endings, fixes `[ \t]*\r?$` matching on newly appended tasks before blank lines, adds block-head conflict checks and `rankUsed` active-list priority, and rolls back created quarter pages cleanly if source rewrites fail in `moveTaskBlocks`. Orbit Board preserves formatted conflict messages during optimistic updates.
- **Board, Notify and Split View rendering & behavior.**
  - **Orbit Board:** incremental lane and card DOM reuse in `renderLanes`, incremental SVG whiteboard edge patching, and animation-frame cleanup (`wbCleanup`).
  - **Orbit Notify:** memoized `Stats.statsData` across matching revisions, resize animation-frame cleanup on destroy, `MessageChannel` turn yielding, `allowNamed: true` keyword preservation, and `rollingOf` rounding (`Math.round(total)`) matching `scoreOf(...).score`.
  - **Orbit Split View:** fence-, code-span-, math- and comment-safe `relinkMoved`, `vault.rename` archiving with bulk concurrency capped at 8, incremental `paneFolders` and file caches, active filter button styling and scoped unified-tab resize handles in `styles.css`, missing `./constants` imports, headless `Notice`/`window` guards, `End`-key pagination in reviews, and incremental history updates.

### Notes

- Verified with automated syntax checks (`npm run check`), deterministic bundle checks (`build.mjs --check`), Personal unit tests (`test/*.test.mjs`), shared `orbit-core` tests (`Obsidian/orbit-core/test/*.test.*`) and `scripts/release-policy` checks. Isolated live Obsidian GUI verification for `0.0.5` is not yet run in this build.

## 0.0.4 — 2026-11-14

My activity gets a second view: a statistics board of your vault, counted on your device.

### Added

- **Statistics in My activity.** A switch at the start of the toolbar (**Activity | Statistics**) shows a board of tiles for the last 7, 30 or 90 days or the last year: your words, the pages you changed, note changes, words from outside, tasks completed and reviews, each with its change against the period before; the activity heatmap of the past year; the trend of a metric; related folders; active folders; keywords; active hours; writing sources (Me and Outside); the vault overview; how the score works; and the daily details. Click a day to focus it. The mouse wheel scrolls the board also while the pointer is over a tile.
- **The activity score** (0–100): writing 40, outside 10, reviews 15, tasks 20 and rhythm 15 points, each against an open weekly reference and daily cap. The board shows the formula with this period's numbers and says that the score reflects how much you put in, not the quality of the work.
- **Your own board.** **Edit layout** rearranges, resizes and removes tiles; **Add widget** brings them back and **Restore default** restores the first board. A tile's menu chooses its metric, shows its numbers as a table, and copies the daily details as CSV. The choices stay on this device.
- **Word counts by line.** Orbit Notify now counts the words that each change added and removed, on the visible text of a note's lines before and after it. For the notes open in an editor and the 64 changed or opened last it counts the words that changed (one word changed is one word; bold, links, ticked boxes and renumbered lists count nothing); other notes count whole changed lines; drawings count no words. The counts are kept per day beside the activity log (`stats/<YYYY-MM>.json`, the current month and the 13 before it), with each day's keywords, never the text.
- **Keywords by page.** A keyword counts the pages it was written on, a page once a day however often it repeats the word, and a page's name counts for the page. A word shows only when a page's name holds it or the text of at least three different pages holds it, so the subject matter of one long or imported text stays out; words of any subject (such as 可以 or 问题), numbers, version numbers and codes from file names are left out. The tile's ⓘ explains the rule.
- The agent request `notify.stats` returns the statistics of 7, 30, 90 or 365 days.

### Fixed

- **My activity at start.** A My activity tab that was in front when Obsidian started showed "The change log starts once Obsidian has loaded the vault." and stayed so until you clicked Refresh (0.0.3 too). It now shows that it is loading and then its list or board, and the board follows new numbers from then on.
- **Quitting right after typing.** With Orbit Notify on, quitting Obsidian before an editor had saved what you just typed closed the window but left Obsidian running on macOS (0.0.3 too). Obsidian now quits at once, and those last words still count as yours in My activity and the statistics.

### Notes

- The numbers are per device and are not added up across your devices. The score counts only days with real word counts, from the statistics' first run on a device. Earlier days have no word counts: they come from the activity log where it has entries, and before that from the notes' file times, which alone carry ≈ in the daily table; the heatmap shows them by pages changed. Days estimated from file times count in no figure, no comparison with the period before, and none of active folders, active hours, related folders and keywords.
- The board and its tiles are the same code as the statistics dashboard of Orbit Collab, with Orbit Personal's own model: no ranking and nothing to narrow to.

## 0.0.3 — 2026-11-13

Orbit Personal gets a fifth plugin, Orbit PDF: an export to PDF that looks like the note on screen and keeps Chinese text.

### Highlights

- **Orbit PDF.** **Export to PDF** in a note's menu, in the File menu and in the command list now opens Orbit PDF. It renders the note with your theme, your CSS snippets and your fonts in the layout of the reading view, and shows the finished PDF beside the options before you save it.
- **Chinese, Japanese and Korean text is in the file.** On macOS Obsidian's own export can lose these characters, because the app draws them with a hidden system font that a PDF cannot hold. Orbit PDF names the public fonts behind every font list.

### Added

- The export dialog: a preview that is the result, printed again after each change; a page range that you type (`2-5, 8`) or set by clicking pages in the preview; paper sizes A3 to A5, B5, Letter, Legal, Tabloid, a size of your own and one long page; margins; a scale, or the same line breaks as the note view.
- Header and footer with three places each: nothing, the note's title, the date, the page number, the page number with the total, or your own text.
- Bookmarks from headings, links that work inside the PDF, and links to other notes that open them in Obsidian.
- Page breaks at headings or horizontal lines; images, tables and code blocks kept on one page; wide tables and formulas shrunk to the page.
- Properties of the note, folded callouts opened, a light or dark page, and fonts for the text and for Chinese, Japanese and Korean.
- **Export to PDF…** in the file explorer's menu for a note, for a selection and for a folder: one PDF, or one PDF for each note.
- `exportFile()` on the plugin, for scripts.

### Changed

- The installer and the release archive hold five plugins. `--enable` turns Orbit PDF on with the others.

### Notes

- Orbit PDF uses the hidden window and the print request of Obsidian's own export. They are not part of Obsidian's public plugin interface. Obsidian 1.15.1 changed how such a window opens, and Orbit PDF handles both ways.
- Checked in an isolated Obsidian 1.15.1 on a synthetic vault, on macOS; the same code ran on Obsidian 1.15.0 before it joined Orbit Personal. Windows and Linux are not checked.

## 0.0.2 — 2026-11-13

Orbit Personal becomes a product for one person in every part: nothing in it names a person, and everything it keeps in the vault is in one folder, `Orbit/`.

### Highlights

- **No people anywhere.** Tasks have no assignee, owner or creator; reviews have no reviewer list; notices have no sender; the activity view has no roster. The "Related to me" filter, `@` handling and every other trace of shared use are gone from the interface, from the files the plugins write and from the agent requests.
- **One folder, `Orbit/`.** Your task list is `Orbit/任务.md`; what only the plugins read is in `Orbit/data/`. The folders `Collaboration/` and `<name> (@me)/` are no longer used.
- **Its own sources.** Orbit Personal is no longer built from a snapshot of Orbit Collab by patches. It has its own `core/` and `plugins/`, and its rules are written down in `docs/design.md`.

### Changed

- The record service has the plugin ID `orbit-personal` (it was `orbit-identity`). All four plugins carry the version of Orbit Personal.
- Storage: `Orbit/store.json` marks the store; `Orbit/data/` holds the scan scope, the task history (`history/<YYYY-MM>/<device>.jsonl`), Split View's history (`explorer/`) and per-device state files (`state/<name>--<device>.json`). A device writes only files that carry its own ID. Diagnostics stay on the device, in the record service's plugin folder.
- Tasks: a task has a title, description, status, priority, due date, labels, project, cycle, parent, related tasks, prerequisites and linked documents, and nothing else. The task list is found by its property `orbit_kind: tasks`. Task history records what changed, not who changed it.
- Board: two tabs, Tasks and Reviews. The row of person filters is replaced by one switch, **Checkboxes of notes**. No assignee, owner or permission fields, columns, groupings or filters; no linked decisions, discussions or shared views.
- Reviews: a page waits for review when its properties hold `status: review`; `orbit_review` tells the step (`pending`, `changes-requested`, `revised`, `approved`) and `orbit_reviewed` the date of approval. A step changes only these properties. The properties `orbit_reviewers` and `origin` are no longer needed.
- Notify: the panel has the tabs To-do and Notices. The activity view reads the change log directly and shows the sources Me and Outside without a roster. The saved state holds no account.
- Split View: no maintainers, access rules or member folders; its review list has Approve and Request changes buttons.
- Agent requests: `review.get`, `review.approve`, `review.changes`, `scope.get` and `scope.set` are new; `task.link` and `task.unlink` take a task and a document path. Requests about people, decisions, comments and shared settings are gone.
- A checkbox of a note whose line is longer than 300 characters is renamed only in its note: a rename from Board no longer cuts the end of the line. A rename that leaves the title as it is leaves the line untouched.
- The scan scope can be set from Board and by agents while a start is stopped by the scan limits or by a scope file that cannot be used; the start then goes on.
- Task history is kept for 24 months; each device removes its own older files.
- Notify keeps which banners were sent and the notices from agents in a file of the device (`delivery/<device>.json` in its plugin folder). Its `data.json` holds only settings, so a sync tool that carries it between devices no longer replaces one device's notices with another's.
- Archiving a to-do archives that to-do only: a task that gets a new due date, or a page that waits again, raises a new one.
- The scan skips `Orbit/`, hidden folders and the files excluded in Obsidian. Folders named `archive` or `private` and the fixed list of top-level folders are no longer skipped by name.
- `install.mjs`: `--tasks` is gone (the task list is `Orbit/任务.md`); `--exclude` writes the scan scope; a vault with a folder `Orbit` that Orbit did not create is refused.
- `build.mjs` refuses an interface text that holds a banned word (team, member, assignee, owner, author, mention, permission, decision, vote, comment and their Chinese forms).

### Coming from 0.0.1

- The installer replaces the plugin folder `orbit-identity` with `orbit-personal` and carries the language, reminder and text width settings and the excluded folders over.
- At their first start the plugins move the tasks into `Orbit/任务.md` and the quarter pages, without the fields that named a person, Split View's history into `Orbit/data/explorer/` and exported canvases into `Orbit/画布/` (rewritten so that they name nobody and show the tasks where they are now). The old task documents are found by their own properties, also when they were moved or when the old store is damaged.
- With Obsidian Sync, a device waits up to a minute for Sync before it creates the store or moves old records, and always at its first start, so it receives another device's result instead of repeating the work.
- A folder of the old version that still holds your own files and lies inside `Orbit/` moves to the top of the vault, where its notes are read again. `Collaboration/` and the Orbit files of the old task folder go to the vault's `.trash` folder, each folder in one piece when it holds only Orbit's files; a file that you added there stays.
- Read marks and snoozes of 0.0.1 are not carried over. To-dos that are open at the first start count as known, so the update raises no banner.
- A My activity tab that 0.0.1 left open becomes the new My activity tab.

### Removed

- The fixed account `me` in files and in the interface, mention parsing, people pickers and avatars.
- Decisions, comments, discussions, posts, team settings, device readiness, folder owners, member folders, release notices and every Git reader.
- `upstream/`, `upstream.json`, `patches.mjs`, `edition.mjs` and `vendor.mjs`.

### Notes

- Checked in an isolated Obsidian 1.15.0 on macOS with a synthetic vault that ran the released 0.0.1 first: two full runs (0.0.1, the installer's update, a first start and a restart of this version) and one short launch for the settings pages. Windows, Linux, mobile and several devices with a real sync service are not checked.
- An independent review found ten defects before the release; all are fixed in this version.

## 0.0.1 — 2026-11-13

The first release: the Orbit suite for one person's Obsidian vault, built from Orbit Collab 0.1.0-dev.6.

### Highlights

- **Four plugins for one person.** Orbit Board (tasks and reviews), Orbit Notify (to-dos, due-date banners, agent notices), Orbit Split View (the file explorer in a Human and an Agent section) and the record service behind them, shown as Orbit Personal.
- **No identity system and no Git.** One fixed local account, `me`. The vault does not have to be a repository, and no plugin can start a process.
- **My activity.** The activity view lists what changed in the vault since your last visit, from a change log kept on the device: your own edits as "Me", everything else (agents, sync, edits while Obsidian was closed) as "Outside".

### Added

- `build.mjs` builds the four plugins from an unchanged snapshot of the upstream sources (`upstream/`, recorded in `upstream.json`) and the exact-text patches of `patches.mjs`; it stops when a patch no longer matches, when a bundle names `child_process`, or when a wording override no longer matches an upstream text.
- `vendor.mjs` copies the upstream snapshot from a commit of the `orbit-collab` branch and verifies it by SHA-256.
- `install.mjs` installs the plugins into a vault, keeps every `data.json`, marks the store at `Collaboration/` in a vault without one, and takes the task folder, the project folder and excluded folders as options.
- The change log of Orbit Notify (`src/local-history.js`): changes seen while Obsidian runs and changes found at start by comparing the vault with its last known state, kept for 120 days in a folder per device, without text. Open batches are written when Obsidian quits.
- With Obsidian Sync set up for the vault, the record service waits at a device's first start until Sync has nothing left to download before it registers the account and creates the task folder.
- The agent bridge `agent.mjs` ships with the build unchanged.

### Changed from Orbit Collab

- Notes are scanned for checkbox tasks only: an `@name` is no mention and a `#decision` tag is no decision request.
- Notes never receive author properties; the document priority and permission controls, folder owners, the mention picker and the getting-started guide are left out.
- Board shows the Tasks and Reviews tabs. Task dialogs show no discussion, linked decision or edit permission.
- Notify raises to-dos for due and overdue tasks of the person's own task list without an assignee, and none for a task without a due date. The inbox lists tasks, reviews and notices only.
- A new vault keeps its records in `Collaboration/` (store layout 2) from the first start; the task folder is created under `Orbit/` by default.
- Split View starts each pane on all of its folders, keeps its change history for 24 months and has no "Owners and permissions" menu item.

### Fixed

- Split View removes its emptied old history folder on Obsidian 1.15, which refuses a non-recursive removal of a folder (the upstream build logs an error at every start instead).

### Notes

- A vault runs either Orbit Personal or Orbit Collab: the plugin IDs are the same, and the installer refuses a vault that has Orbit Sync, Orbit Decisions, Orbit Comments or Orbit Projects.
- Checked once in an isolated Obsidian 1.15.0 on macOS with a synthetic vault; Windows, Linux and mobile are not checked.
