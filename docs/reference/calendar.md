# Calendar and reminders (`calendar`)

English | [简体中文](calendar.zh-CN.md) | [Reference index](README.md)

Puts what has a date on its day, and reminds you in time.

| Property | Value |
| --- | --- |
| Module | `calendar` |
| Needs | [`identity`](identity.md), [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 11 all, 2 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `calendar.export` | Save the calendar as an .ics file | — | `calendar.export` | — |
| `calendar.open` | Open the calendar | — | `calendar.open` | — |
| `calendar.open-reminders` | Open my reminders | — | `calendar.open-reminders` | — |

## Settings

### Chinese holidays (`calendar.holidays`)

Marks Chinese public holidays and adjusted workdays in the calendar view. Affects display only and does not alter any tasks or schedules.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | The calendar marks Chinese holidays and the days worked instead. |
| `false` | The calendar doesn't mark Chinese holidays. |

### Reminder count in the status bar (`calendar.reminder-count`)

Shows the number of unread reminders in the desktop status bar, where you can select it to open the Inbox.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Show the reminder count in the status bar. |
| `false` | Hide the reminder count in the status bar. |

### Task due reminders (`calendar.reminders`)

Sends daily reminders starting three days before a task's due date until the task is completed, canceled, or rescheduled.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | When a task is due, tell me. |
| `false` | When a task is due, don't tell me. |

## Operations

### Remember today's notification (`calendar.announce`)

Prevents a second notification on this device today.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `calendar.reminders` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `first` | `boolean` | Yes | — |

### Save the calendar as an .ics file (`calendar.export`)

Saves tasks and decisions with a date from 30 days ago on as an .ics file: all, only mine or one project. Private items are never included, and the answer says how many stayed out.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `calendar.file` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: all \| mine \| project` | Yes | What to include |
| `project` | `key(project)` | No | Only this project (required when scope is project) |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `saved` | `boolean` | Yes | Whether a file was written; false when Save as was cancelled |
| `place` | `enum: disk \| vault` | Yes | Where the file was saved |
| `path` | `string (<= 4000) \| null` | Yes | Saved file path, or null if cancelled |
| `count` | `integer (0..10000)` | Yes | Number of dated items written |
| `excluded` | `integer (0..10000)` | Yes | Number of private items left out |
| `missing` | `array<object> (<= 50)` | Yes | Sources that could not be read, so the list is not complete |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-destination` | This device cannot save a calendar file. |
| `no-project` | Choose a project. |
| `not-written` | Could not save the calendar file. Try again. |

#### Example

```json
{
  "input": {
    "scope": "all"
  }
}
```

### List what has a date (`calendar.list`)

Lists tasks and decisions with a date between two days. When today lies between them, what is still open from before is listed too.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `calendar.agent-list` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `from` | `date` | Yes | The first day |
| `to` | `date` | Yes | The last day |
| `mine` | `boolean` | No | Only what is up to the person |
| `project` | `key(project)` | No | Only those of this project |
| `undated` | `boolean` | No | Open tasks without a date as well, 200 at most |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `today` | `date` | Yes | Today on this device |
| `entries` | `array<object> (<= 10000)` | Yes | — |
| `all` | `integer (0..10000000)` | Yes | How many there are in all |
| `missing` | `array<object> (<= 50)` | Yes | Sources that could not be read, so the list is not complete |

#### Refusals

| Code | Meaning |
| --- | --- |
| `span` | The last day can't come before the first, and 400 days are listed at most. |

#### Example

```json
{
  "input": {
    "from": "2026-12-28",
    "to": "2027-01-03",
    "mine": true
  }
}
```

### List my reminders (`calendar.list-reminders`)

Lists what is up to the person: overdue first, then today and the next three days. Everything else that waits is in inbox.list.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `calendar.due` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `day` | `date` | No | As it would be on this day; today without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `day` | `date` | Yes | — |
| `reminders` | `array<object> (<= 10000)` | Yes | — |
| `counts` | `object` | Yes | — |
| `unread` | `integer (0..10000)` | Yes | Those that have not been read today |
| `missing` | `array<object> (<= 50)` | Yes | Sources that could not be read, so the list is not complete |

#### Example

```json
{
  "input": {}
}
```

### Mark reminders as read (`calendar.mark-read`)

Says no more about these today, on all devices of the person. The items stay as they are, and what is still open reminds again tomorrow.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `calendar.acknowledge` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reminders` | `array<string (<= 80)> (<= 10000)` | Yes | Which reminders |

#### Answer

No output.

### Open the calendar (`calendar.open`)

Opens the calendar, at a day, as a month or a week and for one project if you like, for this visit only.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `calendar.page` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `day` | `date` | No | The day that is seen first |
| `mode` | `enum: month \| week` | No | A month or a week |
| `mine` | `boolean` | No | Only what is up to the person |
| `project` | `key(project)` | No | Only this project |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "day": "2026-12-31",
    "mode": "week"
  },
  "output": {
    "shown": "here"
  }
}
```

### Open my reminders (`calendar.open-reminders`)

Opens the Inbox with dated items first, or today in the Calendar if the Inbox is off.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `calendar.dialog` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {},
  "output": {
    "shown": "here"
  }
}
```
