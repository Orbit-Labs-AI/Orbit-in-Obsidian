# Sync and backup (`sync`)

English | [简体中文](sync.zh-CN.md) | [Reference index](README.md)

Keeps the devices of one vault in step and says truthfully where each file has arrived.

| Property | Value |
| --- | --- |
| Module | `sync` |
| Needs | `host`, [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 32 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `sync.open` | Show the state of sync | — | `sync.open` | — |
| `sync.pause` | Pause sync | — | — | — |
| `sync.resume` | Resume sync | — | — | — |
| `sync.run` | Sync now | — | `sync.now` | Computer only |

## Settings

### Keep the vault in step through Git (`sync.git`)

On this computer, sends changes to the remote of the vault's Git repository and brings in those of others.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Main |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `true` | This computer sends and receives changes through Git. |
| `false` | This computer doesn't use Git to send or receive changes. |

### Sync method (`sync.method`)

How this device syncs; on a computer, Git also keeps earlier versions.

| Property | Value |
| --- | --- |
| Normal | `obsidian-sync` (Obsidian Sync) |
| Type and limits | `obsidian-sync` (Obsidian Sync), `git` (Git), `both` (Obsidian Sync, Git as backup), `none` (No sync) |
| Who may set it | This device only |
| Level | Main |
| Restarts | Yes |

| Value | Sentence |
| --- | --- |
| `obsidian-sync` (Obsidian Sync) | This device syncs with Obsidian Sync. |
| `git` (Git) | This device syncs with Git. |
| `both` (Obsidian Sync, Git as backup) | This device syncs with Obsidian Sync and backs up with Git. |
| `none` (No sync) | This device doesn't sync with others. |

## Operations

### Choose which version stays (`sync.choose`)

For a file that isn't in step, sends the version here or uses the other one. It applies only to the versions just shown.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; Computer only; uses `transport` |
| Feature | `sync.skipped-files` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | Yes | Path of the file in the vault |
| `version` | `string (<= 200)` | Yes | The version just shown |
| `action` | `enum: send \| take` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `accepted` | `boolean` | Yes | — |

#### Example

```json
{
  "input": {
    "path": "Plan.md",
    "version": "reviewed",
    "action": "send"
  }
}
```

### List the files that aren't in step (`sync.held`)

Lists the files that stay on this device, why, and what can be chosen for each, 100 at a time.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only; uses `transport` |
| Feature | `sync.skipped-files` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `offset` | `integer (>= 0)` | No | How many files to skip |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `total` | `integer (>= 0)` | Yes | — |
| `files` | `array<object> (<= 100)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Send and fetch changes now (`sync.now`)

Brings in what others changed, sends what waits here, and says how it ended.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; Computer only; uses `transport` |
| Feature | `sync.control-commands` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `phase` | `enum (7)` | Yes | — |
| `waiting` | `integer (>= 0)` | Yes | — |
| `held` | `integer (>= 0)` | Yes | — |
| `says` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Show the state of sync (`sync.open`)

Opens the page that shows whether changes are out, which files aren't in step and what can be done.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `surroundings` |
| Feature | `sync.panel` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

### See what is in step (`sync.status`)

Says what keeps this device in step, whether its changes are out, why it stopped and how many things wait for a person; or where one file has arrived.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `sync.delivery-status` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 4000)` | No | Path of the file in the vault |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `by` | `array<enum: git \| obsidian-sync> (<= 2)` | Yes | — |
| `phase` | `enum (7)` | Yes | — |
| `waiting` | `integer (>= 0)` | Yes | — |
| `since` | `date-time \| null` | Yes | — |
| `says` | `object \| null` | Yes | — |
| `cause` | `enum (39) \| null` | Yes | — |
| `file` | `object \| null` | Yes | — |
| `held` | `integer (>= 0)` | Yes | — |
| `asks` | `integer (>= 0)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | There is no such file. |

#### Example

```json
{
  "input": {
    "file": "Plan.md"
  }
}
```
