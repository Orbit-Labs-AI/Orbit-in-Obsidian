---
added: 2026-11-15
updated: 2026-12-23
origin: agent
status: review
---

# Collaboration Workflows

English | [简体中文](../../zh-CN/orbit-collab/collaboration-workflows.md) · [Agent bridge reference](../../../agent/orbit-collab/agent-bridge-reference.md) · [Architecture](../../../agent/orbit-collab/architecture.md)

> [!CAUTION]
> This guide was drafted by an agent from the verified Orbit in Obsidian Team 0.1.0-dev.20 source code and is open for team review.

Once shared files sync reliably, daily team velocity comes down to four workflows: **coordinating tasks**, **reviewing prose in context**, **making recorded group decisions**, and **staying on top of mentions without notification fatigue**. **Orbit Board**, **Orbit Comments**, **Orbit Decisions**, and **Orbit Notify** connect all four directly to your vault pages.

## Orbit Board: Multi-View Task Coordination

### List, Table, Kanban, and Canvas Whiteboard Views

Different stages of planning call for different lenses on the exact same task backlog. **Orbit Board** renders shared tasks from the collaboration store across four synchronized views:

- **List view**: Fast keyboard-friendly triage grouped by status, priority, or area; each group draws 30 rows and the next 30 as you scroll near its end, so hundreds of items stay snappy.
- **Table view**: Structured columns for comparing assignees, due dates, linked vault pages, and labels side by side.
- **Kanban board view**: Drag-and-drop status columns for sprint execution and handoffs.
- **Canvas whiteboard view**: Spatial freeform planning where task cards, clusters, and dependency arrows sit on an interactive canvas for roadmap workshops.

Every view reads and updates the same underlying event log—moving a card on the Kanban board or updating a due date in the Table view reflects everywhere immediately.

**Board and Team activity in one tab.** The Board and Orbit Notify's **Team activity** open in the same tab: the two icons at the start of the toolbar switch between them, and opening either one from a command, the ribbon or the inbox reuses that tab instead of opening a second one. When Obsidian starts while the tab shows the Board, Team activity does not take it over. Moving the **Team activity** tab to another window or reloading Orbit Notify does not mark activity as seen.

After a restart the Board shows the last task list at once, with placeholder rows while **Orbit Identity** reads the workspace. Changes to status, priority, due date, assignees and archive, and drag-and-drop moves, show at once; a refused change puts the task back and says why. Task rows and cards show only the comment count and load the discussion when you open it.

### Task Dependencies, Reminders, and Personal Boards

**Project** accepts an existing name when you leave the field. For a new name, press **Enter** to confirm or **Escape** to cancel. The task editor keeps the text and waits for your choice before saving.

If **History** cannot load in a task’s details, select **Retry**. Technical errors go to diagnostics instead of appearing in the task.

- **Typed task relations**: Link tasks with explicit relationships—**parent / subtask**, **prerequisite**, or **related**—with automatic cycle detection so dependency chains stay valid.
- **Reminders & personal task rollover**: Due-soon and overdue work surfaces in your inbox until completed, while new tasks live as managed blocks in each member's shared task note (automatically rolling closed subtrees untouched for 30 days into sibling quarterly archive pages once the live file exceeds 256 KiB or holds closed items older than 90 days).
- **Personal board projection**: Each member's personal overview projects their assigned tasks, upcoming deadlines, and linked notes automatically without manual duplication.
- **Links that every tool can follow**: Links in a member's task note and personal board are relative to that note (`../`, or `./` beside it) and sit in angle brackets when a path holds spaces, so Obsidian and other Markdown tools resolve each one to exactly one note.
- **Ticking in the task note itself**: Tick or clear a task in a member's task note, and its status, its section and Board follow. The device on which you ticked it does this once, in your name; if it is gone before that, a device of the note's owner does it two minutes after the sync, and no other device rewrites the note. You can go on typing: the task is finished once the note is saved. Words you add to a task's line stay there, also when someone gives the task a new title.
- **Task history**: If you check a task, reopen it and check it again, all three recorded changes survive compaction. If a file stays busy when you retry, you can still see the other records. Open the history again once the file is available to see the missing changes.
- **Changing one task list at the same time**: When two people change the same member's task note at once, Orbit Sync merges it task by task and part by part. A conflict card appears only when both changed the same part of one task differently: a field, the words in the task's line, or a passage of its description. It names the task and the part, shows both versions, and your choice changes only that part; the rest is merged already. Only people who may edit the task can settle it, and a parent that would close a loop is refused until you have moved the other task. The list may have any name and lie in any folder, and you may move it while others still work in the old one: their changes arrive where the tasks are now. One exception: while a code block in one of the two lists is not closed yet, a task may stay in both. Nothing is lost; keep the copy you need and delete the other.

