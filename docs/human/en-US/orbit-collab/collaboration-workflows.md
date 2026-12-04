---
added: 2026-11-15
updated: 2026-11-22
origin: agent
status: review
---

# Collaboration Workflows

English | [简体中文](../../zh-CN/orbit-collab/collaboration-workflows.md) · [Agent bridge reference](../../../agent/orbit-collab/agent-bridge-reference.md) · [Architecture & contracts](../../../agent/orbit-collab/architecture-and-contracts.md)

> [!CAUTION]
> This guide was drafted by an agent from the verified Orbit Collab 0.1.0-dev.9 source code, updated for 0.1.0-dev.12, and is open for team review.

Once shared files sync reliably, daily team velocity comes down to four workflows: **coordinating tasks**, **reviewing prose in context**, **making recorded group decisions**, and **staying on top of mentions without notification fatigue**. **Orbit Board**, **Orbit Comments**, **Orbit Decisions**, and **Orbit Notify** connect all four directly to your vault pages.

## Orbit Board: Multi-View Task Coordination

### List, Table, Kanban, and Canvas Whiteboard Views

Different stages of planning call for different lenses on the exact same task backlog. **Orbit Board** renders shared tasks from the collaboration store across four synchronized views:

- **List view**: Fast keyboard-friendly triage grouped by status, priority, or area; each group draws 30 rows and the next 30 as you scroll near its end, so hundreds of items stay snappy.
- **Table view**: Structured columns for comparing assignees, due dates, linked vault pages, and labels side by side.
- **Kanban board view**: Drag-and-drop status columns for sprint execution and handoffs.
- **Canvas whiteboard view**: Spatial freeform planning where task cards, clusters, and dependency arrows sit on an interactive canvas for roadmap workshops.

Every view reads and updates the same underlying event log—moving a card on the Kanban board or updating a due date in the Table view reflects everywhere immediately.

After a restart the Board shows the last task list at once, with placeholder rows while **Orbit Identity** reads the workspace. Changes to status, priority, due date, assignees and archive, and drag-and-drop moves, show at once; a refused change puts the task back and says why. Task rows and cards show only the comment count and load the discussion when you open it.

### Task Dependencies, Reminders, and Personal Boards

- **Typed task relations**: Link tasks with explicit relationships—**parent / subtask**, **prerequisite**, or **related**—with automatic cycle detection so dependency chains stay valid.
- **Reminders & personal task rollover**: Due-soon and overdue work surfaces in your inbox until completed, while new tasks live as managed blocks in each member's shared task note (automatically rolling closed subtrees untouched for 30 days into sibling quarterly archive pages once the live file exceeds 256 KiB or holds closed items older than 90 days).
- **Personal board projection**: Each member's personal overview projects their assigned tasks, upcoming deadlines, and linked notes automatically without manual duplication.
- **Links that every tool can follow**: Links in a member's task note and personal board are relative to that note (`../`, or `./` beside it) and sit in angle brackets when a path holds spaces, so Obsidian and other Markdown tools resolve each one to exactly one note.

## Orbit Comments: Margin Discussions and Git Change Rails

### Sticky-Note Threads and Resilient Text Anchors

Feedback belongs next to the exact sentence under discussion, not buried in a chat channel. Selecting any passage in a note lets you attach an **Orbit Comments** thread directly in the right editor margin:

- **Sticky-note margin cards**: Compact margin cards sit alongside the anchored paragraph so prose stays clean and free of inline markup pollution; clicking a card expands replies and emoji reactions.
- **Resilient quote + context anchoring**: Threads bind to both the quoted phrase and surrounding document context. As teammates edit nearby paragraphs, anchors track the sentence automatically; if the original passage is deleted completely, the thread marks itself orphaned and can be reattached to a new selection in one click.
- **Instant sending and kept drafts**: A sent comment shows in place at once, marked as saving. If saving fails, the text returns to the editor with the reason, or the comment offers **Retry** and **Edit**. Unsent comments and replies survive a plugin update, kept on this device for your account, and the margin's **Unresolved / All** choice is kept per account.

