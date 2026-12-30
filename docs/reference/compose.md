# Block reuse (`compose`)

English | [简体中文](compose.zh-CN.md) | [Reference index](README.md)

Moves, splits, joins and reuses text across notes; footnotes, links, threads and tasks go along.

| Property | Value |
| --- | --- |
| Module | `compose` |
| Needs | [`docmodel`](docmodel.md), [`document`](document.md) |
| Availability | Can be switched off |
| Platforms | 10 all, 3 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `compose.join-notes` | Join notes… | — | `compose.open` | A note is open |
| `compose.move-blocks` | Move the selection to another note… | — | `compose.open` | A note is open |
| `compose.split-note` | Split at headings… | — | `compose.open` | A note is open |

## Settings

### Leave in place after extract (`compose.leave`)

Choose whether extracting text into another note leaves a link, embeds the moved text, or leaves nothing behind.

| Property | Value |
| --- | --- |
| Normal | `link` (A link) |
| Type and limits | `nothing` (Nothing), `link` (A link), `live` (The text itself, shown from the other note) |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `nothing` (Nothing) | After text is taken out, nothing stays in its place. |
| `link` (A link) | After text is taken out, a link stays in its place. |
| `live` (The text itself, shown from the other note) | After text is taken out, the text itself is still shown in its place. |

## Operations

### Edit the original at an embed (`compose.edit-through`)

Edits the source of a standalone live embed, preserving its block ID. Not for copies or private source notes.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `vault.links` |
| Feature | `compose.edit-through` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note they come from: its path in the vault or its lasting key (file:…) |
| `at` | `string (<= 2000)` | Yes | Place of the embed |
| `since` | `string (<= 40)` | Yes | Version of the note containing the embed |
| `source` | `string (<= 1100)` | No | Source note path when opened |
| `sourceKey` | `key(file)` | No | Registered key of the source note when opened |
| `sourceSince` | `string (<= 40)` | No | The version returned by docmodel.get when these blocks were read |
| `text` | `string (<= 200000)` | Yes | Replacement Markdown without the block ID |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `key(work)` | Yes | The key of this piece of work, to take it back |
| `since` | `string (<= 40)` | Yes | The version after it was written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | Wait for the current move to finish. |
| `changed` | The blocks changed. Nothing moved. |
| `empty` | Choose blocks to move. |
| `gone` | The blocks are gone. Nothing moved. |
| `managed` | Move Orbit-managed content on its own page. |
| `no-note` | There is no such note. |
| `overlap` | Some of the selected blocks overlap. |
| `private` | This run read private content and can’t write to shared notes. |
| `same` | They stand there already. |
| `unsure` | The block is ambiguous. Nothing moved. |

#### Example

```json
{
  "input": {
    "file": "Report.md",
    "at": "/7mq2c1xd",
    "since": "k3f9x2ab01",
    "text": "High water."
  }
}
```

### Join notes (`compose.join`)

Joins notes in order, redirects links and moves originals to the trash. Undo restores them.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `vault.links` |
| Feature | `compose.join` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `files` | `array<string (<= 1100)> (<= 100)` | Yes | Which notes, in the order in which they are to stand |
| `into` | `string (<= 1100)` | No | The note that takes the others; without it the first |
| `headings` | `boolean` | No | Whether the title of each note becomes a heading; it does unless said otherwise |
| `keep` | `boolean` | No | Whether the joined notes stay as they are |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `key(work)` | Yes | The key of this piece of work, to take it back |
| `along` | `object` | Yes | What went along |
| `stayed` | `array<string (<= 500)> (<= 50)` | Yes | What stayed behind, and why |
| `twice` | `boolean` | Yes | Somebody changed the old note meanwhile, so the blocks stand in both notes |
| `path` | `string (<= 1100)` | Yes | The joined note |

#### Refusals

| Code | Meaning |
| --- | --- |
| `broken` | A note can’t be restored. Fix its formatting or keep the originals. |
| `busy` | Wait for the current move to finish. |
| `changed` | The blocks changed. Nothing moved. |
| `empty` | Choose blocks to move. |
| `few` | It takes two notes at least. |
| `gone` | The blocks are gone. Nothing moved. |
| `managed` | Move Orbit-managed content on its own page. |
| `no-note` | There is no such note. |
| `overlap` | Some of the selected blocks overlap. |
| `private` | This run read private content and can’t write to shared notes. |
| `same` | They stand there already. |
| `unsure` | The block is ambiguous. Nothing moved. |

#### Example

```json
{
  "input": {
    "files": [
      "Projects/Delta.md",
      "Projects/Estuary.md"
    ]
  }
}
```

### List recent work on notes (`compose.list`)

Lists recent moves, splits and joins on this device, including unfinished work.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `compose.recover` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `open` | `boolean` | No | Only what isn't finished |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `works` | `array<object> (<= 200)` | Yes | — |

#### Example

```json
{
  "input": {
    "open": true
  }
}
```

### Move blocks to another note (`compose.move`)