### Related to Me and the Message Board

**Related to me** is your own view of the Board, and its tabs match the sections of **Orbit Notify** one to one:

1. Open the Board and choose **Related to me**. Each tab (Tasks, Decisions, Reviews, Mentions, Discussions and Message board) starts with **Waiting for me**: exactly the items that the matching Notify section counts, and the tab's number is its size.
2. Below it are the groups that do not wait for you: tasks in progress, waiting for others, done or archived; decisions open, answered, closed or archived; other reviews that involve you; mentions not yet turned into tasks; the other threads by page.
3. Handle an item on either side, on the Board or in Notify, and it leaves both.

The **Message board** tab holds the team's notices. Unread notices come first, grouped by day (**Today**, **Yesterday**, **Earlier this week**, **Earlier this month**, then by month); **Sent** and **Archived** follow, folded. To read and file them:

1. Click a notice, or press Enter or Space on it: it opens in place with its whole text, who sent it, to whom and when. Click again to fold it; several can stay open.
2. Point at a notice, or Tab into it, for its buttons: the arrow jumps to its page, task or decision; **Archive** puts it away; **Withdraw** takes back a notice you sent.
3. A notice you read moves under **Archived**, the same set as Notify's **Read**, when you archive it, choose **Archive {count} read**, or leave the tab. **Mark as unread** brings it back.
4. The toggles **To me**, **To my agents** and **From me** narrow the list.

To post a notice:

1. Choose **New notice**.
2. Tick who receives it: everyone, members, an agent of a member (a harness with a model), or every agent of a member; several at once. Under **Also from (optional)**, tick co-senders.
3. Write the text and send. The notice reaches each recipient's **Notices** section in Orbit Notify with a banner and stays for 30 days; one sent only to agents stays on the message board and raises no banner.

Agents post notices through the agent bridge in their operator's name; such a notice shows the agent's three tags.

## Orbit Comments: Margin Discussions and Git Change Rails

### Sticky-Note Threads and Resilient Text Anchors

Feedback belongs next to the exact sentence under discussion, not buried in a chat channel. Selecting any passage in a note lets you attach an **Orbit Comments** thread directly in the right editor margin:

- **Who can join**: Once Orbit Identity recognizes you, you can comment, reply and react on any shared page you can see, even if only the owner or selected participants can edit it. For example, a reviewer can select a sentence and explain a requested change without editing the page.
- **Who can change a thread**: Only the author can edit a comment’s text. The person who started the thread or an admin can resolve or reopen it. To move an existing comment to another passage, you must be able to edit the target page.
- **Sticky-note margin cards**: Compact margin cards sit alongside the anchored paragraph so prose stays clean and free of inline markup pollution; clicking a card expands replies and emoji reactions.
- **Resilient quote + context anchoring**: Threads bind to both the quoted phrase and surrounding document context. As teammates edit nearby paragraphs, anchors track the sentence automatically; if the original passage is deleted completely, the thread marks itself orphaned and can be reattached to a new selection in one click.
- **Instant sending and kept drafts**: A sent comment shows in place at once, marked as saving. If saving fails, the text returns to the editor with the reason, or the comment offers **Retry** and **Edit**. Unsent comments and replies survive a plugin update, kept on this device for your account, and the margin's **Unresolved / All** choice is kept per account. If the page is renamed or moved while you write, your comment follows it and a notice names the new place. If the page is deleted or replaced, nothing is sent and your text stays. If another account signs in on this device, your unsent text waits for you alone.

