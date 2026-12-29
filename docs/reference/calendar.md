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
| `calendar.open` | Open the calendar | — | — | — |
| `calendar.open-reminders` | Open my reminders | — | — | — |

## Settings

### Chinese holidays (`calendar.holidays`)

Marks days off and the weekends that are worked instead.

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

### A task is due (`calendar.reminders`)

Reminds once a day from three days before, until it is dealt with.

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

### My reminders (`calendar.reminders-in`)

Dealt with in the Inbox, or counted in the status bar and dealt with in a dialog.

| Property | Value |
| --- | --- |
| Normal | `inbox` (Inbox) |
| Type and limits | `inbox` (Inbox), `dialog` (Status bar and a dialog) |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `inbox` (Inbox) | My reminders stand in the inbox. |
| `dialog` (Status bar and a dialog) | My reminders stand in the status bar and a dialog. |

## Operations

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
