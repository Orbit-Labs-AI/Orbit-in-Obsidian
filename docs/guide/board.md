# Arrange the board

English | [简体中文](board.zh-CN.md)

The board shows the same tasks in **Today**, **List**, **Table**, and **Columns**. Choose the layout that fits what you are doing, then keep that arrangement as a saved view. For creating, editing, and archiving tasks, see [Keep track of tasks](tasks.md).

On a wide board, hover over the magnifying glass to reveal the search box. Click it, tab to it, or press `/` to start typing. The box stays highlighted while a search is active. If the view name needs more room, the search box folds into the magnifying glass. **Filter**, **Display** and **Inbox** are icons; point at one, reach it by keyboard or hold it to see its name. Click or tap the glass to search across the whole toolbar. If the icon is hidden, open **More** and choose **Search tasks**.

Type words from the task title, tags, or project. Only tasks matching every word remain. Press Escape to clear the search, then Escape again to leave the box.

## Use the table

Use **Table** when you want single-height rows to compare tasks side by side. Open the board with **Open the board** from the command palette and choose **Table**. On a narrow screen, **Table** becomes **List** automatically (under 37 em, about 592 px at a text size of 16 px), and **Columns** shows one column at a time with the others as tabs above it. In the table, long names end in an ellipsis. With a pointer, use the margin beside a task to select it or fold its subtasks.

Open **Display** to choose what appears under **Fields** and other display switches. Press **Add field** to show a hidden common field, or use **Move up**, **Move down**, and **Hide** beside an active field. The order you pick applies across **Table**, **List**, and **Columns**. **Subtask levels** and **Compact rows** are switches in the upper part of **Display**, not under **Advanced settings**. The **Advanced settings** fold under **Fields** holds less-common field toggles (plus **Swimlane** in **Columns** where offered). **Reset display** clears your overrides for the open view. When a project is open, its name already appears in the title, so **Table** leaves out **Project** by default. You can add it back under **Fields**.

Drag the line after any column header (including the title) left or right to resize it; the title stays in sight and the table scrolls sideways while other columns keep their width. Drag a field header left or right to reorder columns. With the keyboard on a column header, press Shift+ArrowLeft or Shift+ArrowRight to resize, Shift+Enter to fit the content, and Alt+ArrowLeft or Alt+ArrowRight to reorder.

## Group, sort and order by hand

Use **Display** to pick how tasks group and sort. Under **Group by**, choose **Status**, **Project**, **Priority**, **Notes**, **Tags**, **Parent task**, or **None** (**None** is unavailable in **Columns**). When a task can name people or agents, **Group by** also offers them (**Agent** in a personal workspace with agents). In a shared workspace, **Group by** also offers who is to look after a task’s acceptance and who asked for it. Click a group heading or the fold chevron beside a parent task to collapse or expand it; Orbit remembers what you folded on this device across **List**, **Table**, and **Columns**.

Under **Order by**, pick a field and press the arrow beside it to switch direction, or choose **Manual order**. Clicking a column header in **Table** sorts by that column (ascending, descending, then back to **Manual order**).

Manual order counts only when **Order by** is set to **Manual order**. Drag a row between two other rows to place it there; if the board is sorted automatically, dropping switches to **Manual order** and one **Undo** takes back both the move and the order change. To nest a task as a subtask, drop it onto the middle of another row (unless it would wait for itself or exceed 8 levels); dropping beside a row keeps that row's parent. When **Subtask levels** is off, or on a phone or tablet, open the row's **Move to…** menu and choose **Parent** (or **Make top-level task**) and **Place**.

Finished, canceled, and archived tasks stay hidden in **List** and **Table** until you turn on **Show finished ones**, **Show canceled ones**, or **Show archived ones** in **Display** or press the matching button in the last line of the board.

## Save a view

**Today**, **All tasks**, and **With my agents** (tasks assigned to your own agents) are built in. This device remembers the last view you opened, your unsaved edits, column widths, and which groups and subtasks you collapsed.

In a personal workspace, saved named views sync to your other devices. In a shared workspace a saved view stays on this device only unless you choose to let other people in that workspace see it; only shared views sync to your other devices. A view stores layout, grouping, sort, field order, density, display switches, search and filters. **Today** cannot be saved as a view.

1. Open **More** at the top of the board and choose **Save view…** (or **Save view as…** inside an existing saved view).
2. Type a name. In a shared workspace, you can also choose to let other people in that workspace see it; then press **Save view** (or Enter).

When you change a saved view, the line below the heading offers **Save changes** and **Discard changes**, or **Save as…** and **Discard changes** in a view that belongs to somebody else. **More** has **Rename view…** and **Delete view**; deleting a view removes only the arrangement and keeps every task. If you edit the same field on two devices, Orbit asks whether to use the saved version or keep your edit.

**Copy link to view** in **More** leaves out private notes and folders, even when a filter excludes them. Orbit tells you if it left anything out. The filters on your own board stay as they were.

## Use the keyboard

Use these keys on a computer (or a tablet with a physical keyboard) when focus is on the board outside a text box:

- Press `/` to focus the search box, `f` to open **Filter**, and `n` to create a new task.
- On a focused task row, press `s` to change **Status**, `d` for **Due date**, or `p` for **Project**. Press `a` for **Agent** if you work alone and have agents.
- Press `m` to open **Move to…**. Alt+ArrowUp and Alt+ArrowDown move a row among its siblings; the first press in an automatic order switches to **Manual order** and asks you to press again. Alt+ArrowLeft moves a row out one level, and Alt+ArrowRight nests it under the previous row (or moves a focused column header right in **Table**).
- In **Table** and **Columns**, Shift+ArrowLeft and Shift+ArrowRight resize the focused column; Shift+Enter fits the column in **Table** or resets paired column widths in **Columns**.
- Press Mod+Z (Cmd+Z on macOS, Ctrl+Z on Windows and Linux) to undo your last edit. In the trash view, press Escape to return to the task list.

Screen readers hear each row's level, position, group size, and every move warning or refusal notice shown on screen.
