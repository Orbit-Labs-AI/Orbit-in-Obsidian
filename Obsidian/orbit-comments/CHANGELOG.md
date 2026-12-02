# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased

Toward Orbit Collab 0.1.0 (not released; the changes below are part of its development builds, the newest being 0.1.0-dev.12).

### Development build 0.1.0-dev.12

#### Improved

- A sent comment shows in place at once, marked as saving, and becomes the thread when the write lands; if saving fails, the text returns to the editor with the reason, or, while you write something else, the comment offers Retry and Edit; a retry after a timeout never posts twice.
- Discussions on Board rows and cards, in Posts and on decision cards in notes show only a button with their count and load when opened; a folded thread renders only the comments it shows, and liking, resolving and deleting no longer redraw the whole thread: the pressed button shows that the action is running.
- Typing in a note without comments does no margin layout work, and a commented note re-arranges its margin only when lines move; margin notes move and appear within 100 ms, changing only position and opacity.
- Moving the caret through underlined text opens a thread only once the caret rests; the comment popover uses the shared floating panel, with an icon button to close it, and repositions at most once per frame while you scroll.
- Opening a thread from Board and elsewhere opens its note at once and refreshes its place in the background.
- At start, Orbit Comments reads its data once, takes comment places from this device's cache and checks the notes on screen first, refreshes notes once Identity's records are ready (underlines and margin places no longer vanish and get recomputed meanwhile), and reads other members' changes from Git only when Obsidian is idle; it evaluates 64 modules at load instead of 86 and awaits two reads instead of four.
- Comment views refresh only when comments or reactions change, and Orbit Sync's own commits no longer cause Git reads.
- Plain-text comments appear at once instead of waiting for the renderer.
- Orbit Comments no longer carries old copies of five word lists, so wording fixes in them show in Comments too.

#### Fixed

- When a note reloads as a whole (for example after a pull), underlines and margin notes stay on the commented passage instead of landing on unrelated text; a short commented phrase that is cut and pasted next to its old context keeps its comment; typing at the start of a passage nested in another thread no longer leaves a gap in the outer underline.
- Unsent comments and replies survive when Orbit Sync reloads Orbit Comments, kept on this device per account, and Orbit Sync no longer reloads Orbit Comments while you write or send a comment or while a reply waits to be retried; a comment draft in progress stays open when its note is renamed.
- An open note no longer misses other members' new threads when refreshes overlap, and a note that cannot be read no longer keeps the underlines of other notes waiting.
- The text no longer flickers between two widths when making room for the margin brings up a scrollbar.
- Opening a thread the margin does not list, such as a resolved one, shows its popover at once instead of after 1.5 seconds, and the thread popover shows the saved passage while it loads instead of saying the text was changed or removed.
- Closed pop-out windows no longer stay in memory; disabling Orbit Comments removes its passage buttons from open Reading views.
- In Reading view, the margin of a note with embeds no longer attaches to a hidden embed, thematic breaks (`---`, `- - -`) no longer disturb comment underlines, and bars return to normal after a "show in the document" flash.
- The margin's Unresolved/All choice is kept per account.
- Replying to a document comment while someone edits the note no longer disables Send at every save of the note; comment position hints that two devices kept deleting and writing back, which made extra sync commits, are settled.
- The Comment on selection button stays busy until the comment is captured, so a second press does not capture twice.
- An outside image in a comment is removed entirely instead of leaving an empty image (or its alt text) behind.
- A comment, archive or deletion that was saved is no longer shown as failed when a sync brings a broken file at the same moment, so a retry no longer posts the same comment twice.

#### For agents and developers

- Drafts live in `orbit-comments-drafts:<login>` (local storage, this device only; at most 64 entries and 200,000 characters), the margin choice in `orbit-comments-show-resolved:<login>`, and comment places per device and account in `.obsidian/plugins/orbit-comments/snapshots/comment-locations.<device>.json`, never in Git.
- Views start after Identity's `identity:journal` milestone (fallback 10 s); Git reads wait for `idle`; Comments registers the changes view only at its first open; `orbit-comments:ready` fires when the views start. The plugin answers `hasUnsavedWork()`, which Orbit Sync's reloads wait for.
- The comments service gains `commentsRevision`, frozen shared `location(id)`, cached `query({ path })` per change epoch, and `adminAccess()` in place of `admin()`; anchor hints of another device are removed only when they predate what this device holds, or after 30 days.