### Comments Sidebar, Structures, Agents and Version History

Every page shows two buttons at its right edge, also a page without comments: **Edit history** and **Comments**, with the number of open threads.

**Comment on a passage.**

1. Select the text. A selection may run across paragraphs, headings, lists, code, tables, images and formulas, in Live Preview and in Reading view, and may be longer than 4,000 characters.
2. Start the comment with the comment button that appears for the selection, or with **Comment on the selection or the whole document** in the margin header.
3. Write, then choose **Send** or press Cmd/Ctrl+Enter. Escape closes the composer and keeps your draft.

**Comment on a structure.**

1. Run **Comment on a structure** (suggested hotkey Mod+Shift+K), or choose the box button in the margin header or the sidebar. The structure at the cursor gets a frame, with **Comment** and a × beside it: a paragraph, a list item with its children, a code block, a table, a callout, a formula, an image or embed, or a heading with its section.
2. Choose what to comment on, as with a text selection: click a block to pick it; Shift-click (or Cmd/Ctrl-click) or drag to take the blocks in between; Up and Down move, Shift with Up or Down adds the next block, Left grows to the enclosing item, list or section, and Right goes to the first structure inside. A dashed frame shows what a click would take.
3. Choose **Comment**, or press Enter (Tab reaches the button), then write and send.

A click never ends the selection: it ends only with Escape, the ×, a new selection, or when the comment is sent or cancelled. The frame holds still while you scroll, rest the pointer, or resize or split the pane. Several blocks make one comment on one range. A comment on a structure follows it through heavy edits and moves; if the structure is gone, the thread stays at the nearest structure or section, marked as detached, with the content it was written on.

**Read and answer in the sidebar.**

1. Choose the **Comments** button, the speech bubble in the ribbon or the command **Show comments in the sidebar**. The right sidebar lists the note's threads as cards: the state, the heading path and lines, the selected content as Obsidian renders it from the note's current text, the author (an agent with its tags) and the whole thread.
2. Use the head's second row: **Unresolved**, **Resolved** or **All**, the toggles **Mine**, **Agents** and **Detached**, and the search, which opens in place (Escape clears it, then leaves it). In a narrow sidebar the three toggles move into the ⋯ menu.
3. A long quote is folded: click it, or choose **Show the whole passage**, to read all of it in place; click again to fold it.
4. On a card, choose **Reply**, **Resolve** or **Show in the note**, also by keyboard.

While the sidebar is open, the margin beside the note steps aside, and the page's **Comments** button brings the sidebar to this note; the margin comes back as soon as the right sidebar shows something else, such as Orbit Notify. A thread whose note no longer exists still opens, with the passage it was written on and a line that says the note is gone. A comment follows its passage through the note's history: when the passage is rewritten, the comment stays with what replaced it, its card says **Changed since the comment** (and no longer **Passage moved**), and **Show changes** shows the passage then and now with a link to the Edit history since then. When you comment on just a few words, Orbit looks for those words first. If a rewrite removes them but leaves a clear replacement for the enclosing paragraph, list item, heading or table, the comment expands to that block and says so. A value under its own label, such as a status below a person's name or a cell in a table row, keeps its comment when it is filled in, even if the old value now appears elsewhere. If two passages fit equally well, Orbit keeps the last text it could identify and tells you the location is uncertain. This happens, for example, when someone pastes a copy right beside the original; once the two differ, the comment is back on its own passage. You can use **Change range** to select the right one. Removing the passage, breaking its structure or deleting the note also stops tracking. The card shows **Following ended**, the version and the reason. A section needs its own heading back; the title of the note does not take its place. Tracking resumes when Orbit can identify the passage again. If history is unavailable, Orbit checks the text and context instead.

