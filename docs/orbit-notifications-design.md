# Orbit notifications: Git activity, reminders and review requests

Design for the unreleased Orbit Notify upgrade requested on 2026-10-20, extended on 2026-10-21 with task notices, review states, to-dos that complete their work and banners that name their item. The normative fields are in [CONTRACT.md](../Obsidian/orbit-collab-core/CONTRACT.md#notifications-and-git-activity); this page keeps the reasoning and the edge cases.

## 1. Goals and limits

- Tell each member promptly, with one short native banner, when other members' work concerns them: mentions (including `@all`), tasks assigned to them, comments on their text, documents, tasks or decisions, replies, edits to text they wrote, decision results, and agent pages that wait for their review or their revision.
- Let each pending item be finished where it is announced: a to-do offers the action that completes it, and reading it is not finishing it.
- Never announce the same occurrence twice on one device. Fold bursts into one banner. Never drop an occurrence silently: every occurrence reaches the inbox, and every failure is visible.
- Read Git; never write it. Apply the same scope, Archive, hidden-path and privacy rules as the rest of the suite.

Out of scope: server push, delivery while Obsidian is closed, read state shared across devices, email and presence.

## 2. Sources

| Source | Question it answers | Runs in |
| --- | --- | --- |
| Activity feed | What did other members do that concerns me since this device last looked? | Orbit Notify, from Git history |
| Reminders | What is pending for me now: assignments, deadlines, votes, reviews? | Identity `reminders.list` |
| Review requests | Which agent pages wait for my review or re-review, and which of my pages need changes? | Identity `reminders.list`, kind `page` (`page-review`, `page-rereview`, `page-revise`) |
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
3. Skip every path that only the actor's own commits touched. Skip paths outside Identity's current scope, archived paths (`archivedPath`, including Obsidian's Excluded files), hidden and private paths, Orbit store paths other than `Agent/collaboration/events/*.json`, and personal boards (`orbit_kind: personal-board`). Member task documents (`orbit_kind: personal-tasks`) are read, but only for their task blocks (section 3.4), never for mentions or edits. Never read a skipped path.
4. Read file versions through one `git cat-file --batch` process: the old version at `base:<old path>` and the new one at `head:<path>`, at most 1 MiB each. A larger file produces a diagnostic row instead.

### 3.4 Classification

**Journal events** (new files in `Agent/collaboration/events/`). Parse each event; skip invalid ones, events whose `actor` is the reader, and events of records that a deletion receipt hides (`journal.hidden`): a hidden comment, a comment in a hidden decision's discussion or under a hidden document root, and a hidden decision. Deleting only hides records and their event files stay, so the feed would otherwise announce content that its author took back. Each event yields at most one row, keyed by its event ID, with the first matching relation:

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
- Edit rows carry the size of the sender's edit: the lines they wrote and the lines their hunks removed (`added`, `removed`), so the inbox and the banner can say "+12 −3" without storing text.
- Pure renames and moves into an archive produce nothing.
- When one sender changed more than 20 Markdown files in one batch, that sender's edit rows collapse into one summary row: *changed N pages, including yours*. Mention and assignment rows always stay separate.

**Member task documents** (`团队/成员与分工/<member>/任务与待办.md`). These files used to be skipped entirely, so a task that bob created for the reader, in bob's or the reader's file, was never announced. Parse the task blocks of both versions of every changed member task document, after all other pages, and treat every old block in the batch as the task's earlier state, because a task keeps its ID when it moves between member files. A task whose assignees now include the reader and did not before, and that is neither archived nor done or canceled, gives one row: *assigned you the task*, kind `assignment`, reason `assigned-task`, keyed by the task ID, sender = the author of the task's metadata, meta or checkbox line (blamed at `head`). A block that cannot be parsed produces nothing rather than a guess.

### 3.5 Attribution

- The sender is the commit or blame author login, or the event `actor`. An unknown email shows as *Someone*. The observing device's own user is never shown as the sender of another member's change.
- When the page has `origin: agent`, the sender shows as *\<alias\> (Agent)*.
- The reader's own commits never produce activity for the reader. Pages that the reader's own agent wrote reach the reader through review requests (section 6).

## 4. Deduplication and banners

Every inbox row has two keys:

- `id`: the SHA-256 of the occurrence. Journal rows use the event ID. Mention rows use the path, the normalized line text and the occurrence index. Edit rows use the path, the sender and the batch `head`. Assigned-task rows use the task ID. Reminder rows use the reminder ID. A receipt per `id` makes replays, restarts, mirrored legacy events and repeated syncs silent.
- `group`: the fold key. Document rows (mentions, edits, page assignment) fold by path and sender; an assigned task folds with that task's assignment and deadline reminders (`task:<id>`); comment rows fold by thread and sender; review rows fold by path; decision results fold by decision.

Rules:

1. A row is new when its `id` has no receipt for this actor on this device.
2. A new row gets a banner only if its group had no banner within the fold window: 30 minutes for document groups, 5 minutes for thread groups. Otherwise the existing inbox row updates its count and time. The inbox keeps every occurrence.
3. All bannerable rows of one run form one native banner. One row shows its sender and action; several rows show a count and the first row.
4. While the activity feed is healthy, reminder rows of the mention-candidate, decision-request-candidate and comment-mention kinds get no banner, because the activity feed announces the same events with a sender. An assignment reminder for a source path that activity announced within the fold window gets no banner either, and neither does an assignment or deadline reminder of a task whose `task:<id>` group had a banner within the window. A task reminder that banners first holds that group, so the feed's assigned-task row folds into it. If Git is unavailable, these reminders get banners as before.
5. Reminder IDs are stable per subject: one per task assignment (not per status, due date or co-assignee list), one per open decision vote, one per comment for comment mentions, one per page, review state and round for reviews (the first round keeps the ID of the earlier per-path review reminder). Due-soon, overdue and expired-decision reminders keep their daily keys because each day is new information.
6. A banner names its item. Its title is the item of the first row (the page, with the section for a page line, or the task or decision), read live and cut to about 40 characters, else "Orbit". Its body says who did what and adds one line of context (due date, priority, review round, section, edit size), for example "Bob assigned you this task · Due Oct 28 · High". Inbox headlines use the same sentences with the item quoted. Previews stay off by default; with previews on, the body adds the start of the text (a comment, the line that mentions the reader) as plain text, at most 120 characters. Item names therefore always appear in banners, also on a lock screen; the previews switch decides only whether text appears.
7. Banners are composed from the journal, which can lag behind the Git feed by one poll. When a pending comment or decision row names a record that the journal has not loaded while its event file exists, the cycle asks Identity to refresh once for that row before deciding banners.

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
| Bob adds a task for the reader in bob's own task document | One assigned-task row from bob, with the task's due date and priority; no edit row for the reader |
| A task assigned to the reader moves from one member file to another | The old block counts as its earlier state: no row |
| The task's assignment reminder bannered first (Git arrived later) | The assigned-task row folds into the `task:<id>` group: one banner |
| A member deletes a comment thread, hiding it behind a receipt | Its events stay in the vault, but no row is produced for them, and rows already in the inbox show "Content deleted" |
| The Git feed reads an event that the journal has not loaded yet | One Identity refresh for that row, then the banner names the item |

## 6. Agent review requests

- A page that an agent writes in a Human area carries `origin: agent`, `status: review` and `orbit_reviewers: [<login>]`. Identity's review service keeps its state in the front matter (`orbit_review`, `orbit_review_round`, `orbit_review_decision`) and on its red first line, `> [!danger] Agent 撰写 · …`, which it rewrites with every step, so people and agents read the same signal. TeamHub's checker reports agent pages without `orbit_reviewers`.
- Identity lists one `page` reminder per page, review state and round: "Agent page waits for your review" (`page-review`) for each reviewer while the page is pending, "Revised page waits for your re-review" (`page-rereview`) for each reviewer once per revised round, and "Changes were requested on your page" (`page-revise`) for each author while changes are requested. Each one disappears when the review moves on; an approved page has none. A page whose `orbit_assignees` also names the actor shows one review row, not two. The page's review decision raises no vote, draft or deadline reminder, so a review is one to-do and one reminder banner, not a page row plus a vote. A decision counts as a review decision when a page under review links it through `orbit_review_decision`, or when its title starts with `审阅：` and its options are exactly `approve` and `revise`; the second test keeps the decisions of approved pages and of pages outside the scope quiet as well. Other decisions still ask for votes.
- `notify.review` lets an agent session tell its operator directly: `{"operation": "notify.review", "summary": "...", "paths": [], "decisions": [], "tasks": [], "key": "..."}` through `agent.mjs`. Notify checks that every target exists and is allowed, makes sure each review page among the paths has its review decision (best effort), records one `agent` row for the current actor and shows its banner at once. The review rows for the same paths share its group, so they do not show a second banner. After revising a page with changes requested, the agent reports it with `review.revised`; only people approve or request changes.

## 7. To-dos

The To-do list shows what waits for the reader. Two questions used to share one checkmark: "have I seen this?" and "is this done?". Removing a to-do by hand (`reminders.ack`) answered the first and hid the second, so work disappeared before it was done. The list now keeps them apart:

- **Read** is device-local and changes nothing else. Opening a row or taking its action marks it read; the checkmark toggles read and unread. Read to-dos move into a collapsed **Read** group and stay listed. Read marks live in the device's local storage (`todoRead`), at most 1,000; a mark whose to-do is no longer listed is dropped after 14 days.
- **Done** is the reminder's own condition. A to-do disappears only when its reminder does: the task is completed, the review moves on, the vote is cast. Each row therefore offers the action that completes it, with its linked effect: review steps through Identity's review service (the review decision, the page's state and its banner change together), **Complete** and **Set due date** through Board's guarded task update, **Convert to task** through Board's conversion dialog, the decision dialog for votes, drafts and expired decisions, and the thread for a comment mention. After a completing action the row stays hidden for up to 10 seconds while the reminder catches up, so it does not flash back.
- A mention or request that a task already records as its source gives way to that task's own to-do; an archived decision asks for no vote, and neither does a page's review decision (section 6). Reminders acknowledged with an earlier build stay hidden.

## 8. Storage

`<config>/plugins/orbit-notify/data.json`, schema 2, device-local and ignored by Git. Per actor it keeps the cursor, receipts (`baseline`, `pending`, `submitted`, `snoozed`, `failed`, `folded`), fold timestamps and at most 500 inbox rows. Rows hold kinds, logins, paths, line numbers, IDs, edit sizes (`added`, `removed`) and times, never comment text or quotations; the one exception is an agent notice's own summary (at most 200 characters). The inbox renders titles and previews from the live vault. Receipts of current reminders and of inbox rows always stay. Any other receipt expires after 180 days: the cursor has passed its activity, and a reminder that is no longer listed needs none. Schema 1 data migrates by keeping its receipts and rebaselining reminder rows. Row validation stays strict, so builds before 2026-10-21 refuse rows with edit sizes: the change is forward-only.

Per-device view state lives outside `data.json`, in Obsidian's local storage for the vault (`orbit-notify-device`): the banner-test answer, the open tab, the open state of the **Read** groups and the read marks of to-dos. Keeping it there leaves the strict delivery schema unchanged.

## 9. Verification limits

Offline checks cannot prove macOS or Windows banner appearance, Focus and Do Not Disturb behavior, or delivery between two real devices. Record those as manual acceptance items, separately from passing offline checks. The banners that name their item, the to-do actions and the assigned-task rows were checked in isolated hosts with stubbed native banners only; no real OS banner with the new titles and texts has been observed yet.

`Notification.permission` inside Obsidian does not reflect the operating system. On 2026-10-21 a Mac reported `granted` while macOS had Obsidian's notifications denied: every banner was accepted by the host and then presented as "none" (the `usernoted` log shows `authorizationStatus: Denied`). A submitted banner is therefore not a delivered banner. Each member allows Obsidian once in System Settings → Notifications → Obsidian (Windows: Settings → System → Notifications); the inbox's banner test asks whether the banner appeared. On macOS, `/usr/bin/log show --predicate 'process == "usernoted"'` filtered for `md.obsidian` shows how each request was presented.
