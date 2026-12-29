# Tasks (`task`)

English | [简体中文](task.zh-CN.md) | [Reference index](README.md)

Tasks with state, day, subtasks and what they wait for.

| Property | Value |
| --- | --- |
| Module | `task` |
| Needs | [`detail`](detail.md) |
| Availability | Can be switched off |
| Platforms | 52 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `task.new` | New task | — | `detail.open-new` | — |

## Settings

### Due date of a new task (`task.default-due`)

Days ahead used as the default due date when creating a task without one, editable or clearable before creating; 0 sets none, and subtasks get none by themselves.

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

### Create a task (`task.create`)

Makes a task, with its subtasks if you like. Whoever makes it has asked for it; when it comes from a mention, whoever wrote the mention has.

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
| `circle` | The task would wait for itself |
| `closed` | The task is closed; reopen it first |
| `hidden` | A task that only you can see can't be part or prerequisite of one that the team sees |
| `off` | Private storage isn't available yet. Nothing was written. |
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
| `part` | `enum (9)` | No | Go on with this part only |
| `after` | `string (<= 2600)` | No | Goes on from the last answer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |
| `revision` | `string (<= 1600)` | Yes | What was seen; give it back as expect with a change |
| `fields` | `object \| null` | Yes | — |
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

Makes several subtasks in one step. Priority, permission and a single assignee are those of the parent unless you say otherwise.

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
| `off` | Private storage isn't available yet. Nothing was written. |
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

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `task.profile` | The whole task for an agent | `task.get` | Everything about a task in one answer: fields, place, relations, notes, threads and what can be done now. Notes and threads come as keys, to be read with their own operations. |
| `task.query` | List tasks | `task.list` | Finds tasks by words and by any field. |
