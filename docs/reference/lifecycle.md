# Archive and delete (`lifecycle`)

English | [简体中文](lifecycle.zh-CN.md) | [Reference index](README.md)

Archives, deletes and restores files together with what belongs to them.

| Property | Value |
| --- | --- |
| Module | `lifecycle` |
| Needs | [`document`](document.md) |
| Availability | Can be switched off |
| Platforms | 10 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `lifecycle.archive` | Archive | — | `lifecycle.archive` | A note is open |
| `lifecycle.restore` | Restore | — | `lifecycle.restore` | A note is open |

## Settings

### Archive retention period (`lifecycle.archive-days`)

Number of days before Orbit reminds you to decide whether to delete archived files; set to 0 to keep archived files indefinitely without reminders. Expired files are never deleted automatically.

| Property | Value |
| --- | --- |
| Normal | `0` |
| Type and limits | `integer (0..3650)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `0` | Archived files are kept for good. |
| `10` | Orbit reminds you to clean up archived files after 10 days. |

### Archive folder (`lifecycle.archive-folder`)

Destination folder for archived notes (defaults to Archive). Original subfolder structure is preserved, and archived notes can be restored to their previous path at any time.

| Property | Value |
| --- | --- |
| Normal | `"Archive"` |
| Type and limits | `string (<= 200)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `"Archive"` | Archived notes move to Archive. |

### Attachment manifests (`lifecycle.attachment-lists`)

Paths of JSON manifests automatically kept up to date by Orbit for folder attachments, recording current paths, former names, and referencing notes.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<string> (<= 8)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `[]` | Orbit keeps no attachment list. |
| 1 item | Orbit keeps the attachment list A. |
| Multiple items | Orbit keeps … and …. |

## Operations

### Archive (`lifecycle.archive`)

Moves files and folders to the archive together with the records that the preview named, as one act that ops.undo takes back. An archive folder of the same name is joined, a name that is taken gets the date, and links of other notes stay as they are. Pass the stamp of the preview, and its revisions as expect.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; uses `files` |
| Feature | `lifecycle.archive` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | No | Path in the vault |
| `paths` | `array<string (<= 1000)> (<= 500)` | No | Several files and folders at once |
| `stamp` | `string (<= 40)` | Yes | The stamp of the preview that the person saw |
| `keep` | `array<string (<= 200)> (<= 5000)` | No | Records to leave behind |
| `stay` | `array<string (<= 1000)> (<= 5000)` | No | Attachments to leave where they are |
| `to` | `string (<= 1000)` | No | A folder inside the archive; without it the former folders are kept |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tickets` | `array<key(move)> (<= 500)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `outdated` | Something changed since the preview. Look at it again. |

### Delete (`lifecycle.delete`)

Moves files and folders to the trash that Obsidian is set to, together with the records that the preview named. Pass its stamp, and its revisions as expect.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; uses `files` |
| Feature | `lifecycle.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | No | Path in the vault |
| `paths` | `array<string (<= 1000)> (<= 500)` | No | Several files and folders at once |
| `stamp` | `string (<= 40)` | Yes | The stamp of the preview that the person saw |
| `keep` | `array<string (<= 200)> (<= 5000)` | No | Records to leave behind |
| `stay` | `array<string (<= 1000)> (<= 5000)` | No | Attachments to leave where they are |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tickets` | `array<key(move)> (<= 500)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `outdated` | Something changed since the preview. Look at it again. |

### Preview what goes with a file (`lifecycle.impact`)

Shows where files and folders go, which linked records can go along, what stays and why, and which modules could not answer.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `lifecycle.preview-impact` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `action` | `enum: archive \| delete \| restore` | Yes | Archive, delete or restore |
| `path` | `string (<= 1000)` | No | Path in the vault |
| `paths` | `array<string (<= 1000)> (<= 500)` | No | Several files and folders at once |
| `to` | `string (<= 1000)` | No | Path in the vault |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stamp` | `string (<= 40)` | Yes | The stamp of the preview that the person saw |
| `roots` | `array<object> (<= 500)` | Yes | — |
| `records` | `array<object> (<= 5000)` | Yes | — |
| `unknown` | `array<string (<= 80)> (<= 100)` | Yes | — |
| `expect` | `array<string (<= 20000)> (<= 20000)` | Yes | — |
| `attachments` | `array<object> (<= 5000)` | No | Missing while it isn’t known what other notes use |
| `links` | `integer (0..10000000)` | No | How many other notes link here |
| `goes` | `enum: archive \| vault \| system \| gone \| back` | No | — |
| `uncopied` | `integer (0..10000000)` | No | Files without a local copy after deletion |

#### Refusals

| Code | Meaning |
| --- | --- |
| `outdated` | Something changed since the preview. Look at it again. |

#### Example

```json
{
  "input": {
    "path": "Plans/Launch.md",
    "action": "archive"
  }
}
```

