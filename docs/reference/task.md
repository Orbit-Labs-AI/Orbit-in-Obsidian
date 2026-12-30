# Tasks (`task`)

English | [简体中文](task.zh-CN.md) | [Reference index](README.md)

Tasks with state, day, subtasks and what they wait for.

| Property | Value |
| --- | --- |
| Module | `task` |
| Needs | [`anchor`](anchor.md), [`detail`](detail.md) |
| Availability | Can be switched off |
| Platforms | 51 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `task.from-selection` | Create a task from selection | — | `task.from-selection` | A note is open |
| `task.make-note` | Make the whole note a task | — | `task.make-note` | A note is open |
| `task.new` | New task | — | `detail.open-new` | — |
| `task.review-line` | Review changes to a task line | — | `task.take-line` | A note is open |

## Settings

### Default due date of new tasks (`task.default-due`)

Sets how many days ahead a new task is due when no date is given, from 0 to 365. With 0 no date is set, and subtasks never take this default.

| Property | Value |
| --- | --- |
| Normal | `7` |
| Type and limits | `integer (0..365)` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `0` | A new task has no due date until you set one. |
| `7` | A new task is due after 7 days. |

## Operations

### Add passages to a task (`task.add-passages`)

Attach one or more selected or existing passages to an existing task; creating anchors and updating the task commit and undo together.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.open-source` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | Which task |
| `passages` | `array<object> (<= 100)` | Yes | Existing passages or a selection and the version you saw |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |
| `anchors` | `array<key(anchor)> (<= 100)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `anchors-off` | Passages can’t be read or kept now. Nothing was written. |
| `closed` | The task is closed; reopen it first |
| `invalid` | Select at least one passage. |
| `private` | A passage from a private note can’t go into a shared task. |

### Archive a task (`task.archive`)

Puts tasks out of sight and changes nothing else; name the subtasks that are to go along.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.archive` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

### Give a task (`task.assign`)

Adds and removes in one step. An agent can remove only itself. No agent wakes.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.people` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `add` | `array<object> (<= 100)` | No | — |
| `remove` | `array<object> (<= 100)` | No | — |
| `reason` | `string (<= 20000)` | No | The reason, kept in the history |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `unknown-person` | Nobody is known by that name. Choose a member. |

### Cancel a task (`task.cancel`)

Canceling ends a repeat. To skip just one occurrence, use task.skip.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.status` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `reason` | `string (<= 20000)` | No | The reason, kept in the history |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | The task is closed; reopen it first |

### Check a tick made in a note (`task.check-line`)

A new tick submits the task. Never accept, reopen or retitle it automatically.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `task.hand-edit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | The lasting key of the note |

#### Answer

No output.

### Read checkboxes in a note (`task.checkboxes`)

