# Context (`context`)

English | [简体中文](context.zh-CN.md) | [Reference index](README.md)

Builds a citable, revision-checked packet for a request from a note, passage, comment or task. Rechecks each file’s location and sharing scope and keeps private passages out of colleagues’ requests.

| Property | Value |
| --- | --- |
| Module | `context` |
| Needs | [`docmodel`](docmodel.md), `index`, [`ops`](ops.md) |
| Availability | Can be switched off |
| Platforms | 4 not stated |

## Operations

### Read a thread for a request (`context.discussion`)

Reads the threads and replies visible to this caller by comment, thread or task key.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `context.pack` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `on` | `key(comment \| thread \| task)` | Yes | Comment, thread or task |

#### Answer

`array<object> (<= 10000)`

### Check source privacy (`context.record-privacy`)

Returns privacy flags in key order, with null for both missing and hidden records.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `context.privacy` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `keys` | `array<key(task \| project \| file)> (<= 100)` | Yes | Records to check |

#### Answer

`array<boolean | null> (<= 100)`
