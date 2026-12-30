# Board (`board`)

English | [简体中文](board.zh-CN.md) | [Reference index](README.md)

Tasks as Today, list, table and columns.

| Property | Value |
| --- | --- |
| Module | `board` |
| Needs | [`detail`](detail.md), [`task`](task.md) |
| Availability | Can be switched off |
| Platforms | 36 all, 5 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `board.open` | Open the board | — | `board.open` | — |
| `board.open-about-note` | Tasks about this note | — | `board.open` | A note is open |
| `board.refresh` | Fetch now | — | `board.refresh` | — |

## Operations

### Copy a link to the view (`board.copy-link`)

Returns a view link and copies it to the clipboard for a person. Links to unsaved views include the layout and only filters that can be shared.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `clipboard` |
| Feature | `board.visit-view` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `string (<= 40)` | No | What is shown: task, decision or review; tasks without it |
| `start` | `string (<= 200)` | No | The key of a saved view, or one that is always there: today, all, mine, agents |
| `view` | `object` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `link` | `string (<= 100000)` | Yes | The link to the view |

### Create board note (`board.create-member-note`)

Creates a note with a link to a team member’s board and up to 50 open shared tasks. It excludes private tasks and never overwrites a note.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; Team space; uses `files` |
| Feature | `board.visit-view` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `person` | `string (<= 80)` | Yes | Member identity |
| `name` | `string (<= 120)` | No | Display name |
| `folder` | `string (<= 400)` | No | Target folder |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | — |
| `link` | `string (<= 100000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | Specify a member |
| `not-written` | Could not write the member board note; check the folder and try again |
| `team-only` | Member board notes are only available in a team workspace |

### Save a view (`board.create-view`)

Keeps layout, filters, groups and order under a name.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `board.shared-views` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string (<= 100)` | Yes | The name of the view |
| `of` | `string (<= 40)` | No | — |
| `view` | `object` | Yes | — |
| `shared` | `boolean` | No | Show it to everybody in the team |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `view` | `key(view)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-kind` | No module that shows it is on |
| `not-shared` | A personal workspace has no shared team views |
| `private` | This view names something that only you can see, so it can’t be shared; take out that filter, or keep the view for yourself |
| `taken` | A view has this name already |
| `today` | Today is a page of its own and can't be saved as a view; use list, table or columns |
| `unnamed` | It needs a name |

#### Example

```json
{
  "input": {
    "name": "To the printer",
    "view": {
      "layout": "list",
      "filters": {
        "project": [
          "project:guide"
        ],
        "status": [
          "todo",
          "in-progress"
        ]
      },
      "group": "assignees"
    }
  }
}
```

### Delete a personal view (`board.delete-own-view`)

In a team, deletes a personal view that is kept on this device only.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `board.shared-views` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `view` | `key(view)` | Yes | Which view |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `view` | `key(view)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This view can't be found |
| `not-yours` | You cannot delete this view |

### Delete a view (`board.delete-view`)

Deletes this way of looking; the tasks in it stay.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `board.shared-views` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `view` | `key(view)` | Yes | Which view |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `view` | `key(view)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This view can't be found |
| `not-yours` | You cannot delete this view |

### Import from an older store: Views (`board.import-views`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `board.shared-views` |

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

### Import into this personal vault: Views (`board.import-views-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `board.shared-views` |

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

### Read the board (`board.list`)

The groups, items and counts of a view, exactly as a person sees them.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `board.list` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `string (<= 40)` | No | What is shown: task, decision or review; tasks without it |
| `start` | `string (<= 200)` | No | The key of a saved view, or one that is always there: today, all, mine, agents |
| `view` | `object` | No | — |
| `shared` | `boolean` | No | Shared records only, excluding private tasks and projects |
| `limit` | `integer (1..500)` | No | At most so many items; heads and counts are always whole |
| `after` | `string (<= 2600)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rows` | `array<object> (<= 5000)` | Yes | — |
| `count` | `integer (0..1000000)` | Yes | — |
| `all` | `integer (0..1000000)` | Yes | — |
| `done` | `integer (0..1000000)` | Yes | — |
| `sums` | `record<string, number>` | Yes | — |
| `hidden` | `object` | Yes | — |
| `issues` | `array<object> (<= 100)` | Yes | — |
| `more` | `string (<= 2600) \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-kind` | No module that shows it is on |
| `no-place` | The last item of the page before is gone; read from the beginning |
| `no-view` | This view can't be found |