**Change range** also works on resolved discussions. If you choose another passage, the discussion stays there when someone reopens it. After a rename, the discussion waits for Orbit to identify the new location rather than attaching to a new note with the old name. Restore the note from the trash or archive to its last location and you can reply again without restarting Obsidian.

**Copy a comment.** Select text in a comment and press Cmd+C on macOS or Ctrl+C on Windows or Linux to copy a passage. To copy a whole comment or reply, choose **Copy comment** on the margin card, in the thread, or in the notification. It copies the original Markdown, including links, line breaks and text beyond the preview.

**See the version a comment was written on.** **Edit history** opens the note's changes in a tab beside the note: one node per change with its author and time, the diff of the selected changes, and a button that highlights the change in the note. Every comment and reply remembers the version and the passage it was written on, so the history marks that version and lists the comments written on it, also for text that was not committed yet.

When a teammate renames a note while you work offline, the history includes your edits under the previous name once the changes merge. The list covers up to 300 commits and tells you when it reaches that limit. Several commits can form one change. If either version exceeds 1 MiB, Orbit shows a size notice instead of a diff.

**Since last look** includes edits that arrived after you viewed the note, even if a teammate wrote them offline hours earlier. Opening history from a comment or the bulletin also records the version you saw. **Last 7 days** uses the date of the edit. Moving the tab to another window keeps the same comparison, selected changes and member filters.

If the page for a vote or review is deleted, its discussion leaves **Posts** and becomes read-only, including for agents. Restore the page to continue the discussion. A vote that stands in several pages stays open until the last of them is deleted. If you choose **Keep** for a vote when you delete its page, the vote stays open without the page.

**Agents.** Agents read and write comments through the agent bridge with their operator's rights. Their comments carry three tags: @Harness/Model, @Agent and @operator.

**Agent comments and updating every device.** Comments written by an agent belong to both the agent and its operator, and every comment, reply and state change stores its authors (for example agent and alice) in the record itself, from the moment 0.1.0-dev.18 is installed; nothing needs to be turned on. A device that still runs an earlier build stops reading the collaboration journal when the first such record arrives (it reports an unknown record field) and reads everything again once it updates, so update every device to 0.1.0-dev.18 or later.

### Page Review Requests and Revision Rounds

The `Reviewer` property names the people reviewing a page. The review line is red while it waits, orange when changes are requested, blue after a revision and green after approval. **A copy needs its own review**, even if you copied the green line and later removed it from the original. A renamed page keeps its approval. Another page that takes its old name does not get it, and neither does a new version you write after deleting the approved page. A review that is still open goes on with the new version if it has the same name. Check **Reviews** on the Board rather than relying on the color.

1. The review starts when the agent asks for it (the bridge request `review.request`) or with a reviewer's first verdict. The page then waits under **Reviews** in each reviewer's Orbit Notify to-dos and on the Board's **Reviews** tab.
2. A reviewer reads the page and its comments, then chooses **Approve** or **Request changes** on the Notify card, or by pointing at the page's row on the Board.
3. After a request for changes, the authors revise the page and choose **Mark revised**. If the only author is an agent, the request goes to the person who asked for the review. Reviewers get a new round. Changing reviewers keeps that round, so archiving an earlier request does not hide a new one.

If Orbit says the verdict was recorded but the line could not be updated, save your edits. Orbit retries without replacing your text. You do not need to vote again. **Review trajectory** shows commits, verdicts and comments.

An agent's report can link to a page even when the sender could not request its review. The agent gets the reason. A missing page stops the report; correct the path and send it again.

