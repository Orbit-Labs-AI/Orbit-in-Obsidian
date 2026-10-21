# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased

### Changed

- Scanner: inside a listed mention or request container (a document assigned through `orbit_assignees` or a first line of mentions, a section whose heading mentions people, a list item, a quote), prose blocks are no longer listed again; the people they mention join the container's `assignees`. Checkbox tasks, pinned blocks and `#decision` requests are still extracted, and folding never adds people to a task.
- Scanner titles drop the separator left by a leading mention (`- @alice ：每天…` is titled `每天…`).
- `discussion.js`: threads fold (new `renderDiscussion` options `collapsed`, `peek` and `foldStyle`; handle methods `compose()` and `fold(bool)` and the getter `isFolded`), `showComposer` defaults to `false`, `maxVisible` remains only as an alias of `peek` with the link style, and replies indent one level. Legacy `deleted: true` comments are never rendered; their live replies take their place, and counts exclude them. Deleting in the UI is true deletion.
- `notifications.js`: banner previews add a plain-text excerpt of the text (at most 120 characters) to the title (at most 80) through the new `preview` delivery option; `NotificationDelivery` adds `setRead` and `markUnread`.
- `discussion.js` (with `live-editor.js`, `comment-render.js` and `comment-panel.js`) is now also bundled into Orbit Decisions, which uses its `deleteButton`.
- `build.mjs`: a plugin with a `styles/` folder (Board) gets `styles.css` generated from `styles/*.css` in file-name order; `--check` verifies it.

### Added

- True deletion: `Journal.purge(kind, id, {expectedHeads})` and Identity's `api.purge` delete your own comment (with its replies and their reactions; a document root takes its whole thread) or decision (with its ballots and discussion). A content-free receipt `Agent/collaboration/purged/<uuid>.json` (`{schema: 1, id, actor, at, entities}`) is written first, then the records' event files are removed from both journal folders. Loading skips every event of a listed record, writes to it are refused, and a task's link to a deleted decision stays inert. Identity rewrites the task comment projection after a task comment is deleted.
- `CommentsService.remove(id, {expectedHeads})`; the Comments API adds `remove` and `reveal`; `discussion.js` exports the two-step `deleteButton`.
- `build.mjs --out <dir>` writes development copies (`main.js`, `manifest.json`, `styles.css`) for an isolated test vault without touching repository files.
- The shared Orbit UI kit (`orbit-ui-*` classes) lives in Identity's `styles.css`; Board, Decisions, Comments and Notify use it.
- `locales/ui-dialogs.js`, consulted first by `i18n.js`.
- `renderPerson` sets `data-initials` on every avatar and mention pill.
- `notifications.js` exports `plainText` and `plainTitle`; `activity.js` exports `lineKey`.

### Fixed

- Excalidraw drawings (`*.excalidraw.md` or front matter with `excalidraw-plugin`) are no longer scanned for tasks or mentions.
- Package scopes and paths such as `@orbit/sdk` are no longer read as mentions.

### Removed

- Soft deletion from the comment UI. The `deleted` field stays valid for events written by older builds.

### Earlier unreleased changes

- Add broadcast mentions to the protocol: `markdown.js` exports `BROADCAST_TOKENS` and `isBroadcastToken`; `mentionSpans` returns `{login: "", all: true}` broadcast spans for `@all`, `@所有人` and `@everyone`, and `mentions` and `resolveAssignments` expand them to the roster.
- `CommentsService` is bundled only into Orbit Comments, which registers it in Identity's new provider slot (`api.registerCommentsProvider`); `api.comments` is `null` without it. New workspace events `orbit-identity:loaded`, `orbit-comments:ready` and `orbit-comments:unload`. The Comments API adds `renderDiscussion`, `openDiscussion` and `topics`, which Board and Decisions use for every thread; `renderDiscussion` accepts `onToggle(open)`, and `openDiscussion` results carry `root`. The discussion and composer styles moved from Identity's stylesheet to Orbit Comments'.
- After a reload or on another device, a document thread binds to the page at its captured path (or its unique `orbit_document_id`) even after the page changed; a range still attaches only to its exact unique quotation with exact context.
- Add a read-only Git history reader (`git-history.js`) and an activity classifier (`activity.js`) for Orbit Notify. They run only `rev-parse`, `cat-file`, `merge-base`, `log`, `diff` and `blame`, and never write to Git.
- Reminders get stable IDs per subject, a `category` on every row and the `page` kind for agent pages waiting for review (`orbit_reviewers`); **Show my reminders** opens Orbit Notify's inbox when it is enabled. Notify's delivery state moves to schema 2 (receipts, fold times, Git cursor and inbox).
- `agent.mjs` routes `notify.*` requests (`notify.review`, `notify.list`) to Orbit Notify.

