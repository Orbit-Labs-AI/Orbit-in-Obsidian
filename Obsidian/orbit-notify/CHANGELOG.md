# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased
Toward Orbit Collab 0.1.0 (not released; installed in TeamHub as development build 0.1.0-dev.4).

- **Team activity (0.1.0-dev.5).** A new main-area tab, 团队动态, lists what the others did since your last visit, today or in the last 7 days: pages created, edited (body changes only) and deleted, tasks completed, decisions closed and releases, by member or by folder, 30 rows at a time. Open it from the inbox header or the command **Open team activity**, which also reads an open tab again; **Mark all as seen** records your visit for all your devices. On start it opens once behind the open note after the first sync when others changed something (Settings → **Show team activity on start**, on by default). Git is read only while the tab is open.
- **Panes load as you scroll (0.1.0-dev.5).** Each pane draws its first 30 rows and 30 more when its end comes into view; folded panes (Read, Archived) only count their rows until you open them. Rows stay as they are while a sync changes nothing they show, relative times update in place, and excerpts render only near the visible part, three at a time. While you read further down a pane, rows that arrive above it no longer push the list: a "{n} new" chip in the pane's header takes you back to them.
- **A click lands where the card says (0.1.0-dev.5).** An edit row of a moved or renamed page opens the page where it is now instead of nothing (and no longer turns read without opening); an edit highlight opens at the changed passage as the page reads now and says when it opened only nearby; a folded entry opens its headline row's place; packed (cold) comments and decisions are loaded instead of shown as deleted; a mention that left Identity's list since the panel drew it still opens; folded headings and collapsed callouts around the target open; a background tab that has not loaded yet is reused; the scroll is checked again a frame after opening; a brief Identity outage during a pull no longer fails the click; text selected before the press no longer blocks it; and checkboxes in excerpts no longer catch clicks.
- **Edits with an earlier date are no longer lost (0.1.0-dev.5).** A commit dated well before the same person's newer change of a page (a rebased or hand-made commit, or one from a device whose clock was behind) used to join that change and could vanish in it, for example in their creation of the page. It now counts as a change of its own and is announced like any other.
- **Choose where notifications open (0.1.0-dev.5).** Settings → **When you click a notification** (this device): go to the tab that shows the page, else use the current tab (as before), always the current tab, or a new tab. Cmd/Ctrl-click and a middle click open a new tab whatever the setting.
- **Less work per sync (0.1.0-dev.5).** Notify announces a change only when rows, delivery or marks changed; reminders are read once per change of Identity's records, not three to five times; another device's read marks no longer run the Git feed; the feed extends its commit window instead of reading it again, computes which commits reach which from that window instead of asking Git per pair (and counts every open change, not only the earliest eight), reads new events and an edit's earlier changes with path-limited Git reads, and reads base texts in one batch; release records are verified together and remembered on this device; one Git reader serves the plugin; and excerpts are kept per file version.
- **Fewer flickers and rewrites (0.1.0-dev.5).** The status bar count keeps its value while Identity is briefly unhealthy; a refresh error clears after the next successful cycle; a failed base read is tried again; two devices on different builds no longer rewrite each other's to-do snapshots; and resending a page's mentions keeps its properties in their canonical order.
- **Admin changes reach the owner.** A change an admin wrote in the owner's name counts as the admin's: the owner is notified, the admin is not.
- **Submitted tasks wait for acceptance.** A task submitted for acceptance (in review) no longer reminds its assignees of the deadline; its owner gets one to-do, "Task … waits for your acceptance", whose Complete accepts it, and the assignees' earlier to-dos end as Submitted for acceptance.
- **Agent work is marked.** Rows from commits with an `Assisted-by` trailer, and agent pages waiting for review, show the sender as "Name (Agent)" in cards, rows and banners.
- **Ended votes are news.** "Voting has ended" moved from To-do to Activity → Updates, since there is nothing to do; the To-do count no longer includes it.
- **No flash of old mentions after a start or update.** Mention reminders no longer show in Activity as unread before the activity feed's first run and the reader's marks have loaded.
- **Rows open while a note has a selection (0.1.0-dev.4).** Selected text anywhere, for example in the note, blocked every row's click; now only a selection inside the row counts. A press on a row holds the panel's redraw back until the click, so a redraw after a pull no longer swallows the click.
- **An update keeps the inbox open (0.1.0-dev.4).** Notify closed its inbox panel whenever it was unloaded, so every update through Orbit Sync closed the panel, and on a maintainer's device the shared team layout lost it. The panel now stays where it is and Obsidian opens it again when the plugin loads.
- **The inbox redraws only while shown (0.1.0-dev.4).** A collapsed sidebar, a tab behind another or a hidden window redraws once it shows again.
- **Update to-dos for development builds (0.1.0-dev.4).** An update to-do for a development build (a release record whose `build` ends in `-dev` or `-dev.N`) is done once this device runs that build or a later one, as Orbit Identity's `api.build` reports.
- **One Git head watcher and diagnostics (0.1.0-dev.4).** Notify shares the vault's Git head watcher with Identity and Comments, reads the maintainers from `Tools/obsidian/sync.json` or `tools/obsidian/sync.json`, and reports slow refreshes (`notify.refresh`) and new failures (`notify.failed`) to the suite's diagnostics.
- **Quicker refreshes (0.1.0-dev.4).** A refresh asks once per run whether a path counts for activity, keeps the answers Git gives about two commits (ancestor and merge base, which never change), and benefits from Identity's reused path checks. On a copy of TeamHub a refresh with nothing new takes about 40 ms instead of 110 ms, and the first one after a pull about 150 ms instead of 470 ms.

