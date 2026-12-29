# Document model (`docmodel`)

English | [简体中文](docmodel.zh-CN.md) | [Reference index](README.md)

Reads notes as blocks and is the only one that writes into them, exactly where it was meant.

| Property | Value |
| --- | --- |
| Module | `docmodel` |
| Needs | [`runtime`](runtime.md), [`store`](store.md) |
| Availability | Always on |
| Platforms | 13 all |

## Operations

### Forget a write that never happened (`docmodel.drop-intent`)

Takes back what was noted about a write into a note once it is certain that nothing was written.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `docmodel.patch` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 80)` | Yes | Whose key for which work |

#### Answer

No output.

### Quote a passage of a note (`docmodel.excerpt`)

Quote the whole blocks touching the requested lines. A shortened quotation closes its code and formulas. Read with docmodel.get before editing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `host.pages` |
| Feature | `docmodel.excerpt` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `line` | `integer (0..100000000)` | Yes | Line number, counting from zero |
| `endLine` | `integer (0..100000000)` | No | Line number, counting from zero |
| `budget` | `integer (32..200000)` | No | Characters in the quotation, normally 4,000 |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Where the note is |
| `version` | `string (<= 40)` | Yes | Which text of the note this answer was made from; pass it on as `since` |
| `passage` | `object \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "line": 2,
    "endLine": 4
  }
}
```

### Read blocks of a note (`docmodel.get`)

Gives the blocks of a note or of one section, each with the place by which docmodel.patch changes it. What is open in the editor counts, also when it is not saved yet. If more is left, call again with `next` as `after`.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `host.pages` |
| Feature | `docmodel.read-by-places` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `at` | `string (<= 2000)` | No | Only this section or block; left out: the whole note |
| `since` | `string (<= 40)` | No | The version in which `at` was named |
| `words` | `string (<= 1000)` | No | Only blocks in which these letters stand |
| `budget` | `integer (200..200000)` | No | Characters in one answer, 12,000 unless said otherwise |
| `after` | `string (<= 2080)` | No | `next` of the answer before |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Where the note is |
| `version` | `string (<= 40)` | Yes | Which text of the note this answer was made from; pass it on as `since` |
| `section` | `string (<= 2000)` | No | Use this place for the whole section. Only given when all of it was shown. |
| `blocks` | `array<object> (<= 100000)` | Yes | The blocks in order |
| `left` | `object` | Yes | — |
| `next` | `string (<= 2080) \| null` | Yes | Pass it as `after` to read on; null at the end |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | The note cannot be read at this moment. |
| `gone` | The place is no longer in the note. |
| `no-note` | There is no such note. |
| `stale` | The note has changed since the first page of this reading. |
| `unsure` | The place can no longer be told apart from others. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "words": "sediment"
  }
}
```

### Read the outline of a note (`docmodel.get-outline`)

Gives the headings of a note with the size of each section. Read it first when a note may be long, then read the sections you need with docmodel.get.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `host.pages` |
| Feature | `docmodel.read-by-places` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Where the note is |
| `version` | `string (<= 40)` | Yes | Which text of the note this answer was made from; pass it on as `since` |
| `characters` | `integer (0..100000000)` | Yes | Characters of the whole note |
| `headings` | `array<object> (<= 100000)` | Yes | Headings in order |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md"
  }
}
```

### Change blocks of a note (`docmodel.patch`)

Changes, adds, removes or moves only the blocks that are named, all of them or none, as one step of undo. Read the note with docmodel.get first, and pass its `version` as `since` and the places it gave as `at`. If a block may be another one than was read, nothing is written, and the refusal says what stands there now and what to pass next.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `host.pages` |
| Feature | `docmodel.patch` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `since` | `string (<= 40)` | No | `version` of the reading from which the places come. Only blocks with an author's ^id can do without it |
| `edits` | `array<object> (<= 200)` | Yes | The changes; all places count from the note as it was read |
| `key` | `string (<= 200)` | No | A name for this piece of work, if it may be asked twice: the same call with the same key never writes twice |
| `dryRun` | `boolean` | No | Check everything and write nothing. With a `key` it also tells what became of the write that had this key |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Where the note is |
| `version` | `string (<= 40)` | Yes | The note as it is now; pass it as `since` of the next change |
| `back` | `array<object> (<= 1000)` | Yes | The edits that take this change back; new blocks are named here. Empty if the note was changed after an earlier write |
| `saved` | `boolean` | Yes | Whether it got into the file; false: it stands in the open note and is saved with it |
| `already` | `boolean` | Yes | Whether it was written before this call. It was written once; somebody may have changed or undone it since |
| `wrote` | `string (<= 40)` | No | With `already`: the version right after that write. Another one than `version` means that the note has changed since |
| `kept` | `enum: meant \| pending \| saved` | No | How far it got |

#### Refusals

| Code | Meaning |
| --- | --- |
| `bad-id` | use 1 to 128 English letters, digits or hyphens for a block ID, without ^. |
| `broken` | The text would break the note. |
| `busy` | The note cannot be changed at this moment. |
| `changed` | The block was changed after it was read. |
| `conflict` | It cannot be told whether an earlier attempt was written. |
| `cut` | only part of this block or section was shown. Read it alone with docmodel.get and a larger budget, or use words for text you have seen. |
| `duplicate-id` | this ID occurs more than once, already belongs to another block, or the block already has a different ID. Check the existing IDs before choosing a new one. |
| `gone` | The block is no longer in the note. |
| `in-conflict` | this note contains a merge conflict. Choose which version to keep before making other edits. |
| `invalid` | An edit lacks something or says too much. |
| `managed` | Orbit keeps this part of the note by itself. |
| `no-id-place` | the ID cannot be added or removed here without changing the Markdown. Read one complete block and check its existing ID. |
| `no-note` | There is no such note. |
| `overlap` | Two edits touch the same text. |
| `private` | This run has read something private, so it can only write into notes that the same person alone reads. |
| `reused` | The key belongs to another call. |
| `spills` | The change would alter blocks that were not named. |
| `unsure` | It is not certain which block is meant. |
| `words` | The letters to change do not stand exactly once in the block. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "since": "k3f9x2ab01",
    "edits": [
      {
        "do": "words",
        "at": "/7mq2c1xd",
        "find": "120 million",
        "text": "about 118 million"
      },
      {
        "do": "insert",
        "at": "/p0s8wz4e",
        "where": "after",
        "text": "Checked against the survey of 2025."
      }
    ]
  }
}
```

### Keep what is about to be written (`docmodel.set-intent`)

Notes on this device which text a write into a note begins from and ends in, so that it never happens twice.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `docmodel.patch` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 80)` | Yes | Whose key for which work |
| `path` | `string (<= 1100)` | Yes | The note |
| `file` | `string (<= 200) \| null` | Yes | Its lasting key |
| `request` | `string (<= 40)` | Yes | What was asked for |
| `was` | `string (<= 40)` | Yes | Version before |
| `version` | `string (<= 40)` | Yes | Version after |
| `back` | `string (<= 5000000)` | Yes | What takes it back |
| `rawBack` | `string (<= 1000000)` | No | Original line endings for undo, omitted if the inverse exceeds 1,000,000 JSON characters. |
| `state` | `enum: meant \| pending \| saved` | Yes | How far it got |

#### Answer

No output.
