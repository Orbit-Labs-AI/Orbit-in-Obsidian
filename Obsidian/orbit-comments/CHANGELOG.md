# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased

### Changed

- The comments page in the right sidebar is redesigned. A fixed header holds **Comments** with the count, new comment, **Sort** (**Document order** / **Newest**) and close, then a segmented **Unresolved / Resolved / All** filter. Document threads show the highlighted quote of their passage (click it to jump there and flash the passage) or a file chip for whole-document threads; task, mention, request and decision threads get a kind chip and **Open details**. The page lists only the open note's threads, and its filter and sort are remembered on this device.
- The margin header shows **Comments** with the count, an **Unresolved / All** switch, **Comment on the selection or the whole document** and **Open comments in the sidebar**; an orange chip counts threads that need attention. Collapsed notes show two lines. An expanded note shows the thread under one slim bar with **Collapse thread**, so the author no longer appears twice.
- Threads fold everywhere: cards and dialogs show the latest comment behind a one-line summary, Posts shows the latest two behind **Show all N comments**, and more than two replies collapse behind **Show N more replies**. Long comments are clamped to about six lines with **Show more**.
- Comment rows are quieter: avatar, bold name, time and edited marker, with Like, Dislike, **Reply**, **Edit**, **Mark as resolved** / **Reopen** and **Delete** on hover or keyboard focus (always on touch screens). Replies are indented one level.
- The composer opens only when you reply or add a comment. **Send** (Cmd/Ctrl+Enter) and **Cancel** (Escape keeps the draft) replace **Post comment**, also in margin draft notes.
- Reattach a detached thread with **Reattach** on its card, then select the new passage and use **Attach here**.
- `renderDiscussion`'s `showComposer` now defaults to `false`, and `maxVisible` remains only as an alias of `peek` with the link fold style.

### Added

- Delete your own comments for good. The first click on **Delete** turns it red ("Click again to delete", with the number of replies that go too); a second click within 4 seconds removes the comment with its replies and their reactions, and a document thread's root takes the whole thread. No placeholder remains. Deleting needs the current Identity (`api.purge`).
- `CommentsService.remove(id, {expectedHeads})`; the Comments API adds `remove` and `reveal(topicId)`, which opens the passage and flashes it. `renderDiscussion` takes `collapsed`, `peek` and `foldStyle` (`summary`, `link` or `none`), and its handle adds `compose()`, `fold(bool)` and `isFolded`. `discussion.js` exports the two-step `deleteButton`.
- `data.json` keeps the comments page's `listFilter` and `listSort` on this device.

### Fixed

- Comments that older builds only marked as deleted no longer show a "Comment deleted" placeholder: their replies show in their place, and counts leave them out.

### Removed

- The sidebar's **All threads** list and kind filter, **Open in Board** / **Open decision** links (use **Open details**), the **Show resolved** checkbox (use **Unresolved / All**), **Post comment**, **Cancel capture (keep text)** and soft deletion.

### Earlier unreleased changes

- Comments show as Word/PDF-style sticky notes in a margin beside the text in Live Preview, Source mode and Reading view, colored by author and linked to the stacked underlines. Hovering a note highlights its underline and the reverse; clicking either expands the full thread in place.
- New comments open as a draft note in the margin: **Post comment** or Mod+Enter posts, and **Cancel** or Escape keeps your text for the next draft. Without a visible margin, the sidebar composer is used as before.
- The margin adapts to the pane: beside the text when there is room, moving the text aside in panes at least 640 px wide, and small count markers in narrower panes. With the margin visible, its header (count, threads that need attention, comment on the whole document, open the list, show resolved) replaces the floating Comments button.
- Underlines and notes stay with their text while you type unsaved edits.
- Commenting on a selection in a note with unsaved edits saves the note first instead of failing.
- Threads stay attached after a reload or on another device even when the page changed after the comment, so replies work again; before, any edit detached them after a reload and replies were refused. A range still attaches only to its exact quotation and context; otherwise it shows as detached or ambiguous, never guessed.
- In Reading view, **Comment on this passage** appears only while you hover or focus a section.
- The sidebar lists every thread of the note, or of the vault with **All threads** (formerly **All document threads**), with a kind filter (All threads, Document threads, Tasks and mentions, Decision threads), and opens task and decision threads in Board or Decisions.
- Typing `@` in a comment composer or draft note opens the member picker; for `@` alone its first row is `@所有人` (`@All` in English), which mentions every member.
- New settings: **Comments in the margin** (on), **Margin width** (220–400 px, default 280) and **Show resolved threads** (off), stored only on this device.
- Orbit Comments now provides the comment service and every discussion thread in the suite, including the threads in Board and Decisions; enable it to read and write comments. The discussion and composer styles moved here from Identity's stylesheet.

