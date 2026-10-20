# Orbit collaboration protocol v1

Implementation contract for separate desktop plugins: Identity, Board and Decisions **0.0.2**, and initial Comments and Notify **0.0.1**, all **unreleased**. Update every installed Orbit plugin together: Identity now hosts a comment provider slot that Orbit Comments fills, and Board and Decisions render their threads through Orbit Comments. The shared core is build support, not an installable plugin. See the [overview](README.md) for requirements, limitations and references, and the [notifications design](../../docs/orbit-notifications-design.md) for the reasoning behind the notification rules.

## Storage and ownership

| Path | Meaning | Editing rule |
| --- | --- | --- |
| `Agent/collaboration/settings.json` | Shared watched folders, exclusions and optional roster source | Configure through the board; retain conflicts |
| `Agent/collaboration/members.json` | Derived login-only roster projection | Change the source roster, not this projection |
| `团队/成员与分工/<alias> (@<login>)/任务与待办.md` | Canonical new tasks: stable-ID blocks under status headings, with derived comment projections ([layout](#member-task-documents)); Orbit-managed Board data (`orbit_kind: personal-tasks`), created automatically for the current member | Edit guarded managed blocks; preserve surrounding handwritten content |
| `团队/成员与分工/<alias> (@<login>)/个人看板.md` | Links to Board's Tasks tab filtered to the member and to `任务与待办.md`; Orbit-managed Board data (`orbit_kind: personal-board`) | Generated only at a safe non-colliding path |
| `团队/进展汇报/周报/<alias> (@<login>)/` | Managed weekly folder | Rename only after proving managed ownership |
| `Agent/collaboration/member-folders/<login>.json` | Managed ownership map and pending folder operations | Preserve with folder markers; never adopt handwritten folders by name |
| `Agent/collaboration/tasks/<uuid>.md` | Earlier single-task Markdown/frontmatter | Still readable/editable; no automatic migration |
| Watched source Markdown | Canonical existing checkboxes, mention/request blocks and opted-in document tasks | Scanner is read-only; explicit edits guard the block/frontmatter; mention promotion never rewrites it |
| `Agent/collaboration/decisions/<uuid>.md` | References for board/agent proposals | Definition remains in the journal |
| `Agent/collaboration/canvases/<uuid>.canvas` | Optional native Canvas snapshot | New file per export; moving cards does not change task fields |
| `Agent/collaboration/index/<login>.json` | Derived observed source snapshot; optional `archived` lists record IDs this observer saw moving into an archive (latest 10,000) | Query or rebuild, never treat it as a second writable task store |
| `Agent/collaboration/history/<uuid>.json` | Append-only source observations (a move into an archive is one compact `moved-to-archive` observation with `ids` only), action intents/completions | Retain all originals |
| `Agent/collaboration/events/<uuid>.json` | Immutable causal journal events | Append through the API; never hand-edit history |
| `.orbit-collab/events/<uuid>.json` | Legacy events | Read and byte-exact mirror into Agent; never delete originals automatically |
| `<config>/plugins/orbit-identity/reminders.json` | Device-local shown/acknowledged reminder receipts | Keep out of Git/sync; not a shared event or delivery/acceptance record |
| `<config>/plugins/orbit-comments/data.json` | Device-local margin settings ([margin notes](#margin-notes)) | Keep out of Git/sync |
| `<config>/plugins/orbit-notify/data.json` | Device-local notification state, schema 2: receipts, fold times, Git cursor and inbox ([storage](#inbox-storage-and-privacy)) | Keep out of Git/sync; not a delivery or read record for other devices |

Mirrored event UUIDs are deduplicated. Different event content under one UUID blocks writes. Upgrading does not silently convert legacy journal tasks into Markdown tasks.

Observation history retains states actually seen by the scanner, not every keystroke or every intermediate offline edit. Explicit plugin changes retain their individual action records.

History/index snapshots contain source snippets and properties, so they share the confidentiality of the watched notes. Keep them in the same authorized vault, never in a public source repository. No email, token, raw chat, private/archive content or absolute machine path belongs in these records. Excluding a folder later does not erase earlier history.

## Identity and member controls

The actor is the lowercase GitHub login from effective Git noreply `user.email`, only when the vault is the repository root. It is attribution, not authentication. No manual actor override. Repository writers can forge data.

After layout readiness, a recognized actor automatically publishes their own member card if absent. An optional safe `rosterSource` Markdown file supplies backtick-quoted logins from table first cells. Only identifiers/labels are projected; roles are not inferred or copied. Roster membership and an actual self-joined card are distinct (`joined`).

### Contributors, ownership and creation

- **`Author` is the canonical GitHub contributor property**, written as a list of normalized, deduplicated logins, for example `Author: [alice, bob]`. Readers also accept a single valid login. It is not an actor override or an ownership list.
- **Presence is authoritative:** explicit **`Author: []`** means no attributed contributors. Reads and creation must not replace it with the current actor or consult legacy `orbit_author`. Invalid canonical values must not be silently discarded by append operations.
- **`orbit_owner` is the separate explicit owner.** No contributor, including the first contributor, acquires ownership from `Author`. An invalid explicit owner fails closed for owner rights, rather than falling back to another person.
- Legacy scalar **`orbit_author` is a read-only compatibility fallback when `Author` is absent**. It supplies legacy ownership only if `orbit_owner` is absent too. Scanning does not migrate or backfill fields. An explicit canonicalizing write preserves evidenced legacy ownership in `orbit_owner`; it must not infer an owner from contributor order.
- **`document.author` appends, never replaces.** It adds one selected registered `member` to the canonical list, without duplicates, actor switching or ownership transfer. It checks editing permission and the reviewed attribution revision, updates `updated` and records intent/completion history. It returns `{path,authors}`. There is no removal/replacement mode.

Native note attribution observes calls to `Vault.create`, then verifies an untracked path, current identity, exclusions and absence of **`Author`, `orbit_author`, `author` and `authors`**, including explicitly empty properties. Eligible new human notes receive `Author: [<captured actor>]`, a missing `orbit_owner`, and missing local-calendar **`added` / `updated`** dates. Orbit-managed member files (`orbit_kind: personal-tasks` or `personal-board`) are never attributed. The explicit human creation command uses the same canonical fields. **Neither route adds people tags.** Creation intent is bound to the returned file object and captured actor. Only a rename of that same file transfers the intent; deletion, replacement and terminal skips clear it. The hook is removed on unload. Filesystem create events alone, startup/offline files, imports through external filesystem writes and Git checkouts are **not** proof of local authorship. Local plugins that call `Vault.create` are treated as local creators; imports should carry their original author. Existing notes are never bulk-attributed.

Agents should use **`document.create`**, not rely on filesystem-event heuristics. It accepts `path` and optional Markdown `content`, rejects existing destinations and missing parent folders, and **defaults to `Author: []`**. The operator is the **audit actor only**, not an inferred author or owner. Explicit `Author` and `orbit_owner` supplied in frontmatter are preserved subject to canonical contributor validation. Only when canonical fields are absent may supplied legacy `orbit_author` be normalized into contributors/ownership; this creation route removes that legacy field from its new output. It adds missing `added`, defaults missing `updated` to `added`, defaults missing `origin` to `agent`, adds no people tags and returns `{path,authors}`. The explicit empty list prevents the native creation hook from later claiming the note for the operator.

The contributor property gets optional DOM-enhanced member circles and an append control, with a header fallback. This is not a registered custom property type. Raw Markdown/YAML remains available. Member circles are local, with no remote avatar requests: the alias's first CJK character, the initials of its first two words, or the first two letters of a one-word alias (`FHGS` → `FH`), with accessible login labels. **`personColor(login, members?)`** (`person-style.js`) gives each roster login one of ten curated hues by sorted roster order (a hash hue for non-roster logins); without a member list it reads the live Identity roster, so every bundle agrees. Avatars, mention pills and comment underlines set it as `--orbit-person-hue`. Member labels/aliases resolve to a login only when unique; `@login`, `@alias` and `@{alias with spaces}` preserve stable account identity. Ambiguous aliases never guess a member. Mentions that resolve to a member, and broadcast mentions while the roster is not empty, are highlighted in Reading view, Source mode and Live Preview (an alias pill that shows the raw text while the cursor is on it); clicking a member mention opens Board filtered to that member. Highlighting is view-only and never rewrites source text.

**Broadcast mentions.** `@all`, `@所有人` and `@everyone`, in any letter case, after NFKC normalization and in the braced form (`@{all}`), mention every roster member. `markdown.js` exports `BROADCAST_TOKENS` (`["all", "所有人", "everyone"]`) and `isBroadcastToken(token)`, which trims and also accepts a leading `@` and braces. A broadcast token is never read as a login or an alias, even when a member card carries it. It must be a whole token, the same rule as aliases: `@all中文`, `@allison` and `@all-hands` are not broadcasts.

- `mentionSpans(text, members)` returns `{login: "", all: true, from, to}` for each broadcast, with the same literal masking as member spans, also when `members` is empty. Consumers test `span.all` before `span.login`.
- `mentions(text, members)` expands each broadcast to every valid member ID in `members`, in roster order, deduplicated with the other logins; without members a broadcast adds nothing. `resolveAssignments` expands `@all` and a bare reserved word (for example `orbit_assignees: [all]`) to every member; `loginList` drops reserved words. `replaceMentions` removes broadcast spans like member spans, so titles and heading trails stay clean, and a Board title edit keeps `@all` as written.
- A broadcast therefore mentions or assigns every member wherever a member mention does: Board Mentions rows, inherited assignment, reminders, Posts member filters and notifications. Its writer gets no activity row for their own broadcast. The scanner does not know who wrote a Markdown line, so a Markdown `@all` also assigns its writer, who gets a reminder for it, as for a self-mention.
- An alias equal to a reserved word (NFKC, lower case) is rejected with "This alias is reserved for mentioning everyone.", except a member's own login, so self-join never fails. Such a member has no individual mention token. An existing reserved alias stops resolving to its member, and folder setup reports the error until the member chooses another alias.
- The broadcast pill reads `@所有人` (zh-CN) or `@All` (en) in the accent color, with the `aria-label` "Mention of all members". Live Preview renders `span.orbit-mention-live.orbit-mention-pill.orbit-mention-all[data-orbit-all]`, Source mode a highlighted raw token with `orbit-mention-live orbit-mention-all`, and Reading view `span.orbit-mention[data-orbit-all] > button.orbit-person.orbit-person-mention.orbit-mention-all`. Clicking it opens what the actor's own pill opens: Board filtered to the actor, else the actor's member card.
- The `@` picker (`MentionSuggest`) shows a broadcast row, **@All** (`@所有人` in zh-CN) with the hint "Notify every member", whenever the roster is not empty and the query is a prefix of `all`, `所有人`, `everyone` or the localized label. The row leads for an empty query or a complete reserved word; for a partial word such as `@al` it follows the members whose names start with the query, so Enter never broadcasts by accident. Choosing it inserts `@all `.

Identity's local `language` defaults to `zh-CN`, with `en` available for the suite. UI catalogs use English templates through shared `t(template, vars)`; protocol identifiers, paths and user-authored Markdown are not translated. Reopen an existing dialog if it retains earlier labels.

Managed member/weekly folders use `<alias> (@<login>)`. Identity creates the actor's folders at startup and on identity refresh, and another member's folders when a task is first filed for them. For the actor it also creates both managed member files without user action: `个人看板.md` with the folders and `任务与待办.md` right after them. They are Orbit-managed Board data, not Agent prose: frontmatter `orbit_kind` (`personal-board` / `personal-tasks`), `orbit_owner`, `orbit_member` (and the board's `orbit_folder_token`), `added` / `updated` and `Author: []`, plus one neutral `> [!info] 由 Orbit 自动维护，请在看板中编辑任务。` line; no `origin` or Agent banner. Files from older versions keep their frontmatter. An archived copy is never read or restored. When the shared scope, Identity's local exclusions or Obsidian's Excluded files cover the member folder or these files, folder setup stops with a persistent status-bar problem naming the rule (no popup) and resumes on the next 5-second refresh after the rule is lifted. Only a member's own alias update may rename that member's proven managed folders. Use **`app.fileManager.renameFile`** with Obsidian internal-link updates enabled, a ready link index and preflight checks for path/physical containment, exclusions, ownership markers, identity, case/Unicode collisions and affected linking notes. Open files do not block a rename: unsaved Markdown editors are saved first and the rename retries after 2 s; private/excluded linking notes are skipped, never read. A linking note blocks only with an explicit restrictive `orbit_permission` (absent means team). The alias itself is saved even when the rename must wait: the folders stay **pending** in the status bar and retry automatically (15 s, doubling to 5 min); only lasting blockers refuse the alias. An alias changed on another of the member's devices is picked up after sync and renamed the same way. Never move through the filesystem, overwrite destinations, adopt handwritten folders or bypass a protected linking note. Preserve pending-operation maps after partial failure; a multi-folder rename is not an atomic transaction. The generated personal-board note links to Board and to `任务与待办.md`; workspace code alone owns task-block content.

## Live service

Reacquire `app.plugins.plugins["orbit-identity"]?.api` for every action; do not cache across reloads. Require `api.version === 1`; native workspace consumers additionally need `api.workspace.version === 1`.

```js
api.getActor()                         // lowercase login or null
api.refresh({ identity: true })        // optional Git reread, journal refresh
api.getMembers()                       // [{id, label, joined, source?}]
api.list(kind)
api.get(kind, id)
api.mutate(kind, id, patch, { resolve, expectedHeads })
api.errors()                          // journal diagnostics
api.workspace.diagnostics             // source/index diagnostics
api.comments                          // CommentsService v1 that Orbit Comments registered, or null
api.registerCommentsProvider(factory) // used by Orbit Comments; returns unregister()
api.renderPerson(parent, login, options) // alias-first chip in the roster color
api.personColor(login)                 // hue for --orbit-person-hue, same as avatars and pills
api.openMember(login)                  // Board filtered to the member, else the member card
api.pickMember(callback, allowEmpty)
api.pickMembers(initialLogins, callback)
api.request(jsonRequest)               // supported agent operations below
```

Subscribe using lifecycle-cleaned `app.workspace.on` registrations:

- `orbit-collab:changed`: journal projection changed.
- `orbit-identity:changed`: identity/provider state changed.
- `orbit-workspace:changed`: source index/roster/diagnostics changed.
- `orbit-comments:changed`: derived document-anchor locations changed (no second store), or the comment provider was registered or removed.
- `orbit-identity:loaded`: Identity finished `onload`, and again once layout is ready. Orbit Comments (re)registers its provider on it.
- `orbit-comments:ready`: Orbit Comments registered its provider and layout is ready; again after each re-registration. Board and Decisions render their threads again.
- `orbit-comments:unload`: Orbit Comments is unloading. Board and Decisions drop the threads it rendered and never use that API object again.

Journal records have `{kind,id,values,heads,conflicts,history}`. `conflicts` maps fields to retained `{value,event,actor,at}` versions. Conflicted records do not authorize normal writes or count in tallies. Explicit resolution supplies every conflicting field. Values are plain data, never HTML.

Native task records also have `nativeKind` (`task`, `document-task`, `todo`, `mention`, `request`), `assignees`, `parentId`, `depth`, `childIds`, `progress` and `source:{path,line,endLine,blockId,text,hash,documentHash,managed,stable,checkbox,checkStatus,structure,headings,headingLink}`:

- `source.structure` is the owning block: `heading`, `list`, `paragraph`, `blockquote` or `document`; member-document tasks use `task` and add `source.section` (their status heading) and `source.personal: true`.
- `source.headings` is the enclosing heading trail, outermost first, with mentions removed; `source.headingLink` is the raw text of the block's own or nearest enclosing heading as Obsidian links it (empty for member-document tasks).
- `parentId` is the nearest enclosing record in the same note, or the stored parent of a member-document task, task note or document task. `childIds` lists direct children across files; `progress:{done,total}` counts child tasks, todos and document tasks that are neither canceled nor archived (mentions never count). Workspace scans recompute both over all records.
- `values.priority` is the document's `orbit_priority` unless a todo carries a Tasks priority emoji: 🔺 `urgent`, ⏫ `high`, 🔼 `medium`, 🔽 or ⏬ `low`.

Document tasks additionally have `source.documentTask: true` and `source.structure: "document"`; projected `values.authors`, `values.owner` and `values.documentReview` keep contributors, ownership and editorial review separate. Source positions are **zero-based**. Their `heads` contain the entire document SHA-256 revision, not journal event IDs. Do not fabricate either kind of head.

`api.list("task")` combines native sources and legacy journal tasks; native IDs take precedence. Native writes use Markdown compare-and-swap, not causal event merging. Concurrent Git conflicts in Markdown require normal source conflict review. Guarded updates to a missing task must fail, not recreate it.

## Watched folders and Markdown

Default shared scope, until configured:

```json
{
  "version": 1,
  "rosterSource": "",
  "watchedFolders": [""],
  "excludedFolders": ["templates", "attachments", "tools", "memory", "guides", "materials", "collaboration", "Agent/templates", "Agent/attachments"]
}
```

These defaults apply only while `settings.json` does not exist; a configured scope is never changed automatically.

The empty include prefix means **all safe vault Markdown for new scopes**; an explicitly configured existing scope remains unchanged. Managed member task documents and earlier `Agent/collaboration/tasks` notes are additionally included, excluding its README. Hidden/private/archive path segments, Identity exclusions and available Obsidian ignore rules take precedence. Scope uses vault-relative folders, not glob syntax. Invalid shared settings block subsequent scans and writes until repaired; a later file event cannot silently restore the old scope. Physical aliases cannot bypass protected source paths or escape the vault. Limits are 5,000 files, 1 MiB per source, 10,000 indexed items and 64 KiB per candidate block. Narrow scope rather than bypassing limits.

### Archive and hidden paths

`markdown.js` exports `archivedPath(path, app?)` (any `Archive`/`archives`/`archived`/`归档` segment, or `app.metadataCache.isUserIgnored(path)`, i.e. Obsidian's Excluded files such as TeamHub's `Archive/`), `hiddenPath(path)` (a segment starting with `.`) and `protectedPath(path)` (hidden, private or archive segments). Every Orbit plugin treats archived sources as absent: scans, queries, candidates, counts, mention completion, comment capture, discussions, Posts topics, reminders, notifications and Canvas export. Only paths are compared; archived files are never read. The protection is built in; `Archive` is not a valid `excludedFolders` entry.

- A delete, or a rename/move of a source out of scope (into an archive, Excluded files, a hidden or an excluded folder), drops its records, signatures and document snapshots from the live index at once, also from the result of a scan already in flight. A destination in an archive marks the IDs in `workspace.archivedIds`.
- `persistIndex` records removed records whose source moved into an archive as one `{action: "moved-to-archive", actor: null, ids, note}` history observation instead of full before snapshots. Besides moves seen in this session, a removed source counts as archived when its original path now exists as `<archive root>/<path>` or `<archive root>/<batch>/<path>` (the TeamHub `Archive/YYYY-MM-DD-<topic>/<original path>` layout). The observer's index keeps these IDs under `archived`; `history.query` also matches IDs listed in `ids`. A restored source becomes live again.
- `includeArchived` (Board and `workspace.query`) only reveals records whose own `orbit_archived` flag is set; it never authorizes reading archived paths.
- A decision block whose `sourcePath` is archived renders inert: an **Archived** notice with the question, no ballot, owner actions or discussion composer. Decision insertion and `@` completion refuse archived and protected notes, and `@` completion also refuses comment composers whose source note is archived or protected.
- Hidden (dot) paths, which Split Explorer may list as vault files, are ignored by the scanner, member folders (their contents move unchecked with a renamed folder, and hidden linking notes do not block a rename) and every vault event handler. The explicit legacy `.orbit-collab/events` mirroring is unchanged.

Scanning is deterministic, not model-based interpretation. It recognizes structural heading/list/quote/paragraph blocks, nested lists, Markdown checkboxes, explicit login/unambiguous alias mentions and `#decision` / `#decision-needed` / Chinese decision tags. Fenced code, frontmatter, inline code, math, comments, email addresses and ordinary links are not mention assignments. It is not a complete Markdown/Tasks parser. Arbitrary prose without explicit syntax is not inferred to be an assignment.

**Structural ownership** decides which block a mention assigns. A heading, list item or quote/callout owns its first line; a list item also owns its continuation paragraphs; a paragraph owns all its lines. The document owns no lines: it is assigned only through `orbit_assignees` or a first line that contains nothing but mentions. A mention (or `#decision` tag, which makes the record a `request`) on an owned line creates **one record covering the whole block**: a heading's section, a list item with its sub-list, a quote/callout or a paragraph. Sub-blocks that only inherit people are not separate records unless pinned (`^orbit-…`, `orbit-id` or `orbit-container-id` markers); todos inside stay separate records with the inherited assignees and `parentId` set to the nearest enclosing record. Skipped blocks still advance the duplicate counter, so surviving IDs do not change, and the 64 KiB limit applies only to emitted records. A callout's title drops its `[!type]` marker.

Mentions/requests appear as rows in Board's Mentions tab, grouped by document, with structure, heading breadcrumb and mentioned members. **Explicit promotion creates a separate task in a member task document and never rewrites the mention source**: no checkbox conversion, source move or anchor insertion as part of promotion ([filing rules](#member-task-documents)). Checked existing tasks count as done; `/` and `-` have basic in-progress/canceled mappings. Intermediate inline workflow states use `<!-- orbit-status:in-review -->` and similar markers. Original prose, tags and unrelated note content remain in the source.

Before editing or making a durable task/mention comment or decision link (not a standalone document comment), an unpinned block source gets a stable `^orbit-<uuid>` anchor. An existing non-Orbit block anchor is preserved, with `<!-- orbit-id:<uuid> -->` added instead. Whole-document sources use frontmatter **`orbit_document_id`**, without inserting a checkbox or changing the body. Before pinning, path/text-derived IDs are transient. Do not store them externally as permanent links.

Every source edit rejects newer/unsaved open-editor text and validates the full raw document revision inside `vault.process`; matching text at a stale line is insufficient. The callback also checks the actual file object, original path, current scope and actor. Pinned IDs are reserved before transient sibling IDs are allocated. Conflicting sources, duplicate IDs and missing/ambiguous primary task anchors block edits. Scanning retains the last complete snapshot on errors.

## Document tasks and frontmatter updates

Whole-note execution tracking is **opt-in through `orbit_kind: document-task`**, not inferred from authorship, assignment, editorial review, prose or a decision link. A plain assigned document can be a mention/request candidate without becoming an execution task. A document task uses its existing nonempty Markdown body; it does not require the managed single-task format or a primary checkbox.

```yaml
---
Author: [alice, bob]
orbit_owner: alice
status: review
orbit_kind: document-task
orbit_assignees: [bob]
orbit_status: todo
orbit_due: ""
orbit_decision: ""
---
```

| Property | Meaning |
| --- | --- |
| `Author` | Canonical contributor list; never grants ownership or permission-policy rights. |
| `orbit_owner` | Explicit owner, separate from contributors and assignees. |
| `orbit_assignees` | Explicit execution assignees; no implicit assignment from `Author`. |
| `orbit_status` | `backlog`, `todo`, `in-progress`, `in-review`, `done`, `canceled`; absent document-task status is projected as `backlog`. |
| `orbit_due` | Empty or a valid `YYYY-MM-DD`; missing dates remain unknown. |
| `orbit_decision` | Empty or an explicit decision link; not an outcome. |
| `status: review` | Editorial review marker, projected as `documentReview`; not execution `in-review` and not cleared by task completion. |
| `orbit_document_id` | Persistent whole-document identity pinned for durable operations. |

Document-task `task.update` / `task.toggle` writes frontmatter through the guarded document path. It preserves **the original body and editorial `status: review`**, does not toggle a body checkbox, and never infers execution status or a decision outcome. A reviewed `decision.apply` still requires the decision owner, explicit confirmation and both current revisions; linking, review reminders or counts do not authorize application.

Identity **`document.update`** accepts `path`, a nonempty `patch` and the current full **`expectedHash`** (the queried `source.documentHash`, not a block hash). Task keys map to `orbit_*` properties: `assignees` / legacy `assignee`, `title`, `description`, `status`, `priority`, `due`, `labels`, `project`, `cycle`, `decisionId`, `blockedBy`, `rank`, `archived`, `parentId`, `permission`, `editors`. It cannot change the source path, `orbit_kind`, editorial `status`, or ownership. Without `orbit_kind: document-task`, only assignment, priority, decision-link and permission/editor edits are allowed; execution status/deadline editing fails rather than converting the note.

This explicit property-edit route checks scope, actual file, unsaved editors, actor, permission and full document revision again inside `Vault.process`. Only the owner may change permission/editor policy; membership in `Author` grants no such right. It preserves unrelated frontmatter/body and `Author` (including `[]`), pins a document ID when needed, and updates `updated`. The operator is recorded in audit history, not appended as a prose contributor by a workflow change. Use the deliberate `document.author` operation for contributor attribution. It records intent/completion history and returns `{path,documentHash}`. Query again before the next edit; no body/status/decision inference or cross-record transaction is implied.

### Document priority and permission

Any note can carry `orbit_priority` (`none`, `low`, `medium`, `high`, `urgent`), `orbit_permission` (`team`, `participants`, `owner`; **absent means `team`**) and `orbit_editors` (logins). The scanner applies them to every record in the note: mentions and todos inherit the document's priority (a todo's Tasks priority emoji overrides it), permission and editors. An unsupported `orbit_permission` value is a scan error. `document-metadata.js` exports `documentPolicy(fm, fallback = "team")`, `documentPriority(fm)` and `documentLogins(value)`; `permissions.js` exports `PRIORITIES`, `normalizePriority`, `canEdit`, `canChangePolicy` (owner only) and `assertCanEdit`.

Identity's **Set document priority and permission** dialog (file menu, editor menu and command) saves the open editor first; Board's document group header in Mentions offers the same two controls. Both write through `document.update` with the current full hash. Anyone allowed to edit the note may change its priority; permission and editors stay owner-only, so a note without a recorded owner cannot change its permission this way. These are local collaboration guards, not ACLs.

## Task notes, Bases and Tasks

### Member task documents

New tasks are stable-ID managed blocks in a member's `团队/成员与分工/<alias> (@<login>)/任务与待办.md`. A new document gets frontmatter `added`, `updated`, `Author: []`, `orbit_kind: personal-tasks`, `orbit_owner` and `orbit_member` (the member), one neutral `> [!info] 由 Orbit 自动维护，请在看板中编辑任务。` line and a `#` title, then one managed region with six status headings in fixed order. It carries no `origin: agent` or Agent banner; documents written by earlier versions keep theirs. Each heading carries an `orbit-status-section` marker, which is authoritative; the heading text follows the creating device's UI language. Text outside the region and outside task blocks is never regenerated.

```md
<!-- orbit-tasks:begin -->

## 待规划 <!-- orbit-status-section:backlog -->

## 待处理 <!-- orbit-status-section:todo -->

<!-- orbit-task:{"assignees":["alice"],…,"status":"todo","title":"Prepare the release","version":1} -->
- [ ] Prepare the release ^orbit-<uuid>

↳ 父任务：[Launch](#^orbit-<parent-uuid>) · 负责：@alice · 优先级：高 · 截止：2026-11-02 · 来源：[Plan › Release](Projects/Plan.md#Release) <!-- orbit-meta -->
<!-- orbit-content:begin -->
Description, or a copy of the accepted mention block.
<!-- orbit-content:end -->
<!-- orbit-comments:begin <uuid> <sha256> -->
评论：
- @bob · 2026-10-20 09:30：Can we ship on Friday?
  - @alice · 2026-10-20 10:05：Yes, after review.
<!-- orbit-comments:end <uuid> -->
<!-- orbit-task:end <uuid> -->

## 进行中 <!-- orbit-status-section:in-progress -->

## 待验收 <!-- orbit-status-section:in-review -->

## 已完成 <!-- orbit-status-section:done -->

## 已取消 <!-- orbit-status-section:canceled -->
<!-- orbit-tasks:end -->
```

- **Metadata** is one key-sorted JSON line (`version: 1`, `id`, `owner`, `title`, `status`, `assignees`, `priority`, `permission`, `editors`, optional `parentId`, `project`, `cycle`, `due`, `note`, `decisionId`, `blockedBy`, `labels`, `rank`, `archived`, `sourceId`, `sourceBlock`, `sourceHeading`). The primary checkbox `- [ ] <title> ^orbit-<id>` is `[x]` only for `done`.
- **Status moves** change the metadata and move the whole block, with its separator line, to the end of the target status section. Unrelated prose and subordinate checklists inside the block are preserved.
- **The readable meta line** sits between the checkbox and the first managed region and ends with `<!-- orbit-meta -->`. Its parts appear only when set, joined by ` · `: `↳ 父任务：` link to the parent (a `#^orbit-<id>` block link in the same note, otherwise its path), `负责：@login …`, `优先级：低|中|高|紧急`, `截止：YYYY-MM-DD`, and for accepted mentions `来源：[<file> › <heading>](<path>#^<block> or #<heading>)`. It is regenerated whenever its task is written; a handwritten line there is never touched, and two meta lines leave both alone. Older blocks gain one on their next update.
- **The content region** holds the description (Markdown); managed delimiters inside it are rejected.
- **The comment projection** is derived from the journal for tasks in member documents only. Inline todos, earlier task notes and journal tasks keep their comments in the journal and are never rewritten. After `评论：` each comment is `- @login · YYYY-MM-DD HH:mm：text`, in creation order, with replies indented two spaces per level and further lines indented under their item; text that starts with block syntax begins on the next line. Deleted comments are omitted; one stays as `- （已删除）` only while live replies hang below it. `<!--` and `^orbit-<uuid>` anchors in comment text are escaped, and a dangling code fence is closed. Labels are fixed Chinese and times fixed to UTC+08:00, so every device writes identical bytes. The begin marker stores the projection's SHA-256: if the text was edited by hand, projection for that task stops with an error until it is reviewed; conflicted comments also stop it. A task comment write projects immediately (a failure becomes an Identity status-bar issue, never a reason to repost); every journal refresh then re-projects only tasks whose comments or note changed, for members allowed to edit them, isolates failures per task and retries on the next refresh, with no popups.

Filing rules:

- `createTask` / `task.create` file a task in the first assignee's document, otherwise the actor's. Filing for another member first creates that member's folders through Identity; the member must be known.
- Accepting a mention or request (`promote` / `task.accept`) files the task with the accepting member when they are an assignee, otherwise with the first assignee (or the actor). It stores `sourceId`, `sourceBlock`, `note` (the source path) and `sourceHeading` (the source heading's link text, at most 1,024 characters) and copies the mention block into the content region; the source stays byte-identical. Accepting is idempotent per mention, but two members accepting the same mention on different devices before syncing produce one task ID in two documents, which blocks the index as a duplicate until resolved.
- A new subtask without assignees whose parent lives in a member document is filed in the parent's document.

Missing, duplicated, overlapping or malformed anchors/delimiters stop writes instead of regenerating handwritten content. New tasks do not create another per-task note or a second journal-only store.

### Earlier task notes, Bases and Tasks

Earlier `Agent/collaboration/tasks/<uuid>.md` notes remain readable/editable with their original format. Important legacy note properties:

```yaml
orbit_kind: task
orbit_id: <uuid>
orbit_author: alice
orbit_title: Prepare the release
orbit_assignees: [alice, bob]
orbit_status: todo
orbit_priority: none
orbit_due: ""
orbit_project: ""
orbit_cycle: ""
orbit_labels: []
orbit_description: ""
orbit_related_note: ""
orbit_decision: ""
orbit_blocked_by: []
orbit_rank: 1024
orbit_archived: false
```

Both managed task blocks and earlier single-task notes require a matching `^orbit-<orbit_id>` primary checkbox. Additional checklists do not replace it. A missing or duplicate primary anchor requires repair, not a guessed substitute. Earlier note frontmatter can include optional `orbit_permission` and `orbit_editors`; managed block metadata uses `permission` and `editors`.

The generated `tasks.base` has a stock table and an optional `orbit-board` view. Registration is feature-detected; no unsupported Bases setter/property-type API is used. The view edits canonical notes through the shared service, respects Base-filtered paths, reacquires entries on query updates and listens for workspace/provider changes. It displays at most 500 matching notes. Individual managed task blocks/inline checkboxes are **not** separate native Bases rows. A member task document can contain many tasks but is still one native note; Board is the task-level interface.

After an observed baseline, a one-sided change to a task note's completion property or checkbox is reconciled. Incompatible simultaneous changes block writes. External changes are recorded as observations with `actor:null`, not attributed to the current observer. An initial inconsistent note is not silently resolved.

The optional Tasks API is reacquired from `app.plugins.plugins["obsidian-tasks-plugin"].apiV1`. Native checkbox completion uses `executeToggleTaskDoneCommand(line,path)` when available, preserving its recurrence/settings behavior. Repeated tasks receive distinct stable IDs; the completed original retains its identity regardless of output order, including when an existing block link uses an ID marker. Multi-line recurring blocks require direct Tasks completion and anchor review; the line API cannot establish ownership of continuation text. Without this Tasks 7.2+ API, recurring completion is refused. Orbit has no independent recurrence engine and never guesses missing dates; a missing-deadline reminder is not scheduling. Board/Bases also refuse recurring task-note completion; use an inline Tasks todo instead of cloning a managed note identity. Complete inline tasks separately from unrelated title/member edits. Source order is authoritative for inline tasks; arbitrary rank reordering applies only to task notes and legacy tasks.

## Native Canvas snapshots

Board exports its filtered Tasks or Mentions & requests, not its Decisions tab, through the [JSON Canvas 1.0 format](https://jsoncanvas.org/spec/1.0/). The request accepts 1–200 unique current task/candidate IDs. Each export creates `Agent/collaboration/canvases/<uuid>.canvas`, never overwriting a manually arranged canvas.

Native file cards reference the canonical Markdown and an existing block anchor when present. Without an anchor, the file card shows the whole note. Export does not pin source IDs or edit task content. Legacy tasks use text captions; dependencies among selected items become arrows. Groups, captions and positions are snapshots, not writable task fields. Moving a card does not change status or assignment. Edit the linked Markdown through Obsidian or use Board for task operations, then export a fresh layout if needed. Enable the Canvas core plugin to view the result. No undocumented Canvas API or second task store is used.

## Journal kinds

Events use `{schema:1,id,entity,entityId,actor,at,parents,patch}`. UUID event files are immutable. Journal caps: 64 KiB per event, 10,000 distinct events, 1,000 per entity. Local writes serialize and refresh before append. Independent fields can converge; differing concurrent values retain explicit conflicts. Missing parents, corruption or unsupported fields block writes and preserve the last complete projection. There is no compaction or automatic Git operation.

`owner` is automatically assigned and immutable **in journal records**:

- `member`: current login ID, `{label}`. Self-registration, not authority.
- Legacy `task`: `{title,description,status,assignee,priority,labels,project,cycle,due,note,decisionId,blockedBy,rank,archived}`. Native sources use the compatible projection plus multiple `assignees`.
- `decision`: `{title,options:[{id,label}],mode,allowOther,eligible,quorum,closesAt,status,outcome,rationale,taskId}` plus **optional** `priority`, `permission`, `editors`. Missing existing values mean `none`, `team`, `[]`; old events need not be rewritten. Status is `draft`, `open` or `closed`. Definition fields remain immutable even for a saved draft: revise by creating a new proposal. Priority is mutable metadata, **not a definition field**, but only the owner changes it. Only the owner opens/closes/reopens, records an outcome or changes the task link; permission settings never widen these rights.
- `ballot`: ID `<decision UUID>--<login>`, `{decisionId,choices,otherText,withdrawn}`. Own complete ballot only; Other requires its own text. Eligibility, open state and deadline are checked at append. Invalid/conflicted/withdrawn ballots are excluded.
- `comment`: `{taskId,text,deleted}` plus **optional** `decisionId`, `parentId`, `documentId`, `anchor`, `resolved`. Absent values default to `""`, `""`, `""`, `null`, `false`, respectively. Legacy task comments remain valid. A task comment has its task ID and no decision ID; a decision comment uses `taskId: ""` and its `decisionId`. Exactly one of `taskId`, `decisionId`, `documentId` must be selected. Document roots have `documentId === id`, an anchor and no parent; document replies have the root's `documentId`, a same-topic parent and no anchor. Only roots may set `resolved`; only their owner resolves/reopens, and resolved ancestors reject new replies. A nonempty `parentId` must reference a comment in that same topic; missing/cross-topic parents and cycles must fail closed. Topic and parent identity cannot be reparented by editing text. Only the author edits/soft-deletes a comment; all history and replies remain.
- `reaction`: ID `<comment UUID>--<login>`, `{commentId,value}` plus managed `owner`. `commentId` is immutable; `value` is exactly `like`, `dislike` or `neutral` (withdrawal). Only that actor may append/update/resolve the record; it never mutates the comment or another member's reaction. Concurrent first roots for the same comment/member are retained: identical values converge, differing values conflict. Counts exclude conflicts/invalid records and count each member once, never duplicate events or mirrored records. Reaction writes require their own current `expectedHeads`, including `[]` for creation, plus comment/topic/source guards through CommentsService. A deleted/conflicted/missing comment or unavailable topic cannot receive reactions. Neutral and conflicted records stay in history but do not contribute Like/Dislike counts. Reactions do not cast ballots, resolve threads, acknowledge notifications or change tasks.
- `view`: `{name,filters:{assignee,status,priority,label,project,cycle,query},groupBy,sortBy}`. Owner edits. `@me` is reader-relative; `@unassigned` is supported.

Statuses: `backlog`, `todo`, `in-progress`, `in-review`, `done`, `canceled`. Priorities for tasks, decisions and documents: `none`, `low`, `medium`, `high`, `urgent`. Native dependencies and decision links are checked before API writes.

Tasks and decisions support optional `permission: team|participants|owner` and `editors: <login[]>`, and documents the matching `orbit_permission` / `orbit_editors` ([document policy](#document-priority-and-permission)); absent values preserve existing `team` behavior. The owner may edit and change permission/editor policy (`canChangePolicy`); `participants` includes assigned/eligible members and explicit editors, while `owner` is owner-only. These are **local UI/API collaboration guards, not repository ACLs or authentication**. They do not make saved decision definitions mutable, authorize another actor's ballot/comment edits or grant non-owner lifecycle/priority/outcome changes.

Tally output is `{counts,voters,quorumMet,ballots:[{actor,choices,otherText}],excluded,closed}`. Multiple choices count selections, quorum counts people. Outcomes and task changes are never inferred from a majority. Local clocks and offline state are not a global closing authority: sync and review before formal conclusions.

### Inline discussions

Board presents four core task lists plus auxiliary states, mention rows, grouped decisions and Posts threads. Every thread is rendered by **`renderDiscussion(parent, options)`** (`discussion.js`), which only the Orbit Comments bundle contains. Board and Decisions provide the host elements and call it through the Comments API (`app.plugins.plugins["orbit-comments"].api`, version 1), which offers `renderDiscussion(parent, options)` and `openDiscussion(options)` with the options and return values below, and `topics(filters)` for Board's Posts.

- Board and Decisions reacquire that API for every render. If it is missing, `version !== 1` or it has no `renderDiscussion`, task cards, mention rows and decision rows (Board) and decision blocks in notes show no comment control, and Board's task details, Board's Posts tab and the decision dialog show one muted line: "Enable Orbit Comments to read and write comments." Board's and Decisions' `openDiscussion` throw the same message.
- On `orbit-comments:ready` and `orbit-comments:unload` they dispose the threads they hold and render again. Unsent drafts live in Board's and Decisions' own Maps and survive. An API object seen at `orbit-comments:unload` is never used again; a re-enabled Comments provides a new one.

`renderDiscussion` renders a toggle (comment icon with count) and a section in normal document flow **directly under the card**: the thread, then one composer. There is no portalled, floating or centered comment panel.

- Options: `app`; `owner` (a loaded lifecycle Component); `topicKind` (`task`, `decision`, `document`; `mention` and `request` are task topics); `topicId`; `sourcePath`; `drafts` (an in-memory Map); `notify`; `initiallyOpen` (default `false`); `showComposer` (default `true`; `false` keeps the root composer hidden until **Write a comment**, a reply or an existing draft); `maxVisible` (default `0`, all; otherwise the latest N root threads, with a **Show all {count} comments** control that reveals the whole thread, `count` being every comment in it; a thread being replied to or edited is never hidden); `placeholder`; `onToggle(open)` (called after the section opens or folds, including Escape in the composer; a host that frames the thread, such as a margin note, follows it); legacy `onOpen` (a navigation hand-off instead of opening in place). `anchor` is ignored.
- The returned idempotent cleanup must run when the view is removed. It exposes `toggle` (movable; carries `has-draft` and `aria-expanded`), `root`, `refresh()` (re-render, restoring lost focus), `open({focus = true, scroll = false, reply})`, `close()`, `reply(commentId)`, `focus()` and the getters `isOpen`, `count`, `editing` and `composing`. `panel` is a frozen no-op shim for former callers.
- The toggle opens and collapses the section and keeps the unsent draft. One composer moves under the comment being replied to. Replies are flat rows indented by `--discussion-depth` (capped at 4; deeper replies show "↳ alias"). Each row shows avatar, alias in the member color, relative time and an edited marker; reply, edit and delete (own), resolve/reopen (root author) and Like/Dislike act on hover or focus. The thread is not rebuilt while a member replies or edits.
- Hosts that re-render should defer while `composing` is true (IME input such as Chinese) and may move a connected host with `moveNode(parent, node, before)` (`comment-panel.js`, using `Element.moveBefore` when available) to keep focus and composition; `reveal(el)` opens collapsed `<details>` ancestors. The transitional `anchoredPanel` and `panelLayout` exports remain only because existing tests still use them; no discussion opens through them.

**`openDiscussion({app, owner, topicKind, topicId, sourcePath, drafts, anchor?, container?, focus = true})`** resolves in order: (1) an already rendered, live discussion for the topic, inside `anchor` first, then in any open window, which it opens and scrolls to, returning a collapse function; (2) otherwise a new inline section inside `container` or the `anchor` element (never inside a `.cm-editor`), owned by a child Component of `owner`, returning a dispose function; (3) otherwise it throws "Show this topic on the Board or in its note to discuss it." (translated). The returned function carries `root`, the section's root element, so a host can tell when the section is gone. Opening on explicit action may focus the composer; selection alone never does.

The composer and the edit form use **`createLiveEditor(app, parent, {value, placeholder, sourcePath, owner, onChange, onSubmit, onEscape, className, inputClass, previewClass, rows, native})`** (`live-editor.js`). It embeds Obsidian's own Markdown editor in Live Preview, feature-detected through the Markdown embed's editor class and cached per app; `@codemirror/*` stays a lazily required host external. `Mod+Enter` submits and `Escape` cancels, both ignored during IME composition, and a scope shadows the global hotkeys while it has focus. Its owner stub has no `file`, so file commands never target the source note. The stub carries `orbitLiveEditor: true` and becomes `app.workspace.activeEditor` on focus and while typing, until the editor is destroyed. Identity's `@` completion accepts a file-less trigger only from that active composer's editor, and applies the hidden, private and archive checks to its `sourcePath` when one is set. Without that editor class the fallback is an auto-growing textarea with a live `MarkdownRenderer` preview (first render immediately, then a 150 ms debounce; stale renders are discarded). It returns `{el, native, input, preview, focus(), getValue(), setValue(text), refreshPreview(), layout(), hasFocus(), composing, destroy()}`. The text-area fallback has no `@` completion.

Replies use existing journal comments; there is no separate comment store. Drafts survive refresh and collapse only within their owning in-memory lifetime, not plugin reload. Saved comments and fallback previews render with host `MarkdownRenderer.render(app,text,stagingElement,sourcePath,component)`. Each generation uses a separate Component/target; only the latest awaited completion is published. Superseded and closed renders unload resources, and stale completion/errors cannot replace current text. No raw HTML insertion is used. Ordinary cards omit raw IDs/hashes; explicit reference copying is still supported. When the identity, topic or reply target changes under a non-empty draft, a short notice with **Review latest topic (keep draft)** appears and posting waits until that explicit review; errors stay inline under the composer.

## Local reminder service

Identity instantiates **ReminderService**; it is not a remote delivery service or another shared journal kind. It exposes a local in-app inbox via **Show my reminders**, a persistent **Orbit reminders: …** status count and new-item status hints, with **no automatic reminder Notice popups**. When Orbit Notify API v1 is enabled, **Show my reminders** and the status count open Notify's inbox instead of Identity's modal. Identity's local `data.json` setting **`remindersEnabled: true`** is the default. It controls new-item status hints and their local `shown` receipt recording. Turning it off leaves the inbox and pending count available, does not disable explicit local acknowledgement and changes no shared task/decision state. Explicit-action error/validation Notices remain separate.

Evaluation uses **only the current actor** and records available on this device. It is scheduled on workspace/journal/identity/comment-location changes, on front matter changes of pages that carry `orbit_reviewers`, and every minute, not by a network transport. Other members see their own reminders only after external sync brings shared records to their device and they run Obsidian/Identity. Missing identity produces no recipient list. Blocking workspace/journal/settings diagnostics stop reminder reads; conflicted records are not used as evidence.

Reminder rules:

- Active, non-archived, non-done/non-canceled tasks explicitly assigned to the actor produce an assignment reminder, a missing-deadline confirmation, or a deadline reminder as applicable. Explicit mention/request candidates produce mention/decision-request reminders without accepting a task. Inherited paragraph candidates do not each repeat a whole-document assignment.
- Assigned tasks without a due date request **deadline confirmation**; no deadline is fabricated or written.
- **Due soon** covers dates through **today + 3 local calendar days**; **overdue** means before today. Applicable deadline reminder IDs include the local date and renew daily, not on every poll.
- An assigned, non-archived whole-document record with **`status: review`** requests document review even when execution is done/canceled. This does not change editorial or execution state.
- Open eligible decisions without a valid active own ballot request participation (empty eligibility means all locally identified actors). Drafts remind their owner to act. An expired open decision reminds its owner to review, daily, and does not close or conclude itself.
- Another person's non-deleted, conflict-free task/decision/document comment explicitly mentioning the actor produces a comment-mention reminder when its topic is available and conflict-free. Document/range topics additionally require the comment service's (Orbit Comments) validated, live, allowed source binding and an unresolved, conflict-free root. Without that service/binding, those reminders are omitted; reminder evaluation never reattaches a source or infers a source edit. Login/unambiguous-alias parsing is deterministic, and a broadcast mention (`@all`) reminds every member except the comment's owner.
- **Agent page reviews.** An allowed, non-archived page whose front matter has `origin: agent`, `status: review` and an `orbit_reviewers` list naming the actor produces one `page` reminder, "Agent page waits for your review". Only cached front matter is read, from pages the last workspace scan allowed, and each match is rechecked against the scope, the archive rule and the live file. The reminder disappears when `status: review` is removed. A page that also assigns the actor through `orbit_assignees` shows this review row instead of "Document review pending".

Reminder IDs are stable per subject: one per task assignment (`[task, "assignment"]`, covering "Assigned to you", "Deadline needs confirmation", "Mentioned or assigned" and "Decision requested"), one per document review, one per open decision vote, one per owner draft, one per comment for comment mentions, and one per page for review requests. Status, due-date and co-assignee changes therefore never create a new reminder. "Due soon", "Overdue" and the expired-decision reminder keep their daily keys. Upgrading changed reminder IDs once, so items acknowledged before the upgrade can show once more.

`reminders.list` returns an array of `{id,kind,targetId,reason,title,sourcePath,due,acknowledged,category}` for the current actor. `category` is `assignment`, `mention-candidate`, `decision-request-candidate`, `deadline`, `document-review`, `vote`, `draft`, `expired`, `comment-mention` or `page-review`. Comment-mention rows additionally carry `sender` (the known comment owner) and `commentId`; a source-observation actor is never treated as the sender. `reminders.open` accepts a current list `id`, rechecks it and opens its comment thread inline (through `comments.open`) when `commentId` exists and Orbit Comments provides the service, otherwise its topic: without Orbit Comments, a comment-mention reminder opens its task or decision. `kind` is `task`, `decision`, `document` or `page`; document/range comment mentions use `document` with the root-comment ID as `targetId`, while whole-document task/review reminders remain `task`. A `page` row has the page path as `targetId` and `sourcePath`, its file name as `title` and `due: ""`. `id` is a derived SHA-256 reminder key, **not a task UUID**. The list includes locally acknowledged entries that are still applicable; the modal shows only pending entries, at most 200 at a time. Opening a `task` uses Board's `openTask(targetId)`, a `decision` uses Decisions' `openDecision(targetId)`, a `document` uses the `orbit-comments` API's `open({topicId: targetId})`, and a `page` opens the page; the matching plugin API must be available. Actor/scope invalidation and diagnostic errors immediately clear and re-render visible inboxes so stale actor content does not remain.

`reminders.ack` requires an **`id` from a fresh reminder list** and returns `{id,acknowledged:true,deviceLocal:true}`. Changed/disappeared reminders fail rather than acknowledging another revision. Acknowledgement is not task acceptance/completion, editorial review approval, a ballot, a decision outcome or proof of delivery to another member. Changed records and daily deadline keys can create new reminders.

Receipts are stored at **`<config>/plugins/orbit-identity/reminders.json`** as `{schema:1,shown:{<reminder-id>:<timestamp>},acknowledged:{<reminder-id>:<timestamp>}}`. They contain local new-item status-hint (`shown`) and explicit acknowledgement timestamps, not proof of reading an inbox item, shared state or a cross-device read ledger. On save, each map retains receipts less than 90 days old, capped at 10,000 entries. Invalid receipts must be preserved and reviewed, not silently overwritten. Keep this file out of Git/sync; removing it can show reminders again.

**No push, email or offline remote delivery is implemented. Multi-device delivery/acceptance is unverified.** A local status hint or receipt is not evidence that another member or device received anything. Reminders never infer dates, statuses, votes or outcomes.

## Notifications and Git activity

Optional Orbit Notify (`app.plugins.plugins["orbit-notify"].api`, version 1) merges four sources into one pipeline: the Git activity feed, Identity's reminders, agent page reviews (reminder kind `page`) and agent notices (`notify.review`). The [notifications design](../../docs/orbit-notifications-design.md) explains the reasoning and the edge cases; this section is normative. The API exposes `open()`, async `query()` (the current actor's reminder rows), `snooze(id, milliseconds)` (one minute–30 days), `refresh()` and `request(json)` ([agent operations](#agent-querywrite-interface)). Banners use pi-notify's canonical `shared/notification.js`, generated into `native-notification.js` by the shared builder with byte-equality checking; the installed bundle needs no Python or shell command.

Each refresh cycle runs the feed first, then reads `reminders.list`, then decides banners. One cycle runs at a time. Triggers: a HEAD change (polled every 2 seconds), layout ready, window focus, `orbit-collab:changed`, `orbit-workspace:changed`, `orbit-identity:changed` and `orbit-comments:changed` (1-second debounce), front matter changes of pages that carry `orbit_reviewers`, and a 60-second fallback. **Refresh** in the inbox also forces the feed past its backoff. Notify triggers `orbit-notify:changed` when its own state changes.

### Git activity feed

`git-history.js` and `activity.js` read the vault's Git history for Notify. They never write to Git and never fetch.

- **Commands.** `new GitHistory({root, gitPath = "git", timeout = 15000, maxBlob = 1048576})` runs only `git -C <root> -c core.quotepath=off` with `rev-parse`, `cat-file`, `merge-base`, `log`, `diff` or `blame`, through an argument array (no shell), with `windowsHide`, the timeout and a bounded `maxBuffer`. The environment sets `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `GIT_NO_LAZY_FETCH=1` and `LANG=C`, and drops inherited `GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES` and `GIT_NAMESPACE`. Revisions must be full hex SHAs or `HEAD`; paths follow `--` or `<sha>:`, and empty, `.` and `..` segments, a leading `/`, NUL, CR and LF are refused. `log` and `diff` use NUL-separated output parsed by position, so no path byte can pose as a header.
- **Methods.** `available()` (the root is the top level of a work tree with at least one commit), `head()`, `exists(sha)`, `isAncestor(a, b)` and `mergeBase(a, b)`. `log(base, head)` returns non-merge commits, oldest first, as `{sha, email, login, at, paths: [{status, path, oldPath}]}`; `login` is set only for GitHub noreply emails, and identities follow `.mailmap`, as blame does. `diff(base, head)` returns the net change as `{status: "A"|"M"|"D"|"R"|"T", path, oldPath, oldMode, newMode, oldBlob, newBlob}`; a copy is an add. `ancestry(base, head)` is the parent chain from `base` (excluded) to `head`. `blobs(specs, {check})` reads `"<sha>:<path>"` specs through one `cat-file --batch` process and returns `{text}`, `{missing: true}` or `{tooLarge: true, size}`; with `check`, `{present: true, size}` or `{missing: true}`. `blame(rev, path, lines)` returns `Map(line -> {sha, email, login})`. After `dispose()`, calls reject with `code: "ORBIT_GIT_DISPOSED"`.
- **Binary.** `gitBinary(app)` uses Obsidian Git's `gitPath` (device-local storage first, then its `data.json`) only when it names `git` or `git.exe`, as a bare name or an absolute path outside the vault; otherwise `"git"`. It never throws, so a synced setting cannot make Notify run a file stored in the vault.
- **Watching.** `watchHead({root, interval = 2000, onChange})` polls the stat signatures of `HEAD`, the ref it names, `packed-refs` and `reftable/tables.list`, plus the content of `HEAD` and that ref. It supports `.git` files and worktrees, swallows errors and returns `stop()`.

**Cursor and batches.** Per device and actor, Notify stores a `cursor`: the last HEAD whose changes it fully analyzed. `planBatch({git, cursor})` returns `baseline` when there is no cursor (the cursor is set to HEAD quietly), `none` when there is no HEAD, HEAD equals the cursor or HEAD is its ancestor, `rewritten` when the cursor is malformed, missing or shares no history with HEAD (one visible inbox notice names the gap, then the cursor moves to HEAD), and otherwise `analyze` from `merge-base(cursor, head)` to `head` as one net change. Rows, receipts and the new cursor are saved together, so a crash replays the batch and stable row IDs keep the replay silent. A batch over 2,000 relevant paths or 30 seconds is split at commits of its ancestry chain; each part is a true net change saved separately, the cursor never passes an unanalyzed commit, and a single commit is analyzed whatever its size. A failure keeps the cursor and retries after 5 s, 30 s, 2 min and then every 5 min; the third failure in a row adds one inbox notice. The feed never rebaselines silently.

**Inputs.** `analyzeBatch({git, actor, members, base, head, allowed, parseYaml, journal, locate, limits})` reads no path before its checks pass. It skips paths that only the actor's own commits or only merge commits touched; Markdown outside Identity's current scope (`allowedSource`), archived, hidden, private and Orbit store paths (`Agent/collaboration/`); and Orbit-managed member pages, by path and, after reading, by `orbit_kind: personal-tasks|personal-board`. From the store it reads only new `Agent/collaboration/events/<uuid>.json` files. An event whose legacy copy `.orbit-collab/events/<uuid>.json` already existed at `base` is a mirror, not new; only that copy's existence is checked. A rename is analyzed only when both names are visible, and an edited move into or out of a place the reader cannot see produces nothing. Page versions are read at most 1 MiB each; a larger version or an invalid event becomes a notice. Event files are checked with the journal's envelope and field rules before use.

**Classification.** Rows contain no note or comment text:

| `kind` | `reason` | Meaning |
| --- | --- | --- |
| `mention` | `mention` | A line another member wrote gained a direct mention of the reader (login or unique alias). The count of the reader's mentions in the body must rise, so typo fixes, moves and cut and paste within a batch produce nothing. |
| `mention` | `mention-all` | The line reaches the reader only through `@all`, `@所有人` or `@everyone`. |
| `mention` | `decision-request` | The mention line also has `#decision`, `#decision-needed`, `#决策` or `#待决策` outside inline code; `request: true`. |
| `assignment` | `assigned-page` | Front matter `orbit_assignees` gained the reader (`all` expands to every member). |
| `edit` | `edited-your-text` | Another member replaced or deleted lines the reader wrote (blamed at `base`). A pure deletion counts only when the reader did not touch the path in the batch; a deleted page gives `line: 0`. |
| `edit` | `edited-your-page` | The page's `Author` or `orbit_owner` includes the reader, and another member added or replaced lines. |
| `summary` | `bulk-change` | One sender changed more than 20 relevant pages in the batch: one row with `count` pages replaces that sender's `edit` rows. Mention and assignment rows always stay separate. |
| `comment` | `comment-mention`, `comment-mention-all` | A new comment, or an edit that adds the mention to a comment none of whose earlier versions had it, names the reader (`-all`: only through a broadcast). One row per comment. |
| `comment` | `replied-to-you` | The parent comment is the reader's. |
| `comment` | `commented-your-text` | A range thread root on lines the reader wrote (resolved and blamed at `head`); `line` is the first anchored line. |
| `comment` | `commented-your-document` | A whole-document root, or a range root on lines that others wrote, on a page whose `Author` or `orbit_owner` includes the reader. |
| `comment` | `commented-your-task`, `commented-your-decision` | A comment on a task assigned to or owned by the reader, or on a decision the reader owns. |
| `comment` | `replied-in-thread` | The thread root is the reader's, or the reader commented earlier on the same topic. |
| `decision` | `decision-result` | The owner's step into "closed with an outcome"; the reader is eligible (an empty list means everyone) or has a ballot. |
| `notice` | `file-too-large`, `event-unreadable`, `git-failed`, `history-rewritten`, `feed-unavailable` | Something could not be analyzed; the notice reaches the inbox without a banner. |

Each journal event yields at most one row, with the first matching relation in the order of the table. Ballots, reactions, member cards and legacy task events produce no activity. Whitespace-only hunks and hunks that only add or remove Orbit markers (`^orbit-…`, `orbit-id`, `orbit-container-id`, `orbit-status`) produce no edit rows. The sender is the blame or commit author login, or the event `actor`; an email that is not a GitHub noreply address is an unknown sender, shown as "Someone", and a page with `origin: agent` shows its sender as "<alias> (Agent)". The reader's own commits never produce activity for the reader.

Row IDs are `rowId(actor, ...parts)`, the SHA-256 of `JSON.stringify([actor, ...parts])`. Mentions use the path, the normalized line and the occurrence index; edits the path, the sender and the batch head; assignments the path and the head; comments the event ID; comment mentions the comment ID; decision results the decision and event IDs; summaries the sender and the head. Groups decide folding: `doc:<path>:<sender>` (mention, edit, assignment), `doc:*:<sender>` (bulk summary), `thread:<topicKind>:<topicId>:<sender>` (comments; the root comment ID for document threads), `decision:<id>`, `review:<path>` (page reviews and the agent notices that name the page) and `agent:<id>`.

### Delivery and banners

Every inbox row and reminder has a SHA-256 `id`; a device-local receipt per `id` (`baseline`, `pending`, `submitted`, `folded`, `snoozed` or `failed`) makes replays, restarts and repeated syncs silent.

- **First use.** The first activation per actor sets the cursor to HEAD and records current reminders as `baseline`, without banners. Work that arrives while Obsidian is closed is analyzed as one catch-up batch at the next start.
- **Folding.** A new row whose group had a banner within its fold window (`foldMinutes`, default 30, range 5–240; `threadFoldMinutes`, default 5, for `thread:` groups) updates that inbox row's count and time instead of raising a banner. Rows of one group in the same batch merge the same way, and the merged row shows the most specific reason.
- **One banner per cycle.** All bannerable rows of one cycle form one native banner. Its title is always `Orbit`. The body names the sender and the action, for example "@bob mentioned you"; several rows read "{count} new updates · {first}". Previews (off by default) add the page or topic title. Clicking a one-row banner opens that row; a grouped banner opens the inbox. Identity, provider and item availability are rechecked before delivery and before navigation.
- **Suppression.** While the feed is healthy, `mention-candidate`, `decision-request-candidate` and `comment-mention` reminders get no banner, because the feed announces the same events with a sender; candidates on pages the feed never reads (the Orbit store and member task pages) keep their banners. An `assignment` reminder for a page that had a `doc:<path>:*` banner within the fold window, a page review whose `review:<path>` group had a banner within the window, and kinds switched off in `kinds` get no banner either; they stay in the inbox. An expired snooze always fires.
- **Healthy feed.** Git answered, a cursor exists and the last run succeeded. For 2 minutes after a run that only set or reset the cursor (an actor's first activation, or rewritten history), the feed reports itself not healthy, so mention reminders still banner; a change that arrives in that window can produce two banners. A restart with an existing cursor has no such window. Without a healthy feed (Git missing or failing), reminders banner as before.
- **Page review grace.** When Notify first sees a `page` reminder, it waits 2 minutes. A `notify.review` for that page within the window carries the one banner, and the page reminder folds. Without it, the page reminder banners once the window ends. A long task that sends `notify.review` later gets a second banner, because "task finished" is a separate event.
- **Kinds.** `kinds` holds one switch each for `mention` (mention and assignment rows, mention-candidate and decision-request-candidate reminders), `comment` (comment rows and comment-mention reminders), `edit` (edit and bulk-summary rows), `decision` (decision results), `review` (page reviews) and `agent` (agent notices). Other reminders (assignments, deadlines, document reviews, votes, drafts, expired decisions) have no switch.
- **Reservation.** Receipts are saved as `submitted` before the public Web Notification constructor runs. This is at-most-once reservation, not exactly-once visible delivery: a crash in between can lose a banner, not the inbox row. An immediate failure marks the receipts `failed` and restores the fold times; **Retry failed banners** returns them to pending. An asynchronous OS failure after submission is a visible diagnostic, not proof of receipt. Permission requests need an explicit UI action; there is no centered dialog or shell fallback, and macOS/Windows control placement, visibility, sound and Focus. There is no transport, server or delivery while Obsidian is closed.

### Inbox, storage and privacy

The inbox view (`orbit-notify-inbox`, right sidebar) shows the actor, the permission state (with **Enable system notifications** when not granted), the Git activity status, **Refresh**, and **Retry failed banners** when receipts failed. *Activity* lists inbox rows newest first, at most 200 shown, each with an unread marker, sender chip, action, live title, relative time and `×count`, plus **Open item** and **Mark read**, and **Mark all read** for the section. *To do* lists unacknowledged reminders, at most 200 shown, with **Open item**, **Acknowledge**, **Remind in 1 hour** and **Remind tomorrow**. Opening an activity row goes to the page line, the comment (`api.comments.open`), the decision, or an agent row's first path, decision or task, and marks the row read. Labels follow Identity's language.

Storage is `<config>/plugins/orbit-notify/data.json`, schema 2, validated strictly (unknown keys fail closed):

```js
{ schema: 2, enabled: true, previews: false, foldMinutes: 30, threadFoldMinutes: 5,
  kinds: { mention: true, comment: true, edit: true, decision: true, review: true, agent: true },
  actors: { "<login>": { receipts: { "<id>": { status, at, until } }, folds: { "<group>": ms },
                         cursor: { head, at } | null, inbox: [rows], rebaseline } } }
```

Inbox rows hold kinds, reason codes, logins, paths, line numbers, record IDs, commit SHAs, counts and times, never comment text, quotations or titles; titles render from the live vault and records. The only text is an agent notice `summary` (at most 200 characters, written by the agent). Schema 1 migrates on load: receipts are kept and current reminders are rebaselined quietly at the next refresh, so the upgrade sends no banners. Receipts that no listed reminder or inbox row references expire after 180 days. At 20,000 receipts across actors, writes stop with an error rather than pruning deduplication history. The inbox keeps at most 500 rows per actor; the oldest rows that already had their banner leave first. Keep the file device-local and out of Git; Identity owns acknowledgement separately in `reminders.json`.

The feed reads content only from allowed pages and new event files. Because `blame` follows renames, the author of a line can come from the history of an earlier path that is no longer visible; only that authorship is learned, never the earlier path's content. Git authorship is not authentication: a forged author email can impersonate a sender, as in the rest of the suite. See [Orbit Notify](../orbit-notify/README.md) for platform and verification limits.

## Document comments and consumer API

Orbit Comments owns `CommentsService` (version 1) and every comment UI. Identity keeps one provider slot and hosts the service:

- `api.registerCommentsProvider(factory)` calls `factory(identityPlugin)`; the Identity plugin instance is the service host, the object that `new CommentsService(host)` receives. It accepts only a result with `version === 1` and every service method, disposes any previous provider, sets the new one as current, starts it and triggers `orbit-comments:changed` and `orbit-collab:changed`. An incompatible result is refused with "The comment provider is incompatible. Update the collaboration plugins together.", and the current provider is kept.
- The returned `unregister()` disposes and clears the provider only while that registration is still current, then triggers the same two events; a stale or repeated call does nothing. Identity disposes the provider when it unloads. `dispose()` also releases the service's own event listeners.
- Orbit Comments registers with `registerCommentsProvider(host => new CommentsService(host))` on load, on `orbit-identity:loaded`, on `orbit-identity:changed`, at layout ready and before its own API calls, whenever the live Identity API object differs from the one it registered with or `api.comments` is not its service. A refused registration is retried on the next event; an Identity without `registerCommentsProvider` is skipped. It unregisters on unload.
- `api.comments` is the current provider or `null`. While it is `null`, `api.list("comment")` and `api.get("comment", id)` still project the journal; document comment and reaction writes (`api.mutate`) and every `comment.*` request fail with "Enable Orbit Comments to use comments."; document sources are never proven, so the journal refuses document comment writes, and document comment-mention reminders are not produced.

The service shares the journal and the **existing** workspace scope. The scanner keeps an in-memory metadata entry for every allowed Markdown file, including plain prose; no separate broad document scope is introduced. New scopes already cover the safe vault; explicit existing scopes, exclusions, physical path checks and all scan limits stay unchanged. Document commenting/reattachment never writes source Markdown. Task/mention discussion pinning remains an explicit, separate behavior.

### Anchor identity and states

A document thread is identified by its immutable root-comment UUID, **not the source path**. Its root's owner may explicitly replace `anchor` with guarded reattachment; the prior anchor remains in history. Replies cannot replace an anchor or reparent themselves. The root anchor has exactly:

```js
{
  kind: 'document' | 'range',
  path: 'Notes/Example.md',             // safe original/captured locator
  documentKey: '',                      // or pre-existing orbit_document_id UUID
  documentHash: '<raw SHA-256>',
  textHash: '<BOM-stripped LF text SHA-256>',
  from: 0, to: 0,                       // zero-based UTF-16 offsets, half-open
  quote: '', prefix: '', suffix: ''
}
```

Whole-document anchors use zero offsets and empty quotation/context. Range quotations are nonblank and at most 4,000 UTF-16 code units; prefix/suffix are at most 64 each. The normalized hash proves exact captured offsets. After drift, only one exact quotation with exact context attaches; no quote/context match is `detached`, multiple quotation matches are `ambiguous`. There is no fuzzy or nearest-occurrence guess. The Reading **Comment on this passage** action appears while its section is hovered or focused (always on devices without hover) and captures the saved source section from `getSectionInfo`. Reading sub-selection is accepted only when the entire rendered section's concatenated non-control text equals its saved source section, with proven text-node boundaries; transformed Markdown/math/embeds or ambiguous DOM boundaries refuse capture and direct the user to source mode. It never searches a selected phrase elsewhere or fabricates offsets.

The Comments adapter registers a CM6 `ViewPlugin` through host `registerEditorExtension`, leaving `@codemirror/view` and `@codemirror/state` as host externals. Selection updates, pointer/mouse and keyboard (including Shift+arrows) reveal a no-focus-stealing action by the selection rect. Capture retains the original editor, file, path, raw text and normalized UTF-16 offsets before toolbar focus. If the editor holds unsaved text, Comments first saves the note (`view.save()`) and rescans (`refresh({scan:true})`), rechecking file identity, path, editor text, provider and actor after each await; any change rejects the capture, and a saved file that still differs fails with "Save the source before capturing a comment." A visible margin takes the capture as a draft note ([margin notes](#margin-notes)); otherwise the sidebar compose section does. Suggested hotkey: `Mod+Shift+M`, configurable in Obsidian Hotkeys. Multiple disjoint selections are refused. Attached unresolved ranges use the member color `personColor(login)`, shared with Identity avatars and mention pills, with one lane per distinct active author/thread, including reply authors. A partition at each range endpoint combines all overlapping lanes in one CM decoration; Reading overlays require exact section mapping. Excluded, stale, detached/ambiguous and resolved ranges have no marks. Marks are view-only, not source writes. A whole-document thread has no range underline. While a member types unsaved text, underlines and margin notes follow the last proven ranges mapped through each edit (`mapPos`) and drop ranges that collapse; a pending thread keeps its last proven range until the service rechecks it. This mapping is display only: capture and writes keep their source-hash guards. Components remove toolbar listeners, overlays, CM instances and renderer resources on teardown.

Within one session, a binding follows only the **same TFile object**, through allowed renames and edits; it never transfers to a replacement file at the old path. After a reload or on another device, a document thread binds to the page with its unique existing `orbit_document_id` when the anchor has one (duplicates are ambiguous), otherwise to the page at its captured path, even after that page changed. This binds the page only: a range still attaches solely to its unique exact quotation with exact context, otherwise it is `detached` or `ambiguous`, never guessed. A rename that this device did not observe (offline or on another device) can therefore require explicit owner reattachment, unless the anchor has an `orbit_document_id`. Neither comment creation nor monitoring inserts identity markers into arbitrary Markdown. Source reads and final appends recheck scope/file/actor/editor/hash; this is not an atomic transaction with external filesystem/Git writes.

`location(rootId)` returns `{status, path?, documentHash?, from?, to?, line?}`. Status is `attached`, `detached`, `ambiguous` or `pending`. Only `attached` includes a proven range; a detached/ambiguous range may still have a proven document path. Opening such a source opens line zero, never a guessed range. Location is derived state, **not stored in a comment event**. A missing/unsafe document cannot be opened through this service.

### Margin notes

In Live Preview, Source mode and Reading view, Orbit Comments shows document threads as sticky notes in a margin rail beside the text: one note per unresolved thread that is attached or pending on that note (resolved ones too with **Show resolved**), whole-document threads first, then by anchor position. Detached and ambiguous threads get no note; the rail header counts them in "{count} need attention", which opens the sidebar list.

- **Placement.** The rail is the last child of the main editor's `scrollDOM` (never inside `contentDOM`; not for embeds, hover popovers, Canvas or comment composers) or of Reading view's `.markdown-preview-view`, so notes scroll with the text. Editor geometry is read only in CodeMirror's measure read phase (`lineBlockAt`, `documentTop`) and written in its write phase. A Reading note aligns with the rendered section that contains the anchor's start line, or with the exact text rectangle when the section's rendered text equals its source lines; a note whose section is not rendered stays hidden.
- **Layout.** `layoutNotes(items, {activeId, gap, top})` (`margin.js`) stacks notes by anchor without overlap. The active note stays at its anchor, earlier notes move up only while they overlap, and the whole group shifts down when it would cross the rail top.
- **Width modes.** *Wide*: the free space right of the text fits the margin plus 32 px. *Reserve*: otherwise, while the scroller is at least 640 px wide, the class `orbit-comments-reserve` and the variable `--orbit-comments-reserve` on the editor or preview root set `margin-inline-end` on its sizer. *Compact*: below 640 px only count markers show; a marker opens its thread in the sidebar, and entering compact moves an open draft into the sidebar composer with its text. A wide or reserve rail's header replaces the floating **Comments (count)** bubble.
- **Notes.** A collapsed note shows the root author (avatar, alias and `--orbit-person-hue`), the relative time, the root comment rendered as Markdown and LaTeX (clamped to four lines), a whole-document chip, the reply count, Like/Dislike totals and a resolved badge. Click or Enter expands it in place with `renderDiscussion(…, {topicKind: "document", initiallyOpen: true, showComposer: true, onToggle})`; Escape or the fold button collapses it, and its draft stays in the plugin's drafts Map until unload. Hovering a note highlights its underline and the reverse. Clicking an underline expands its note when the rail is visible, else opens the thread in the sidebar.
- **Draft notes.** With a visible rail, a capture opens a draft note at the selection with a short quotation (up to 160 code units, or "Whole document"), the live editor, **Post comment** (`Mod+Enter`) and **Cancel** (`Escape`). Posting uses the same guarded append as the sidebar (`expectedTopicHeads: []` and the raw `expectedSourceHash`), and the draft then becomes the new thread's expanded note. Cancel keeps the text for the next draft on that note until a post succeeds or the plugin unloads. Errors stay in the note.
- **Settings.** Device-local in `<config>/plugins/orbit-comments/data.json`: `margin` (default `true`), `marginWidth` (an integer from 220 to 400, default 280) and `showResolved` (default `false`). Each missing or invalid value falls back to its default, and unknown keys are dropped. Never share or sync this file.

Margin notes and underlines are Markdown UI, not Word comments or tracked changes.

### Service operations

Reacquire Identity per action and treat `api.comments === null` as Orbit Comments disabled; do not retain a provider across reloads. `api.comments` exposes:

| Method | Inputs and result |
| --- | --- |
| `documents()` | Safe in-memory `{path,documentHash,documentKey}[]`; no read of excluded files. |
| `refresh({scan:false})` | Recompute range locations; `scan:true` first scans the current shared scope. |
| `query({member?,text?,path?})` | Posts topics from `discussionTopics` for task/decision/document threads, including unavailable topics but not archived ones, in journal order ([fields](#posts-topics)). `@me` resolves to the actor and `@unassigned` matches topics without participants. Text/member filtering ignores deleted/conflicted bodies; member matching includes the owner, participants, authors and unambiguous mentions. |
| `capture({path,expectedHash,from:0,to:0})` | Validates saved source/editor/actor/scope and returns the complete anchor. `expectedHash` is the queried full raw source hash. No comment is saved. |
| `revision(topicKind,topicId)` | `{expectedTopicHeads, expectedSourceHash?}` from the current topic; document topic heads are root-comment heads. |
| `add({topicKind,topicId?,text,parentId?,anchor?,expectedTopicHeads?,expectedParentHeads?,expectedSourceHash?})` | Returns the new comment. New document root: omit `topicId`, supply `anchor` and its raw `expectedSourceHash`. Existing topic: supply `expectedTopicHeads`; native/document topics also require `expectedSourceHash`. Replies require current `expectedParentHeads`. Document replies default `parentId` to the root; task/decision empty parent creates a new root. Comments are limited to 10,000 characters and journal capacity. |
| `edit(id,{text?,deleted?},options)` | Own-comment only; returns the updated record. `options.expectedHeads` is mandatory, together with current topic revision above. `resolve:true` requires every supported conflicting field explicitly supplied. |
| `resolve(rootId,resolved,options)` | Own-root only, explicit boolean and current comment/topic/source revisions; never changes tasks/voting. |
| `reattach(rootId,anchor,{expectedHeads,expectedSourceHash})` | Own document-root only; capture the intended current source first. Thread ID/parents and history are unchanged. |
| `react(commentId,value,options)` | Append/update the actor's `<commentId>--<actor>` reaction. Require own-reaction `expectedHeads` (`[]` initially), `expectedCommentHeads`, current `expectedTopicHeads` and native/document `expectedSourceHash`. `resolve:true` deliberately replaces every conflicting value with `like`, `dislike` or `neutral`. Recheck actor/provider, comment/topic revisions, source identity/scope/permission/editor/hash before final append. Return the reaction record. |
| `reactions(commentId)` | Return `{like,dislike,own,excluded}`; `own` is `like`, `dislike` or `neutral`. Exclude invalid/conflicted records, deduplicate members. Neutral is not counted. |
| `open(commentId,{source:false,anchor?})` | A document thread opens inline in the Comments sidebar; a task/decision thread uses Board/Decisions `openDiscussion`, which opens it inline under the visible card or row (Decisions falls back to the decision dialog with its thread expanded). `source:true` opens a proven document/source when supported. No source is created. |
| `canWrite(topicKind,topicId)` | Current local permission/diagnostic availability; not a substitute for write revision guards. |
| `archived(topicKind,topicId)` | `true` for a document thread that is detached because its document moved into an archive (archived anchor path, archived bound file, or a recorded/`Archive/<batch>/<path>` move), and for a task topic whose record left the index through an archive move. Such threads are hidden from `query`, Posts and reminders; their journal entries are untouched. |

`api.mutate('comment',...)` routes document writes through these same guards: exact `expectedHeads`, raw `expectedSourceHash`, and for replies the root's `expectedTopicHeads` plus new replies' `expectedParentHeads`. Native/task/decision writes through the comments service guard topic/source revisions and deliberate pinning as well. Missing/stale/ambiguous source identity stops writes. Soft deletion retains replies/history. Source drift may leave a readable historical quote, not permission to select another paragraph.

`app.plugins.plugins['orbit-comments'].api`, version 1, is a new frozen object per plugin load. It provides `open({path?,topicId?,reveal?,focus?})`, `query(filters)` and `topics(filters)` (both equal to `api.comments.query`), thin `capture`, `add`, `edit`, `resolve`, `reattach`, `react` and `reactions` proxies, and `renderDiscussion(parent, options)` / `openDiscussion(options)` with the options and return values of `discussion.js` (`app` defaults to Obsidian's). Comments tracks every section and dispose function it returns, releases each one once it runs, and disposes the rest on unload. It triggers `orbit-comments:ready` once its provider is registered and layout is ready, and again after every re-registration. While unloading it removes its API first, triggers `orbit-comments:unload`, runs the remaining tracked cleanups, removes its margins and bubbles, and only then unregisters the provider. Consumers reacquire the API for each render and never render through an API seen at unload.

Path-only opening returns the right-sidebar view. Topic opening reveals the sidebar, resets a kind filter that would hide the thread, selects the thread, expands it inline and returns a collapse function; a runtime `anchor` is ignored and never changes the stored source anchor. The sidebar lists the current note's threads, or every thread with **All threads**, filtered by kind (**All threads**, **Document threads**, **Tasks and mentions**, **Decision threads**); task and decision threads link to Board's `openTask` (**Open in Board**) and Decisions' `openDecision` (**Open decision**). New document comments are written in a draft note in the margin when one is visible, otherwise in the sidebar's inline compose section, both with the same live editor. Board adds `api.openPosts({member?,text?})`; Posts reads the same journal through `topics`. Inline threads, margin notes, right-sidebar cards, source bubbles and underlines are Markdown UI, **not Word/.docx comments or tracked changes**. View-owned drafts survive refresh/collapse/filtering, not view close/plugin unload/restart. Provider changes retain drafts but invalidate captured writes until reviewed: the composer shows **Review latest topic (keep draft)**, which explicitly adopts the current actor/topic/parent/source revisions without submitting or clearing text; new document captures must be recaptured.

### Posts topics

`discussionTopics({tasks, decisions, comments, actor, members, location, archived?}, {member?, text?, path?})` (`comments.js`) returns one topic per commented task, mention, request, decision or document thread. The optional `archived(topicKind, id)` predicate (default: none) drops threads whose source moved into an archive:

| Field | Meaning |
| --- | --- |
| `kind` | `task`, `mention`, `request`, `decision` or `document` (mentions and requests are told apart by their source record's `nativeKind`) |
| `topicKind` | The comment topic, `task`, `decision` or `document`, as used by `renderDiscussion` and drafts |
| `id`, `record`, `comments`, `title`, `resolved` | Topic ID, its record (a document thread's root comment), all its comments, display title (`Unavailable topic` when missing) and the root's resolved state |
| `source`, `originalPath`, `path`, `headings` | Current source, captured path, the path to show, and the source record's heading breadcrumb (`source.headings`; empty for document threads) |
| `participants`, `authors`, `mentioned`, `people` | Assignees (or eligible voters and editors), comment authors, members mentioned in live comments or in the item's title/source text, and the union of all of them plus the owner |
| `commentCount`, `lastActivity`, `latest` | Live (non-deleted, conflict-free) comments, the ISO time of the newest comment event, and the newest live comment |
| `relevance`, `relevantTo` | Why the topic concerns `relevantTo` (the filtered member, else the actor): any of `author`, `owner`, `assignee`, `eligible`, `mentioned` |

Board's Posts tab reads topics from the Comments API's `topics({member, text})` (the provider's `query`, which already drops archived threads), groups them into Tasks, Mentions, Decisions and Documents sections, newest activity first, and renders each thread with the API's `renderDiscussion(…, {initiallyOpen: true, showComposer: false, maxVisible: 3})` and its own drafts Map. A `topics` failure shows its reason as one line in the tab. Without Orbit Comments the tab shows only the muted line "Enable Orbit Comments to read and write comments."

### Notification consumer fields

Notifications can keep reading **`api.list('comment')`** records `{kind,id,values,heads,conflicts,history}`. `values.owner` is the author, `values.text` is the body (ignore deleted/conflicted bodies), `parentId` is the immutable parent, and exactly one of `taskId`, `decisionId`, `documentId` identifies the topic. For document replies, retrieve `api.get('comment', documentId)` for the root's `anchor` and `resolved`; replies have `anchor:null`, `resolved:false`. Root `resolved` describes thread state, not notification acknowledgement. History contains ordinary immutable `{actor,at,patch,parents}` events. Consume `orbit-collab:changed`, `orbit-identity:changed`, `orbit-workspace:changed` and, if needed for source navigation, `orbit-comments:changed`. Use `api.comments.open(commentId)` rather than guessing a path from a reply; it is unavailable while `api.comments` is `null`. Orbit Notify's activity feed takes new comment events from Git history ([Git activity feed](#git-activity-feed)) and uses these records only for lookups, such as the owner of a parent comment. Comments itself does not promise remote notification delivery.

Identity JSON operations mirror this API: `comment.query`, `comment.capture`, `comment.add`, `comment.edit` (`id`, `patch`, revisions), `comment.resolve` (`id`, `resolved`, revisions), `comment.reattach` (`id`, `anchor`, revisions), `comment.open` (`id`, optional `source`), `comment.react` (`id`, `value`, own-reaction `expectedHeads`, `expectedCommentHeads`, topic/source revisions, optional `resolve:true`) and `comment.reactions` (`id`). They require Orbit Comments; without it each fails with "Enable Orbit Comments to use comments." `api.mutate('reaction',id,patch,options)` also routes through these service guards and rejects foreign actor IDs or unsupported fields. `comment.query` still returns comments, not reaction records; consumers may separately read `api.list('reaction')`. Responses contain shared data; keep source quotations/private requests out of public logs. There is no request-ID deduplication: after an uncertain response, query before retrying.

## Agent query/write interface

Use the live APIs or the local CLI bridge. First verify `obsidian help`, `obsidian vaults verbose` and the registered vault's exact path. The CLI may launch the app; plugins must be enabled. No remote service is involved.

```sh
node Obsidian/orbit-collab-core/agent.mjs \
  --vault "My Vault" --path "/absolute/path/My Vault" \
  --input "/absolute/path/request.json"
```

The bridge verifies the root before sending a request, returns JSON, and fails visibly. It routes `decision.*` operations to Orbit Decisions, `notify.*` operations to Orbit Notify, and everything else to Identity. If a write loses its response, query the saved state before retrying. There is no request-ID deduplication. Keep temporary request/result files outside shared repositories.

Identity requests:

| Operation | Inputs / result |
| --- | --- |
| `identity.get` | Actor and merged member roster |
| `workspace.query` | Optional `member` (`@me` supported), `status`, `kind`, `text`, `includeArchived` (records flagged `orbit_archived` only; archived paths are never returned); returns task/candidate records |
| `workspace.scan` | Refresh watched sources; returns count and diagnostics |
| `workspace.canvas` | `ids` (1–200 unique queried IDs), optional `title`; creates a new Canvas and returns `{path,count,snapshot:true}` |
| `document.create` | `path`, optional Markdown `content`; rejects an existing path; defaults `Author: []`, operator is audit actor only; returns `{path,authors}` |
| `document.author` | `path`, registered `member`; appends/deduplicates a contributor, never replaces existing contributors or transfers ownership; returns `{path,authors}` |
| `document.update` | `path`, nonempty task-property `patch`, current `expectedHash`; guarded frontmatter-only update preserving `Author` (including `[]`), without appending the audit actor; execution fields require `orbit_kind: document-task`; returns `{path,documentHash}` |
| `reminders.list` | No recipient override; current actor's local reminder array, including `acknowledged` flags and `category` ([rows](#local-reminder-service)) |
| `reminders.open` | Current reminder `id`; rechecks availability and opens its inline comment thread, its topic or its page |
| `reminders.ack` | Fresh reminder `id`; local receipt only; returns `{id,acknowledged:true,deviceLocal:true}` |
| `task.create` | `values:{title,assignees?,status?,...}`; creates a block in the first assignee's member task document, otherwise the actor's ([filing rules](#member-task-documents)) |
| `task.update` | `id`, `patch`, **current `expectedHeads`**; missing/stale tasks fail |
| `task.toggle` | `id`, **current `expectedHeads`**; native/Tasks completion |
| `task.accept` | Candidate `id`; explicitly promotes to a separate member task, filed with the accepting member when they are an assignee, **never rewrites the source** |
| `history.query` | Optional `id`, `limit` (1–500, default 50); `id` also matches compact `moved-to-archive` observations that list it in `ids` |

Example request files:

```json
{"operation":"workspace.query","member":"@me","kind":"todo"}
```

```json
{"operation":"task.create","values":{"title":"Review the proposal","assignees":["alice","bob"],"status":"todo"}}
```

Copy `id` and `heads` from a fresh query for `task.update`; never invent them. Inline patches support title, status and members, not arbitrary note-level properties. Explicit document tasks use their frontmatter execution fields; `document.update` requires the queried full `source.documentHash` as `expectedHash`. For reminder acknowledgement, use the reminder's own `id`, not its `targetId`. Agent callers must still follow the vault's placement/ownership rules; API availability grants no new editing authority.

Decisions requests are routed to `app.plugins.plugins["orbit-decisions"].api.request`:

| Operation | Inputs / result |
| --- | --- |
| `decision.query` | Shared definitions and their revisions |
| `decision.propose` | `values` with a title and optional definition/task/priority fields; always saves a **draft** and reference note |
| `decision.open` | `id`, current `expectedHeads`; owner review before voting |
| `decision.conclude` | `id`, current `expectedHeads`, `outcome`, optional `rationale`; explicit owner conclusion and close |
| `decision.apply` | `id`, current `expectedHeads`, current `expectedTaskHeads`, `confirmed:true`, reviewed `patch` of task status/people only |

Applying requires a closed decision, recorded outcome and linked task. The provider, actor, owner and decision heads are rechecked immediately before the task write. It records an intent and completion separately. An intent without completion is not proof of success; inspect the canonical source. This is not a cross-file transaction.

Notify requests are routed to `app.plugins.plugins["orbit-notify"].api.request`. Both need a current Orbit identity; without one they fail with "No current Orbit identity: …".

| Operation | Inputs / result |
| --- | --- |
| `notify.review` | `summary` (required, 1–200 characters; control characters become spaces), optional `paths` (at most 20 existing Markdown pages that Identity's scope allows, outside archives), `decisions` and `tasks` (at most 20 existing IDs each) and `key` (1–128 characters from `A-Za-z0-9._:-`). Unknown fields fail. Records one `agent` row for the current actor and shows its banner at once; page reviews for the same paths share its `review:<path>` group. Returns `{id, status}`: `submitted`, `folded` (agent notices switched off), `duplicate` (same `key`, or the same content without a key), `disabled` (banners off), `failed` (native delivery failed) or `pending` (recorded; the next refresh delivers it). |
| `notify.list` | No inputs. Returns `{actor, feed: {state, reason, at, cursor}, activity, todo}`: inbox rows with their read and delivery status, and unacknowledged reminders with their delivery status, without titles or summaries. |

Example request:

```json
{"operation":"notify.review","summary":"Drafted the Q4 plan; please review","paths":["Projects/Q4 plan.md"],"key":"session-63:q4-plan"}
```

**Agent page reviews.** A page that an agent writes for a person's review carries `origin: agent`, `status: review` and `orbit_reviewers: [<login>]` in its front matter. `orbit_reviewers` is the only field the plugins read for this; vault rules can add a human-readable marker. Each named reviewer gets one `page` reminder until a person removes `status: review` ([rules](#local-reminder-service)). An agent session that finished such a page calls `notify.review` for it right away: within the 2-minute page grace its operator gets one banner, not two. Use a stable `key` per piece of work, so a retry after an uncertain response returns `duplicate` instead of a second row.

Board additionally exposes `openDiscussion(id,{anchor?})` (the task's inline thread under its visible card, mention row or Posts topic; it throws "Enable Orbit Comments to read and write comments." without Orbit Comments), `openTask(id)`, `openForMember(login)`, `openPosts({member?,text?})`, `personalLink(login)`, `query(filters)`, `createTask(values)`, `updateTask(id,patch,options)`, `history(id,limit)` and `exportCanvas(ids,{title?})`. Its protocol link **`obsidian://orbit-board?member=<login>&panel=<tasks|mentions|decisions|posts>[&vault=<name>]`** opens that tab filtered to the member, with other filters reset. `panel` defaults to `tasks`; `member` and `vault` are optional; a different vault or an unknown panel is refused. Each managed member folder's `个人看板.md` carries this link for its member.

Decisions exposes `openDiscussion(id,{anchor?})`, `openDecision(id,{discussion?})` and `proposeFromTask(id)` for interactive use. `openDiscussion` needs Orbit Comments (it throws the same message without it) and opens the thread inline at the anchor when given, else under a visible rendered decision card, else in the decision dialog with its thread expanded; `openDecision(id,{discussion:true})` opens that dialog with the thread expanded and focused. `proposeFromTask` pre-fills the task's priority. Ballots remain explicit, actor-owned journal actions; no agent voting inference is provided.

## Build and verification boundary

CommonJS source and shared modules are bundled into each self-contained `main.js`, retaining the MIT notice. Runtime dependencies are Obsidian, its own `@codemirror/view` / `@codemirror/state` / `@codemirror/language` host modules (Comments underlines and margin notes, Identity mention highlighting and the embedded discussion editor), and desktop Node built-ins (Notify runs Git through `child_process`); no shared source checkout or downloaded CodeMirror copy is needed after installation. Keep CM imports external when regenerating bundles.

`CommentsService` (`comments.js`, with `comment-reactions.js`) and the discussion UI (`discussion.js`, `live-editor.js`, `comment-panel.js`, `comment-render.js`, `comment-ranges.js` and `comment-selection.js`) are bundled only into Orbit Comments; the Identity, Board and Decisions bundles no longer contain them. The anchor rules (`comment-anchor.js`) stay in every bundle, because the journal validates anchors. The discussion and composer CSS (the "Orbit discussions" block) is in `orbit-comments/styles.css`; Identity's stylesheet keeps the member and broadcast mention pill styles. `git-history.js` and `activity.js` are bundled only into Orbit Notify.

Offline parser, adapter, projection, stale-write, safety and packaging checks do not prove real-host drag/drop, Live Preview, margin notes, the embedded discussion editor (stub hosts exercise only its textarea fallback), IME input, DOM property decoration, native Canvas interaction, theme/keyboard behavior, local reminder inbox/status-count/hint interaction, the Git activity feed against a real repository, visible OS banners, CLI round trips or multi-device/member-to-member delivery. Report those as unverified until separately authorized and exercised in a disposable vault; the [verification record](../../docs/orbit-upgrade-verification.md) lists what an isolated host check covered. No full Linear/Notion parity, real-time presence, authentication or automatic consensus is claimed. Five-second journal polling is local refresh; any five-second Git transport is externally configured Obsidian Git, never plugin-integrated sync. No check result for this upgrade is implied by this contract.