List plain checkboxes in note order, excluding task lines.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `task.checkbox-signs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | The lasting key of the note |
| `marked` | `boolean` | No | — |
| `after` | `integer (0..1000000)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rows` | `array<object> (<= 100)` | Yes | — |
| `more` | `integer (1..1000000) \| null` | Yes | — |

### Create a task (`task.create`)

Makes a task, with its subtasks if you like. Whoever makes it has asked for it; when it comes from a mention or passage, whoever wrote the first passage has.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; allowed in note buttons |
| Feature | `task.create` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `title` | `string (<= 300)` | Yes | What is to be done |
| `description` | `string (<= 200000)` | No | What exactly, and how one knows that it is done; its checkboxes are the checklist |
| `names` | `record<string, union (8)>` | No | Append only, keyed by mention.meantKey(words, target) |
| `private` | `boolean` | No | Only for me, for good |
| `status` | `enum: todo \| backlog \| in-progress \| done` | No | Without one it is Todo; only a person makes one that is done |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | No | What comes first when there is not time for all |
| `tags` | `array<string (<= 100)> (<= 100)` | No | Words by which it is found |
| `project` | `key(project)` | No | Its own project; without one it is in that of its parent |
| `prerequisites` | `array<string> (<= 100)` | No | What has to be finished before it can begin |
| `related` | `array<string> (<= 100)` | No | What else one should know, without waiting for it |
| `files` | `array<string> (<= 100)` | No | Notes and files that it is about, or in which the work is done |
| `start` | `date` | No | The day from which it can be done |
| `due` | `date \| null` | No | The day by which it should be done; omitted uses the default, null sets none |
| `estimate` | `number (0..1000)` | No | Working days that it will take |
| `repeat` | `object` | No | Repeat |
| `assignees` | `array<object> (<= 100)` | No | Who does it |
| `editing` | `enum: team \| participants \| asker` | No | Who may change it; without one the whole team |
| `editors` | `array<string (<= 80)> (<= 100)` | No | Others who may change it when only participants may |
| `parent` | `key(task)` | No | What it is a part of |
| `rank` | `string (<= 200)` | No | Order by hand |
| `home` | `object` | No | — |
| `passages` | `array<object> (<= 100)` | No | Existing passages or a selection and the version you saw |
| `mention` | `key(anchor)` | No | Anchor key of the converted mention so two devices create one task and union passages |
| `subtasks` | `array<object> (<= 100)` | No | Without a permission of their own they have that of this task |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |
| `due` | `date \| null` | Yes | Due date of the new task, or null when none |

#### Refusals

| Code | Meaning |
| --- | --- |
| `anchors-off` | Passages can’t be read or kept now. Nothing was written. |
| `circle` | The task would wait for itself |
| `closed` | The task is closed; reopen it first |
| `hidden` | A task that only you can see can't be part or prerequisite of one that the team sees |
| `mention-missing` | The mention anchor must be included in passages. |
| `off` | Private storage isn't available yet. Nothing was written. |
| `private` | A passage from a private note can’t go into a shared task. |
| `taken` | This mention already points to another task you can’t see. |
| `too-deep` | Eight levels at most |
| `unknown-person` | Nobody is known by that name. Choose a member. |
| `untitled` | It needs a title |
| `waiting` | The task still waits |

#### Example

```json
{
  "input": {
    "title": "Book the room",
    "due": "2026-12-31"
  }
}
```

### Delete a task (`task.delete`)

Moves only the named tasks to the trash, from where they can be restored; their words stay in the history. Subtasks that aren't named appear under the nearest remaining parent.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `reason` | `string (<= 20000)` | No | The reason, kept in the history |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

### Where deleted tasks stood (`task.deleted-places`)

How many are in the trash, and where those stood to which a remaining task still points.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `task.delete` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `all` | `integer (0..1000000)` | Yes | — |
| `places` | `array<object> (<= 10000)` | Yes | — |

### Edit the description of a task (`task.edit-description`)

Adds or ticks a checklist step or replaces one passage without replacing the whole description; needs no whole-text read.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.description` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | Which task |
| `edits` | `array<object> (<= 50)` | Yes | Description edits applied in order |
| `reason` | `string (<= 20000)` | No | The reason, kept in the history |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `passage-not-found` | The passage does not stand exactly once in the description |
| `step-changed` | The checklist line is missing or ambiguous |

### Done / Accept (`task.finish`)

Finish only the tasks shown, with expect for each. Other open subtasks are named for review first.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; allowed in note buttons |
| Feature | `task.acceptance` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `reason` | `string (<= 20000)` | No | The reason, kept in the history |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | The task is closed; reopen it first |
| `open-below` | Review the open subtasks before finishing. |

### Move tasks with their passage (`task.follow-move`)

