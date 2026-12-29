# Note checks (`lint`)

English | [简体中文](lint.zh-CN.md) | [Reference index](README.md)

Lists what is broken in a note and repairs it when you ask.

| Property | Value |
| --- | --- |
| Module | `lint` |
| Needs | [`docmodel`](docmodel.md) |
| Availability | Can be switched off |
| Platforms | 10 all |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `lint.open-note` | Check this note | — | `lint.open` | A note is open |
| `lint.open-vault` | Check the whole vault | — | `lint.open` | — |

## Settings

### Mark problems in notes (`lint.mark-in-notes`)

Links that lead nowhere, code that never ends and the like are underlined where they stand; mere suggestions stay in the list.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | While you edit a note, Orbit marks problems where they stand. |
| `false` | While you edit a note, Orbit marks no problems. |

### Rules that are switched off (`lint.quiet-rules`)

The note checks pass over these rules. Merge conflicts are always looked for.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<string> (<= 200)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

## Operations

### Check notes (`lint.check`)

Finds what is broken in notes, such as links that lead nowhere, block IDs used twice, code that never ends, tables that lack cells and mistakes in interactive blocks, and gives the repairs. It reads and changes nothing. Run it once after writing or changing a note. For a folder it lists the findings alone; check a note by itself to get its repairs.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files`, `vault.links` |
| Feature | `lint.check` |

#### Input

`object`

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `notes` | `array<object> (<= 10000)` | Yes | The notes in which something was found |
| `looked` | `integer (0..10000000)` | Yes | How many notes were checked |
| `left` | `integer (0..10000000)` | Yes | How many are left |
| `unread` | `array<string (<= 1100)> (<= 10000)` | Yes | Notes that couldn't be read just now |
| `next` | `string (<= 1100) \| null` | Yes | Pass it as after to go on; null at the end |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-folder` | There is no such folder. |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md"
  }
}
```

### Open the note checks (`lint.open`)

Opens the list of what is broken in a note, a folder or the whole vault. It changes nothing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `lint.list` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | No | A note or a folder; empty is the whole vault, left out the note that is open |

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
  }
}
```

### Stop showing this finding (`lint.set-aside`)

Stops telling about these words on this device, or tells again. The note stays as it is.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `lint.set-aside` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rule` | `string (<= 80)` | Yes | Which rule |
| `words` | `string (<= 500)` | Yes | The words that are meant |
| `aside` | `boolean` | Yes | True keeps it quiet, false shows it again |

#### Answer

No output.
