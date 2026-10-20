# Orbit Board

English | [简体中文](README.zh-CN.md)

A compact, theme-native workspace for Markdown tasks, member progress, mentions/requests and decisions in desktop Obsidian. **0.0.2 is unreleased. Update Orbit Identity, Orbit Board, Orbit Decisions and Orbit Comments together.** Linear/Notion interaction patterns are references, not a claim of full feature parity or a published Community Plugins listing. See the [changelog](CHANGELOG.md) and [collaboration protocol](../orbit-collab-core/CONTRACT.md).

## What it does

- **Tasks** shows the four core lists, **To do**, **In progress**, **In review** and **Done**, side by side as columns when the Board is about 880 px wide or more, and as stacked collapsible lists when it is narrower. **Backlog** and **Canceled** start collapsed and do not count toward progress. Once you use the header's list/board switch, the layout stops following the pane width. Grouping by assignee remains available.
- Task cards stay short: a checkbox and a Markdown/LaTeX title of up to three lines, then one row with assignee avatars (click to change), a due-date chip (red when overdue), subtask progress and the comment count. Priority colors the left edge, with a flag for high and urgent. On hover or keyboard focus, a small toolbar offers **Open in document**, **Edit task**, **Add subtask** and **Propose decision** (or **View linked decision**). An unassigned card with nothing else to show keeps no extra row: its "+" assignee chip and comment button join that toolbar. Elsewhere the "+" stays subdued until hover or focus, and read-only cards show none. Other fields live in task details.
- Subtasks appear as indented cards under their parent, joined by a thin line. The parent shows done/total progress and can collapse them; a subtask shown in another column names its parent.
- **Mentions & requests** lists, as rows grouped by document, every block that addresses a member: a heading's whole section, a list item with its sub-list, a paragraph, a callout or a whole document. Each row shows a granularity badge, a "file › headings" breadcrumb and the rendered Markdown block, including LaTeX, clipped to about ten lines with **Show more**. One-click buttons convert it to a task without changing the source, propose a decision, open the source or open its discussion.
- **Decisions** shows collapsible, counted **Open decisions** (Draft, In progress) and **Closed decisions** lists. Open rows carry a priority-colored left border; closed rows are muted.
- **Posts** collects the discussions on tasks, mentions, decisions and documents that concern a member, in collapsible sections per kind, with nested replies. It reads the same comment journal; there is no second store.
- The comment button on any card opens its discussion **inline, directly under that card**, in Obsidian's own Markdown editor with Live Preview. There are no comment popups or floating panels. Every comment control comes from [Orbit Comments](../orbit-comments/README.md).
- Search sits beside the tabs. One row of compact controls holds the member circles, **All**, **My tasks** (**Related to me** outside Tasks), progress and **Filters**, which shows how many filters are active; grouping and saved views open from Filters. Each tab keeps its own member filter: Tasks and Decisions start on all members, Mentions & requests and Posts on you.
- Routine work never shows corner popups. Errors from Board actions appear on the row or in the Board's status line; successful actions and background refreshes show no toast. Labels and diagnostics never show raw IDs or hashes.
- Shows member circles only for roster/self-registered accounts and the current actor, never accounts inferred solely from task text. Unknown assignments remain in source records and are shown as text; assignee grouping retains non-member-only tasks under **Other assignments**, not as extra member columns. No remote avatars are fetched.
- Keeps existing todos in their original Markdown. New tasks are managed blocks in each member's dedicated `团队/成员与分工/<alias> (@<login>)/任务与待办.md`, organized under one heading per status. Changing a task's status on the Board moves its block under the matching heading, and the task's comments appear under it as a list. This member document is canonical; earlier `Agent/collaboration/tasks/<uuid>.md` notes remain readable, not silently migrated.
- Indexes mentions and decision-request candidates through a structural Markdown scanner, **not model/AI reasoning**. Converting a mention creates a separate task with source context, filed in your own task document when you are one of its assignees, and **never rewrites the source**.
- Priority labels both tasks and documents. A note's `orbit_priority` applies to the mentions inside it, and Tasks priority emojis (🔺 urgent, ⏫ high, 🔼 medium, 🔽 or ⏬ low) set a todo's priority. A document's priority and permission controls sit in its group header under **Mentions & requests**.
- Supports whole-note tasks only with explicit `orbit_kind: document-task`. Execution fields stay in frontmatter, separate from `Author` contributors, explicit `orbit_owner` and editorial `status: review`; task updates preserve the body.
- Uses Identity's local reminder inbox, persistent status count and new-item status hints for assignments, missing deadlines, due-soon/overdue work, review, decision participation and comment mentions. There are no automatic reminder Notice popups; hints and acknowledgements are device-local, not remote notifications.
- Keeps filters, saved views, dependencies, comments, history and conflict controls, with advanced task fields collapsed by default.
- Exports the filtered Tasks or Mentions & requests to a fresh JSON Canvas 1.0 snapshot, with source links and included dependency edges; Canvas layout edits do not change tasks.
- Optionally uses Tasks 7.2+ for native checkbox completion and feature-detects a native Bases custom view. Neither integration is required for the ordinary Board view.