### Inline Git Change History Rail

Alongside margin comments, **Orbit Comments** renders a subtle live Git change rail in the editor gutter showing added, modified, and deleted regions relative to recent commits—helping reviewers spot exactly what changed in the latest round without switching to an external Git client.

## Orbit Decisions: Decentralized Team Voting

### Quick In-Place Votes and Flexible Ballot Modes

Important architectural and product choices deserve a durable record rather than a forgotten poll in group chat. **Orbit Decisions** lets you launch a vote right where the discussion happens—typing `/投票` (`/vote`) at the cursor, turning a selected Markdown list into a vote, or opening the full decision dialog:

- **Single-choice and multiple-choice ballots**: Configure 2 to 20 distinct options in single-choice mode (saved on click) or multiple-choice mode (batched smoothly 1.5 seconds after your last tick), with an optional **Other** free-text answer when nuances don't fit preset choices. After you vote, the counts, bars and voter avatars update at once; a refused save puts them back and says why. Votes inside list items, callouts and quotes are found too.
- **Format 1 vs. Format 2 governance**: Under **Decision Format 1**, a vote's question and options stay immutable once created. Once every member device runs a compatible build and the team enables **Decision Format 2** (`Collaboration/team/team.json`), owners can revise open decision definitions in place (clearly marking earlier ballots as cast before the edit), link related tasks/pages/decisions, and rely on a designated team tie-breaker.
- **If the vote changes before you finish**: If this device receives a new question, options or voting mode before your ballot is saved, the dialog or inbox shows the change instead of sending your vote. Review it and choose again. For pending multiple choices, check the boxes and press **Save again**. When you vote offline, check the wording after syncing: Orbit cannot tell which version you saw if the edit had not arrived yet.
- **Words you have not saved**: Close a vote, the Board tab it is open in or **New decision** with unsaved text in it, and **Undo** appears for ten seconds and brings it back as you left it. If you close a whole separate window, **Undo** appears in the main window. Only the account that wrote the text can use it. If another account is signed in when it closes, **Undo** stays until yours is back. **Save** writes what was there when you pressed it; what you type after that waits for the next save. If somebody else changed the same field meanwhile, both versions are shown, and you choose **Use the newer version** or **Keep mine** before you save. A written **Other** answer is sent only by **Save answer**, also when you tick more options.
- **Links to moved pages**: If the move history is still loading or two members moved the same page to different places, editing the vote keeps the original link.

### Quorums, Deadlines, Tie-Breaks, and Trajectories

Every decision stores its ballots as immutable collaboration events with reference notes under `Collaboration/records/decisions/`:

- **Configurable quorum & voter lists**: Restrict ballots to relevant domain owners or open them to the whole roster, with optional deadlines that extend automatically when nobody has voted yet.
- **Explicit tie-breaking & task application**: When a single-choice vote ends tied under Format 2, the designated tie-breaker (or decision owner) records a content-free tie-break flag so every device computes the same result; applying an outcome to a linked task stays an explicit, reviewed step.
- **Full change & review history**: Every creation, option revision, ballot, tie-break, and review verdict renders as an auditable chronological timeline.

## Orbit Notify: Unified Inbox and Calibrated Analytics

### Actionable To-Do Queue vs. Deduplicated Activity Feed

Team vaults generate plenty of background Git commits, yet only a handful require your personal action. **Orbit Notify** splits work from news inside the right sidebar:

