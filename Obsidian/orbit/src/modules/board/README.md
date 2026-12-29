# Module `board`

English | [简体中文](README.zh-CN.md)

Shows the tasks of module [`task`](../../contracts/task.ts) as Today, a list, a dense table and columns, and changes them where they stand. The [contract](../../contracts/board.ts) holds the shape of a view, the operations and every sentence with which a move is refused.

## What it does

- Today shows what waits for you, what is overdue, what to go on with, what can begin and what waits. It takes no filter; a search, or a press on a person, leads to the list.
- The list groups by project and shows levels, the path to what a task belongs to, and what it waits for.
- The table shows single-height rows with every chosen field as a column. Pull the divider between heads or press Shift with an arrow to size a column, double-click to fit, drag a head or press Alt with an arrow to reorder, and click a head to sort. The title stays pinned and shows in full on focus; below 510 px the list takes its place.
- Display chooses fields and their order, grouping, sorting, levels, and whether finished, canceled and archived tasks show across the list, table and columns.
- The columns show one group each (by state by default). The foot says how many tasks lie below. The line after a column sizes it: pull it, press Shift with an arrow on the name of the column, or double-click the line to share the room again. Pulled over a column, the line makes it a strip. The widths stay on this device.
- A question about subtasks confirms exactly what it shows. If one of them changes in between, it stays open, names what changed and asks again.
- Finished, canceled and archived tasks are counted in the last line and shown at a press. An archived task can't be moved until it is out of the archive.
- Delete stands last in the menu, apart from the rest. The question names the open subtasks that go along, the subtasks that stay, what waits for the task, and that the words stay in the history. Below a subtask that stays, nothing goes. A question about any step keeps what it showed: if something changes meanwhile, it names that and asks anew. The message offers Undo.
- The count of deleted tasks in the last line opens the trash: the latest first, with the day and, in a team, who deleted. Restore brings a task back with the subtasks that were deleted with it. It shows the latest 200 and, on request, older ones up to 5,000; a family that was deleted together is never split.
- A task whose parent was deleted stands at the nearest level that is left and says so. `task.deleted-places` supplies the deleted ones; the board computes none of it.
- A field that two devices changed differently is marked on the row. The choice is made in the dialog of the task.

## Where things are

| File | What it holds |
| --- | --- |
| `rows/` | Grouping, order, filter, counts and drops as pure functions |
| `tasks.ts` | One item for each record, and what the fields of a view read from it |
| `today.ts`, `moves.ts`, `looks.ts` | The parts of Today; the operations behind a move; what of a kept view can be read |
| `view/` | The page (`screen`, `board`, `rows`, `find`, `change`, `table`, `display`) and the trash (`trash`). Everything that is drawn comes from `src/ui`. |

The board decides nothing about rights: it asks `stay.may` and shows the answer.

## Tests

```sh
node --test Obsidian/orbit/test/modules/board/board.test.ts Obsidian/orbit/test/modules/board/kernel.test.ts
node --test Obsidian/orbit/test/modules/board/page.test.ts
node Obsidian/orbit/test/modules/board/board.app.check.ts
node Obsidian/orbit/test/modules/board/trash.app.check.ts <folder for pictures> [zh]
```

The second line needs Chrome, the last two Obsidian Desktop.
