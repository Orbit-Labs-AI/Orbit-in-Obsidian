# Chapter 3: Tasks, decisions and review

English | [简体中文](03-tasks-board-workflow.zh-CN.md)

Why is the report still waiting when the tables are ready? Open the [board](#the-board-board) to see what you can start, then follow the [dependency graph](#relations-graph) back to the missing work. An agent can prepare the tables and submit them. Only a person can accept that work, settle a [decision](#decisions-decision) or approve the [report](#review-review).

<!-- markdownlint-disable MD033 -->
<!-- picture: tasks -->
<p align="center">
  <img src="../assets/readme/plate-tasks-en.png" alt="Top: tasks grouped by status, with the merged tables awaiting acceptance. Below: two of three subtasks are done for the B2 recount. The graph shows that the density chart still needs the recount, while work on the methods and water data can proceed." width="100%"><br>
  <em>The density chart needs the new counts. The team can write the methods while it waits.</em>
</p>
<!-- markdownlint-enable MD033 -->

## The modules of this chapter

| Module | What it does | Can you turn it off? | Guide |
| --- | --- | --- | --- |
| [Tasks (`task`)](#tasks-task) | Tracks status, dates, assignees, subtasks and prerequisites. | Yes | [Keep track of tasks](../guide/tasks.md) |
| [The page of an item (`detail`)](#the-page-of-an-item-detail) | Opens a task, decision or review with its discussion and history. | Yes | [Keep track of tasks](../guide/tasks.md) |
| [The board (`board`)](#the-board-board) | Organizes tasks, decisions and reviews into views you can filter and save. | Yes | [Arrange the board](../guide/board.md) |
| [Relations (`graph`)](#relations-graph) | Shows what can start and which unfinished steps lead to a goal. | Yes | [See what holds up what](../guide/plan.md) |
| [Decisions (`decision`)](#decisions-decision) | Records the options, votes, outcome, reasons and follow-up work. | Yes | [Settle a question](../guide/decide.md) |
| [Review (`review`)](#review-review) | Tracks which version of a note passed review and what changed later. | Yes | [Have a note approved](../guide/review.md) |
| [Calendar (`calendar`)](#calendar-calendar) | Shows due dates and sends daily reminders. | Yes | [See your days](../guide/calendar.md) |
| [Projects (`project`)](#projects-project) | Groups tasks, notes, folders and GitHub repositories by goal. | Yes | [Keep a project together](../guide/projects.md) |
| [GitHub (`forge`)](#github-forge) | Links issues and pull requests to tasks and publishes notes to GitHub. | Yes | [Work with GitHub](../guide/github.md) |
| [Automations (`flow`)](#automations-flow) | Runs local automations and defines project workflows. | Yes | [Let something happen by itself](../guide/automate.md) |
| [Project gate guard (`flow-gate`)](#project-gate-guard-flow-gate) | Enforces required approvals even if automations are off. | No; always on | [Pass a project gate](../guide/share-tasks.md#pass-a-project-gate) |
| [Statistics (`metrics`)](#statistics-metrics) | Tracks writing, tasks, comments, decisions and reviews and explains each figure. | Yes | [Read your numbers](../guide/numbers.md) |

## How they work together

Qing Lin has to send the autumn report to the reserve office by Friday. In the draft she selects the sentence about recounting seven survey plots on the B2 reef and chooses **Create a task from selection**. She sets the project to Autumn report and assigns the recount to Yining Shen. Mu Zhou can check the water data now, but needs the new counts to draw the density chart.

Qing asks AlphainO to merge the two survey tables. When the agent submits them, she checks the result and chooses **Accept**. That completes the merge, but the team still needs the chart and a decision: should the seven plots count toward the mean? Qing lists both as prerequisites for writing the results.

Once the team has both answers, Qing writes the results and submits the note for review. Yining reads that version and chooses **Approve**. The calendar shows the deadlines; Statistics counts completed tasks, decisions and approvals.

```mermaid
flowchart TD
    R["Yining recounts the plots"] --> C["Mu draws the chart"]
    D["The team decides which plots to include"] --> W["Qing writes the results"]
    C --> W
    A["AlphainO merges the tables"] --> H["Qing checks and accepts them"]
    H --> W
    W --> N["Qing submits the note"]
    N --> V["Yining reviews that version"]

```

Accepting the tables closes a task. Approving the report covers a particular version of the note. If the text changes later, the team can see that the approval covered an earlier version.

## Tasks (`task`)

<!-- markdownlint-disable MD033 -->
<!-- picture: task-lifecycle -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/task-lifecycle-en-dark.svg">
    <img src="../assets/readme/task-lifecycle-en-light.svg" alt="The states of a task are Backlog, Todo, In progress, Awaiting acceptance and Done, with Canceled beside them. People and agents can plan, start, submit and send back. Accepting, finishing directly, and reopening accepted work are left to people." width="100%">
  </picture><br>
  <em>Submitting work leaves it open for inspection. A person can accept it, or send it back for changes.</em>
</p>
<!-- markdownlint-enable MD033 -->

### Create and edit a task

Choose **New task** and enter a title. The task is due in seven days unless you set another date. Set **New tasks are due after** to zero for no default deadline. Subtasks have no default date. You can edit **Status**, **Due date**, **Priority**, **Assignee** and **Project** in rows, tables and cards. Depending on the status and your permissions, some fields are read-only and some actions are hidden. A control that would be refused shows its reason in place.

Open a task from the board or its source note, or from the [Inbox](05-collaboration-comments-messages.md#inbox-inbox) when it needs your attention. In a team, a shield means Orbit could not verify the [device that wrote the task](02-sync-history-security.md#identity-identity).

### Subtasks and prerequisites

A task hierarchy can have up to eight levels, including the top task. Moving a parent moves the whole branch. In **Subtasks**, use **Split into subtasks** to enter new titles or move selected unfinished checklist items out of the description.

Under **Prerequisites**, name what has to be finished first: a task, a decision, a review or a pull request. The prerequisites of a parent also apply to its subtasks. As long as one is open, Orbit marks the dependent tasks as waiting. An agent cannot start them yet, but a person with permission can. **Related** links items without making either wait.

### Tasks in a note

Creating a task from selected text links it to that passage. For a plain checkbox line, use **Turn a checkbox into a task**; on the board, giving it a due date or assignee turns it into a task too. To track the whole note instead, choose **Make the whole note a task**.

Orbit adds the task ID to the checkbox line and from then on updates only that line, preserving the surrounding text, line endings and block IDs. Ticking the box submits the task, together with a title you changed at the same time. It never accepts or reopens the task. To apply an untick or a separate title change, place the cursor on the line and choose **Review changes to a task line** in the editor menu or command palette. Recurring checkboxes stay under the control of the Tasks plugin.

### From start to acceptance

A task can move from **Backlog** to **Todo** to **In progress**. With **Submit for acceptance**, the person or agent doing the work can include a report. When the status changes to **Awaiting acceptance**, Orbit stops reminding the worker and notifies the person who can accept.

Choose **Accept** after checking the work, or **Send back** with a reason. Orbit checks the versions you saw and stops if there are open subtasks you have not accounted for. Only a person can accept a submission, finish an open task directly with **Done**, or reopen accepted work.

### Repeat, archive and delete

For a repeating task, completing or skipping an occurrence creates the next one. Canceling the task ends the series and sets its status to **Canceled**.

**Archive** hides a branch without changing its status. **Delete** moves the specified tasks to the trash, which shows who deleted them and when. **Restore** brings them back. The notice beside **Undo** tells you which open subtasks went with the parent and which stayed behind.

### Alone and in a team

In a personal workspace you can work with your agents without choosing teammates or an acceptor. In a team, the requester chooses who may edit and accept the task. A private parent makes its subtasks private. A shared task cannot refer to a private passage.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Create a task from a title, selection or checkbox | `task.create`, `task.from-selection`, `task.promote-checkbox` |
| Read or search tasks and list checkboxes | `task.get`, `task.list`, `task.list-checkboxes` |
| Edit, move or assign tasks | `task.update`, `task.move`, `task.assign` |
| Set a repeat rule, skip an occurrence or cancel the series | `task.set-repeat`, `task.skip`, `task.cancel` |
| Submit work or reopen a canceled or unaccepted task | `task.submit`, `task.reopen` |
| Archive, delete, restore or inspect the trash | `task.archive`, `task.delete`, `task.restore`, `task.list-deleted` |
| Write task changes back to the note, or check the note for new ticks | `task.write-line`, `task.check-line` |

Only a person can change the acceptor, confirm edits from a note or finish the task (`task.set-acceptor`, `task.take-line`, `task.finish`). See the [task reference](../reference/task.md) and [Tasks in your notes](../guide/note-tasks.md).

## The page of an item (`detail`)

Tasks, decisions and reviews share a dialog. Read the title and description, then expand **Facts**, **Everything else** or **History** as needed. **Previous** and **Next** follow the order of the list you opened.

A title or description is saved when you leave the field. Unsent comments and unfinished new items stay as drafts on this device. After you close the dialog, a notice offers to resume the draft; the draft remains when the notice is gone.

With enough space, **Open beside** displays two items side by side. **Hold at the side** keeps the details in the Obsidian sidebar until you switch back. On a phone the second item replaces the first, with a way back, and the sidebar opens as a drawer.

A link, reminder or event opens the corresponding item. If it fails because the module is off, enable it and try again. **Copy link** can point to a section, comment or change in a shared item. Private items cannot be shared this way.

If two devices change the same field, the dialog keeps both versions until you choose one. The [discussion](05-collaboration-comments-messages.md#comments-comment) beside the text supports replies and reactions.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Open an existing item or start a new one | `detail.open`, `detail.open-new` |
| See who changed a field and compare its values | `detail.list-changes` |
| Keep or discard a new item draft | `detail.keep-blank`, `detail.drop-blank` |
| Get a link to an item or location as text | `detail.copy-link` |
| Open the source note at the linked passage | `detail.open-note` |

Only a person’s action copies a link or decision block to the clipboard. See the [detail reference](../reference/detail.md).

## The board (`board`)

<!-- markdownlint-disable MD033 -->
<!-- picture: board-layouts -->
<p align="center">
  <img src="../assets/readme/plate-board-layouts-en.png" alt="Top left: Today lists one overdue task, one in progress, one ready and one waiting for others. Top right: the Autumn report list indents subtasks. Below: the same project as a table with status, assignee, due date, priority and what each task waits for." width="100%"><br>
  <em>Use Today to choose your next task, the list to see its parent and the table to compare deadlines.</em>
</p>
<!-- markdownlint-enable MD033 -->

**Today** is the initial layout. Each listed task appears once, under overdue, in progress, ready or waiting. Switch to **List**, **Table** or **Columns** without changing the tasks. In **Columns**, **Swimlanes** groups cards by a second field across rows. Empty columns fold into narrow strips in Columns and Swimlanes; press a strip to open it. Cards omit the field named in the swimlane heading unless you choose to show it. To trace prerequisites, open the [dependency graph](#relations-graph).

**Group by** status, person, project, note, priority, tag or parent. With **Order by**, choose a field available in this view and workspace or use **Manual order**. **Filter** by status, project, priority, tag, person or date. Select a count such as **Overdue** to apply that filter. Active filters appear above the list.

Select the magnifier or press `/` to open **Search tasks**. To include finished, canceled or archived tasks, change **Display**.

Except on **Today**, **Save view** stores the layout, groups, order, fields and filters under a name. Keep it for yourself or share it with the team. Only its creator can replace a shared view; others save a copy. Orbit remembers your last view, collapsed groups and column widths locally by person, tab and view.

Decisions and reviews use the same board controls. You can check vote counts and deadlines or group reviews by status and see approvals from the past thirty days.

The board renders rows as you scroll. If damaged records make it read-only, Orbit explains why. Choose **Show** to inspect the affected entries.

### Alone and on a phone

In a personal workspace you see your own tasks and your agents’ tasks, without a member filter or assignment controls. In narrow panes, details move below the title and the board shows one column at a time. Switch columns with the tabs and use the row menu for actions. Larger text makes the board switch to one column sooner.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Open the board or visit a specific view | `board.open` |
| Create a note from a team member’s card with a board link and up to 50 open shared tasks | `board.create-member-note` |
| Read a view or list saved views | `board.list`, `board.list-views` |
| Save, change or delete a view | `board.create-view`, `board.update-view`, `board.delete-view` |
| Move or reorder a card | `board.move-card` |
| Get a view link as text or refresh the board, syncing first if available | `board.copy-link`, `board.refresh` |

See the [board reference](../reference/board.md).

## Relations (`graph`)

Choose a goal in the **Dependency graph**. Read from left to right: work you can start now, the steps that depend on it, then the goal. Views and agents use the same relations to work out what can start. The goal card shows its full title. On other cards, a long name gives way to the due date.

In **Free arrangement**, moving a shared card moves it for the team. Private task positions stay private. If someone else has already moved the card, Orbit keeps their position.

The thick line marks the **Longest open chain**. Orbit compares paths in working days only if every open task on every path to the goal has an estimate. Otherwise it counts steps. **What to do next** lists ready tasks with reasons, overdue first.

Orbit flags a task due before its prerequisite, a missing prerequisite, a completed parent with unfinished subtasks, or a loop of tasks waiting for each other. Drag between cards to set a parent, prerequisite or related item. On a phone, use **Wait for…** to pick a prerequisite.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Find ready tasks and see why they qualify | `graph.list-next`, `graph.explain` |
| Trace the longest open chain | `graph.list-steps` |
| Find conflicts and possible fixes | `graph.check` |
| Read or change card positions | `graph.move-card`, `graph.list-places` |
| Write chosen tasks into a canvas | `graph.create-canvas` |

See the [graph reference](../reference/graph.md).

## Decisions (`decision`)

<!-- markdownlint-disable MD033 -->
<!-- picture: decide-review -->
<p align="center">
  <img src="../assets/readme/plate-decide-review-en.png" alt="Left: the decision whether to survey B2 earlier because of the gale, with three options, the reasons for and against each, the chosen one (keep to the plan) and why. Right: the report compared with the version that was approved; removed words are red and struck through, added words green and underlined, with the button Approve again below." width="100%"><br>
  <em>The decision explains why the survey date stayed the same. The review highlights the edits made since approval.</em>
</p>
<!-- markdownlint-enable MD033 -->

A decision keeps the question, background, options and their pros and cons, the tasks waiting on it and the eventual outcome. You can answer it in a note and copy the block to other notes. In a team, a decision usually takes this course:

```mermaid
flowchart LR
    A[Draft] -->|Start the vote| B[Voting]
    B -->|Deadline| C[Counting]
    B -->|Too few voters after three extensions| E[Waiting for the owner]
    C -->|An option has enough votes| F[Decided]
    C -->|Tie| D[Tie-breaker or owner decides]
    D --> F
    E --> F
    F -->|Follow-up tasks applied| G[Carried out]
    F -->|Another decision takes its place| H[Replaced]
```

### Vote

Choose **New decision** to start a draft. In a team, the owner or a maintainer can choose **Start the vote** once there are at least two options. For a quick vote, type `/decision` and enter the question and at least two options, one per line. A quick team vote opens immediately.

All members may vote unless you specify voters. **Minimum voters** sets how many people must vote; **What it takes** sets how many votes an option needs. Select an option to vote and select it again to remove that choice. Only a person can cast their own ballot.

Orbit checks that each ballot came from the voter and counts votes cast before the deadline even if they arrive later. If too few people voted, or nobody did, the vote is extended by three days, up to three times. Then the owner decides. After the deadline, Orbit leaves two minutes for late ballots to be counted. In a tie, the designated person decides or, if nobody is designated, the owner.

### Decide and carry out

When it’s your turn to decide, choose **Save privately** to keep your answer, reason and proposed task changes without voting or changing any tasks. Reopen the decision to revise the suggestion. It no longer appears if the question or the counted ballots change.

Choose an outcome, add a reason if useful and press **Decide**. You can include follow-up tasks in the same action or use **Carry it out** after a vote to create, start, cancel or assign tasks. If you decide and apply the changes together, one undo reverses both.

### Change or revisit a decision

**Correct the wording** keeps existing votes. **Ask anew** changes the question and starts a fresh vote, keeping old ballots in the history. On the **Day to look again**, you can keep the decision, decide again or replace it.

### Find a decision in the list

In a team workspace, open decisions appear under **Voting**. The other groups are **Draft**, **Counting**, **Tie**, **Waiting for the owner**, **Decided**, **Replaced** and **Carried out**. Each device works out the status and outcome from the records it has. If records are missing, the list shows **Waiting for complete records**. In either workspace, decisions whose day to look again is at most three days away or already past appear under **Look again**.

### Alone

In a personal workspace, select a list and choose **Turn into a decision** to use the preceding line as the question. You decide without a vote. Open decisions appear under **To decide**. The other states are **Decided** and **Replaced**. A private proposal from you or your agent appears only when it is your turn to decide.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Draft a question and options | `decision.create`, `decision.update` |
| Suggest an answer, reason and follow-up tasks in private | `decision.propose` |
| Read or find decisions and inspect their history | `decision.get`, `decision.list`, `decision.history` |
| Start a team vote or move its deadline | `decision.start`, `decision.update` |
| Apply the outcome of a team vote | `decision.apply` |
| Correct a slip, ask anew | `decision.correct`, `decision.reword` |
| Insert a decision block, get its text or undo insertion | `decision.place`, `decision.copy-block`, `decision.undo-placement` |
| Convert a list or propose a decision from a paragraph | `decision.quick`, `decision.request` |

Only people can vote, decide or reopen a decision (`decision.vote`, `decision.conclude`, `decision.reopen`). See the [decision reference](../reference/decision.md) and [Decide together](../guide/vote.md).

## Review (`review`)

**Submit for review** asks who should review the note and by when. Choose **One approval is enough** or **Everybody has to approve**. A line above the note shows the status, next reviewer and deadline without changing the file. A team cannot review a private note. You cannot approve your own submission.

Reviewers choose **Approve** for the version they see, or **Request changes** with a reason or existing remarks. After editing, the author chooses **Mark revised** to start the next round. **Give back** lets a reviewer decline this round until invited again. The requester can invite someone else or choose **Withdraw review** to stop without losing earlier rounds.

```mermaid
flowchart LR
    A[Needs review] -->|Approve| B[Approved]
    A -->|Request changes| C[Changes requested]
    C -->|Mark revised| D[Revised, ready for re-review]
    D -->|Approve| B
    D -->|Request changes| C
    B -->|Text edited| E[Approved, changed since]
    E -->|Approve again| B
```

A request that was stopped shows **Withdrawn**.

### Who can sign off

To require particular roles instead of naming reviewers, choose **Sign-off seats** and **Add a seat**. Name the seat and specify how many people must fill it. Select eligible members or a group. Check **Maintainers may fill it too** to include maintainers.

Each eligible person fills at most one seat. If Mu can fill either seat and Yining can fill only the first, Orbit assigns the first to Yining and the second to Mu, regardless of who approves first. The seats show who has approved and who is still needed. Only eligible candidates for open seats see the request in their Inbox.

Agents, former members, the round’s submitter, the person whose agent submitted it and anyone who requested this or an earlier round cannot fill a seat. A text change requires fresh approvals for every seat. The next round after a request for changes uses the same seats. Earlier reviews keep their original approval rule; `review.check` reports which rule applies.

### Which version was approved?

Orbit compares the current note with the reviewed copy, without Git. The copy holds the complete text, including properties. For a note of more than two million characters, Orbit records only which version was reviewed, without its text. Changes to properties you exempt in settings leave the approval intact. Other edits change the status to **Approved, changed since**.

If the note or the review changes before you respond, Orbit refuses the outdated response. If two devices respond at the same time, both responses stay on record, and the one for the newer version counts. For the same version, a request for changes counts more than an approval.

Renaming a note, even swapping two names, preserves its review. A copy or a new note at the old path needs a separate review.

### Alone and on a phone

In a personal workspace, your agent can submit notes for you to review. On a phone the Inbox lists the same requests. Comparisons use the review copies available on that device, without relying on Obsidian Sync history.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Submit a note or hand in work with a summary | `review.submit`, `review.hand-in` |
| Mark a sent-back note revised | `review.revise` |
| List reviews or inspect a review’s history | `review.list`, `review.list-steps` |
| Check whether a note is approved | `review.check` |
| Change reviewers, deadline or rule in a team | `review.update` |
| Withdraw a request | `review.withdraw` |

Only people can approve, request changes or reopen a review (`review.approve`, `review.send-back`, `review.reopen`). See the [review reference](../reference/review.md) and [Review what an agent wrote](../guide/agent-notes.md).

## Calendar (`calendar`)

<!-- markdownlint-disable MD033 -->
<!-- picture: calendar-project -->
<p align="center">
  <img src="../assets/readme/plate-calendar-project-en.png" alt="Top: November 2026 as a month with finished and open tasks on their days, one of them overdue, and the 18th marked as today. Bottom left: the page of the project “Autumn report” with its open tasks and dates. Bottom right: the number of finished tasks for each of the last 30 days." width="100%"><br>
  <em>The calendar shows deadlines, the project lists unfinished tasks and Statistics shows how many tasks the team finished each day.</em>
</p>
<!-- markdownlint-enable MD033 -->

The calendar uses a task’s due date, or its start date if there is no deadline. Canceled and archived tasks stay out. Decisions appear on their deadline or, once decided, on their review date. Archived and replaced decisions stay out.

Choose **Month** or **Week**, then use **Filter** to choose a project or, in a team, **Mine only**. On a phone, pick a day to see its list and open **More** for filters and **Overdue**. Expand a crowded day or the list of undated tasks. You can create a task on a date or move a task or decision review date by dragging, using the keyboard or choosing from the menu. **Undo** restores the date. Locked items explain why they cannot move. Change a team vote’s deadline in the decision itself.

**My reminders** opens the Inbox with dated items first, or today’s calendar if the Inbox is off. On desktop, a bell in the status bar signals unread reminders. Hover over it to see how many.

Open tasks trigger reminders starting three days before the deadline, on the due date and daily when overdue. One daily notice names a single item or gives counts by stage. It stays until you open or dismiss it. After sleep, only today’s notice appears. You can turn it off in settings.

**Chinese holidays** shows or hides public holidays, adjusted workdays and their explanation. Export an `.ics` snapshot for all items, your own or one project, using a window from 30 days ago through 370 days ahead; older overdue items may also appear. The dialog counts excluded private items. Choose **Save as .ics…** when a desktop save dialog is available, otherwise **Save to vault**.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List items in a date range | `calendar.list` |
| Read someone’s reminders | `calendar.list-reminders` |
| Open a day, month or week | `calendar.open` |
| Export a calendar file | `calendar.export` |
| Mark today’s reminders read across your devices | `calendar.mark-read` |

See the [calendar reference](../reference/calendar.md).

## Projects (`project`)

A project needs only a name. Open it from the board, a task, a folder menu or a link to see its purpose, status, tasks, next steps, notes, folders, decisions and GitHub repositories. A project can also use an [approval process](#project-gate-guard-flow-gate).

Use **Folders** to connect up to fifty confirmed shared folders. Hidden folders, the archive and Orbit’s own folders are excluded. Orbit follows authorized folder moves and renames. Under **GitHub repositories**, you can connect several repositories and specify a branch and publication folder for each.

In a team, the **Lead** or a maintainer can change project membership. Only maintainers can connect folders and repositories. Before a team note can be published, a maintainer must have connected the source folder and the destination repository on a verified device. The same applies to a branch or publication folder, if one is specified.

**Archive** removes the project from pickers and groups. **Delete** puts it in the trash, from which it can be restored for thirty days. Tasks keep their project link. Without a lead, any team member can edit or archive the project and undo the archive. Only maintainers can then appoint a lead, change members, delete the project or restore it from the trash.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read or find projects | `project.get`, `project.list` |
| Identify the project for a note or folder | `project.get-home` |
| List eligible folders | `project.list-suggestions` |
| Connect folders or repositories after confirmation, or follow a moved folder’s path | `project.connect`, `project.move-folder` |
| Create or edit projects | `project.create`, `project.update` |

See the [project reference](../reference/project.md).

## GitHub (`forge`)

Use **Connect GitHub** to choose how to sign in. On a phone, use an access token rather than the GitHub CLI or Git. Orbit checks the account and connection before each request. Switching accounts stops pending reads and clears local copies.

In **Issues** or **Pull requests**, filter by **Open**, **Closed**, **Merged** or **Draft** where applicable. **Mine** shows items that concern you. Open an item for its description and discussion. In a pull request, expand **Files and checks** to inspect **Files**, **Commits** and **Checks**. Large or binary files may show only their names. **Create task** links a task or opens the one already linked.

**Publish to GitHub** opens a preview of what will leave the vault, what stays and where each file will go. Publish a note from a connected folder as an issue or send it to a branch and open a pull request. Orbit sends only shared notes, attachments and embeds, and only if they have not changed since the preview. If you edit the note after publishing it, Orbit marks the difference, and **Publish again** updates the same pull request.

Only a person can publish a note, post a comment, review a pull request or merge it. A review applies to the commit that is displayed. To merge, choose a method and confirm. If somebody pushes again, changes the target branch or closes the pull request, you have to confirm anew. An agent needs your confirmation each time it closes an item, adds a label or resolves a discussion on a line.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Open a project’s GitHub view or read an item | `forge.open`, `forge.read`, `forge.get-pull` |
| Preview publication and check eligibility | `forge.check-note` |
| Link a task or find the one already linked | `forge.link-task` |
| Find published notes and subsequent edits | `forge.list-published` |
| Open the publication preview for you | `forge.open-publish` |
| Inspect errors and rate limits or retry a transient failure | `forge.retry-connection` |

See the [GitHub reference](../reference/forge.md) and [Put a note on GitHub](../guide/publish.md).

## Automations (`flow`)

### Ask an agent when a task is created

**Add an automation** starts from an example and leaves the rule off. A new task is the only trigger for these local automations. Check the instructions, model and account before choosing **Turn on**: each request may cost money. Use an API model or your own server; Pi subscriptions are not supported. Only you can enable the automation on this device. Changing the instructions, model or account turns it off.

Each automation sends at most one request per event, even after a restart, and at most twenty in any 24 hours. It ignores events older than a day, private or undone actions, and whatever agents or other automations do. **What automations did** shows **Waiting to start**, **Handed to the agent** or **Didn’t run**, with the reason. “Handed to the agent” means that the request has arrived; the work itself may not be finished.

### Project templates and messages

In a team, a maintainer creates templates and edits stages in **Automations and flows**. The project lead or a maintainer opens **Project approvals** from the list or the project to choose a template version. Changes apply to new projects or explicit upgrades.

Steps can run in sequence or in parallel, each with a required number of approvals. If a separate approver is required, the person who did the work cannot approve it. Only people can approve or send back a step. Sending it back restarts approvals for that step and later ones.

Project leads and maintainers can choose **New message rule** beside **Automatic rules**, select an event for a project and write the message. Only maintainers can set workspace-wide rules. A rule runs with its creator’s permissions, at most once per event. After three steps in a chain, it switches off and posts a message.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read this device’s automations and latest run outcomes | `flow.list` |
| Create a disabled automation, turn one off or delete it | `flow.create`, `flow.turn-off`, `flow.delete` |

Only a person can enable or edit an automation (`flow.turn-on`, `flow.change`). Orbit records runs and retires older entries itself (`flow.record-run`, `flow.forget-run`). See the [automation reference](../reference/flow.md).

## Project gate guard (`flow-gate`)

Turning off [Automations](#automations-flow) does not remove an approval requirement. If a project’s template requires approval before publishing a note, Orbit still checks it when you publish to GitHub. The same rule can apply to completing a task or archiving a project. Only the actions selected in the template are checked. If one is blocked, Orbit explains what is missing and who can approve.

Only the designated emergency member can grant a one-time exception with a reason and expiry. Orbit creates a follow-up task. An exception cannot bypass permissions or open conflicts, and is unavailable for templates containing human-only steps or steps other than approvals.

Agents cannot approve or send back a step, grant an exception or use one. The guard has no separate controls or agent operations. See the [project gate guard reference](../reference/flow-gate.md).

## Statistics (`metrics`)

**Statistics** compares writing, tasks, comments, decisions and reviews with the preceding period. Choose a figure to follow over 7, 30, 90 or 365 days. **All numbers** shows the full set. **Customize** lets you arrange, hide or restore widgets on this device. **Copy as CSV** copies daily rows.

Open **Metric pages** from the page menu to arrange several questions on one page. Orbit saves the questions and layout and recalculates the answers when you open it. Personal pages stay on this device. Only maintainers can share a page with the workspace.

### What a figure means

**What counts** shows the definitions that you and your agent both use: what is counted, in which unit, from which data, how the figures can be combined or broken down, and who may see them. **Explain** shows how one figure came about, with its formula, the numbers that went into it and the data that is missing.

Orbit gives a number only if it is known. If nothing could be counted, the data is incomplete, the module it comes from is off or the value is unknown, Orbit says which of these it is and never shows a zero instead. For incomplete data it states the possible range. Days without data are marked as missing, and estimates are labeled **Estimated**.

**Forecast** simulates the remaining work, using how much was completed on each of the last 28 or 56 days. P50 and P85 are the dates by which 50% and 85% of the simulations finish. They are estimates, not deadlines. If no work was completed on any of these days, there is no forecast.

**Words** separates your typing from agent writing, external changes and bulk edits. **Activity score** combines writing, work outside the editor, checks, tasks and rhythm. It shows each component’s weight, daily limit and points.

### Alone and in a team

In a personal workspace you see figures for yourself and your agents. In a team, switch between **Everyone** and **Me**. Viewing another member’s figures is off by default and requires team permission. Queries for a single metric go less far: they return only your own figures or team totals, and totals only if at least four people can be counted.

Without Git, counts come from this device. A computer with Git can count your commits and sync the results with other records.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Compare periods; specify `who` for a member if allowed | `metrics.list` |
| Read metric definitions | `metrics.list-definitions` |
| Query a metric, explain it or forecast completion | `metrics.query`, `metrics.explain`, `metrics.forecast` |
| Read saved metric pages | `metrics.page-list`, `metrics.page-get` |
| Open a period or day in Statistics | `metrics.open` |
| Count Git commits not yet included | `metrics.run-count` |

See the [statistics reference](../reference/metrics.md).

## Related pages

- [Chapter 2: Devices, history and access](02-sync-history-security.md): how records reach other devices, and what happens when two of them change the same task.
- [Chapter 4: Writing, rich content and export](04-writing-rich-content-export.md): the notes that tasks, decisions and reviews point into, and the properties whose change a review can allow.
- [Chapter 5: Comments and messages](05-collaboration-comments-messages.md): the threads on an item, the Inbox that collects what waits for you, and notifications.
- [Chapter 6: AlphainO, search and memory](06-alphaino-agent-search-memory.md): the agent that hands in work, and what it may do without asking.
- [Chapter 7: Interface, settings and first steps](07-ui-design-layout-onboarding.md): the settings pages where a module is switched off, and the guide that opens inside Orbit.