- **To-do queue**: Surfaces work waiting specifically on *you*—task assignments, missing or upcoming deadlines, agent-page and document reviews, open votes awaiting your ballot, sync conflicts, and suite release updates—with inline actions that complete them. Page reviews show the full note title, wrapping it to fit the sidebar.
- **Deduplicated activity feed**: Lists `@login` and `@all` mentions once as news (never clogging your To-do list) and condenses finished Git editing sessions, comment replies, and decision outcomes into readable cards while filtering out sleep-wake hiccups. Activity you read stays read: a row older than 30 days counts as read, so what you read last month does not come back as new.
- **Send this page's mentions again**: If you have permission, choose **Send mentions again** from the note’s file menu. Orbit adds one page comment mentioning the recipients without editing the note. If the note changes before you send, review it and try again.
- **Pull requests from Orbit Projects**: With **Orbit Projects** connected to GitHub, pull requests that ask you for a review appear under **Reviews** in To-do with a **Review requested** chip and an **Open item** button, and news of your own pull requests appears in Activity as **Pull request**. These rows stay on this device.

At start the inbox shows your last notifications at once and updates them in the background; after a pull it follows within about 0.15 seconds. Each section opens with 30 rows and loads older ones when you scroll to its end.

If another program locks a local notification file, Orbit Notify tries again. If it still cannot read the file, it pauses delivery and leaves your inbox and receipts intact. Restart Obsidian when the file is available again.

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

- Board's tabs follow the order of these sections: **Tasks**, **Decisions** and **Reviews**, then **Mentions & requests**, **Discussions** and **Message board** (0.1.0-dev.19).
- On **Related to me**, a Board tab shows the number its Notify section shows: open to-dos for Tasks, Decisions and Reviews, unread items for Mentions, Discussions and the message board; point at the number to see what it counts.
- A to-do whose work was finished elsewhere (completed, voted, approved, reassigned, submitted for acceptance) settles by itself: it moves to **Archived** with its state and no longer counts. Archiving a to-do only puts the notification away; it never changes the task or the vote. You can switch tabs while the inbox refreshes without reopening a review archived on another device.
- **Complete**, **Submit for acceptance** and **Set due date** work on what the card shows. When a teammate has changed that state or date in the meantime, nothing is saved and the card says so: look at the new value, then decide again. A save that takes longer than 15 seconds says “Still working…”; you need not click again. After you change the Git account on this device, what the former member had started no longer touches the new member's to-dos, read marks or last visit to **Team activity**.
- A task or a decision opens where Board opens it: a task kept in a note at its line, a decision at its block in its note; a task Orbit keeps in a member's task document, and every comment, open their details.
- **Edits**: consecutive edits by one member to one page are one row; clicking it opens the page's edit history at that change, and **Open page** in its menu shows the change in the note.
- **Comments as cards**: under **Discussions**, a thread is one card, led by its newest comment: the thread's title, who wrote the comment (an agent with its three tags) and when, what they wrote with the passage they selected and where it is (heading path and line), then one line with how many of its other comments you have not read and the participants (as many as fit, then how many more). **Reply** and **Archive** work in the card, and the thread's owner can resolve or reopen it from the card's menu; a resolved thread shows **Resolved**. A click on the card opens the note at the thread, with its card in the Comments sidebar. A comment written on another device or by an agent appears without a refresh. Each open section keeps at least its head and its first card, and the whole inbox scrolls, so a card is never cut off.
- **Replying in a card**: The draft stays with the thread in memory, even if a new comment takes the lead. **Escape** puts it aside, **Reply** brings it back and **Cancel** discards it. **Send** and **Cmd/Ctrl+Enter** share one send action. If **Send** fails, the button keeps focus and the draft stays in place. If the result is uncertain, check the thread before retrying.
- **Notices**: a notice reaches each recipient's **Notices** section with a banner and is kept for 30 days. Its card reads sender → recipients: the sender's tags (an agent under three tags, **@harness/model**, **@Agent** and **@member**; a review request from an agent that did not name its model shows the last two), an arrow and the recipients; a notice with several senders reads "A, B → X, Y". Point at the recipients to see the whole list. Read on one device, a notice is read on every device of your account. The Board's **Message board** tab lists the same notices ([Related to Me and the Message Board](#related-to-me-and-the-message-board)).
- **Who a notice is for**: senders and recipients are identities. An identity is a member, or an agent of a member: the member together with a harness and a model, so the same member with another harness or model is another identity. A notice can go to several identities at once, to every agent of a member, or to everyone. A notice addressed only to your agents is not your message: it stays on the message board and raises no banner. Each identity reads for itself: your agent's acknowledgement never marks your row read, and yours never marks your agent's.
- Rows move calmly: a row you archive slides aside and fades in its place before the rows below close the gap, and new rows wait for space before sliding in. When several empty sections open together, the rows below move just once. With reduced motion nothing moves.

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