- Treat archived content as absent in every Orbit plugin: a path with an `Archive` segment, or one covered by Obsidian's Excluded files (`metadataCache.isUserIgnored`), never reaches scans, queries, candidates, counts, mention completion, comments, Posts, reminders, notifications or Canvas export. `markdown.js` adds the shared `archivedPath`, `hiddenPath` and `protectedPath` helpers.
- A source that is deleted or moved out of scope (into an archive, Excluded files, a hidden or an excluded folder) leaves the live index immediately, also while a scan is running. History records a move into an archive as one compact `moved-to-archive` observation with record `ids` only; the observer's index keeps those IDs under `archived`, so their discussions stay hidden after a restart, and `history.query` matches them.
- `discussionTopics` accepts an `archived(topicKind, id)` predicate and `api.comments.archived(kind, id)` reports threads whose source moved into an archive. Posts and the Comments sidebar no longer show them; their journal entries stay.
- Member task files are Orbit-managed Board data: a new `任务与待办.md` or `个人看板.md` gets `orbit_kind: personal-tasks` / `personal-board`, `Author: []` and one neutral “由 Orbit 自动维护” line instead of `origin: agent` and the Agent banner. Identity creates both for the current member automatically and new-note attribution skips them; an exclusion that covers them is reported in the status bar.
- Ignore hidden (dot) paths in the scanner, member folders and every vault event handler now that Split Explorer may list them; the legacy `.orbit-collab/events` mirroring stays explicit.
- New scopes (no `settings.json` yet) also exclude `templates`, `attachments`, `tools`, `memory`, `guides`, `materials` and `collaboration`. Configured scopes are never changed.
- Avatars of one-word Latin aliases show the first two letters (FHGS → FH).

- Open discussions inline directly under each card, in task details and in the Comments sidebar; the adjacent panels and right-edge rail are gone. The composer is Obsidian's own embedded Markdown editor in Live Preview (feature-detected, `live-editor.js`), with an auto-growing text area plus live preview as fallback; Cmd/Ctrl+Enter posts and Escape collapses without interrupting Chinese IME input. Replies are flat rows indented by depth, long threads can fold behind **Show all N comments**, and the review notice appears only when the topic or identity changed under a draft.
- Make mention ownership structural: an @mention on a heading, list item, paragraph, callout first line or document covers that whole block, and sub-blocks that only inherit it are no longer separate items; todos inside stay tasks nested under it. Records add `source.structure`, `source.headings`, `source.headingLink`, `childIds` and done/total `progress` across files; `values.priority` comes from the document's `orbit_priority` or a Tasks priority emoji. Callout titles drop the `[!type]` marker.
- Add a readable line under each member task (parent, assignees, priority, due date, source link) and project task comments under `评论：` as `@login · time：text` items, chronological with indented replies and deleted comments hidden. Labels are fixed Chinese and times use team time (UTC+08:00), so every device writes identical bytes. Projections refresh per task on each journal refresh and retry after concurrent edits, without popups; status moves no longer leave stray blank lines.
- Accepting a mention files the task with the accepting member when they are an assignee; an unassigned subtask is stored in its parent's task document. Accepted tasks keep `sourceHeading` for the source link.
- Highlight member mentions in Live Preview (alias pill), Source mode and Reading view. `personColor` gives each roster member one of ten curated hues, shared by avatars, mention pills and comment underlines in every plugin; `personInitials` uses an alias's first Chinese character or word initials. An open note no longer blocks an alias folder rename: unsaved editors are saved first and the rename retries automatically.
- Add `PRIORITIES`, `normalizePriority`, `canChangePolicy`, `documentPolicy` (an absent permission is `team`), `documentPriority` and `documentLogins` for task and document priority/permission. Posts topics from `discussionTopics` add `kind`, `topicKind`, `path`, `headings`, `authors`, `mentioned`, `commentCount`, `lastActivity`, `latest` and `relevance`.
- Complete the Chinese catalogs: scanner, member task document, journal, comment-protocol, Canvas and Bases view messages are translated, and obsolete Board keys are removed. Routine and background events never raise Notice popups. `npm run check` now syntax-checks every shared module and locale file.

- Add Orbit Notify as a thin native banner adapter over Identity's existing reminders, with a generated pi-notify module, right-sidebar inbox, snooze and durable recipient-specific local deduplication. Extend comment reminders with known sender/comment navigation; no Git transport or centered fallback. Native OS and multi-device acceptance remain separate from offline checks.

