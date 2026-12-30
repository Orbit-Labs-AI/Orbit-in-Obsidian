# Inbox (`inbox`)

English | [简体中文](inbox.zh-CN.md) | [Reference index](README.md)

Lists what waits for you, and remembers what you have read, put away, or snoozed.

| Property | Value |
| --- | --- |
| Module | `inbox` |
| Needs | [`identity`](identity.md), [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 33 all |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `inbox.mark-read` | Mark everything in the inbox as read | — | — | — |
| `inbox.open` | Open the inbox | — | `inbox.open` | — |

## Operations

### Count inbox by category (`inbox.count-panels`)

Counts waiting and unread inbox entries across tasks, decisions, reviews, mentions, threads, and messages using the same rule as the board.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `inbox.board-counts` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `object` | Yes | — |
| `decision` | `object` | Yes | — |
| `review` | `object` | Yes | — |
| `mentions` | `object` | Yes | — |
| `discussions` | `object` | Yes | — |
| `notices` | `object` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Count what waits (`inbox.count-waiting`)

Counts every entry that waits in the Inbox now; put-away, snoozed, finished and unseen entries count nowhere. The ribbon, the Inbox and the board button all use this number.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `inbox.badge` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `count` | `integer (0..10000000)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### List what waits (`inbox.list`)

Lists what waits for the person. Put-away and snoozed entries are listed separately.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `inbox.agent-list` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `mentions` | `boolean` | No | Only mentions and decisions awaiting action |
| `includeAll` | `boolean` | No | Also show broadcasts in Mentions |
| `of` | `enum: waiting \| progress \| away` | No | Without it: what waits now |
| `search` | `string (<= 200)` | No | Words in the title, the line, the place or the name |
| `limit` | `integer (1..10000)` | No | How many at most |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 10000)` | Yes | — |
| `all` | `integer (0..10000000)` | Yes | How many there are in all |
| `counts` | `object` | Yes | — |
| `missing` | `array<object> (<= 50)` | Yes | Sources that could not be read, so the list is not complete |
| `settled` | `array<object> (<= 100)` | No | — |

#### Example

```json
{
  "input": {
    "limit": 20
  }
}
```

### Open the inbox (`inbox.open`)

Opens the inbox in the right sidebar.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `inbox.open` |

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

### Post a local agent completion report (`inbox.report`)

Posts a deduplicated local completion summary with linked notes and tasks to the inbox without requiring a team roster.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `inbox.agent-report` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `summary` | `string (<= 200)` | Yes | Short summary of what was finished |
| `paths` | `array<string (<= 1024)> (<= 20)` | No | Related note paths |
| `tasks` | `array<string (<= 256)> (<= 20)` | No | Related task keys |
| `key` | `string (<= 200)` | No | Optional deduplication key |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `report` | `key(report)` | Yes | — |
| `status` | `enum: created \| duplicate` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Write a summary for the report |

#### Example

```json
{
  "input": {
    "summary": "Updated harbour fee table",
    "paths": [
      "Harbour guide.md"
    ]
  }
}
```

### The hour has come (`inbox.ring`)

Reads the inbox of this device again when a snoozed entry is due or a new day begins.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `inbox.snooze` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `at` | `date-time` | Yes | The hour that has come |

#### Answer

No output.

### Save cached inbox view (`inbox.save-snapshot`)

Keeps the last inbox list on this device so reopening shows it immediately while fresh data loads.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `inbox.cached-view` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `enum: waiting \| progress \| away` | Yes | — |
| `entries` | `array<object> (<= 100)` | Yes | — |
| `all` | `integer (0..10000000)` | Yes | — |
| `counts` | `object` | Yes | — |
| `settled` | `array<object> (<= 100)` | No | — |

#### Answer

No output.

### Remove erased records from completion reports (`inbox.scrub-reports`)

Removes local agent completion reports that reference permanently erased records.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `inbox.agent-report` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reports` | `array<key(report)> (<= 10000)` | Yes | — |
| `targets` | `array<object> (<= 500)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scrubbed` | `integer (0..10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself removes completion reports. |

### Remove erased records from cached inbox views (`inbox.scrub-snapshots`)

Removes erased records from cached inbox views on this device and keeps counts and totals consistent.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `inbox.cached-view` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `snapshots` | `array<key(snapshot)> (<= 10000)` | Yes | — |
| `targets` | `array<object> (<= 500)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scrubbed` | `integer (0..10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself cleans cached inbox views. |

### Take over the marks of the old inbox (`inbox.take-over`)

At the switch of this device, reads the read, put away, and snoozed marks of the old version once and writes them only for the entries that exist now. The old files stay as they are, and what could not be read is named.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `transfer.old-version`, `transfer.old-device` |
| Feature | `inbox.reminder-import` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `taken` | `integer (0..1000000)` | Yes | — |
| `left` | `array<object> (<= 500)` | Yes | — |

### Sort the inbox (`inbox.update`)

Marks entries as read or unread, puts them away or back, or snoozes them. The matter itself stays as it is, and a new round shows it again. What an agent has read is kept apart from what the person has read.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `inbox.todo-read` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 500)` | Yes | Which entries |
| `set` | `object` | Yes | — |
| `private` | `boolean` | No | Require private storage. Private entries always use it. |
| `ifUnmarked` | `boolean` | No | Write only if none of the entries have a mark |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The inbox changed. Refresh it and try again. |
| `private` | Mark private and shared entries separately. |
| `wrong-time` | Entries can be snoozed for up to 30 days |

#### Example

```json
{
  "input": {
    "entries": [
      {
        "entry": "accept/task:it12bhwxblp5xmmv",
        "round": "1"
      }
    ],
    "set": {
      "read": true
    }
  }
}
```
