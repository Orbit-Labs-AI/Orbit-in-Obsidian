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
| `sync.pause` | Pause sync | — | `sync.pause` | Computer only |
| `sync.resume` | Resume sync | — | `sync.resume` | Computer only |
| `sync.run` | Sync now | — | `sync.now` | Computer only |
| `sync.show-conflicts` | Review sync conflicts | — | `sync.show-conflicts` | — |

## Settings

### Git sync (`sync.git`)

Automatically commit, push and pull changes through Git on this device. Turning this off does not enable Obsidian Sync or turn off a separate live Git backup.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Main |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `true` | Git sync is on for this device. |
| `false` | Git sync is off for this device. |

### Sync method (`sync.method`)

Choose how this device syncs notes and Orbit records. Use Obsidian Sync or Git alone, combine Obsidian Sync with live Git backup on a computer, or work locally without syncing.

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

### Choose sync again on this device (`sync.choose-device`)

Keeps a copy of damaged settings, then leaves sync off or enables Git sync.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; Computer only |
| Feature | `sync.damaged-device-choice` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `enabled` | `boolean` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `enabled` | `boolean` | Yes | — |

### Compare a held incoming change (`sync.compare-held`)

Shows the local copy, the arriving version, the proven author, the rule and the commit of a held incoming change.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only; uses `transport` |
| Feature | `sync.skipped-files` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | Yes | Path of the file in the vault |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | Yes | Path of the file in the vault |
| `version` | `string (<= 200)` | Yes | — |
| `local` | `string (<= 2000000) \| null` | Yes | — |
| `incoming` | `string (<= 2000000) \| null` | Yes | — |
| `base` | `string (<= 2000000) \| null` | Yes | — |
| `binary` | `boolean` | Yes | — |
| `detail` | `object` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | There is no held incoming change at this path. |

### Verify and close the held batch (`sync.end-hold`)

Closes the local batch only if its revision still matches.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `sync.holds` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `token` | `string (<= 120)` | Yes | Batch ID |
| `unfinished` | `boolean` | No | — |

#### Answer

No output.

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

### Hold sync for a batch of changes (`sync.hold`)

Records the operation and waits for the current sync to finish. Release the returned ID when the batch is complete.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `sync.holds` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `operation` | `string (<= 200)` | Yes | — |
| `for` | `object` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `token` | `string (<= 120)` | Yes | Batch ID |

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
| `hold` | `boolean` | No | — |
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
| `hold` | `boolean` | No | — |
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

### Update the editing indicator (`sync.mark-editing`)

Updates the indicator only after a local edit to a shareable note. It never locks the file.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `sync.presence-editing` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | Yes | Path of the file in the vault |

#### Answer

No output.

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
| `apart` | `boolean` | No | — |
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

### Pause sync (`sync.pause`)

Pauses Git sync here. Omit the number of minutes to pause until you resume.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent; Computer only |
| Feature | `sync.control-commands` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `minutes` | `integer (1..10080)` | No | — |

#### Answer

No output.

### See who is editing (`sync.presence`)

Shows sections edited on other devices or by agents in the last three minutes.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `sync.presence-editing` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | Yes | Path of the file in the vault |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `people` | `array<object> (<= 200)` | Yes | — |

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

### Remember the sync choice here (`sync.record-choice`)

Records the version of the settings you reviewed without changing the old file.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `sync.damaged-device-choice` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `version` | `string (<= 128)` | Yes | — |

#### Answer

No output.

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

### Record a batch that holds sync (`sync.record-hold`)

Keeps a local record so this batch can resume after an interruption.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `sync.holds` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `operation` | `string (<= 200)` | Yes | — |
| `for` | `object` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `token` | `string (<= 120)` | Yes | Batch ID |

### Finish a batch of changes (`sync.release`)

Releases only this batch. An unfinished batch continues to hold sync.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `sync.holds` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `token` | `string (<= 120)` | Yes | Batch ID |
| `unfinished` | `boolean` | No | — |

#### Answer

No output.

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

### Resume sync (`sync.resume`)

Resumes Git sync here without releasing unfinished batches.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent; Computer only |
| Feature | `sync.control-commands` |

#### Input

No input.

#### Answer

No output.

### Check that sync has finished (`sync.settle`)

Syncs before an archive, move or deletion and explains what is still waiting.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `sync.settled-check` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `settled` | `boolean` | Yes | — |
| `says` | `object \| null` | Yes | — |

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
| `paused` | `object` | No | — |
| `holds` | `array<object> (<= 128)` | No | — |
| `damaged` | `boolean` | No | — |
| `teamGit` | `object` | No | — |
| `by` | `array<enum: git \| obsidian-sync> (<= 2)` | Yes | — |
| `phase` | `enum (7)` | Yes | — |
| `apart` | `boolean` | No | — |
| `waiting` | `integer (>= 0)` | Yes | — |
| `since` | `date-time \| null` | Yes | — |
| `says` | `object \| null` | Yes | — |
| `cause` | `enum (40) \| null` | Yes | — |
| `file` | `object \| null` | Yes | — |
| `ownCommits` | `object \| null` | Yes | — |
| `held` | `integer (>= 0)` | Yes | — |
| `asks` | `integer (>= 0)` | Yes | — |
| `conflicts` | `integer (>= 0)` | No | — |
| `rightsPending` | `integer (>= 1)` | No | Arriving changes waiting for Orbit to verify the team’s edit rules |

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

### Take the other versions (`sync.take-held`)

Keep each local copy before taking the other version. Applies only to reviewed permission holds. Stop on the first change.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; Computer only; uses `transport` |
| Feature | `sync.skipped-files` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `files` | `array<object> (<= 100)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `done` | `integer (0..100)` | Yes | — |
| `stopped` | `string (<= 4000) \| null` | Yes | Path of the file in the vault |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `sync.conflict-follows-note` | Conflicts follow renamed or moved notes | `sync.read-conflict` | Finds the file under its current name and shows what you can choose now. |
| `sync.exact-commit` | Commit exactly what protection checked | `sync.follow-again`, `sync.keep-branch` | Save your commits on a branch named orbit-kept-… and move the current branch and index to the shared version. No files change. Keep these commits on this branch without asking again. You can still choose Follow again on the sync page. |
| `sync.settled-check` | Verify sync is settled before major actions | `sync.settle` | Syncs before an archive, move or deletion and explains what is still waiting. |
