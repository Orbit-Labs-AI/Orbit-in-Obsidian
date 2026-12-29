# Context (`context`)

English | [简体中文](context.zh-CN.md) | [Reference index](README.md)

Builds a citable, revision-checked packet for a request from a note, passage, comment or task. Rechecks each file’s location and sharing scope and keeps private passages out of colleagues’ requests.

| Property | Value |
| --- | --- |
| Module | `context` |
| Needs | [`docmodel`](docmodel.md), [`ops`](ops.md), [`search`](search.md) |
| Availability | Can be switched off |
| Platforms | 4 all |

## Operations

### Check how sources stand now (`context.check-sources`)

Checks each source as the caller and returns its current title and state; a source that the caller may not see comes without a title.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `context.freshness` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sources` | `array<object> (<= 1000)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sources` | `array<object> (<= 1000)` | Yes | — |

#### Example

```json
{
  "input": {
    "sources": [
      {
        "address": "file:k7m2q9xd4p",
        "revision": "a1b2c3d4e5"
      }
    ]
  }
}
```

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
