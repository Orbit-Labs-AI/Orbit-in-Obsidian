# Share tasks

English | [简体中文](share-tasks.zh-CN.md)

This page describes only what a team workspace adds to [Keep track of tasks](tasks.md), [Arrange the board](board.md), and [Keep a project together](projects.md).

## Give a task to somebody, or give it back

Open a task and change **Assignee** in the top sentence to pick one or more team members or agents. Adding or removing someone records the change without waking an agent, and an agent can remove only itself. If you can’t change assignments, your own row offers **Hand back** to return your assignment.

## Hand in, accept, send back

Use **Submit for acceptance** to move work to **Awaiting acceptance** with an optional report and result files. Agents can take a task only as far as **Awaiting acceptance**.

The **Acceptor** defaults to **Asked by**, or to the creator when that is unknown. The board names the designated acceptor. A person who may edit the task can also accept it, subject to the note’s permissions and project gates. The acceptor or the submitter can send it back.

- Press **Accept** to finish the exact tasks and revisions shown. If unlisted open subtasks remain, Orbit names them and asks you to confirm them first.
- Press **Send back** to return the task to an open column when work is still missing.
- Changing the title, description, or due date after acceptance marks the task for **Accept again**. Only a person can reopen accepted work.

## Make a task of a mention

Orbit can make a task from a mention in a team note. Review the passage and task title first; you can choose to create a task or attach the mention to an existing task. The passage is kept even in a read-only note, and the note text is not rewritten. Orbit reuses the same task for the same person and passage across devices, and linking removes the pending mention reminder. Detach the mention from the task details to restore the reminder without deleting the task. Deleting the task or its passage also clears the link and restores the reminder.

## See who does what

In a team, the board shows **Assignee** instead of **Agent**. Press `a` on a focused task row to change the assignee. In **List**, **Table**, and **Columns**, you can filter by **Assignee** and group by **Assignee**, **Acceptor**, or **Asked by**. Use **Mine to accept** to focus on tasks waiting for your acceptance.

When saving a view in a team workspace, check **Show it to everybody in the team** to create a **Shared** view; leave it unchecked to keep the view **Only for me** on this device. Only the person who created a shared view can replace, rename, or delete it; everyone else saves a copy with **Save view as…** in **More**.

## Know who may change a task

Under **Advanced settings** on a task, set **Permission** to the whole team (**The whole team**), participants only, or the asker only. **Can edit** lists extra people who may edit when permission is limited to participants. Whoever asked, or whoever created the task when the asker is unknown, and maintainers can change task permissions. Private tasks have a separate history. Orbit checks current editing rights before saving changes, undo, redo, or conflict choices.

If a task belongs to a note, you must also be able to edit that note. Moving it to another note checks both locations. Attaching a note as a reference does not make it the task’s home. A maintainer can manage a restricted task, and the history names the person who made the change.

## Know whom to ask about a project

When you create a project, you become its **Lead**. The lead is the project’s lead, separate from a workspace maintainer. The lead and maintainers can edit, archive or unarchive it. Only they can change the lead or **Project members**, delete the project or restore it from the trash.

If you hand over a project you created, you can still edit, archive or unarchive it. If it has no lead, anyone on the team can do those three things. Only a maintainer can then name a lead, change members, delete the project or restore it from the trash. Being listed as a project member grants no management rights.

In a team, only maintainers can link folders or add, remove or reorder GitHub repositories.

## Pass a project gate

Only a maintainer writes flow templates. The project lead or a maintainer binds a template to a project or explicitly upgrades its bound version. Steps run in order or side by side. If Development and Maintenance must both approve the same stage, one person cannot sign for both. Separation of duties counts whoever did the work across every guarded action in the template. Sending back a step starts a new approval round for the entire stage, including parallel steps, and for all later stages. Approving or sending back a step whose earlier steps are not done is refused.

A template also guards note publishing when it names that action. Tasks finished directly or created as done subtasks, archived projects and notes matched by folder or listed file must pass the bound gate. Switching off the flow module hides its pages without opening a project gate that was set, and folder or file matching works whatever letter case or leading slash a path has.

Only the person in the window may approve a step or grant an exception; agents are always refused. The emergency person named in a template may grant a time-limited exception with a required reason, an expiry and an automatic follow-up task. A template with any human-only step or any step decided by a review or decision can never be waived, even by an earlier exception kept after an upgrade. Open data conflicts on the project, its tasks, its flow records, its reviews or its decisions, and open decision objections, stop both granting and using an exception.

A rule fires only while its setter still has lead or maintainer rights and has not left the team. Only the rule itself can record a notice or switch itself off. Even a maintainer can’t write those records directly. A rule switches itself off with a notice after three steps in a chain, and disabled rules never post deadline reminders. A deadline only reminds and never approves.
