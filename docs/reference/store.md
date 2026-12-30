# Store and records (`store`)

English | [简体中文](store.zh-CN.md) | [Reference index](README.md)

Inspect store health, capacity, layout and collection catalog, maintain the store guide note, and permanently erase private records and authorized shared tasks and comments.

| Property | Value |
| --- | --- |
| Module | `store` |
| Needs | `host`, `jobs`, [`runtime`](runtime.md) |
| Availability | Can be switched off |
| Platforms | 35 all |

## Operations

### Cancel scheduled erase (`store.cancel-erase`)

Cancels a queued erasure before its undo window runs out.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `store.erase-private` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ticket` | `key(erase)` | Yes | Scheduled erasure ticket |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-found` | That scheduled erasure was already finished or canceled. |

#### Example

```json
{
  "input": {
    "ticket": "erase:k7m2q9xd4p"
  }
}
```

### List store collection catalog (`store.catalog`)

List every declared record collection, its owning module, storage location and retention rules.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `store.inspection` |
| Feature | `store.catalog` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `collections` | `array<object> (<= 500)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Create store folder guide (`store.ensure-readme`)

Create an explanatory guide note in Orbit-Ob/ without overwriting an existing README.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `store.inspection` |
| Feature | `store.readme` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 200)` | Yes | — |
| `created` | `boolean` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Erase for good (`store.erase`)

