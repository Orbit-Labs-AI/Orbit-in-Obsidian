# Changelog

English | [简体中文](./CHANGELOG.zh-CN.md)

All notable changes to Orbit in Obsidian Personal are recorded here. Versions follow the repository's [release workflow](../../docs/releases.md).

Earlier versions: [0.0.1 to 0.0.8](CHANGELOG-0.0.md). Until 0.1.0 the product was called Orbit Collab, and its Personal edition Orbit Personal.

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
