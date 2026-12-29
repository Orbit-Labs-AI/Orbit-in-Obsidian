# Migration (`transfer`)

English | [简体中文](transfer.zh-CN.md) | [Reference index](README.md)

Check legacy plugins and switch to the new Orbit on reload.

| Property | Value |
| --- | --- |
| Module | `transfer` |
| Needs | [`config`](config.md), `host`, [`store`](store.md) |
| Availability | Always on |
| Platforms | 4 all, 9 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `transfer.open` | Review legacy plugins | — | `transfer.open` | — |

## Operations

### Check a format change (`transfer.check-format`)

Decision format 2 requires a compatible device per person. A store upgrade also requires every recently active device to be compatible.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `transfer.host` |
| Feature | `transfer.decision-format-readiness` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `format` | `enum: decision \| store` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ready` | `boolean` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-ready` | Devices are not ready. Check versions and unreadable files in migration details. |
| `solo` | Personal vaults have no team decision format. |

### Check legacy plugins and sync status (`transfer.inspect`)

List installed legacy plugins and check whether Orbit sync is running.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `transfer.host` |
| Feature | `transfer.plugin-takeover` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `installed` | `array<string (<= 80)> (<= 32)` | Yes | — |
| `carrierRunning` | `boolean` | Yes | — |

### Check device versions and migration readiness (`transfer.list-devices`)

Shows versions and compatibility, who has not moved yet, and team decision settings. Personal vaults check only this device.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `transfer.host` |
| Feature | `transfer.device-readiness` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `devices` | `array<object> (<= 1000)` | Yes | — |
| `waiting` | `array<string (<= 200)> (<= 1000)` | Yes | — |
| `storeWaiting` | `array<string (<= 200)> (<= 1000)` | Yes | — |
| `team` | `object \| null` | Yes | — |
| `problems` | `array<string (<= 4096)> (<= 1000)` | Yes | — |

### List what needs a look (`transfer.list-remarks`)

Old words that could not be read, contradict each other or need a decision, with their place and the reason. An agent sees no private ones, only how many there are.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `transfer.quarantine-unreadable-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `settled` | `boolean` | No | Those that are settled, too |
| `after` | `key(remark)` | No | Which remark |
| `most` | `integer (1..200)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `remarks` | `array<object> (<= 200)` | Yes | — |
| `private` | `integer (0..5000)` | Yes | — |
| `next` | `key(remark) \| null` | Yes | Which remark |

### Review legacy plugins (`transfer.open`)

Opens the legacy plugin takeover status and preview dialog.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `transfer.host` |
| Feature | `transfer.plugin-takeover` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `boolean` | Yes | — |

### Remember imported drafts (`transfer.remember-drafts`)

Keeps import receipts here so deleted drafts do not reappear.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `transfer.plugin-takeover` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `keys` | `array<string (<= 120)> (<= 200)` | Yes | — |
| `report` | `object` | Yes | — |

#### Answer

No output.

### Import old drafts on this device (`transfer.retry`)

Adds only missing drafts for this account, on this device. Nothing is sent or overwritten.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `transfer.old-version`, `transfer.old-device` |
| Feature | `transfer.plugin-takeover` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `things` | `array<object> (<= 50)` | Yes | — |

### Keep the original text for review (`transfer.save-remarks`)

Keeps unreadable or conflicting text and its location on this device without syncing it.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `transfer.quarantine-unreadable-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `batch` | `string (<= 80)` | Yes | — |

#### Answer

No output.

### Save migration progress locally (`transfer.save-run`)

Keeps the start, end and counts so an interrupted import can be checked.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `transfer.import-records` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `store` | `enum: team \| personal \| mixed` | Yes | — |
| `run` | `key(run)` | No | Which run |
| `counts` | `array<object> (<= 100)` | Yes | — |
| `complete` | `boolean` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | Which run |

### Record this device’s version (`transfer.set-device`)

Records the installed Orbit build, supported decision format and previous device ID. Writes only when these change.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; uses `transfer.host` |
| Feature | `transfer.announce-build` |

#### Input

No input.

#### Answer

No output.

### Bring everything over from the old version (`transfer.start`)

Writes the tasks, projects, discussions, decisions, messages and the rest of the old version into this one, with their authors and dates. No old file is changed. After a break press again: it goes on and nothing comes twice.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `transfer.old-version` |
| Feature | `transfer.import-records` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `trial` | `boolean` | No | Only count, write nothing |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run) \| null` | Yes | Which run |
| `whole` | `boolean` | Yes | Everything was read, without a break |
| `counts` | `array<object> (<= 100)` | Yes | — |
| `looks` | `integer (0..5000)` | Yes | How many need a look |

#### Refusals

| Code | Meaning |
| --- | --- |
| `maintainer-first` | A maintainer brings the team’s old records over, once for everybody. |
| `nothing-old` | This vault has no records of an old Orbit. |
| `running` | The move is already going on. |
| `sync-pending` | Files of the old version are still on their way. Try again when they are here. |

### See how the move goes (`transfer.status`)

Shows import progress, counts by kind and issues to check. Old files are never rewritten.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `transfer.old-version` |
| Feature | `transfer.import-records` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `is` | `enum: nothing \| waits \| running \| stopped \| done` | Yes | — |
| `store` | `enum: team \| personal \| mixed \| null` | Yes | — |
| `waits` | `object \| null` | Yes | What it waits for |
| `now` | `object \| null` | Yes | — |
| `first` | `object \| null` | Yes | — |
| `later` | `array<object> (<= 50)` | Yes | Later imports, most recent first |
| `looks` | `integer (0..5000)` | Yes | — |
| `things` | `array<object> (<= 50)` | Yes | — |
| `stays` | `array<object> (<= 100)` | Yes | What stays in its old place, and why |

### Stop bringing things over (`transfer.stop`)

Stops this import. Records already imported are kept; you can resume later.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `transfer.old-version` |
| Feature | `transfer.import-records` |

#### Input

No input.

#### Answer

No output.

### Leave it as it is (`transfer.update-remark`)

It has been looked at and is not shown again. The old file stays as it is.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `transfer.quarantine-unreadable-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `remark` | `key(remark)` | Yes | Which remark |

#### Answer

No output.
