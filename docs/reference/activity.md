# Activity (`activity`)

English | [简体中文](activity.zh-CN.md) | [Reference index](README.md)

Shows what has happened in the vault, one thing after the other, and marks what is new since your last visit.

| Property | Value |
| --- | --- |
| Module | `activity` |
| Needs | `events` |
| Availability | Can be switched off |
| Platforms | 11 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `activity.open` | Open Activity | — | `activity.open` | — |

## Settings

### Open new activity on start (`activity.open-on-start`)

Opens Activity on this device after startup sync when there is something new since your last visit.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | When this device starts with new activity, open Activity. |
| `false` | When this device starts, don’t open Activity automatically. |

## Operations

### Import from an older store: Earlier task activity (`activity.import-task-changes`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `activity.partial-history` |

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

### Import into this personal vault: Earlier task activity (`activity.import-task-changes-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `activity.partial-history` |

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

### List what has happened (`activity.list`)

Lists what has happened to notes, tasks, comments and decisions, newest first: who, when and what. To see how a text was changed, read the versions of that note with history.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `activity.timeline` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `period` | `enum: fresh \| today \| week \| month \| all` | No | Which time; everything without it |
| `who` | `array<string (<= 170)> (<= 50)` | No | Who did it: me (the person himself), mine (his other devices), agents, others, outside, or an id from who in the answer |
| `what` | `array<string (<= 100)> (<= 50)` | No | Which modules or kinds, such as task, task.finished or document |
| `where` | `string (<= 1000)` | No | A folder, or the key of a project |
| `search` | `string (<= 200)` | No | Words in the title, the place or the name |
| `concerns` | `boolean` | No | Only what concerns the person |
| `own` | `boolean` | No | false leaves out what the person did with his own hands; without it that is listed too |
| `record` | `string (<= 400)` | No | Only this item |
| `since` | `date-time` | No | Only what came after this |
| `before` | `string (<= 400)` | No | next of the last answer, to read on from there |
| `limit` | `integer (1..500)` | No | How many at most, 50 without it |
| `each` | `boolean` | No | Every single one, also where several in a row would make one line |
| `soon` | `boolean` | No | Don't wait for slow sources; they are named in missing |
| `git` | `boolean` | No | Read the commits of Git too, which starts a program: only while somebody looks. Without it true for an agent, false for everybody else |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `lines` | `array<object> (<= 500)` | Yes | — |
| `next` | `string (<= 400) \| null` | Yes | — |
| `who` | `array<object> (<= 1000)` | Yes | Everybody who did something in this time |
| `what` | `array<object> (<= 300)` | Yes | The kinds of things that happened in this time |
| `since` | `date-time \| null` | Yes | Everything after this is here; empty if nothing is missing |
| `partial` | `boolean` | Yes | Some changes haven't reached this device or can't be read |
| `arrived` | `string (<= 1000000)` | Yes | — |
| `missing` | `array<object> (<= 50)` | Yes | Sources that could not be read, so the list is not complete |

#### Example

```json
{
  "input": {
    "period": "today",
    "limit": 20
  }
}
```

### Mark everything as seen (`activity.mark-seen`)

Remembers on this device what has been seen. Only what comes later counts as new.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `activity.visit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `arrived` | `string (<= 1000000)` | Yes | The position that activity.list gave |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-looked` | Only what the person has looked at themselves counts as seen |

### Note which notes have changed (`activity.note-changes`)

Notes on this device, day by day, which notes have changed and where the change came from. It keeps no text, and only the last 120 days on which Obsidian was open, with no more than 10,000 entries in all.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `activity.personal-log` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `changes` | `array<object> (<= 5000)` | Yes | — |
| `noted` | `date-time` | Yes | Everything up to this moment is noted |
| `began` | `date-time` | No | When a record from before is brought over: where it begins |

#### Answer

No output.

### Open Activity (`activity.open`)

Opens Activity, for a time, a person, a kind or a place if you like, for this visit only.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `activity.timeline` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `period` | `enum: fresh \| today \| week \| month \| all` | No | Which time; everything without it |
| `who` | `array<string (<= 170)> (<= 50)` | No | Who did it: me (the person himself), mine (his other devices), agents, others, outside, or an id from who in the answer |
| `what` | `array<string (<= 100)> (<= 50)` | No | Which modules or kinds, such as task, task.finished or document |
| `where` | `string (<= 1000)` | No | A folder, or the key of a project |
| `search` | `string (<= 200)` | No | Words in the title, the place or the name |
| `concerns` | `boolean` | No | Only what concerns the person |
| `own` | `boolean` | No | false leaves out what the person did with his own hands; without it that is listed too |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "period": "fresh"
  },
  "output": {
    "shown": "here"
  }
}
```

### Import this device’s note activity (`activity.take-over`)

Read this device’s Personal change log, keeping original dates, current activity and the source file.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; uses `transfer.old-device` |
| Feature | `activity.personal-log` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `taken` | `integer (0..1000000)` | Yes | — |
| `left` | `array<object> (<= 500)` | Yes | — |
