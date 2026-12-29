# File register (`document`)

English | [简体中文](document.zh-CN.md) | [Reference index](README.md)

Gives a file a lasting key when its sharing scope is known. A private path never goes into a shared key.

| Property | Value |
| --- | --- |
| Module | `document` |
| Needs | [`docmodel`](docmodel.md), [`store`](store.md) |
| Availability | Always on |
| Platforms | 10 not stated |

## Settings

### Excluded folders (`document.excluded-folders`)

Orbit does not create or change notes here. You can still read and comment.

| Property | Value |
| --- | --- |
| Normal | `["Templates","Attachments","Tools","Memory","Guides","Collaboration"]` |
| Type and limits | `array<string> (<= 100)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `[]` | Orbit excludes no additional folders. |
| 1 item | Orbit leaves notes in A unchanged. |
| Multiple items | Orbit leaves notes in … and … unchanged. |

### Scanned folders (`document.watched-folders`)

Orbit looks for tasks, mentions and reviews only in these folders.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<text> (<= 100)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `[]` | Orbit reads the notes in the whole vault. |
| 1 item | Orbit reads only the notes in A. |
| Multiple items | Orbit reads only the notes in … and …. |

### Write file key in properties (`document.write-page-id`)

Renamed notes are recognized without it; switch it on only if another program needs the key.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Orbit writes a file key into the properties of every note. |
| `false` | Orbit keeps file keys out of the notes. |

## Operations

### Ensure file key (`document.ensure-key`)

Returns the lasting key of a vault file, creating one in the store on first need or restoring its old key if the file returned.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `document.move-tracking` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Vault-relative file path using forward slashes |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | Lasting file key (file:…) |
| `created` | `boolean` | Yes | True when a new key was created |

#### Refusals

| Code | Meaning |
| --- | --- |
| `private` | Orbit cannot safely register this file. Check where the file is stored and who shares it. |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### Resolve file key or path (`document.get-key`)

Resolves a file key to its current path and state, or looks up the key of a vault path without creating one.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `document.move-tracking` |

#### Input

`object`

#### Answer

`union (4)`

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### Save device file snapshot (`document.save-snapshot`)

Stores this device's last-seen file sizes and timestamps so offline moves can be detected on next start.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `document.move-tracking` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `string (<= 5000000)` | Yes | — |

#### Answer

No output.

### Change file register entries (`document.update-register`)

Updates registered file paths after renames, folder moves, deletions, returns, or merged duplicate keys in one act.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `document.move-tracking` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `privateMoves` | `array<object> (<= 5000)` | No | — |
| `moved` | `array<object> (<= 5000)` | No | — |
| `deleted` | `array<string (<= 1000)> (<= 5000)` | No | — |
| `missing` | `array<string (<= 1000)> (<= 5000)` | No | — |
| `restored` | `array<string (<= 1000)> (<= 5000)` | No | — |
| `merged` | `array<object> (<= 5000)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `moved` | `integer (0..5000)` | Yes | — |
| `deleted` | `integer (0..5000)` | Yes | — |
| `restored` | `integer (0..5000)` | Yes | — |
| `merged` | `integer (0..5000)` | Yes | — |