Updates positions only for verified moves, without notifying anyone.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.follows-page` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(move)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `count` | `integer (0..100000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-prepared` | No verified move is available. |

### Create a task from selection (`task.from-selection`)

Opens a dialog to make a task from selected passages or attach them to an existing task. Use the board for plain checkboxes.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `task.open-source` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | No | Attach to this task |
| `path` | `string (<= 1000)` | No | Path of the open note |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `anchors-off` | Passages can’t be read or kept now. Nothing was written. |
| `checkbox-line` | This is a plain checkbox. In List on the board, expand “Checkboxes in notes” and give this line a date. |
| `no-note` | Open a note first |
| `no-selection` | Select a passage in the note first |
| `private` | A passage from a private note can’t go into a shared task. |

### Get a task (`task.get`)

Everything about a task in one answer: fields, place, relations, notes, threads and what can be done now. Notes and threads come as keys, to be read with their own operations.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `task.profile` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | Which task |
| `part` | `enum (10)` | No | Go on with this part only |
| `after` | `string (<= 2600)` | No | Goes on from the last answer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |
| `revision` | `string (<= 1600)` | Yes | What was seen; give it back as expect with a change |
| `fields` | `object \| null` | Yes | — |
| `said` | `object \| null` | Yes | The report or reason for the current status. In a personal workspace only agents are named. |
| `project` | `object \| null` | Yes | — |
| `parents` | `array<object> (<= 8)` | Yes | — |
| `facts` | `object \| null` | Yes | — |
| `tags` | `object` | Yes | — |
| `assignees` | `object` | Yes | — |
| `subtasks` | `object` | Yes | — |
| `waiting` | `object` | Yes | — |
| `dependents` | `object` | Yes | — |
| `related` | `object` | Yes | — |
| `files` | `object` | Yes | — |
| `passages` | `object` | Yes | — |
| `threads` | `object` | Yes | — |
| `runs` | `object` | Yes | — |
| `people` | `object \| null` | Yes | null in a personal workspace |
| `step` | `enum: start \| submit \| accept \| send-back \| null` | Yes | The step that is up to the caller now |
| `mayNot` | `record<string, string (<= 100)>` | Yes | Unavailable operation IDs and reasons now; changes are checked again |
| `partial` | `boolean` | Yes | Something is left out: it is gone, not on this device or not for the caller |

#### Example

```json
{
  "input": {
    "task": "task:it12bhwxblp5xmmv"
  }
}
```

### Read the description of a task (`task.get-description`)

The whole description; where two people changed the same words, both versions.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `task.description` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | Which task |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string (<= 200000)` | Yes | — |
| `digest` | `string (<= 40)` | Yes | Digest of the whole description; pass back as descriptionDigest when replacing a long description with task.update |
| `revision` | `string (<= 1600)` | Yes | — |
| `clashes` | `array<object> (<= 100)` | Yes | — |

### Import from an older store: Tasks (`task.import-tasks`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `task.legacy-records` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Import into this personal vault: Tasks (`task.import-tasks-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `task.legacy-records` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### List tasks (`task.list`)

Finds tasks by words and by any field.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `task.query` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `search` | `string (<= 200)` | No | Words in title, tags or description |
| `in` | `enum: open \| closed \| archive \| all` | No | Without it: those that are open |
| `filters` | `record<string, array<any> (<= 200) \| object>` | No | What each field has to be |
| `limit` | `integer (1..500)` | No | — |
| `after` | `string (<= 2600)` | No | Goes on from the last answer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<object> (<= 500)` | Yes | — |
| `more` | `string (<= 2600) \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "filters": {
      "next": [
        true
      ]
    }
  }
}
```

### List checkboxes in registered notes (`task.list-checkboxes`)

Read one bounded page. Even on an empty page, a non-null more means there are notes left to read.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `task.checkbox` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `marked` | `boolean` | No | — |
| `after` | `string (<= 300)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rows` | `array<object> (<= 100)` | Yes | — |
| `more` | `string (<= 300) \| null` | Yes | — |
| `read` | `integer (0..1000000)` | Yes | How many notes have been read up to this page |
| `notes` | `integer (0..1000000)` | Yes | How many there are |

### List deleted tasks (`task.list-deleted`)

The deleted tasks, the latest first, with when and by whom. Tasks that were deleted together are never split between two pages, so a page may hold more or fewer than limit.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `task.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `limit` | `integer (1..5000)` | No | — |
| `after` | `string (<= 2600)` | No | Goes on from the last answer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<object> (<= 5000)` | Yes | — |
| `more` | `string (<= 2600) \| null` | Yes | — |

### Make the whole note a task (`task.make-note`)

Keep the body and properties, adding only the task marker. The checkboxes in the body remain its checklist.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `task.document-task` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | The lasting key of the note |
| `since` | `string (<= 40)` | No | The reviewed note version from docmodel.get. Refuse if the note changed. |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The note changed. Review it again. |

### Move a task (`task.move`)

Changes parent, project or order; everything below goes along. Below a parent it takes that one's project unless you name one as well.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.parent` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `parent` | `string \| null` | No | — |
| `project` | `string \| null` | No | — |
| `rank` | `string (<= 200)` | No | Order by hand |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `circle` | The task would wait for itself |
| `closed` | The task is closed; reopen it first |
| `hidden` | A task that only you can see can't be part or prerequisite of one that the team sees |
| `too-deep` | Eight levels at most |