Moves blocks, footnotes, links, threads and tasks between notes. Writes before removing to prevent loss on interruption. Undo once per note to restore.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `vault.links` |
| Feature | `compose.move` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note they come from: its path in the vault or its lasting key (file:…) |
| `since` | `string (<= 40)` | No | The version returned by docmodel.get when these blocks were read |
| `blocks` | `array<string (<= 2000)> (<= 500)` | Yes | Which blocks; they keep their order |
| `to` | `string (<= 1100)` | Yes | The note they go to |
| `at` | `string (<= 2000)` | No | The block beside which they go; without it the end of the note |
| `where` | `enum: before \| after \| end` | No | — |
| `toSince` | `string (<= 40)` | No | The version of that note in which at was read |
| `leave` | `enum: nothing \| link \| live` | No | What stays in the old place; without it as in the settings. Where a link elsewhere can't be changed, a link always stays |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `key(work)` | Yes | The key of this piece of work, to take it back |
| `along` | `object` | Yes | What went along |
| `stayed` | `array<string (<= 500)> (<= 50)` | Yes | What stayed behind, and why |
| `twice` | `boolean` | Yes | Somebody changed the old note meanwhile, so the blocks stand in both notes |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | Wait for the current move to finish. |
| `changed` | The blocks changed. Nothing moved. |
| `empty` | Choose blocks to move. |
| `gone` | The blocks are gone. Nothing moved. |
| `managed` | Move Orbit-managed content on its own page. |
| `no-note` | There is no such note. |
| `overlap` | Some of the selected blocks overlap. |
| `private` | This run read private content and can’t write to shared notes. |
| `same` | They stand there already. |
| `unsure` | The block is ambiguous. Nothing moved. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "since": "k3f9x2ab01",
    "blocks": [
      "/7mq2c1xd"
    ],
    "to": "Projects/Estuary.md"
  }
}
```

### Rearrange notes (`compose.open`)

Choose a destination or notes to split or join.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `compose.choose` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `as` | `enum: move \| split \| join \| show` | Yes | — |
| `path` | `string (<= 1100)` | No | Which note |
| `paths` | `array<string (<= 1100)> (<= 100)` | No | Which notes |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The blocks changed. Nothing moved. |
| `empty` | Select text first, or put the cursor in the paragraph. |
| `no-headings` | This note has no headings to split at. |
| `no-note` | There is no such note. |
| `one-block` | Only one paragraph can be shown at a time. Select just one. |

### Check interrupted work (`compose.recover`)

At startup Orbit checks both notes and resumes only if the source is unchanged.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `vault.links` |
| Feature | `compose.recover` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `key(work)` | Yes | The key of this piece of work, to take it back |

#### Answer

No output.

### Keep how far a piece of work is (`compose.set-work`)

The module records progress before and after each write for crash recovery and reporting.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `compose.recover` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `key(work)` | Yes | The key of this piece of work, to take it back |
| `does` | `enum: edit \| move \| take-out \| split \| join \| show` | Yes | — |
| `title` | `string (<= 500)` | Yes | What it is, in one sentence |
| `state` | `enum: begun \| undoing \| twice \| done \| undone \| stopped` | Yes | — |
| `steps` | `array<object> (<= 400)` | Yes | — |
| `routes` | `array<object> (<= 200)` | No | — |
| `release` | `integer (0..50000000)` | No | — |
| `at` | `date-time` | No | When it began |
| `version` | `string (<= 80)` | Yes | — |
| `selection` | `array<string (<= 2000)> (<= 500)` | Yes | Which blocks; they keep their order |
| `leave` | `enum: nothing \| link \| live` | Yes | — |
| `pairs` | `array<object> (<= 500)` | Yes | — |
| `along` | `object` | Yes | What went along |
| `stayed` | `array<string (<= 500)> (<= 50)` | Yes | What stayed behind, and why |
| `tracked` | `array<object> (<= 400)` | No | — |
| `agent` | `boolean` | Yes | — |
| `receipt` | `string (<= 40)` | Yes | — |
| `shared` | `boolean` | Yes | — |
| `asked` | `string (<= 1200000)` | Yes | — |
| `anchors` | `array<string (<= 2000)> (<= 500)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-prepared` | Only work in progress can be recorded. |

### Show a block in another note (`compose.show`)

Shows a block in another note: live tracks changes; copy includes the source and date.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `vault.links` |
| Feature | `compose.show` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note they come from: its path in the vault or its lasting key (file:…) |
| `since` | `string (<= 40)` | No | The version returned by docmodel.get when these blocks were read |
| `block` | `string (<= 2000)` | Yes | Which block |
| `to` | `string (<= 1100)` | Yes | The note they go to |
| `at` | `string (<= 2000)` | No | The block beside which they go; without it the end of the note |
| `where` | `enum: before \| after \| end` | No | — |
| `toSince` | `string (<= 40)` | No | The version of that note in which at was read |
| `as` | `enum: live \| copy` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `key(work)` | Yes | The key of this piece of work, to take it back |
| `since` | `string (<= 40)` | Yes | The version after it was written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | Wait for the current move to finish. |
| `changed` | The blocks changed. Nothing moved. |
| `empty` | Choose blocks to move. |
| `gone` | The blocks are gone. Nothing moved. |
| `managed` | Move Orbit-managed content on its own page. |
| `no-note` | There is no such note. |
| `overlap` | Some of the selected blocks overlap. |
| `private` | This run read private content and can’t write to shared notes. |
| `same` | They stand there already. |
| `unsure` | The block is ambiguous. Nothing moved. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "since": "k3f9x2ab01",
    "block": "/7mq2c1xd",
    "to": "Projects/Estuary.md"
  }
}
```

