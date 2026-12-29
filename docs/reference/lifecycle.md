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
| `lifecycle.archive` | Archive this note | — | — | — |
| `lifecycle.restore` | Restore this archived note | — | — | — |

## Settings

### Days to keep archived files (`lifecycle.archive-days`)

Orbit reminds you to review archived files after this many days (0 keeps them for good).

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

Subfolders are kept, and an archived note can be restored.

| Property | Value |
| --- | --- |
| Normal | `"Archive"` |
| Type and limits | `string (<= 200)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `"Archive"` | Archived notes move to Archive. |

### Attachment lists (`lifecycle.attachment-lists`)

Orbit keeps these JSON lists in step with the attachments in their folder: path, former names and the notes that use them.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<text> (<= 8)` |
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
| `action` | `enum: archive \| delete` | Yes | Archive or delete |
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
| `uncopied` | `integer (0..10000000)` | No | Files too large for a copy, which only the trash can bring back |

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
