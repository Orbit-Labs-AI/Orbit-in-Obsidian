# Tasks in your notes

English | [简体中文](note-tasks.zh-CN.md)

A checkbox line stays in its note until it needs more than a tick. For tasks on the board, see [Keep track of tasks](tasks.md).

## Make a task of a checkbox

A checkbox in a note is a line such as `- [ ] call the harbour office`. Ticking it in the note needs no task: the line stays a checkbox in its note. It becomes a task when you give it a day, a priority, a name or a subtask from the board or from a selection; Orbit then writes the task ID into the same line so both stay in step. On the board, the folded **Checkboxes in notes** line lists checkboxes in the notes of the current view: choose whether to show those with a name, a day or a priority, or all of them. Notes are read page by page when the line is opened.

You can also select words, a sentence or several passages in a note and turn them into a task, or attach them to an existing task, from the command palette, the selection menu or the task dialog. A selected checkbox line is handed to checkbox promotion instead. A task keeps the passage it came from and opens it again after the passage or its note moves or changes.

If the whole note describes one task, choose **Make the whole note a task** in the editor menu or command palette. Check the note name and confirm. If the note has changed since you opened the dialog, Orbit stops without adding a marker or creating a task. Review the note again before retrying. The body, properties and checkboxes stay in the note. Running the command again does not create another task.

## Write day, priority and agent into the line

A checkbox line carries its signs after the words. Orbit reads a due date written as `📅 YYYY-MM-DD`, a priority as `🔺` urgent, `⏫` high, `🔼` medium, `🔽` or `⏬` low, and a person or agent as `@name`:

```text
- [ ] Book the room 📅 2026-12-31 ⏫ @mei
```

Signs inside code, comments, links and formulas do not count. A title that itself contains these signs is read back as words, with the real signs kept. A line marked `🔁` repeats in the Tasks plugin: Orbit leaves that line alone. In a whole-note task, a first nonblank line containing only names gives the note to those people and agents. In a personal workspace, only your own local agents are recognized as names.

## Tick or change it in the note

Ticking an open checkbox task line in its note submits that task for acceptance, and a title changed with that tick travels with it — provided the line has one unique task ID and its other signs (day, priority, names) still match the task. Other changes on the line block auto-submission. An untick or a separate title change is not applied automatically. Place the cursor on that line and choose **Review changes to a task line** in the editor menu or command palette. Compare the title and status before confirming. If the task or line has changed, open the review again. Edits in the note use your name and rights, and a missing or duplicated task ID stops only that line. While a note has unresolved merge conflicts, Orbit leaves its tasks alone until you resolve them.

Open a note's file menu and choose **Archive** or delete it with its tasks to move the note together with the tasks tied to it. On a phone or tablet, open the note's menu from the file list or the top-right menu of the note.

Orbit previews which tasks are linked to the note and selects each task that can move along. Uncheck any task you want to leave untouched before pressing **Archive** or **Delete**. Tasks that stay put show why beside them: already archived, waiting for a choice between two versions, shared with another note, or protected from editing.

If the note changes on disk while the move is being carried out, Orbit stops moving the file and warns you. The linked task edits still apply, and you can undo the linked record edits in one step from the warning dialog.

When a note is restored from the trash or archive, Orbit can also restore linked tasks that were deleted or archived with it.

## Tie notes and files to a task

Open a task, press **Add** and choose **Notes and files** to link notes and attachments it is about or where the work is done. The chosen order is kept; a note that is archived or deleted stays linked and is marked as such. To look from the other side, choose **Tasks about this note** from a note’s menu (or the command palette while the note is open) to see the tasks that live in the note, are about it or point to it. From a folder’s menu you can open the tasks about notes in that folder in the same way. A renamed note keeps its tasks, and a deleted note still says so. No note is read just to list them.

## Read your tasks without Orbit

After a minute without changes, Orbit updates `Orbit-Ob/Tasks.md` with the shared open tasks and the titles finished in the last 30 days. Private and archived tasks stay out. The page is plain Markdown between two marker comments on lines of their own. Text you write below the closing marker is left as it is. If you edit inside the generated part by hand, Orbit keeps that version below the closing marker with a line showing when it was saved before writing the new list between the markers. Only the two standalone marker comments count, so examples in code or prose are ignored. If markers are missing or ambiguous, Orbit stops without changing the page.
