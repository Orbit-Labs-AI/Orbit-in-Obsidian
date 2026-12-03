---
added: 2026-11-15
updated: 2026-11-22
---

# Orbit Collab Agent Bridge Reference

Domain: Orbit Collab. Type: Reference.

## 1. CLI Invocation and Transport Architecture

Agents interact with a running Orbit Collab vault through `Obsidian/orbit-collab-core/agent.mjs`. Direct edits to `Collaboration/` JSON or JSONL files are forbidden while Obsidian is running; agents MUST route structured reads and mutations through this bridge.

### 1.1 Command Syntax

```bash
node Obsidian/orbit-collab-core/agent.mjs [vault=<name>|path=<vault-dir>] <operation> ['<json-params>']
node Obsidian/orbit-collab-core/agent.mjs [vault=<name>|path=<vault-dir>] <operation> --stdin < payload.json
```

- `vault=<name>` or `path=<vault-dir>` targets a specific open Obsidian vault. Omit the selector only when a single target vault is active.
- `<operation>` is a dot-namespaced action name (for example `identity.get` or `task.create`).
- `<json-params>` is an optional JSON object. When omitted, `{}` is passed. Use `--stdin` for multiline payloads.

### 1.2 Temp-File SHA-256 Transport (`Obsidian/orbit-core/node/agent.mjs`)

Obsidian's `obsidian eval` IPC channel truncates or corrupts inline string payloads larger than 8 KiB (`DEV-BUG-02`). `orbit-core/node/agent.mjs` avoids inline payload corruption using verified temp-file exchange:

1. The CLI creates a user-private directory (`0700`) at `<os.tmpdir()>/orbit-agent-<uid>/` and writes `<nonce>.req.json` (`0600`, max 128 KiB) with its SHA-256 digest.
2. `obsidian eval` receives only a short bootstrap expression containing the request path, expected SHA-256 hash, and response path.
3. Inside Obsidian, the router verifies the request SHA-256 digest, dispatches `<operation>`, writes `<nonce>.res.json`, and returns its SHA-256 digest.
4. The CLI verifies the response digest, deletes both temp files in a `finally` block, prints a single line of JSON to `stdout`, and exits (`0` when `ok: true`, non-zero when `ok: false`).

### 1.3 Response Envelope and Error Codes

Success response:

```json
{"ok":true,"result":{}}
```

Error response:

```json
{"ok":false,"code":"FORBIDDEN","message":"Path Guides/01-permissions.md requires maintainer access."}
```

Each plugin answers through its `api.request(input)` with the whole request object. A refusal carries `error.code` beside an English message; the codes are the plugin's own: Identity rejects an operation it does not know with `ORBIT_REQUEST_UNKNOWN_OPERATION` and the whiteboard layout operations of an older workspace with `ORBIT_BOARD_LAYOUT_UNSUPPORTED`; Orbit Cards uses `invalid`, `not-found` and `refused`; Orbit Decisions uses the codes that CONTRACT.md lists. The table below names the transport's own conditions.

Standard error codes:

| Code | Meaning |
| --- | --- |
| `NOT_READY` | Target plugin or `orbit-identity` store has not finished startup initialization. |
| `PLUGIN_DISABLED` | The plugin owning `<operation>` (such as `orbit-comments` or `orbit-projects`) is disabled in Obsidian. |
| `UNKNOWN_OPERATION` | `<operation>` is not registered in the bridge router. |
| `INVALID_ARGUMENT` | Required field missing, malformed login/path/ID, or out-of-range parameter. |
| `FORBIDDEN` | Active Git actor lacks permission (`editRefusal`, non-maintainer, or human-only action). |
| `HIDDEN_PATH` | Target path points inside `私有/` or `Archive/` where automated access is blocked. |
| `NOT_FOUND` | Requested task, comment, decision, review, or vault file does not exist. |
| `CONFLICT` | Concurrent revision mismatch or active access/sync hold prevents mutation. |
| `TRANSPORT_ERROR` | Obsidian desktop app or CLI bridge is unreachable, timed out, or failed digest verification. |

