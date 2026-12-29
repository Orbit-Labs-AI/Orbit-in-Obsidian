# History (`history`)

English | [简体中文](history.zh-CN.md) | [Reference index](README.md)

Shows how a note came to be what it is and brings back what it was.

| Property | Value |
| --- | --- |
| Module | `history` |
| Needs | [`docmodel`](docmodel.md) |
| Availability | Can be switched off |
| Platforms | 7 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `history.open` | Show the history of this note | — | `history.open` | A note is open |

## Operations

### See who wrote which lines (`history.get-authors`)

Names the authors of passages in many notes at once. Only Git knows them; a line that no commit holds yet is null, never a guess.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `host.note-versions` |
| Feature | `history.git-source` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `requests` | `array<object> (<= 50)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `answers` | `array<object> (<= 50)` | Yes | — |

#### Example

```json
{
  "input": {
    "requests": [
      {
        "file": "Projects/Delta.md",
        "version": "k3f9x2ab01",
        "from": 3,
        "to": 5
      }
    ]
  }
}
```

### Read an earlier version (`history.get-version`)

Gives the whole text of a note in that version and leaves the note as it is.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `host.note-versions` |
| Feature | `history.note-timeline` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `version` | `string (<= 300)` | Yes | Which version: the id that history.list-versions gave |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string (<= 1048576)` | Yes | — |
| `version` | `string (<= 80)` | Yes | A version of the text, as docmodel.get names it |

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | The source no longer has this version. Refresh the list. |
| `no-note` | There is no such note. |
| `too-large` | The note is larger than 1 MB, so this version can’t be shown or brought back. |
| `unreadable` | This version can’t be read right now. Try again. |

#### Example

```json
{
  "input": {
    "path": "Projects/Delta.md",
    "version": "git:4f2c0d9b7a615e38c1d4a0b6f8e92d3c5a7b1e60"
  }
}
```

### Read the texts between two versions (`history.get-versions`)

For many notes at once: the texts from one version to another, oldest first, evenly thinned to most, with both ends.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `host.note-versions` |
| Feature | `history.note-timeline` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `requests` | `array<object> (<= 50)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `answers` | `array<object> (<= 50)` | Yes | — |

#### Example

```json
{
  "input": {
    "requests": [
      {
        "file": "Projects/Delta.md",
        "from": "k3f9x2ab01",
        "to": "p0s8wz4e77",
        "most": 8
      }
    ]
  }
}
```

### Remember what was looked at (`history.keep-look`)

Called by the page once the person has seen it: the newest version of each source, on this device only.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `history.since-last-look` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `marks` | `array<object> (<= 4)` | Yes | — |

#### Answer

No output.

### List the versions of a note (`history.list-versions`)

One list from Git, Obsidian Sync, File recovery and what Orbit kept, newest first, also from before a rename. A source without versions says why.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `host.note-versions` |
| Feature | `history.note-timeline` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `from` | `array<enum: git \| obsidian-sync \| recovery \| kept> (<= 4)` | No | Only these sources |
| `most` | `integer (1..200)` | No | How many at most, 50 unless said otherwise |
| `after` | `string (<= 4000)` | No | next of the answer before |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `versions` | `array<object> (<= 200)` | Yes | — |
| `sources` | `array<object> (<= 4)` | Yes | — |
| `next` | `string (<= 4000) \| null` | Yes | Pass it on as after for earlier versions |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "path": "Projects/Delta.md"
  }
}
```

### Show the history of this note (`history.open`)

Opens the history of a note, at one version if you name it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `history.note-timeline` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `version` | `string (<= 300)` | No | Which version: the id that history.list-versions gave |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "path": "Projects/Delta.md"
  },
  "output": {
    "shown": "here"
  }
}
```

### Bring back an earlier version (`history.restore`)

Puts an earlier version in place of the note or of one passage. What stands there now is kept for 30 days first, and an open note can undo it. Nothing is written if the note changed after it was shown.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; allowed in note buttons; uses `files`, `host.note-versions` |
| Feature | `history.restore` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `version` | `string (<= 300)` | Yes | Which version: the id that history.list-versions gave |
| `since` | `string (<= 80)` | Yes | A version of the text, as docmodel.get names it |
| `passage` | `object` | No | Only one passage: where it stands in the note now and where in the earlier version |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `version` | `string (<= 80)` | Yes | A version of the text, as docmodel.get names it |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The note changed, so nothing was brought back. Check the new comparison and try again. |
| `gone` | The source no longer has this version. Refresh the list. |
| `no-note` | There is no such note. |
| `too-large` | The note is larger than 1 MB, so this version can’t be shown or brought back. |
| `unreadable` | This version can’t be read right now. Try again. |
