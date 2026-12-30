# Search (`search`)

English | [简体中文](search.zh-CN.md) | [Reference index](README.md)

Finds things in notes, attachments, tasks and comments. You and your agents use the same search.

| Property | Value |
| --- | --- |
| Module | `search` |
| Needs | [`docmodel`](docmodel.md), `jobs`, [`model`](model.md), [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 16 all, 6 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `search.obsidian` | Search in Obsidian | — | `search.open` | — |
| `search.open` | Open search | — | `search.open` | — |

## Settings

### Folders left out of search (`search.closed-folders`)

Leaves these folders out of every search by you or your agents. Files that Obsidian excludes are left out as well.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<string> (<= 200)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `[]` | Search looks through all folders. |
| 1 item | Search leaves out one folder. |
| Multiple items | Search leaves out these folders. |

### Remember recent searches (`search.keep-recent`)

Keeps recent searches so that you can use them again. They stay on this device and can be cleared at any time.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | This device remembers recent searches. |
| `false` | This device doesn't remember recent searches. |

### Orbit search in the magnifier (`search.replace-magnifier`)

The magnifier opens Orbit's search, which finds tasks and comments besides notes; when off, it opens Obsidian's own. To change the shortcut, find “Open search” in Obsidian’s Hotkeys settings.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | On this device, the magnifier opens Orbit's search. |
| `false` | On this device, the magnifier opens Obsidian's own search. |

## Operations

### Copy what was found (`search.copy`)

Copies links in the person's window. Agents receive only links they may see, without changing the clipboard.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `workers`, `clipboard` |
| Feature | `search.copy` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `words` | `string (<= 2000)` | Yes | What to look for, written as in Obsidian's search: a space means both, OR, -, brackets, "exact words", /regular expression/, path:, file:, tag:, content:, line:, block:, section:, task:, task-todo:, task-done:, match-case:, ignore-case:, [property:value]; also heading:, links:, linked-from:. May be empty when a filter says enough |
| `kinds` | `array<string (<= 60)> (<= 20)` | No | Only these kinds: note (by name), heading, text, table, file, and those of other modules such as task, comment, project, decision; without it all |
| `path` | `string (<= 1100)` | No | Only in this folder or file, from the top of the vault, such as Projects or Projects/Delta.md |
| `changed` | `union (4)` | No | When it was changed, such as { ref: "last-days", days: 7 } or { from: "2026-12-01" } |
| `matchCase` | `boolean` | No | Tell capitals from small letters |
| `order` | `enum: fit \| changed \| created \| name` | No | The order; without it the best match first |
| `reverse` | `boolean` | No | The other way round |
| `hops` | `integer (0..2)` | No | How many steps to go on from the notes that were found: 0 for none (the same when it is not given), 1 or 2. What is reached shares no word with the question, but is bound to a note that was found: by a link between them, a tag they share, a heading of one that names the other, or by nearness in meaning. At most 30 notes are reached; they stand behind what was found directly and don't count toward limit |
| `after` | `string (<= 200)` | No | next of the answer before |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `copied` | `integer (0..1000000000)` | Yes | How many were copied |
| `links` | `array<string (<= 20000)> (<= 200)` | No | Links returned without using the clipboard |
| `next` | `string (<= 200)` | No | next of the answer before |

#### Refusals

| Code | Meaning |
| --- | --- |
| `bad-words` | This search is incomplete or holds something that can't be read |

#### Example

```json
{
  "input": {
    "words": "sediment core"
  }
}
```

### Delete a saved search (`search.delete`)

Deletes a search that was kept. Notes and items stay as they are.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `search.saved` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `search` | `key(search)` | Yes | Which one |

#### Answer

No output.

### Find notes and items (`search.find`)

Finds notes, attachments, tasks, comments and more by words, names, properties, links and time, and gives the place and an excerpt of each match. Gives only what the caller may read, and says what was not searched.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files`, `workers` |
| Feature | `search.find` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `words` | `string (<= 2000)` | Yes | What to look for, written as in Obsidian's search: a space means both, OR, -, brackets, "exact words", /regular expression/, path:, file:, tag:, content:, line:, block:, section:, task:, task-todo:, task-done:, match-case:, ignore-case:, [property:value]; also heading:, links:, linked-from:. May be empty when a filter says enough |
| `kinds` | `array<string (<= 60)> (<= 20)` | No | Only these kinds: note (by name), heading, text, table, file, and those of other modules such as task, comment, project, decision; without it all |
| `path` | `string (<= 1100)` | No | Only in this folder or file, from the top of the vault, such as Projects or Projects/Delta.md |
| `changed` | `union (4)` | No | When it was changed, such as { ref: "last-days", days: 7 } or { from: "2026-12-01" } |
| `matchCase` | `boolean` | No | Tell capitals from small letters |
| `order` | `enum: fit \| changed \| created \| name` | No | The order; without it the best match first |
| `reverse` | `boolean` | No | The other way round |
| `hops` | `integer (0..2)` | No | How many steps to go on from the notes that were found: 0 for none (the same when it is not given), 1 or 2. What is reached shares no word with the question, but is bound to a note that was found: by a link between them, a tag they share, a heading of one that names the other, or by nearness in meaning. At most 30 notes are reached; they stand behind what was found directly and don't count toward limit |
| `limit` | `integer (1..200)` | No | How many notes and items at most, 20 without it |
| `places` | `integer (1..200)` | No | How many places of each at most, 3 without it |
| `after` | `string (<= 200)` | No | next of the answer before |
| `meaning` | `boolean` | No | Also find what means the same in other words. Without it, this is done where a model has been chosen for it; false: only by words |
| `private` | `boolean` | No | Also look through private items. A run that has read one can no longer write or send anything to others; without it private items are not touched at all |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `found` | `array<object> (<= 230)` | Yes | The notes, attachments and items that were found, in order; at most `limit` were found directly, and what a walk reached stands behind them |
| `all` | `object` | Yes | — |
| `looked` | `object` | Yes | — |
| `complete` | `boolean` | Yes | Everything that may be searched has been looked through; while false, nobody may say that there is nothing |
| `left` | `array<object> (<= 30)` | Yes | What was not searched |
| `next` | `string (<= 200) \| null` | Yes | If there is more: pass it as after |

#### Refusals

| Code | Meaning |
| --- | --- |
| `bad-words` | This search is incomplete or holds something that can't be read |
| `too-slow` | This regular expression took too long and was stopped |
| `unknown-kind` | There is no such kind, or its module is off |

#### Example

```json
{
  "input": {
    "words": "\"sediment core\" -draft",
    "path": "Projects",
    "changed": {
      "ref": "last-days",
      "days": 30
    }
  }
}
```

### Forget recent searches (`search.forget`)

Takes one or all recent searches off this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `search.recent` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `recent` | `key(recent)` | No | Which one; without it all of them |

#### Answer

No output.

### Read the words of an attachment (`search.list-excerpts`)

Reads text from a PDF, DOCX, Canvas or text file on demand, even before indexing. On computers with local text recognition, it also reads words in supported pictures and scanned pages. Use docmodel.get for notes.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `search.files` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The attachment: its path in the vault, or its lasting key (file:…) |
| `page` | `integer (1..100000)` | No | The page to begin with |
| `budget` | `integer (200..200000)` | No | Characters in one answer, 12,000 without it |
| `after` | `string (<= 200)` | No | next of the answer before |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Where the attachment is |
| `version` | `string (<= 80)` | Yes | The version of the file from which these words come |
| `pages` | `integer (0..1000000000) \| null` | Yes | How many pages there are; null if it has none |
| `excerpts` | `array<object> (<= 2000)` | Yes | The words in order |
| `unread` | `array<object> (<= 2000)` | Yes | Pages from which no words could be read |
| `next` | `string (<= 200) \| null` | Yes | If there is more: pass it as after |

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | This file is in a folder that search leaves out |
| `damaged` | This file is damaged and can't be read |
| `locked` | This file is locked with a password |
| `no-file` | There is no such file |
| `no-reader` | Orbit can't read this kind of file yet |
| `no-text` | No searchable text was found in this file. |
| `too-large` | This file is too large to read |

#### Example

```json
{
  "input": {
    "file": "Attachments/Survey 2025.pdf",
    "page": 3
  }
}
```

### Open search (`search.open`)

Opens the search, with what to look for if it is named. It can open Obsidian's own search instead.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `search.magnifier` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `words` | `string (<= 2000)` | No | What to look for, written as in Obsidian's search: a space means both, OR, -, brackets, "exact words", /regular expression/, path:, file:, tag:, content:, line:, block:, section:, task:, task-todo:, task-done:, match-case:, ignore-case:, [property:value]; also heading:, links:, linked-from:. May be empty when a filter says enough |
| `kinds` | `array<string (<= 60)> (<= 20)` | No | Only these kinds: note (by name), heading, text, table, file, and those of other modules such as task, comment, project, decision; without it all |
| `path` | `string (<= 1100)` | No | Only in this folder or file, from the top of the vault, such as Projects or Projects/Delta.md |
| `changed` | `union (4)` | No | When it was changed, such as { ref: "last-days", days: 7 } or { from: "2026-12-01" } |
| `matchCase` | `boolean` | No | Tell capitals from small letters |
| `order` | `enum: fit \| changed \| created \| name` | No | The order; without it the best match first |
| `reverse` | `boolean` | No | The other way round |
| `hops` | `integer (0..2)` | No | How many steps to go on from the notes that were found: 0 for none (the same when it is not given), 1 or 2. What is reached shares no word with the question, but is bound to a note that was found: by a link between them, a tag they share, a heading of one that names the other, or by nearness in meaning. At most 30 notes are reached; they stand behind what was found directly and don't count toward limit |
| `with` | `enum: orbit \| obsidian` | No | Which one; without it Orbit's |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "words": "sediment core"
  },
  "output": {
    "shown": "here"
  }
}
```

### Open at its place (`search.open-place`)

Opens a note or an attachment at a place in it and marks the words that were looked for.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `search.open-place` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The path of the note or attachment |
| `at` | `string (<= 2000)` | No | The place, copied from at of search.find |
| `version` | `string (<= 80)` | No | version as search.find gave it |
| `mark` | `string (<= 400)` | No | The words to mark there |
| `beside` | `enum: here \| tab \| split \| window` | No | Where to open it; without it in the present tab |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |
| `exact` | `boolean` | Yes | Whether it stopped at the place; false: the words have changed, so only the file was opened |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-file` | There is no such file |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "at": "/k3f9x2ab",
    "mark": "sediment core"
  },
  "output": {
    "shown": "here",
    "exact": true
  }
}
```

### Build the index again (`search.rebuild`)

Throws away the index on this device and reads everything again. Notes and items stay as they are, and searching goes on meanwhile.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `workers` |
| Feature | `search.status` |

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

### Remember this search (`search.remember`)

Remembers a search on this device once something that it found was opened. What agents look for is not remembered.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `search.recent` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `question` | `object` | Yes | — |

#### Answer

No output.

### Save a search (`search.save`)

Keeps a search under a name, to be used again with one click, or changes one that is kept. In a team only the person sees it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `search.saved` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `search` | `key(search)` | No | Which one to change; without it a new one is kept |
| `name` | `string (<= 100)` | Yes | Its name |
| `question` | `object` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `search` | `key(search)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-name` | Give this search a name. |

#### Example

```json
{
  "input": {
    "name": "Cores of this month",
    "question": {
      "words": "sediment core",
      "changed": {
        "ref": "this-month"
      }
    }
  }
}
```

### See how the index is doing (`search.status`)

Says how far the index has come, how much room it takes and what can't be searched.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `search.status` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum: resting \| reading \| ready \| failed` | Yes | — |
| `notes` | `object` | Yes | — |
| `meaning` | `object \| null` | Yes | How far finding by meaning has come; null while it is off |
| `characters` | `integer (0..1000000000)` | Yes | Characters that are held in memory |
| `room` | `integer (0..1000000000)` | Yes | Characters for which this device has room; the rest is read during a search |
| `left` | `array<object> (<= 30)` | Yes | What was not searched |

#### Example

```json
{
  "input": {}
}
```

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `search.copy` | Copy what was found | `search.copy` | Copies links in the person's window. Agents receive only links they may see, without changing the clipboard. |
