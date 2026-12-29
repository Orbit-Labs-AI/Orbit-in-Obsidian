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

## Operations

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
| `who` | `array<string (<= 170)> (<= 50)` | No | Who did it: me, agents, others, outside, or an id from who in the answer |
| `what` | `array<string (<= 100)> (<= 50)` | No | Which modules or kinds, such as task, task.finished or document |
| `where` | `string (<= 1000)` | No | A folder, or the key of a project |
| `search` | `string (<= 200)` | No | Words in the title, the place or the name |
| `concerns` | `boolean` | No | Only what concerns the person |
| `record` | `string (<= 400)` | No | Only this item |
| `since` | `date-time` | No | Only what came after this |
| `before` | `string (<= 400)` | No | next of the last answer, to read on from there |
| `limit` | `integer (1..500)` | No | How many at most, 50 without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `lines` | `array<object> (<= 500)` | Yes | — |
| `next` | `string (<= 400) \| null` | Yes | — |
| `who` | `array<object> (<= 1000)` | Yes | Everybody who did something in this time |
| `what` | `array<object> (<= 300)` | Yes | The kinds of things that happened in this time |
| `since` | `date-time \| null` | Yes | Everything after this is here; empty if nothing is missing |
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
| `who` | `array<string (<= 170)> (<= 50)` | No | Who did it: me, agents, others, outside, or an id from who in the answer |
| `what` | `array<string (<= 100)> (<= 50)` | No | Which modules or kinds, such as task, task.finished or document |
| `where` | `string (<= 1000)` | No | A folder, or the key of a project |
| `search` | `string (<= 200)` | No | Words in the title, the place or the name |
| `concerns` | `boolean` | No | Only what concerns the person |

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
