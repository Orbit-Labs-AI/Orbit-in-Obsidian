# Keep track of tasks

English | [简体中文](tasks.zh-CN.md)

A task is one thing that has to be done. It has a state and, if you like, a day, parts of its own and other tasks that it waits for. The board shows all of them, so that you see what you can begin now and what has to wait.

## Write a task down

Open the command palette with Cmd+P (Ctrl+P on Windows and Linux) and choose **Open the board**. On a phone, press the last sign in the bar at the bottom and choose it there; on a tablet it is in the left sidebar. On an empty board, type the title into the first line and press Enter. The task is there at once.

Later you press **New task** and get a page with more room:

1. Type the title; on a phone or tablet press its line first. The sentence below it says the state and the day. A new task is due seven days ahead by default: press that day to choose another, such as **Tomorrow**, or clear it. The number of days can be changed in General settings; 0 means no due date. A subtask never takes the default.
2. Say in the large box what exactly has to be done and how you will know that it is. It takes the same Markdown as a note, so `- [ ] fold them` becomes a box to tick.
3. Press **Create**. Only now is there a task.

If you close the page before that, your words are kept. The next time you press **New task**, a line at the top names what you had begun: **Go on with it** brings your words back, **Throw it away** drops them.

## See what comes next

The board shows the same tasks in several ways. **Today** answers what to do now: what waits for you to accept it, what is overdue, what you have begun and what is ready to begin. What still waits is listed apart from these. **List** shows how the tasks belong together, by project and with each subtask below its parent. **Columns** has one column for each state: drag a card into another column to change its state. On a touch screen, hold the task in **List** and choose **Change the state**.

![A task goes from Backlog over Todo and In progress to Done. When an agent hands it in, it stands in Awaiting acceptance first: it is done when you accept it, and goes back to In progress when you send it back.](task-states.svg)

**Backlog** is for what you may do one day. Such a task stays out of **Today** until it is overdue; then it stands there under **Overdue**. The number of the others is in the last line of **Today**, and pressing it shows them.

**Awaiting acceptance** is where an agent leaves a task that it has worked on. Open the task: **Accept** makes it done, **Send back** asks you what is missing.

## Change a task

State and day can be changed in the row itself: press the word. For everything else press the title, which opens the task. **Add** brings what a task doesn't show yet, such as a priority, a tag, a start date or an estimate in working days. Rarer steps, **Archive** and **Delete** among them, are under **More**.

After a step a message offers **Undo** for a moment.

## Divide a task, or let it wait

A *subtask* is a part of the task. A *prerequisite* is something else that has to be done first: until then the task waits.

- To add a part, open **Subtasks** and choose **Add a subtask**. Type a title and press Enter, or pick an existing task.
- To create several parts at once, choose **Split into subtasks** beside the plus. Type one title per line, select unchecked steps from the description, or do both. Check the count and confirm. Completed steps and anything you did not select stay in the description.
- When all parts are done, the task itself is still open: finish it with **Done** at the top, not with the one in the row of a part. If parts are still open, **Done** finishes them too, without asking first. The notice says how many went along, such as “with 3 subtasks”, and offers **Undo**. If some parts can’t be finished along with the task, for example because they aren’t shared or private in the same way, Orbit stops and asks you to look at them first.
- To make a task wait for another, open **Relations** and press **Add** beside that tab. Choose **Add a prerequisite**, select the earlier task and press **Done**. The earlier task appears under **It waits for**. Once that task is finished, it no longer blocks this one.

Tasks for the same goal belong to one project. Press **Add** next to the task’s state and date, choose **Put it in a project or task**, then **Project**, and type the name. For a new project, pick the line that offers to create it, or press Enter on it; typing alone makes none.

## Find a task, put it away, get it back

Click the magnifying glass at the top of the board or press `/` to [search for a task](board.md), or press **Filter** to narrow it by state, project, priority, tag, person or due date. The counts at the right of the views, such as **Overdue**, narrow the list with one press; a second press takes that back. Whatever is in effect stands there and goes with a press. If a task still seems to be missing, press the line at the foot of the board, or open **More** on a phone or in a table, to show finished, canceled or archived tasks; **Display** has the same switches.

On a phone, tap the magnifying glass to search. Open **More** to switch views or choose **Filter**. Press a task to see everything that can be done with it.

**Archive** takes a task out of sight and doesn't change its state. **Delete** moves the task to the trash at once. Press **Undo** in the notice, or **Restore** in the open task, to bring it back. Later you reach the trash through the number of deleted tasks under **More** on the board.
