# Module `board`

English | [简体中文](README.zh-CN.md)

Shows the tasks of module [`task`](../../contracts/task.ts) as Today, a list, a dense table and columns, and changes them where they stand. The [contract](../../contracts/board.ts) holds the shape of a view, the operations and every sentence with which a move is refused.

## What it does

- Today shows what is overdue, what to go on with, what can begin and what waits. What waits for you stands in the Inbox alone; when the Inbox reports waiting items, Today shows one word leading there, and nothing without the Inbox module. It takes no filter; a search, or a press on a person, leads to the list.
- “Repeats” filters the board to [repeating tasks](../../../README.md#repeating-tasks). The sign after a title names the rule.
- The list groups by project, shows at most two default facts (status and due date), levels, the path to what a task belongs to, and what it waits for. A task names its project wherever neither its heading, a column nor the row above says it, also without levels.
- The table shows single-height rows with every chosen field as a column. The line after a column, the title's too, is its handle: it goes with the pointer both ways, the other columns keep their width, and the table scrolls sideways. Shift with an arrow does the same by key, a double click fits the content, a drag or Alt with an arrow moves a column, and a click on a head sorts. The widths belong to the person and the view; below 510 px the list takes its place.
- A value that somebody else changes while it is being edited is not overwritten: the draft stays, the new value stands beside it with who changed it, and the person decides.
- Drag a task to the top or bottom quarter of a row to place it before or after that row. The middle nests it when levels are on. Pause before dragging with a finger; moving immediately scrolls. The preview says what the move changes or why it is unavailable. Undo also restores the previous order when a drop switched to manual order. Dropping a parent into Done finishes its open subtasks immediately. Focus, point to or tap the count in the message for their names. One Undo brings them all back.
- With a row focused, Alt+Up and Alt+Down move it among its siblings. When sorted another way, press once to switch to manual order and again to move. Alt+Right nests under the previous sibling; Alt+Left moves out one level. Press M or choose “Move to…” in the row menu to choose a destination.
- Point to a heading or use its menu (Shift+F10) to start a task with the group's value or open its project. Next to a parent, the count includes direct subtasks only and excludes canceled ones. To fit more rows without shrinking touch targets, open Display, then Advanced and turn on Compact rows.
- Display chooses fields and their order, grouping, sorting, levels, and whether finished, canceled and archived tasks show across the list, table and columns.
- The columns show one group each (by state by default). The foot says how many tasks lie below. The line after a column sizes it: pull it, press Shift with an arrow on the name of the column, or double-click the line to share the room again. Pulled over a column, the line makes it a strip. The widths stay on this device.
- The head of the page folds by the room there is (`Page` in `src/ui`): first the words of the tools, then the search into an icon that opens over the whole line, and last the tools go below the name. The faces go into one button when they need more than a line. A name without room shows whole on hover, focus and hold. While one types in the search, nothing in the head moves: the faces and conditions stay as they stood, and everybody else who matches is found in Filter. The field keeps focus and words at every width, in its place or over the whole line. Whoever is chosen in Filter stands among the faces.
- One line below the name says who sees a saved view and, once it is changed, offers Keep, Save as and Go back. Undo after Save as removes the new view again. A clash and a draft that nobody has settled are there again after a restart.
- Each tab keeps its own look through `screen.look` and `screen.keep` (falling back to `board.looks` when headless), so two tabs hold independent layouts and filters across restarts and Back/Forward without ever writing search text into `workspace.json` or kept looks.
- **Copy link** in the view menu calls `board.copy-link` through `ui-links` (`obsidian://orbit?open=board&…`): saved views are named by their ID only, unsaved views carry layout and filters without search text, and links to a missing, deleted or forbidden view fall back to All tasks with one neutral sentence. `board.copy-link` returns `{ link }` and allows agents without writing to the local clipboard; only person calls write to the clipboard and show a toast. `board.open` also accepts `person` in team workspaces (including legacy `obsidian://orbit-board?member=` links) without changing any kept tab look.
- An agent is known by its owner and its name: two people may both have an `alphaino`, each with a face and a number of its own.
- A step happens at once, together with everything that goes along, and is about exactly what the board showed. If somebody changed one of these tasks in the same moment, nothing is written, the line says so, and the next press is about what stands there then. Only Send back asks first, because its reason is the act itself; what was written stays when somebody else was faster.
- A number counts what its press shows, in headings and at people, agents and values of a filter. The last and the next seven days are seven days, today included, in the time of the person.
- Finished, canceled and archived tasks are counted in the last line and shown at a press. Finished and canceled ones fold apart, each with its own word and number. A closed card stands under the last 7 days or under earlier ones by the day it was finished or canceled, also in the archive, and is never overdue; the field Finished tells only of what is done. An archived task can't be moved until it is out of the archive.
- Delete stands last in the menu, apart from the rest. Delete, Archive, Cancel and Done ask nothing: one line says what came of it, how many subtasks went along and which stay, beside Undo (`Board.take`, `cameOf`). Below a subtask that stays, nothing goes. What a person may not read stays as it is and is neither named nor counted.
- The count of deleted tasks in the last line opens the trash: the latest first, with the day and, in a team, who deleted. Restore brings a task back at once with the subtasks that were deleted with it, also below an intermediate subtask that stayed live; the message names any that can’t come along. It shows the latest 200 and, on request, older ones up to 5,000; a family that was deleted together is never split.
- A task whose parent was deleted stands at the nearest level that is left and says so. `task.deleted-places` supplies the deleted ones; the board computes none of it.
- A field that two devices changed differently is marked on the row. The choice is made in the dialog of the task.
- Views can be saved under a name, switched from the heading, renamed, updated with Undo, reset or deleted. Keep writes only what one has changed; what somebody else changed beside it stays, and where both changed the same the person decides. Rename and Delete are about the version that the question showed. When the open view is deleted elsewhere, All tasks opens without its filters and offers one's changes as a new view, also when it was deleted while the board was closed. Today is a page of its own and can't be saved as a view. In a team, personal views stay on this device (`board.own-views`) while shared views sync in `board.views`; alone there is no mention of sharing. The first view of a team waits for maintainers, so `board.update-view` refuses it for now.
- Another module can draw the rows in its own way through the point `board.layouts`. It brings a name, the view it begins with and which parts of a view it uses; it gets the rows as the list gets them, the one reading of all tasks, and a way to change them with the refusals and the Undo of the board. Display offers only what has an effect there. A layout that few need stands in it under Advanced, beside what other modules offer for the tasks that are shown (`way("menu", …, { at: "board" })`). While the module is off the list stands there and the view keeps the name; when the layout fails, the rest of the board goes on.
- Reading shows a skeleton after 150 ms and turns into a failed state with Try again after 15 seconds without rows; an empty Today or empty board draws no foot line. Data faults (duplicate IDs, cycles, unreadable fields, unknown states, conflicts, missing parents and read-only reasons) collapse into one warning line that opens with a direct way out for each while keeping healthy rows visible.
- Group folds stay on this device across list, table and columns; a visit through an operation or link keeps folds ephemeral and changes nothing that this device keeps. Project headings keep total done and overdue counts even when filters hide them, and the foot line shows filtered completion progress. `board.menu()` exposes `at: "board"` lines for head menus without naming other modules.
- `board.list` returns the groups, rows and counts of any visible view, cut to what the caller may see. It begins where the screen does (`startOf` in `views.ts`). Views that ask for features not yet available (such as canvas layout or swimlanes) are shown without them, and the foot says so.

## Where things are

| File | What it holds |
| --- | --- |
| `rows/` | Grouping, order, filter, counts and drops as pure functions |
| `tasks.ts` | One item for each record, and what the fields of a view read from it |
| `today.ts`, `moves.ts`, `looks.ts` | The parts of Today; the operations behind a move; what of a kept view can be read |
| `views.ts`, `list.ts` | Saved views (personal and shared), where the board begins, and `board.list` |
| `view/fields.ts` | The one catalogue of fields: what each says, how it is edited and how wide it is, for every layout |
| `view/opened.ts` | Which view is open, what was changed in it, and what of that the device keeps |
| `view/` | The page; `faults` collects data faults into one expandable line, `foot` draws the foot summary and progress, `views` draws saved views, `change` the slips and the menu of a task, `table` and `display` the table and its options, `trash` the trash, `guest` the layout of another module. Everything that is drawn comes from `src/ui`. |

The board decides nothing about rights: it asks `stay.may` and shows the answer.

## Tests

```sh
node --test Obsidian/orbit/test/modules/board/board.test.ts Obsidian/orbit/test/modules/board/begun.test.ts Obsidian/orbit/test/modules/board/kernel.test.ts Obsidian/orbit/test/modules/board/views.test.ts Obsidian/orbit/test/modules/board/links.test.ts
node --test Obsidian/orbit/test/modules/board/page.test.ts Obsidian/orbit/test/modules/board/begun.page.test.ts Obsidian/orbit/test/modules/board/views.page.test.ts
node Obsidian/orbit/test/modules/board/board.app.check.ts
node Obsidian/orbit/test/modules/board/views.app.check.ts
node Obsidian/orbit/test/modules/board/links.app.check.ts <folder for pictures>
node Obsidian/orbit/test/modules/board/trash.app.check.ts <folder for pictures> [zh]
```

The second line needs Chrome, the last four Obsidian Desktop.
