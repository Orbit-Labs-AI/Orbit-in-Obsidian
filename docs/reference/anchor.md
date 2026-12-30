# Anchors (`anchor`)

English | [简体中文](anchor.zh-CN.md) | [Reference index](README.md)

Finds the passage of a comment again after the text has changed.

| Property | Value |
| --- | --- |
| Module | `anchor` |
| Needs | [`docmodel`](docmodel.md), [`history`](history.md) |
| Availability | Can be switched off |
| Platforms | 11 all, 1 different ([details](platforms.md)) |

## Operations

### Keep a passage that is pointed at (`anchor.create`)

Called by comment and task inside their own operations with what anchors.read gave; the note isn't changed.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `anchor.find` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | Which note |
| `read` | `object` | Yes | — |
| `anchor` | `key(anchor)` | No | Optional key for the passage; generated if omitted |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `anchor` | `key(anchor)` | Yes | Which passage |

#### Refusals

| Code | Meaning |
| --- | --- |
| `other-note` | The passage evidence belongs to another note |
| `private` | The passage was not saved because the note’s sharing scope could not be verified. |
| `taken` | Another passage stands under this key |

#### Example

```json
{
  "input": {
    "file": "file:k7m2q9xd4p",
    "read": {
      "version": "a1b2c3d4e5",
      "place": "file:k7m2q9xd4p/p/k3f9x2ab",
      "around": null,
      "span": {
        "from": 0,
        "to": 18
      },
      "words": "The fee is 40 crowns",
      "end": "",
      "length": 20,
      "before": "",
      "after": "",
      "headings": [
        "Harbour"
      ],
      "sum": "0123456789abcdef",
      "rest": ""
    }
  }
}
```

### Move anchors with their passage (`anchor.follow-move`)

Updates positions only for verified moves, without notifying anyone.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `anchor.share-step` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(move)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `count` | `integer (0..100000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-prepared` | No verified move is available. |

### Read the passage that is pointed at (`anchor.get-passage`)

Gives what was read when somebody pointed there, what stands there now and whether the place is certain; up to a hundred at once.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `anchor.agent-read` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `anchors` | `array<key(anchor)> (<= 100)` | Yes | Which passages |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `passages` | `array<object> (<= 100)` | Yes | — |

#### Example

```json
{
  "input": {
    "anchors": [
      "anchor:k7m2q9xd4p"
    ]
  }
}
```

### Import from an older store: Passages that are pointed at (`anchor.import-passages`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `anchor.legacy-records` |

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

### Import into this personal vault: Passages that are pointed at (`anchor.import-passages-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `anchor.legacy-records` |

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

### Choose the passage again (`anchor.move`)

Lets a comment or task point at another place in the same note; the original passage and every choice stay in the history.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `anchor.choose-again` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `anchor` | `key(anchor)` | Yes | Which passage |
| `to` | `object \| null` | No | Where the selected passage stands, the version that was read, and its exact characters |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `other-note` | Only a passage of the same note can be chosen |
| `private` | The passage was not saved because the note’s sharing scope could not be verified. |
| `stale` | The note has changed; read it again |
| `unproven` | This place is no longer certain; choose again |

#### Example

```json
{
  "input": {
    "anchor": "anchor:k7m2q9xd4p"
  }
}
```

### Drop a passage (`anchor.remove`)

Called by core when undo takes back a passage created in the same act; the record stays in the log.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `anchor.find` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `anchor` | `key(anchor)` | Yes | Which passage |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `anchor` | `key(anchor)` | Yes | Which passage |

#### Refusals

| Code | Meaning |
| --- | --- |
| `private` | The passage was not saved because the note’s sharing scope could not be verified. |
| `stale` | The note has changed; read it again |
| `unproven` | This place is no longer certain; choose again |

#### Example

```json
{
  "input": {
    "anchor": "anchor:k7m2q9xd4p"
  }
}
```

### Remove positions of erased passages from this device (`anchor.scrub-seen`)

Removes the places this device remembered when Orbit erases a passage for good.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `anchor.restart` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `anchors` | `array<key(anchor)> (<= 20000)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `removed` | `integer (0..20000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself removes remembered passage places. |

### Remember places found on this device (`anchor.set-seen`)

Called automatically by Orbit; stays on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `anchor.restart` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `anchors` | `array<key(anchor)> (<= 20000)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-seen` | This device didn't see that edit |

#### Example

```json
{
  "input": {
    "anchors": [
      "anchor:k7m2q9xd4p"
    ]
  }
}
```

### Share where a passage went (`anchor.set-step`)

Called by Orbit itself, only when this device saw the edits and others couldn't find the place by themselves.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `anchor.share-step` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `anchors` | `array<key(anchor)> (<= 20000)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-seen` | This device didn't see that edit |
| `private` | The passage was not saved because the note’s sharing scope could not be verified. |

#### Example

```json
{
  "input": {
    "anchors": [
      "anchor:k7m2q9xd4p"
    ]
  }
}
```
