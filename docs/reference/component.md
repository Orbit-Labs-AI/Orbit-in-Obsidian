# Component framework (`component`)

English | [简体中文](component.zh-CN.md) | [Reference index](README.md)

Turns a few lines in a note into something to look at, press and fill in.

| Property | Value |
| --- | --- |
| Module | `component` |
| Needs | [`docmodel`](docmodel.md) |
| Availability | Always on |
| Platforms | 10 all |

## Operations

### Add a row to a table (`component.add-row`)

Adds one row at the end of a table in a note and touches nothing else; one undo takes it back. When it succeeds, the row is in the file. If the columns have changed or the table can't be told apart, nothing is written.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; allowed in note buttons |
| Feature | `component.add-row` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `table` | `object` | Yes | Which table of which note |
| `row` | `record<string, string (<= 5000)>` | Yes | Names of columns or inputs with what goes in |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Where the note is |
| `since` | `string (<= 40)` | Yes | The version of the note that was read |
| `back` | `array<object> (<= 10)` | Yes | What takes the row back, for docmodel.patch; empty if the note was changed since |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This table has changed. Nothing was written. |
| `conflict` | This row may have been added already. Look at the table before you add it again. |
| `empty` | Fill in at least one cell first. |
| `gone` | The table is gone. Nothing was written. |
| `no-column` | The table has no such column. |
| `no-note` | There is no such note. |
| `pending` | The row stands in the open note and isn't in the file yet. It is saved with the note; don't add it again. |
| `unsure` | Several tables could be the one that was meant. Nothing was written. |

#### Example

```json
{
  "input": {
    "table": {
      "file": "Birds/2026.md",
      "since": "k3f9x2ab01",
      "at": "/7mq2c1xd"
    },
    "row": {
      "Species": "Dunlin",
      "Count": "12"
    }
  }
}
```

### Check interactive blocks (`component.check`)

Checks all interactive blocks of a note, or one that isn't in a note yet, and names each line that can't be understood with the right way to write it. Run it once after writing a note with blocks.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `component.check` |

#### Input

`object`

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `blocks` | `array<object> (<= 500)` | Yes | — |
| `since` | `string (<= 40)` | No | The version of the note that was read |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "text": "tasks: This week\ndue: this week"
  }
}
```

### Drop a half-filled form (`component.drop-draft`)

By the module itself: drops a form that is in the file, or that the person doesn't want.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `component.drafts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `key(form)` | Yes | Which half-filled form |

#### Answer

No output.

### Read an interactive block (`component.get`)

Gives what an interactive block shows now, as plain Markdown with its day.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `component.frozen` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `at` | `string (<= 2000)` | Yes | Place of the block, as component.check or docmodel.get gave it |
| `since` | `string (<= 40)` | No | The version of the note that was read |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kind` | `string (<= 60)` | Yes | — |
| `title` | `string (<= 8192)` | Yes | — |
| `says` | `string (<= 10000)` | Yes | What stands there, in one sentence |
| `markdown` | `string (<= 200000)` | Yes | The same as plain Markdown |
| `since` | `string (<= 40)` | Yes | The version of the note that was read |
| `findings` | `array<object> (<= 200)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | The block is no longer in the note. |
| `no-block` | There is no interactive block at this place. |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "at": "/k3f9x2ab"
  }
}
```

### Keep a half-filled form (`component.keep-draft`)

By the module itself: keeps on this device what was typed into a form, and the attempt that is under way.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `component.drafts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `key(form)` | No | Without it a new one begins |
| `note` | `string (<= 1100)` | Yes | The note of the form |
| `asks` | `string (<= 80)` | Yes | Which questions the form asks |
| `block` | `string (<= 2000) \| null` | Yes | Place of the form |
| `table` | `string (<= 2000) \| null` | Yes | Place of the table |
| `values` | `record<string, string (<= 5000)>` | Yes | Names of columns or inputs with what goes in |
| `sent` | `object \| null` | Yes | null when no attempt is under way |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `key(form)` | Yes | Which half-filled form |

### List the kinds of blocks (`component.list-kinds`)

Lists the interactive blocks that a note can hold: when to use each, its lines, how to write them, and examples.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `component.kinds` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kind` | `string (<= 60)` | No | Only this kind |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kinds` | `array<object> (<= 100)` | Yes | — |
| `acts` | `array<object> (<= 100)` | Yes | Operations that a button or a form may use |

#### Example

```json
{
  "input": {
    "kind": "chart"
  }
}
```

### Turn a block into text (`component.to-text`)

Replaces an interactive block in a note with what it shows now as plain Markdown; one undo restores the block. Archived notes are not changed.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `component.to-text` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `at` | `string (<= 2000)` | Yes | Place of the block, as component.check or docmodel.get gave it |
| `since` | `string (<= 40)` | No | The version of the note that was read |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Where the note is |
| `since` | `string (<= 40)` | Yes | The version of the note that was read |
| `markdown` | `string (<= 200000)` | Yes | The plain Markdown written into the note |
| `saved` | `boolean` | Yes | Whether it is saved to the file; false while standing only in an open note |
| `back` | `array<object> (<= 10)` | Yes | What restores the block, for docmodel.patch; empty if the note was changed since |

#### Refusals

| Code | Meaning |
| --- | --- |
| `archived` | This note is archived and cannot be changed. |
| `changed` | This note changed meanwhile. Nothing was written. |
| `empty` | This block has no text to turn into Markdown right now. |
| `gone` | The block is no longer in the note. |
| `no-block` | There is no interactive block at this place. |
| `no-note` | There is no such note. |
| `unsure` | Several blocks could be the one that was meant. Nothing was written. |
| `wrong` | This block has mistakes; fix them before turning it into text. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "at": "/k3f9x2ab"
  }
}
```
