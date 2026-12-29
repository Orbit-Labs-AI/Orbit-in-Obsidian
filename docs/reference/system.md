# Diagnostics and maintenance (`system`)

English | [简体中文](system.zh-CN.md) | [Reference index](README.md)

Explains what needs attention and what you can do.

| Property | Value |
| --- | --- |
| Module | `system` |
| Needs | [`runtime`](runtime.md), [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 12 all, 19 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `system.clean-device` | Rebuild device caches | — | `system.clean-device` | — |
| `system.open-guide` | Open the guide | — | `system.open-guide` | — |

## Settings

### Guide note (`system.guide-note`)

Vault note containing your team's custom guide, linked directly from Orbit's built-in guide. Leave blank to show the built-in guide only.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 512)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `""` | The team has no guide of its own, only the built-in one. |
| Text | The team's own guide is …. |

### Module guides on first entry (`system.module-guides`)

The first time each module opens, a floating card points step by step to its main buttons and controls. The modules already seen are recorded on this device; you can replay a module guide from the guide at any time, or reset the records for all module guides.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | On this device, the first time a module opens, show its guide automatically. |
| `false` | On this device, opening a module does not show its guide automatically. |

## Operations

### Check for updates (`system.check-build`)

Check local files against metadata and checksums from official Orbit releases only.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `system.builds`, `net` |
| Feature | `system.verified-build-delivery` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `phase` | `enum (11)` | Yes | Update status |
| `version` | `string (<= 40)` | No | — |
| `reason` | `enum: work \| draft \| export \| answer \| tour \| recording` | No | — |

#### Example

```json
{
  "input": {}
}
```

### Rebuild device caches (`system.clean-device`)