### Comments Sidebar, Structures, Agents and Version History

Every page shows an **Edit history** and a **Comments** button at its right edge. **Show comments in the sidebar** lists the note's threads as cards in the right sidebar, with filters for open, resolved, your own, agent and detached threads; while it is open, the margin beside the note steps aside. Selections may cross paragraphs, headings, lists, code, tables, images and formulas, in both views, and **Comment on a structure** (Mod+Shift+K) picks a whole block by pointer or arrow keys; such a comment follows its block through heavy edits. Agents comment through the bridge with their operator's rights; their comments carry three tags, @Harness/Model, @Agent and @operator. Every comment remembers the version and passage it was written on, so the edit history shows which comments were written on which version, and a thread whose passage disappears stays visible at the nearest surviving structure or section.

**Agent comments and updating every device.** Comments written by an agent belong to both the agent and its operator, and every comment, reply and state change stores its authors (for example agent and alice) in the record itself, from the moment 0.1.0-dev.18 is installed; nothing needs to be turned on. A device that still runs an earlier build stops reading the collaboration journal when the first such record arrives (it reports an unknown record field) and reads everything again once it updates, so update every device to 0.1.0-dev.18 or later.

### Page Review Requests and Revision Rounds

When an agent drafts a new guide (`status: review`) or a teammate finishes a specification, **Orbit Comments** tracks formal page review cycles:

1. Request review from one or more teammates right from the page header or command palette.
2. Reviewers inspect margin threads and record an explicit verdict (**Approve** or **Request changes**).
3. When the author revises the document and marks a new review round, reviewers receive a focused update prompt and can inspect the full multi-round review timeline at any time.

### Inline Git Change History Rail

Alongside margin comments, **Orbit Comments** renders a subtle live Git change rail in the editor gutter showing added, modified, and deleted regions relative to recent commits—helping reviewers spot exactly what changed in the latest round without switching to an external Git client.

## Orbit Decisions: Decentralized Team Voting

### Quick In-Place Votes and Flexible Ballot Modes

Important architectural and product choices deserve a durable record rather than a forgotten poll in group chat. **Orbit Decisions** lets you launch a vote right where the discussion happens—typing `/投票` (`/vote`) at the cursor, turning a selected Markdown list into a vote, or opening the full decision dialog:

- **Single-choice and multiple-choice ballots**: Configure 2 to 20 distinct options in single-choice mode (saved on click) or multiple-choice mode (batched smoothly 1.5 seconds after your last tick), with an optional **Other** free-text answer when nuances don't fit preset choices. After you vote, the counts, bars and voter avatars update at once; a refused save puts them back and says why. Votes inside list items, callouts and quotes are found too.
- **Format 1 vs. Format 2 governance**: Under **Decision Format 1**, a vote's question and options stay immutable once created. Once every member device runs a compatible build and the team enables **Decision Format 2** (`Collaboration/team/team.json`), owners can revise open decision definitions in place (clearly marking earlier ballots as cast before the edit), link related tasks/pages/decisions, and rely on a designated team tie-breaker.

### Quorums, Deadlines, Tie-Breaks, and Trajectories

Every decision stores its ballots as immutable collaboration events with reference notes under `Collaboration/records/decisions/`:

- **Configurable quorum & voter lists**: Restrict ballots to relevant domain owners or open them to the whole roster, with optional deadlines that extend automatically when nobody has voted yet.
- **Explicit tie-breaking & task application**: When a single-choice vote ends tied under Format 2, the designated tie-breaker (or decision owner) records a content-free tie-break flag so every device computes the same result; applying an outcome to a linked task stays an explicit, reviewed step.
- **Full change & review history**: Every creation, option revision, ballot, tie-break, and review verdict renders as an auditable chronological timeline.

## Orbit Notify: Unified Inbox and Calibrated Analytics

### Actionable To-Do Queue vs. Deduplicated Activity Feed