## 0.0.8 — 2026-10-29
Released with Orbit Collab 0.0.9. Round "Feature 3": the list holds still during syncs, To-do cards act on tasks, votes and reviews, and review cards show their real state and round.

- **Review to-dos say where the review is.** A review card names its round, the first one too. When its to-do leaves the list because the review moved on (your verdict, a revision, a new round), the card no longer reads **Completed**: it shows the review's state and round as they are now (for example *Changes were requested in round 1*), and a newer to-do of the same page replaces it.
- **Decisions that wait for their owner.** The To-do's Decisions pane shows **All votes are in: end the vote to record the result** with **End voting** for your vote without a deadline that everyone answered, and a review that asked for changes on an agent page reaches the member whose agent asked for it (Reviews pane). Notify asks Identity for the new category with `accept`.
- **The inbox holds still while Orbit Sync syncs.** A refresh that changes nothing no longer redraws the list; a refresh that does keeps each pane at the row you were reading (also when new activity arrives above it in **Read**), keeps folded panes, **Show older**, expanded excerpts and keyboard focus, and shows each row's excerpt at once instead of growing the row a moment later. Refreshes wait while you scroll and run once scrolling stops. While Orbit Identity is briefly unavailable for the same account (during a Git pull) the list stays as it is; the header says so only when it lasts a few seconds. Another account's items are still never shown.
- **Mention times for Board.** `api.mentionTimes(ids)` returns, for Board's mention and request records, when this device last notified you about each one (a page's mentions sent again count), so Board can order mentions by their latest notification.
- **Act on a to-do where it is.** Task to-dos offer **Complete** and **Submit for acceptance** side by side (the task moves to **In review**, Board's acceptance column; a task already there shows that state and keeps **Complete**). A plain vote (one choice, no Other, at most 6 options), also one that an edit asks you to vote on again, shows its options as buttons that cast your ballot at once through Orbit Decisions (your earlier choice is marked; **Cast your vote** moves to the menu); other votes keep **Cast your vote**. A page's reviewers get **Approve** and **Request changes** side by side through Identity's review service, and the author sees **Mark revised** with **Open document** while changes are requested. While one action runs, the card's other buttons wait; every button is also listed by `api.actions(id)` and runs through `api.runAction(id, action)`.
- **Every to-do shows its state.** The meta line carries a chip with the task's status (**To do**, **In progress**, **In review**, …) or the vote's phase (**Draft**, **Voting** with "{count}/{total} voted" and its deadline, **Ended**); a review page keeps its state chip in the title line.

## 0.0.7 — 2026-10-29
Round "Bug Fix 4": mentions that are written again notify again, and a page's mentions can be sent again.

- **Mentions written again notify again.** A passage that someone erases and writes again mentions its members again, as an update notice should; a typo fix in a mention line stays quiet. `orbit_notify_rewrites: false` keeps a page to new mentions only.
- **Send this page's mentions again.** A command for the open note, **Send mentions again** in a Markdown file's menu and the agent request `notify.resend` raise the page's `orbit_notify_round`. Once Orbit Sync shares the change, every member the page mentions gets a new mention. The page's owner and contributors, the team's maintainers and the members listed in `orbit_notify_senders` may do it (`all` lets every member); a raise by anyone else announces nothing.

## 0.0.6 — 2026-10-29
Round "Feature 2", with the maintainer's review decision: overdue to-dos come first again.

- **Overdue first.** Each To-do pane lists overdue to-dos first, still marked in red, then the others newest first.
- **Build.** The build includes the shared translations of Board's **Resolve discussion** and the license notice that names Orbit Labs.

## 0.0.5 — 2026-10-29
Round "Feature 2": To-do keeps only work, mentions move to Activity, both tabs are divided into section panes, and an edit notice arrives once per editor.

- **Author.** The plugin's author is Orbit Labs; Obsidian's plugin list no longer says "Orbit Labs contributors".
- **To-do keeps only work.** To-do lists tasks, decisions, reviews, and sync conflicts and updates. Mentions no longer appear there and nothing offers Convert to task (Board's Mentions tab converts a mention or links it to a task). A to-do whose task, decision, comment thread or page was deleted leaves at once, without a manual archive.
- **Mentions in Activity.** Activity lists each mention once, under Mentions. Every Activity entry is a card like a to-do (kind chip, title, who and when, an excerpt) with **Archive**, which marks it read and moves it to Read.
- **Section panes.** Both tabs are divided by message type (To-do: Tasks, Decisions, Reviews, Sync & updates; Activity: Mentions, Comments, Edits, Updates), newest first. Empty panes fold to their header, open panes share the height equally, and Read and Archived start folded. Each pane scrolls on its own; drag the line between two panes (or press ↑ or ↓ on it) to change their heights. Folds and heights are remembered on this device.
- **Edit notices.** An edit notice arrives once per page and editor while it is unread: later changes by the same editor update it in place without a second banner, and it disappears when the editor restores the text. The page's owner and authors get it, as well as the authors of the changed text. Opening it shows the note with the changed passages highlighted for a few seconds. A change is announced after one quiet minute instead of four.
- **Task updates.** When someone else completes a task you created, Activity says so under Updates. The new setting **Task updates** turns these notices off.
- **Agent interface.** `notify.list` rows carry their `section`; `notify.archive` and `notify.restore` also accept Activity IDs.
- **Store layout.** Follows the collaboration store's layout: from `Agent/collaboration/` to `collaboration/` at the vault root once the team moves the store (release records, event files and conflict records).
- **Account state across the switch.** Read marks, archived to-dos and other account state from your other devices stay after the store layout switches.

## 0.0.4 — 2026-10-27
Released with Orbit Collab 0.0.5. The build includes the shared translation that Orbit Sync's new status line uses.

- **To-do count in the status bar.** A new status bar item, **To-do {count}**, shows how many to-dos are open: exactly the open rows of the To-do tab, so to-dos you archived are not counted (Identity's old count included them). The tooltip names the open and unread counts, the accent colour means some are unread, and clicking it opens the inbox on the To-do tab. It is hidden while nothing is open and follows your marks and other devices at once. Counting writes nothing to your account state. While Notify runs, Identity's reminder count is hidden, so the bar shows one count.

## 0.0.3 — 2026-10-26
Round 6 ("Bug Fix 3"): no more duplicate notifications and activity rows.

- **Moves are silent.** Moving or renaming notes no longer notifies anyone: page moves and the link updates Obsidian makes in other notes are not edits. Changes to properties only (such as the automatic author and update-date entries) and comments following their text stay silent as before. A move of many notes no longer turns a real edit in the same commit into a "changed N pages" summary.
- **One entry per person and page.** A person's later changes to the same page join the unread entry (for up to a day, with one banner) instead of adding new entries; once you read it, the next change starts a new one. Comments by one person on one document fold the same way. Mentions, decision requests, comment mentions and assignments never join such an entry: they keep their own entry and banner.
- **One entry per change.** Several mentions of you in one change are one entry, and repeated agent review notices for a page fold into one.
- **Moved pages open at their new place.** A notification about a page that moved opens it at its new place instead of saying it is no longer available.

## 0.0.2 — 2026-10-23
- **The same Notify on every device of your account.** Read marks, archived to-dos, snoozes, delivered banners and the inbox's tab and groups follow your GitHub account through account state (`Agent/collaboration/accounts/<login>/notify--<device>.json`); this device's earlier marks move there once. Archived to-dos no longer come back: archive marks never expire while the to-do is listed, and task and decision to-dos stay archived when their reminder renews (a deadline turning overdue).
- **Identical activity history.** Rows are derived from the commits (one row per finished editing change, IDs and times from the commits), so every device shows the same history. A new device loads the last 30 days quietly; the first run of this version rebuilds the history once and counts everything before the upgrade as read.
- **Edits are announced when they are finished.** While a member is still editing a section (Orbit Sync's editing sessions, or 5 minutes without a commit for older clients), nothing is shown or announced; then one row and at most one banner describe the net change.
- **Suite updates.** A maintainer's release record gives every member one row and banner and an **Update** to-do (**Copy update prompt**, **View release notes**, **Restart Obsidian**) that completes by itself once this device runs the release.
- **Calmer inbox.** Activity rows read "who did what · when" with the item (《note》 › heading) below and a two-line excerpt; to-do cards show a kind chip and title, one meta line, one primary action and an overflow menu. Sync conflicts show Orbit Sync's conflict card. The status line appears only when something needs a look.
- **Team settings.** Preferences are shared by Orbit Sync from the maintainers' devices and apply live; locked controls say who manages them.
- **API.** `markRead(ids, read)`, `archive(ids)`, `restore(ids)`, `actions(id)` and `runAction(id, action)` on `api` (version 1), and the agent requests `notify.read`, `notify.archive` and `notify.restore`.
- Release records may carry `prompt` (at most 8,000 characters): the text that **Copy update prompt** copies.

### Upgrading

- `data.json` moves to schema 3 (a per-identity feed version and a short memory of analyzed changes, `recent`). Earlier builds refuse it, so a rollback needs the file reviewed first.

## 0.0.1 — 2026-10-22

First release of Orbit Notify: native banners and an inbox for what teammates did that concerns you, read from Git without writing to it.

### Round 4 (2026-10-22)

- **Every click lands on the content.** Activity rows, their headline items, to-dos and single-item banners go to the item by the suite's navigation matrix and mark it read only after they got there: mentions and edits open the note at the block and highlight it briefly (Live Preview, Source and Reading view), document comments open the passage with the thread's margin card, task and decision comments open the details at the comment, page assignments and reviews open the page at its review banner, and sync conflicts open the note at the conflict and then Orbit Sync's resolver. A place that changed opens nearby with a one-line note; a failure keeps the row unread with the reason. Rows no longer only mark read.
- **To-dos are archived by you.** Reading clears a to-do's dot and leaves it in place; the **Read** group of the To-do tab is gone. Every to-do has **Archive**; archived ones fold into **Archived** (30 days, **Restore**). Completing actions archive in the same click. A to-do finished elsewhere stays with **Completed**, **Ended**, **No longer assigned** or **Removed** until archived.
- **Positions follow the content (R7).** Mention and edit rows keep content keys and an edit's line span and base commit, so excerpts and navigation find their text after later edits. Excerpts render whole blocks as in the note, so indentation never turns a nested item into code and LaTeX renders; an edit highlights the added words where that is safe, or shows removed words struck through.
- **Sync conflicts** from Orbit Sync that involve you appear as to-dos with **Resolve**.

### Changed

- The notification inbox is redesigned. A fixed header shows **Notifications** with the unread count (activity and to-dos), the icon buttons **Mark all as read** (for the open tab), **Refresh** and **Notification settings**, an **Activity** / **To-do** switch with unread counts and one status line for banners and Git; banners appear only when something needs attention. The list scrolls on its own.
- Activity rows are grouped by day (**Today**, **Yesterday**, **Earlier**) and show the sender's avatar, a headline that names the sender and the item (a quoted page, task or decision you can open), the text rendered as Markdown and LaTeX (clamped, with **Show more**) and one meta line with context chips, the time and folded updates. Clicking a row opens it and marks it read; a hover button marks it read or unread. Read rows fold into a collapsed **Read** group below the unread ones. A folded update makes its row unread again and moves it to the top.
- To-do rows show the person behind them, a sentence that names the item, a chip (the category, a deadline's date, or a review page's state and round) and context such as priority. Each row offers the action that completes it: review steps on agent pages (**Approve**, **Request changes**, **Mark revised**) with **Review trajectory** and **View on the board**, **Complete** and **Set due date** for tasks, **Convert to task** for mentions and requests, **Cast your vote**, **Start voting** or **End voting** for decisions, and **Reply** for comment mentions. **Mark as read** / **Mark as unread** (a read state kept on this device; read to-dos wait in a **Read** group until their work is done) and **Remind me later** (in 1 hour or tomorrow) replace the row buttons **Remind in 1 hour**, **Remind tomorrow** and **Acknowledge**; clicking the row replaces **Open item** and marks it read. The inbox no longer acknowledges reminders.
- Banners name their item: the title is the page, task or decision, and the body says who did what with one line of context (due date, priority, review round, section or edit size). Settings are grouped under System banners, Notify me about, Grouping and Git activity. **Show titles in banners** becomes **Show previews in banners**, which adds only a plain-text start of the text (at most 120 characters).
- The **Agent page reviews** switch covers review, re-review and requested-changes reminders; to-dos follow the page's review state. The page's review decision adds no vote to-do or banner, so a review is one to-do.
- When a comment's thread cannot be shown, a task or decision comment opens its task or decision instead.
- The Git activity feed no longer announces old events that a teammate's Orbit wrote back from a history pack (when a deletion is restored or an old topic gets a new comment, vote or edit), and it loads the packed records that new events refer to first, so a late reply to an old, packed comment still tells its author.
- Alignment pass: rows share the header's 12 px edge, with avatars, day titles and the read group's title on the inset; hover actions overlay the row instead of reserving width, so headlines no longer wrap early.

### Added

- Tasks assigned to you through a teammate's commit, in any member's task document, arrive as Activity rows with their due date and priority, once per task; the task's own reminder shares their banner.
- `notify.review` makes sure each agent page under review in `paths` has its review decision before the notice goes out.
- Banner test: **Send test banner** (inbox, Settings and a new command), then **I saw it** or **I did not**. After **I did not**, the inbox shows the exact steps for macOS or Windows, a note on Focus and Do Not Disturb, **Open System Settings** and **Test again**. Obsidian can report the permission as granted while macOS still blocks it, so allow Obsidian once per device in System Settings → Notifications → Obsidian. The answer is stored on this device only, in Obsidian's local storage.
- Rows of deleted comments and decisions show **Content deleted** instead of text; failed banners show **Banner not delivered**. Comments and decisions that a deletion hides announce nothing.
- `notifications.js` exports `plainText`, `plainTitle`, `quote` and `contextText`, and `NotificationDelivery` adds `markUnread`, `setRead` and the `facts` and `preview` options; `activity.js` exports `lineKey`. Edit rows carry `added` and `removed` line counts; earlier builds refuse such rows, so do not downgrade Notify without reviewing `data.json`.

### Removed

- The text buttons on each row (**Open item**, **Mark read**, **Acknowledge**) and the identity line in the inbox header.

### Earlier changes

- Notifications now also come from Git history: when other members mention you (including `@all`), comment on text you wrote or on your pages, tasks or decisions, reply to you, edit your text or pages, assign a page to you, or close a decision with an outcome, you get a banner that names the sender. Git is only read (`rev-parse`, `cat-file`, `merge-base`, `log`, `diff`, `blame`), never written; when Git is unavailable, reminders raise banners as before.
- Bursts fold into one inbox row and one banner: 30 minutes for page updates by one person (adjustable from 5 to 240), 5 minutes for comment threads. When one person changes more than 20 pages in one batch, their edits fold into one row; mentions and assignments stay separate.
- The inbox has two sections, Activity and To do, with unread markers, **Mark read** and **Mark all read** (also a command), and it shows the permission and Git status.
- Banners and the inbox follow Identity's language (Simplified Chinese by default). A banner names the sender and the action, for example "@bob mentioned you".
- New settings: one switch per kind of update (mentions and assignments, comments, edits, decision results, agent page reviews, agent notices) and the fold window.
- Agent sessions can ask their operator to review finished work (`notify.review`; `notify.list` reads the inbox), and agent pages that name you in `orbit_reviewers` appear in To do. A new agent page waits 2 minutes for the agent's request, so you get one banner.
- While Git activity works, mention and comment-mention reminders no longer raise a second banner. For 2 minutes after the first start for an identity, or after rewritten history, they still do, so a change in that window can raise two banners.
- "Retry pending banners" is now **Retry failed banners**, and "Open reminder inbox" is now **Open notification inbox**. The data file moves to schema 2; existing receipts are kept and the upgrade sends no banners.

- Add the Obsidian desktop adapter for pi-notify's shared native banner implementation, without centered popup or shell fallbacks.
- Deliver recipient-specific Identity reminders after local journal/Markdown refresh, including synced mentions, comments, tasks and decision actions.
- Add a right-sidebar inbox, native permission/test controls, one-hour/24-hour snooze, privacy-default banners, durable device-local deduplication and explicit failed-delivery retry.
- Keep initial backlog quiet, retain pending work across restarts, and fail closed on malformed local state, collaboration diagnostics and receipt capacity.
- Clear the previous identity's inbox immediately before asynchronous refresh; reject unexpected persisted fields and malformed reminder attribution.
- Add offline two-journal transport, persistence, permission, privacy, reminder and navigation regressions. macOS/Windows visual delivery and live two-device Git sync remain unverified.
