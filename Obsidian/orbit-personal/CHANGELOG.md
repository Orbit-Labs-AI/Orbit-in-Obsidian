# Changelog

English | [简体中文](./CHANGELOG.zh-CN.md)

All notable changes to Orbit in Obsidian Personal are recorded here. Versions follow the repository's [release workflow](../../docs/releases.md).

Earlier versions: [0.0.1 to 0.0.8](CHANGELOG-0.0.md). Until 0.1.0 the product was called Orbit Collab, and its Personal edition Orbit Personal.

## Unreleased

### Changed

- **Repository**: Pull requests, changelogs, release notes, issue forms and documents are written in English first and then completely in Chinese. `AGENTS.md`, `CONTRIBUTING.md` and `docs/releases.md` have Chinese versions beside them.

## 0.0.11 — 2026-12-08

Orbit in Obsidian Personal 0.0.11 lets you copy a passage of a comment or a whole comment as Markdown and lets an agent adapter retry a reply safely; it also fixes locating comments in the history, the comment store, page review titles in narrow sidebars, copying embedded images in Diagrams, the Split View fold button and structure selection.

### Added

- **Orbit in Obsidian Personal** (`orbit-personal`), **Orbit Notify** (`orbit-notify`): Comment text can be selected to copy a passage, and **Copy comment** copies a whole comment or reply as its original Markdown from the margin card, the thread or a notification.
- **Orbit in Obsidian Personal** (`orbit-personal`): `comment.reply` takes an optional lowercase UUIDv4 `requestId` with `expectedTopicHeads` and `expectedSourceHash`, so an agent adapter can retry a reply on the same device without writing it twice or under another agent's name; reusing the ID for another writer, text or target returns `CONFLICT`.

### Fixed

- **Orbit Split View** (`orbit-split-explorer`): The hidden fold button at the start of a pane's head no longer keeps its room, so the folder icons start at the edge; it still appears when the pointer nears the head's left edge or it gets keyboard focus.
- **Orbit in Obsidian Personal** (`orbit-personal`): In structure selection, Left from a list item that is its list's only item reaches the section; it used to select that list, which covers the same lines, so the selection seemed not to grow.
- **Orbit in Obsidian Personal** (`orbit-personal`): Locating a comment skips history snapshots whose text is unavailable, so an unreadable final snapshot no longer keeps the editor busy retrying the same comment.
- **Orbit Notify** (`orbit-notify`): Page review titles and folder paths wrap to the width of a narrow sidebar, including names without spaces.
- **Orbit in Obsidian Personal** (`orbit-personal`): The comment store no longer sets aside a month folder or a temporary write file as an unreadable comment file, and forgets a set-aside file once it is deleted.
- **Orbit Diagrams** (`orbit-diagrams`): Right-clicking embedded non-PNG/JPEG images (SVG, WebP, GIF, AVIF, BMP, TIFF) and choosing **Copy image** now rasterizes them at 2× resolution to valid PNG bytes before writing to the clipboard via shared `orbit-core/ui/image-clipboard.js`, fixing Obsidian 1.15's "Unable to copy to your clipboard" error; Mermaid, Pele and heatmap diagrams also gain one-click 2× PNG **Copy image** buttons in both the corner toolbar and Full View modal.

## 0.0.10 — 2026-12-04

Orbit in Obsidian Personal grows to eight plugins (six offline core + two optional network add-ons) while cutting its five original plugins' source footprint by over 40%: structured JSONL task storage with an inline detail pane, a single-user Choice Log, single-user Document Lifecycle with an automatic attachment registry, offline Diagrams, standalone Orbit PDF, and optional Personal Projects and Link Cards — all inside the single `Orbit/` store folder with zero accounts or team wording.

### Highlights