Team vaults generate plenty of background Git commits, yet only a handful require your personal action. **Orbit Notify** splits work from news inside the right sidebar:

- **To-do queue**: Surfaces work waiting specifically on *you*—task assignments, missing or upcoming deadlines, agent-page and document reviews, open votes awaiting your ballot, sync conflicts, and suite release updates—with inline actions that complete them.
- **Deduplicated activity feed**: Lists `@login` and `@all` mentions once as news (never clogging your To-do list) and condenses finished Git editing sessions, comment replies, and decision outcomes into readable cards while filtering out sleep-wake hiccups.
- **Pull requests from Orbit Projects**: With **Orbit Projects** connected to GitHub, pull requests that ask you for a review appear under **Reviews** in To-do with a **Review requested** chip and an **Open item** button, and news of your own pull requests appears in Activity as **Pull request**. These rows stay on this device.

At start the inbox shows your last notifications at once and updates them in the background; after a pull it follows within about 0.15 seconds. Each section opens with 30 rows and loads older ones when you scroll to its end.

From 0.1.0 each section of the inbox matches one panel of **Orbit Board** and shows the same objects, so the two never disagree:

| Board panel | To-do | Activity |
| --- | --- | --- |
| Tasks | **Tasks** (assignments, deadlines, acceptance, document reviews) | **Progress** (work assigned to you, tasks completed) |
| Decisions | **Decisions** (votes, drafts, ties, votes to end) | **Progress** (decision results, votes that ended) |
| Reviews | **Reviews** | |
| Mentions & requests | | **Mentions** |
| Discussions | | **Discussions** (comments and replies, comments that mention you included) |
| Message board | | **Notices** |
| | **Conflicts & upgrades** (Orbit Sync conflicts you must resolve, the Orbit update to install on this device) | **Edits** |

- On **Related to me**, a Board tab shows the number its Notify section shows: open to-dos for Tasks, Decisions and Reviews, unread items for Mentions, Discussions and the message board; point at the number to see what it counts.
- A to-do whose work was finished elsewhere (completed, voted, approved, reassigned, submitted for acceptance) settles by itself: it moves to **Archived** with its state and no longer counts. Archiving a to-do only puts the notification away; it never changes the task or the vote.
- A task or a decision opens where Board opens it: a task kept in a note at its line, a decision at its block in its note; a task Orbit keeps in a member's task document, and every comment, open their details.
- **Edits**: consecutive edits by one member to one page are one row; clicking it opens the page's edit history at that change, and **Open page** in its menu shows the change in the note.
- **Notices and the message board**: Board's **Message board** tab lists announcements to everyone, messages to you and what you or your agents sent; **New notice** sends one to everyone or to chosen members, **Withdraw** takes yours back. A notice reaches each recipient's **Notices** section with a banner, an agent's notice under three tags (**@harness/model**, **@Agent**, **@member**; a review request from an agent that did not name its model shows the last two), and is kept for 30 days. Read on one device, it is read on every device of your account.
- Rows move calmly: a row you archive slides aside and fades in its place before the rows below close the gap, and a new row waits for its gap to open before it slides in. With reduced motion nothing moves.

### Six-Dimension Calibrated Activity Dashboard

Opening the full **Orbit Notify** analytics tab reveals team rhythm, top active subjects, collaboration link graphs, and a calibrated **six-dimension activity score** over 7, 30, 90, or 365 days. To encourage healthy sustainable work rather than raw line-count gaming, the score applies diminishing-return square-root curves and daily caps across six balanced dimensions. After a commit only the days it touched are counted again, and a refresh keeps the numbers on screen with a thin progress line:

