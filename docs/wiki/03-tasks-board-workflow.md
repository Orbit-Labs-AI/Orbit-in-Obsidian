# Chapter 3: Tasks, decisions and review

English | [简体中文](03-tasks-board-workflow.zh-CN.md)

Work in Orbit is a set of records that read each other. A task waits for a decision, a decision releases a task, a note is approved before its results are quoted, and the calendar and the statistics count what the others did. This chapter shows what each module of that work is for, how it is used, how it works, and what an agent may do in it. After it you can write a task down, see what holds it up, settle a question, have a note approved, and know which three steps only a person may take.

<!-- markdownlint-disable MD033 -->
<!-- picture: tasks -->
<p align="center">
  <img src="../assets/readme/plate-tasks-en.png" alt="Top: the board in columns, from Backlog to Awaiting acceptance, with people and due dates on each card. Bottom left: the task “Recount B2 quadrats” (7 of them) with its facts, a description and three subtasks, two of them done. Bottom right: the dependency graph of “Submit the report”: three tasks that can go on now, one that waits for the recount, and the goal." width="100%"><br>
  <em>The board shows who does what, the task shows how, and the dependency graph shows what the goal still waits for.</em>
</p>
<!-- markdownlint-enable MD033 -->

## The modules of this chapter

| Module | What it does | Can it be switched off | Read more |
| --- | --- | --- | --- |
| [Tasks (`task`)](#tasks-task) | Keeps one piece of work with its status, days, people, subtasks and what it waits for. | Yes | [Keep track of tasks](../guide/tasks.md) |
| [The page of an item (`detail`)](#the-page-of-an-item-detail) | Opens any task, decision or review in one dialog, with its facts, its threads and its history. | Yes | [Keep track of tasks](../guide/tasks.md) |
| [The board (`board`)](#the-board-board) | Shows tasks, decisions and reviews in the same layouts, filters and saved views. | Yes | [Arrange the board](../guide/board.md) |
| [Relations (`graph`)](#relations-graph) | Works out what can begin, what holds a task up and which chain decides the end, and draws it. | Yes | [See what holds up what](../guide/plan.md) |
| [Decisions (`decision`)](#decisions-decision) | Records a question with its options, the vote or the answer, the reason and what follows from it. | Yes | [Settle a question](../guide/decide.md) |
| [Review (`review`)](#review-review) | Carries a note through rounds of approval and keeps the text that was approved. | Yes | [Have a note approved](../guide/review.md) |
| [Calendar (`calendar`)](#calendar-calendar) | Puts everything with a date on its day and reminds once a day. | Yes | [See your days](../guide/calendar.md) |
| [Projects (`project`)](#projects-project) | Gathers the tasks, notes, folders and repositories of one goal. | Yes | [Keep a project together](../guide/projects.md) |
| [GitHub (`forge`)](#github-forge) | Reads issues and pull requests beside the notes, links them to tasks and publishes a note. | Yes | [Work with GitHub](../guide/github.md) |
| [Automations (`flow`)](#automations-flow) | Asks your agent on this device when something happens, once for each event. | Yes | [Let something happen by itself](../guide/automate.md) |
| [Statistics (`metrics`)](#statistics-metrics) | Counts writing, tasks, comments, decisions and reviews, each number with its definition. | Yes | [Read your numbers](../guide/numbers.md) |

## How they work together

Qing Lin has to send the autumn report of the intertidal station to the reserve office by Friday. The report note still carries a line in its list of things to do: the seven quadrats with bare patches on the B2 low shore have to be counted again. Qing Lin selects that line and presses **New task**. The task joins the project of the folder it stands in, and Yining Shen, who counted on the reef, gets it. Two things must be settled before the results section can be written. The density chart waits for the recount, and one question is open: whether those seven quadrats still count in the mean. The task for the results section names both as prerequisites, so it cannot begin before them.

Zhou Mu checks the temperature and salinity records against the note on probe calibration. Qing Lin gives the agent the task of merging the tables of both rounds. The agent finishes its part, writes what it did and presses **Submit for acceptance**. The task moves to **Awaiting acceptance** and the reminders to the agent stop. Qing Lin reads the report and presses **Done / Accept**. The question is then decided with a reason, the tasks that waited for it can begin, and the results section is written.

When the note is finished it goes to review. Yining Shen reads the version on the screen and presses **Approve**. The due days of all these tasks stand in the calendar, which reminded from three days before, and the statistics count the tasks finished, the decision made and the review approved.

```mermaid
sequenceDiagram
    participant P as Qing Lin
    participant N as Note
    participant T as Task
    participant G as Relations
    participant A as Agent
    participant D as Decision
    participant R as Review
    participant C as Calendar and statistics

    P->>N: Select the line about the seven quadrats
    N->>T: New task from the selection
    P->>T: Name the chart and the open question as prerequisites
    T->>G: Read what can begin
    G-->>P: The recount and the question first, the results section waits
    P->>A: Give the agent the tables of both rounds
    A->>T: Submit for acceptance with a report
    T-->>P: Waiting for you to accept
    P->>T: Done / Accept
    P->>D: Decide, with a reason
    D->>T: Carry it out, the results section can begin
    A->>R: Hand in the finished note
    R-->>P: Waiting for your check
    P->>R: Approve
    T->>C: The due days and the counts follow
```

Three steps of this story belong to a person alone: pressing **Done / Accept** on a task, pressing **Approve** or **Request changes** on a note under review, and voting, deciding or reopening a decision. An agent may prepare each of them, and every record names the agent that wrote it, but it may not take them. These are the acts other people rely on. An accepted task says that somebody checked the work, an approved note says that somebody read the text, and a settled decision says that the question is closed. An agent that could take them could certify its own work, and nobody would see the difference.

## Tasks (`task`)

<!-- markdownlint-disable MD033 -->
<!-- picture: task-lifecycle -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/task-lifecycle-en-dark.svg">
    <img src="../assets/readme/task-lifecycle-en-light.svg" alt="The states of a task are Backlog, Todo, In progress, Awaiting acceptance and Done, with Canceled beside them. People and agents can plan, start, submit and send back. Accepting, finishing directly, and reopening accepted work are left to people." width="100%">
  </picture><br>
  <em>An agent can carry a task as far as submitting it; a person accepts it.</em>
</p>
<!-- markdownlint-enable MD033 -->

A task is one piece of work with a title, one of six statuses, days, people, subtasks and the things it waits for. You meet it in the board, in the page of an item, in the note it came from, and in the [Inbox](05-collaboration-comments-messages.md#inbox-inbox) when it waits for you. In a team, a small shield beside a task means that Orbit could not confirm the device that wrote it ([Identity](02-sync-history-security.md#identity-identity)).

Press **New task** and write a title. A new task is due seven days ahead, and the setting **New tasks are due after** changes that; subtasks get no date of their own. In the row, in the table and on the card you change **Status**, **Due date**, **Priority**, **Assignee** and **Project** where they stand. A control that would be refused is locked with the reason it would give.

The six statuses are **Backlog**, **Todo**, **In progress**, **Awaiting acceptance**, **Done** and **Canceled**. A task holds subtasks eight levels deep, and a whole branch moves with one change of its parent. In **Subtasks**, **Split into subtasks** creates the titles you enter and moves just the checklist steps you select out of the description. **Prerequisites** names the tasks, decisions, reviews and pull requests that have to be finished first, and what a parent waits for holds for its subtasks. **Related** ties two items without making either wait.

A task can also live in a note. Select words in the note and press **New task**, or give a plain checkbox a date, a priority or a person, and Orbit writes its ID into that line. From then on only the marked line changes when the task changes, so words typed beside it, line ends and block IDs stay. Ticking the line submits the task for acceptance, including any title change made with the tick. To apply an untick or a separate title change, place the cursor on the line and choose **Review changes to a task line**. To track the whole note instead, choose **Make the whole note a task**. Both commands are in the editor menu and the command palette.

Whoever does the work hands it in with **Submit for acceptance** and a report. The task moves to **Awaiting acceptance**, the reminders to the worker stop, and the person who can accept is told. That person presses **Done / Accept**, or presses **Send back** with a reason. Only a person can reopen accepted work, even when it has changed since.

**Archive** puts a task and its branch out of sight without changing the status. **Delete** moves the named tasks to the trash, which lists them with day and author, and **Restore** brings them back. The line beside **Undo** says how many open subtasks went along and which stay.

### Alone and in a team

In a personal workspace a task has no people fields. You can give it to your own agents, they hand it in to you, and nobody has to be chosen to accept. In a team the person who asks chooses who may edit the task and who accepts it.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Write a task down, from a title, from selected words or from a checkbox | `task.create`, `task.from-selection`, `task.promote-checkbox` |
| Read one task, find tasks, list checkboxes | `task.get`, `task.list`, `task.list-checkboxes` |
| Change fields, place and assignee | `task.update`, `task.move`, `task.assign` |
| Choose who accepts the task (person only) | `task.set-acceptor` |
| Hand in for acceptance | `task.submit` |
| Archive, delete, restore | `task.archive`, `task.delete`, `task.restore`, `task.list-deleted` |
| Write back into the note | `task.write-line`, `task.check-line` |
| Take a change from the note into the task (person only) | `task.take-line` |

Finishing a task and reopening accepted work are not in this table: only a person can do them (`task.finish`, `task.reopen`). Input, results and refusals are in the [task reference](../reference/task.md). For the steps, see [Keep track of tasks](../guide/tasks.md) and [Tasks in your notes](../guide/note-tasks.md).

## The page of an item (`detail`)

A task, a decision and a review open in the same dialog. The title and the text stand in the middle, the facts in one sentence, and everything else behind one folded line that says what it holds. **Facts**, **Everything else** and **History** are its parts, and **Previous** and **Next** go through the list the item was opened from.

Words typed but not sent stay on this device. A title and a description are saved when you leave them, and a comment or a new item waits as a draft that is offered for ten seconds after the dialog is closed. **Open beside** shows a second item next to the first, and **Hold at the side** keeps the details in the sidebar of Obsidian instead of the dialog until you put them back.

The same dialog serves every kind of item, so a link, a reminder or an event opens the item it names. If the module that would open it is switched off, the link goes to the source instead. When two devices changed the same field, the dialog shows **Two versions** and keeps them until somebody chooses. **Copy link** gives a link to a place in an item and opens it at the same part, comment or change; a private item is refused.

The thread of an item is the same thread as in [Comments](05-collaboration-comments-messages.md#comments-comment), with replies and reactions beside the text.

### On a phone

A second item opens in place of the first, with the way back, and the sidebar is the drawer of Obsidian.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Open an item, or the empty page of a new one | `detail.open`, `detail.open-new` |
| Read who changed which field, and from what to what | `detail.list-changes` |
| Keep what was typed on an empty page, or take it off | `detail.keep-blank`, `detail.drop-blank` |
| Copy a link to an item or to a place in it | `detail.copy-link` |
| Open the note of an item at its place | `detail.open-note` |

Input, results and refusals are in the [detail reference](../reference/detail.md).

## The board (`board`)

<!-- markdownlint-disable MD033 -->
<!-- picture: board-layouts -->
<p align="center">
  <img src="../assets/readme/plate-board-layouts-en.png" alt="Three layouts of the same tasks. Top left: Today with what can start and what waits. Top right: the list of the autumn report with subtasks. Bottom: the table with status, assignee, due date, priority, project and what each task waits for." width="100%"><br>
  <em>Today, list and table show the same tasks; switching the layout changes nothing in them.</em>
</p>
<!-- markdownlint-enable MD033 -->

The board shows the same records in several ways. It opens on **Today**, which lists what is overdue, what to go on with, what can begin and what waits, each task once and with its place. **List**, **Table** and **Columns** are the other layouts, and with columns a second field can lie across them as **Swimlanes**. Empty columns fold into narrow strips in both layouts. Press a strip to open it. Cards omit the field in the swimlane heading unless you choose to show it.

**Group by** state, person, project, note, priority, tag or parent, **Order by** any field or by hand, and **Filter** by state, project, priority, tag, person and date. The counts above the tasks, such as **Overdue**, filter with one press, and every filter in effect is named above the list. **Search** opens from the magnifier or with `/`. Finished, canceled and archived tasks stay out until **Display** shows them.

**Save view** keeps layout, grouping, order, fields and filters under a name, for you or for the team. Only the person who saved a shared view can replace it; everybody else saves a copy. What was collapsed, the column widths and the last view are kept for each person, tab and view on this device.

Tasks, decisions and reviews share the layouts, filters and views. One board can show open votes with their counts and deadlines, and reviews by state with the approvals of the last thirty days.

Only what is in sight is drawn, and one changed task changes one row, so a board with thousands of rows does not pause. When records are damaged, the board says why it is read-only and names the entries under **What needs attention** instead of hiding them.

### Alone and on a phone

In a personal workspace the board shows your own work and your agents' work, without a member filter or assignment controls. Below 510 px the facts stand under the title, one column is shown at a time with the others as tabs, and every key action has its line in the row menu.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Open the board, or one of its views for a visit | `board.open` |
| Read a view as a person sees it, list the views | `board.list`, `board.list-views` |
| Save, change or delete a view | `board.create-view`, `board.update-view`, `board.delete-view` |
| Move a card into another column or place | `board.move-card` |
| Copy a link to a view, sync now and read the records again | `board.copy-link`, `board.refresh` |

Input, results and refusals are in the [board reference](../reference/board.md). For the steps, see [Arrange the board](../guide/board.md).

## Relations (`graph`)

One reading of all relations tells every view and every agent the same: what can begin, what a task holds up, which chain decides the end and what contradicts itself. The **Dependency graph** draws the way to one goal, from what can be done now at the left to the goal at the right, one column for each step. **Free arrangement** lets cards be placed by hand; their places are kept for each person and device.

**Longest open chain** is drawn thick and can be read step by step. It is counted in working days only when every task on the way has an estimate, and otherwise in steps. **What to do next** lists what can be done now, late tasks first, with the reason for each.

Contradictions are named at the task instead of being left to the reader. They are a day earlier than that of a prerequisite, a prerequisite that is gone, a done parent with open subtasks, and tasks that wait for each other. A line from one card to another makes it a subtask, a prerequisite or related; on a phone **Wait for…** opens a list to choose from.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| What can be done now, and why | `graph.list-next`, `graph.explain` |
| The chain that decides the end | `graph.list-steps` |
| Contradictions and what settles them | `graph.check` |
| Move a card of the free arrangement | `graph.move-card`, `graph.list-places` |
| Write chosen tasks into a canvas | `graph.create-canvas` |

Input, results and refusals are in the [graph reference](../reference/graph.md). For the steps, see [See what holds up what](../guide/plan.md).

## Decisions (`decision`)

<!-- markdownlint-disable MD033 -->
<!-- picture: decide-review -->
<p align="center">
  <img src="../assets/readme/plate-decide-review-en.png" alt="Left: the decision whether to survey B2 earlier because of the gale, with three options, the reasons for and against each, the chosen one (keep to the plan) and why. Right: the report compared with the version that was approved; removed words are red and struck through, added words green and underlined, with the button Approve again below." width="100%"><br>
  <em>A decision keeps its reason, and a note that changed after approval shows exactly which words are new.</em>
</p>
<!-- markdownlint-enable MD033 -->

A decision records a question, its options with the points for and against each, a background, the tasks that wait for it, and later the outcome with its reason. It can stand in a note as a block, where it is answered in place, and the block can be copied to other notes.

Press **New decision**, or type `/decision` at the cursor and let the marked items of a list become the options. A draft waits until its owner presses **Start a vote**. In a team every member votes unless voters are named; **Minimum voters** sets how many people have to vote, and **What it takes** says how many answers an option needs. A vote ends at its deadline. With no ballots or too few it goes on for three days, at most three times, and then the owner decides.

**Cast your vote** casts your own ballot and never goes through an agent; a second press takes it back. Two minutes after the end, a tie is settled by the person named in the decision, or by the owner. A ballot counts only when its author is its voter, and a ballot cast before the end counts whenever it arrives. Every device comes to the same count.

**Decide** settles the question with a reason, and only a person presses it. **Carry it out** starts, cancels or assigns the tasks that follow, in the same press, and one undo takes both back. **Correct the wording** mends a slip and keeps the votes; **Ask anew** changes the question, and everybody votes again while the old votes stay in the history. **Day to look again** brings a decided question back with three ways on: it still holds, decide again, or replace it.

The states are **Draft**, **To decide**, **Voting**, **Counting votes**, **Tied**, **Not enough votes**, **Decided**, **Carried out** and **Replaced**. State, end and outcome follow from the same records on every device; nobody writes that a vote has ended.

### Alone

In a personal workspace there are no votes. You settle the question yourself, the states are **To decide**, **Decided** and **Replaced**, and a suggestion that you or your agent prepare in private shows only when it is your turn to decide.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Prepare a question, its options and its background | `decision.create`, `decision.update`, `decision.propose` |
| Read a decision, find decisions, read the history | `decision.get`, `decision.list`, `decision.history` |
| Start the vote, move the deadline | `decision.start`, `decision.update` |
| Carry out what the ballots decided | `decision.apply` |
| Correct a slip, ask anew | `decision.correct`, `decision.reword` |
| Put a decision into a note, or take it out again | `decision.place`, `decision.copy-block`, `decision.quick`, `decision.request` |

Voting, deciding and reopening are not in this table: only a person can do them (`decision.vote`, `decision.conclude`, `decision.reopen`). Input, results and refusals are in the [decision reference](../reference/decision.md). For the steps, see [Settle a question](../guide/decide.md) and, in a team, [Decide together](../guide/vote.md).

## Review (`review`)

A review carries a note through rounds until somebody approves it. Press **Submit for review** and choose who reviews it, by when, and whether **One approval is enough** or **Everybody has to approve**. Instead of naming reviewers you can choose **Sign-off seats** and press **Add a seat**: each seat has a **Seat name**, **How many** people fill it, and **Members who may fill it**, **Or a group**, or **Maintainers may fill it too**. One line above the note says how it stands, whose turn it is and by when, and that line is never written into the file.

The reviewer presses **Approve** for the version on the screen, or **Request changes** with a reason, and the note goes back to whoever asked. The author presses **Mark revised** and the next round begins. **Give back** says that a reviewer cannot do it this time, and whoever asked may invite somebody else. **Withdraw** ends a request that is no longer needed and keeps the earlier rounds.

With seats, one approval fills one seat, also when its author could fill several; Orbit uses the largest possible matching, so two people fill two seats in either approval order. The round's submitter, the person whose agent submitted it, the person who first asked or asked again in a later round, agents and a member who left the team fill no seat. A reviewer who gives the review back is no longer waited for in that round until somebody asks them again. Every seat shows who fills it and whom it waits for, and only people who can fill a waiting seat find the review in their Inbox. A changed text asks every seat again, and requesting changes begins the next round with the same seats. Earlier reviews keep the one-approval or everybody rule they were judged by, and `review.check` names the rule that applies.

Orbit keeps the text of every version somebody judged and compares it with the present one. A later edit therefore shows by itself: the state becomes **Approved, changed since**, and the approved text is still there to read, without Git. Properties named in the settings may change without ending an approval; every other change of text or properties does.

An answer is recorded only for the version the person saw, and it is refused when the note or the review has changed meanwhile. Two devices that answered at once keep both answers: the one about the newer version holds, and on the same version a send-back stands over an approval.

The states are **Needs review**, **Changes requested**, **Revised, ready for re-review**, **Approved**, **Approved, changed since** and **Withdrawn**. A review follows its note through renames, and a copy or a new note at the old path starts a review of its own.

### Alone and on a phone

In a personal workspace an agent submits its notes to you, and only you approve, ask for changes or reopen. On a phone the Inbox lists the same notes, and the versions come from Obsidian Sync and kept copies, because phones and tablets have no Git.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Submit a note, hand in finished work | `review.submit`, `review.hand-in` |
| Mark a sent-back note revised | `review.revise` |
| List reviews, read the steps of one | `review.list`, `review.list-steps` |
| Check whether a note is approved | `review.check` |
| Change reviewers, day and rule | `review.update` |
| Withdraw a request | `review.withdraw` |

Approving, requesting changes and reopening are not in this table: only a person can do them (`review.approve`, `review.send-back`, `review.reopen`). Input, results and refusals are in the [review reference](../reference/review.md). For the steps, see [Have a note approved](../guide/review.md) and, in a personal workspace, [Review what an agent wrote](../guide/agent-notes.md).

## Calendar (`calendar`)

<!-- markdownlint-disable MD033 -->
<!-- picture: calendar-project -->
<p align="center">
  <img src="../assets/readme/plate-calendar-project-en.png" alt="Top left: November 2026 as a month with finished and open tasks on their days, the 18th marked as today. Top right: the page of the project “Autumn report” with its open tasks and dates. Bottom: the number of finished tasks for each day over six weeks." width="100%"><br>
  <em>The calendar shows when, the project page what is left, and the statistics how much is done.</em>
</p>
<!-- markdownlint-enable MD033 -->

The calendar puts every task and decision with a date on its day, in **Month**, in **Week** or, on a phone, in a list by day. Overdue items come first. A crowded day or the items without a date can be unfolded, and a task can be made on a day. Drag a task, or the day on which a decision is looked at again, to another day, use the keyboard, or choose a date from the menu. **Undo** restores the previous date, and a locked item says why it cannot move.

**My reminders** opens the Inbox with the dated items first. On a computer a bell stands in the status bar while a reminder is unread; it carries no number and says how many on pointing. An open task reminds from three days before its day, on the day, and every day while it is overdue. One message a day names the only thing due or counts the dates in each stage, and it stays until it is opened or closed; a setting switches it off. After hours or days of sleep there is one message about today, not one for each day that was missed.

**Chinese holidays** marks public holidays and adjusted workdays, and one switch hides both the marks and the explanation. **Save to vault** writes what has a date as an `.ics` file for another calendar, all of it, only yours or one project; private tasks stay out, and the dialog says how many.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List what has a date between two days | `calendar.list` |
| List what is up to a person | `calendar.list-reminders` |
| Open the calendar at a day, month or week | `calendar.open` |
| Write the calendar file | `calendar.export` |
| Mark reminders as read on all devices | `calendar.mark-read` |

Input, results and refusals are in the [calendar reference](../reference/calendar.md). For the steps, see [See your days](../guide/calendar.md).

## Projects (`project`)

A project gathers the tasks, notes, folders and repositories of one goal. A name is enough; folders and GitHub repositories are optional. Its page shows what the project is for, its tasks with what comes next, its notes, folders, decisions and repositories, and whether it is archived. It opens from the board, from a task, from the menu of a folder and from a link. A project can also be bound to a flow template, so finishing a task, closing the project or publishing a note waits at a gate that says what is missing and who can approve it (see [Automations](#automations-flow)).

**Folders** binds up to fifty folders to a project, **GitHub repositories** several repositories with a branch and a folder for publications. Only confirmed shared folders can be bound; the archive, hidden folders and Orbit's own folders are left out. A project follows its folder when an authorized person moves or renames it, and a move that an agent asks for needs a confirmation.

In a team the **Lead** and the maintainers change the project team, and only the maintainers change the folders and the repositories; an agent asks first. A team's note goes out only if a maintainer has connected both its folder and the repository on a confirmed device; a branch or a publishing folder, if one is set, has to come from there too. **Archive** takes a project out of the pickers and the groups, **Delete** puts it into the trash for thirty days, and its tasks stay as they are. A project without a lead can be edited by anyone on the team.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read a project, find projects | `project.get`, `project.list` |
| Say which project a note or folder belongs to | `project.get-home` |
| List folders that could be bound | `project.list-suggestions` |
| Bind folders and repositories, follow a folder | `project.connect`, `project.move-folder` |
| Create a project, change it | `project.create`, `project.update` |

Input, results and refusals are in the [project reference](../reference/project.md). For the steps, see [Keep a project together](../guide/projects.md).

## GitHub (`forge`)

The GitHub module reads the issues and pull requests of a project's repositories beside the notes. **Connect GitHub** chooses how to sign in; on a phone that is an access token instead of the GitHub CLI or Git. Each request checks the account and the connection before it is sent, and changing the account ends the reads and forgets the copies on this device.

**Issues** and **Pull requests** are views below the title, with **Open**, **Closed**, **Merged** and **Draft** beside them; **Mine** narrows to what concerns you. The dialog of an item shows its description, its thread and its checks; diffs and commits stay out of that view. **Create task** links a task to an item, or opens the task that is linked already.

**Publish to GitHub** sends a note from a bound folder to a branch and opens a pull request, or publishes the note as an issue. The window shows what will be sent, what stays here and where each file goes, and only shared, unchanged notes, attachments and embeds can leave the vault. **Publish again** updates the same pull request, and a note that changed since its publication is flagged.

**Review a pull request** gives a verdict on the commit on the screen, **Merge pull request** merges it with the method you choose, and **Comment on GitHub** posts a comment. Each of them waits for your press. A new push, a changed target branch or a closure cancels the confirmation, so nothing unseen is confirmed or merged. No agent operation comments, gives a verdict, merges or publishes; closing an item, adding a label or resolving a thread on a line needs your yes each time.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Open the view of a project, read an item | `forge.open`, `forge.read`, `forge.get-pull` |
| Read what would be published, and whether it may go | `forge.check-note` |
| Link a task to an item, or find the one that is linked | `forge.link-task` |
| List published notes and whether they changed | `forge.list-published` |
| Prepare the publish window for the person | `forge.open-publish` |
| See why a request failed and when a limit lifts | `forge.retry-connection` |

Input, results and refusals are in the [forge reference](../reference/forge.md). For the steps, see [Work with GitHub](../guide/github.md) and [Put a note on GitHub](../guide/publish.md).

## Automations (`flow`)

An automation is one sentence on this device: what starts it and what your agent is asked. It is made from a ready example, and the only event that starts one at present is a new task. **Add an automation** writes one that is off; only you turn it on with **Turn on**, for the model and account shown. Other words, another model or another account turn it off, and it stays on the device where it was turned on, because the account that pays is known only there.

Each event asks once, also after a crash. What could not start within a day is skipped and says why, and one automation asks at most twenty times a day. **What automations did** lists each run as **Waiting to start**, **Handed to the agent** or **Didn’t run**, with the reason. What agents and automatic steps do, what was undone and what is private starts nothing.

A project can also carry a flow template: named steps that run one after another or side by side, with a set number of approvals and separation of duties, so whoever did the work cannot approve it. A used template keeps its version, later changes count for new projects or explicit upgrades, and a bound template guards task completion, project close and note publishing with a gate that says what is missing and who can approve it. A maintainer writes templates in a team, the project lead or a maintainer binds one, and only a person approves a step, sends it back or grants the named emergency member's time-limited exception with its reason and follow-up task. Rules of the form “when this happens, post that notice” are declared by the project lead; they run through the ordinary gate with the setter's rights, fire at most once per event and switch themselves off with a notice after three steps in a chain. Steps are in [Let something happen by itself](../guide/automate.md).

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read the automations of this device and how their last run went | `flow.list` |
| Record what an automation did, forget old runs (person only) | `flow.record-run`, `flow.forget-run` |

Turning an automation on, changing it and deleting it are not in this table: they wait for the person (`flow.turn-on`, `flow.change`, `flow.delete`). Input, results and refusals are in the [flow reference](../reference/flow.md). For the steps, see [Let something happen by itself](../guide/automate.md).

## Statistics (`metrics`)

**Statistics** counts writing, tasks, comments, decisions and reviews over a period and compares it with the one before. Choose a number and follow it over 7, 30, 90 or 365 days; **All numbers** opens the whole set, and **Customize** arranges, hides and restores the widgets on this device. **Copy as CSV** takes the daily rows out.

From the page menu, **Metric pages** composes pages of metric questions; a saved page keeps only the questions and the places of its tiles, and opening it asks again. Personal pages stay on this computer, and shared pages are published for the whole workspace.

Every number comes from one dictionary, each with its name in both languages, version, unit, aggregation, allowed splits, sources and visibility; **What counts** names what is counted, and an agent reads the same definitions. A figure carries one of five states — known, nothing to divide by, incomplete with bounds, its source module off, or unknown — and only a known figure is shown as a number; the other four are never shown as zero. A total for several people is withheld while fewer than four people count, and an individual value is visible only to that person. **Explain** beside a figure shows its formula, definition version, counted numerator and denominator and what is missing, and **Forecast** estimates P50 and P85 completion days from 28 or 56 days of delivery throughput. A day without data is shown as missing, never as a measured zero, and an estimate is labelled **Estimated**. A number whose source module is switched off is shown as such, never as zero.

**Words** separates what you typed, what an agent wrote, what came from outside and what was changed in bulk. **Activity score** puts writing, work outside the editor, checks, tasks and rhythm into one figure and shows its parts, weights, daily limit and points beside it.

### Alone and in a team

In a personal workspace the figures are yours and your agents'. In a team you switch between **Everyone** and **Me**, and you can look at another member when the team allows it. Without Git the counts come from this device; a computer of the same person counts what Git remembers and the numbers arrive with the other records.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read the numbers of a period, with the one before | `metrics.list` |
| Read what each number counts | `metrics.list-definitions` |
| Query a metric, explain it or forecast completion | `metrics.query`, `metrics.explain`, `metrics.forecast` |
| Read saved metric pages | `metrics.page-list`, `metrics.page-get` |
| Open the statistics at a period or a day | `metrics.open` |
| Read the figures of a member | `metrics.by-member` |
| Count the commits that Git has not given yet | `metrics.run-count` |

Input, results and refusals are in the [metrics reference](../reference/metrics.md). For the steps, see [Read your numbers](../guide/numbers.md).

## Related pages

- [Chapter 2: Devices, history and access](02-sync-history-security.md): how records reach other devices, and what happens when two of them change the same task.
- [Chapter 4: Writing, rich content and export](04-writing-rich-content-export.md): the notes that tasks, decisions and reviews point into, and the properties whose change a review can allow.
- [Chapter 5: Comments and messages](05-collaboration-comments-messages.md): the threads on an item, the Inbox that collects what waits for you, and notifications.
- [Chapter 6: AlphainO, search and memory](06-alphaino-agent-search-memory.md): the agent that hands in work, and what it may do without asking.
- [Chapter 7: Interface, settings and first steps](07-ui-design-layout-onboarding.md): the settings pages where a module is switched off, and the guide that opens inside Orbit.
