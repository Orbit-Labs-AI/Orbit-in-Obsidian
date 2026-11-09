# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased
Toward Orbit Collab 0.1.0 (not released; installed in TeamHub as development build 0.1.0-dev.4). Development builds carry the build stamp `<version>+<date>-dev[.N]` in device records; this build is `0.0.9+2026.11.09-dev.4`.

- **Member folders where the vault keeps them.** Team settings **Member root** (`memberRoot`, default `团队/成员与分工`) and **Weekly folder** (`weeklyFolder`, default `团队/进展汇报/周报/{name}`) decide where missing member folders are created. Existing folders are found by their bindings wherever they were moved and the ownership record follows them; nothing is recreated at the old place. Task lists and boards in any `<alias> (@<login>)` folder stay in scope.
- **Task times and order.** New member tasks record `createdAt`, `createdBy`, `updatedAt` and `updatedBy`, and each change through Orbit updates the last two; new tasks and status moves go to the top of their section in `任务与待办.md`; `workspace.query` lists newest first; the fallback **My reminders** lists overdue items first, then by due date, as Orbit Notify orders to-dos.
- **Text width.** A status-bar slider sets how wide notes are on this device (0–100: 700 px plus 10 px per step, through Obsidian's readable line length); click its value to return to the team default. Each device keeps its own width in local storage (`orbit-identity-text-width`), never in Git. The team settings `textWidthSlider`, `textWidthDefault` (0, which changes nobody's layout) and `textWidthSliderLength` set the slider and the default, and a note's `editor-width` property gives the panes that show it their own width. Commands: Make text wider, Make text narrower, Reset text width. Inspired by Editor Width Slider by MugishoMp (MIT).
- **Admins without the wait.** Admins change others' comments and decisions at once: `api.adminReadiness()` always reports ready, and the team settings no longer list members who hold admins back.
- **Acceptance reminders.** `reminders.list` gives a task's owner one `assignment` reminder ("Waiting for your acceptance") while the task is in review, and none to its assignees; page review and re-review reminders carry `agent: true`.
- **Diagnostics for agents (0.1.0-dev.4).** Identity writes the suite's diagnostics (errors, warnings and slow operations of every Orbit plugin, never note text) to `<store>/log/diagnostics/<YYYY-MM>/<login>--<device>.jsonl` once the store and the device are known; each device writes only its own file, which stops growing at 4 MiB in a month. The vault's path, the home folder and e-mail addresses are redacted from every record. The bridge requests `diagnostics.recent`, `diagnostics.stats` and `diagnostics.flush` read and write them on this device.
- **Store catalog (0.1.0-dev.4).** On maintainers' devices Identity keeps `<store>/catalog.json`, a map of every place of the store for agents, and writes it only when it changed. The request `store.catalog` returns it.
- **`api.build` (0.1.0-dev.4).** The API names the suite build this device runs, `<version>+<BUILD>`, as its device record does. Orbit Notify uses it to complete update to-dos for development builds.
- **Fewer commits from the index (0.1.0-dev.4).** The index snapshot stays on the device (`index/<login>.json` in Identity's plugin folder) instead of `state/index/<login>.json`, which every observation rewrote and Git sent to every member. History observations of changed items keep only the changed fields, and a change that another device of the account already recorded is not written again. A device-local cache (`history-entries.json`) lets each session read only new history files.
- **Refreshes on changes instead of every 5 seconds (0.1.0-dev.4).** Identity refreshes when store files change (once per burst) and when the Git head moves, with a 60 s fallback poll that stops while the window is hidden. It shares one Git head watcher with Comments and Notify. Store events that arrive during a refresh start another refresh.
- **Renamed agent folders (0.1.0-dev.4).** The team file is read from `Tools/obsidian/sync.json` or `tools/obsidian/sync.json`, the store may be `Collaboration/` or `collaboration/`, and the store's own messages name the spelling the vault uses.
- **Faster scans (0.1.0-dev.4).** A scan rereads only notes whose size or times in Obsidian's index changed and reuses the earlier parse for the rest; every scope and limit check still runs for every note, and a note that failed is read again on every scan. The check that a path stays inside the vault is reused for 2 s and forgotten on every file create, delete and rename. On a copy of TeamHub (236 notes, 173 items) a scan takes about 30–60 ms instead of 0.3–2.8 s.
- **Renamed documents resolve faster (0.1.0-dev.4).** Moves are looked up by path instead of through all of Git's renames (4,598 in TeamHub) for every record on every redraw.
- **`api.journalRevision()` (0.1.0-dev.4).** A value that changes whenever `list` or `get` of a journal kind could return something else (a new projection or other admins), so views can reuse one listing per redraw.

## 0.0.9 — 2026-10-29
Carries Orbit Collab 0.0.9: device records name the suite build `0.0.9+2026.10.29`. Round "Feature 3": the admin role and to-dos for every open decision.

- **Open decisions always have a to-do.** Changes requested on an agent page (no member in `Author`) remind the owner of its review decision, the member whose agent asked for the review, to revise it. A vote without a deadline that every eligible member answered reminds its owner to end it (`decision-close`). `reminders.list` lists that new category only when the request names it in `accept`, because older inboxes reject unknown categories.
- **Admins.** The team's maintainers are admins: Orbit Sync's verified list where it manages Identity's settings, else the `maintainers` of `tools/obsidian/sync.json`. Member cards and profiles show an **Admin** chip, and the team settings name the admins and, until every member runs 0.0.9, who still needs the update before admins can change others' comments and decisions.
- **What admins may do.** Admins edit others' tasks, documents (also protected ones) and their permissions, resolve or reopen others' comment threads and change others' decisions, and archive, restore and delete others' decisions or undo anyone's deletion. Changes to others' comments and decisions (and to the permission of others' legacy journal tasks) wait until every member runs Orbit Collab 0.0.9 or later.
- **API.** `api.admins()`, `api.isAdmin(login)` and `api.adminReadiness()` (`{ready, waiting, devices}`); `orbit-identity:changed` fires when the admins change. The request `team.get` also returns `admins` and `adminReadiness`.
- **A store move that keeps people's pages.** Moving the store keeps the README pages and `tasks.base` that someone wrote or changed, in place of the pages Orbit writes, points the relative links of moved notes where their targets went, and lists the links that resolve nowhere in the team settings, in the move's notice and in `store.status` (`last.unresolved`). The tidy pass on every device follows the same rules.

## 0.0.8 — 2026-10-29
Carries Orbit Collab 0.0.8: device records name the suite build `0.0.8+2026.10.29`. Round "Bug Fix 4": member folders and history packing work in store layout 2.

- **Member folders in layout 2.** Creating tasks and keeping member folders no longer fail with "A member-folder path is excluded by the shared scope" when the scope excludes `collaboration/`.
- **History packing after a store move.** Packing that the move interrupted runs again in the new layout, so the status line no longer reports it until a restart.
- **Properties.** The property model knows Notify's `orbit_notify_round`, `orbit_notify_senders` and `orbit_notify_rewrites`.

## 0.0.7 — 2026-10-29
Carries Orbit Collab 0.0.7: device records name the suite build `0.0.7+2026.10.29`. The build includes the shared translations of Board's **Resolve discussion** and the license notice that names Orbit Labs.

## 0.0.6 — 2026-10-29
Carries Orbit Collab 0.0.6: device records name the suite build `0.0.6+2026.10.29`. Round "Feature 2": contributions follow the net change, every note keeps its dates, and the UI kit gains sortable lists and section panes.

- **Contributions follow the net change.** When you edit a note, you join `Author` and `updated` becomes today only while the text differs from how it was before your first change; undoing or deleting what you typed takes both back (the front matter returns byte for byte when nobody touched it meanwhile). An editing episode ends when the note closes, after 30 quiet minutes, or when its text changes from outside, such as a pull.
- **Every note keeps its dates.** Agent-section notes with front matter, and notes outside the shared scope, get `updated` when you change them, never `Author`; a missing `added` is not guessed. Templates, the collaboration store, Archive, hidden, private and excluded paths, member task files, drawings and Agent notes without front matter stay untouched.
- **UI kit.** List rows with drag ordering (`orbit-ui-list`, `orbit-ui-drop-line`, `is-drop-into`) and section panes (`orbit-ui-panes`, `orbit-ui-pane`, `orbit-ui-pane-divider`), used by Board and Notify.
- **Requests.** `task.link` and `task.unlink` link a mention to an existing member task.
- **Store layout and the move.** Team settings show the store layout, which members are ready for the new one (a device on Orbit Collab 0.0.6 or later) and, for the tie-breaker, **Move the store**: `Agent/collaboration/` moves to `collaboration/` at the vault root in one commit while Orbit Sync is paused; links in notes follow, and nothing is overwritten. Every 0.0.6 device then switches at once and tidies files that older builds still write to the old folder. New requests `store.status` and `store.migrate`.
- **A safe store move.** Moving the store waits until every recently active device of each member runs Orbit Collab 0.0.6, and names the devices still waiting; a move that stopped half way can always be finished; when an older device still writes the old folder, the newer copy of its own state is kept. Read marks and other account state from your other devices stay after the layout switches.

## 0.0.5 — 2026-10-27
Carries Orbit Collab 0.0.5: device records name the suite build `0.0.5+2026.10.27`. The build also includes the shared translation that Orbit Sync's new status line uses.

- **A fixed status bar order.** The Orbit items now keep one place at the right end of the status bar, also after a plugin reloads: your name, then the to-do count, then Orbit Sync, with a little space before the group. The document priority badge sits right after the note's own items (backlinks, word count).
- **One reminder count.** The reminder count is now a fallback: while Orbit Notify runs it is hidden, and Notify's **To-do** count (the open to-dos of its To-do tab) shows instead. Before, Identity's count also included reminders you had archived in Notify, so it could read 16 while Notify listed 10. Without Notify it shows as before, now labelled **Reminders: {count}** (without the repeated "Orbit").

## 0.0.4 — 2026-10-26
Round 6 ("Bug Fix 3"): authors follow edits and can be chosen by everyone who may edit a note, and document properties follow one standard order.

### Added

- **Normalize document properties** (command, and the agent request `document.normalize`): cleans a note's legacy fields (old author fields join Author; an `approved` status goes), fills what can be known (`updated` from `added`) and puts its properties in the standard order. A notice says what is still missing; it never guesses dates or people, and drawings are left alone.
- `api.properties` (the document property model) and `api.moves` (where renamed and moved documents went, with the event `orbit-moves:changed`) for the other Orbit plugins. The agent request `document.authors` adds, removes or sets a note's authors.

### Changed

- Anyone who may edit a note can now add and remove its authors in the Properties row: × on a chip removes one, + opens a multi-select member picker. Before, only the note's owner could add authors, and nobody could remove one.
- Editing a note's text in the Human section adds you to its authors and sets its update date to today, three seconds after you stop, silently and without interrupting your typing (no cursor jump, nothing in the undo history, no notification). It waits while you edit the note's properties.
- A new note shows its properties (added, updated, Author, owner) at once, in the standard order; notes created in the Agent section get only the dates, and notes created from a Templater template keep their author.
- Orbit writes properties in the standard order everywhere. The setting **Automatically attribute locally created notes** is now **Automatically record document authors** and also covers edits.

## 0.0.3 — 2026-10-23
### Changed

- Reminder receipts belong to your account: acknowledging a reminder on one device archives it on every device of your login (account state `Agent/collaboration/accounts/<login>/identity--<device>.json`). Each device copies its earlier `reminders.json` receipts once and keeps the old file; receipts of reminders that still apply no longer expire. The inbox button now reads **Acknowledge**.
- Identity's settings are team settings where Orbit Sync shares them, and a change it brings applies at once, without reloading the plugin; an open settings tab shows it. On a member's device the tab says "Team settings · managed by @…" and the shared controls are read-only.
- An unreadable `reminders.json` no longer stops reminders from starting; it is reported and kept as it is.

### Added

- `api.preferences()` returns `{language}`, and `orbit-identity:preferences` fires when it changes, so Split Explorer follows the suite's language.
- `api.deviceId()` is ready as soon as the API exists and stays the same for the session.

## 0.0.2 — 2026-10-22

First release of Orbit Identity: Git attribution, the member roster, mentions, reminders and the journal service that the other Orbit plugins use.

### Added

- Settings tab: **Team decisions**, the team's shared decision settings. Choose or clear the **Tie-breaker** (a warning says that the ties the previous tie-breaker broke no longer count once it changes), see which members run a build that reads **Decision format 2 (editing and links)** (each member's devices with their build and when each recorded itself with it) and **Turn on** format 2 with a confirmation that names those still waiting and what happens to their older build, and a second confirmation before switching without them. The last step says that a device still on an older build stops syncing until it updates and lists every member, asking you to confirm with each of them that every device they use Orbit on runs the new build. Once a tie-breaker is named, only they change these settings; others see the section read-only. Once on, it shows who switched it on and when.

### Changed

- Every Identity dialog uses the suite's new dialog layout: a header, sections with small titles, problems as banners with the fix in one line, errors inside the dialog and a footer with one primary button (Cmd/Ctrl+Enter).
- **Identity and members** (formerly the status overview) shows your identity card with the Git email state (**Recognized** / **Not set up**), the member list with **You** and **Not joined** chips (a row opens that member's profile), the setup steps with **Copy command**, **Refresh identity** and the primary **Edit my alias**. The status bar opens it while something needs attention.
- **My member card** checks the alias as you type and shows the message under the field; earlier aliases are read-only chips, and **Save** stays disabled until something changed. When a folder rename has to wait, the card says the alias was saved and why.
- **Member profile** shows other names, **Open tasks** and **Mentions** counts, **Open task list** and **View on the board**. It opens from the member list and from a mention when Board is unavailable.
- **New attributed note** asks for a title, a folder (with suggestions) and authors instead of a path, checks the destination as you type and adds the chosen co-authors right after creating the note.
- **Document priority and permission**: priority as a segmented control, permissions as three explained choices (**Team can edit**, **Participants only**, **Only the owner**), editors only for **Participants only**; **Save** stays disabled until something changed. The status-bar badge's tooltip reads "Priority: … · Permissions: …", and clicking the badge opens the dialog.
- Member pickers: a search field on top; rows with avatar, alias and `@login`; a **Not joined** chip for roster-only members; checkboxes and **Apply** when choosing several. Arrow keys move, Space toggles and Enter applies. A picker stays open while saving and shows a refusal inline, and the multi picker keeps selected logins that are not in the roster.
- Settings are grouped under Identity, New notes, Reminders and Privacy. **Save** in the **Save settings** row stores the preferences and replaces **Save preferences**; the row says whether changes are unsaved or saved.
- The status-bar item shows your avatar, with a dot when the identity is missing, folders are pending or something needs attention.
- Reminders follow agent page reviews: reviewers get **Agent page waits for your review** while a page waits and **Revised page waits for your re-review** once per revised round, and authors get **Changes were requested on your page**. The page's review decision asks for no vote, so a review is one reminder. A mention or request already converted into a task or linked from a decision, and an archived decision, no longer produce reminders of their own.
- The five-second refresh reads only new or changed journal files: Identity gives the journal Obsidian's file index (`fileStat`), so an unchanged refresh no longer reads and re-projects every event. The shared log no longer stops at 10,000 entries; see the storage tiers below.
- Status issues, never popups: capacity warnings (60 % of the 50,000 active entries, the limit itself, or more than 100,000 loose files), a failed packing pass, journal notices (a skipped pack file, an item above 1,000 or 5,000 changes, packs that Git ignores), task history files that could not be read (skipped and kept) and a failed task history pack.
- Alignment pass in the shared Orbit UI kit: alignment tokens (`--orbit-ui-inset`, `--orbit-ui-section-gap`, `--orbit-ui-label-width`, `--orbit-ui-line`, `--orbit-ui-avatar`, `--orbit-ui-indent`, `--orbit-ui-list-indent`) and `mod-flush` for quiet buttons that start a line; rendered lists hang their bullets, numbers and checkboxes on the text edge; group chevrons sit on the edge; property labels center on their value's first line; the date and member pickers share one edge for fields, highlights and labels.
- Decision reminders follow the vote as every device computes it; nothing is written at a deadline. Votes are requested until voting ends (under decision format 2 also during a 3-day step, and each step tells the tie-breaker the new end). Once voting ended, the tie-breaker (or the owner when there is none) hears about a tie that waits for them and, under format 1, about a vote nobody or too few answered; the owner and the eligible members get one notice that voting ended, without the result, instead of the owner's daily deadline reminder. A voter whose ballot an edit affected is asked to review the decision and vote again.

### Added

- Team settings and decision format 2: `api.team()`, `api.setTeam({tieBreaker?, decisionFormat?, force?})` and the JSON requests `team.get` and `team.set` read and write `Agent/collaboration/team.json` (the tie-breaker and the decision format). Identity reads the file on every refresh and hands it to the journal, which accepts decision edits, links and tie-breaks always and writes them only under format 2. A missing or invalid file (also mid-merge, or one that resolves outside the vault) means format 1 with the last valid tie-breaker this device read (kept in local storage, `orbit-identity-team`; none on a device that never read one) plus a status issue. When the file names a tie-breaker, only that member changes it (anyone while it names none; while it is missing, the kept tie-breaker), and every write records `changedBy` and `changedAt`. Switching to format 2 records who and when, never goes back, and is refused while a member has no ready device unless `force: true`, and always while no members are known or the journal has diagnostics. Event `orbit-team:changed`.
- Device readiness: after layout is ready each device records its build in `Agent/collaboration/devices/<login>--<device>.json` when that record is missing or the build changed (the random device ID stays in Obsidian's local storage, `orbit-identity-device`). `api.readiness()` returns `{ready, waiting, devices, members}`, with each member's devices and when each first recorded itself with its build (`recordedAt`); invalid records, and records that resolve outside the vault, are ignored with a status issue. Devices on older builds never record themselves.
- `api.tiebreak(id, choice)`: the tie-breaker's choice for a single-choice vote tied when voting ended (decision format 2), which every device then shows as the vote's result.

- Orbit Sync bootstrap: when `<config>/plugins/orbit-sync/manifest.json` exists and Orbit Sync is off, Identity turns it on once per session on layout ready; failures show as a status issue. When Orbit Sync is turned on but did not load, Identity says so and offers **Let Obsidian Git sync**, which gives Obsidian Git its timers back.
- `api.purge(kind, id, {expectedHeads})` hides your own comment (with its replies and their reactions) or decision (with its ballots and discussion) from every view behind a content-free receipt in `Agent/collaboration/purged/` and returns the hidden `kind/id` keys; the events stay in the vault and in Git. `api.hidden`, `api.receipts` and `api.restore` show and undo deletions, and `api.archive` / `api.unarchive` archive your own decision (read-only, listed apart). Deleting or restoring a task comment rewrites that task's comment list in its member task document at once, and restoring a decision recreates its reference note. JSON requests `journal.receipts` and `journal.restore` list deletions and undo the operator's own.
- Review of agent pages: `api.reviews` (`list`, `get`, `transition`, `timeline`, `ensureDecision`) keeps each page's review state in its front matter and its red "Agent 撰写" banner, records each verdict on a review decision and joins the page's Git commits, verdicts and comments into a timeline. Event `orbit-reviews:changed`; JSON requests `review.list`, `review.timeline`, `review.request` and `review.revised`.
- `task.accept` takes optional `values` for the new task (title, description, assignees, priority, due date, labels, project, cycle, status) and pins the mention's source first.
- The shared **Orbit UI kit** lives in Identity's stylesheet: buttons, icon buttons, tinted chips, counts, segmented controls, sections, cards, the rendered-Markdown container, clamped text, banners, the dialog layout, property lists and form fields, plus the shared date picker and review styles. Board, Decisions, Comments and Notify use it.
- `renderPerson` sets `data-initials` on every avatar and mention pill.
- Journal storage tiers: `api.isCold(kind, id)`, `api.coldTopics(spec)`, `api.thaw(spec)`, `api.capacity()` and `api.packedEvent(id, key, batch)` (for the Git activity feed); JSON requests `journal.capacity`, `journal.cold`, `journal.thaw` and `journal.compact`, and `journal.receipts` now thaws packed deletions first so their labels show. Identity moves settled history into packs once per session, about two minutes after the first refresh without diagnostics, and again at most hourly while the active set is at 80 % of the limit or after a failed pass.

### Earlier changes

- Mention everyone with `@all`, `@所有人` or `@everyone` (any case, also `@{all}`): it mentions and assigns every member, like mentioning each of them.
- The `@` picker has an **@All** row (`@所有人` in Chinese) with a people icon and the hint "Notify every member"; choosing it inserts `@all`. It comes first for `@` alone or a complete word such as `@all`; for a partial word such as `@al`, members whose names start with it come first, so Enter never broadcasts by accident.
- `@` completion now also works in Orbit comment composers.
- A broadcast mention shows as an accent-colored `@所有人` / `@All` pill in Reading view and Live Preview; clicking it opens your own Board view.
- The aliases `All`, `所有人` and `Everyone` are reserved for mentioning everyone.
- Comments moved to Orbit Comments. Identity no longer contains the comment service or the discussion styles; without Orbit Comments, comment requests answer "Enable Orbit Comments to use comments." and comment reminders open their task or decision.
- Reminders keep one stable ID per task assignment, vote, comment mention and review page, so status or due-date changes no longer raise them again. Items acknowledged before the upgrade may show once more.
- Agent pages waiting for your review (`origin: agent`, `status: review`, `orbit_reviewers` naming you) appear as reminders and open the page.
- With Orbit Notify enabled, **Show my reminders** and the reminder count open Notify's inbox.

- Create your `个人看板.md` and `任务与待办.md` automatically at startup and identity refresh, as Orbit-managed files without Agent provenance; attribution never adds you as their author. When an exclusion covers them, the status bar names the rule to remove (no popup), and the files appear within seconds after it is lifted.
- No mention completion inside hidden, private or archived notes; mention highlighting already skipped them.
- One-word Latin aliases show their first two letters in avatars (FHGS → FH, alphainfix → AL).

- Highlight member mentions in Live Preview, Source mode and Reading view, each member in a stable color. Live Preview shows the alias as a pill; clicking a mention opens that member's Board, or their read-only member card.
- Show the alias's first Chinese character or up to two initials in avatars. Member colors follow the roster and match across avatars, mention pills and comment underlines in every Orbit plugin. `@` completion ranks prefix matches first and inserts `@Alias` (or `@{alias with spaces}`).
- Open your member card with the alias field focused when you click your name in the status bar; Enter saves, and unfinished Chinese IME input is not submitted. The command is now **Edit my alias**.
- Rename your member and weekly-report folders automatically when you save an alias, with links updated. Open notes no longer block the rename: unsaved editors are saved first. If the rename must wait, the alias is still saved, the status bar shows **Folders pending** and Orbit retries on its own; alias changes that arrive through sync are applied too. New personal-board pages also link the member's task document.
- Add **Set document priority and permission** to the command palette, file menu and editor menu: anyone allowed to edit sets the priority, the owner sets the permission and editors. The active note's priority appears as a colored badge in the status bar.
- Show comments on a task in the member task document under `评论：` as `@login · time：content`, in time order with replies indented; deleted comments are left out and times use team time (UTC+08:00). Each task also gets a readable line with its parent, assignees, priority, due date and source link. Projections refresh on every journal refresh; a failure shows in the status bar and retries, never as a popup.
- Open discussions inline under each card, with Obsidian's own Live Preview editor as the composer (a text area with live preview as fallback). All discussion styling now lives in Identity's stylesheet.
- Remove popups for routine and background events, including the refreshed, published, up-to-date, preferences-saved and note-created toasts. Problems stay in the status bar and errors of an open dialog appear inside it. The reminder inbox opens even when diagnostics block it and shows the problem inside.
- Translate every Identity string and the shared journal, comment and workspace error messages into Simplified Chinese; the Chinese UI now calls a document or decision owner 创建者 throughout.

- Expose current reminder navigation through `reminders.open` and known comment sender/ID fields for the optional Orbit Notify native macOS/Windows adapter. Preserve the single reminder service and device-local acknowledgements.

- Extend `api.comments` with actor-owned Like/Dislike/neutral reactions and `comment.react` / `comment.reactions`, guarded by own reaction/comment/topic/source revisions. Preserve immutable history, explicit conflict resolution and duplicate-free counts without editing another author's comment. Share identity colors and discussion styles, with offline-only validation and no version bump.

- Supply `api.comments` v1 and `comment.*` requests for the initial standalone Comments plugin and centralized Board Posts. Index ordinary Markdown metadata within the existing scope, store document/range replies in the same comment journal, and enforce own edits/root resolution, source/actor/provider revisions and conservative rename/reattachment rules. No arbitrary source rewrite or scope expansion; quoted context stays shared history and native host acceptance remains unverified.

- Make `Author` the canonical multi-contributor GitHub list. Explicit `Author: []` blocks automatic actor attribution and legacy fallback; `document.author` appends/deduplicates, never replaces. Keep explicit `orbit_owner` separate: contributors never gain owner rights. Read legacy scalar `orbit_author` only when `Author` is absent, preserving evidenced legacy ownership during explicit canonicalizing edits.
- New native human notes and the explicit human creation command use `added`, `updated`, `Author` and owner without people tags. Agent `document.create` instead defaults to `Author: []`; the operator is the audit actor only, not an inferred author/owner. Preserve explicit input and unknown authorship, without bulk migration.
- Document opt-in `orbit_kind: document-task` execution fields and guarded `document.update`: frontmatter assignments/status/due/decision remain separate from authorship, body and editorial `status: review`. Workflow updates preserve `Author`, including `[]`, and record the audit actor without appending a contributor; use `document.author` for explicit appends. No inferred status, deadline or outcome; inline recurrence remains delegated to the optional Tasks API.
- Add Identity-owned ReminderService: local inbox, persistent status hints, status-bar count/entry, **Show my reminders**, and `reminders.list` / `reminders.ack`. Cover assignments, missing-deadline confirmation, due soon within 3 days/overdue daily, document review, decision participation and comment mentions for the current actor after shared data reaches this device. Assigned, nonarchived document review remains pending even when execution is done/canceled.
- Clarify document/range comment mentions: require the optional CommentsService's validated, allowed source binding and an unresolved, conflict-free root, without inferred source reattachment or edits. Reminder list `kind` adds `document`, opened through the optional `orbit-comments` API; `task`/`decision` still open through Board/Decisions, and whole-document task/review reminders remain `task`.
- Document immediate visible-inbox clearing/re-rendering on actor/scope invalidation and diagnostic errors, rather than retaining stale actor content. Explicit-action error/validation Notices remain separate from reminders.
- Keep shown/acknowledged receipts device-local in `reminders.json`. `remindersEnabled` defaults to `true` and toggles new-item status hints and their `shown` receipt recording, not the inbox, pending count or shared state. There are no automatic reminder popups. No push/email/offline remote delivery or verified multi-device acceptance is claimed; keep 0.0.2 unreleased.

- Keep periodic refresh failures in Identity's persistent status/diagnostics instead of raising repeated corner notifications. Explicit user actions retain their own feedback; failed comment writes are reported beside the draft.
- Document the local `language` preference: Simplified Chinese by default, English available across the suite, without translating stored content or protocol identifiers.
- Add guarded automatic member/weekly folders named `<alias> (@<login>)`, personal-board links and canonical per-member task documents. Own-alias renames use `app.fileManager.renameFile` with link-update, ownership, actor, exclusion, open-editor and collision checks; preserve handwritten folders, maps and partial-operation history.
- Resolve only unambiguous aliases in structural heading/list mentions. New scopes cover all safe vault Markdown; retain explicit configured scopes and every protected-path/physical-path exclusion. Mention promotion creates a separate task without converting or moving the source.
- Clarify local permission/editor guards versus ACLs, legacy task/history compatibility, unknown authorship and externally configured Obsidian Git. No new test pass, host acceptance or release is claimed.

### 0.0.2 iteration

- Update Identity, Board and Decisions together. Identity now automatically self-joins with the Git noreply actor; enabling it can write shared records. Own-label editing remains explicit, without roles or authentication claims.
- Add optional shared `rosterSource`: only backtick-quoted valid logins in a table's first column become suggestions. No roles are read and no other member's self-join is impersonated.
- Add local circular initials, author/member pickers, Markdown `@` completion and rendered mention navigation, without remote avatars.
- Enable conservative native new-note attribution by default: require captured `Vault.create` intent, an untracked allowed Git path and no `Author`, `author`, `orbit_author` or `authors` property, including an explicit empty list. No blanket external-create hook or startup backfill; use Agent `document.create` for reliable explicit creation, never guess authors of Git/imported/existing documents.
- Add a deterministic watched-folder workspace service, respecting protected paths and Identity/Obsidian exclusions. Scanner candidates require explicit acceptance before task conversion; no model/AI reasoning is involved.
- Store new collaboration data under `Agent/collaboration/`, with derived indexes/roster and append-only history. Read and mirror legacy `.orbit-collab/events/` byte-exact while preserving originals and deduplicating identical UUID events.
- Guard native source edits with full document hashes and pin persistent IDs before durable comments/decision links. External observations record `observedBy` with `actor: null`, not invented authorship.
- Refresh both guides for storage, defaults, Agent requests and privacy. Offline regressions are still being extended; host interaction, native rendering and cross-device sync remain unverified. No release or host acceptance is claimed.

- Bind creation intent to the actual created `TFile` and captured actor, transfer it only for a same-file rename, and clear it on deletion/replacement. External imports cannot inherit attribution by reusing a path. Local importers using `Vault.create` still count as local creators and should preserve originals and their authors.
- Keep invalid shared scope blocking until repaired and revalidated. Physical path aliases cannot bypass protected source folders or escape the vault root.
- Recheck the actual `TFile`, path/current lookup, current scope and captured actor inside source process callbacks; prevent duplicate unpinned IDs from colliding with a pinned sibling. Decision application also rechecks provider/owner/decision heads at the final task write, without a distributed transaction guarantee.
- Forward options from public `refresh({ identity: true })` so an explicit refresh can reread Git identity.
- Add Identity request `{ operation: 'workspace.canvas', ids, title }` with 1–200 unique queried task/candidate IDs and optional string `title`, also available as Board `api.exportCanvas(ids, { title })`. Create a fresh `Agent/collaboration/canvases/<uuid>.canvas` in [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/) format without overwriting existing canvases, pinning sources or writing tasks. Native file cards link Markdown/existing anchors (the whole note without an anchor), legacy tasks use captions, and included dependencies become edges. Board exports filtered Tasks or Mentions & requests, not Decisions. Layout, captions and groups are snapshots: moving/editing caption cards does not assign members or change status; linked-file edits use native Markdown and normal indexing. Viewing requires Canvas core, with no undocumented Canvas APIs.
- Require checks against integrated current sources, without fixed counts or an implied pass for this upgrade. Host UI/Canvas/Tasks/Bases interaction and cross-device sync remain unverified; 0.0.2 stays Unreleased, not a publication.

The earlier unreleased 0.0.1 entries below are retained as implementation history; the 0.0.2 notes above supersede changed defaults and behavior.

### Added

- Initial desktop Obsidian plugin source for version 0.0.1, with a theme-native identity status chip, keyboard-accessible dialogs, and local preferences.
- GitHub login discovery exclusively through Git's noreply email, manual/focus identity refresh, and explicit member-card self-registration without roles or access claims.
- Version 1 identity service backed by the shared collaboration journal, live diagnostics, single-flight 5-second/focus refresh, and unload notifications for dependent plugins.
- Explicit attributed Markdown creation with `added`, `orbit_author` and `people/<login>`, strict path and collision checks, and an opt-in folder-menu shortcut. Native, imported, pulled, private, archive, and existing notes are not automatically attributed or edited.
- Expected-head write guards and resolution consent tied to the reviewed member-card revision.
- Bilingual guides, offline adapter tests, and a preflighted copy installer that preserves `data.json` and refuses destination symlinks.

Version 0.0.1 is unreleased. Shared-core/build integration and live Obsidian acceptance are separate checks, not implied by adapter tests.