### Show the original passage of a task (`task.open-source`)

Find the note by its key. If the line is gone and the note remains readable, show the original words.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `task.open-source` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `at` | `string (<= 40) \| null` | Yes | Fingerprint of the line as read |
| `path` | `string (<= 1100) \| null` | Yes | — |
| `line` | `integer (0..10000000) \| null` | Yes | — |
| `words` | `string (<= 2000)` | Yes | — |
| `state` | `enum: here \| changed \| missing-id \| duplicate-id \| gone` | Yes | — |

### Turn a checkbox into a task (`task.promote-checkbox`)

Give a plain checkbox a date, priority, assignee or subtask. Mark its original line with the task ID.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `task.checkbox` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | — |
| `at` | `string (<= 40)` | Yes | Fingerprint of the line as read |
| `due` | `date \| null` | No | The day by which it should be done; omitted uses the default, null sets none |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | No | What comes first when there is not time for all |
| `assignees` | `array<object> (<= 100)` | No | Who does it |
| `subtasks` | `array<object> (<= 100)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |
| `line` | `enum: written` | Yes | — |
| `undo` | `string (<= 100)` | Yes | — |

### Reopen a task (`task.reopen`)

Returns a done or canceled task to Todo and keeps the earlier completion in history. Only a person can reopen accepted work.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; allowed in note buttons |
| Feature | `task.status` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `reason` | `string (<= 20000)` | No | The reason, kept in the history |
| `title` | `string (<= 300)` | No | What is to be done |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

### Restore a task (`task.restore`)

Brings tasks back out of the trash, or out of the archive when they aren't in the trash.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `parent-archived` | The parent “{parent}” is archived. Take it out of the archive first, or ask someone with access to restore this subtask. |
| `parent-closed` | Reopen the parent “{parent}” first, or ask someone with access to restore this subtask. |

### Change who accepts (`task.set-acceptor`)

Asks another member to accept it; who asked for it stays.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space |
| Feature | `task.acceptance` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `acceptor` | `string (<= 80) \| null` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `unknown-person` | Nobody is known by that name. Choose a member. |

### Set who may change a task (`task.set-permission`)

The whole team, participants only, or only who asked for it. Named editors count only with participants.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; Team space |
| Feature | `task.permission` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `editing` | `enum: team \| participants \| asker` | No | — |
| `add` | `array<string (<= 80)> (<= 100)` | No | — |
| `remove` | `array<string (<= 80)> (<= 100)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `unknown-person` | Nobody is known by that name. Choose a member. |

### Set how a task repeats (`task.set-repeat`)

Make one successor on completion or skip. Use null to stop repeating.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.repeat` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `repeat` | `object \| null` | Yes | Repeat |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | The task is closed; reopen it first |

### Skip this occurrence (`task.skip`)

Cancels this occurrence and makes the next one. The repeat goes on.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.repeat` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `reason` | `string (<= 20000)` | No | The reason, kept in the history |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | The task is closed; reopen it first |
| `not-repeating` | Only a repeating task can skip an occurrence. |

### Split into subtasks (`task.split`)