## 2. Operation Routing Rules

`Obsidian/orbit-collab-core/agent.mjs` routes operations by prefix inside the Obsidian renderer process:

- `decision.*` -> `app.plugins.getPlugin("orbit-decisions").agentRequest(op, params)`
- `notify.*` -> `app.plugins.getPlugin("orbit-notify").agentRequest(op, params)`
- `sync.*` -> `app.plugins.getPlugin("orbit-sync").agentRequest(op, params)`
- `projects.*` -> `app.plugins.getPlugin("orbit-projects").agentRequest(op, params)`
- `cards.*` -> `app.plugins.plugins["orbit-tweet-card"].api.request(input)` (from `0.1.0-dev.12`; see [section 12](#12-card-operations-cards)). Before that build the bridge sent `cards.*` to `orbit-identity`, which refused them.
- All other operations -> `app.plugins.getPlugin("orbit-identity").api.request(op, params)` (note: `comment.*` operations require `orbit-comments` to be enabled in `app.plugins.enabledPlugins`).

## 3. Identity, Roster, Access, and Store Operations

Routed to `orbit-identity`.

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `identity.get` | `{}` | `{ login, name, role, verified, source, email, status }` | Returns the active operator's GitHub login resolved from repo Git config / noreply email. Call this first in every session. |
| `team.get` | `{}` | `{ tieBreaker, decisionFormat, decisionFormatBy, decisionFormatAt, changedBy, changedAt, problem }` | Reads team decision-format and tie-breaker settings from `Collaboration/team/team.json`. |
| `team.set` | `{ tieBreaker?: string, decisionFormat?: 1 \| 2, force?: boolean }` | `{ tieBreaker, decisionFormat, ... }` | Updates `tieBreaker` or upgrades the vault to `decisionFormat: 2` once `readiness` passes (guarded by the active `tieBreaker`). |
| `access.get` | `{}` | `{ enforce, rules: [...], problem }` | Lists folder owners, editors, duties, and enforcement state from `Tools/obsidian/access.json`. |
| `access.check` | `{ path, actor?: string }` | `{ allowed: boolean, reason?: string, owners?: string[] }` | Evaluates folder/document edit permission for `path` without mutating files. |
| `access.set` | `{ path, owners?, editors?, duties?, restricts?, enforce? }` | `{ rules, enforce }` | Maintainer or folder-owner update to `Tools/obsidian/access.json`. |
| `access.remove` | `{ path }` | `{ removed: boolean, rules }` | Maintainer or parent-folder owner removal of an access entry. |
| `store.catalog` | `{}` | `{ layout, counts, paths, capabilities }` | Returns store layout version (`2`), entity counts, and active capabilities. |

## 4. Document and Workspace Operations

Routed to `orbit-identity`.

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `document.create` | `{ path, content, frontmatter?, overwrite?: boolean, authorship?: "agent" \| "operator" }` | `{ path, created: true, sha256 }` | Checks `editRefusal`, normalizes frontmatter, and writes atomically with journal receipt. From 0.1.0-dev.17 a page without legacy review keys gets `Author: [agent]` (`authorship: "agent"`, the default, for a page people read) or `[<operator>]` (`"operator"`, for a page people go on to edit) and `Owner: <operator>`; content with `origin` or `orbit_reviewers` is written the earlier way (`origin: agent` when absent). |
| `document.update` | `{ path, content, expectedSha256? }` | `{ path, updated: true, sha256 }` | Atomic checked update; rejects with `CONFLICT` if `expectedSha256` differs. |
| `document.author` | `{ path }` | `{ path, creator, contributors, origin }` | Resolves primary author and contributors from frontmatter and Git/journal history. |
| `document.authors` | `{ prefix?: string, paths?: string[] }` | `{ items: [{ path, creator, origin }] }` | Batch author lookup skipping `私有/` and `Archive/`. |
| `document.owner` | `{ path, to }` | `{ path, owner }` | 0.1.0-dev.17. Hands the page to the registered member `to`, writing `Owner`; only the page's owner (on a page without an owner, one of its authors) or a maintainer may. |
| `document.normalize` | `{ path, dryRun?: boolean, final?: boolean }` | `{ path, changed, diff? }` | Normalizes YAML frontmatter key order and date fields; `final: true` (0.1.0-dev.17) applies the one-time migration to the seven-property model for this page. |
| `document.normalizeAll` | `{ prefix?: string, dryRun?: boolean, final?: boolean }` | `{ scanned, changed, paths }` | Maintainer batch frontmatter normalization; `dryRun` defaults to `true`. `final: true` (0.1.0-dev.17) is the one-time migration: `orbit_owner` → `Owner`, `orbit_reviewers` → `Reviewer`, review and board keys and `origin`/`status` removed, `orbit/log`/`orbit/agent` tags → `Types`, review lines colored with their decision hook. Apply it only when every device runs 0.1.0-dev.17 or later. |
| `workspace.query` | `{ prefix?, tag?, origin?, status?, reviewState?, limit? }` | `{ files: [...], total }` | Queries indexed vault metadata without scanning `Archive/` or `私有/`. |
| `workspace.scan` | `{ prefix?, query?, includeHeadings?: boolean, limit? }` | `{ matches: [...] }` | Structured heading/text scan across permitted vault notes. |
| `workspace.canvas` | `{ path, op?: "get" \| "set", nodes?, edges? }` | `{ path, nodes, edges }` | Reads or updates Obsidian `.canvas` JSON safely. |
| `board.layout.get` | `{ board?: string }` | `{ layout }` | Reads whiteboard positions from `Collaboration/state/boards/`. |
| `board.layout.set` | `{ board?, positions }` | `{ saved: true }` | Writes per-device whiteboard node positions under `Collaboration/state/boards/`. |

## 5. Task, History, and Reminder Operations

Routed to `orbit-identity` (projected in `orbit-board` and `orbit-notify`).

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `task.create` | `{ title, status?, assignees?, due?, priority?, area?, project?, pagePath?, body?, labels? }` | `{ task }` | Appends a task creation event and returns the hydrated task object. |
| `task.update` | `{ id, title?, status?, assignees?, due?, priority?, area?, project?, body?, labels? }` | `{ task }` | Updates mutable task fields and records actor attribution. |
| `task.toggle` | `{ id, done?: boolean }` | `{ task }` | Toggles completion status (`todo` <-> `done`). |
| `task.accept` | `{ id }` | `{ task }` | Confirms assignee acceptance on a newly assigned task. |
| `task.link` | `{ id, targetId, relation: "blocks" \| "blocked_by" \| "relates" \| "parent" \| "subtask" }` | `{ task, target }` | Creates a typed directed or symmetric link between two tasks (`blocks` cycles are rejected). |
| `task.unlink` | `{ id, targetId, relation? }` | `{ task }` | Removes a task relation link. |
| `history.query` | `{ entityId?, kind?, actor?, since?, limit? }` | `{ events: [...] }` | Queries raw collaboration events in chronological or reverse order. |
| `history.compact` | `{ dryRun?: boolean, beforeDays?: number }` | `{ compacted, kept, dryRun }` | Maintainer-only event shard compaction (`dryRun` defaults to `true`). |
| `reminders.list` | `{ includeAcked?: boolean }` | `{ reminders: [...] }` | Lists due or upcoming task/review reminders for the active operator. |
| `reminders.open` | `{ id }` | `{ opened: true, path? }` | Opens the target task or note in the Obsidian workspace. |
| `reminders.ack` | `{ id }` | `{ acked: true }` | Marks a reminder acknowledged across account reminder receipts (`Collaboration/state/accounts/<login>/`). |

## 6. Comment and Page Review Operations

Routed to `orbit-identity`. All `comment.*` calls require `orbit-comments` to be enabled (`PLUGIN_DISABLED` otherwise). Note that permanent comment deletion is human-only and has no `comment.remove` operation.

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `comment.query` | `{ path?, status?: "open" \| "resolved" \| "all", author?, mention?, limit? }` | `{ threads: [...] }` | Lists comment threads and replies with anchor state (`attached`, `orphaned`). |
| `comment.capture` | `{ path, quote, heading?, lineHint? }` | `{ anchor }` | Computes a resilient quote + context anchor descriptor before `comment.add`. |
| `comment.add` | `{ path, body, anchor?, parentId? }` | `{ thread, comment }` | Starts a new anchored thread on `path` or appends a reply to `parentId`. |
| `comment.edit` | `{ id, body }` | `{ comment }` | Edits an existing comment authored by the active operator. |
| `comment.resolve` | `{ threadId, resolved?: boolean, note? }` | `{ thread }` | Resolves or reopens a comment thread. |
| `comment.reattach` | `{ threadId, anchor }` | `{ thread }` | Re-binds an orphaned thread to a current text selection anchor. |
| `comment.open` | `{ threadId }` | `{ opened: true, path }` | Opens the note and scrolls the margin rail to `threadId`. |
| `comment.react` | `{ id, emoji, remove?: boolean }` | `{ reactions }` | Toggles an emoji reaction on a comment. |
| `comment.reactions` | `{ id }` | `{ reactions }` | Returns aggregated reaction counts and actors for comment `id`. |
| `review.list` | `{ status?: "pending" \| "approved" \| "changes_requested" \| "all", reviewer?, path? }` | `{ reviews: [...] }` | Lists page review requests (`status: review` notes and explicit reviewer requests). |
| `review.timeline` | `{ path }` | `{ path, rounds: [...] }` | Returns full review request, verdict, and revision history for `path`. |
| `review.request` | `{ path, reviewers: string[], note? }` | `{ review }` | Requests human review on `path` and emits review notifications to `reviewers`. |
| `review.revised` | `{ path, summary? }` | `{ review }` | Bumps `orbit_review_round` after revisions so reviewers are notified to re-check. |

## 7. Decision Operations (`decision.*`)

Routed to `orbit-decisions` (see [CONTRACT.md](../../../Obsidian/orbit-collab-core/CONTRACT.md#agent-querywrite-interface) for full wire validation). Note that casting ballots is reserved for human members in the Obsidian UI; agents create votes/drafts, query tallies, edit definitions or links under Decision Format 2, record requested tie-breaks, or apply concluded outcomes when instructed.

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `decision.get` | `{ id }` | `{ decision, state, tally, tiebreak, linkedFrom, commentCount }` | Returns definition, status, ballots (with `preEdit` and voided reasons), computed `state`, active `tiebreak`, and links. |
| `decision.query` | `{ status?: "open" \| "closed", owner?, text?, eligible?, linked?, results?: boolean, includeOlder?: boolean, limit? }` | `{ decisions: [...], older }` | Lists decision summaries newest-first with computed `phase`, `deadline`, `outcome`, and `waiting`. |
| `decision.create` | `{ values: { title, options, mode?, allowOther?, eligible?, quorum?, closesAt?, priority?, context?, taskId? }, start?: boolean, insert?: { path, line? \| after? \| heading? }, mention?: "all" \| string[] }` | `{ decision, path, line }` | Creates (and starts when `start !== false`) a single- or multiple-choice vote, inserting its fence into `insert.path` or creating a reference note under `Collaboration/records/decisions/`. While Identity enforces folder rules that refuse the member that page, the fence still goes in; an @ line that Orbit Sync would hold (inside a list item or quote, a login outside the roster, `@all` or `@everyone`) is refused with `code: "access"` before anything is written. |
| `decision.propose` | `{ values: { ... } }` | `{ decision, path }` | Saves a `draft` decision and its reference note without starting voting. |
| `decision.open` | `{ id, expectedHeads, closesAt? }` | `{ decision }` | Starts or reopens voting (reopening past a deadline requires a new `closesAt` under Decision Format 2). |
| `decision.end` | `{ id, expectedHeads, choice? }` | `{ decision, state, ended?: boolean }` | Ends an open vote according to quorum/tally rules (owner tie-break passes `choice`). |
| `decision.conclude` | `{ id, expectedHeads, outcome, rationale? }` | `{ decision }` | Records an explicit owner outcome and rationale. |
| `decision.edit` | `{ id, expectedHeads, patch }` | `{ decision, changed, recheck, voided }` | Updates `title`, `options`, `mode`, `allowOther`, `eligible`, `quorum`, or `closesAt` in place (Decision Format 2; `context` and `priority` work in Format 1 too). |
| `decision.link` | `{ id, expectedHeads, add?, remove? }` | `{ decision, changed }` | Attaches or detaches `{ kind: "task" \| "page" \| "decision", target, relation }` links (Decision Format 2). |
| `decision.tiebreak` | `{ id, choice }` | `{ decision, tiebreak }` | Records a `tiebreak` flag in `Collaboration/log/flags/` for a tied single-choice vote 2+ minutes after voting ends (Decision Format 2, `tieBreaker` only). |
| `decision.apply` | `{ id, expectedHeads }` | `{ decision, task }` | Applies the recorded decision outcome to its linked task. |
| `decision.delete` | `{ id, expectedHeads }` | `{ receipt, keys }` | Hides a decision and its ballots behind a purge receipt in `Collaboration/log/purged/` (undoable via `journal.restore`). |

## 8. Notification and Statistics Operations (`notify.*`)

Routed to `orbit-notify`.

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `notify.list` | `{ view?: "inbox" \| "todo" \| "activity" \| "archived", unreadOnly?: boolean, kind?, limit? }` | `{ items: [...], unreadCount, todoCount }` | Lists deduplicated notices (`mention`, `assignment`, `review`, `vote`, `reply`, `verdict`) or activity items for the active operator. |
| `notify.review` | `{ path? }` | `{ pending: [...] }` | Lists pending page reviews awaiting the active operator's verdict or follow-up. |
| `notify.read` | `{ ids?: string[], all?: boolean }` | `{ updated: number }` | Updates read marks in `Collaboration/state/accounts/<login>/notify--<device>.json`. |
| `notify.archive` | `{ ids: string[] }` | `{ archived: number }` | Archives completed notification items out of the primary inbox. |
| `notify.restore` | `{ ids: string[] }` | `{ restored: number }` | Restores archived notification items back to the inbox. |
| `notify.resend` | `{ id }` | `{ resent: true }` | Creator/maintainer re-ping for an unanswered review or decision notice. |
| `notify.stats` | `{ days?: 7 \| 30 \| 90 \| 365, actor?: string, refresh?: boolean, series?: boolean, keywords?: boolean }` | `{ range, scoreTable, members: [...], totals, series?, keywords?, links? }` | Returns calibrated 6-dimension activity scores (`writing`, `agent`, `discussion`, `decisions`, `tasks`, `rhythm`), raw counts, collaboration graph links, and top subjects. |

## 9. Git Sync and Access Hold Operations (`sync.*`)

Routed to `orbit-sync`. Always pause automatic sync (`sync.pause`) before running manual `git` commits, merges, or branch operations in the vault, and call `sync.resume` afterward.

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `sync.status` | `{}` | `{ branch, state, pausedUntil, ahead, behind, dirty, holdsCount, pendingDeletions, lastSyncAt, lastError }` | Returns live Git sync state, pause timer, pending mass-deletion holds, and access-violation holds. |
| `sync.now` | `{ reason?: string }` | `{ synced: true, commit?, pulled, pushed }` | Triggers an immediate fetch + 3-way merge + commit + push cycle on `collab`. |
| `sync.pause` | `{ minutes?: number, reason?: string }` | `{ paused: true, pausedUntil }` | Pauses background sync for `minutes` (`0..10080`, default `60`). |
| `sync.resume` | `{}` | `{ paused: false }` | Clears the pause timer and resumes automatic background sync. |
| `sync.cleanup` | `{ dryRun?: boolean }` | `{ staleLocks, tempFiles, dryRun }` | Cleans stale `.git/orbit-sync/` lock or temp artifacts (`dryRun` defaults to `true`). |
| `sync.deletions` | `{ action?: "list" \| "confirm" \| "restore", paths?: string[] }` | `{ pending: [...], applied? }` | Inspects, confirms, or restores files held by the mass-deletion safety guard. From `0.1.0-dev.12` `confirm` and `restore` refuse while Orbit Sync is off or Obsidian Git has the device. |
| `sync.access` | `{ action: "list" \| "merge" \| "discard" \| "restore" \| "keep" \| "ask" \| "dismiss" \| "clear", path?: string, paths?: string[] }` | `{ holds: [...], updated? }` | Inspects or resolves commit-time edit-rule holds (`access.json` / protected path holds). From `0.1.0-dev.12` every acting action takes `paths` (its `result`, `kept` and `asked` are then lists), and the acting actions refuse while Orbit Sync is off or Obsidian Git has the device. |

## 10. GitHub Project Operations (`projects.*`)

Routed to `orbit-projects`. External GitHub mutations (publishing a vault note to a PR, posting GitHub comments, or submitting PR reviews) are strictly **human-only** in the Obsidian UI (`V2-COMP-06`) and are intentionally absent from the agent bridge.

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `projects.list` | `{}` | `{ projects: {...}, problem: string \| null }` | Reads configured folder-to-repository bindings (`schema: 1`, keyed by project ID with `{ name, folder, repo, docs? }`) from `Tools/obsidian/projects.json`. |
| `projects.set` | `{ projects: {...} }` | `{ projects: {...} }` | Maintainer-only. Validates (`schema: 1`, max 50 projects, max 16 KiB) and writes `Tools/obsidian/projects.json` atomically through `identity.editRefusal`. |
| `projects.status` | `{}` | `{ source, resolvedSource, connected, login, apiBase, cache: { account, offline, graphql, rate }, counts }` | Reports configured `source` (`""`, `"auto"`, `"token"`, `"gh"`, `"git"`), `resolvedSource` (`"token"` \| `"gh"` \| `"git"` \| `null`), authenticated GitHub `login`, active `apiBase`, the data layer's state (from `0.1.0-dev.12`: the store's account, whether it is offline, the GraphQL state and the rate budgets) and per-project counts from the stored open lists (`null` when none is stored), without leaking tokens. |

## 11. Recovery Journal, Maintenance, and Diagnostics

Routed to `orbit-identity`.

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `journal.receipts` | `{ path?, actor?, limit? }` | `{ receipts: [...] }` | Lists local/shared recovery snapshots recorded before edits, merges, or normalizations. |
| `journal.restore` | `{ receiptId, targetPath? }` | `{ restored: true, path, sha256 }` | Restores a file from `receiptId` after checking `editRefusal` and recording a pre-restore receipt. |
| `journal.capacity` | `{}` | `{ hotBytes, coldBytes, receiptCount, budgetBytes }` | Reports hot event/history footprint and packed archive size under `Collaboration/log/`. |
| `journal.held` | `{}` | `{ files, records, ignored }` | 0.1.0: the event files, records and stray names this device set aside instead of stopping the journal (paths, IDs and reasons only). A held record is out of every list and refuses writes; a record "needs a newer build" when a newer Orbit wrote it. |
| `journal.cold` | `{ limit? }` | `{ archives: [...] }` | Lists compacted cold journal bundles. |
| `journal.thaw` | `{ archiveId, receiptId? }` | `{ entries: [...] }` | Inspects receipts inside a cold archive without overwriting live vault notes. |
| `journal.compact` | `{ dryRun?: boolean }` | `{ moved, bytesSaved, dryRun }` | Moves aged hot journal blobs into deduplicated cold archives (`dryRun` defaults to `true`). |
| `maintenance.status` | `{}` | `{ orphanComments, staleReviews, journalBytes, eventShards, issues: [...] }` | Runs non-destructive health checks across Collaboration stores. |
| `maintenance.clean` | `{ dryRun?: boolean, targets?: string[] }` | `{ cleaned, dryRun }` | Maintainer-only cleanup of stale transient artifacts (`dryRun` defaults to `true`). |
| `diagnostics.recent` | `{ level?: "error" \| "warn" \| "perf", plugin?, limit? }` | `{ events: [...] }` | Reads recent redacted diagnostic entries across shared (`Collaboration/log/diagnostics/`) and local (`.git/orbit-sync/diagnostics/`) sinks. |
| `diagnostics.stats` | `{}` | `{ errorCount, warnCount, slowSpans, sleepSuppressed, sinkVersion }` | Summarizes error/warning counts, `sleepGuard` suppressions, and slow operations. |
| `diagnostics.flush` | `{}` | `{ flushed: true }` | Flushes buffered in-memory diagnostic events to disk immediately. |

## 12. Card Operations (`cards.*`)

Routed to `orbit-tweet-card` (Orbit Cards, from `0.1.0-dev.12`). Each operation waits until Orbit Cards has read its settings and cache, refuses a field its operation does not take, needs `path` to name a Markdown note, and writes only the named line through `vault.process`, after the same edit-rule check as the card menu.

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `cards.switch` | `{ path, line, card }` | `{ changed }` | `line` counts from 1 and names a line on which a link stands alone; `card: true` shows it as a card, `false` as a link. `changed: false` when it already shows that way. |
| `cards.resize` | `{ path, line, width }` | `{ changed }` | `width` is whole pixels from 100 to 4000, or `null` for the default width. `changed: false` when the line is not a card or has that width already. |
| `cards.refresh` | `{ path }` | `{ cards }` | Drops the cached cards of the note and asks for them again, keeping each card on screen meanwhile; `cards` is how many. |

Refusals carry `error.code`: `invalid` (a missing, malformed or unknown field, or an unknown operation), `not-found` (no note at `path`, or no link alone on that line) or `refused` (the member may not edit the note; the message names who is in charge, or, while the rules load or Identity does not know the account yet, asks the member to try again).

```json
{"operation":"cards.switch","path":"Notes/Reading list.md","line":12,"card":true}
```

## 13. Document Lifecycle Operations

Routed to `orbit-identity` (0.1.0). Every write accepts per-item `choices` (`{ "<kind>:<id>": "keep" | "archive" | "delete", "attachment:<path>": … }`) and defaults to a dry run that returns the full impact. Operations that an agent applies carry `agent: { harness, model }` (contract C1) in the operation record. Records hold paths, IDs, logins and times only ([CONTRACT: Document references and lifecycle operations](../../../Obsidian/orbit-collab-core/CONTRACT.md#document-references-and-lifecycle-operations)).

| Operation | Parameters | Result Summary | Notes |
| --- | --- | --- | --- |
| `lifecycle.impact` | `{ action?: "archive" \| "delete", paths, choices? }` | `{ affected, documents, counts, items, followers, shared, attachments, links }` | What archiving or deleting the files or folders takes with it; changes nothing. |
| `lifecycle.scan` | `{}` | `{ at, counts, findings }` | Dangling pointers, orphans, cycles, leaks, unused attachments and stuck operations. |
| `lifecycle.settle` | `{ choices?, agent?, dryRun?: boolean }` | `{ dryRun, impact, operation }` | Items whose documents were archived or deleted elsewhere; applying records one operation (`dryRun` defaults to `true`). |
| `lifecycle.collect` | `{ dryRun?: boolean, shared?: boolean }` | `{ dryRun, positions, temporary, provenance, left }` | Removes only derived and disposable data (`dryRun` defaults to `true`); `shared` (maintainers) also removes provenance records whose journal record has been gone for 30 days, in one commit. |
| `document.archive` | `{ paths, choices?, to?, agent?, dryRun?: boolean }` | `{ dryRun, operation, impact }` | Archives into `Archive/<date>-<topic>/<path>` (or `to` for one path); Orbit Sync is paused so the team receives one commit. |
| `document.delete` | `{ paths, choices?, agent?, dryRun?: boolean }` | `{ dryRun, operation, impact }` | Trashes the documents; `delete` choices purge decisions and threads with receipts (owner or admin). |
| `document.restore` | `{ path? , operation?, dryRun?: boolean }` | `{ dryRun, operations, moves, missing }` | Moves archived documents back and undoes the operation's flags, fields and receipts; a deleted document must come back from the trash or Git first. |