#### Example

```json
{
  "input": {
    "of": "task",
    "view": {
      "filters": {
        "ready": [
          true
        ]
      },
      "group": "project"
    },
    "limit": 20
  }
}
```

### List the views (`board.list-views`)

Those that are always there, one's own and those of the team.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `board.shared-views` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `string (<= 40)` | No | What is shown: task, decision or review; tasks without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `views` | `array<object> (<= 500)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Move a card (`board.move-card`)

Puts a task into another column or place, or below another task: one act, one step to undo.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `board.drag-groups` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | Which task |
| `to` | `object` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `archived` | It is archived; take it out of the archive first |
| `no-change` | It is here already |
| `person-only` | Moving a card to Done finishes or accepts the task and can only be done by a person. |

### Open the board (`board.open`)

Opens the board, with a view or filters if you like, for this visit only.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `board.open` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `string (<= 40)` | No | What is shown: task, decision or review; tasks without it |
| `start` | `string (<= 200)` | No | The key of a saved view, or one that is always there: today, all, mine, agents |
| `view` | `object` | No | How it looks this time |
| `person` | `string (<= 80)` | No | Only the tasks of this person |
| `path` | `string (<= 1100)` | No | Only the tasks about this note, or about the notes of this folder, by its path in the vault |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-kind` | No module that shows it is on |
| `no-note` | There is no such note or folder here |
| `no-view` | This view can't be found |

#### Example

```json
{
  "input": {
    "view": {
      "layout": "list",
      "filters": {
        "overdue": [
          true
        ]
      }
    }
  },
  "output": {
    "shown": "here"
  }
}
```

### Fetch now (`board.refresh`)

Syncs once, then rereads the records and notes on this device and updates the board. When sync is off or this device is offline, only local records and notes are reread without syncing.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `board.refresh` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `refreshed` | `boolean` | Yes | — |
| `at` | `number (>= 0)` | Yes | — |

### Remember how the board looks (`board.update-look`)

Remembers on this device which view was open and what isn't saved yet.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `board.device-view` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `start` | `string (<= 200)` | No | The view that the changes belong to; without one the board itself |
| `opened` | `string (<= 200) \| null` | No | — |
| `changed` | `object \| null` | No | How it looks now |
| `base` | `object \| null` | No | — |

#### Answer

No output.

### Change a view (`board.update-view`)

Renames it, or keeps how it looks now. Only what changes; clear and drop take things out.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `board.shared-views` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `view` | `key(view)` | Yes | Which view |
| `name` | `string (<= 100)` | No | The name of the view |
| `set` | `object` | No | — |
| `clear` | `array<enum (13)> (<= 20)` | No | Fields to clear back to unset |
| `drop` | `array<string (<= 60)> (<= 40)` | No | Filters that are taken out |
| `first` | `boolean` | No | Whoever hasn't chosen yet begins with it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `view` | `key(view)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `maintainers-only` | A maintainer decides which view the team sees first, and there is none yet |
| `missing` | This view can't be found |
| `not-yours` | You cannot change this view; save a copy of your own instead |
| `private` | This view names something that only you can see, so it can’t be shared; take out that filter, or keep the view for yourself |
| `taken` | A view has this name already |
| `today` | Today is a page of its own and can't be saved as a view; use list, table or columns |
| `unnamed` | It needs a name |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `board.list` | Read the board | `board.list` | The groups, items and counts of a view, exactly as a person sees them. |
| `board.visit-view` | A visit to a view | `board.copy-link`, `board.create-member-note` | Returns a view link and copies it to the clipboard for a person. Links to unsaved views include the layout and only filters that can be shared. Creates a note with a link to a team member’s board and up to 50 open shared tasks. It excludes private tasks and never overwrites a note. |