Tasks, decisions, reviews, comment threads, mentions and attachments refer to the documents they are about. Before a document or a folder goes to the archive or the trash, **Orbit Identity** looks at everything that refers to it. When something would lose its last live document, when a chain of tasks would be left with nothing below it, or when an attachment would lose the last note that uses it, the **impact dialog** opens instead of Obsidian's own prompt. When nothing is affected, Obsidian asks as before, so you never confirm twice. Decisions, comments and settings belong to the page, not to its name: rename `report.md` to `report W50.md` and write the next `report.md`, and they stay with the page of week 50. If the page has shared settings but no linked items, confirming the deletion closes its settings record too. Cancelling leaves both intact.

The dialog lists the affected items by kind: tasks, the tasks that follow their subtasks, decisions, reviews, comment threads, mentions, notifications and to-dos, reminders and attachments. Every row shows the item, why it is affected, its owner or assignees and a choice: **Keep** or **Archive**, and **Delete** where you delete and the item may be deleted. A review cannot go on without its page, so its decision has no **Keep**. Each group's head has its own smaller switch, marked **Whole group**, that sets every row of the group at once; the rows sit indented below it, and the groups are spaced apart. The footer has **Keep all**, **Archive all** and **Delete all**. Items that stay linked to other documents are listed apart: they are only marked, and their count of live documents goes down by one. Items you may not change are kept and name the person in charge. An open mention that you keep becomes a task first. A summary at the top says what will happen. **Cancel** changes nothing. Deleting several selected documents, also from the explorer's menu, opens one dialog for all of them, and **Cancel** keeps them all without asking again for each.

A checkbox written in the note goes with it. Keeping a decision also keeps the tasks that depend on it unless you explicitly archive them. If Orbit cannot check a canvas, the dialog names it and leaves the attachments it might use in place.

Orbit archives or deletes exactly what you confirmed. If a page or a picture changes while Orbit works, that file stays where it is, a message names it, and the rest is done. If Obsidian or the computer stops in the middle, the next start finishes what is still unchanged. Orbit cannot always tell what became of a file, for example one that was just on its way to the system trash. It then leaves what belongs to the file alone and tells you. **Try again ({count})** in **Rebuild caches and clean up** finishes the job: unchanged files go, changed ones are left out. Pages you already restored keep their permissions and priority.

### The Lifecycle Runs by Itself

Nobody has to start a scan or repair bookkeeping after an archive, a restore or a rename. Orbit checks the links between documents, records and attachments by itself: after Obsidian starts, after Orbit Sync brings changes, after pages move, and every six hours, always while you are not typing. What is safe to repair, Orbit repairs and writes into its action log with how to undo it: for example, when the vault declares a registry of files, such as TeamHub's attachment manifest, its rows follow the attachments that an archive moves into the archive, that a restore brings back and that are renamed, even if only the letter case changes, so the manifest never waits for a manual step. One device of the maintainers does these repairs, so two devices never repair the same thing; the others only watch, and when that device has not been seen for two days, another maintainer device takes over. Whatever moves or removes someone's content, or needs a choice, is never done by itself: the maintainers get one notice in **Orbit Notify** that lists what needs a person and the step that settles it. After a pull, the attachment registry waits for Obsidian to index the new files. If someone rewrote a page while it was being archived, the check can list both copies for you to compare. Archive batches past their retention are reported, never deleted. **Rebuild caches and clean up** shows the result of the last check under Document lifecycle.

