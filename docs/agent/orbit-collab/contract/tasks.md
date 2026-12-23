---
added: 2026-12-23
---

# Tasks and mentions

English | [简体中文](tasks.zh-CN.md)

What Orbit reads as a task or a mention, how it writes a member's task page, who may change a task, and where the whiteboard keeps its positions. A task has one home, the note in which it stands; what Board lists is read from the notes. The page [rights](rights.md) says who may do what, the page [sync](sync.md) how two versions of a task page are merged, the [journal](journal.md) how changes are recorded. The [guide for members](../../../human/en-US/orbit-collab/tasks.md) explains what they see.

Source: `workspace.js`, `task-files.js`, `discussion-projection.js`, `unsettled-tasks.js`, `mention-tasks.js`, `task-relations.js`, `relevance.js`, `board-positions.js`, `board-layout.js` and `canvas.js` in `Obsidian/orbit-collab-core`; `markdown.js`, `mentions.js`, `task-note-format.js`, `personal-tasks.js` and `frontmatter-patch.js` in `Obsidian/orbit-core/collab`; `Obsidian/orbit-core/tasks/task-graph.js`; `task-write.js`, `task-change.js` and `task-rights.js` in `Obsidian/orbit-board/src`

## Records

| Record | Place | Goes |
| --- | --- | --- |
| Task | A block in a task page: `任务与待办.md` in a member's folder, or a [period page](#period-pages) beside it | When somebody deletes the block |
| To-do | A checkbox in any page that is read | With its line |
| Document task | A page with `orbit_kind: document-task` | With the property |
| Mention, request | Text that names somebody, in any page that is read | With the text |
| What is read | `scope.json`, the place `scope` | Never |
| Position on the whiteboard | `default/<login>--<device>.jsonl` in the place `boards` | With its task |
| Exported canvas | `<uuid>.canvas` in the place `canvases` | Never by itself |

In the index an item is a `task`, `todo`, `document-task`, `mention` or `request`: its `nativeKind`. The device keeps the parsed pages in `index/sources.cache.json`, in the folder of Orbit Identity, so that a start shows the last state at once.

## What is read

1. The Markdown pages below `watchedFolders`, without those below `excludedFolders`. `""` stands for the whole vault. Without the file everything is read except the folders in `DEFAULT_SCOPE`, such as `Templates`, `Attachments` and `Tools`.
2. Task pages are read wherever the members' folders are, unless `excludedFolders` names them.
3. Never read: hidden folders, private ones (`Private`, `私有`, `私人`) and archives (`Archive`, `归档`), at any depth; Obsidian's excluded files; the folders that the device excludes in Orbit Identity; the store, except its place `tasks`; Excalidraw drawings; a path that leaves the vault through a link of the file system. When a page moves there, its items leave every list.
4. A page may have 1 MiB, an item 64 KiB. Above 5,000 pages or 10,000 items nothing new is read, and no task can be changed until fewer folders are watched.
5. A page is read 0.9 seconds after its last change, at most 2 seconds after the first; what a pull brought, at once. Reading changes no page.
6. A page that cannot be read is set aside: its items stay as they were, nobody can change them through Orbit, and all other pages go on. It comes back by itself once it is sound. The reasons are Git's conflict markers, a damaged task page, a page or an item that is too large, an ID that another page has already, [a mention that was converted twice](#new-tasks), and a box and a status [changed against each other](#boxes-and-statuses-changed-by-hand).
7. When two pages have the same ID, a member's current task page keeps it before other pages, and these before a period page.
8. While the file is invalid, or when it disappears during a session, nothing is read and no task can be changed.

## To-dos, mentions and requests

