# Share tasks

English | [简体中文](share-tasks.zh-CN.md)

This page covers only what a team workspace adds to [Keep track of tasks](tasks.md), [Arrange the board](board.md), and [Keep a project together](projects.md).

## Give a task to somebody, or give it back

Open a task and change **Assignee** in the top sentence to pick one or more team members or agents. Adding or removing someone records the change without waking an agent, and an agent can remove only itself.

When you press **New task** in a team workspace, you can choose people alongside dates and links. Orbit records who made the request under **Asked by** when authorship is known, never from plain text inside a description.

## Hand in, accept, send back

Use **Submit for acceptance** to move work to **Awaiting acceptance** with an optional report and result files. Agents can take a task only as far as **Awaiting acceptance**.

The **Acceptor** defaults to **Asked by**, or to the creator when that is unknown. On the board, each row waiting for acceptance names who must accept it.

- Press **Accept** to finish the exact tasks and revisions shown. If unlisted open subtasks remain, Orbit names them and asks you to confirm them first.
- Press **Send back** to return the task to an open column when work is still missing.
- Changing the title, description, or due date after acceptance marks the task for **Accept again**. Only a person can reopen accepted work.

## See who does what

In a team, the board shows **Assignee** instead of **Agent**. Press `a` on a focused task row to change the assignee. In **List**, **Table**, and **Columns**, you can filter by **Assignee** and group by **Assignee**, **Acceptor**, or **Asked by**. Use **Mine to accept** to focus on tasks waiting for your acceptance.

When you save a view in a team workspace, check **Show it to everybody in the team** to create a **Shared** view; leave it unchecked to keep the view **Only for me** on this device. Only the person who created a shared view can replace, rename, or delete it; everyone else saves a copy with **Save view as…** in **More**.

## Know who may change a task

Under **Advanced settings** on a task, set **Permission** to the whole team (**The whole team**), participants only, or the asker only. **Can edit** lists extra people who may edit when permission is limited to participants. Orbit checks current editing rights before saving changes, undo, redo, or conflict choices.

If a task belongs to a note, you must also be able to edit that note. Moving it to another note checks both locations. Attaching a note as a reference does not make it the task’s home. A maintainer can manage a restricted task, and the history names the person who made the change.

## Know whom to ask about a project

When you create a project, you become its **Lead**. The lead and maintainers can edit, archive or unarchive it. Only they can change the lead or **Project members**, delete the project or restore it from the trash.

If you hand over a project you created, you can still edit, archive or unarchive it. If it has no lead, anyone on the team can do those three things. Only a maintainer can then name a lead, change members, delete the project or restore it from the trash. Being listed as a project member grants no management rights.

In a team, only maintainers can link folders or add, remove or reorder GitHub repositories.