## Requirements and installation

- **Obsidian desktop 1.5.0+**; mobile is unsupported. Enable the matching [Orbit Identity](../orbit-identity/README.md) API v1 in the same vault. Writes require its GitHub noreply actor; a Board setting or roster entry cannot override that actor.
- **[Orbit Comments](../orbit-comments/README.md)** provides every comment button, inline thread, task-detail discussion and Posts thread. Without it, cards and rows have no comment button, and task details and Posts show "Enable Orbit Comments to read and write comments." Board refreshes its threads when Orbit Comments loads, reloads or unloads; unsent drafts are kept.
- **Orbit Decisions** is optional for proposals and voting controls. Its owner must explicitly open/conclude a decision and confirm applying a recorded result to a task.
- **Tasks 7.2+** is optional, with `apiV1.executeToggleTaskDoneCommand` available for recurrence-aware toggling. **Bases** must be enabled in a host that supplies its API for the custom view; older hosts retain the standalone Board.
- Enable Obsidian's **Canvas core plugin** to view exported canvases. Export uses the documented JSON Canvas 1.0 file format, not undocumented Canvas APIs.
- **Node.js 22.19+** and the complete sibling core/plugin sources for builds and offline checks. There are no package dependencies to download; Obsidian supplies the host API. The installer requires Bash.

Use an authorized disposable vault for this unreleased build. Close Obsidian before copying or replacing files. From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs
cd Obsidian/orbit-board
bash install.sh /absolute/path/to/test-vault
```

The shared builder produces `main.js`; `src/plugin.js` alone is not installable. The installer copies only built `main.js`, `manifest.json` and `styles.css` into an existing vault's `.obsidian/plugins/orbit-board/`. It requires a real `.obsidian` directory, refuses symlinked sources/destinations and refuses an existing installation unless replacement is explicit:

```sh
bash install.sh --replace /absolute/path/to/test-vault
```

Replacement stages the copy, preserves other plugin files and retains the old installation as `.obsidian/plugins/.orbit-board-backup.*`. Backups can contain local data: keep them private. With Obsidian closed, restore a reviewed backup as `orbit-board` to roll back. Never remove shared collaboration data as part of rollback.

For a custom configuration folder or manual installation, copy the same three files into `<config>/plugins/orbit-board/`, preserving local files and installation links. Use stable copies rather than links to a branch-switching checkout. Enable Identity first, then Board in **Settings → Community plugins**. The installer does not build, enable plugins, edit `community-plugins.json`, change sync settings or touch notes/history. Do not install into personal configuration merely to validate a checkout.

## Quick start and controls

The suite defaults to **Simplified Chinese**. Switch to **English** in Identity's local Language setting; this changes UI labels, not stored Markdown, logins, status identifiers or existing option text. The English labels below identify controls in that mode.

1. Run **Orbit Board: Open board** or use the ribbon icon. Review **Configure watched folders** before indexing sensitive material.
2. Use **New task**. Saving adds a block to the member's dedicated task Markdown, under its status heading, not a hidden journal-only task or a new per-task note. The editor shows title, status, people, priority and due date first; other fields sit under a collapsible **Advanced** section, and the footer names the document and heading where the task will be saved. **Add subtask** on a card prefills the parent and its assignees.
3. Click a task title for details and the inline discussion. **Open in document** opens the task where it is recorded: the member task document, the todo line or the document. Existing inline todos stay in their original files.
4. Select a member, **All** or **My tasks** to focus work; progress shares that row and excludes backlog and canceled tasks. Search sits beside the tabs. Use **Filters** for grouping, sorting, properties and saved views; Escape or clicking outside closes that panel without clearing filters. Switch list/board layout with the header control.
5. Review the rows in **Mentions & requests**. **Convert to task without changing the source** creates a separate task without rewriting the original paragraph, heading or list, and the row then shows **Converted to task**, which opens it; use **Propose decision** for a proposal instead.
6. Use **Decisions** for proposals and voting, **Posts** for discussions, and the comment button on any card to reply inline under it. **Open task Bases** opens `Agent/collaboration/tasks.base`; see its note-level limits below. Identity also provides a personal-board link in each managed member folder: `obsidian://orbit-board?member=<login>&panel=tasks` opens Tasks filtered to that member (`panel` also accepts `mentions`, `decisions` or `posts`, and `vault` is optional).
7. From **Tasks** or **Mentions & requests**, filter to 1–200 items and use the header's **Export visible items to a new Canvas snapshot**. The Decisions tab is not an export source.