- **Structured Task DB & Master-Detail Board**: New tasks live in per-device JSONL files under `Orbit/data/tasks/<YYYY-MM>/local--<device>.jsonl` (legacy `Orbit/任务.md` migrates losslessly once); Board adds an inline task detail pane beside list/table/board/whiteboard layouts, a **Choices** tab, a **Comments** tab, and shared router navigation.
- **Choice Log**: Capture personal choices, trade-offs, options, conclusions, and optional revisit reminders under `Orbit/data/choices/<uuid>.json`, embed them in notes via ` ```orbit-choice ` blocks, and review due revisits in Board and Notify.
- **Document Lifecycle & Attachment Registry**: Check backlinks, linked tasks, and referenced attachments before archiving or restoring notes (no Git required), backed by `Orbit/data/attachments.json` and orphan detection.
- **Six Offline Core + Two Optional Network Plugins**: `orbit-diagrams` (offline Pele + Obsidian Mermaid rendering, zero Kit CSS) joins the six default offline plugins; `orbit-projects` (GitHub repository PR/Issue dashboard and sanitized publications in `Orbit/projects.json` and `Orbit/data/publications/`) and `orbit-tweet-card` (rich link cards with Fake-IP `198.18.0.0/15` refusal, zero Kit CSS) are opt-in via `install.mjs --with-network`.
- **Standalone Orbit PDF**: Orbit PDF now works even when Orbit in Obsidian Personal is turned off, falling back to Obsidian's UI language and reading its own bundled kit.

### Added

- **Orbit in Obsidian Personal**: Structured Task DB (`Orbit/data/tasks/`), Choice Log (`Orbit/data/choices/`), Document Lifecycle & Attachment Auto-Registry (`Orbit/data/attachments.json`, `Orbit/data/doc-meta.json`), shared `OrbitRouter` (`app[Symbol.for("orbit.shared.v1")].router`), and expanded Agent Bridge operations (`choice.*`, `lifecycle.*`, `document.*`, `comment.query`, `comment.capture`, `comment.add`, `comment.edit`, `comment.resolve`, `comment.reattach`, `comment.open`).
- **Orbit Diagrams** (`orbit-diagrams`): Renders Mermaid and Pele diagrams cleanly in Reading view and Live Preview without carrying any UI Kit stylesheet.
- **Orbit Projects** (`orbit-projects`, optional `--with-network`): Personal repository workspace stored in `Orbit/projects.json` with GitHub Issue/PR status, inline diff/comment inspection, sanitized publication snapshots in `Orbit/data/publications/`, and a Notify inbox provider.
- **Orbit Cards** (`orbit-tweet-card`, optional `--with-network`): Turns X/Twitter and web links into clean offline-cached cards with strict private/Fake-IP network refusal and zero UI Kit CSS.
- **Orbit Notify**: `registerProvider` / `ProvidedRows` API for plugin sections (including Choice Log revisits and optional Projects alerts), async buffered activity/stats writes, row-signature diffing, and lazy per-tab refresh.

### Fixed

- **History & Comments**: Isolated cross-note history text cache keys (`path\0id`, `BUG-280`), fixed `GitSource.follow()` so HEAD watching awaits repo discovery (`BUG-281`), wired history-followed anchors into `CommentInterface` refresh and reveal (`BUG-282`), fixed UTF-8 byte-length checks in File recovery and cyclic `relatedpath` termination in Obsidian Sync (`BUG-300`), and eliminated duplicate `file-menu` listeners and duplicate `orbit-personal:loaded` events (`BUG-283`, `BUG-297`).
- **Tasks, Reviews & Markdown**: Fixed local timezone dates and strict `YYYY-MM-DD` due-date validation (`BUG-295`), serialized `WorkspaceService` writes and cleanup (`BUG-293`), wrote review frontmatter before emitting reminders (`BUG-294`), removed double HTML escaping in `safe-markdown.js` (`BUG-301`), fixed `Private/` and `Archive/` vault filtering (`BUG-101`, `BUG-291`), and completed `Orbit/README.md` (`BUG-296`).
- **Board, Notify, Split View, PDF & Add-ons**: Resolved 68 bugs across Round 1, Round 2, and live hidden Obsidian E2E: eliminated ReDoS on pathological HTML in Notify (`BUG-279`), fixed stale waiting-review stats (`BUG-285`), Board Reviews stale-row removal (`BUG-284`), Notify comment mark-read-after-reveal (`BUG-290`), `reveal.js` / `reviews-panel.js` DOM & timer leaks (`BUG-299`), PDF open-ended page range `"3-"` (`BUG-286`), PDF CSS cache invalidation (`BUG-287`), PDF `/tmp` preview close race (`BUG-288`), PDF pop-out DOM & language sync (`BUG-298`), OC-25 standalone PDF (`BUG-302`), Split View review/storeReady/layout/command fixes (`BUG-292`), lazy i18n catalog thunks (`BUG-289`), `ensureFolder`/`plainTitle` deduplication (`BUG-304`), `install.mjs` Personal `orbit-projects` support (`BUG-305`), repository clone paths in README (`BUG-303`), plus Round 2 & live-E2E hardening across Task DB UUIDv4/CRLF/concurrency, Choice Log live blocks, Git-free Lifecycle `vault.rename` archiving and attachment attribution, Notify choice reminders & accessible comment rows, PDF print-ready/cancel guards, Diagrams SVG ID isolation, Projects XSS/safe-HTML/host guards, and Cards IPv6/DNS-rebinding SSRF + cache guards.

## 0.0.9 — 2026-12-04

Your notes get comments and a history: you and your agents comment on any passage, every note shows its comments in a margin with a button for its history, and the history page lays out every version that Git, Obsidian Sync or File recovery keeps. A short guide opens once in a new vault.

### Highlights

- **Comments**: Select a passage, or use structure mode for a whole paragraph, list, code block, table, formula or image, and write in the margin beside it. Reply, edit, resolve, reopen and delete in the thread; the Comments sidebar lists a note's threads with filters.
- **History**: **Show the history of this note** opens one timeline of the versions that Git, Obsidian Sync and File recovery keep, with the detailed comparison of Orbit in Obsidian Team's edit history.
- **Agents**: Agents comment, reply, resolve and reopen for you through the request channel; their comments carry the tags @Harness/Model and @Agent, yours show 你 (You).

### Added

- **Orbit in Obsidian Personal**: Comments on notes, kept as one file per change under `Orbit/data/comments/`, so two of your devices never write the same file. A thread follows its note when you rename or move it in Obsidian. A note you put into the trash, or that Git or Obsidian Sync takes away and brings back, keeps its threads, also when it comes back to the place it had before an archive move. Commands **Comment on selected source text** (Mod+Shift+M), **Comment on a structure** (Mod+Shift+K), **Comment on active document**, **Show comments in the sidebar** and **Show comments in the margin**.
- **Orbit in Obsidian Personal**: Every note has a comment margin with two page buttons, its comments and its history; in a narrow pane the margin folds into the two buttons.
- **Orbit in Obsidian Personal**: The history page of a note: Git commits (also across renames) and the changes not committed yet, Obsidian Sync's versions, and File recovery's snapshots, in one timeline with each version's source and a filter by source. A note without versions says what would give it one. Open it from a note's menu, the file explorer's menu or the command list.
- **Orbit in Obsidian Personal**: A getting started guide opens once in a vault where Orbit in Obsidian Personal starts for the first time: the plugins that arrived and your first steps. It never interrupts an update; **Open the getting started guide** and **Getting started** in the settings open it again.
- **Notify**: A **Comments** tab lists the comments and replies your agents write on your notes, unread first, with the passage and its place; **Reply** answers as you, **Resolve** resolves, and a click opens the note with the passage selected.
- **Orbit in Obsidian Personal**: Structure selection combines blocks into one comment: Shift-click, a drag or Shift with an arrow key adds blocks, Left selects the enclosing list, callout or section, and a click no longer ends the selection.
- **Orbit in Obsidian Personal**: A ribbon button opens the Comments sidebar and focuses it, and Notify's bell now focuses its tab too.
- **Orbit in Obsidian Personal**: The right sidebar holds Notify and the Comments sidebar by default, added once on each device, and Backlinks, Outgoing links and Outline no longer come back at every start; one you open on purpose stays.
- **Orbit in Obsidian Personal**: A quote in a comment card renders from the note's current text, so a table keeps its header, a callout its title and an image shows, and a long quote opens in place with a click, Enter, Space or **Show the whole passage**, also beyond 4,000 characters.
- **Orbit in Obsidian Personal**: A comment follows its passage through the note's history in Git, Obsidian Sync and File recovery: a rewritten passage keeps its comment, a text selection whose words are rewritten away stays on its whole block, and one chip says **Changed since the comment** or **Following ended**; **Show changes** compares the passage then and now, and **Edit history since then** opens the note's history page from the comment's version.

### Changed

- **Orbit in Obsidian Personal**: The installer still refuses a vault that runs Orbit in Obsidian Team's Orbit Comments, now that Orbit in Obsidian Personal keeps comments of its own.
- **Orbit Split View**: The dividers between the panes and the pane marks leave the tab order while a dialog, a menu or a suggestion list is open, so Tab stays in the dialog. A reveal in a pane scoped to another folder switches the pane and shows the item.
- **Board**: In **New task**, the subtask row's **Add** is no Tab stop until a title is typed; Enter in the title adds as well.
- **Notify**: In the **Comments** tab, **Send** under a reply waits until something is written.
- **Board, Notify, PDF**: A row of tabs too narrow for its tabs pages to the next hidden tab with its arrows.
- **Orbit in Obsidian Personal**: The structure frame stays put while the page scrolls, rests, resizes or splits and stands off the text with a thin border and a calm tint, the comment button appears after every structure selection, a note embed or a third-level list item is selected as one structure, and the bar of a commented structure sits beside the text.
- **Orbit in Obsidian Personal**: The head of the Comments sidebar is two rows: the note's title, then the state filter, the toggles **Mine**, **Agents** and **Detached** and a search that opens in place; in a narrow sidebar the toggles move into the ⋯ menu.
- **Orbit in Obsidian Personal**: With the Comments sidebar open, a note's history and comments buttons stay where they are when the pointer comes near them, and the comments button then opens the sidebar.
- **Orbit in Obsidian Personal**: A comment whose passage was removed, or rewritten in a note without a history, shows as detached with its original passage instead of being placed on nearby unrelated text, and a thread whose note no longer exists opens with its stored passage and says that the note is gone.
- **Orbit Split View**: The button that folds a pane is hidden until the pointer nears the left of the pane's head or it has keyboard focus, and stays shown on a folded pane.
- **Developers and agents**: New requests `comment.threads`, `comment.thread`, `comment.select`, `comment.post`, `comment.reply` and `comment.state`, with Orbit in Obsidian Team's parameters, answers and error codes; a write names the agent (`{"harness", "model"}`) and changes take the `expectedHeads` they read. Comment records use Orbit in Obsidian Team's one format (writers, origin and range in every record).
- **Developers and agents**: Orbit in Obsidian Personal starts one program, `git`, and only with read commands, to read a note's history; the build refuses `child_process` in any other module or bundle. The comment interface comes from the shared `orbit-core/comments` with a Personal adapter, and the bundle carries exactly the shared modules that `docs/design.md` lists.
- **Developers and agents**: `comment.threads` with a `path` that names a note's earlier path (before a rename or an archive move) finds its threads, which report the note's current path.
- **Developers and agents**: The shared core is synced from Orbit in Obsidian Team's integrated tree. The offline tests grow from 64 to 105, and hidden end-to-end scenarios in `e2e/` cover the history page, comments, the guide, the margin, the thread view and the update from 0.0.8.
- **Developers and agents**: The event `orbit-comments:open-thread` with `{ topicId, path }` opens the note at a thread and shows its card in the Comments sidebar; the shared core is `orbit-collab` 9df24a1f's (Orbit in Obsidian Team 0.1.0-dev.19), and `orbit-core/collab/identities.js` joins the shared modules that `docs/design.md` lists.
- **Developers and agents**: `comment.thread` and `comment.threads` report the following in `anchor.follow` (`state`, `rule`, `since`, `changed`, `widened`); Orbit in Obsidian Personal backs the shared seam `registerHistorySource` with a provider over its history (`historyVersionSource` in `plugins/orbit-personal/src/history-source.js`) that the shared follower reads in chunks of at most 32 versions after a checkpoint, which each device keeps per thread, and the hidden scenario `follow` checks a paragraph rewritten across two Git versions.

### Notes

- **Coming from 0.0.8**: Install this version with its `install.mjs` over 0.0.8. Your tasks, reviews, to-dos, Split View state and settings stay as they are, the store's layout does not change, and nothing under `Orbit/` is rewritten. Going back to 0.0.8 still works; it ignores `Orbit/data/comments/`.
- Every note takes comments, in archive and private folders too; only Orbit's own files under `Orbit/` take none.
- Obsidian Sync's versions are read through Obsidian's own Sync plugin, whose interface is not public; this was checked against Obsidian 1.15, not with a real Sync account.