| Dimension | Weight | Weekly Reference | Daily Cap | What Counts Toward It |
| --- | --- | --- | --- | --- |
| **Writing** | 30 | 5,000 words | 3,000 words | Human-authored net prose additions (excluding bulk imports and frontmatter churn). |
| **Agent collaboration** | 10 | 30,000 words | 10,000 words | Agent-authored or `Assisted-by` prose steered by the member. |
| **Discussion** | 15 | 10 units | 8 units | Margin comments (`1.0`), resolved threads (`0.5`), and mentions (`0.25`). |
| **Decisions & reviews** | 15 | 12 units | 6 units | Page reviews (`1.5`), decisions started (`1.5`), votes cast (`1.0`), decisions closed (`0.5`), and review requests (`0.5`). |
| **Tasks** | 15 | 8 units | 10 units | Completed tasks (`1.0`), tasks created (`0.5`), and assignments coordinated (`0.25`). |
| **Rhythm** | 15 | 5 days | — | Distinct active days across the window. |

## Archiving and Deleting Documents

### What Belongs to a Document

Tasks, decisions, reviews, comment threads, mentions and attachments refer to the documents they are about. Before a document or a folder goes to the archive or the trash, **Orbit Identity** looks at everything that refers to it. When something would lose its last live document, when a chain of tasks would be left with nothing below it, or when an attachment would lose the last note that uses it, the **impact dialog** opens instead of Obsidian's own prompt. When nothing is affected, Obsidian's own delete or move runs as before, so you never confirm twice.

The dialog lists the affected items by kind: tasks, the tasks that follow their subtasks, decisions, reviews, comment threads, mentions, notifications and to-dos, reminders and attachments. Every row shows the item, why it is affected, its owner or assignees and a choice: **Keep** or **Archive**, and **Delete** where you delete and the item may be deleted. Each group's head has its own smaller switch, marked **Whole group**, that sets every row of the group at once; the rows sit indented below it, and the groups are spaced apart. The footer has **Keep all**, **Archive all** and **Delete all**. Items that stay linked to other documents are listed apart: they are only marked, and their count of live documents goes down by one. Items you may not change are kept and name the person in charge. An open mention that you keep becomes a task first. A summary at the top says what will happen. **Cancel** changes nothing.

### The Lifecycle Runs by Itself

Nobody has to start a scan or repair bookkeeping after an archive, a restore or a rename. Orbit checks the links between documents, records and attachments by itself: after Obsidian starts, after Orbit Sync brings changes, after pages move, and every six hours, always while you are not typing. What is safe to repair, Orbit repairs and writes into its action log with how to undo it: for example, when the vault declares a registry of files, such as TeamHub's attachment manifest, its rows follow the attachments that an archive moves into the archive and that a restore brings back, so the manifest never waits for a manual step. One device of the maintainers does these repairs, so two devices never repair the same thing; the others only watch. Whatever moves or removes someone's content, or needs a choice, is never done by itself: the maintainers get one notice in **Orbit Notify** that lists what needs a person and the step that settles it. Archive batches past their retention are reported, never deleted. **Rebuild caches and clean up** shows the result of the last check under Document lifecycle.

### Archive Chips on Links

A link or an embed whose note was archived shows a small **Archive** chip after it, in reading view and in live preview; a link to a note that was deleted shows **Deleted**. The chip is drawn, never written into the note, and disappears when the note comes back.

### The State of an Item's Page

An item whose page was archived, deleted or brought back shows the same chips where it is listed: **Archive**, **Deleted**, and for seven days after the page came back **Restored**. **Orbit Decisions** shows the state of a decision's page in Browse decisions and beside the decision's state in its dialog, and the state of each page a decision links to in its Links. Hover over a chip to see the page's path.

### Restoring

Moving a document back out of the archive, restoring it from the trash or reverting its deletion with Git brings back what was archived with it: items archived by that operation are active again and their links lose the chip. The file menu's **Archive with what belongs to it…** and the command **Archive this document with what belongs to it** archive into `Archive/<date>-<topic>/` with the original path kept.

### Changes Made Elsewhere

When another device, Git or an agent's script archived or deleted documents, the items that lost them wait for a decision instead of being archived silently. **Rebuild caches and clean up** shows them in its **Document lifecycle** section with **Review**, which opens the same rows and choices, and lists the scan's other findings. Orbit collects by itself only derived data, never what a person wrote.
