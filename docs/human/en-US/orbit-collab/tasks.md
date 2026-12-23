---
added: 2026-12-23
---

# Tasks and the Board

English | [简体中文](../../zh-CN/orbit-collab/tasks.md) · [Contract](../../../agent/orbit-collab/contract/tasks.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

Orbit Board lists the team's tasks, wherever they are written. A task stays in its note: what you change on the Board is changed there. The Board also shows mentions, reviews, decisions, discussions and notices.

## Open the Board

Click **Open Orbit Board** in the ribbon. The Board and **Team activity** share one tab: the two icons at the left end of the toolbar change between them.

| Tab | What it lists |
| --- | --- |
| **Tasks** | Tasks from the task notes, checkboxes in your pages, and pages that are tasks |
| **Decisions** | Votes |
| **Reviews** | Pages that wait for a reviewer or for a revision |
| **Mentions & requests** | Places in pages where somebody is named with `@` |
| **Discussions** | Comments on tasks, mentions, decisions and pages |
| **Message board** | Notices to the team |

**Related to me** is on at first. For tasks it means those assigned to you, and those you created while they are in review or assigned to nobody. With Orbit Notify the list then begins with **Waiting for me**, and the number on each tab is the one that Orbit Notify shows. Click **All** for everybody's tasks, or a member's picture for theirs.

After a start you see the last list at once. Orbit brings it up to date in the background.

## Find a task

Type in the search field, or choose values under **Filter**: status, priority, people, labels, project and due date. Archived tasks appear only when you choose **Archived** as a status. **Display** changes how the tasks are shown:

| Setting | What it does |
| --- | --- |
| **Layout** | **List** has groups that you can fold, **Table** has columns, **Board** has a column of cards for each group, **Whiteboard** shows how tasks belong together |
| **Group by** | By status, person, priority or project, in the list and on the board |
| **Sort** | **Manual order** is the one that you make by dragging. In the table you can also click the head of a column |
| **Fields** | What you see of a task. In the table you also set the order of the columns |
| **Show done**, **Show canceled** | Canceled tasks are hidden at first |
| **Save as team default** | Only for maintainers: what everybody sees who has not chosen something else |

Your choices stay on this device. To share a view, choose **Save current view…** in the menu with the three dots; all members then find it in that menu.

## Make a task

1. Click **New task**.
2. Write a title and, if you like, a description in Markdown.
3. Check the people and the due date. At first the task is yours and due in one week.
4. Add what you need under **Relations** and **More fields**, such as subtasks, labels, a project or who may edit the task.
5. Click **Create task**, or press Cmd/Ctrl+Enter.

- The task goes into the task note of the first person. The dialog names the note. If you change the people later, it stays there.
- A subtask or label that you are still typing is saved too. A new project name needs Enter, so that a slip makes no new project.
- **Cycle** only says how often something is due. Orbit makes no new task from it.
- If you close the dialog without saving, **Undo** brings your text back for 10 seconds. **Cancel** drops it.
- If the Git account changes while the dialog is open, it hides your text and says whose dialog it is. Your text is there again when your account is back. If the other account closes the dialog, **Undo** waits for you.

## From a mention to a task

Point at a mention in the tab **Mentions & requests**:

| Button | What it does |
| --- | --- |
| **Convert to task** | Makes a new task with the text of the mention. If you are named, it goes into your task note, otherwise into that of the first person named |
| **Link to task** | Says that an existing task takes care of it |
| **Propose decision**, in the menu | Makes a draft of a vote |

The page keeps its text; it only gets a mark such as `^orbit-…`, by which Orbit finds the place again. The mention is then no longer open. If a colleague was faster, the dialog keeps what you wrote and offers **Open the created task**. If you both convert it before your devices have synced, each of you gets a task.

Earlier versions gave both tasks the same ID, and one of the two task notes could then no longer be changed. If yours is such a note, open **Identity and members** and choose **Keep both tasks**. Both tasks keep every word. What you wrote in your task on another computer that was offline stays with you, too.

## Change a task

Click a task to see everything about it: its text, documents, subtasks, comments and **History**. There you can change single fields; **Edit** opens the whole form. The number beside the speech bubble in a list counts the comments.

In the list and the table you can also click the status, the priority, the date or the people. With the mouse:

| Drag a task | What happens |
| --- | --- |
| To another group or column | It takes the status, person, priority or project of that group |
| Between two tasks | It gets this place in **Manual order** |
| Onto the middle of another task | It becomes a subtask of that one |
| Out of its parent, into the free space of a group | It stands on its own again |

With the keyboard, the arrow keys go from task to task, Enter opens one, and Alt with an arrow key moves it.

- **In review** means: the work is done, and the person who created the task looks at it.
- **Archive** in the menu of a task takes it out of the lists and keeps it.
- With **Permissions** the owner of a task decides who may change it: the team, only the people of the task, or only the owner. If you may not change something, the button says why. You can give tasks to a colleague even if you may not change other pages in their folder.
- If you and a colleague change different things in a task, both stay. If somebody was faster with the same thing, nothing is saved and you see a message: look at the new value and decide again. In the form, **Load the latest values** takes over what others have changed and keeps the rest of your text.

## Tasks that belong together

| Under | You set |
| --- | --- |
| **Parent task**, **Subtasks** | What a task consists of. The parent shows how many are done |
| **Blocked by** | What has to be finished first |
| **Related tasks** | What else is worth a look. It has no effect |

Tasks cannot wait for each other in a circle, and no task waits for its own parent or subtask. Such tasks are locked in the list of choices, with the reason. A checkbox in a page can be a parent, but its own parent comes from its indentation. **Related tasks** are kept with one of the two; if you may not change that one, the other says where the relation stands.

## The whiteboard

- Drag cards to where you want them. The whole team sees the same places.
- To connect two tasks, drag from the dot at the right edge of a card onto a second card. The first card then becomes its parent (**As subtask**), its prerequisite (**Finish this first**) or a related task (**Relate**). To remove a line, click it and press Delete.
- Scroll to move around, and hold Cmd/Ctrl while you scroll to zoom. **Fit to window** shows all cards. A double click opens a task.
- **Tidy layout** arranges all cards that are shown. It asks for a second click, because it also moves what others have placed.
- Orbit saves 5 seconds after your last move. If a colleague has moved the same card meanwhile, their place stays and you see a message.
- **Export visible items to Canvas**, in the menu with the three dots, makes a canvas of up to 200 tasks. It is a copy: what you change there does not change the tasks.

## Write tasks into your pages

You need no Board for a small task. Write a checkbox:

```md
- [ ] Call the printer @bob 📅 2026-12-31 ⏫
```

| You write | It means |
| --- | --- |
| `- [ ]`, `- [x]` | To do, done; also `- [/]` in progress and `- [-]` canceled |
| `@bob` | A login or an alias. With a space in it: `@{Bob B}`. `@all` is everybody |
| `📅 2026-12-31` | The due date |
| `🔺`, `⏫`, `🔼`, `🔽` | Urgent, high, medium or low priority |
| `#decision` | This text asks for a decision |

- A name in a heading, or in a list item above, also counts for the checkboxes below it.
- On the Board you can change the title and the people of a checkbox and tick it. The date, the priority and its place you change in the page.
- To make a whole page a task, give it the property `orbit_kind` with the value `document-task`.

## Your task note

`任务与待办.md` in your member folder holds the tasks that were made for you. Change them on the Board, or tick a box in the note: once the note is saved, the status and the Board follow. You can add words anywhere, also in the line of a task.

- Leave the lines alone that begin with `<!-- orbit-`. If one is damaged, your tasks stay on the Board but cannot be changed until the line is as it was.
- Tasks that have been finished for 30 days move to a note for the quarter beside it, such as `已完成任务 2026 Q4.md`, once your task note is larger than 256 KiB or a finished task in it is 90 days old. The Board shows them as before, and a task that you open again comes back.
- If two people change one note at the same time, Orbit Sync puts both versions together, task by task. It asks only when both have changed the same part of a task.

## What Orbit reads

The tasks and mentions come from the folders under **Scan scope…**, in the menu with the three dots. This holds for the whole team. Hidden, private and archived folders are never read.

## When something is wrong

| You see | What to do |
| --- | --- |
| A task is missing | Click **All** and take away the filters. Look whether its folder is under **Scan scope…**. Then choose **Refresh** in the menu |
| **These notes cannot be read and are skipped until they are fixed: {names}** | Open the note. Often it holds marks of a Git conflict, a damaged line, or a copy of a line with `^orbit-…`: delete the mark at the end of the copy |
| **The source editor has unsaved or newer text. Save it and refresh before a board/API edit.** | The note is open and not saved yet. Wait a moment and try again |
| You cannot change anything | Orbit Identity does not know who you are, or a shared record is damaged. A line on the Board says which |

Agents make and change tasks with the rights of the member who runs them.

## Commands

| Command | What it does |
| --- | --- |
| **Open board** | Opens the Board |
| **New task** | Opens the form for a new task |
| **Refresh shared tasks** | Reads the team's records again. **Refresh** in the menu of the Board reads the notes too |

Orbit Board has no page in Obsidian's settings.
