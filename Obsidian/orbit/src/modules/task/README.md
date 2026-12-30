# Tasks in notes

English | [简体中文](README.zh-CN.md)

A checkbox stays in the note until it has work of its own. The [task contract](../../contracts/task.ts) declares the records and who may change them. The [note operations](../../contracts/task-notes.ts) use the [file register](../document/README.md) for identity and the [document model](../docmodel/README.md) for every note edit.

## Private tasks in a team

Pass `private: true` to `task.create`, or turn on **Only for me** in the new-task dialog, to keep a task in the private log. Privacy is set at creation and hidden in a personal workspace. Before the first private task is created in a team, the dialog notes that private tasks stay on the device that wrote them even with Obsidian Sync. Children of a private task, including steps created by `task.split`, are private too.

Private tasks carry a quiet lock badge in lists, tables, cards and dialogs, and cannot be shared by link. A shared task cannot be toggled private; its detail dialog explains why and offers **Make a private copy** without changing the shared source. A private task can point to shared work, while a shared task cannot name a private task as its parent, prerequisite or related task, and pickers omit private targets for shared tasks. A request that would write to both logs at once saves neither.

## Split a task

In **Subtasks**, choose **Split into subtasks**. Type one title per line, select unchecked steps to move from the description, or do both. Confirming sends one `task.split` with the parent revision. Unselected steps stay in the description.

## A line or a whole note

Use **Make the whole note a task** or **Review changes to a task line** from the editor menu or command palette. For a line, place the cursor on the linked checkbox first. The review shows the title and status before and after the change.

While a note contains merge conflicts, Orbit does not create or update its tasks from either version. Resolve the conflict in the note to resume.

Before marking a note or promoting one of its checkboxes, Orbit confirms the note’s privacy scope through the file register. A confirmed private note creates private tasks and keeps them in the private log; an unconfirmed team folder is refused, and a private task ID is never mirrored into a shared note.

- `task.checkboxes` reads one registered note, including unsaved words. `task.list-checkboxes` reads at most 20 notes or 100 boxes at a time. Pass `more` back as `after` until it is null, even if a page was empty. `marked` keeps boxes with a name, day or priority.
- Give `file` and `at` back to `task.update-checkbox` to tick or reword the exact line. Pass `position` too to require the same location. For Undo after a tick, use `flipped` as `at` with that same `position`. A line whose words or signs changed is never rewritten. Only the Tasks plugin handles a box marked 🔁.
- `task.promote-checkbox` gives a box a day, priority, assignee or subtask. It checks both permissions first. After a restart, the same unique line receives the same task ID. If the words changed first, Orbit takes back the task and leaves the note alone. Pass the returned `undo` value as `act` to `ops.undo` to take back the task and restore the original line in one step.
- Ticking a line submits the task for acceptance. A title changed with that tick travels with it. Both changes use the writer’s rights and name. Task signs within a title remain words. For an untick or a separate title change, read `task.open-source` and `task.get`, then use `task.take-line` with the line’s `at`, the task’s `revision` and a fresh press. A missing or duplicated ID stops just that line.
- `task.make-note` sets `orbit_kind: document-task` using the shared YAML editor. The dialog passes the reviewed version as `since`. If the note has changed, Orbit adds neither a marker nor a task. The body stays in the note. A first nonblank body line consisting only of names assigns the task. In a personal workspace only local agents count, both here and in checkboxes. Promoting a checklist step makes a subtask.
- `task.get` lists linked files in their chosen order. Use the `file` filter of `task.list` for tasks linked to or living in a note. A note that moves keeps its key. When the register records its deletion, its own tasks disappear from the list and board until it returns.

## Reading without Orbit

After a quiet minute, `task.write-page` updates the marked part of `Orbit-Ob/Tasks.md`. It includes shared open tasks, up to 2,000 characters of each description, readable comments and the titles completed in the last 30 days. The page omits private and archived tasks. Unknown comment visibility or an unavailable discussion provider stops the update.

Names and checklists remain readable without sending notifications or creating new work. Executable blocks, block IDs and page markers in task text are shown as plain text. A task whose note becomes private drops out on the next update.

Only the two standalone markers count. Examples in code or prose do not. If you edit the generated part, Orbit keeps your version below it with the time of the update, then refreshes the list. Missing or ambiguous markers stop the write without changing the page.

## Verification

From `Obsidian/orbit`, run `node --test test/modules/task/{checkbox,lines,documents,notes-scale,readable,comments-copy}.test.ts`. The isolated app check is `node test/modules/task/notes.app.check.ts`. It uses a synthetic vault, an unsaved editor and a restart.