- Add actor-owned `reaction` records (`like`/`dislike`/`neutral`) with immutable comment/member identity, independent expected-head guards, causal concurrent-root merging, explicit own conflict resolution/withdrawal and deduplicated counts. Extend CommentsService/Identity requests without mutating others' comments or changing voting.
- Share newest-generation native Markdown/LaTeX rendering across document/task/decision composition and discussion. Add host-external CM6 selection/decorations, exact-or-refused Reading mapping, stacked member-color underlines, no-focus-stealing selection actions and suggested `Mod+Shift+M`; cleanup covers render resources, overlays and listeners. Add offline regression fixtures, not real-host acceptance.

- Add the initial Orbit Comments build and Identity-owned comments API: document/range anchors and root resolve/reopen extend the existing journal without rewriting old events. Immutable topic/parent IDs, source/identity/scope/revision guards and explicit owner reattachment protect drift, duplicate anchors and rename/reload ambiguity. Reuse the discussion renderer and aggregate document/mention threads in Board Posts; document commenting never rewrites arbitrary sources or expands existing scope. Add offline source-race, ownership, lifecycle and aggregation fixtures; host acceptance remains separate.

- Define canonical multi-contributor `Author`, authoritative `Author: []`, append-only `document.author` and separate explicit `orbit_owner`. Legacy scalar `orbit_author` is a read fallback only when `Author` is absent; contributors never grant ownership. Native human creation writes dates/Author/owner without people tags; Agent `document.create` defaults to an empty contributor list and audit actor only.
- Extend the contract with explicit `orbit_kind: document-task`, frontmatter `orbit_assignees` / `orbit_status` / `orbit_due` / `orbit_decision`, whole-document identity and guarded `document.update`. Preserve body, editorial `status: review` and `Author` (including `[]`); workflow updates record the audit actor without appending a contributor. Use `document.author` for explicit contributor appends. No status/outcome inference, automatic task conversion or guessed deadlines; inline recurrence stays with the optional Tasks API.
- Add Identity-owned ReminderService with a local inbox, persistent status count/hints, **Show my reminders**, `reminders.list` and `reminders.ack`, without automatic reminder Notice popups. Derive current-actor reminders for assignment, missing deadline, due soon within 3 days/overdue daily, review, decision participation and comment mentions from locally available shared data. Assigned, nonarchived document review remains pending even when execution is done/canceled.
- Clarify document/range comment mentions: require the optional CommentsService's validated, allowed source binding and an unresolved, conflict-free root, without inferred source reattachment or edits. Reminder list `kind` adds `document`, opened through the optional `orbit-comments` API; `task`/`decision` still open through Board/Decisions, and whole-document task/review reminders remain `task`.
- Document immediate visible-inbox clearing/re-rendering on actor/scope invalidation and diagnostic errors, rather than retaining stale actor content. Explicit-action error/validation Notices remain separate from reminders.
- Document device-only `reminders.json` shown/acknowledgement receipts and daily/revision keys. `remindersEnabled` defaults to `true` and controls new-item status hints and their `shown` receipt recording, not the inbox, pending count or shared state. In-app reminders exist, but no push/email/offline remote delivery, shared acknowledgement state or verified multi-device acceptance is provided. Keep 0.0.2 unreleased and verification/release gates unchanged.

- Document Chinese-default shared UI catalogs with Identity's local English toggle; preserve English protocol/source identifiers and user content. Add decision priority metadata with owner-only updates, open-card borders and lifecycle-managed Markdown previews.
- Extend the shared contract for optional decision priority/permission/editors and decision/reply comments. Old records default to `none` / `team`; owner-only decisions and own-ballot/comment rules remain unchanged. Permissions are local guards, not ACLs.
- Use canonical per-member task Markdown with managed blocks/status sections, retaining earlier task notes/journal tasks/history. Explicit mention promotion creates a separate task and never rewrites the source; structural headings/lists and unique aliases supply context without inventing authorship.
- Describe four core task lists with auxiliary backlog/canceled, mention rows, grouped decisions and Posts threads; reuse one inline discussion module and view-owned draft Maps for nested replies.
- Document all-safe-vault defaults for new scopes while preserving configured scopes, and guarded `<alias> (@<login>)` member/weekly folders with personal-board links. Alias renames use Obsidian's link-updating `app.fileManager.renameFile`, never overwrite/adopt handwritten destinations, and retain ownership/partial-operation records. Git transport remains external Obsidian Git configuration, not an integrated sync feature.

