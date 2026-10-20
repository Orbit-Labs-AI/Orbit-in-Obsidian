# Orbit collaboration core

English | [简体中文](README.zh-CN.md)

Shared protocol, Markdown workspace service, reproducible builder, local Agent CLI and offline checks for **separate Obsidian desktop plugins**. This directory is not installable as a plugin. **Identity, Board and Decisions 0.0.2 and initial Comments/Notify 0.0.1 are unreleased; update all installed Orbit plugins together with the current Identity build.** Protocol API version 1 is distinct from the plugin version.

| Plugin | Responsibility |
| --- | --- |
| [Orbit Identity](../orbit-identity/README.md) | Git noreply actor, automatic self-join, aliases, member and `@all` mention highlighting, managed member folders, people controls, safe attribution, document priority/permission, journal/workspace service, the comment provider slot and device-local reminders. |
| [Orbit Board](../orbit-board/README.md) | Width-aware task columns/lists with subtasks, member progress, native Markdown tasks, mention rows, decision lists, Posts, inline discussions, history, Canvas snapshots and optional Bases view. |
| [Orbit Decisions](../orbit-decisions/README.md) | Markdown/slash entry points, draft proposals, transparent ballots/Other, explicit owner outcomes and reviewed task application. |
| [Orbit Comments](../orbit-comments/README.md) | The comment service and every discussion thread; Markdown document/range discussions as margin notes beside the text and in a sidebar directory, selection actions, member-colored underlines, Like/Dislike, owner resolve/reopen and shared Board Posts. |
| [Orbit Notify](../orbit-notify/README.md) | A read-only Git activity feed, pi-notify's native macOS/Windows banner adapter, a notification inbox with Activity and To do, agent review requests, folding, snooze and device-local delivery deduplication. |

## Design and references

The design adapts documented interaction patterns, not proprietary code, branding or assets. It does **not** claim full Linear/Notion parity.