### Split a note (`compose.split`)

Splits at one heading level, keeping the introduction and links to each new note.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `vault.links` |
| Feature | `compose.split` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note they come from: its path in the vault or its lasting key (file:…) |
| `since` | `string (<= 40)` | No | The version returned by docmodel.get when these blocks were read |
| `level` | `integer (1..6)` | No | The level of heading at which it is split; without it the highest that stands there more than once |
| `only` | `array<string (<= 2000)> (<= 200)` | No | — |
| `folder` | `string (<= 1000)` | No | The folder of the new notes; without it beside the old one |
| `leave` | `enum: nothing \| link \| live` | No | What stays in the old place; without it as in the settings. Where a link elsewhere can't be changed, a link always stays |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `key(work)` | Yes | The key of this piece of work, to take it back |
| `along` | `object` | Yes | What went along |
| `stayed` | `array<string (<= 500)> (<= 50)` | Yes | What stayed behind, and why |
| `twice` | `boolean` | Yes | Somebody changed the old note meanwhile, so the blocks stand in both notes |
| `made` | `array<object> (<= 200)` | Yes | The notes that were made |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | Wait for the current move to finish. |
| `changed` | The blocks changed. Nothing moved. |
| `empty` | Choose blocks to move. |
| `gone` | The blocks are gone. Nothing moved. |
| `managed` | Move Orbit-managed content on its own page. |
| `no-headings` | This note has no headings to split at. |
| `no-note` | There is no such note. |
| `overlap` | Some of the selected blocks overlap. |
| `private` | This run read private content and can’t write to shared notes. |
| `same` | They stand there already. |
| `unsure` | The block is ambiguous. Nothing moved. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "level": 2
  }
}
```

### Make a new note of blocks (`compose.take-out`)

Moves blocks to a new note and leaves a link if configured.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `vault.links` |
| Feature | `compose.take-out` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note they come from: its path in the vault or its lasting key (file:…) |
| `since` | `string (<= 40)` | No | The version returned by docmodel.get when these blocks were read |
| `blocks` | `array<string (<= 2000)> (<= 500)` | Yes | Which blocks; they keep their order |
| `title` | `string (<= 500)` | No | Title of the new note; without it its first heading or its first words |
| `folder` | `string (<= 1000)` | No | The folder of the new notes; without it beside the old one |
| `leave` | `enum: nothing \| link \| live` | No | What stays in the old place; without it as in the settings. Where a link elsewhere can't be changed, a link always stays |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `key(work)` | Yes | The key of this piece of work, to take it back |
| `along` | `object` | Yes | What went along |
| `stayed` | `array<string (<= 500)> (<= 50)` | Yes | What stayed behind, and why |
| `twice` | `boolean` | Yes | Somebody changed the old note meanwhile, so the blocks stand in both notes |
| `made` | `array<object> (<= 200)` | Yes | The notes that were made |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | Wait for the current move to finish. |
| `changed` | The blocks changed. Nothing moved. |
| `empty` | Choose blocks to move. |
| `gone` | The blocks are gone. Nothing moved. |
| `managed` | Move Orbit-managed content on its own page. |
| `no-note` | There is no such note. |
| `overlap` | Some of the selected blocks overlap. |
| `private` | This run read private content and can’t write to shared notes. |
| `same` | They stand there already. |
| `unsure` | The block is ambiguous. Nothing moved. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "since": "k3f9x2ab01",
    "blocks": [
      "/7mq2c1xd"
    ],
    "title": "Sediment cores"
  }
}
```

### Tell where blocks went (`compose.tell-moved`)

The module reports both writes so threads, tasks and links can follow.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `compose.follow` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(move)` | Yes | — |
| `from` | `key(file)` | Yes | The old note |
| `to` | `key(file)` | Yes | The note where they are |
| `version` | `string (<= 80)` | Yes | — |
| `blocks` | `array<object> (<= 500)` | Yes | — |
| `back` | `boolean` | No | It was taken back |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-prepared` | Verify both changes before recording the move. |

### Undo a rearrangement (`compose.undo`)

Undoes a move, split or join, restoring text, threads, tasks and links. Preserves and lists later edits.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `vault.links` |
| Feature | `compose.undo` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `key(work)` | Yes | The key of this piece of work, to take it back |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stayed` | `array<string (<= 500)> (<= 50)` | Yes | What stayed behind, and why |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-work` | No record on this device. |