- Block recurring task-note completion through Board/Bases; inline Tasks recurrence remains delegated to its API. Keep the completed original's ID in either output order, clear copied identity/status markers on new occurrences, and refuse ambiguous multi-line recurrence.

### 0.0.2 iteration (unreleased)

- Keep the three plugins on a coordinated 0.0.2 development iteration, with API v1 and one Identity-owned journal/workspace service. Publication and release-policy registration remain separate gates.
- Add Git noreply self-join, optional first-column backtick-login roster parsing without roles or impersonated joins, local initials/pickers and `@` completion. Gate native new-note attribution on captured `Vault.create` intent, an untracked path and absent author fields; no external-create/startup backfill or guessed historical authors. Agent `document.create` is the explicit route.
- Add deterministic watched-folder Markdown scanning with protected paths and Identity/Obsidian exclusions. Preserve native todos; mention/request promotion requires explicit acceptance and creates a separate task without source conversion, not model/AI reasoning.
- Create per-member managed task blocks with stable primary anchors; retain earlier per-task frontmatter/Bases notes. Add compact Board lists/columns, member progress and task/candidate/decision tabs; use Tasks 7.2+ recurrence-aware toggling and block recurring completion when its API is missing. Feature-detect the Bases custom view; stock tables cover task notes, not per-checkbox rows.
- Add slash decision/vote suggestions and Board/Agent draft proposals. Definitions stay immutable even in drafts; revised questions need new proposals. Opening, concluding and applying recorded outcomes remain separate explicit owner actions.
- Move new data under `Agent/collaboration/`: `events/`, `index/`, `history/`, `tasks/`, `decisions/`, `members.json`, `settings.json` and `tasks.base`; preserve/read legacy `.orbit-collab/events/`, mirror byte-exact and deduplicate identical UUID events. Indexes are derived; history stays append-only.
- Guard native edits by full document hash and pin persistent IDs before durable comments/decision links. External observations use `observedBy` with `actor: null`, never a fabricated author.
- Add the local `agent.mjs --vault <exact-registered-name> --path <absolute-vault-root> --input request.json` bridge, requiring running Obsidian, its CLI and current plugins. Keep protocol details in `CONTRACT.md`.
- Refresh equivalent bilingual guides and offline-check commands without fixed test counts or pass claims while regressions are extended. Host interaction, native rendering and cross-device sync remain unverified; no Git sync, authentication, full Linear/Notion parity or publication is claimed.

- Add [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/) export from Board's filtered Tasks or Mentions & requests, not Decisions: 1–200 unique queried IDs become a fresh `Agent/collaboration/canvases/<uuid>.canvas`, never overwriting an existing canvas. Native file cards link Markdown/existing block anchors (the whole note without an anchor), legacy tasks use text captions, and included dependencies become edges. Export neither pins sources nor writes tasks.
- Expose Identity request `{ operation: 'workspace.canvas', ids, title }` and Board `api.exportCanvas(ids, { title })`, with optional string title. Layout, captions and groups are snapshots; moving/editing caption cards does not assign members or change task status. Linked-file edits use native Markdown and normal indexing. Viewing requires Canvas core; no undocumented Canvas APIs are used. Document snapshot privacy and partial-success retry handling.
- Bind creation intent to the actual created `TFile` and captured actor, transfer it only for a same-file rename and clear it on deletion/replacement. External imports cannot inherit intent by path reuse; local importers using `Vault.create` remain local creators and should preserve originals and their authors.
- Keep invalid shared scope blocking until repaired and revalidated; reject physical path aliases into protected source folders or outside the vault root. Recheck actual `TFile`, path/current lookup, scope and actor inside source process callbacks, and prevent duplicate unpinned IDs from colliding with pinned siblings.
- Recheck provider/owner/decision heads at the final task write for decision application, without a distributed transaction guarantee. Forward public `refresh({ identity: true })` options to the Identity refresh implementation.
- Require checks against integrated current sources, without fixed README counts or an implied pass for this upgrade. Requirements stay Obsidian desktop 1.5.0, optional Tasks and feature-detected native Bases. Host UI/Canvas/Tasks/Bases interaction and cross-device sync remain unverified. This is still 0.0.2 Unreleased, not publication or release-policy approval.

### Initial implementation (0.0.1, unreleased)

- Add protocol v1 for separate Identity, Board and Decisions plugins with reproducible dependency-free bundles.
- Add attributed immutable events, causal field merging, explicit conflicts and protected own-ballot/comment updates.
- Preserve concurrent initial ballots/member cards, guard stale UI actions and reject over-capacity writes before append.
- Add offline core/adapter/installer checks and documented trust, clock, sync, capacity and release limitations.