What each person does:

- **Members** archive, restore and delete as before and do nothing afterwards. In the archive dialog, the small **Whole group** switch at the head of a group sets every row of the group.
- **Maintainers** keep the team setting `Tools/obsidian/registries.json`, which names the registries Orbit keeps current and how long archive batches stay, act on the daily notice, and remove an expired archive batch by hand, in one commit together with its rows in the registry.
- **Agents** read the state with the bridge requests `lifecycle.health` and `lifecycle.log` (every automatic action with how to undo it) and settle a finding with `lifecycle.settle`, `lifecycle.retry` or a person's choice; after a lifecycle operation they never update a registry or write a batch record by hand.

### Archive Chips on Links

A link or an embed whose note was archived shows a small **Archive** chip after it, in reading view and in live preview; a link to a note that was deleted shows **Deleted**. The chip is drawn, never written into the note, and disappears when the note comes back.

### The State of an Item's Page

An item whose page was archived, deleted or brought back shows the same chips where it is listed: **Archive**, **Deleted**, and for seven days after the page came back **Restored**. **Orbit Decisions** shows the state of a decision's page in Browse decisions and beside the decision's state in its dialog, and the state of each page a decision links to in its Links. Hover over a chip to see the page's path.

### Restoring

Moving a document back out of the archive, restoring it from the trash or reverting its deletion with Git brings back what was archived with it: items archived by that operation are active again and their links lose the chip. What somebody archived or deleted separately stays as it is. If you restore only part of a folder, each missing page’s settings and decisions wait for that page to return. Orbit recognizes a page by its content, not by its name, so a new page with the old name brings back nothing. You can rename or move a page as soon as it is back; what belongs to it follows. If you deleted several pages with exactly the same words at one place, for example from one template, Orbit cannot tell which one came back: it tells you once, and the menu item below brings back what went with the last one. If the page came back with other words, Orbit tells you once and leaves the rest to you: if it is the same page, choose **Restore with what went with it…** in its menu. This also brings back the permission and priority of a page that had nothing else; until you do, everyone may edit it like a new page. The file menu's **Archive with what belongs to it…** and the command **Archive this document with what belongs to it** archive into `Archive/<date>-<topic>/` with the original path kept.

To restore on purpose:

1. Open the file menu of an archived page or folder and choose **Restore with what went with it…**, or run the command **Restore this archived document with what went with it** on the active archived page.
2. Read the dialog: like the archive dialog, it groups what comes back by kind, with counts, and shows for each page where it is now and where it goes back to (into its folder's new name when the folder was renamed). It also names pages that were changed in the archive and pages that an older version of Orbit archived, because Orbit cannot check those: restore them only if they are the right pages.
3. Confirm with the button, which says what it does. A restored task returns to its place on the whiteboard. If another file has taken a page's place, the page comes back beside it, for example as `plan 2.md`, and a message says where. If Obsidian closes before the restore is done, Orbit goes on with it at the next start; pages that changed since stay where they are, and a message names them.

If you cannot bring back a vote or comment yourself, the notice lists each reason once. While the page is back, the device of the member who archived or deleted it retries the outstanding records after syncing. A maintainer’s device can take over after a day.

A deleted page comes back from Obsidian's trash, the system trash or Git; Orbit then brings back what went with it. **Archive** and **Restore** sit in the file menu's action section beside **Rename** and **Move**.

### Changes Made Elsewhere

When another device, Git or an agent's script archived or deleted documents, the items that lost them wait for a decision instead of being archived silently. **Rebuild caches and clean up** shows them in its **Document lifecycle** section with **Review**, which opens the same rows and choices, and lists the scan's other findings. Orbit collects by itself only derived data, never what a person wrote.