Makes several subtasks in one step. Only unchecked checklist lines can be moved from the description. Priority, permission and a single assignee are those of the parent unless you say otherwise.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.split` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | Which one |
| `into` | `array<object> (<= 100)` | Yes | The subtasks |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `circle` | The task would wait for itself |
| `closed` | The task is closed; reopen it first |
| `hidden` | A task that only you can see can't be part or prerequisite of one that the team sees |
| `step-changed` | The checklist line is missing or ambiguous |
| `too-deep` | Eight levels at most |
| `unknown-person` | Nobody is known by that name. Choose a member. |
| `untitled` | It needs a title |
| `waiting` | The task still waits |

### Submit for acceptance (`task.submit`)

Says that the work is finished and may be accepted. This is as far as an agent can take it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.acceptance` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `title` | `string (<= 300)` | No | What is to be done |
| `report` | `string (<= 20000)` | No | What was done and how to check it |
| `files` | `array<string> (<= 100)` | No | The results |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `already-submitted` | It already awaits acceptance, so this report wasn't saved. Send it back first, then submit it again. |
| `closed` | The task is closed; reopen it first |

### Use the changes from the note (`task.take-line`)

Confirm the new title or an untick after checking the changed line.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `task.hand-edit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |
| `at` | `string (<= 40)` | Yes | Fingerprint of the line as read |
| `revision` | `string (<= 1600)` | Yes | — |

#### Answer

No output.

### Change a task (`task.update`)

Changes fields, or plans, starts, puts off or sends back. Replacing a description longer than 4,000 characters requires the digest from task.get-description. An agent can't start a task that still waits.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `task.edit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 1000)` | Yes | Which tasks; nothing goes along that isn't named |
| `set` | `object` | No | Only what changes; of lists what is added and removed |
| `attachPaths` | `array<string (<= 1100)> (<= 100)` | No | — |
| `descriptionDigest` | `string (<= 40)` | No | The digest returned by task.get-description; required when replacing a description longer than 4,000 characters |
| `status` | `enum: backlog \| todo \| in-progress` | No | — |
| `reason` | `string (<= 20000)` | No | The reason, kept in the history |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stillRelated` | `array<string> (<= 1000)` | No | These ends still hold the tie |
| `tasks` | `array<key(task)> (<= 2000)` | Yes | The tasks that were written, new ones first |

#### Refusals

| Code | Meaning |
| --- | --- |
| `circle` | The task would wait for itself |
| `closed` | The task is closed; reopen it first |
| `hidden` | A task that only you can see can't be part or prerequisite of one that the team sees |
| `unread` | The description is longer than the preview. Read it whole with task.get-description first and pass back its digest to replace it, or use task.edit-description to add/tick a step or change one passage. |
| `untitled` | It needs a title |
| `waiting` | The task still waits |

### Change a checkbox (`task.update-checkbox`)

Tick or reword one plain checkbox. The Tasks plugin alone handles repetition.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `task.checkbox` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | The lasting key of the note |
| `at` | `string (<= 40)` | Yes | Fingerprint of the line as read |
| `position` | `integer (0..1000000000)` | No | Start of the line in the note |
| `ticked` | `boolean` | No | — |
| `words` | `string (<= 2000)` | No | — |

#### Answer

No output.

### Update the task line (`task.write-line`)

Only write a unique task line whose previous text still matches.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `task.minimal-rewrite` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `line` | `enum: written \| missing-id \| duplicate-id \| changed` | Yes | — |

### Update the readable task page (`task.write-page`)

Update shared tasks and comments between the marks in Orbit-Ob/Tasks.md.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `task.readable-copy` |

#### Input

No input.

#### Answer

No output.

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `task.minimal-rewrite` | Only the line of a task is rewritten | `task.write-line` | Only write a unique task line whose previous text still matches. |
| `task.profile` | The whole task for an agent | `task.get` | Everything about a task in one answer: fields, place, relations, notes, threads and what can be done now. Notes and threads come as keys, to be read with their own operations. |
| `task.query` | List tasks | `task.list` | Finds tasks by words and by any field. |
