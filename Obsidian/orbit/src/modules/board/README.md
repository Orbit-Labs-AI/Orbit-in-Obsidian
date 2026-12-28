# Module `board`

English | [简体中文](README.zh-CN.md)

Shows the tasks of module [`task`](../../contracts/task.ts) as Today, a list and columns, and changes them where they stand. The [contract](../../contracts/board.ts) holds the shape of a view, the operations and every sentence with which a move is refused.

## What it does

- Today shows what waits for you, what is overdue, what to go on with, what can begin and what waits. It takes no filter; a search, or a press on a person, leads to the list.
- The list groups by project and shows levels, the path to what a task belongs to, and what it waits for.
- The columns show one state each. The foot says how many tasks lie below. The line after a column sizes it: pull it, press Shift with an arrow on the name of the column, or double-click the line to share the room again. Pulled over a column, the line makes it a strip. The widths stay on this device.
- A question about subtasks confirms exactly what it shows. If one of them changes in between, it stays open, names what changed and asks again.
- Finished, canceled and archived tasks are counted in the last line and shown at a press. An archived task can't be moved until it is out of the archive.
- A field that two devices changed differently is marked on the row. The choice is made in the dialog of the task.
- Views can be saved under a name, switched from the heading, renamed, updated with Undo, reset or deleted, and opened through a copied `obsidian://orbit` link. In a team, personal views stay private on this device (`board.own-views`) while shared views sync in `board.views`, and one shared view can be the team's first view; alone there is no mention of sharing.
- `board.list` returns the groups, rows and counts of any visible view, cut to what the caller may see, and `importDev23Views` migrates legacy saved views one record at a time so one bad record does not block the rest. Views that ask for features not yet available (such as canvas layout or swimlanes) fall back cleanly and note what was left out in the foot.

## Where things are

| File | What it holds |
| --- | --- |
| `rows/` | Grouping, order, filter, counts and drops as pure functions |
| `tasks.ts` | One item for each record, and what the fields of a view read from it |
| `today.ts`, `moves.ts`, `looks.ts` | The parts of Today; the operations behind a move; what of a kept view can be read |
| `views.ts`, `list.ts` | Saved views (personal and shared), legacy view migration, view links and `board.list` |
| `view/` | The page. Everything that is drawn comes from `src/ui`. |

The board decides nothing about rights: it asks `stay.may` and shows the answer.

## Tests

```sh
node --test Obsidian/orbit/test/modules/board/board.test.ts Obsidian/orbit/test/modules/board/kernel.test.ts Obsidian/orbit/test/modules/board/views.test.ts
node --test Obsidian/orbit/test/modules/board/page.test.ts Obsidian/orbit/test/modules/board/views.page.test.ts
node Obsidian/orbit/test/modules/board/board.app.check.ts
node Obsidian/orbit/test/modules/board/views.app.check.ts
```

The second line needs Chrome, the third Obsidian Desktop.