### Earlier development builds

- **348x faster anchor resolution, 16x faster diffs, and Reading-view rail clamping (0.1.0-dev.9).** Added revision-keyed exact/fuzzy anchor caches with binary-searched line tables (348.6x benchmark speedup), cached word-token `diffLines` in the changes view (16.4x speedup), and clamped Reading-view margin rail positions cleanly when a note shrinks.

- **Controls on the suite's UI kit (0.1.0-dev.6).** The selection action (and Change range beside it), the margin's header (**Unresolved / All** is the kit's segmented control, its tools and the attention line are kit buttons), a note's Change range, Collapse and Undo, a new comment's Cancel and Send (with a spinner while it saves), the comment popover, the note's comment count in Source mode and the Reading-view passage action are the kit's buttons. A thread's toggle, reaction totals, Undo, more replies and folded-thread link lost the sizes and colours this plugin gave them (a reaction total was 22 px high); the folded margin's count chip has its name for screen readers as soon as it is drawn, and a margin note carries `data-topic-id`.
- **Reading view no longer pushes blocks down (0.1.0-dev.6).** The passage action sits on its section's last line at the right edge instead of floating after the section, where it pushed a following table, code block or card down by about 28 px in every note with comments.
- **The changes button opens a tab (0.1.0-dev.6).** The margin's changes button opens the redesigned changes view in a tab beside the note (with a history rail like a Git graph, a member filter and a clearer diff) instead of a dialog.
- **Typing and scrolling stay smooth (0.1.0-dev.5).** A save no longer refreshes every note on screen: only the notes whose text changed refresh, and all of them only when comments, their places, people or settings changed; bursts of events are handled once. The comment service resolves a thread again only when its note, anchor or hints changed, reads notes through Obsidian's cache and lists the journal once per change. Reading view has one tracker per window instead of one per paragraph, and draws underlines only for notes with threads and only for paragraphs in view. A thread builds its comment editor only when you start writing, and redraws only when its own comments or reactions change.
- **The margin opens in one step (0.1.0-dev.5).** Where the text column makes room for the margin, it moves at once instead of gliding, which reflowed the whole note on every frame; the notes still slide in.
- **Moved paragraphs keep their comments (0.1.0-dev.5).** A commented paragraph that was cut and pasted elsewhere, or dragged, no longer shows "The commented text was deleted", in the editor or on other devices.
- **Comments stay through passing problems (0.1.0-dev.5).** While Identity reports a passing problem (for example during a sync merge), margins, underlines and the ranges the editor follows stay as they were instead of vanishing.
- **Fewer anchor files (0.1.0-dev.5).** A device removes its position hint instead of rewriting it when the thread is found without it, keeps a hint's time when only offsets change, and any device removes hints of resolved or packed threads, hints older than a thread's newest hand-chosen range and old hints of devices that no longer exist. Another member's synced edit no longer counts as followed by this device's editor, packed threads are never loaded for this check, and a device with a slow clock no longer ranks its new choice below older ones.
- **Unresolved/All is a device choice (0.1.0-dev.5).** The margin's switch and **Show resolved threads** are kept on this device and never change the team's settings; **Show comments in the margin** with the margin turned off now says so instead of turning it on.
- **Steadier view (0.1.0-dev.5).** The selection pill no longer disappears on every sync, a closed popout window releases its pill, and comment bodies and quotes no longer flash empty while they re-render.
- **`reveal` opens where asked (0.1.0-dev.5).** `api.reveal({ topicId, leaf })` opens the note in a new `tab`, a `split`, a new `window` or the `current` pane.
- **Admins moderate comments.** Admins resolve or reopen any thread, delete, permanently delete and restore others' comments, and re-select their range, at once and for every member's build; they never change others' words.
- **The comment bar follows the view.** The margin header (Comments count, Unresolved/All, new comment, Board, changes) and the folded count chip and changes button stay at the top of the view while you scroll, in Live Preview, Source mode and Reading view. The header is hidden by default in every mode, also with folding off, and appears when the pointer moves near its place at the top of the comment column, covering notes only while shown; on a folded margin it appears beside the chip without opening the margin. It hides shortly after the pointer leaves and at once on scroll; keyboard focus still shows it.
- **One Git head watcher (0.1.0-dev.4).** Comments shares the vault's Git head watcher with Identity and Notify, which stops while the window is hidden, and its Git commands report slow runs and failures to the suite's diagnostics.
- **Threads share one listing (0.1.0-dev.4).** Discussion threads rendered together (a Board redraw, a thread list) share one listing of comments and reactions while the journal is unchanged, instead of each listing and copying every comment in the vault; each thread still gets its own copies. The check that a path stays inside the vault is reused briefly (see Orbit Identity).

## 0.0.8 — 2026-10-29

Released with Orbit Collab 0.0.9. Round "Feature 3": admins close discussions, and the wheel scrolls the note over an open comment.

- **The wheel scrolls the note over an open comment.** With the pointer over an expanded margin note, the wheel scrolls the note's text again; a long thread still scrolls by itself first and then hands the wheel on to the text.
- Admins (the team's maintainers, Orbit Identity 0.0.9): **Resolve discussion** on every task and decision topic in the shared thread (also for the topic's person in charge), adding the resolved closing note; **Mark as resolved** / **Reopen** on another member's document thread, disabled with the waiting members in its tooltip until every member runs Orbit Collab 0.0.9. Admins never edit or delete others' comments.
- Comments configures the shared permission checks with Identity's `isAdmin` on load.
- The comments provider's `query()` / `topics()` pass Identity's admins: admins join `responsible` on task and decision topics, and document topics carry `adminResolve: { allowed, waiting }` for an admin who is not the thread's starter (null otherwise).

## 0.0.7 — 2026-10-29

Released with Orbit Collab 0.0.8. The build includes the shared fixes for store layout 2 (member folders, history packing), the property model's new notification properties and the shared translations; Comments itself did not change.

## 0.0.6 — 2026-10-29

Released with Orbit Collab 0.0.7. The build includes the shared discussion state (comments.js `topicState`: a discussion closed by its person in charge counts as resolved), the translations of Board's **Resolve discussion** and the license notice that names Orbit Labs; Comments itself did not change.

## 0.0.5 — 2026-10-29

Round "Feature 2": a changes button beside the comment chip opens a diff view of the note.

- **Author.** The plugin's author is Orbit Labs; Obsidian's plugin list no longer says "Orbit Labs contributors".
- **Changes button and diff view.** A round button left of the comment chip in a note's right margin (also on notes without comments, and among the header tools while the comments rail is open) shows when other members changed the note, with a dot while a change is unseen. It opens a diff view of the note's changes, newest first, each with its editor, time and size; the selected change shows the lines and words it added in green and those it removed in red, struck through. **Changes since you last looked** comes first when there are unseen changes, and **Highlight in the note** flashes the change in the note. Each change holds only its editor's own consecutive commits, split at merges and other members' commits; after a pull, only the notes the pull touched are read again from Git.
- **Store layout.** Follows the collaboration store's layout: from `Agent/collaboration/` to `collaboration/` at the vault root once the team moves the store (anchor hints).

## 0.0.4 — 2026-10-27

Released with Orbit Collab 0.0.5. The build includes the shared translation that Orbit Sync's new status line uses; Comments itself did not change.

## 0.0.3 — 2026-10-26

Round 6 ("Bug Fix 3"): comments keep exactly their passage, follow renamed notes and can be given a new range.

- **Edge text stays out.** Text you type right before or after a commented passage no longer becomes part of the comment, also after saving, in Reading view, on other devices and after reloads. Edits inside the passage still belong to it.
- **Comments follow renamed notes.** Comments follow notes that were renamed or moved (also whole folders), on every device and after restarts, instead of losing their place. Older resolved threads written under a note's earlier name stay available.
- **New: Change range.** Open a thread (click its underline, its note in the margin, or **Show in the document** from the Board), click **Change range**, select the new text and click **Use as the new range**. While a thread is open, the selection pill also offers **Change range**. Anyone who may edit the note can do it; nobody is notified. The chosen range holds even when a device that still saw the old passage (an older build, or an editor that had mapped it) reports it again. Builds before 0.0.3 keep showing the previous range of a thread that another member moved this way until they update.
- A lost thread can now be given a new passage by anyone who may edit the note, not only by its author (**Change range** replaces **Reattach**).

## 0.0.2 — 2026-10-23

- **Team settings apply live.** Where Orbit Sync shares Comments' settings, a change from the maintainers applies at once (margin, folding, width, resolved threads) and refreshes an open settings tab, without reloading the plugin (`onExternalSettingsChange`).
- **The settings tab shows team-managed settings.** On a member's device it says **Team settings · managed by @…** and disables the shared controls; it updates when Orbit Sync's policy or the device's role changes. The note below the settings now says that the maintainers' values apply where Orbit Sync shares them, instead of asking to keep the file out of sync.

## 0.0.1 — 2026-10-22

First release of Orbit Comments: margin comments that follow their text, and the comment service behind every Orbit discussion.

### Round 4 (2026-10-22)

- **Underlines move with the text (R4, R7).** Line breaks, text before or after, and edits inside a commented passage no longer detach it. Replacing the whole passage moves the thread to the new text; deleting it leaves a small dot where it was (its note says "The commented text was deleted.") and undo brings it back. A note rewritten from outside (a Git pull) keeps its underlines on the same words without flicker, and an edit elsewhere never moves or drops one.
- Position hints: a device whose editor followed a passage through the member's own typing writes `Agent/collaboration/anchors/<topicId>--<login>--<device>.json` once the text is saved and only when the stored bases cannot find the place on their own (about 2 s later, at most once per thread every 10 s), so Reading view, other members and later sessions agree. Hints are per device (no Git conflicts), name their source (`mapped` before `confirmed`) and anchor revision (`anchorHash`), need canonical times at most a day ahead, are capped at 16 KB, and are removed by their device when the thread is deleted or reattached. Reloads from disk and resolved threads never write; the journal is unchanged.
- `resolveAnchor(anchor, raw, hints, { strict })` finds a changed passage again: exactly for a recorded text, else by scoring candidates from every basis (exact occurrences of the quote, the text between the surviving prefix and suffix context, or an approximate match beside one of them) by the context they kept and their likeness to the quote (CJK compared by character pairs), never across a heading or the front matter. Equal candidates are ambiguous; position never decides. Results carry `exact`, the current `quote`, `strong`, and `deleted` for the place of a deleted passage. `strict: true` (used by Orbit Sync's conflict resolver, which writes text there) accepts only an exact basis or a unique quote with unchanged context. The owner's device records a changed passage found with both contexts once two refreshes agree.
- **No comments sidebar (R5).** The comments page, its ribbon icon and **Open document comments** are gone; a saved layout's leaf of it closes on start. Every thread is in Board's **Posts**, which the margin's **Show all comments on the Board** and the **Comments (count)** bubble open. Without room for a margin (or with it off), new comments and threads open in a popover beside the passage.
- Threads whose passage was lost keep a note where it was last seen, with the reason and, for their author, **Reattach**; select the new passage and use **Attach the thread here**.
- **Precise navigation (R1b).** `api.reveal({ topicId, commentId })` opens the note at the passage, flashes the underline, expands the margin note (or a popover) and flashes the comment; it resolves `{ ok, status: "attached" | "moved" | "detached" }`. `api.displayQuote(topicId)` gives the passage as display Markdown. `CommentsService.open(id)` routes a document comment to `reveal`, a task comment to Board `openTask(id, { commentId })` and a decision comment to Decisions `openDecision(id, { commentId })`. `api.open` keeps working and never opens a sidebar.
- Quotations render as in the note (`excerpt.quoteMarkdown`): indentation, inline math and code never break.

### Changed

- The margin folds away while you do not use it: threads show as small markers at the right edge under a count chip, and the text stays centered. It opens when the pointer rests near the right edge (never during a text selection), when the cursor or a selection enters commented text (that thread expands and the cursor stays in the text; overlapping passages open the innermost, then the earliest), when you click a marker or the chip, start a comment or focus a note with the keyboard. It folds again about 1.2 seconds after the pointer leaves, on Escape or on a click in the text, but never while a draft, reply, edit, menu, delete confirmation or **Undo** is open. Where the margin needs room beside the text, opening it glides the text column to the left as before (narrowing and rewrapping on the way) while the notes slide in, and folding glides it back to the center; the line you are reading stays at the same height, and nothing folds or opens again by itself during the glide. Panes under 640 px keep the markers and the comments page. Turn **Fold comments when not in use** off to keep the margin open as before.
- The margin header no longer covers notes: with folding on it shows only while the pointer moves over the open margin and no note lies under it, hides while the text scrolls, and appears when one of its controls gets keyboard focus.
- The comments page in the right sidebar is redesigned. A fixed header holds **Comments** with the count, new comment, **Sort** (**Document order** / **Newest**) and close, then a segmented **Unresolved / Resolved / All** filter. Document threads show the highlighted quote of their passage (click it to jump there and flash the passage) or a file chip for whole-document threads; task, mention, request and decision threads get a kind chip and **Open details**. The page lists only the open note's threads, and its filter and sort are remembered on this device.
- The margin header shows **Comments** with the count, an **Unresolved / All** switch, **Comment on the selection or the whole document** and **Open comments in the sidebar**; an orange chip counts threads that need attention. Collapsed notes show two lines. An expanded note shows the thread under one slim bar with **Collapse thread**, so the author no longer appears twice.
- Threads fold everywhere: cards and dialogs show the latest comment behind a one-line summary, Posts shows the latest two behind **Show all N comments**, and more than two replies collapse behind **Show N more replies**. Long comments are clamped to about six lines with **Show more**.
- Comment rows are quieter: avatar, bold name, time and edited marker, with Like, Dislike, **Reply**, **Edit**, **Mark as resolved** / **Reopen** and **More actions** (⋯) on hover or keyboard focus (always on touch screens). Every row aligns on one grid; each reply level indents by one avatar column, up to two levels, and the composer row shows your avatar.
- Deleting a comment has two levels. **Delete** (no confirmation) shows **Deleted · Undo** for about 8 seconds; afterwards a comment with replies stays as a muted "This comment was deleted" placeholder with the replies nested under it, which its author can **Restore** or delete permanently. **Delete permanently** (red) asks inline, naming what disappears, and hides the comment with its replies and their reactions (a document thread's root takes the whole thread), again with **Undo**; nothing is erased from the vault or Git. A just-deleted thread keeps its card on the comments page, in Posts and in the margin until its undo window ends. The deleted-comment placeholder now has this one look everywhere, also for comments that older builds marked as deleted.
- An archived decision's discussion is read-only: no composer, reply, edit or delete, reaction counts show but cannot be changed, and one muted line says why.
- The composer opens only when you reply or add a comment. **Send** (Cmd/Ctrl+Enter) and **Cancel** (Escape keeps the draft) replace **Post comment**, also in margin draft notes.
- Reattach a detached thread with **Reattach** on its card, then select the new passage and use **Attach here**.
- `renderDiscussion`'s `showComposer` now defaults to `false`, and `maxVisible` remains only as an alias of `peek` with the link fold style.
- Alignment pass: the fold chevron and the comment row (with a placeholder avatar) sit on the thread edge; rows with a hover background hang it outside the edge; the comments page uses one 12 px edge for its header, status line, composer and cards.

### Added

- `CommentsService.remove(id, {expectedHeads})` (permanent deletion through Identity's `api.purge`), `undo(id)` and `pendingUndo(ids)`; the Comments API adds `remove` and `reveal(topicId)`, which opens the passage and flashes it. `renderDiscussion` takes `collapsed`, `peek` and `foldStyle` (`summary`, `link` or `none`), and its handle adds `compose()`, `fold(bool)` and `isFolded`. `discussion.js` exports the two-step `deleteButton`, which Decisions uses. Permanent deletion and its undo need the current Identity (`api.purge`, `api.restore`).
- `data.json` keeps the comments page's `listFilter` and `listSort` on this device.
- The setting **Fold comments when not in use** (`marginAutoFold`, on by default, this device only) and the command **Show comments in the margin**, which opens the margin and moves the focus into it, or folds it again from inside.
- **Show {count} older resolved threads** ends the comments page with the **Resolved** or **All** filter, and the open margin with **All**: it loads this note's resolved threads that settled into history packs, until Obsidian restarts. It needs the current Identity (storage tiers). A note renamed after its threads were written does not offer them.

### Removed

- The sidebar's **All threads** list and kind filter, **Open in Board** / **Open decision** links (use **Open details**), the **Show resolved** checkbox (use **Unresolved / All**), **Post comment** and **Cancel capture (keep text)**.

### Earlier changes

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
