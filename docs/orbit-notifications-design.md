# Orbit notifications: Git activity, reminders and review requests

Design for the unreleased Orbit Notify upgrade requested on 2026-10-20. When the implementation lands, the normative fields move into [CONTRACT.md](../Obsidian/orbit-collab-core/CONTRACT.md); this page keeps the reasoning and the edge cases.

## 1. Goals and limits

- Tell each member promptly, with one short native banner, when other members' work concerns them: mentions (including `@all`), comments on their text, documents, tasks or decisions, replies, edits to text they wrote, decision results, and agent pages that wait for their review.
- Never announce the same occurrence twice on one device. Fold bursts into one banner. Never drop an occurrence silently: every occurrence reaches the inbox, and every failure is visible.
- Read Git; never write it. Apply the same scope, Archive, hidden-path and privacy rules as the rest of the suite.

Out of scope: server push, delivery while Obsidian is closed, read state shared across devices, email and presence.

## 2. Sources

| Source | Question it answers | Runs in |
| --- | --- | --- |
| Activity feed | What did other members do that concerns me since this device last looked? | Orbit Notify, from Git history |
| Reminders | What is pending for me now: assignments, deadlines, votes, reviews? | Identity `reminders.list` |
| Review requests | Which agent pages wait for my review? | Identity `reminders.list`, new kind `page` |
| Agent notices | An agent session finished work and asks its operator to review it | `notify.review` request through `agent.mjs` |

The activity feed is event-based. Reminders and review requests are state-based. One pipeline in Notify merges all four sources, deduplicates them and decides which rows get a banner.

## 3. Activity feed

### 3.1 Read-only Git access

- The repository is the vault root, which Identity already requires. Allowed commands: `rev-parse`, `cat-file`, `merge-base`, `log`, `diff`, `blame`. Never fetch, pull, commit, check out, stash, run garbage collection or write inside `.git`.
- Environment: `GIT_OPTIONAL_LOCKS=0`, `GIT_TERMINAL_PROMPT=0`, `-c core.quotepath=off`, NUL-separated output, `windowsHide`, a timeout and a bounded `maxBuffer` on every call. The binary is Obsidian Git's configured `gitPath` when one is set, else `git`.
- Triggers: a change of the HEAD ref (stat `.git/HEAD`, the ref it names and `packed-refs` every 2 seconds), journal and workspace events, window focus, and a 60-second fallback. Debounce 1 second. At most one run at a time per device.

### 3.2 Cursor and batches

- Per device and actor, Notify stores a `cursor`: the last HEAD whose changes it fully analyzed.
- The first activation for an actor sets the cursor to HEAD quietly. Earlier history never floods the inbox.
- Each run reads `head`. If `head` equals the cursor, or `head` is an ancestor of the cursor, nothing happens and the cursor stays. Otherwise the run analyzes the batch from `base = merge-base(cursor, head)` to `head` as one net change. It then writes the new rows, their receipts and the new cursor in one save. A crash before that save replays the same batch; stable row IDs make the replay silent.
- If the cursor object no longer exists (rewritten history), the run adds one visible inbox notice that names the gap, then sets the cursor to HEAD.
- A large batch (more than 2,000 changed paths, or a run over its time budget) is split at commit boundaries in topological order, with a save after each part. The cursor never moves past unanalyzed commits. After three failed attempts the inbox shows a diagnostic and the run retries with backoff. It never rebaselines silently.

Why one net change per batch instead of one per commit: Obsidian Git commits every few seconds while a member types. Per-commit analysis multiplies the Git work and turns typo fixes, cut and paste, and half-typed states into false events. The net change from `base` to `head` is what actually changed for the reader since this device last looked. The commit log still tells who touched each path.

### 3.3 Inputs of one batch

