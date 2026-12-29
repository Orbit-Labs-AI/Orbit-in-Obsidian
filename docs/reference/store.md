# Store and records (`store`)

English | [简体中文](store.zh-CN.md) | [Reference index](README.md)

Inspect store health, capacity, layout and collection catalog, and maintain the store guide note.

| Property | Value |
| --- | --- |
| Module | `store` |
| Needs | `host`, `jobs`, [`runtime`](runtime.md) |
| Availability | Can be switched off |
| Platforms | 30 all |

## Operations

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

Create an explanatory guide note in Orbit/ without overwriting an existing README.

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
