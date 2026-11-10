# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased
Toward Orbit Collab 0.1.0 (not released; installed in TeamHub as development build 0.1.0-dev.4).

- **An update keeps the board open (0.1.0-dev.4).** Board closed its open tabs whenever it was unloaded, so every update through Orbit Sync closed an open board. The tab now stays and Obsidian opens it again when the plugin loads.
- **Project root.** `projectRoot` in `data.json` (a team setting; default `项目`) names the folder whose subfolders the project picker suggests. Existing `project` values stay. A new task's destination names the member's actual task list, wherever the member folder is.
- **Newest first.** The Tasks sort **Newest first** (`created`, the new default) lists tasks by when they were created (`createdAt`, else a timestamp rank, else the higher rank). New tasks also come first in **Manual order** (rank before every other), ties in every sort go newest first, **Recently updated** uses a member task's `updatedAt`, and Mentions sorted by **Title** put pages whose names begin with a date first, newest first. Builds before 0.1.0 read the `created` sort as unknown and show **Manual order**.
- **Admins without the wait.** Admin actions on others' tasks, permissions and discussions no longer wait for members' updates; task History shows the admin, with the Admin chip, for changes written in the owner's name.
- **One redraw per change (0.1.0-dev.4).** One change fires several events; open Board views now redraw once per animation frame for all of them.
- **Task history shows a change once (0.1.0-dev.4).** History keys an observed change by the fields that differ, so a whole record of an older build and a field-only record of the same change by another member show as one entry.
- **Diagnostics (0.1.0-dev.4).** Slow and failed redraws are reported to the suite's diagnostics (`board.render`, `board.render-failed`).
- **Faster redraws (0.1.0-dev.4).** Document property controls no longer list every record for each row, the discussions in a view share one listing of comments, and lookups of deleted or renamed pages use an index. On a copy of TeamHub a redraw of Mentions & requests takes about 0.1 s instead of 0.9–1.0 s, Decisions 0.1 s instead of 0.27 s, Tasks 0.04 s instead of 0.1 s.
- **Related to me is precise (0.1.0-dev.5).** One definition per kind (`relevance.js`, shared with the agent bridge): Tasks lists tasks assigned to you and those you own while they wait for you, never inline to-dos of documents you merely own or edit; Mentions lists blocks whose own lines name you, without inherited people, `@all` (unless **Include @all**, kept on this device) or mentions already converted into or linked to a task; Reviews lists pages waiting for you, with **All I am involved in** as a member option; Decisions lists your drafts, votes you have not answered, votes waiting for you and closed votes you took part in; Posts lists topics you commented in, were mentioned in by others or own. Tab counts follow the same rules.
- **Long lists draw in pages (0.1.0-dev.5).** Task groups and lanes, Mentions groups, Posts groups, Decisions and Reviews lanes draw 30 rows and add 30 more as you scroll; a folded Mentions group builds its rows when first opened; cards and rows off screen skip layout.
- **Redraws only for changes (0.1.0-dev.5).** The Board keeps one snapshot per data revision and redraws a tab only when its data or the view changed; counts are reused; search waits for a pause in typing and skips input-method composition; a cancelled drag, a no-op action or leaving a filter control draws nothing.
- **One unreadable note no longer stops the Board (0.1.0-dev.5).** With Orbit Identity's quarantine, a note that cannot be read is named in one warning line and only that note refuses edits; everything else stays writable.
- **Fixes (0.1.0-dev.5).** Dragging a card between member lanes changes only those two members; a drop between nested cards ranks the task among its own siblings; task History no longer shows rows twice; the date picker reads 周天 as Sunday; assigning members in the Bases view reports errors and checks the assignees it started from.
- **Relations when a task is created (0.1.0-dev.5).** The task dialog has a **Relations** section: parent, subtasks (existing tasks to adopt and new titles typed in place), related tasks and prerequisites. Each picker lists formal tasks and says why one cannot be chosen (a cycle, a prerequisite between a task and its own parent or subtask, a to-do whose parent is its indentation, no permission). Task details show and edit the same four; a related task stored on the other task is removed there, and a refusal names that task.
- **Whiteboard (0.1.0-dev.5).** A third Tasks layout (**View options** → **Whiteboard**) shows the filtered tasks as cards on a plane: pan by dragging or scrolling, zoom with Ctrl/Cmd + wheel or the buttons (25–200 %), **Fit to window**. Drag a card to move it; drag from its handle to another card and choose **As subtask**, **Finish this first** or **Relate**; select an edge and press Delete or ✕ to remove it. Parents are solid lines, prerequisites arrows, related tasks dashed, and edges on a cycle red. Positions are saved per device in the store and shared with the team; tasks without one are arranged automatically, and **Tidy layout** saves that arrangement for everyone.
- **History shows rolled tasks (0.1.0-dev.5).** A task's History names the quarterly page its closed task moved to, and says when a reopened task moved back to the task list.
- **Removed (0.1.0-dev.5).** The hidden **Include archived** switch (the status filter's **Archived** remains) and the **Converted to task** badge on mentions, which now leave the Mentions tab once converted or linked.

## 0.0.9 — 2026-10-29
Released with Orbit Collab 0.0.9. Round "Feature 3": Related to me by default, folded and time-ordered Mentions and Discussions, admin controls.

- **Related to me by default.** Every tab (Tasks, Mentions & requests, Reviews, Decisions, Posts) starts on **Related to me**, and **Reset filters** returns to it. It follows Orbit Identity's current account, also when that becomes known after the Board opened or changes. The toggle reads **Related to me** on every tab; on Tasks it means assigned to you, owned (created) by you, or listing you among its editors; on Mentions it still means mentions of you; on Decisions a vote open to everyone (no voter list) counts for every member. Links that open one item (a discussion, a review card) switch that tab to **All** only when **Related to me** would hide it.
- **Mentions folded and newest first.** Mention groups start folded (one you open stays open). With **Latest mention** (formerly Latest activity) documents and the top-level mentions inside them are ordered by the newest time Orbit Notify notified you about a mention, re-sent rounds included; documents without such a time follow by activity. Without Orbit Notify 0.0.9 the order stays by activity.
- **Discussions folded and by newest comment.** Discussion groups start folded. Groups and the threads inside them are ordered by their newest comment (when it was written, not edited or resolved), newest first, task and decision groups included; the card's time shows that comment.
- **Admins.** The team's admins (its maintainers) close task and decision discussions like the person in charge, resolve or reopen document threads others started, archive and unarchive every decision and change every task's permissions. Changes that write into another member's item stay disabled, with the waiting members in the tooltip, until every member runs Orbit Collab 0.0.9 or later.

## 0.0.8 — 2026-10-29
Released with Orbit Collab 0.0.8. The build includes the shared fixes for store layout 2 (member folders, history packing), the property model's new notification properties and the shared translations; Board itself did not change.

## 0.0.7 — 2026-10-29
Round "Feature 2", with the maintainer's review decisions: the person in charge can resolve a whole discussion, and a new subtask follows its parent's lane.

- **Resolve discussion.** The person in charge of a task (its owner or an assignee) or of a decision (its owner) can close the whole discussion with **Resolve discussion**, also while other members' conversations are still open: it resolves the conversations they started and, unless one of them is already the newest comment, adds a resolved closing note ("Marked this discussion as resolved."), and the discussion moves to Resolved. Any newer comment, a reply included, reopens it; while it is closed, only the member who closed it has **Reopen**, which reopens the closing note. Other members still resolve only their own conversations.
- **A new subtask follows its parent.** A task dropped on another card also moves into the lane it was dropped in, as a move between lanes does: grouped by status it takes that column's status, grouped by assignee that member. **Unassigned** and **Other assignments** never change its assignees. **Make subtask of…** moves it into its parent's lane the same way.
- **License.** The build's license notice names Orbit Labs.

## 0.0.6 — 2026-10-29
Round "Feature 2": resolved discussions move to Resolved, tasks nest by drag, related items become sortable lists, and mentions link to existing tasks.

- **Author.** The plugin's author is Orbit Labs; Obsidian's plugin list no longer says "Orbit Labs contributors".
- **Resolved discussions.** In Discussions, marking a task, mention or decision discussion as resolved now moves it to Resolved, as document threads already did. A topic is resolved when every conversation started in it is resolved; while other members' conversations stay open, the card offers **Resolve my comments**.
- **Drag to make a subtask.** Drop a task card on the middle of another card to make it that task's subtask (the target says where it lands); drop near a card's edge to reorder as before; drop a subtask in a group's free space to make it a top-level task again. Cycles, mentions, inline to-do lines and tasks you may not edit are refused with the reason. For the keyboard, the card menu has **Make subtask of…** and **Make top-level task**.
- **Sortable lists.** Task details show subtasks, related documents, prerequisites (Blocked by and Blocking) and linked mentions as one kind of list row: a grip on hover, a checkbox or icon, the title, its state and people. Drag a row by its grip, or use Move up and Move down (Alt+Arrow), to set the order; it is stored (the subtasks' rank, `links`, `blockedBy`, `mentions`). The task editor shows related documents and prerequisites the same way.
- **Link a mention to a task.** In the Mentions tab, **Link to task** links a mention to an existing task instead of creating a new one; the card then shows the linked task. Task details list their linked mentions, with × to unlink.
- **Store layout.** Follows the collaboration store's layout: from `Agent/collaboration/` to `collaboration/` at the vault root once the team moves the store (the task Bases, earlier task notes and decision notes).

## 0.0.5 — 2026-10-27
Released with Orbit Collab 0.0.5. The build includes the shared translation that Orbit Sync's new status line uses; Board itself did not change.

## 0.0.4 — 2026-10-26
Round 6 ("Bug Fix 3"): task relations no longer break when a document or task is renamed.

### Fixed

- Related documents and source notes of tasks follow renames and moves, of files and of whole folders, on every device: the Board shows and opens them at their new place, each member's device updates the stored links in that member's own task note (right after a move, when new moves arrive and at startup), and any later edit of a task stores them too. Moves are ordered by Git history, so members' clocks being minutes apart no longer breaks a chain of moves, and a deleted note is never relinked to another note that merely has the same name.
- A subtask's parent line follows the parent's new title.
- A task's history lists moves of its related documents and its source note ("Related document “A” moved to “B”", with who and when), without notifications; moves are no longer recorded as changes of the task's source.
- Properties that Board writes (member task notes, new documents) follow the standard order.

## 0.0.3 — 2026-10-23
### Changed

- **View options** can be team settings: where Orbit Sync shares them, a change applies to open boards at once, without a reload. No stored option names a member, so one shared setting still shows every member their own panels. On a member's device, **View options** says "Team view · changes this session are not saved" and adjustments last for the session only.

## 0.0.2 — 2026-10-22

First release of Orbit Board: personal tasks, mentions, reviews, decisions and discussions in one theme-native workspace.

### Changed

- Decisions tab: the lanes follow the vote as every device computes it (Identity's computed vote state). A vote past its effective deadline moves to **Closed** with the result the votes or a tie-break gave, or with what it still waits for ("Tied, waiting for {name}", "No votes by the deadline"); a vote that runs on because nobody or too few voted reads "No votes by the deadline, extended to {date}". Nothing is written when a deadline passes, and the tab renders again at the next deadline. The linked-decision chips in task details read the same states.
- Decisions tab: a closed multiple-choice card shows its final counts ("Result: A 3 · B 2 · …") instead of "No recorded outcome", and an open single-choice tie shows a **Tied** chip.
- Task details list every decision linked to the task (**Linked decisions**): the task's own linked decision first, then the decisions that link the task through their linked task or, with decision format 2, their links. The card's ⋯ menu offers each of them by name.
- Task fields are the controls their functions need, in the editor and in place in the details' **Properties**: Live Preview description; **Status** with **Archived** (stored as `archived: true` beside the status; the **Archived** checkbox and the **Include archived** switch are gone, the status filter has **Archived**); **Related documents** chips in the basic fields (several notes at once; one for journal tasks; **Linked note** is gone); label chips with suggestions; a project combobox with **New project**; a recurrence control (canonical `daily` … `every N weeks`, older free text kept until replaced); parent task and linked decision pickers; **Blocked by** as rows with **Add prerequisites** (multi-select, cycles disabled) and a **Blocking** list. **Rank** is no longer a field. New and converted tasks start with empty optional fields; inline todo lines show only title, completion and people.
- Posts is the home of comment threads: grouped by document like Mentions, with **Unresolved / Resolved / All** and **This note** filters, the passage rendered as in the note, and card clicks that go to the passage (document threads), the task details (tasks, mentions) or the decision details.
- Mention cards and inline task text render their source block as it reads in the note: a nested item's indentation never becomes a code block, and math and code keep their delimiters.

### Added (2026-10-22)

- `api.openTask(id, { commentId })` opens task details with the discussion scrolled to that comment and flashed; `api.openThread({ topicKind, topicId, commentId })` opens Posts on that card. Both resolve `true` once shown and `false` after an inline error.

- The Board view keeps its header fixed and scrolls only its content, in one region per list or lane. The header has two rows: tabs with counts (Tasks, Mentions & requests, Reviews, Decisions, Posts), search, **View options** and **New task**; then members, **My tasks**, removable filter chips, progress, the **Mentions as circles** toggle and **More actions** (⋯: Refresh, Open task Bases, Export visible items to Canvas, Scan scope…, shared views, Save current view…).
- **View options** holds the layout, grouping, one sort per tab (Tasks: manual order, priority, due date, recently updated, title; Mentions: latest activity, title; Reviews: latest change, title; Decisions: priority, deadline, recently updated), **Show backlog and canceled**, **Mentions as circles**, property filters and the shared view. These choices are remembered on this device.
- Tasks: status lanes that scroll on their own, or one list with sticky group headers. Clicking a card opens its source at the task line; a task in a member task document or an earlier task note opens its details instead. **Open details** (panel icon) and **More actions** appear on hover. Drag cards to change status or assignee, or within a lane to reorder them (the Board switches to **Manual order** first). Cards show priority as a chip instead of a colored edge, and up to two linked-document chips.
- Mentions & requests: one scrolling list of cards grouped by document under sticky headers. A card shows the complete rendered block behind **Show more**, without repeating the file name in its breadcrumb. A note assigned as a whole is one **Document** card with the complete note behind **Show full document** and a **Contains N tasks** chip; prose inside a listed block no longer appears as extra rows. Converting a mention opens the **Convert to task** dialog instead of creating the task at once.
- Decisions: two lanes, **Active decisions** and **Closed**, instead of nested lists. Clicking a card opens the decision's note (a review decision's page); **Open details** opens the decision dialog; **+** creates a decision. Review decisions show a **Page review** chip, their page's state and a **Review trajectory** icon; archived decisions move into one collapsed **Archived · N** group at the end of Closed, and the card menu offers **Archive** / **Unarchive** to the owner.
- Posts: one list under a sticky kind filter (All, Tasks, Mentions, Decisions, Documents) instead of four sections; threads show the latest two comments behind **Show all N comments**, and the breadcrumb no longer repeats the file name. A thread you just deleted keeps its card with **Undo** for a few seconds; an archived decision's thread is read-only.
- Task details: the main column beside a **Properties** panel with inline status, assignee, priority and due-date controls, and a **Linked documents** section; footer **Open source**, **Copy link** and **Edit**. The task editor shows a large title and description, the core fields in a grid and the rest under **More fields**.
- Threads on cards and in task details fold to the latest comment behind a one-line summary. Deleting your own comment has two levels: **Delete** with **Undo** (a comment with replies stays as a placeholder), and **Delete permanently** with a confirmation and **Undo**.
- Task details **History** says what changed in the source, in passive wording beside an eye icon instead of an avatar: the fields ("Status changed"), "The source text changed", a source that moved, appeared or was removed, and when the task was first recorded. The eye's label names the member whose device recorded the change and says who made it is unknown; Board actions keep their author's avatar. Records in which nothing changed for the task are left out, which hides the older noisy entries; one change seen by several members shows once, at the earliest time; an unpinned item whose ID changes when edited shows its changes but not its appearance or removal. History reads further back (200 records) and also lists checkbox and status reconciliations.
- Alignment pass: lane and group headers, cards, list rows and empty lines share one column edge with a 12 px content inset. The review round chip moves to the start of the card's meta line; search, **View options** and **New task** wrap together at medium widths; mention circles apply only to the Mentions tab, so comment bodies keep full @mention pills. In task details, list bullets, the fold chevron, the comment row, **Add a description** and **History** start on one edge, and each property label lines up with the first line of its value.

### Added

- **Reviews** tab: agent pages under review in four lanes (Pending review, Changes requested, Revised · awaiting re-review, Approved in the last 30 days). Cards show the state, round, folder, people and comment count, offer the steps you may take now (**Approve**, **Request changes**, **Mark revised**; **Reopen review** in the ⋯ menu), and move between lanes by drag and drop. **Review trajectory** opens the page's review history as a Git-graph-like timeline.
- **Convert to task** dialog for mentions and requests: the quoted source block, a **Source:** link and the task editor prefilled with title, assignees, priority and a due date one week out. The source only gains a block ID; the dialog says so when that fails. Afterwards the Board shows "Created task “…”" with **Open details**.
- Date picker for due dates in the task editor and task details: typed dates (`10-28`, `明天`, `next Monday`), quick choices and a Monday-first calendar. New tasks are due one week out, with a quiet note until you change or confirm the date.
- **Linked documents** in task details and on cards: tasks in member task documents link up to 20 notes through a note search.
- `api.openReviews(path)`, `obsidian://orbit-board?review=<path>` and `panel=reviews`; the plugin's `promote(record)` resolves with the created task, or `null` when cancelled.
- The status line takes an action button (for example **Open details**) and then stays longer while you point at it or focus it.
- **Mentions as circles** (on by default): every @mention inside the Board shows as a small initials circle in the member's color; turn it off to see full `@names`.
- `obsidian://orbit-board?…&task=<id>` opens a task's details, and **Copy link** copies such a link.
- `<config>/plugins/orbit-board/data.json` stores the view options on this device, including whether the Decisions tab's archived group is open.
- Older history on request: **Show N older decisions** at the end of the Decisions tab's Closed lane and **Show N older discussions** at the end of Posts load, for this session, the settled decisions and threads that Orbit moved into history packs (the number is left out while a filter narrows the list). A linked decision that is still packed shows **Loading decision** in task details, then the decision; **View linked decision** loads it before its dialog opens.

### Fixed

- **Scan scope**: an empty **Include folders** field now saves the whole vault (`[""]`); before, it saved `[]`, which scanned nothing.
- `api.openDiscussion(id)` opens the task details when no card is on screen.
- Typing a year into the due date of task details no longer saves after each digit and cuts the input off: dates save only on an explicit choice.

### Removed

- The **Filters** panel and button, the large workspace heading, the standalone header icons, the move and rank buttons on cards, **Open in document** (now **Open source**), and the priority-colored card edges and flags.

### Earlier changes

- Comments come from Orbit Comments. Without it, cards and rows have no comment button, and task details and Posts show "Enable Orbit Comments to read and write comments." Threads refresh when Orbit Comments is enabled, reloaded or disabled; unsent drafts are kept.
- A block that mentions `@all`, `@所有人` or `@everyone` appears in Mentions & requests for every member.

- Posts hides discussions whose source moved into the archive; their comments stay in the journal.
- Unassigned task cards with nothing else to show no longer spend a row on the "+" assignee chip: the "+" and the comment button join the hover and focus toolbar. In a meta row with other content the "+" stays subdued until hover or focus, and read-only cards show no "+".

- Tasks: show To do, In progress, In review and Done side by side as columns when the Board is about 880 px wide or more, and as stacked collapsible lists when narrower; using the list/board switch stops the automatic switching. Backlog and Canceled start collapsed and no longer count toward progress.
- Make task cards concise: a checkbox and a Markdown/LaTeX title of up to three lines, then one row with assignee avatars (click to change), a due-date chip (red when overdue), subtask progress and the comment count. Priority colors the left edge, with a flag for high and urgent. Project, cycle, labels, rank, permission, dependencies and archive state move to task details.
- Replace the three-dot menu, move icon and rank arrows with a small hover/focus toolbar: Open in document, Edit task, Add subtask and Propose decision / View linked decision. One jump button opens the task where it is recorded; "Note linked" is no longer a separate item. Move tasks by dragging or with the status selector; in Manual rank, Alt+↑/↓ reorders a focused card and Enter opens it.
- Show subtasks as indented cards under their parent with a connector line. The parent shows done/total progress and can collapse them; a subtask in another column shows "↳ parent title". Add subtask prefills the parent and its assignees.
- Task editor: core fields first, the rest in a collapsible Advanced section, help in tooltips and placeholders, Rank only in Manual rank; the footer names the member task document and status heading where the task will be saved. Task details get a concise header, one jump button, the linked note as a plain link and the discussion inline.
- Mentions & requests: rows grouped by document, ordered by recent activity, under collapsible headers with file, folder, count and document priority; the document's priority and permission controls moved there. Each row shows a granularity badge (Section, List, Paragraph, Quote, Document, Request), a "file › headings" breadcrumb and the full Markdown/LaTeX block, clipped to about ten lines with Show more / Show less. One-click buttons convert to a task, propose a decision, open the source or comment; a converted mention shows "Converted to task" and opens the created task.
- An @mention on a heading covers its whole section and one on a list item its sub-list; sub-blocks that only inherit it are no longer listed separately, while todos inside stay separate tasks. Mentions inherit the document's `orbit_priority`, and Tasks priority emojis set a todo's priority.
- Decisions tab: collapsible, counted Open decisions (Draft, In progress) and Closed decisions lists, sorted by priority and recent change; single-line rows with the status chip and title vertically aligned; open rows get a priority-colored left border and closed rows are muted. The "Filter by member" tooltip no longer covers the list.
- Posts: collapsible Tasks, Mentions, Decisions and Documents sections with counts, newest activity first, under a scope line naming whose discussions are shown. Each topic shows a kind badge, a one-line Markdown title, a folder › file › heading breadcrumb, participant avatars, the comment count and the last activity, with buttons to open the item or its source. Threads show inline, folded to the latest three with "Show all N comments"; reply under any comment or with Write a comment. Posts drafts and collapse state are independent of task cards.
- Open every discussion inline, directly under its task, mention, decision or Posts card, never in a popup or floating panel; clicking the comment button again collapses it and keeps the draft. The composer is Obsidian's own Markdown editor with Live Preview (Cmd/Ctrl+Enter posts, Esc collapses), with a text area and live preview as fallback. `api.openDiscussion(id, {anchor})` opens a visible card's inline thread. Background refreshes no longer interrupt Chinese input in comment editors.
- Header: one aligned row of 28 px filter chips; Filters shows an icon and the number of active filters. Each tab remembers its own member filter: Tasks and Decisions start on All, Mentions and Posts on the current member.
- `obsidian://orbit-board?member=<login>&panel=<tasks|mentions|decisions|posts>` opens that tab filtered to the member; the `vault` parameter is optional.
- No popups for routine work: errors from Board actions appear on the row or in a dismissible Board status line that names the action; background refreshes and successful actions, including saving a shared view, show no toast. Labels and diagnostics no longer show raw IDs or hashes.
- Translate the Bases view and the remaining journal, comment and Canvas error messages into Simplified Chinese; Chinese stays the default.

- Use native live Markdown/LaTeX rendering for comment drafts/edits/saved text with stale-render cleanup, plus Like AND Dislike and actor-owned neutral withdrawal/conflict handling. No comment reaction changes task/decision state. Document Comments selection actions, suggested hotkey and stacked underlines; native-host acceptance remains outstanding and versions stay unchanged.

- Aggregate arbitrary document, task, mention/request, decision and unavailable topics in Posts from the one comment journal, with participant/author/mention and text filters, source links and standalone Comments navigation. Expose `api.openPosts`; reuse root-author resolve/reopen and guarded shared discussion actions. Document/range anchors never rewrite arbitrary source Markdown, and configured scope stays unchanged. Add offline aggregation/draft/provider regressions; real sidebar/native rendering still needs acceptance.

- Add explicit whole-note tasks through `orbit_kind: document-task`. Store assignees, execution status, due date and decision link in frontmatter; guarded edits preserve the original body and editorial `status: review`, without guessing status or applying an outcome. Document-task identity uses `orbit_document_id`, not an unrelated checkbox.
- Separate canonical multi-contributor `Author` from explicit `orbit_owner`; explicit `document.author` edits append rather than replace or grant ownership. Workflow edits, including `document.update`, preserve `Author` (including `[]`) and record the audit actor without appending a contributor. Explicit `Author: []` blocks automatic actor attribution/legacy fallback. Clarify native human-note dates/owner without people tags, Agent `document.create`'s empty-author default, and **My tasks** using assignments or unassigned ownership, not contributor membership.
- Document Identity's local reminder inbox, persistent status count/hints, **Show my reminders**, `reminders.list` / `reminders.ack` and device-only `reminders.json` receipts, without automatic reminder Notice popups. `remindersEnabled` defaults to `true` and controls new-item status hints and their `shown` receipt recording, not the inbox, pending count or shared state. Cover assignment, missing deadline, due soon within 3 days/overdue daily, review, decision participation and comment mentions only for the local actor after data sync. Assigned, nonarchived document review remains pending even when execution is done/canceled. No push/email/offline remote delivery or verified multi-device acceptance is claimed.
- Clarify document/range comment mentions: require the optional CommentsService's validated, allowed source binding and an unresolved, conflict-free root, without inferred source reattachment or edits. Reminder list `kind` adds `document`, opened through the optional `orbit-comments` API; `task`/`decision` still open through Board/Decisions, and whole-document task/review reminders remain `task`.
- Document immediate visible-inbox clearing/re-rendering on actor/scope invalidation and diagnostic errors, rather than retaining stale actor content. Explicit-action error/validation Notices remain separate from reminders.
- Keep inline Tasks recurrence delegated to the optional API and missing dates unknown. Reminders never accept tasks, clear review or alter shared state; 0.0.2 remains unreleased.

- Report discussion write failures inline beside the preserved draft instead of a corner popup. Routine Identity refresh errors stay in persistent status rather than interrupting five-second refreshes.
- Document the upgraded Chinese-default/English-toggle suite: four core task status lists plus auxiliary Backlog/Canceled, mention rows, grouped Decisions, Posts threads and shared inline Markdown discussions with nested replies.
- Make the member's `团队/成员与分工/<alias> (@<login>)/任务与待办.md` the canonical location for new task blocks/status sections; retain earlier task notes and journal tasks without silent migration. Promoting a mention creates a separate task without converting or moving its source.
- Document structural heading/list context, unambiguous aliases, all-safe-vault defaults for new scopes (existing configured scopes unchanged), local permission/editor guards rather than ACLs, managed member/weekly folders and personal-board links. Preserve source/hash/identity guards and append-only history; external Obsidian Git remains separate.

- Flatten the header into tabs with right-aligned search and one member/progress/filter row. Move grouping and saved views into a dismissible Filters panel and reduce list/header spacing.
- Stop promoting arbitrary source mentions/assignees to member circles. Keep roster/self-registered accounts and the actor; preserve unknown assignments as text and retain their tasks under Other assignments when grouped by member.
- Preserve keyboard focus across task completion and member-filter refreshes. Open linked decisions directly in the compact Decisions panel when available; fallback previews omit raw IDs.

- Refuse recurring task-note completion rather than bypassing Tasks or cloning the note identity; use inline Tasks todos for recurrence. Preserve completed IDs and existing block links in either API output order; multi-line recurrence requires source review.

### 0.0.2 iteration

- Update all three Orbit plugins together. Add compact collapsible lists and draggable status/assignee columns, member-filtered progress and Tasks / Mentions & requests / Decisions tabs; advanced fields and filters are collapsed.
- Keep existing todos in their original Markdown. New Board/Agent tasks use per-member managed blocks; earlier `Agent/collaboration/tasks/<uuid>.md` notes retain frontmatter/Bases fields and the matching `^orbit-<uuid>` primary checkbox. Do not substitute another checkbox when the anchor is missing.
- Add deterministic watched-folder indexing, protected-path and Identity/Obsidian exclusions, explicit mention/request acceptance, source opening and multiple-assignee pickers with local initials. Scanning is not model/AI reasoning and does not automatically rewrite candidates.
- Use Tasks 7.2+ `apiV1` completion toggling for native todos, preserving recurrence; missing recurrence API blocks recurring completion instead of approximating it.
- Add `tasks.base` and an optional feature-detected native Bases custom view. The stock table lists task notes, not per-checkbox rows in arbitrary documents.
- Add draft decision proposals from task/candidate context. Definitions remain immutable even in drafts; a revised question needs a new proposal. Only an explicit owner action in Decisions applies a recorded result to a task.
- Guard native edits by full document hash, pin persistent IDs before durable comments/decision links, and distinguish external observations (`observedBy`, `actor: null`) from authored actions. Keep derived indexes separate from append-only history.
- Document `Agent/collaboration/` storage and byte-exact, original-preserving legacy event mirroring with identical UUID deduplication. Refresh bilingual guides without claiming Git sync, authenticated identity, full Linear/Notion parity or host acceptance; native rendering, interaction and cross-device sync remain unverified while regressions are extended.

- Add header export of the filtered Tasks or Mentions & requests, not the Decisions tab, as a fresh [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/) file at `Agent/collaboration/canvases/<uuid>.canvas`. Require 1–200 unique items and never overwrite existing canvases. Native file cards link source Markdown/existing anchors (the whole note without an anchor), legacy tasks use text captions, and included dependencies become edges. Export does not pin sources or write tasks.
- Keep Canvas layout, captions and groups as snapshots: moving/editing caption cards does not assign members or change status. Editing a linked file uses native Markdown and normal indexing. Viewing requires Canvas core; no undocumented Canvas APIs are used.
- Expose `api.exportCanvas(ids, { title })` and Identity request `{ operation: 'workspace.canvas', ids, title }`, using queried IDs and an optional string title. Document snapshot privacy and checking an already-created file before retrying a history-log failure.
- Keep invalid shared scope blocking until repaired, and reject physical path aliases into protected source folders or outside the vault root. Source process callbacks recheck actual `TFile`, path/current scope and captured actor; duplicate unpinned IDs cannot collide with pinned siblings.
- Recheck provider/owner/decision heads at the final outcome-driven task write without claiming a distributed transaction. Public Identity `refresh({ identity: true })` now forwards options.
- Require checks against integrated current sources without fixed guide counts or an implied pass for this upgrade. Keep Obsidian desktop 1.5.0, optional Tasks and feature-detected native Bases requirements; host UI/Canvas/Tasks/Bases interaction and cross-device sync remain unverified. This remains 0.0.2 Unreleased, not publication.

The earlier unreleased 0.0.1 entries below are retained as implementation history; the 0.0.2 notes above supersede changed defaults and behavior.

### Added

- Initial `0.0.1` desktop Obsidian plugin, with a theme-native board, ribbon action and commands backed by the separate Orbit Identity v1 provider.
- Status and assignee columns; search, member, status, priority, label, project and cycle filters; My tasks; manual-rank, priority and due-date sorting; shared saved views with owner-only updates.
- Task creation and editing for every task field, including labels, projects, cycles, deadlines, archiving, safe note links, linked decisions and blocked-by relationships.
- Dragging between columns and rank reordering, with keyboard-friendly Move dialogs and up/down buttons as alternatives.
- Task details, attributed comments, owner-only comment editing and soft deletion, retained activity history and explicit per-field task conflict resolution.
- Read-only and diagnostic states when identity or journal integrity is unavailable. Provider changes refresh read-only content without replacing active filter controls or unsaved modal inputs.
- Versioned `api.version = 1` / `api.openTask(id)` integration and direct navigation to Orbit Decisions voting controls.
- Displayed-revision guards prevent stale drag/reorder actions from reopening or reassigning a task; rank arrows change only rank.
- A guarded installer for built files, bilingual documentation and syntax-check scripts. Shared journal, build and behavioral tests are maintained in `../orbit-collab-core/`; live Obsidian verification remains separate.