- **Comment on selected source text**, **Comment on active document** and passage actions open the right sidebar when it is collapsed, so the composer is visible.
- Threads whose document moved into the archive no longer show in the sidebar or its counts, and archived notes offer no comment action in the editor menu.

- Discussions open inline: document and range threads expand inside the Comments sidebar, and task, mention, decision and Posts threads open directly under their card. There is no popup or floating panel; clicking the comment button again collapses a thread and keeps the unsent draft. `api.open({ topicId })` reveals the sidebar, selects the thread and expands it, returning a function that collapses it; the old `anchor` option is ignored.
- The sidebar shows an inline compose section while a passage is captured. The composer is Obsidian's own Markdown editor with Live Preview, so formulas, lists, code and links render as you type: Mod+Enter posts and Escape cancels the capture, keeping your text. Hosts without that editor fall back to a text area with a live preview.
- Every comment can be answered in place; replies form an indented thread. Comments show avatar and alias in the member's color, relative time and an "edited" marker, with reply, edit, delete, resolve and reactions on hover.
- The always-visible help text and review button are gone: a short notice appears only when the topic or your identity changed while you were writing.
- Clicking an underline opens the thread without moving the caret out of the note. Underlines use the same member colors as avatars and mention pills.
- Errors from Comments actions appear in the sidebar; a popup appears only when no Comments sidebar is open.

- Fix selection toolbar geometry reads during CodeMirror's measurement write phase and load deferred sidebar views before refreshing them. Real-host acceptance used an isolated synthetic vault.
- Record incomplete deployment acceptance: the inline discussions and embedded composer have not been checked in a real host yet, and earlier real-host results apply to a previous snapshot. See the [verification record](../../docs/orbit-upgrade-verification.md); passing offline checks is not acceptance of the current UI.

- Render all document/task/decision saved comments and previews with live native Obsidian Markdown/LaTeX, with async-race and Component cleanup.
- Reveal a selection action immediately for pointer and keyboard selection, without right-click or focus stealing; suggest `Mod+Shift+M`. Register host-external CM6 decorations and stack deterministic Identity-colored author/range underlines. Reading subranges/overlays require exact complete-section mapping or refuse safely; stale/excluded/detached ranges are never guessed.
- Add Like AND Dislike, toggling the active choice to neutral withdrawal. Store one actor-owned, revision-guarded causal reaction per comment/member, retain conflicts/history, exclude conflicted reactions and prevent duplicate counts or editing another author's comment. Extend APIs, bilingual usage/contracts and offline DOM/CM/reaction fixtures; real Obsidian rendering, themes, popouts and IME still need acceptance. No version bump or installation.

- Initial 0.0.1 standalone desktop plugin: right-sidebar document/range discussions, document count bubbles, saved-source editor/menu capture and Reading/Live Preview source-section entry points.
- Reuse Identity's comment journal and shared discussion renderer for nested replies, own edits/deletion and root-author resolve/reopen; integrate arbitrary document and mention threads into Board Posts with member/text filters and source/comment navigation.
- Automatically discover ordinary Markdown inside the existing protected shared scope. Preserve explicit configured scopes; new scopes retain safe-vault defaults. Never modify arbitrary source Markdown to attach a document comment.
- Capture full source/text hashes, UTF-16 range quotation and context. Treat drift/missing context as detached and duplicate matches as ambiguous, never guess. Follow proven same-file renames in-session; use a unique existing document ID or original path/full hash after reload, with explicit owner reattachment otherwise.
- Expose versioned consumer APIs and Identity `comment.*` requests with explicit source/topic/parent/comment revisions and actor/provider/file guards. Preserve drafts across ordinary refresh/filtering, not view close or plugin reload.
- Add a three-file installer, bilingual guides and offline regression fixtures. No live installation, native host acceptance, Word/.docx support or publication is claimed.
