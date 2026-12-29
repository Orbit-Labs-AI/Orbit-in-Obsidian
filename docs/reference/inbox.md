# Inbox (`inbox`)

English | [简体中文](inbox.zh-CN.md) | [Reference index](README.md)

Lists what waits for you, and remembers what you have read, put away or put off.

| Property | Value |
| --- | --- |
| Module | `inbox` |
| Needs | [`identity`](identity.md), [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 33 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `inbox.mark-read` | Mark everything in the inbox as read | — | — | — |
| `inbox.open` | Open the inbox | — | `inbox.open` | — |

## Operations

### Count inbox by category (`inbox.count-panels`)

Counts waiting and unread inbox entries across tasks, decisions, reviews, mentions, discussions and notices using the same rule as the board.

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

Counts what goes away when the person acts. Tasks that are due soon stand on the board and are not counted.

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

Lists what waits for the person. What was put away or put off is a list of its own.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `inbox.agent-list` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `enum: waiting \| away` | No | Without it: what waits now |
| `search` | `string (<= 200)` | No | Words in the title, the line, the place or the name |
| `limit` | `integer (1..10000)` | No | How many at most |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 10000)` | Yes | — |
| `all` | `integer (0..10000000)` | Yes | How many there are in all |
| `counts` | `object` | Yes | — |
| `missing` | `array<object> (<= 50)` | Yes | Sources that could not be read, so the list is not complete |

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

### The hour has come (`inbox.ring`)

Reads the inbox of this device again when a put off entry is due or a new day begins.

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
| `of` | `enum: waiting \| away` | Yes | — |
| `entries` | `array<object> (<= 100)` | Yes | — |
| `all` | `integer (0..10000000)` | Yes | — |
| `counts` | `object` | Yes | — |

#### Answer

No output.

### Sort the inbox (`inbox.update`)

Marks entries as read or unread, puts them away, back or off. The matter itself stays as it is, and a new round shows it again. What an agent has read is kept apart from what the person has read.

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
| `private` | `boolean` | No | Keep marks for private entries in the private log |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `wrong-time` | It can be put off for up to 30 days |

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
