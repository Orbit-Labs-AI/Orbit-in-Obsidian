# Notifications (`notify`)

English | [简体中文](notify.zh-CN.md) | [Reference index](README.md)

Decides whether, when and why somebody is disturbed.

| Property | Value |
| --- | --- |
| Module | `notify` |
| Needs | `events`, [`inbox`](inbox.md) |
| Availability | — |
| Platforms | — |

## Settings

### An agent is done or needs me (`notify.agents`)

An agent finishes a request, asks something back or waits for approval.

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

### There is a new comment (`notify.comments`)

A new comment on my notes and tasks or in a talk I take part in.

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

### A decision or vote waits for me (`notify.decisions`)

A vote needs my ballot, or a decision my answer.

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

### Somebody edits one of my notes (`notify.edits`)

A note that I wrote or follow is edited by somebody else.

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

### Group repeated alerts for (`notify.group-minutes`)

Combine repeated updates by the same member on one note within this many minutes into one alert.

| Property | Value |
| --- | --- |
| Normal | `30` minutes |
| Type and limits | `integer (5..240), step 5` minutes |
| Who may set it | Person (all devices) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `30` | Several edits of one note within 30 minutes make one notification. |

### Somebody mentions me (`notify.mentions`)

Somebody wrote my name in a note, a comment or a task.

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

### A note waits for my review (`notify.reviews`)

Somebody asked me for a review, or a note has reached the review date I set.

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

The system shows banners, and others may see them on a locked screen.

| Property | Value |
| --- | --- |
| Normal | `plain` (Banners without the text) |
| Type and limits | `off` (No banners), `plain` (Banners without the text), `text` (Banners with the text) |
| Who may set it | This device only |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `off` (No banners) | For a new notification, this device shows no banner. |
| `plain` (Banners without the text) | For a new notification, this device shows a banner without the text. |
| `text` (Banners with the text) | For a new notification, this device shows a banner with the text. |

### One of my tasks changes (`notify.tasks`)

A task is given to me, or one of mine gets another date, state or text.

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