Rebuild local indexes from records. Keep notes, drafts, settings and unsynced changes.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `system.device-indexes` |
| Feature | `system.clean-device-and-rebuild` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `read` | `integer (>= 0)` | Yes | — |
| `ms` | `integer (>= 0)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `failed` | Could not rebuild indexes. Check local records and available storage. |
| `stale` | Rebuild stopped because records changed or were incomplete. |

#### Example

```json
{
  "input": {}
}
```

### Remove shared files in one commit (`system.clean-shared`)

Remove only the obsolete files just approved. Keep notes, records, settings and unsynced changes.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Team space; Computer only; Git; Maintainer; uses `system.shared-files` |
| Feature | `system.clean-shared` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `preview` | `string (<= 160)` | Yes | ID of this preview |
| `confirm` | `boolean` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `removed` | `integer (0..2000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | Finish migration and sync, then check device versions. |
| `failed` | Could not verify cleanup. Check sync, then review the files again. |
| `stale` | This preview is no longer valid. Review the files again. |

### Copy for a report (`system.copy-report`)

Copy recent diagnostics without note content or personal details.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `clipboard` |
| Feature | `system.diagnostics-query` |

#### Input

No input.

#### Answer

No output.

#### Example

```json
{
  "input": {}
}
```

### Copy update prompt (`system.copy-update`)

Copy instructions for an agent to update to the verified version.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `clipboard` |
| Feature | `system.release-announcements` |

#### Input

No input.

#### Answer

No output.

#### Example

```json
{
  "input": {}
}
```

### Save the log now (`system.flush`)

Save pending diagnostic entries on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `system.diagnostics-query` |

#### Input

No input.

#### Answer

No output.

#### Example

```json
{
  "input": {}
}
```

### Obsolete shared files (`system.inspect-shared`)

Review retired indexes and silent device markers without changing any files.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Team space; Computer only; Git; Maintainer; uses `system.shared-files` |
| Feature | `system.clean-shared` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `preview` | `string (<= 160) \| null` | Yes | ID of this preview |
| `files` | `array<object> (<= 2000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | Finish migration and sync, then check device versions. |
| `failed` | Could not verify cleanup. Check sync, then review the files again. |
| `stale` | This preview is no longer valid. Review the files again. |

### Note what was seen (`system.note-seen`)

Kept on this device only, so that the tour goes on where it stopped.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `system.interface-tour` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `seen` | `string (<= 40)` | Yes | Which step or stop |

#### Answer

No output.

#### Example

```json
{
  "input": {
    "seen": "board"
  }
}
```

### Open the guide (`system.open-guide`)

Open the offline Orbit guide, or jump to a page and section.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `system.guide-reader` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `page` | `string (<= 80)` | No | Guide page |
| `section` | `string (<= 80)` | No | Section |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `page` | `string (<= 80)` | No | — |
| `section` | `string (<= 80)` | No | — |

#### Example

```json
{
  "input": {}
}
```

### Read the device log (`system.recent`)

Filter by module, step, kind and time, newest first.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `system.diagnostics-query` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `module` | `enum: store \| card \| diagram \| project \| sync \| system` | No | Reporting module |
| `step` | `enum (13)` | No | Which step |
| `level` | `enum: error \| warning \| refused \| slow \| info \| resolved` | No | Kind of entry |
| `since` | `date-time` | No | At or after this time |
| `limit` | `integer (1..500)` | No | How many entries to return |

#### Answer

`array<object> (<= 500)`

#### Example

```json
{
  "input": {
    "level": "warning"
  }
}
```

### Release notes (`system.release-notes`)

Open the official Orbit page in your browser.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `system.builds` |
| Feature | `system.release-announcements` |

#### Input

No input.

#### Answer

No output.

#### Example

```json
{
  "input": {}
}
```

### Reset module guides (`system.reset-module-guides`)

Clears which module guides were seen on this device, so they appear again the next time each module opens.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `system.module-onboarding` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `cleared` | `integer (0..80)` | Yes | How many module records were cleared |

#### Example

```json
{
  "input": {},
  "output": {
    "cleared": 2
  }
}
```

### Restart when idle (`system.restart`)

Wait for work to finish, save the tabs and recheck the files before restarting Obsidian.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `system.builds` |
| Feature | `system.deferred-reload` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `action` | `enum: cancel` | No | — |

#### Answer

No output.

#### Example

```json
{
  "input": {}
}
```

### Start a module guide (`system.start-module-guide`)

Opens or replays the interactive guide of a module, pointing at its main buttons and controls step by step.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `system.module-onboarding` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `module` | `string (<= 40)` | Yes | Module |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `active` | `boolean` | Yes | Whether the guide is under way |
| `module` | `string (<= 40)` | Yes | Which module |
| `steps` | `integer (0..20)` | Yes | How many steps there are |
| `seen` | `boolean` | Yes | Whether it was seen on this device |

#### Example

```json
{
  "input": {
    "module": "board"
  },
  "output": {
    "active": true,
    "module": "board",
    "steps": 3,
    "seen": false
  }
}
```

### Start the tour (`system.start-tour`)

Points at one place after another, each of which can be tried, and goes on where it stopped.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `system.interface-tour` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `active` | `boolean` | Yes | Whether the tour is under way |
| `seen` | `integer (0..80)` | Yes | How many stops were seen |
| `total` | `integer (0..80)` | Yes | How many stops there are here |

#### Example

```json
{
  "input": {},
  "output": {
    "active": true,
    "seen": 1,
    "total": 4
  }
}
```

### Count device log entries (`system.stats`)

Count retained, unsaved and dropped entries.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `system.diagnostics-query` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `retained` | `integer (0..500)` | Yes | — |
| `pending` | `integer (0..500)` | Yes | — |
| `dropped` | `integer (>= 0)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Update guide (`system.update-guide`)

Open the official Orbit page in your browser.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `system.builds` |
| Feature | `system.release-announcements` |

#### Input

No input.

#### Answer

No output.

#### Example

```json
{
  "input": {}
}
```

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `system.verified-build-delivery` | Verify synced plugin builds before activation | `system.check-build` | Check local files against metadata and checksums from official Orbit releases only. |