1. A checkbox in a list is a to-do. `[x]` is done, `[/]` in progress, `[-]` canceled, any other sign to do. Another status stands behind the text, as in `<!-- orbit-status:in-review -->`. `📅 2026-12-31` is the due date; `🔺`, `⏫`, `🔼` and `🔽` are the priorities from urgent to low.
2. `@` with a login or an alias names somebody, `@{…}` an alias with spaces, and `@all`, `@所有人` or `@everyone` everybody. An alias of two members names nobody. A login counts even if no member has it.
3. It is no mention in code, a formula, a comment or a link, after a backslash, inside an email address, or as part of a path such as `@team/package` or of a file name.
4. A mention belongs to the heading, list item, quote or callout whose first line holds it, or to the paragraph or table around it. The item is the whole block: a heading with its section, a list item with all below it.
5. Inside such an item other blocks with names are no items of their own; their people join it. Checkboxes, requests and blocks with an Orbit ID stay items.
6. `#decision`, `#decision-needed`, `#决策` or `#待决策` makes a block a request.
7. `ownMentions` holds the people that the item's own lines name, and `broadcast` says that these name everybody. `assignees` also holds the people of the blocks around it: a checkbox below a heading with `@alice` is hers.
8. A page is an item as a whole when its first line holds only names, or when the page has assignees or somebody in `waiting`.
9. `waiting` holds those whom only an earlier owner had assigned to the page ([the shared record](people-and-pages.md#the-shared-record-of-a-page)). They stand beside `assignees`, never in it, and may not edit the item.

## IDs

1. An item without a lasting ID is known by its path and text, and gets another ID when one of them changes. Nobody should store such an ID.
2. Orbit writes a lasting one before it changes an item, turns it into a task or links it to one, or attaches a comment or a decision to it. If the page cannot take the ID, **Convert to task** and **Link to task** go on without it and say why; such a link ends when the text or the path changes.
3. It stands behind the item's own text as `^orbit-<uuid>`. If a list item begins with a code example or a formula, it stands on a line of its own below that. If the block has an ID already, that one stays, and `<!-- orbit-id:<uuid> -->` stands in front of it. A table has one already when an ID stands below it or at the end of one of its cells; the comment then stands below the table. A quote or callout gets `<!-- orbit-container-id:<uuid> -->`. A whole page gets it in its shared record (the page [people and pages](people-and-pages.md)) and does not change.
4. An ID names one item only. Obsidian opens a quote, or a list item with all in it, by one ID; an item inside therefore gets the comment when there is one. `source.blockId` is the item's own ID, `source.linkId` the one that opens it in Obsidian: links use the second.
5. Where the ID could not be read back as the item's own, for example in an open code example, nothing is changed and the member is told.

## A task page

A member's own device creates the page as soon as Orbit Identity knows the member; the page of somebody else is created with the first task for them. After that nothing writes the page as a whole.

```md
---
added: 2026-12-22
updated: 2026-12-22
Author:
  - alice
Owner: alice
Agent: []
Reviewer:
  - alice
Types: []
---

> [!info] 由 Orbit 自动维护，请在看板中编辑任务。

# 任务与待办

<!-- orbit-tasks:begin -->

## 待规划 <!-- orbit-status-section:backlog -->


## 待处理 <!-- orbit-status-section:todo -->

<!-- orbit-task:{"assignees":["alice"],"due":"2026-12-31",…,"title":"Prepare the release","version":1} -->
- [ ] Prepare the release ^orbit-fd2f3000-190f-43f5-a05d-e380717c8a31

↳ 父任务：[Launch](<../Bob B (@bob)/任务与待办.md#^orbit-…>) · 负责：@alice · 优先级：高 · 截止：2026-12-31 · 文档：[Spec](../../../Projects/Spec.md) · 来源：[Plan › Release](../../../Projects/Plan.md#^orbit-…) <!-- orbit-meta -->
<!-- orbit-content:begin -->
Ship before the holidays.
<!-- orbit-content:end -->
<!-- orbit-comments:begin fd2f3000-190f-43f5-a05d-e380717c8a31 <SHA-256> -->
评论：
- @bob · 2026-12-22 09:30：Is the text final?
  - @alice · 2026-12-22 10:05：Yes.
<!-- orbit-comments:end fd2f3000-190f-43f5-a05d-e380717c8a31 -->
<!-- orbit-task:end fd2f3000-190f-43f5-a05d-e380717c8a31 -->


## 进行中 <!-- orbit-status-section:in-progress -->


## 待验收 <!-- orbit-status-section:in-review -->


## 已完成 <!-- orbit-status-section:done -->


## 已取消 <!-- orbit-status-section:canceled -->

<!-- orbit-tasks:end -->
```

1. The marks decide, not the words: there are always these 6 sections in this order, with any heading text. A missing, doubled or overlapping mark sets the page aside.
2. The data stand in one line of JSON with sorted keys. An unknown key stays.
3. The box is `[x]` only for `done`. A block stands in the section of its status; a new task, and one with a new status, goes to the top of its section. Every change through Orbit sets `updatedAt` and `updatedBy`; a repaired path and a move to a period page do not.
4. The line with `<!-- orbit-meta -->` is for people. Orbit writes it from the data with each change of the task and reads nothing from it but a [link that Obsidian has changed](#linked-pages). Without the mark a line is left alone.
5. Between the `orbit-content` marks stands the description; a converted mention adds a copy of its text. A line that begins like a mark of Orbit is refused, except in a code block.
6. All other text stays: around the region, between two tasks, inside a block, and words added to a task's line, also when the title changes.

| Key | Value |
| --- | --- |
| `id`, `version` | A UUID; 1 |
| `title` | One line, 1 to 300 characters |
| `status` | `backlog`, `todo`, `in-progress`, `in-review`, `done` or `canceled` |
| `owner` | The login of the member who created it |
| `assignees`, `editors` | At most 100 logins each |
| `permission` | `team`, `participants` or `owner` |
| `priority` | `none`, `low`, `medium`, `high` or `urgent` |
| `due` | `YYYY-MM-DD` or `""` |
| `labels`, `project`, `cycle` | At most 100 labels of 100 characters; text; text such as `weekly` |
| `parentId`, `blockedBy`, `related` | See [Relations](#relations); at most 100 tasks in a list |
| `links` | At most 20 pages |
| `decisionId` | A decision |
| `sourceId`, `note`, `sourceHeading`, `sourceBlock` | The mention it was made from: its ID, page, heading and block |
| `mentions` | At most 100 more mentions that it answers |
| `rank` | Its place in manual order; the smallest comes first |
| `archived` | `true` for an archived task, which keeps its status |
| `createdAt`, `createdBy`, `updatedAt`, `updatedBy` | Time and login; missing in tasks of early builds |

## Comments in a task page

1. The comments of a task lie in the journal. A task page also has a copy of them, for people who read the note. To-dos and document tasks have none.
2. The times are in UTC+08:00 on every device, so that all write the same text. A deleted comment stays as `（已删除）` while a reply below it is there.
3. The device that writes a comment writes the copy too. Other devices correct it after a refresh when their member may edit the task.
4. The first mark holds the SHA-256 of the copy. If somebody has edited the copy, Orbit no longer writes it for this task; comments are saved, and the task can still be changed.

## Boxes and statuses changed by hand

Somebody may tick a box in a task page, or change a status in the data. Then the other half has to follow.

1. The change is judged against the last state in which box, status and section agreed. A task in the section of its status with the wrong box was ticked or cleared by hand.
2. The device on which it happened writes the other half at once, for every member who may edit the task and the page.
3. A change that a pull brought belongs to the device that made it: other devices write nothing. If it is still unfinished after 2 minutes, a device of the page's owner finishes it.
4. Without a running Orbit Sync a pull cannot be told from an edit, and only the page's owner finishes a change.
5. While somebody types in the page the write waits; it is tried again with the next change, at most 5 minutes later. A write that fails is tried 8 times in about 10 minutes, and then not until the box or status changes or Obsidian restarts.
6. Box and status that were changed against each other on this device set the page aside until a person decides. When a pull brought them, the task keeps both, and its next change through Orbit settles them.

## New tasks

1. A task goes into the page of its first assignee, without one into that of the member who creates it. A subtask without assignees goes beside its parent. Handing a task on does not move it.
2. `promote` turns a mention or request into a task of its own. The text in its page stays, except for the [ID](#ids). The task goes to the member who accepts it if they are an assignee, otherwise to the first one.
3. It starts as `todo`, with the title, the people and the priority of the mention. The caller may give `PROMOTE_FIELDS` instead.
4. Its ID follows from the mention and from the member whose page receives it (`taskIdFor` in `mention-tasks.js`). Two devices of one member that accept it while offline therefore meet in one task. Two members who accept it before their devices have synced get a task each, and both name the mention. Whoever accepts it later gets a task that is there already.
5. Earlier builds derived the ID from the mention alone, so both tasks could have one ID. The second page is then set aside with the stage `converted-twice`. Its owner chooses **Keep both tasks** under **Identity and members**: the task in this page gets the ID that rule 4 gives it (`freeTaskId`: when the page or another page has a task with that ID already, the rule is applied again to the ID it gave), `parentId`, `blockedBy` and `related` of the other tasks in the page follow, and no other character changes. Comments stay with the ID they were written for.
6. If the ID cannot be written into the page, the task is made all the same, and `notes` gets the reason. If the text changes later, the task may lose its mention.
7. A mention is dealt with when a task names it in `sourceId` or `mentions`. It can be linked to one task only, and only to a task in a task page.

## Changing a task

1. The task's `permission` says who may change it: `team` everybody, `participants` its owner, assignees and editors, `owner` its owner. The maintainers always may. Only the owner and they change `permission` and `editors`. For a to-do or a document task the page's own values count.
2. The folder rules keep nobody out of another member's task page, as long as it has Orbit's line below the properties. They do count when somebody would create that page for another member. Orbit and Orbit Sync ask the same function, `boardPageExempt`.
3. At the moment of writing everything is checked again: the account, the rights, the relations, that the page is as it was read, and that no editor shows newer text. If something is different, nothing is written.
4. A task's `heads` change with its block and with who may edit the page, not with its comments or another task of the page. For a to-do and a document task any change of the page changes them.
5. A to-do takes a new title, a status and people. It is set to done, or open again, by a change of its own.
6. With the Tasks plugin a to-do is completed by that plugin, which also makes the next one of a recurring to-do (`🔁`). Without it a recurring to-do is not completed, and a recurring task in a task page never is.
7. A document task keeps title, status, due date and the other fields as `orbit_…` in its properties; people, priority, permission, editors and decision stand in the page's shared record. Its text and the property `status` do not change. A page that is no document task takes only the second group.

What Board can change in a list, a table or on a card:

| | Status | Priority, due date | People | Order | Parent |
| --- | --- | --- | --- | --- | --- |
| Task | Yes, also archived | Yes | Yes | Yes | Yes |
| Document task | Yes | Yes | Yes | No | Yes |
| To-do | To do, done | No | Yes | No: it follows the page | No: it follows the indentation |

All changes that Board makes, also for other plugins, go through `writeTask`:

1. Only the values that the member saw are compared with the task as it is now. If one of them differs, nothing is written. A value that is already as wanted is done.
2. In a list the member's own items come and go; what a colleague added or removed stays. The edit dialog replaces a list, so it refuses when a colleague has changed that list.
3. A change of other fields is no obstacle: Board reads the task again and tries up to 3 times.
4. A change belongs to the account that made it. If another one is active when it is written, nothing is.
5. The changes of a device are made in the order in which they were asked for. When one concerns several tasks, all are checked before the first is written; if a later one fails, the message says that a part was saved.
6. A control is locked for the same reason, and with the same words, as the change would be refused.

A dialog of Board with fields belongs to the account that opened it (`showToAuthor` in `orbit-core/collab/open-draft.js`). Another account sees one sentence instead of the fields, and they are there again when the author is back. An account that cannot be read changes nothing. Task details keep the words that are still being typed for each account. If another account closes the dialog, **Undo** stays until the author uses it or somebody dismisses it.

## Relations

1. A task has one parent (`parentId`), prerequisites (`blockedBy`) and related tasks (`related`). Only what a change adds is checked; taking away is never refused.
2. Both ends have to be tasks without a conflict. Parents and prerequisites may form no circle, and no task waits for one above or below it. A to-do can be a parent or a prerequisite, but has neither itself.
3. A task whose `permission` is `participants` or `owner` gets subtasks only from those who may change it.
4. A related task is stored once, at the task that was changed. `relatedIds` holds both directions.
5. A parent that is gone, or parents in a circle, are no damage: the task stands at the top, and every device cuts the circle at the smallest ID. `parentId` stays, so the task is below its parent again once that is back.

## Linked pages

1. `links` and `note` hold the paths as they were saved. They are shown as the place where the page is now that had this path when the task was made and last edited, also when another page has the path since, if the history of moves is complete and names one place; otherwise as saved. Where a shown link differs from the saved one, `movedLinks` gives the saved paths behind it, and `movedNote` the saved path behind a `note` that is shown elsewhere. A path that has been followed is not followed again: its page may have a name now that another page had when the task was made.
2. The saved path follows with the next change of the task, or by itself on a device of the page's owner, about 2.5 seconds after the move is known. That device leaves it as saved while the new name, asked with the times of the task, could mean another page: it never replaces a certain link by an unclear one (`pathToSave` in `workspace.js`). The task then still shows the new place through `movedLinks` and goes with its page; only the link in the readable line keeps the earlier path. A change of the task always writes the name that is shown, because its new time would make the saved path unclear as soon as another page gets that name. While the new name is unclear, the task then shows its page but does not go with it ([Which page it is](lifecycle.md#which-page-it-is), rule 5).
3. For a page that Git has never seen, a link in the readable line that Obsidian has changed counts, as long as the file name is the same and no other page has left that place.
4. Otherwise the path stays, also when the page is gone, and while the commits of a pull are being read. Orbit never guesses.
5. A change sends the whole list `links`. What it sends back as shown keeps the page that was meant. A path that is not shown but stands in `movedLinks` is a new choice: it links the page that has this name now. A caller that has already turned the shown links into saved paths passes `movedLinks: {}` and names the new choices in `chosenLinks`.

## Period pages

1. A device of the page's owner moves finished tasks into `已完成任务 <YYYY> Q<n>.md` beside the task page. The quarter is that of the last change in UTC+08:00.
2. It looks at most once a day, and only when the task page has more than 256 KiB or a task that has been closed and unchanged for 90 days.
3. A task moves when it is done or canceled and has not changed for 30 days, and all its subtasks too. It stays when a task that stays waits for it or for one below it, when another note or an exported canvas links to its block, and when the owner may not edit it. As long as Obsidian has not read the links of every note, or an exported canvas cannot be read, nothing moves and the day does not count; once Obsidian's index is complete, the device looks again.
4. A period page is a task page like any other: its tasks keep their IDs and can be changed. A task that is opened again comes back, with the whole tree it stands in.
5. The two files are written while Orbit Sync waits, so that they reach the others in one commit. If the second write fails, the first is taken back.
6. If a merge leaves a task in both pages, the copy in the period page goes only if no word in it differs. Otherwise that page is set aside.

## Whom an item concerns

One rule (`relatedTo`) for Board, for `workspace.query` with a `member` and for the reminders:

1. A task concerns its assignees, and its owner while it is `in-review` or has no assignee. An archived one, or one with a conflict, concerns nobody.
2. A to-do concerns its assignees.
3. A mention concerns the people that its own lines name, until a task has taken it up. One that names everybody counts only when asked for (`broadcast`), and not for a member to whom the page is assigned.
4. The line of names above a vote belongs to the vote and is nobody's mention.
5. Somebody in `waiting` counts like an assignee here, so the item stays on their lists. The same rule (`isAssigned`) puts its discussion among theirs, announces comments on it to them, and counts it in their profile. The profile leaves out what went with its page.

## Whiteboard and canvas

1. A device writes only its own file, with one line for each card it has moved: `{"id":"<task>","x":0,"y":0,"at":"<ISO time>"}`. For each task the newest `at` of all files counts; a time more than 1 day ahead counts only if there is no other.
2. `x` and `y` lie within ±10,000,000. A file holds at most 10,000 tasks. A line that is no position is skipped.
3. A move names in `base` the position it starts from, or `null`. If the team's position is another one by then, the card is not moved and appears in `conflicts`. Without `base` the newer time wins.
4. A position goes when its task is known to be gone: all pages are read and no record is held back. Archived tasks keep theirs.
5. Board saves 5 seconds after the last move, and when the view closes. A save that failed is tried again after 10 seconds, then after twice the time, at most every 5 minutes, and only for the account that made the move.
6. A card without a position gets a free place on the screen; nothing is written until somebody moves it.
7. `exportCanvas` writes 1 to 200 tasks and mentions into a new canvas, with links to their pages and arrows for prerequisites. It is a picture of the moment: changing the canvas changes no task.

## Errors

A refused change of Board has a `code`; Board checks in this order.

| `code` | The member reads | When |
| --- | --- | --- |
| `account` | **The account changed before this was saved, so nothing was changed. Try again.** | `writeTask`, rule 4 |
| `missing` | **This task is no longer available.** | The task is gone |
| `readonly` | The reason | Orbit Identity names no account, or the journal has errors |
| `lifecycle` | **This task belongs to an archived or deleted document.** | It is archived with its page |
| `conflict` | **Normal edits are blocked until all conflicts are explicitly resolved.** | Only a task in the journal can have one |
| `quarantined` | **Stored in a quarantined note: {title}** | Its page is set aside |
| `permission` | **You do not have permission to edit this item.** | Changing a task, rule 1 |
| `access`, `loading` | The rule and who is in charge; that the rules are still loading | The page's own rules |
| `changed` | **The task changed since it was displayed. Review it and try again.** | `writeTask`, rule 1 |

| The member reads | When |
| --- | --- |
| **The source editor has unsaved or newer text. Save it and refresh before a board/API edit.** | Changing a task, rule 3 |
| **Orbit cannot index {path}, so it is not edited from here until the note is repaired: {error}** | What is read, rule 6 |
| **{count} note(s) could not be read for tasks and are set aside, so their tasks may be out of date: {files}** | The same, in the status of Orbit Identity |
| **Orbit cannot give this item an ID of its own where it stands, so nothing was changed. Edit the item in its note, then try again.** | IDs, rule 5 |
| **The comment was saved, but its Markdown projection could not be updated: {error}** | Comments in a task page, rule 4 |

The diagnostics name the cause: `workspace.quarantined`, `workspace.settle-failed`, `tasks.rollover-failed`, `board.layout-write-failed`.

## Interface

Of Orbit Identity, in `api.workspace`:

| Name | Gives |
| --- | --- |
| `query({ member, status, kind, text, includeArchived })` | Items, the newest first. `includeArchived` adds archived tasks, never archived pages. A task archived with its page counts as archived and has `lifecycle`; one deleted with its page is never among them |
| `snapshot()` | All items as they are now, with `get`, `has` and `changes(since)` |
| `createTask(values, id, options)` | A task. `children` makes subtasks: at most 100 of `{ id }` or `{ title }`, each with its own result |
| `updateTask(id, patch, options)`, `toggleTask(id, expectedHeads)` | The changed task. `expectedHeads` refuses when the task has changed since |
| `promote(id, values, { notes })`, `linkMention(id, taskId, expectedHeads, link, { notes })` | The task of a mention. `notes` gets the reason when the page could not take the ID |
| `updateDocument(path, patch, expectedHash, { policyRevision })` | A change of a page's fields |
| `setAside()`, `recheck(paths)` | The pages that are set aside, with owner, stage, line and reason; reads them again. Members read the reason in their language, in the sentence that `setAsideReason` in `set-aside.js` gives it |
| `keepBothTasks(path)` | Gives the tasks of this page that share an ID with another conversion of the same mention an ID of their own. Only for the owner of the page |
| `boardLayout()`, `setBoardLayout({ nodes })`, `exportCanvas(ids, { title })` | Positions, their change, a canvas |
| `orbit-workspace:changed`, `orbit-board-layout:changed` | Events: items or pages have changed, with their IDs and paths; positions have changed |

Other plugins change a task with `updateTask(id, patch, { actor, shown })` of Orbit Board, which goes through `writeTask`, and show it with `openTask(id)`.

Agents have `task.create`, `task.update`, `task.toggle`, `task.accept`, `task.link`, `task.unlink`, `document.update`, `workspace.query`, `workspace.scan`, `workspace.canvas`, `board.layout.get` and `board.layout.set` ([bridge reference](../agent-bridge-reference.md)).

## Older builds

- Tasks of early builds are notes `<uuid>.md` in the place `tasks`, or records of the journal. They can still be changed. They have one `note` instead of `links`, and one in the journal has one assignee.
- Up to 0.1.0-dev.22 every device finished a ticked box in the name of its own member, wrote the times of comments in its own time zone, and stored a new relation at both tasks. When a relation goes, the second copy goes too where the member may change that task.
- Builds before 0.1.0-dev.5 do not know `related` and period pages; they keep what they do not know.
- Builds before 0.1.0-dev.20 wrote the ID of a whole page into its property `orbit_document_id`. It still counts.