### Import from an older store: Archivings and deletions (`lifecycle.import-moves`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `lifecycle.restore` |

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

### Import into this personal vault: Archivings and deletions (`lifecycle.import-moves-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `lifecycle.restore` |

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

### Import from an older store: What became of an archiving or deletion (`lifecycle.import-outcomes`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `lifecycle.restore` |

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

### Import into this personal vault: What became of an archiving or deletion (`lifecycle.import-outcomes-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `lifecycle.restore` |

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

### List what is out of order (`lifecycle.list-finds`)

Items without their note, stopped moves, notes that exist twice, unused and expired files, as far as the caller may decide about them. It changes nothing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `lifecycle.health-check` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `enum: loose \| stopped \| twice \| unused \| expired \| list` | No | — |
| `limit` | `integer (1..200)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stamp` | `string (<= 40)` | Yes | The stamp of the preview that the person saw |
| `counts` | `array<object> (<= 6)` | Yes | — |
| `loose` | `array<object> (<= 200)` | Yes | — |
| `files` | `array<object> (<= 200)` | Yes | — |
| `waits` | `object \| null` | Yes | What has to be ready before the rest can be checked |
| `expect` | `array<string (<= 20000)> (<= 20000)` | Yes | — |

#### Example

```json
{
  "input": {
    "of": "loose"
  }
}
```

### List what was archived and deleted (`lifecycle.list-moves`)

Newest first, with who did it, what became of it and whether it can come back.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `lifecycle.settle-and-retry` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `search` | `string (<= 200)` | No | — |
| `since` | `date-time` | No | — |
| `limit` | `integer (1..200)` | No | — |
| `device` | `string (<= 80)` | No | — |
| `state` | `enum: open \| away` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rows` | `array<object> (<= 200)` | Yes | — |
| `all` | `integer (0..10000000)` | Yes | — |

#### Example

```json
{
  "input": {
    "limit": 20
  }
}
```

### Note the copies of a deletion (`lifecycle.note-copies`)

Remembers on this device which copies were kept before a deletion.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `lifecycle.restore` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ticket` | `key(move)` | Yes | Key of an archiving or deletion |
| `files` | `array<object> (<= 5000)` | Yes | — |

#### Answer

No output.

### Open the preview (`lifecycle.open`)

Shows the person what would be archived, deleted or restored. Nothing changes before the person agrees.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `lifecycle.preview-impact` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `action` | `enum: archive \| delete \| restore` | Yes | Archive, delete or restore |
| `path` | `string (<= 1000)` | No | Path in the vault |
| `paths` | `array<string (<= 1000)> (<= 500)` | No | Several files and folders at once |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "action": "archive",
    "paths": [
      "Plans",
      "Notes/Old.md"
    ]
  },
  "output": {
    "shown": "here"
  }
}
```

### Record what became of the file (`lifecycle.receipt`)

Only the device that handled the file can report the result.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `lifecycle.crash-safe` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ticket` | `key(move)` | Yes | Key of an archiving or deletion |

#### Answer

No output.

### Restore (`lifecycle.restore`)

Brings archived or deleted files back to where they were, with the records that went with them. Preview with lifecycle.impact and action restore.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; uses `files` |
| Feature | `lifecycle.restore` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | No | Path in the vault |
| `paths` | `array<string (<= 1000)> (<= 500)` | No | Several files and folders at once |
| `stamp` | `string (<= 40)` | Yes | The stamp of the preview that the person saw |
| `keep` | `array<string (<= 200)> (<= 5000)` | No | Records to leave behind |
| `stay` | `array<string (<= 1000)> (<= 5000)` | No | Attachments to leave where they are |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tickets` | `array<key(move)> (<= 500)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `outdated` | Something changed since the preview. Look at it again. |

### Check an archiving or deletion (`lifecycle.result`)

Says where the file is now, or why it stayed. ops.undo with this act takes back file and records together.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `lifecycle.crash-safe` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ticket` | `key(move)` | Yes | Key of an archiving or deletion |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum (7)` | Yes | — |
| `destination` | `string (<= 1000)` | Yes | Path in the vault |
| `act` | `string (<= 100)` | Yes | — |

### Try again (`lifecycle.retry`)

Goes on with an archiving, deletion or return that stopped, on the device that began it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `lifecycle.settle-and-retry` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ticket` | `key(move)` | Yes | Key of an archiving or deletion |

#### Answer

No output.

### Decide about items without their note (`lifecycle.settle`)

Archives, deletes, keeps or hangs on another note what lifecycle.list-finds named. Pass its stamp and expect.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; uses `files` |
| Feature | `lifecycle.settle-and-retry` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `stamp` | `string (<= 40)` | Yes | The stamp of the preview that the person saw |
| `items` | `array<object> (<= 200)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `settled` | `integer (0..200)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `outdated` | Something changed since the preview. Look at it again. |