| Official reference | Adaptation |
| --- | --- |
| [Linear issue properties](https://linear.app/docs/issue-property) | Separate creator and assignees; status, priority, labels and due dates. |
| [Linear filters](https://linear.app/docs/filters) | AND-combined member/property filters and My tasks. |
| [Linear custom views](https://linear.app/docs/custom-views) | Shared owner-editable filters/grouping/sort, including symbolic `@me`. |
| [Linear profile](https://linear.app/docs/profile) | Consistent people controls; editable Git metadata is weaker than authenticated accounts. |
| [Notion boards](https://www.notion.com/help/boards) | Status/assignee columns on wide panes, collapsible lists on narrow ones, and explicit moves. |
| [Notion database properties](https://www.notion.com/help/database-properties) | Typed people/select/date/relation-style fields in native task notes and Bases. |
| [Notion comments and mentions](https://www.notion.com/help/comments-mentions-and-reminders) | Attributed discussions, own-comment editing, mention candidates and local in-app reminders; no push/email or offline remote delivery is implied. |
| [Notion upvote workflow](https://www.notion.com/help/guides/create-and-use-an-upvote-formula-for-team-decisions) | Transparent people-based counts; a dedicated ballot protocol, not a claim that Notion has this native protocol. |
| [JSON Canvas 1.0 specification](https://jsoncanvas.org/spec/1.0/) | Native Markdown file cards, snapshot captions/groups and included dependency edges in new `.canvas` files; no undocumented Canvas APIs. |

Interfaces default to **Simplified Chinese**, with an **English** toggle in Identity's device-local Language setting. Every interface string and error message, including scanner, journal, comment-protocol and Canvas errors, has a Chinese entry in [`locales/`](locales/); source identifiers and stored user text do not change with locale. Interfaces use Obsidian theme tokens, native controls and circular local initials in the same per-member color in every plugin, not remote avatars. Comment composers use Obsidian's own embedded Markdown editor in Live Preview, with a text area plus live preview as fallback; other inline fields, such as task descriptions, are plain text areas, so use the source note for full editing. Rendered content is not executed as raw HTML; host renderers govern links and embeds. Routine and background events never raise Notice popups: explicit-action errors appear inline in the view, dialog or row, and a Notice remains only when no open view can show the error. Dragging has keyboard alternatives; advanced Board fields are collapsed. Ballot selection only stages input, and explicit Save writes it. Unsaved inputs must survive ordinary refreshes while their view stays open.

### One service, thin adapters

Identity instantiates the live journal, workspace service and local **ReminderService**, and hosts the comment provider slot that Orbit Comments fills with its `CommentsService`. Consumers reacquire `app.plugins.plugins["orbit-identity"]?.api` for each action and require API v1; they must not cache a provider across reloads or invent another store. Board and Decisions can be enabled separately but need Identity for collaboration data and Orbit Comments for their threads. Their versioned APIs provide navigation and explicit operations; a link alone never concludes a decision or changes task status.

[CONTRACT.md](CONTRACT.md) is the authoritative field, API and JSON-request reference. [build.mjs](build.mjs) embeds the required shared modules in each plugin's `main.js`. Supporting technical documentation remains English.

| Shared modules | Role |
| --- | --- |
| `core.js` | Journal, identity and record rules. |
| `markdown.js`, `workspace.js`, `personal-tasks.js` | Structural Markdown scanner, workspace service and member task documents. |
| `identity-extension.js`, `member-folders.js`, `people.js`, `person-style.js` | Mention highlighting, managed member folders, people controls and shared member colors. |
| `permissions.js`, `document-metadata.js` | Priority, permission and authorship rules for records and documents. |
| `comments.js`, `comment-*.js`, `discussion.js`, `live-editor.js` | Comment protocol, anchors, ranges, reactions, inline threads and the Live Preview composer. `CommentsService` and the discussion UI are bundled only into Orbit Comments; the anchor rules in `comment-anchor.js` are shared by every bundle. |
| `reminders.js`, `notifications.js`, `native-notification.js` | Local reminders (stable IDs, categories, agent page reviews) and Notify delivery state (schema 2: receipts, fold times, Git cursor and inbox); `native-notification.js` is generated from pi-notify. |
| `git-history.js`, `activity.js` | Read-only Git history reader and the activity classifier behind Orbit Notify's feed; bundled only into Orbit Notify. |
| `canvas.js`, `bases-view.js` | Canvas snapshots and the optional Bases view. |
| `i18n.js`, `locales/` | Chinese-default interface catalogs keyed by English text. |
| `agent.mjs`, `build.mjs` | Local Agent CLI bridge and bundle builder. |

## Identity, authors and roster

The desktop Git reader uses an argument array, not a shell, and requires the vault to be the repository root. It accepts only GitHub noreply `user.email` forms (`login@users.noreply.github.com` or `123456+login@users.noreply.github.com`), normalizes the login, and has no manual actor override. Identity automatically joins the current actor with a login label if their member card is absent; enabling it with a valid actor can therefore write shared data.

Member labels act as aliases, resolved only when unambiguous; `@login`, unique `@alias` and `@{alias with spaces}` retain stable login attribution. `@all`, `@所有人` and `@everyone` (also `@{all}`) mention every roster member and are never a login or alias; those words are reserved as aliases. Optional shared `rosterSource` reads **only backtick-quoted valid logins in a Markdown table's first column**. It reads no roles and creates no other person's self-join event. Roster-only suggestions and actual self-joined cards remain distinguishable. A member picker changes the selected author/assignees/participants, never the local actor. Self-registration is not an appointment, permission list or authentication.

**`Author` is the canonical list of GitHub contributors**, supporting multiple logins. Explicit **`Author: []`** means no attributed contributors and prevents automatic actor attribution or legacy fallback. **`orbit_owner` is separate, explicit ownership**: contributors never acquire owner rights from the list. Legacy scalar `orbit_author` is read only as a compatibility fallback when `Author` is absent; it supplies legacy ownership only if `orbit_owner` is absent too. `document.author` **appends** a selected registered member, deduplicates and **never replaces** existing contributors or transfers ownership. An explicit canonicalizing edit retains evidenced legacy ownership; scans do not bulk-migrate authors.

Native new-note attribution is on by default but requires **captured `Vault.create` intent**, an allowed untracked Git path, a valid actor and no existing `Author`, `author`, `orbit_author` or `authors` property, including an empty one. Eligible new human notes and the explicit human creation command use `Author: [<actor>]`, explicit `orbit_owner` and missing local-calendar `added` / `updated` dates, **without people tags**. There is no blanket filesystem-create attribution or startup backfill. Git/imported/existing/offline documents are not relabeled from the observer's identity. Local plugins/importers using `Vault.create` are treated as local creators and should preserve originals and their authors; local creation intent is not proof of human authorship.

**Agent `document.create` is the reliable explicit creation route, but defaults to `Author: []`.** The operator is the audit actor only, not an inferred contributor or owner. Supply evidenced contributors and ownership in `content` frontmatter when appropriate. Explicit canonical values, including an empty contributor list, take precedence; legacy input is normalized only when fallback is allowed. Missing dates are added and `origin` defaults to `agent`. No people tags are generated. Unknown historical authors stay unknown.

Captured creation intent is bound to the **actual created `TFile` and the actor at creation**. It transfers only for a same-file rename to an allowed path and is cleared on deletion/replacement. Attribution rechecks the file and captured actor; an external import cannot inherit intent merely by reusing a path. The public `api.refresh({ identity: true })` forwards options so callers can request a Git identity reread alongside journal refresh.

Identity automatically manages member and weekly folders at `团队/成员与分工/<alias> (@<login>)/` and `团队/进展汇报/周报/<alias> (@<login>)/` and creates both managed member files without user action: the `个人看板.md` link page and an empty `任务与待办.md`. These are Orbit-managed Board data (`orbit_kind: personal-board` / `personal-tasks`, `Author: []`, one neutral “由 Orbit 自动维护” line), not Agent prose: they carry no `origin: agent` or Agent banner, and new-note attribution leaves them alone. If the shared scope, Identity's local exclusions or Obsidian's Excluded files cover them, the status bar explains it instead of failing silently. New tasks use the member's dedicated `任务与待办.md`. Alias changes rename only proven managed folders through **`app.fileManager.renameFile`**, with internal-link updates enabled, collision/ownership/path/actor checks and protection for affected open or unsaved notes. Existing handwritten folders, protected paths and symlinks are not adopted or overwritten. Preserve folder markers and `Agent/collaboration/member-folders/` maps after interruptions; there is no multi-folder transaction guarantee. See [Identity's detailed guards](../orbit-identity/README.md#managed-member-folders).

## Deterministic Markdown workspace

The watched-folder scanner uses Markdown syntax and fixed rules, **not model/AI reasoning**. Shared `Agent/collaboration/settings.json` defaults are:

| Field | Default |
| --- | --- |
| `version` | `1` |
| `watchedFolders` | `[""]` — all safe vault Markdown for new scopes |
| `excludedFolders` | `["templates", "attachments", "tools", "memory", "guides", "materials", "collaboration", "Agent/templates", "Agent/attachments"]` |
| `rosterSource` | `""` (disabled) |
| Fixed scan limits | `maxFiles: 5000`, `maxFileBytes: 1048576` |

These defaults apply only while no `settings.json` exists. Explicitly configured existing scopes remain unchanged; upgrades do not silently expand or narrow them. Folder entries are vault-relative prefixes, not wildcards; Board's folder control edits the shared include/exclude lists. Managed member task documents and earlier `Agent/collaboration/tasks/` notes are included independently of watched folders; other collaboration data is not scanned as task input. **Protected paths plus Identity's local and Obsidian's available exclusion API still apply.** Hidden segments, unsafe paths, and private/archive names (`private`, `archive`, `archives`, `archived`, `私有`, `私人`, `归档`, case-insensitively) are blocked. Invalid exclusion settings or unsafe/conflicted sources stop operations rather than widening scope. Physical path aliases cannot bypass protected source folders or escape the vault root. Invalid shared scope stays blocking until repaired and successfully revalidated; later scans/refreshes do not silently clear the failure or restore broader defaults. Removed shared settings must be restored and reviewed.

**Archived content is absent everywhere.** A path with an `Archive` segment, or one that Obsidian's Excluded files cover (`metadataCache.isUserIgnored`, such as TeamHub's `Archive/`), never reaches scans, queries, candidates, counts, mention completion, comments, discussions, Posts, reminders, notifications or Canvas export. Decision blocks in archived notes render as an inert notice. Moving a source there drops its records at once, and history records one compact `moved-to-archive` observation of their IDs; discussions on those sources stop showing while their journal entries stay. `includeArchived` only reveals records flagged `orbit_archived`. The protection is built in, so do not add `Archive` to `excludedFolders`. Hidden (dot) paths, which Split Explorer may list, are ignored by the scanner, member folders and every vault event handler.

- Existing todos stay in their original Markdown. Structural headings, nested lists, explicit mentions/unique aliases and `#decision`, `#decision-needed`, `#决策`, `#待决策` requests supply candidate context. Code/comments/links and email-like text are not assignments. **Explicit mention promotion creates a separate task and never rewrites the source**, including its anchor or checkbox state.
- Mention ownership is structural: an @mention on a heading covers its whole section, on a list item its sub-list, and on a paragraph, callout first line or document that block. Sub-blocks that only inherit it are not listed again; todos inside remain separate tasks nested under it. Records carry `source.structure`, a `source.headings` breadcrumb, `childIds` and done/total `progress`, also across files. A document's `orbit_priority` is inherited, and Tasks priority emojis (🔺 ⏫ 🔼 🔽 ⏬) set a todo's priority.
- New Board/Agent tasks are managed stable-ID blocks in `团队/成员与分工/<alias> (@<login>)/任务与待办.md`, organized into status sections; a status change moves the block under the matching heading. Under each task, a readable line shows parent, assignees, priority, due date and a link back to the accepted mention's document and heading, and task comments are projected under `评论：` as `@login · time：text` items, with replies indented. Generated labels are Chinese and projected times use team time (UTC+08:00) on every device. Accepting a mention files the task with the accepting member when they are an assignee; an unassigned subtask is stored in its parent's task document. Delimited metadata/content and primary anchors preserve unrelated handwritten prose; malformed or ambiguous blocks stop writes. Earlier `Agent/collaboration/tasks/<uuid>.md` notes retain frontmatter/Bases support and require their matching **`^orbit-<uuid>` / `orbit_id`** primary checkbox. Neither format permits substituting an unrelated checkbox.
- Whole-note tasks require explicit **`orbit_kind: document-task`**. `orbit_assignees`, `orbit_status`, `orbit_due` and `orbit_decision` store assignments, execution status, deadline and decision link in frontmatter. Without the opt-in, assignments/review can produce candidates, not a silently accepted execution task. Document-task edits preserve the body and editorial **`status: review`**; missing execution status defaults to `backlog`, and neither review nor prose nor a decision link infers execution status or an outcome. No primary checkbox is required. See [Board's example](../orbit-board/README.md#document-tasks).
- Inline todos support title/status/people edits; advanced task fields belong to managed task notes, opted-in document tasks or legacy journal tasks. Guarded `document.update` requires the current full `expectedHash`; ordinary documents may receive assignment/priority/decision-link/permission metadata, but execution status/due-date edits require the document-task opt-in. Workflow updates preserve `Author`, including `[]`; the operator is an audit actor, not an appended contributor. Use `document.author` for an explicit contributor append. Managed checkbox/status reconciliation uses observed changes, not guesses about an initial disagreement.
- Source edits check the **full document hash** as well as the selected block. Persistent IDs are pinned before durable task/mention comments or decision links (not standalone document comments), using a block anchor or whole-document `orbit_document_id`. Such pinning is an intentional source edit, not wholesale conversion or arbitrary matching of another identical paragraph.
- Inside the **`Vault.process` callback**, source writes recheck the actual `TFile`, path/current lookup, current scope and captured actor. A moved, replaced or newly excluded source, invalid scope or changed actor stops the write. Duplicate unpinned IDs cannot collide with a pinned sibling, including one that moved or changed text.
- Inline completion uses **Tasks 7.2+ `apiV1.executeToggleTaskDoneCommand`** when available so Tasks handles recurrence. Without the recurrence API, recurring completion is blocked rather than approximated. Orbit has no independent recurrence engine and never guesses missing dates; deadline reminders do not schedule work. Board/Bases refuse recurring task-note completion; use inline Tasks todos rather than cloning managed note identities.
- `Agent/collaboration/tasks.base` supplies a stock task-note table and an optional **feature-detected native Bases custom view**. Stock Bases rows are **notes, not individual managed task blocks or checkboxes**; use Board for multiple tasks in a member document. The custom view shows up to 500 matching task notes; ordinary Board works without Bases.

Board shows the four core statuses (**To do / In progress / In review / Done**) as columns on panes about 880 px wide or more and as stacked collapsible lists on narrower ones; **Backlog / Canceled** start collapsed and do not count toward progress. Subtasks are indented under their parent with done/total progress. **Tasks / Mentions & requests / Decisions / Posts** separate task cards, mention rows grouped by document, Open/Closed decision lists and discussion topics grouped by kind; each tab keeps its own member filter. Discussions open inline directly under each card, with nested replies, in-memory draft Maps and the shared comment journal rather than a second store. Managed Markdown comment projections are derived and refresh per task on each journal refresh; manual edits block replacement until reviewed. These are views of local indexed data, not live presence or repository ACLs. Identity separately derives local reminders from that data; the views do not provide remote delivery.

## Document and range comments

[Orbit Comments](../orbit-comments/README.md) owns `CommentsService` and every discussion UI: sticky notes in a margin beside the text (Live Preview, Source mode and Reading view), a right-sidebar ItemView, per-document/source-section bubbles and the inline threads that Board and Decisions show through its API. Without it, Identity's `api.comments` is `null` and Board and Decisions show no comment controls. Board Posts aggregates document, task, mention/request and decision discussions, including missing topics, into Tasks, Mentions, Decisions and Documents sections, with member/text filters and source/comment-view navigation. Each Posts topic carries its kind, heading breadcrumb, authors, mentioned members, comment count, last activity, latest comment and relevance to the selected member. All use `renderDiscussion` and the **same comment journal**. Only a comment author edits/deletes it; only a root author resolves/reopens. Resolved threads retain history and block new replies until reopened.

Identity serves the registered service as `api.comments`, with query/capture/add/edit/resolve/reattach/open operations and explicit comment/topic/parent/source revision checks. The workspace automatically indexes all allowed Markdown metadata, including plain prose, using the **existing shared scope**: safe-vault defaults for new scopes, never silently expanding configured ones. Document comments never pin or modify arbitrary source Markdown. Root snapshots contain full source/text hashes, UTF-16 ranges, quotations and context; drift is attached only with unique exact text/context, otherwise detached/ambiguous. Immutable thread IDs survive same-file in-session renames. After a reload or on another device, a thread binds to the page with its unique existing document ID, or else to the page at its captured path, even after that page changed; ranges still attach only to their exact unique quotation and context. A rename this device did not observe may need explicit owner reattachment, never fuzzy guessing. See [the complete fields and consumer contract](CONTRACT.md#document-comments-and-consumer-api).

Discussions open inline: directly under each Board or decision card, in task details and in the Comments sidebar, never in a popup or floating panel. The composer is Obsidian's own embedded Markdown editor in Live Preview (feature-detected), with an auto-growing text area plus live native preview as fallback; Cmd/Ctrl+Enter posts and Escape collapses, without interrupting Chinese IME input. Replying moves the composer under that comment. Replies are flat rows indented by depth (up to four levels; deeper replies show “↳ alias”), and a long thread can fold to its latest root threads behind **Show all N comments**. Saved comments use lifecycle-managed native Obsidian Markdown/LaTeX rendering; newest-generation async output only, with no raw HTML insertion. Discussion and composer styles live in Orbit Comments' stylesheet; Identity keeps the mention pill styles. Typing `@` in a composer opens Identity's member picker, whose **@All** row inserts `@all`. Selection reveals an action without right-click/focus stealing; suggested `Mod+Shift+M`, pointer and Shift+arrows are supported. CM6 source decorations stack every author's member-color underline across overlapping ranges. Reading selection/overlays require exact complete-section mapping or safely refuse; exclusions and detached/ambiguous/stale ranges never receive guessed marks. Host `@codemirror/view` / `@codemirror/state` remain external, registered through `registerEditorExtension`, not installed or bundled copies.

**Like AND Dislike** use separate actor-owned `reaction` journal records, ID `<comment UUID>--<login>`, with `value: like|dislike|neutral`. Choosing an active reaction withdraws to neutral. Own reaction/comment/topic/source revisions are guarded; reactions never mutate another author's comment. Identical concurrent roots converge; differing values are excluded until explicit own resolution/withdrawal, and counts deduplicate members. These are neither decision ballots nor notification acknowledgements. `api.comments.react/reactions` and JSON `comment.react/comment.reactions` share the same store and capacities. See [Comments usage and limits](../orbit-comments/README.md#placement-underlines-and-reactions).

Comments stores only device-local margin settings (`data.json`), no recovery drafts. Quoted source/context is shared journal data; closing a view/reloading loses unsaved in-memory drafts. Margin notes and right-sidebar cards are not native Word comments, tracked changes or a `.docx` implementation. An isolated host check on 2026-10-20 covered margin notes, underline lanes and draft notes ([verification record](../../docs/orbit-upgrade-verification.md)); IME input, other themes and multi-device sync remain unverified.

## Canvas snapshots

Board's header action **Export visible items to a new Canvas snapshot** exports the filtered **Tasks** or **Mentions & requests**, **not the Decisions tab**. Every export creates a fresh **`Agent/collaboration/canvases/<uuid>.canvas`** in [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/) format, containing **1–200 unique queried task/candidate IDs**. Empty, oversized, missing or conflicted selections are rejected, and existing canvases are never overwritten. A valid actor and clear journal/workspace diagnostics are required.

Native file cards link the canonical source Markdown and any existing block anchor; **without an anchor, a card shows the whole note**. Legacy journal tasks use text captions rather than native source cards. Dependencies become directed edges only when both items are included. Export does **not** pin IDs, add source anchors, accept candidates or write tasks.

**Layout, captions and groups are snapshots. Moving cards or editing caption cards does not assign members or change task status.** Editing a linked file uses native Markdown and normal indexing, not a Canvas-specific write path; captions/groups do not automatically follow source edits. Export again for a fresh layout rather than updating an earlier canvas. Enable Obsidian's **Canvas core plugin** to view the file. Orbit writes the documented format and opens files normally, without undocumented Canvas APIs.

Use Identity's `api.request({ operation: 'workspace.canvas', ids, title })` with IDs from a fresh `workspace.query`, or Board's `api.exportCanvas(ids, { title })` with queried IDs. `title` is optional (API default `Orbit tasks`; a supplied title must be nonblank and at most 160 characters). The header uses `Orbit mentions & requests` for candidates. The result is `{ path, count, snapshot: true }`. Reacquire the relevant API for each action. If creation succeeds but history logging fails, inspect the reported file before retrying; a retry would create a separate snapshot.

## Decisions and owner intent

Decisions offers `/decision` and `/vote` suggestions (also `/决策` and `/投票`), plus registered commands that Obsidian's core Slash commands feature can invoke. Markdown fences contain only decision IDs. Board task/candidate actions and Agent `decision.propose` can create draft proposals with reference notes in `Agent/collaboration/decisions/`.

**A saved definition is immutable even in draft status.** A revised question/options/eligibility/mode/Other setting/quorum/deadline requires a new proposal. Draft means voting has not opened, not that the saved definition is editable. Only the owner explicitly opens, closes/reopens or concludes a decision. Applying a closed, recorded result to a linked task is a separate reviewed/confirmed owner action; a majority, quorum, deadline, link or scanner never does it automatically.

Decision `priority` is optional (`none`, `low`, `medium`, `high`, `urgent`), defaults to `none` for existing records, and is mutable **only by the owner**, not part of the immutable voting definition. Open cards use priority borders without displaying raw hashes/UUIDs; copying references remains explicit. Task/decision `permission` defaults to `team` when omitted, with `participants` / `owner` and explicit `editors` for local editing guards. Documents use the same values in `orbit_priority`, `orbit_permission` (absent means `team`) and `orbit_editors` frontmatter, set through Identity's **Set document priority and permission**: anyone allowed to edit may change priority, only the owner changes permission or editors, and mentions inherit their document's priority. These controls are **not ACLs** and never relax decision ownership, definition immutability or own-ballot rules.

At the **final task write**, decision application rechecks the live provider, captured actor/owner and reviewed decision heads. A provider reload, changed owner or newer decision revision stops application rather than relying only on the earlier review. These are local write guards, **not a distributed transaction guarantee**; task edits and intent/completion history are separate writes.

Ballots are transparent, actor-owned records, with personal Other text. Updates/withdrawal retain earlier input. Invalid, conflicted and withdrawn ballots are excluded; quorum counts people, not selections. Offline closure is **not a global cutoff**: late-arriving ballots may have been cast before that device saw the close. Client clocks are not trusted server time. Synchronize, resolve conflicts and review before formal conclusions; outcomes are owner statements, not frozen/signed tallies.

## Local reminders

The optional [Orbit Notify adapter](../orbit-notify/README.md) consumes this same inbox and adds native macOS/Windows banners, a right-sidebar inbox with Activity and To do sections, and snooze. It also reads the vault's Git history with read-only commands (`git-history.js`, `activity.js`): when other members' commits arrive, it announces what concerns each member, with the sender, such as mentions (including `@all`), comments on their text or pages, replies, edits of their text and decision results. Agent sessions can ask their operator to review finished work with `notify.review`. Bursts fold into one inbox row and one banner per refresh. Its first per-identity baseline is quiet; later arrivals are deduplicated with separate device-local delivery receipts. No centered dialog fallback, Git write, Git transport or background push server is introduced. OS permissions and Focus settings govern visible delivery. Its builder-generated native module comes from `Pi/pi-notify/shared/notification.js`; no second implementation is maintained. Identity's `remindersEnabled` controls its status hints; Notify has its own device-local banner switch. See [the notification contract](CONTRACT.md#notifications-and-git-activity) and the [design](../../docs/orbit-notifications-design.md).

Identity owns **ReminderService**, a device-local in-app inbox with a persistent **Orbit reminders: …** status count and new-item status hints, **not automatic reminder Notice popups**. Open it with **Orbit Identity: Show my reminders**; with Orbit Notify enabled, that command and the status count open Notify's inbox. **Open item** uses Board for `task`, Decisions for `decision` and the Comments plugin for `document` reminders, and opens the page of a `page` reminder. **Acknowledge on this device** dismisses only a reminder revision here. Identity's local **`remindersEnabled` defaults to `true`** and controls new-item status hints and their local `shown` receipt recording; disabling it leaves the inbox and pending count available and changes no shared state. Explicit-action error/validation Notices are separate and remain available.

The service evaluates the **current Git actor's** locally available indexed/journal records on collaboration changes, on front matter changes of pages with `orbit_reviewers`, and on a one-minute timer:

- Active assignments and explicit mention/decision-request candidates; candidates are not automatically accepted as tasks.
- Assigned tasks with no deadline: **Deadline needs confirmation**, without inventing or writing a date.
- Assigned tasks due within **3 days**, including today, or overdue: **Due soon** / **Overdue**, with daily local-calendar reminder keys while applicable.
- Assigned, nonarchived whole-document records with **`status: review`**: editorial review pending, **even when execution is done/canceled**. Editorial and execution states stay separate; archived records are excluded.
- Eligible participants in open decisions without a valid active own ballot; owners of drafts or deadline-reached open decisions also receive action/review reminders. No automatic vote, close, conclusion or outcome application occurs.
- Explicit login/unambiguous-alias or `@all` mentions in another person's nondeleted, conflict-free task/decision/document comments, including range topics. Document/range reminders require the validated, currently allowed source binding of Orbit Comments' service and an unresolved, conflict-free root. Without that service/binding, those reminders are omitted; no source reattachment or edit is inferred.
- Allowed, nonarchived pages with `origin: agent`, `status: review` and an `orbit_reviewers` list naming the actor: **Agent page waits for your review**, until a person removes `status: review`. Such a page shows this review row instead of a second document-review row.

Conflicted records are excluded; blocking settings/workspace/journal diagnostics make the inbox unavailable. Actor/scope invalidation and diagnostic errors clear and re-render an open inbox immediately, rather than retaining stale actor content. Other members get only their own reminders after shared data reaches their device through external sync and they run Obsidian/Identity. **No push, email or offline remote delivery is implemented. Multi-device delivery/acceptance remains unverified.** Local polling is not sync or proof of delivery.

Agent requests **`reminders.list`** and **`reminders.ack`** expose the same inbox. List `kind` is `task`, `decision`, `document` or `page`; document/range comment mentions use `document`, agent page reviews use `page`, and whole-document task/review reminders remain `task`. Every row has a `category`. Reminder IDs are stable per subject (one per task assignment, document review, vote, draft, comment mention and review page); only due-soon, overdue and expired-decision reminders renew daily. IDs changed once with this upgrade, so reminders acknowledged before it can show once more. Shown/acknowledged receipts live in **`<config>/plugins/orbit-identity/reminders.json`**, not the journal or shared state. `shown` records new-item status hints, not proof that an inbox item was read. Keep this file out of Git/sync. Acknowledgement does not complete work, clear review, vote or confirm another member's receipt; changed records and daily deadline keys can produce new reminders. Resetting local receipts can show earlier reminders again. See [CONTRACT.md](CONTRACT.md#local-reminder-service) for request/results and receipt limits.

## Storage, history and migration

| Vault location | Role |
| --- | --- |
| `Agent/collaboration/events/` | Immutable UUID JSON journal events for members, legacy tasks, comments, actor-owned reactions, saved views, decisions and ballots. New events go here. |
| `Agent/collaboration/index/` | Derived per-observer Markdown snapshots, including source context. |
| `Agent/collaboration/history/` | Append-only intent, completion and observation records. |
| `团队/成员与分工/<alias> (@<login>)/任务与待办.md` | Canonical new tasks: stable-ID blocks in member status sections. |
| `团队/成员与分工/<alias> (@<login>)/个人看板.md`, `团队/进展汇报/周报/<alias> (@<login>)/` | Personal-board link and managed weekly folder. |
| `Agent/collaboration/member-folders/` | Ownership maps and recoverable managed-folder operations; preserve with folder markers. |
| Watched Markdown with `orbit_kind: document-task` | Opted-in whole-note task; execution fields in frontmatter, original body and editorial review preserved. |
| `Agent/collaboration/tasks/` | Earlier per-task Markdown notes, still readable, not silently migrated. |
| `Agent/collaboration/decisions/` | Generated proposal reference notes, not a second definition store. |
| `Agent/collaboration/canvases/` | Fresh JSON Canvas 1.0 snapshots with linked source files, captions, groups and included dependency edges. |
| `Agent/collaboration/members.json` | Derived optional roster-source snapshot, not self-join evidence. |
| `Agent/collaboration/settings.json` | Shared scanner/roster settings. |
| `Agent/collaboration/tasks.base` | Native Bases definition for task notes. |
| `.orbit-collab/events/` | Legacy journal, still read; validated events are mirrored byte-exact into the new directory, with originals preserved. |
| `<config>/plugins/orbit-identity/data.json`, `creation-baseline.json` | Device-local preferences and creation-tracking paths, never a shared actor override. |
| `<config>/plugins/orbit-identity/reminders.json` | Device-local shown/acknowledged reminder receipts, not shared delivery or acceptance evidence. |
| `<config>/plugins/orbit-comments/data.json` | Device-local margin settings of Orbit Comments. |
| `<config>/plugins/orbit-notify/data.json` | Device-local notification state of Orbit Notify (schema 2): preferences, receipts, fold times, the Git cursor and the inbox, without note or comment text. |

Identical UUID events seen in both journal locations are deduplicated, not double-counted; differing copies block writes and must be preserved for review. Migration does not delete the old folder or turn legacy tasks into Markdown notes. With a valid actor, startup can create managed storage, mirror events and persist derived indexes; the old assumption that loading always writes nothing no longer applies.

External source history records the observer in **`observedBy` with `actor: null`**, not a fabricated author of Git/imported/manual changes. Explicit plugin operations record their actor and, where applicable, intent/completion pairs. An interrupted operation can leave an intent without completion; inspect current source/history before retrying. **Indexes are derived; history is append-only.** Editing a task note does not erase earlier source snapshots.

### Causal conflicts and capacity

Journal events contain schema, entity/id, actor login, ISO time, causal parents and a field patch. Causal ancestry, not wall-clock ordering, determines supersession. Independent fields merge; different concurrent values stay explicit and are excluded from counts/tallies. Compatible simultaneous first member cards/ballots/reactions retain all roots: identical values converge, differing values require resolution.

A resolution observes all current heads and supplies every conflicting field. Local journal writes are serialized, with expected-head guards for reviewed revisions. Corruption, unknown fields/schemas, missing parents, unexpected files and Git conflict markers block writes. The last complete in-memory journal snapshot remains readable with diagnostics; a restart cannot recreate it from invalid data. Never automatically choose “ours/theirs,” delete events to hide failures, or treat native-file edits as a distributed transaction.

Limits remain **64 KiB per journal event, 10,000 distinct journal events and 1,000 events per entity**. Writes stop before exceeding capacity; reads remain possible. Journal polling runs every five seconds and on focus, while Markdown scanning follows watched-file events/explicit scans. This bounded design is for small workspaces, with no history compaction. Plan a reviewed migration before capacity rather than deleting history.

## Local Agent CLI

`agent.mjs` is a local bridge, **not a headless replacement for Obsidian**. It requires a running desktop Obsidian, its enabled `obsidian` CLI available on PATH, and the current Identity plugin (plus Decisions for `decision.*` and Notify for `notify.*`). Requests use the same local actor, path checks, ownership and revision guards as the UI; no model calls occur in the bridge.

Save a request such as this to `request.json`:

```json
{"operation":"workspace.query","member":"@me"}
```

From this directory, replace the example with the **exact registered vault name** and that vault's **absolute root path**:

```sh
node agent.mjs --vault "Example Vault" --path "/absolute/path/to/vault" --input ./request.json
```

All three flags are required. The bridge asks Obsidian for the selected vault's path and compares resolved roots before sending a request. The registered name alone is not sufficient. It emits a JSON result or an error; if the host returns no result, inspect Obsidian before repeating a write, since the action may already have succeeded. Keep request/result files private when they contain note text.

Use `document.create` for explicit creation (default `Author: []`, audit actor only), `document.author` to append a contributor, `document.update` for guarded frontmatter edits, `workspace.query`/`workspace.scan` for deterministic indexing, `workspace.canvas` for [Canvas snapshots](#canvas-snapshots), task operations for guarded edits/acceptance, and decision operations for proposals and deliberate owner actions. `reminders.list` / `reminders.ack` query or acknowledge the current actor's [local reminders](#local-reminders), never shared completion or remote receipt. `notify.review` asks the operator to review finished work (one banner and one Activity row), and `notify.list` reads the notification inbox; write agent pages for review with `origin: agent`, `status: review` and `orbit_reviewers`. [CONTRACT.md](CONTRACT.md) defines all request fields, required current `expectedHeads`/task revisions, defaults and failure semantics. Do not edit derived JSON indexes as an alternative API or ask the scanner to infer authors/decisions.

## Build, install and distribution

Development requires **Node.js 22.19+**, with no package/build dependencies to download. Runtime requires **Obsidian desktop 1.5.0+** and Git accessible to Identity. Mobile is unsupported; Canvas/Tasks/Bases/CLI support requires the respective optional host features. Canvas core must be enabled for viewing, Tasks remains optional, and native Bases integration is feature-detected rather than raising the minimum host version.

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
```

Install each plugin with its documented installer, or copy its **`main.js`, `manifest.json`, `styles.css`** to `<vault>/<config>/plugins/<id>/`. Disable plugins before replacement, update all installed consumers with Identity, then enable Identity before its consumers. Do not install this core directory or source adapters as plugins. Installers neither enable plugins nor change Git/sync settings. Use stable copies and preserve local installation links/configuration.

External Git/sync distribution should deliberately include the shared collaboration records and relevant Markdown, and allowlist only those three distribution files per plugin. Keep `data.json`, `creation-baseline.json`, `reminders.json`, layouts, caches, backups and `community-plugins.json` device-local. If parent directories are ignored, their exceptions must also be explicit; inspect using `git check-ignore --no-index`, never force-add an entire configuration directory. Keep legacy events during migration. Members enable plugins and refresh their own identity locally; never copy an identity cache or activation list as identity setup.

## Privacy and trust limits

No model, telemetry, avatar/identity network request or paid service is used. The suite does **not** commit, pull, push or implement synchronization; Orbit Notify only reads Git history with `rev-parse`, `cat-file`, `merge-base`, `log`, `diff` and `blame`. Five-second journal polling is local refresh, not transport. A five-second Git interval, if desired and authorized, belongs to separately configured **Obsidian Git**, not an integrated Orbit feature. Shared JSON/Markdown may contain watched source text, labels, logins, comments, ballots, Other responses and old versions. Canvas exports also retain captions, people, source paths and dependencies; file cards can expose whole notes without anchors. Later source edits or exclusions do not erase existing snapshots. Exclude sensitive paths before scanning, and manage transport, access and backups externally. Soft deletion, a later edit or uninstall cannot erase copies already in Git/history/backups.

Git noreply identity is **attribution, not authentication**. A repository editor can impersonate actors or alter history. Normal UI/API ownership checks are collaboration rules, not ACLs or cryptographic audit. Local in-app reminders are provided, but there is no push/email or offline remote reminder delivery, live co-editing/presence, secret voting, full Linear/Notion parity, arbitrary database builder or cross-record rollback guarantee.

## Verification and release status

From the repository root, the offline checks are:

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

`--check` compares generated bundles without rebuilding them. In this directory, `npm run check` syntax-checks every shared module and locale file, the Comments adapter and installer, then runs `build.mjs --check`. The fixtures cover shared rules and adapters/installers; native Markdown, attribution, recurrence and proposal regressions are still being extended. Run the commands above against the integrated current sources; no previous result is evidence that this upgrade passed, and no fixed test count is promised. Offline checks are not host acceptance or release approval. Syntax-only LSP output is not type checking; this JavaScript implementation uses runtime validation.

An isolated Obsidian 1.14.4 check on 2026-10-20 covered the comment provider handover, margin notes, broadcast mentions, the Git activity feed against a synthetic repository and the Notify inbox; see the [verification record](../../docs/orbit-upgrade-verification.md). **Other host UI interaction, native rendering in other themes, Canvas/Tasks/Bases interaction, Identity's reminder inbox/status-count/hint behavior, visible OS banners and cross-device synchronization/delivery remain unverified.** Real Properties/mention/slash UI, the embedded Live Preview composer and Chinese IME input, the width-based Board layout, drag/drop, keyboard/themes, Canvas source-card/anchor rendering and editing, Tasks recurrence, Bases property reconciliation, Live Preview lifecycle, CLI execution, crashes and multi-device conflicts need isolated host acceptance. Do not use private/shared vaults or paid model calls merely for verification. Installed files, a local build or a manual sync are not acceptance evidence.

Release-policy registration is still a blocker: the existing policy does not register this collaboration-plugin group and normally permits one registered tool per release. Lockstep 0.0.2 development is not permission to bypass that gate. Maintainers must resolve registration/grouping under the approved [release workflow](../../docs/releases.md) before publication, then validate the candidate against `origin/main`. After an approved release branch is registered, the validator form is:

```sh
node scripts/release-policy.mjs --base origin/main --head HEAD --branch "$APPROVED_RELEASE_BRANCH"
```

Set that variable to the approved registered branch; this is not a currently passing release recipe. Record actual check results, skips and remaining host work. No npm, Community Plugins or GitHub Release publication is implied by these guides or local installation.

## Uninstall and license

Save needed drafts, disable/remove only the intended plugin directories (only links for linked installations), and keep native notes, `Agent/collaboration/` and legacy `.orbit-collab/events/`. Removing Identity makes consumers read-only/unavailable; removing a plugin does not erase attribution, task notes, history or Git copies. Shared-history removal requires separate coordinated authorization.

[MIT](../../LICENSE) © 2026 Orbit Labs contributors. See [CHANGELOG.md](CHANGELOG.md).
