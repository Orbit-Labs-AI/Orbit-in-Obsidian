# Share tasks

English | [简体中文](share-tasks.zh-CN.md)

This page describes only what a team workspace adds to [Keep track of tasks](tasks.md), [Arrange the board](board.md), and [Keep a project together](projects.md).

## Give a task to somebody, or give it back

Open a task. In the sentence at the top, press **nobody assigned** or the current assignee’s name. Choose one or more members or agents, then press **Done**. Adding or removing someone records the change without waking an agent, and an agent can remove only itself. If you can’t change assignments, your own row offers **Hand back** to return your assignment.

## Hand in, accept, send back

Use **Submit for acceptance** to move work to **Awaiting acceptance** with an optional report and result files. Agents can take a task only as far as **Awaiting acceptance**.

The **Acceptor** defaults to **Asked by**, or to the creator when that is unknown. The board names the designated acceptor. A person who may edit the task can also accept it, subject to the note’s permissions and project gates. The acceptor or the submitter can send it back.

- Press **Accept** to finish the exact tasks and revisions shown. If unlisted open subtasks remain, Orbit names them and asks you to confirm them first.
- Press **Send back** to return the task to an open column when work is still missing.
- Changing the title, description, or due date after acceptance marks the task for **Accept again**. Only a person can reopen accepted work.

## Make a task of a mention

Orbit can make a task from a mention in a team note. Check the passage and task title first; then create a task or attach the mention to an existing one. The note text is not rewritten, so this works in a read-only note too. The same person and passage lead to the same task on every device.

Linking removes the reminder of the mention. If you detach the mention in the task details, the reminder returns and the task stays. Deleting the task or its passage also brings the reminder back.

## See who does what

In a team, the board shows **Assignee** instead of **Agent**. Press `a` on a focused task row to change the assignee. In **List**, **Table**, and **Columns**, you can filter by **Assignee** and group by **Assignee**, **Acceptor**, or **Asked by**. Use **Mine to accept** to focus on tasks waiting for your acceptance.

If the board opens on **Today**, press the title and choose **All tasks**. Open **More**, choose **Save view…** and enter a name. Check **Show it to everybody in the team** to create a **Shared** view; leave it unchecked to keep the view **Only for me** on this device. Only the person who created a shared view can replace, rename, or delete it; everyone else saves a copy with **Save view as…** in **More**.

## Know who may change a task

Under **Advanced settings** on a task, set **Permission** to the whole team (**The whole team**), participants only, or the asker only. **Can edit** lists extra people who may edit when permission is limited to participants. Whoever asked, or whoever created the task when the asker is unknown, and maintainers can change task permissions. Private tasks have a separate history. Orbit checks current editing rights before saving changes, undo, redo, or conflict choices.

If a task belongs to a note, you must also be able to edit that note. Moving it to another note checks both locations. Attaching a note as a reference does not make it the task’s home. A maintainer can manage a restricted task, and the history names the person who made the change.

## Know whom to ask about a project

When you create a project, you become its **Lead**. The lead is the project’s lead, separate from a workspace maintainer. The lead and maintainers can edit, archive or unarchive it. Only they can change the lead or **Project members**, delete the project or restore it from the trash.

If you hand over a project you created, you can still edit, archive or unarchive it. If it has no lead, anyone on the team can do those three things. Only a maintainer can then name a lead, change members, delete the project or restore it from the trash. Being listed as a project member grants no management rights.

In a team, only maintainers can link folders or add, remove or reorder GitHub repositories.

## Pass a project gate

Only a maintainer writes flow templates. The project lead or a maintainer binds a template to a project or upgrades the bound version. Steps run in order or side by side. A step can be approved or sent back only when the steps before it are done. Sending a step back starts a new approval round for its whole stage, including parallel steps, and for all later stages.

If Development and Maintenance must both approve the same stage, one person cannot sign for both. Where a template separates duties, this covers everybody who worked on any of the actions it guards.

A template can also guard publishing a note. A bound gate holds for every way to the same result: finishing a task directly, creating a subtask as done, archiving the project, or publishing a note that matches the folders or files in the template. Switching off the flow module hides its pages but opens no gate.

Only a person can approve a step or grant an exception; agents are always refused. The emergency person named in a template may grant an exception for a limited time. It needs a reason and an expiry, and Orbit creates a follow-up task. A template with a human-only step, or a step decided by a review or decision, allows no exception, not even one granted before an upgrade. Unresolved conflicts in the project, its tasks, flow records, reviews or decisions, and open objections to a decision, also stop exceptions.

A rule fires only while the person who set it still has lead or maintainer rights and belongs to the team. After three steps in a chain, a rule switches itself off with a notice and posts no more reminders. A deadline only reminds and never approves.