| Command under `Orbit Board` | Behavior |
| --- | --- |
| `Open board` | Reuse an existing Board leaf or open a tab. |
| `New task` | Refresh Identity and open the editor when writes are available. |
| `Refresh shared tasks` | Refresh journal records and Board displays. |

The header's **Refresh watched folders** also rescans Markdown sources. Journal refresh is owned by Identity (five-second polling and focus); Markdown indexing follows watched-file changes and explicit scans. This is not Git transport. Any five-second Git synchronization is separate, explicitly configured **Obsidian Git** behavior; Orbit neither configures nor performs commits, pulls or pushes.

## Canvas snapshots

The header exports the current filtered **Tasks** or **Mentions & requests**, not the **Decisions** tab. Each export creates a fresh **`Agent/collaboration/canvases/<uuid>.canvas`** using the official [JSON Canvas 1.0 specification](https://jsoncanvas.org/spec/1.0/). An export must contain **1–200 unique task/candidate IDs**; empty or oversized selections are rejected. Existing canvases are never overwritten. Export requires a valid Identity actor and clear journal/workspace diagnostics.

- Native items have file cards linked to their source Markdown and an existing block anchor when available. **Without an anchor, the file card shows the whole note.** Export does not pin source IDs, add anchors, accept candidates or write tasks.
- Caption text cards show task title, people and status; legacy journal tasks have text captions rather than a native source file card. Dependencies become directed edges only when both items are included.
- **Layout, captions and groups are snapshots, not a task editor.** Moving a card between groups or editing its caption does **not** assign members or change task status. Export again for a fresh layout; it does not update an earlier canvas.
- Editing a linked file uses native Markdown editing and normal indexing. That is a source edit, unlike moving/editing caption cards; the snapshot captions/groups do not automatically follow it.
- Enable the **Canvas core plugin** to view the file. Orbit writes the documented file format and opens the file normally; it uses no undocumented Canvas APIs.

For automation, pass IDs from a fresh query to Identity's `api.request({ operation: 'workspace.canvas', ids, title })` or Board's `api.exportCanvas(ids, { title })`. `title` is optional: the API default is `Orbit tasks`, and a supplied title must be nonblank and at most 160 characters. The header uses `Orbit mentions & requests` for candidates. The result is `{ path, count, snapshot: true }`. Reacquire the relevant API per action and never invent IDs. If creation succeeds but history logging fails, inspect the reported file before retrying; another export would create another snapshot.

## Watched Markdown and task notes

Shared scope is stored in `Agent/collaboration/settings.json`. **New scopes watch all safe vault Markdown** (`watchedFolders: [""]`), exclude **`templates`, `attachments`, `tools`, `memory`, `guides`, `materials`, `collaboration`, `Agent/templates` and `Agent/attachments`**, and leave `rosterSource` empty; these defaults apply only while no settings file exists. An explicitly configured existing scope is retained unchanged; upgrading never silently broadens it. Board's folder dialog edits include/exclude prefixes, one vault-relative folder per line, with no wildcards. Managed task notes are included independently of watched folders, but protected paths and Identity/Obsidian exclusions still apply. The scanner stops beyond **5,000 notes** or **1 MiB per source file**; other collaboration storage is not task input.

Hidden/private/archive paths are protected; physical path aliases cannot bypass protected source folders or escape the vault root. Archived content (an `Archive` segment or Obsidian's Excluded files) is absent from every tab, count and Canvas export; **Include archived** only shows tasks flagged as archived, never the Archive folder. Invalid shared scope remains blocking until repaired and successfully revalidated; refreshing does not silently restore broader defaults. See [Identity's scope and exclusions](../orbit-identity/README.md#local-preferences-and-shared-scope). Optional `rosterSource` reads only backtick-quoted logins in a Markdown table's first column. It imports no roles and does not impersonate those members' self-joins.

| Source | Behavior |
| --- | --- |
| Existing Markdown checkbox | Indexed as a native todo in place. Explicit edits update that source, not a duplicate task database. |
| `@login` or unambiguous member-alias mention | A mention candidate, not automatically a task. It can appear in the addressed actor's local reminder inbox; it is not a remote notification. The mention covers the block that owns it: a heading's whole section, a list item with its sub-list, or a paragraph, callout or frontmatter-assigned document. Sub-blocks that only inherit it are not listed again; todos inside stay separate tasks nested under it. Code, comments, links and email-like text are not assignments. Use `@{alias with spaces}` for a multiword alias; ambiguous aliases do not pick a member. `@all`, `@所有人` and `@everyone` address every member, so such a block appears for each of them. |
| `#decision`, `#decision-needed`, `#决策`, `#待决策` | A decision-request candidate; no model interprets or decides it. |
| Promoted candidate | Creates a task block in a member's dedicated task document, retaining source context; **never rewrites, moves or pins the mention source as part of promotion**. |
| New Board/Agent task | A stable-ID block in `团队/成员与分工/<alias> (@<login>)/任务与待办.md`, under its status heading, with managed metadata, a readable line (parent, assignees, priority, due date, link back to the source heading) and Markdown content. The task's comments follow under `评论：` as `@login · time：text`, with replies indented. An unassigned subtask is stored beside its parent. |
| Explicit document task | `orbit_kind: document-task` opts the whole note into execution tracking through frontmatter, without requiring a primary checkbox or converting its prose. |
| Earlier per-task note | `Agent/collaboration/tasks/<uuid>.md` remains supported with its frontmatter and matching primary checkbox. |
| Legacy journal task | Remains readable/editable through Identity; it is not silently converted to Markdown. |

Managed task blocks retain a stable primary checkbox anchor and delimited metadata/content. Status changes move the managed block between sections, preserving unrelated prose and subordinate checklists. Missing/duplicate anchors or delimiters stop writes; never repair by regenerating a whole handwritten document. Earlier single-task notes still require `- [ ] Review proposal ^orbit-<uuid>` matching `orbit_id`. A stock Bases table has **one row per note, not one row per task block or checkbox**; use Board for tasks sharing a member document.

Scanning itself does not rewrite candidates. Source edits check the **full document hash**, not just a matching line, and fail if the document changed. Before a durable task/mention comment or decision link (not a standalone document comment), Identity pins a persistent ID; this may add `^orbit-<uuid>`, preserve an existing anchor with an ID marker, or use frontmatter `orbit_document_id` for a whole document. External changes are observed as history with `observedBy` and **`actor: null`**, not attributed to the member who scanned them. An unknown document author stays unknown.

Source writes recheck the actual `TFile`, its path/current lookup, the current scope and the captured actor **inside the `Vault.process` callback**, not only before asynchronous work. Moved, replaced or newly excluded sources stop the write. Duplicate unpinned items receive IDs that cannot collide with a pinned sibling, even if that sibling moved or changed text.

### Document tasks

A note is not an execution task merely because it has contributors, assignees, a review marker or a decision link. Opt in explicitly with **`orbit_kind: document-task`**. For example:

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

Keep the original body below the frontmatter. `orbit_assignees` is the explicit assignment list; `orbit_status` uses the task statuses listed below; `orbit_due` is empty or `YYYY-MM-DD`; `orbit_decision` is empty or an explicitly linked decision ID. A document task with no `orbit_status` is indexed as `backlog`, not inferred from `status: review` or its prose. A missing deadline stays missing and can produce a confirmation reminder. **No execution status or decision outcome is inferred.** Linking a decision does not apply it.

**`Author` is the canonical multi-contributor GitHub list, not an owner list.** `orbit_owner` is explicit ownership; adding a contributor with `document.author` appends rather than replaces and never grants ownership. `Author: []` prevents automatic actor attribution and legacy fallback. Scalar `orbit_author` is read only for compatibility when `Author` is absent; it supplies an owner only when `orbit_owner` is absent too. New native human notes receive `added`, `updated`, `Author` and `orbit_owner`, with no people tags. Agent `document.create` instead defaults to `Author: []`; its operator is the audit actor only, not an inferred author or owner.

Board edits and `task.update` / `task.toggle` for document tasks keep their writes in **frontmatter**, preserving the entire body and editorial **`status: review`**. Workflow edits, including `document.update`, update `updated` but preserve `Author`, including `[]`, without transferring ownership. The operator is recorded as audit actor, not appended as a contributor; use `document.author` for an explicit contributor append. They do not tick an unrelated checkbox, move the note into a member task document, or clear editorial review when execution reaches `done`. Guarded Identity `document.update` uses the current full `expectedHash`; it can also update assignment, priority, decision link and permission/editor metadata on ordinary documents, but execution status/due-date editing requires the opt-in. Source-document property controls are not a conversion command. See [CONTRACT.md](../orbit-collab-core/CONTRACT.md) for supported fields and revision guards.

### Completion and Bases

For inline todos, the checkbox toggle uses Tasks 7.2+ `apiV1.executeToggleTaskDoneCommand` when available, preserving Tasks recurrence behavior rather than approximating it. If the recurrence API is missing, completion of a recurring task is blocked; enable a compatible Tasks version or handle it in its source. Non-recurring tasks can use the guarded Markdown fallback. Orbit has no independent recurrence engine and never guesses a missing due date; a deadline-confirmation reminder does not schedule an occurrence. Recurring task-note completion through Board/Bases is refused: use an inline Tasks task, because cloning a managed note's primary identity is not supported. The completed inline occurrence retains its ID in either Tasks output order; repeated copies receive fresh IDs. Multi-line recurring blocks require completion in Tasks directly and a review of anchors, rather than guessing which occurrence owns continuation text.

Earlier single-task notes expose frontmatter/Bases fields and a matching primary checkbox; new member documents hold multiple managed blocks instead. Reconciliation never guesses the winner of an initial status/checkbox disagreement, and incompatible concurrent changes require review.

`tasks.base` includes a stock **Tasks** table and an **Orbit Board** custom view. Registration is feature-detected through Obsidian's Bases API; it is not a hard requirement or a substitute for the ordinary board. The custom view uses the Base's task-note results, caps display at 500 notes and offers source opening, completion and people controls. Native rendering, property editing and lifecycle behavior still need host verification.

## Task fields, filters and movement

| Field | New-task default / limit |
| --- | --- |
| Title / Status | Required title; `todo`. Status choices: `backlog`, `todo`, `in-progress`, `in-review`, `done`, `canceled`. |
| Assigned to | Current actor in the Board editor unless a column supplies another default; use the picker for one or more members, or none. Legacy tasks have one assignee. |
| Priority / Due date | `none` (`low`, `medium`, `high`, `urgent` available); no due date, or `YYYY-MM-DD`. A due date in the past turns the card's due chip red. |
| Description / Labels / Project / Cycle | Empty; description is Markdown, rendered in task details; labels are comma-separated in the editor. |
| Permission / Editors | Existing records default to `team`; `participants` limits local edits to participants/explicit editors, `owner` to the owner. Only the owner changes the policy. These are local collaboration guards, **not ACLs**. |
| Linked note / decision / dependencies | Empty. Links and dependencies are explicit; they do not schedule work or automatically conclude decisions. Native tasks retain their actual source path. |
| Rank / Archived | Board chooses a finite rank after known tasks, normally spaced by 1024; `false`. |

Inline todos support guarded title, status and people edits; advanced fields and rank editing belong to managed tasks, explicitly opted-in document tasks or legacy records. The editor disables unsupported inline fields instead of silently converting the source. The description field is plain Markdown text; the discussion composer is Obsidian's own Markdown editor with Live Preview. Use **Open in document** for structural edits to the source. Raw HTML is not executed by Orbit; Obsidian's renderer and enabled plugins govern links, embeds and previews. New tasks created through the Agent API use its documented defaults; see [CONTRACT.md](../orbit-collab-core/CONTRACT.md).

Initial filters are empty, grouping is **Status**, sorting is **Manual rank**, and **Include archived** is off. Property filters combine with AND; search is case-insensitive. **My tasks** includes tasks assigned to the current actor and unassigned tasks owned by that actor; contributor membership in `Author` alone does not qualify. Without an actor it matches nothing. **Unassigned** is also available. Member filters and the progress indicator are views of indexed data, not a role or access system.

Shared saved views contain filters, grouping and sort; `@me` stays symbolic for each reader. Only the owner can update a view; others save a copy. View names/search text are shared content. Layout, active tab, collapsed groups, archived visibility and unsaved drafts stay in memory, not shared preferences. Updates do not silently reapply changed saved views over active filters. Conflicted saved views cannot be applied or resolved here.

Drag cards across status or assignee columns, or change the status in the task editor or details. In **Manual rank**, Alt+↑/↓ reorders a focused managed or legacy task within its column, and Enter opens it; inline todos keep source order. Priority/due-date sorts do not offer manual reordering. Moves check the displayed revision; reordering does not change status or assignee. A missing numeric rank gap stops the action rather than partially renumbering tasks. There is no distributed lock or multi-record rollback guarantee.

## Posts

**Posts** groups discussions into collapsible **Tasks**, **Mentions**, **Decisions** and **Documents** sections with counts, newest activity first. A scope line names whose discussions you see: with a member selected, topics where that member is the author, owner, an assignee, an eligible voter or mentioned; with **All**, every discussion. Each topic shows a kind badge, a one-line Markdown title, a folder › file › heading breadcrumb, participant avatars, the comment count and the last activity time, with buttons that open the item or jump to its source. The nested reply thread is shown inline, folded to the latest three threads with **Show all N comments**; reply under any comment, or use **Write a comment** at the end. Posts keeps its own drafts and collapse state, separate from task cards.

**Posts includes arbitrary document threads, task/mention/request/decision discussions and unavailable topics**, not just topics still present in the task/decision index. Discussions whose source moved into the archive are left out; their comments stay in the journal. Text search covers titles, source labels and nondeleted, conflict-free comment text. Posts reads its topics through the API of [Orbit Comments](../orbit-comments/README.md) **0.0.1 Unreleased**, which provides the comment service, document/range threads as margin notes beside the text and a right-sidebar directory; update installed consumers together. Without Orbit Comments, the tab shows only "Enable Orbit Comments to read and write comments." **Open comment view** opens document threads in the Comments sidebar. **Open source** opens a topic's proven source. `api.openPosts({member?,text?})` navigates to this aggregate.

One comment journal and Orbit Comments' `renderDiscussion` serve all views. Root authors can **Resolve thread / Reopen thread**; a resolved root blocks new replies, not existing text/history, task state or voting. Own edits/deletes remain revision-guarded. If the topic, the reply target or your identity changes while you write, a short notice with **Review latest topic (keep draft)** appears, and posting waits until you review; it never posts or clears your text. Document threads use immutable root-comment IDs and captured source hashes/UTF-16 quotation/context, never arbitrary source rewrites or guessed replacement paragraphs. Drift/duplicate anchors are detached/ambiguous. Safe same-file renames work in-session; after a reload or on another device, a thread binds to the page at its captured path even after edits, so only a rename that this device did not see can require explicit owner reattachment, unless a unique existing document ID proves identity. See [the comments contract](../orbit-collab-core/CONTRACT.md#document-comments-and-consumer-api).

Monitoring shares Identity's existing protected scope: new defaults include safe-vault Markdown, but explicit configured scopes remain unchanged. Quotes/context are shared history; exclusions and uninstall do not erase earlier copies. Comments has no separate shared store or persistent draft recovery, and its margin notes and sidebar cards are not a Word/.docx implementation. An isolated host check on 2026-10-20 covered margin notes in Live Preview and Reading view and the Board's comment controls with and without Orbit Comments ([verification record](../../docs/orbit-upgrade-verification.md)); IME input, other themes and multi-device sync remain unverified.

## Discussion, decisions and failures

- The comment button, which carries the comment count, opens the shared discussion **inline, directly under** its task, mention, decision or Posts card, never in a popup or floating panel; clicking it again collapses the discussion and keeps the unsent draft. Task details show the discussion inline too. Every comment can be answered in place: replies form an indented thread, and each comment shows the author's avatar and alias in their member color, a relative time and an edited marker, with reply, edit, delete, resolve and reactions on hover. `api.openDiscussion(id,{anchor?})` opens the inline thread of a visible card; without Orbit Comments it reports "Enable Orbit Comments to read and write comments." Identified collaborators use the same journal, not a parallel store. Only a comment's owner can edit/soft-delete it. Earlier text remains in journal/history/Git; deletion is not erasure. In-memory drafts survive ordinary refreshes and collapsing, not closing the view or reloading; background refreshes do not interrupt Chinese input. Comment projections in managed task Markdown are derived: manually edited projections must be preserved and reviewed, not overwritten.
- The composer is Obsidian's embedded Markdown editor in Live Preview, so formulas, lists, code and links render as you type; Cmd/Ctrl+Enter posts and Esc collapses. Where the host does not provide that editor, a text area with a live preview below it is the fallback. Saved comments use Obsidian's native Markdown/LaTeX renderer, with generation-safe async rendering and Component cleanup. **Like AND Dislike** toggle one own reaction per comment/member; pressing the active choice withdraws to `neutral`. Reactions have independent causal revisions, never edit another person's comment, deduplicate counts and exclude conflicts until the actor explicitly resolves/withdraws them. They do not vote or change tasks. [Comments](../orbit-comments/README.md#placement-underlines-and-reactions) documents selection actions, suggested `Mod+Shift+M`, exact source mapping and stacked Identity-colored underlines.
- **Propose decision** opens Decisions with task context, the task's priority and draft status by default. A revised question requires a **new proposal**: saved definitions are immutable even in drafts. Linking alone does not change task status or conclude voting. Applying an outcome is a separate, reviewed owner action in Decisions. The final task write rechecks the live provider, owner and reviewed decision heads; this is not a distributed transaction guarantee.
- Native-source staleness requires a refresh and review. Journal task conflicts appear under **Needs resolution**, outside ordinary counts; the resolver must explicitly cover every conflicting field. Unknown fields fail closed. Comment owners can resolve supported own-comment conflicts; other people's text remains read-only.
- Missing/incompatible Identity shows an unavailable state; missing actor disables writes. Journal/workspace diagnostics block source edits. Keep corrupt originals and both sides of conflicts; never delete history to silence an error. A failed source edit may leave an intent history entry without a completion entry.

Board exposes API v1 for opening/filtering tasks and workspace operations. Reacquire `app.plugins.plugins["orbit-board"]?.api` for each action. Protocol and Agent request details live in [CONTRACT.md](../orbit-collab-core/CONTRACT.md), not a second Board storage implementation.

## Local reminders

Run **Orbit Identity: Show my reminders** or activate Identity's persistent reminder status count. Its **ReminderService** derives a local in-app inbox and new-item status hints, **not automatic reminder Notice popups**, from the current actor's locally available records: assignments and explicit mentions/requests, missing-deadline confirmation, **due soon within 3 days** / overdue reminders renewed daily, assigned document review, decision participation and comment mentions. Review reminders remain for assigned, nonarchived documents with `status: review` **even when execution is done/canceled**. Reminders never guess a date, accept a candidate, change task/review status or apply an outcome.

Comment mentions cover another person's nondeleted, conflict-free task/decision comments and document/range topics. Document/range reminders require the validated, currently allowed source binding of Orbit Comments' service and an unresolved, conflict-free root; without that service/binding, those reminders are omitted. No source reattachment or edit is inferred. **`reminders.list`** uses `kind: task`, `decision`, `document` or `page` (agent pages waiting for review); **Open item** uses Board, Decisions or the `orbit-comments` API respectively, and opens a `page` reminder's page. Whole-document task/review reminders remain `task`. Actor/scope invalidation and diagnostic errors immediately clear and re-render an open inbox instead of retaining stale actor content.

Identity's **`remindersEnabled: true`** default controls new-item status hints and their local `shown` receipt recording; disabling it leaves the inbox and pending count available and changes no shared state. **`reminders.list`** and **`reminders.ack`** use the same inbox. Shown/acknowledged receipts live in **`<config>/plugins/orbit-identity/reminders.json`** and must stay device-local; `shown` records a status hint, not proof of reading. Acknowledgement dismisses only that reminder revision on this device, not the work itself or another member's reminder. Other members receive only their own local reminders after shared data syncs and they run Obsidian/Identity. The optional [Orbit Notify](../orbit-notify/README.md) adds native banners for these reminders and for Git activity, such as mentions, comments and edits by other members. **No push, email or offline remote delivery, or verified multi-device acceptance, is claimed.** See [Identity's reminder rules](../orbit-identity/README.md#local-reminders).

## Data, privacy and limits

Identity manages member/weekly folders and canonical per-member task Markdown, plus **`Agent/collaboration/events/`, `index/`, `history/`, `member-folders/`, legacy `tasks/`, `decisions/`, `canvases/`, `members.json` and `settings.json`**, and `tasks.base`. Indexes/roster snapshots are derived; history and journal events are append-only. Legacy `.orbit-collab/events/` is still read and mirrored byte-exact into the new event directory without deleting originals; identical UUID events are deduplicated, disagreements block writes.

Watched source text, task properties, comments, filters, logins, ballots and earlier versions can be shared by your external sync. Exported canvases also retain captions, people, source paths and dependencies; linked file cards can expose a whole note when no anchor exists. A later source edit or exclusion does not erase an existing snapshot. Configure exclusions before scanning; local Identity preferences/baselines, reminder receipts and installation backups should stay device-local. Board writes no separate local settings file and stores no credentials; Identity owns the local reminder service. No model calls, telemetry, network requests, authenticated identity, Git commit/pull/push, live presence, push/email or offline remote reminder delivery are provided. Sync, backups and repository access remain your responsibility; this is not full Linear/Notion parity.

## Development and verification

From the repository root:

```sh
node Obsidian/orbit-collab-core/build.mjs --check
node --test Obsidian/orbit-collab-core/test/*.test.cjs Obsidian/orbit-identity/test/*.test.cjs
node --test scripts/release-policy.test.mjs
```

These offline entry points check generated bundles and shared/adapter/installer regressions; coverage is still being extended, so no fixed test count is promised. Run these checks on the integrated current sources; no earlier result establishes that this upgrade passed, nor does an offline pass establish host acceptance or release approval. See [core verification and release status](../orbit-collab-core/README.md#verification-and-release-status). **Host UI interaction, native Markdown/Canvas/Tasks/Bases rendering and interaction, local reminder UI and cross-device sync/delivery remain unverified.** Drag/drop, keyboard access, themes, stale-source races and plugin reloads need an isolated desktop vault; syntax/LSP output is not host acceptance. Do not use private records or paid model calls for checks.

## Refresh feedback

Background refreshes never show popups: periodic Identity failures stay in its status bar and diagnostics. Errors from Board actions appear on the affected row or in the Board's dismissible status line, dialog errors inside the dialog, and discussion write failures beside the retained draft. Successful actions, including saving a shared view, show their result in place without a toast. A popup remains only for an explicit command or link that fails while no Board view is open. Configure external Git notifications separately; Orbit does not control Git transport.

## Uninstall

1. Preserve needed drafts, disable Board in Community plugins, and close Obsidian.
2. Remove only `<config>/plugins/orbit-board/` (only the link for a linked installation). Remove `.orbit-board-backup.*` only after reviewing its contents.
3. Keep native notes, `Agent/collaboration/` and legacy `.orbit-collab/events/`; other plugins/collaborators use them. Removing Board leaves tasks as ordinary Markdown and does not erase comments/history or Git copies. Shared-history cleanup requires separate authorization.

## License

[MIT](../../LICENSE) © 2026 Orbit Labs contributors.
