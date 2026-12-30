# Tasks in your notes

English | [简体中文](note-tasks.zh-CN.md)

A checkbox in a note can simply stay one. Once it needs a date, a priority or an agent to do it, make it a task. For tasks on the board, see [Keep track of tasks](tasks.md).

## Make a task of a checkbox

A checkbox in a note is a line such as `- [ ] call the harbour office`. Ticking it needs no task. To turn it into a task, give the line a date on the board. Orbit then writes the task ID into the same line, so that both stay in step.

On the board, switch to **List** and open **Display**. Set **Checkboxes in notes** to **All** or show only lines with a name, date or priority. Expand **Checkboxes in notes** below the list. Only notes Orbit has registered appear here, for example notes you’ve already linked to a task. Open the line’s menu and choose **Make it a task with a due date**.

For ordinary text, select one or more passages and run **Create a task from selection**. Create a new task or add the passages to an existing one. For a checkbox, use the board instead. A task keeps the passage it came from and opens it again after the passage or its note moves or changes.

If the whole note describes one task, choose **Make the whole note a task** in the editor menu or command palette. Check the note name and confirm. If the note has changed since you opened the dialog, Orbit stops without adding a marker or creating a task. Review the note again before retrying. The body, properties and checkboxes stay in the note. Running the command again does not create another task.

## Write day, priority and agent into the line

A checkbox line carries its signs after the words. Orbit reads a due date written as `📅 YYYY-MM-DD`, a priority as `🔺` urgent, `⏫` high, `🔼` medium, `🔽` or `⏬` low, and a person or agent as `@name`:

```text
- [ ] Book the room 📅 2026-12-31 ⏫ @mei
```

Signs inside code, comments, links and formulas do not count. If the title itself contains such a sign, Orbit keeps it as text. A line marked `🔁` repeats in the Tasks plugin, and Orbit leaves that line alone. In a whole-note task, a first nonblank line containing only names gives the note to those people and agents. In a personal workspace, only your own local agents are recognized as names.

## Tick or change it in the note

Tick an open task line in its note to submit that task for acceptance. If you changed the title at the same time, the new title goes along. This works as long as the task ID stands in one line only and the day, priority and names still match the task. Otherwise nothing is submitted.

Unticking a line or changing only its title is not applied by itself. Place the cursor on the line and choose **Review changes to a task line** in the editor menu or command palette. Compare the title and status before confirming. If the task or line has changed, open the review again.

Edits in the note use your name and rights. A missing or duplicated task ID stops only that line. While a note has unresolved merge conflicts, Orbit leaves its tasks alone until you resolve them.

## Archive or delete a note with its tasks

1. Open the note’s file menu and choose **Archive**, or delete the note with its tasks. On a phone or tablet, use the menu in the file list or at the top right of the note.
2. Expand the task count in the preview. It selects each linked task that can move along; uncheck any task you want to leave untouched. A task that stays put says why: already archived, waiting for a choice between two versions, shared with another note, or protected from editing.
3. Press **Archive** or **Delete**.

If the note changes on disk meanwhile, Orbit stops moving the file and warns you. The changes to the linked tasks still apply; you can undo them in one step from the warning.

When you restore a note from the trash or archive, Orbit can also restore the tasks that went with it.

## Tie notes and files to a task

Open a task and choose **Relations**. Press **Add** beside that tab, choose **Link notes** and select the notes and attachments the task concerns. A passage saved as the source of a task doesn’t by itself link the note here. The chosen order is kept. A note that is renamed keeps its tasks; one that is archived or deleted stays linked and is marked as such.

To look from the other side, choose **Tasks about this note** from a note’s menu, or the command palette while the note is open. You see the tasks that are written in the note, are about it or point to it. A folder’s menu lists the tasks about the notes in that folder in the same way.

## Read your tasks without Orbit

After a minute without changes, Orbit updates `Orbit-Ob/Tasks.md` with the shared open tasks and the titles finished in the last 30 days. Private and archived tasks stay out. The page is plain Markdown, and Orbit writes only between two marker comments on lines of their own.

Write your own text below the closing marker, where it is left as it is. If you edit the generated part by hand, Orbit moves your version below the closing marker, with the time it was saved, before writing the new list. If a marker is missing or ambiguous, Orbit stops without changing the page.
