# Sync and backup (`sync`)

English | [简体中文](sync.zh-CN.md) | [Reference index](README.md)

Keeps the devices of one vault in step and says truthfully where each file has arrived.

| Property | Value |
| --- | --- |
| Module | `sync` |
| Needs | [`docmodel`](docmodel.md) |
| Availability | Can be switched off |
| Platforms | 21 all, 11 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `sync.open` | Show the state of sync | — | `sync.open` | — |
| `sync.pause` | Pause sync | — | — | — |
| `sync.resume` | Resume sync | — | — | — |
| `sync.run` | Sync now | — | `sync.now` | Computer only |
| `sync.show-conflicts` | Review sync conflicts | — | `sync.show-conflicts` | — |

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

### Follow again (`sync.follow-again`)

Save your commits on a branch named orbit-kept-… and move the current branch and index to the shared version. No files change.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; Computer only; uses `transport` |
| Feature | `sync.exact-commit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `head` | `string (<= 64)` | Yes | The local commit just shown |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `accepted` | `boolean` | Yes | — |

#### Example

```json
{
  "input": {
    "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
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

### Import from an older store: Conflicting versions (`sync.import-conflicts`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `sync.conflict-records` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Import into this personal vault: Conflicting versions (`sync.import-conflicts-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `sync.conflict-records` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Keep my branch (`sync.keep-branch`)

Keep these commits on this branch without asking again. You can still choose Follow again on the sync page.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; Computer only; uses `transport` |
| Feature | `sync.exact-commit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `head` | `string (<= 64)` | Yes | The local commit just shown |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `accepted` | `boolean` | Yes | — |

#### Example

```json
{
  "input": {
    "head": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

### Remember where a choice stopped (`sync.keep-conflict-receipt`)

Keeps the pending write on this device so a retry cannot apply it twice.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `sync.conflict-safe-choice` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `conflict` | `key(conflict \| local-conflict)` | Yes | Conflict from sync.list-conflicts |
| `step` | `enum: prepared \| saved` | Yes | — |

#### Answer

No output.

#### Example

```json
{
  "input": {
    "conflict": "local-conflict:draft",
    "step": "prepared"
  }
}
```

### List unresolved conflicts (`sync.list-conflicts`)

Lists the versions you can review, optionally for one file.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `sync.conflict-records` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | No | Path in the vault |
| `offset` | `integer (>= 0)` | No | How many to skip |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 200)` | Yes | — |
| `total` | `integer (>= 0)` | Yes | — |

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

### Compare two versions (`sync.read-conflict`)

Finds the file under its current name and shows what you can choose now.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `sync.conflict-follows-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `conflict` | `key(conflict \| local-conflict)` | Yes | Conflict from sync.list-conflicts |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `object` | Yes | — |
| `issue` | `object` | Yes | — |
| `current` | `string (<= 20480) \| null` | Yes | — |
| `picks` | `array<object> (<= 200)` | Yes | — |
| `review` | `string (<= 256) \| null` | Yes | Review token from sync.read-conflict, for these exact versions |
| `allowed` | `array<enum: first \| second \| both \| current> (<= 4)` | Yes | — |
| `reason` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "conflict": "conflict:plan"
  }
}
```

### Keep both versions or their reviewed choice (`sync.record-conflict`)

Records only a pending comparison or a confirmed save from this device.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `sync.conflict-records` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `conflict` | `key(conflict)` | Yes | Shared conflict |
| `step` | `enum: open \| choose` | Yes | — |

#### Answer

No output.

#### Example

```json
{
  "input": {
    "conflict": "conflict:plan",
    "step": "open"
  }
}
```

### Resolve a file conflict (`sync.resolve-conflict`)

Changes only the reviewed part. Records the choice even when the file stays the same.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation |
| Feature | `sync.conflict-safe-choice` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `conflict` | `key(conflict \| local-conflict)` | Yes | Conflict from sync.list-conflicts |
| `review` | `string (<= 256)` | Yes | Review token from sync.read-conflict, for these exact versions |
| `take` | `enum: first \| second \| both \| current` | Yes | One of the choices offered after review |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `conflict` | `key(conflict \| local-conflict)` | Yes | Conflict from sync.list-conflicts |
| `changed` | `boolean` | Yes | — |
| `state` | `enum: chosen \| competing` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | Finish editing this file and try again. |
| `denied` | You cannot change this file. Both versions are kept. |
| `full` | There is no room to keep the earlier version. Free some space and try again. |
| `stale` | This passage changed. Compare it again before choosing. |
| `waiting` | The other version has not arrived yet. Keep both files until it does. |

#### Example

```json
{
  "input": {
    "conflict": "conflict:plan",
    "review": "reviewed",
    "take": "first"
  }
}
```

### Review sync conflicts (`sync.show-conflicts`)

Opens the comparison for one conflict, one file or all waiting files.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `sync.conflict-card` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | No | Path in the vault |
| `conflict` | `key(conflict \| local-conflict)` | No | Conflict from sync.list-conflicts |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: dialog \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "path": "Plan.md"
  }
}
```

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
| `cause` | `enum (40) \| null` | Yes | — |
| `file` | `object \| null` | Yes | — |
| `ownCommits` | `object \| null` | Yes | — |
| `held` | `integer (>= 0)` | Yes | — |
| `asks` | `integer (>= 0)` | Yes | — |
| `conflicts` | `integer (>= 0)` | No | — |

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

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `sync.conflict-follows-note` | Conflicts follow renamed or moved notes | `sync.read-conflict` | Finds the file under its current name and shows what you can choose now. |
| `sync.exact-commit` | Commit exactly what protection checked | `sync.follow-again`, `sync.keep-branch` | Save your commits on a branch named orbit-kept-… and move the current branch and index to the shared version. No files change. Keep these commits on this branch without asking again. You can still choose Follow again on the sync page. |