Permanently removes words of the reviewed records from Orbit’s own logs, local images, attachments, drafts, indexes and kept versions. Cannot be undone.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `store.erase-shared` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: private \| shared` | Yes | Private or shared log |
| `targets` | `array<object> (<= 500)` | Yes | Reviewed records with exact revisions |
| `staying` | `array<object> (<= 10000)` | No | Dependent records shown as staying during preview |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `act` | `string (<= 100)` | Yes | — |
| `erased` | `integer (1..500)` | Yes | — |
| `rewrittenFiles` | `integer (0..1000000)` | Yes | — |
| `pendingRemovals` | `integer (0..1000000)` | Yes | — |
| `scrubbedCopies` | `integer (0..1000000)` | Yes | — |
| `purgedVersions` | `integer (0..1000000)` | Yes | — |
| `removedAttachments` | `integer (0..1000000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Choose at least one item to erase for good. |
| `erased` | This item was already erased for good and cannot be restored. |
| `mixed-scope` | Erase private and shared items in separate steps. |
| `not-allowed` | Only the author or a verified maintainer may erase a shared item for good. |
| `stale` | Something changed after the preview. Check the list again before erasing for good. |
| `too-many` | At most 500 items can be erased at once. Erase comments in smaller batches first, then erase the item. |

#### Example

```json
{
  "input": {
    "scope": "private",
    "targets": [
      {
        "of": "memory.entries",
        "key": "memory:k7m2q9xd4p",
        "revision": "rev"
      }
    ]
  }
}
```

### Preview erasing for good (`store.erase-preview`)

Lists every record and dependent item that would be erased for good, its exact revision, and only the unreachable external places that apply.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `store.erase-dialog` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `targets` | `array<object> (<= 500)` | Yes | Records to inspect |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: private \| shared` | Yes | — |
| `items` | `array<object> (<= 500)` | Yes | — |
| `attachments` | `integer (0..100000)` | Yes | — |
| `localCopies` | `integer (0..100000)` | Yes | — |
| `limits` | `array<object> (<= 4)` | Yes | — |
| `staying` | `array<object> (<= 100)` | No | — |
| `stayingTargets` | `array<object> (<= 10000)` | No | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Choose at least one item to erase for good. |
| `mixed-scope` | Erase private and shared items in separate steps. |
| `not-allowed` | Only the author or a verified maintainer may erase a shared item for good. |
| `too-many` | At most 500 items can be erased at once. Erase comments in smaller batches first, then erase the item. |

#### Example

```json
{
  "input": {
    "targets": [
      {
        "of": "memory.entries",
        "key": "memory:k7m2q9xd4p"
      }
    ]
  }
}
```

### Check erase status (`store.erase-status`)

Shows whether old local log files still wait for sync confirmation, which other devices have not yet rewritten their files, any restored old backups, and scheduled erasures.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `store.erase-status` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `erasedRecords` | `integer (0..10000000)` | Yes | — |
| `pendingOwnRemovals` | `integer (0..100000)` | Yes | — |
| `pendingDevices` | `array<object> (<= 200)` | Yes | — |
| `restoredBackupFiles` | `integer (0..100000)` | Yes | — |
| `scheduled` | `integer (0..200)` | Yes | — |
| `says` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Inspect store layout status (`store.layout`)

Report the active store folder, unified layout version, detected legacy folders and collection readiness.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `store.inspection` |
| Feature | `store.layout-status` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `folder` | `string (<= 100)` | Yes | — |
| `layout` | `string (<= 100)` | Yes | — |
| `workspace` | `enum: solo \| team` | Yes | — |
| `legacyFolders` | `array<string (<= 200)> (<= 50)` | Yes | — |
| `readiness` | `object` | Yes | — |
| `catalog` | `array<object> (<= 500)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Open the confirmation to erase for good (`store.open-erase`)

Shows what will be erased for good and the places Orbit cannot reach, then asks once for a person's press. Nothing is written before the person confirms.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person only |
| Feature | `store.erase-dialog` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | Yes | Which item |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Choose at least one item to erase for good. |
| `mixed-scope` | Erase private and shared items in separate steps. |
| `not-allowed` | Only the author or a verified maintainer may erase a shared item for good. |
| `too-many` | At most 500 items can be erased at once. Erase comments in smaller batches first, then erase the item. |

#### Example

```json
{
  "input": {
    "item": "task:it12bhwxblp5xmmv"
  },
  "output": {
    "shown": "here"
  }
}
```

### Schedule erase after undo window (`store.schedule-erase`)

Queues reviewed soft-deleted records on this device to be erased for good once the undo window ends, unless undone first.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `store.erase-private` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: private \| shared` | Yes | — |
| `targets` | `array<object> (<= 500)` | Yes | — |
| `deleteActs` | `array<string (<= 100)> (<= 500)` | Yes | — |
| `delayMs` | `integer (0..2592000000)` | Yes | — |
| `onNextStart` | `boolean` | No | — |
| `label` | `string (<= 200)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ticket` | `key(erase)` | Yes | — |
| `eraseAt` | `date-time` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Choose at least one item to erase for good. |
| `mixed-scope` | Erase private and shared items in separate steps. |
| `not-allowed` | Only the author or a verified maintainer may erase a shared item for good. |
| `stale` | Something changed after the preview. Check the list again before erasing for good. |

#### Example

```json
{
  "input": {
    "scope": "private",
    "targets": [
      {
        "of": "memory.entries",
        "key": "memory:k7m2q9xd4p",
        "revision": "rev"
      }
    ],
    "deleteActs": [
      "aaaaaaaaaaaa.1"
    ],
    "delayMs": 3600000,
    "label": "Lin is away until 4 January"
  }
}
```

### Inspect store status (`store.status`)

Inspect held records, waiting causal gaps, carrier-blocked files, capacity warnings and collection readiness.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `store.inspection` |
| Feature | `store.held-records` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `aside` | `array<object> (<= 500)` | Yes | — |
| `missing` | `array<object> (<= 500)` | Yes | — |
| `held` | `array<object> (<= 500)` | Yes | — |
| `unwritten` | `integer (0..10000000)` | Yes | — |
| `tooMany` | `integer (0..10000000)` | Yes | — |
| `capacity` | `object` | Yes | — |
| `unopenedCollections` | `array<object> (<= 500)` | Yes | — |
| `healthy` | `boolean` | Yes | — |
| `summary` | `object` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Stop waiting for missing changes (`store.stop-waiting`)

Stop waiting for missing changes

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `store.stop-waiting` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `string (<= 160)` | Yes | — |
| `key` | `string (<= 200)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `without` | `array<string (<= 100)> (<= 100000)` | Yes | — |
