# Keep a project together

English | [简体中文](projects.zh-CN.md)

A project gathers the tasks and notes for one goal. You can create one without a GitHub repository and add repositories later if you need them. For creating and organizing the tasks inside a project, see [Keep track of tasks](tasks.md).

## Make a project

Run **New project** from the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux). On a phone, open the command palette from the bar at the bottom. Only **Name** is required.

You can also fill in these fields when creating or updating a project:

- **Description** explains what the project aims to finish and how you know it is done.
- **Its note** links a note that describes the goal, and **Other notes and files** attaches more notes or files.
- **GitHub repositories** lists repositories to read in `owner/name` format (up to 50). Capitalization does not change which repository is matched.

You can also create a project from inside a task by pressing its **Project** field, typing a new name, and picking the create row; Orbit refuses to duplicate a current project name. When you rename a project, its key stays unchanged and the previous name moves into **Former names** so earlier references still find it. Reusing a former name for a new project asks for confirmation, and projects created with the same name while offline stay separate until you choose.

## End a project

Archiving a project marks it as over and removes it from pickers and active groups while keeping its tasks unchanged.

Deleting a project moves it into the trash for 30 days. Its tasks keep the project key and rejoin the project if you restore it. Restoring brings a project back from the trash, or from the archive if it is not in the trash.

When you archive or delete a note linked as **Its note** or under **Other notes and files**, Orbit lists the project in the confirmation dialog. A project can follow the note only when no other note uses it, it is not already archived, and it has no competing versions waiting for a choice.