1. `git log --no-merges --name-status -z -M base..head` with author email and date: who touched which path. A GitHub noreply email gives the login; any other email is an unknown sender.
2. `git diff --name-status -z -M base head`: the net status of each path (added, modified, deleted, renamed).
3. Skip every path that only the actor's own commits touched. Skip paths outside Identity's current scope, archived paths (`archivedPath`, including Obsidian's Excluded files), hidden and private paths, Orbit store paths other than `Agent/collaboration/events/*.json`, and Orbit-managed member pages (`orbit_kind: personal-tasks` or `personal-board`). Never read a skipped path.
4. Read file versions through one `git cat-file --batch` process: the old version at `base:<old path>` and the new one at `head:<path>`, at most 1 MiB each. A larger file produces a diagnostic row instead.

### 3.4 Classification

**Journal events** (new files in `Agent/collaboration/events/`). Parse each event; skip invalid ones and events whose `actor` is the reader. Each event yields at most one row, keyed by its event ID, with the first matching relation:

1. The comment text mentions the reader, by login, unique alias or `@all`: *mentioned you in a comment*.
2. Its parent comment belongs to the reader: *replied to you*.
3. A range thread root whose anchored lines (resolved at `head`, then blamed at `head`) the reader wrote: *commented on your text*.
4. A whole-document thread root, or a range root on lines that others wrote, on a page whose `Author` or `orbit_owner` includes the reader: *commented on your document*.
5. Its task is assigned to or owned by the reader, or its decision is owned by the reader: *commented on your task* or *commented on your decision*.
6. Its thread root belongs to the reader, or the reader commented earlier in the thread: *replied in a thread you joined*.

A later text edit of a comment that adds a mention of the reader produces relation 1 with the same row ID as the comment, so each comment announces a mention at most once. A decision that its owner closes with an outcome produces *decision result* for every eligible member and every voter. Ballots, reactions, member cards and legacy task events produce no activity: reminders already cover pending work.

**Markdown** (net-changed, allowed `.md` paths):

- *Mentions.* Count the reader's mentions (login, unique alias or `@all`) in the old and the new body. Front matter is excluded, and literals are masked as the scanner masks them. If the count rose by *n*, emit *n* occurrences from new lines whose normalized text is not in the old line multiset, preferring lines without a similar old mention line. The sender of an occurrence is the `head` blame author of its line; a line written by the reader is skipped. A line with a `#decision` tag marks the row as a decision request.
- *Assignment.* `orbit_assignees` in the front matter gained the reader: *assigned you to this page*.
- *Edits.* Diff the old body against the new one after stripping Orbit markers (`^orbit-…` block anchors and the `orbit-id`, `orbit-container-id` and `orbit-status` comments). Ignore whitespace-only hunks and hunks that only add or remove markers. For each hunk that removes or replaces lines, blame the removed lines at `base`. If one of them was the reader's, and another member wrote the replacement (blame at `head`), the row is *edited your text*. A pure deletion counts only when the reader did not touch the path in the batch. If the page's `Author` or `orbit_owner` includes the reader and other members added lines, the row is *edited your page*.
- Pure renames and moves into an archive produce nothing.
- When one sender changed more than 20 Markdown files in one batch, that sender's edit rows collapse into one summary row: *changed N pages, including yours*. Mention and assignment rows always stay separate.

### 3.5 Attribution

- The sender is the commit or blame author login, or the event `actor`. An unknown email shows as *Someone*. The observing device's own user is never shown as the sender of another member's change.
- When the page has `origin: agent`, the sender shows as *<alias> (Agent)*.
- The reader's own commits never produce activity for the reader. Pages that the reader's own agent wrote reach the reader through review requests (section 6).

## 4. Deduplication and banners

Every inbox row has two keys:

- `id`: the SHA-256 of the occurrence. Journal rows use the event ID. Mention rows use the path, the normalized line text and the occurrence index. Edit rows use the path, the sender and the batch `head`. Reminder rows use the reminder ID. A receipt per `id` makes replays, restarts, mirrored legacy events and repeated syncs silent.
- `group`: the fold key. Document rows (mentions, edits, assignment) fold by path and sender; comment rows fold by thread and sender; review rows fold by path; decision results fold by decision.

Rules:

1. A row is new when its `id` has no receipt for this actor on this device.
2. A new row gets a banner only if its group had no banner within the fold window: 30 minutes for document groups, 5 minutes for thread groups. Otherwise the existing inbox row updates its count and time. The inbox keeps every occurrence.
3. All bannerable rows of one run form one native banner. One row shows its sender and action; several rows show a count and the first row.
4. While the activity feed is healthy, reminder rows of the mention-candidate, decision-request-candidate and comment-mention kinds get no banner, because the activity feed announces the same events with a sender. An assignment reminder for a source path that activity announced within the fold window gets no banner either. If Git is unavailable, these reminders get banners as before.
5. Reminder IDs are stable per subject: one per task assignment (not per status, due date or co-assignee list), one per open decision vote, one per comment for comment mentions, one per path for review requests. Due-soon, overdue and expired-decision reminders keep their daily keys because each day is new information.
6. Previews stay off by default. A banner shows the sender and the action, for example "@bob mentioned you", not titles or text. With previews on, it adds the page title.

Upgrading changes reminder IDs once. Notify rebaselines current reminder rows quietly during the schema migration, so the upgrade itself sends no banners. Identity's device-local acknowledgements are keyed by the old IDs, so items acknowledged before the upgrade can show once more in the To do list.

## 5. Edge cases

| Case | Result |
| --- | --- |
| Typo fix in a line that mentions the reader | Count unchanged: no row |
| Cut and paste of a mention within one batch | Count unchanged: no row |
| Cut and paste split over two batches | The second batch counts one new mention; the fold window usually absorbs its banner |
| Same commit seen again after a restart or re-sync | Same `id`: silent |
| Page renamed or moved with its mentions | No count change: no row |
| A comment pins `^orbit-…` on the reader's paragraph | Marker-only change: no edit row |
| A member types for an hour (hundreds of auto-commits) | One edit row per fold window, with an updated count |
| Byte-exact legacy event copy | Same event ID: silent |
| `@all` from bob | Every other member gets a mention row; bob gets none |
| The reader's own agent writes a page for review | No activity (own commit); one review-request banner |
| Another member's agent names the reader in `orbit_reviewers` | Review-request reminder; a mention in the same page usually arrives in the same run, so both share one grouped banner |
| Page moved into an archive | No rows; earlier inbox rows stay |
| Obsidian closed for a week | One catch-up batch, one grouped banner, every row in the inbox |
| Two devices of the same member | Each device notifies once; there is no shared read state |
| Rewritten history | One visible notice, then a new cursor |
| Git missing or failing | Visible "activity unavailable" status; reminders still banner, including mention kinds |

## 6. Agent review requests

- A page that an agent writes in a Human area carries `origin: agent`, `status: review` and `orbit_reviewers: [<login>]`. `orbit_reviewers` is the only field that the plugins read. Vault rules can add a human-readable marker; TeamHub requires the red first line `> [!danger] Agent 撰写 · 待 <login> 审阅`, and its checker reports agent pages without `orbit_reviewers`.
- Identity lists one `page` reminder, "Agent page waits for your review", for each allowed page that names the actor in `orbit_reviewers` while it has `origin: agent` and `status: review`. The reminder disappears when a person removes `status: review`. Its ID is stable per path. A page whose `orbit_assignees` also names the actor shows one review row, not two.
- `notify.review` lets an agent session tell its operator directly: `{"operation": "notify.review", "summary": "...", "paths": [], "decisions": [], "tasks": [], "key": "..."}` through `agent.mjs`. Notify checks that every target exists and is allowed, records one `agent` row for the current actor and shows its banner at once. The review rows for the same paths share its group, so they do not show a second banner.

## 7. Storage

`<config>/plugins/orbit-notify/data.json`, schema 2, device-local and ignored by Git. Per actor it keeps the cursor, receipts (`baseline`, `pending`, `submitted`, `snoozed`, `failed`, `folded`), fold timestamps and at most 500 inbox rows. Rows hold kinds, logins, paths, line numbers, IDs and times, never comment text or quotations; the one exception is an agent notice's own summary (at most 200 characters). The inbox renders titles and previews from the live vault. Receipts of current reminders and of inbox rows always stay. Any other receipt expires after 180 days: the cursor has passed its activity, and a reminder that is no longer listed needs none. Schema 1 data migrates by keeping its receipts and rebaselining reminder rows.

## 8. Verification limits

Offline checks cannot prove macOS or Windows banner appearance, Focus and Do Not Disturb behavior, or delivery between two real devices. Record those as manual acceptance items, separately from passing offline checks.

`Notification.permission` inside Obsidian does not reflect the operating system. On 2026-10-21 a Mac reported `granted` while macOS had Obsidian's notifications denied: every banner was accepted by the host and then presented as "none" (the `usernoted` log shows `authorizationStatus: Denied`). A submitted banner is therefore not a delivered banner. Each member allows Obsidian once in System Settings → Notifications → Obsidian (Windows: Settings → System → Notifications); the inbox's banner test asks whether the banner appeared. On macOS, `/usr/bin/log show --predicate 'process == "usernoted"'` filtered for `md.obsidian` shows how each request was presented.
