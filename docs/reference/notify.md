# Notifications (`notify`)

English | [简体中文](notify.zh-CN.md) | [Reference index](README.md)

Tells you with a banner of the system what waits for you while you aren’t looking at Obsidian, and each thing only once.

| Property | Value |
| --- | --- |
| Module | `notify` |
| Needs | `events`, [`inbox`](inbox.md) |
| Availability | Can be switched off |
| Platforms | 14 all, 6 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `notify.send-test` | Send a test banner | — | `notify.send-test` | Computer only |

## Settings

### Agent status alerts (`notify.agents`)

Notifies you when an agent completes a request, asks a follow-up question, or waits for your approval.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | When an agent has finished or needs me, tell me. |
| `false` | When an agent has finished or needs me, don't tell me. |

### New comments (`notify.comments`)

Notifies you when a new comment or reply is posted on your notes, tasks, or threads you participate in.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | When there is a new comment, tell me. |
| `false` | When there is a new comment, don't tell me. |

### Decisions and votes (`notify.decisions`)

Notifies you in team workspaces when a team vote awaits your ballot or a decision needs your response.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `true` | When a decision or a vote waits for me, tell me. |
| `false` | When a decision or a vote waits for me, don't tell me. |

### Note edits by others (`notify.edits`)

Notifies you in team workspaces when another member edits a note you authored or follow, grouping rapid consecutive edits by the grouping interval.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `true` | When somebody edits one of my notes, tell me. |
| `false` | When somebody edits one of my notes, don't tell me. |

### Group repeated notifications (`notify.group-minutes`)

After the first banner, repeated updates to the same task or note from the same source stay quiet for 5 to 240 minutes. Comments in a thread always use a 5-minute interval.

| Property | Value |
| --- | --- |
| Normal | `30` |
| Type and limits | `integer (5..240)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `30` | Show at most one banner in 30 minutes for updates to the same task or note from the same source. |

### Mentions (`notify.mentions`)

Notifies you in team workspaces when another member mentions you in a note, comment, or task.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `true` | When somebody mentions me, tell me. |
| `false` | When somebody mentions me, don't tell me. |

### Quiet hours (`notify.quiet-hours`)

Pauses system notification banners during these hours and sends a single summary afterward while all items still arrive in the Inbox as usual.

| Property | Value |
| --- | --- |
| Normal | `none` (None) |
| Type and limits | `none` (None), `night` (From 10 pm to 8 am), `free` (From 7 pm to 9 am and on weekends) |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `none` (None) | Tell me at any time, without quiet hours. |
| `night` (From 10 pm to 8 am) | Don’t disturb me from 10 pm to 8 am. |
| `free` (From 7 pm to 9 am and on weekends) | Don’t disturb me from 7 pm to 9 am and on weekends. |

### Review requests (`notify.reviews`)

Notifies you when someone requests your review on a note or when a note reaches its scheduled review date.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | When a note waits for my review, tell me. |
| `false` | When a note waits for my review, don't tell me. |

### System banners (`notify.system-banners`)

Controls whether this device shows OS notification banners and banner text; for lock-screen privacy, choose “Banners without the text” or “No banners”.

| Property | Value |
| --- | --- |
| Normal | `plain` (Banners without the text) |
| Type and limits | `off` (No banners), `plain` (Banners without the text), `text` (Banners with the text) |
| Who may set it | This device only |
| Level | Main |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `off` (No banners) | For a new notification, this device shows no banner. |
| `plain` (Banners without the text) | For a new notification, this device shows a banner without the text. |
| `text` (Banners with the text) | For a new notification, this device shows a banner with the text. |

### Task updates (`notify.tasks`)

Notifies you when a task is assigned to you or when one of your tasks changes status, due date, or content.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | When one of my tasks changes, tell me. |
| `false` | When one of my tasks changes, don't tell me. |

## Operations

### Check the banners of the system (`notify.check`)

Says whether this device can show banners, and if not, why and what helps.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `notify.banner-test` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum (8)` | Yes | — |
| `says` | `string (<= 500)` | Yes | — |
| `helps` | `string (<= 500)` | No | — |
| `inbox` | `boolean` | Yes | The Inbox is on; without it only the reminders of the day are told |

#### Example

```json
{
  "input": {}
}
```

### Say whether the test banner appeared (`notify.confirm-test`)

The system doesn’t tell Orbit whether a banner really appeared. Only the person knows.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `notify.banner-test` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `seen` | `boolean` | Yes | Whether it was seen |

#### Answer

No output.

### Remember what was told (`notify.keep-told`)

Remembers on this device what has been told. It is noted before the banner is shown, and taken back if the system refuses it.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `notify.receipts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `told` | `array<object> (<= 5000)` | Yes | — |
| `test` | `enum: seen \| sent` | No | — |
| `sources` | `array<string (<= 100)> (<= 100)` | No | Sources that are seen for the first time |
| `refused` | `boolean` | No | The system refused it; false once a banner works again |
| `receipts` | `boolean` | No | — |

#### Answer

No output.

### Open the notification settings of the system (`notify.open-system-settings`)

Opens the page of the system’s settings where Obsidian is allowed to send notifications.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `banners` |
| Feature | `notify.enable-native` |

#### Input

No input.

#### Answer

No output.

### Send a test banner (`notify.send-test`)

Shows a test banner, and asks the system for permission first if it hasn’t been given. Once it works, what couldn’t be shown before is told again.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Computer only; uses `banners` |
| Feature | `notify.banner-test` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum (8)` | Yes | — |

### Followed and muted (`notify.subscribe`)

Follow or mute a note, task, project or decision on this device. Direct requests still arrive.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space |
| Feature | `notify.news` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `item` | `key(task \| decision \| project)` | No | Task, project or decision key. Give either this or a note path. |
| `path` | `string (<= 1000)` | No | Note path in the vault. |
| `mode` | `enum: follow \| mute \| normal` | Yes | Follow and mute are exclusive. Repeat a choice or select normal to restore the default. |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This item cannot be read now. |

### Keep notification choices with moved notes (`notify.track-notes`)

Runs automatically only after a note moves or receives a file key. Keeps the existing choice on this device.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `notify.news` |

#### Input

No input.

#### Answer

No output.

### Withdraw receipts for a refused banner (`notify.withdraw-told`)

When the system refuses a banner, make those matters eligible for another try.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `notify.receipts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `back` | `array<key(matter)> (<= 500)` | Yes | — |

#### Answer

No output.
