# Notes and files (`document`)

English | [简体中文](document.zh-CN.md) | [Reference index](README.md)

Gives a file a lasting key when its sharing scope is known. A private path never goes into a shared key.

| Property | Value |
| --- | --- |
| Module | `document` |
| Needs | [`docmodel`](docmodel.md), [`store`](store.md) |
| Availability | Always on |
| Platforms | 9 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `document.create` | New note | — | `document.create` | — |

## Settings

### Excluded folders (`document.excluded-folders`)

Folders skipped by Orbit during scanning (such as templates or attachments). Notes in these folders are excluded from tasks, mentions, reviews, and automatic author properties, but you can still edit them yourself or ask your agent in a private chat.

| Property | Value |
| --- | --- |
| Normal | `["Templates","Attachments","Tools","Memory","Guides","Collaboration"]` |
| Type and limits | `array<string> (<= 100)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `[]` | Orbit excludes no additional folders. |
| 1 item | Orbit skips automatic edits in A. |
| Multiple items | Orbit skips automatic edits in … and …. |

### Scanned folders (`document.watched-folders`)

Limits where Orbit scans for tasks, mentions, and reviews; leave empty to scan the entire vault. Notes outside these folders are not included in boards or reminders.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<string> (<= 100)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `[]` | Orbit reads the notes in the whole vault. |
| 1 item | Orbit reads only the notes in A. |
| Multiple items | Orbit reads only the notes in … and …. |

### Write file key in properties (`document.write-page-id`)

Writes a stable file key into every note's properties. Orbit tracks renamed notes even with this disabled; enable it only if external tools require the key.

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

### Check whether Orbit reads this note (`document.check`)

Says whether Orbit looks for tasks and mentions in this note and, if not, why and which setting decides it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `document.scan-scope` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Vault-relative file path using forward slashes |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reads` | `boolean` | Yes | — |
| `why` | `enum: hidden \| archive \| excluded \| outside \| null` | Yes | — |
| `setting` | `string (<= 80) \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### Check title and place of a new note (`document.check-name`)

Says where the note would be made, or what is wrong with title or folder. The rules of every system count.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `document.create-attributed` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `title` | `string (<= 300)` | Yes | The title, which is also the name of the file, without .md |
| `path` | `string (<= 1000)` | No | In which folder; a note stands for its folder, and empty means the top of the vault |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000) \| null` | Yes | Vault-relative file path using forward slashes |
| `problem` | `enum (8) \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "title": "Harbour plan",
    "path": "Projects"
  }
}
```

### New note (`document.create`)

Makes a note in a folder and never replaces a file. In a team it can name co-authors at once.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; allowed in note buttons; uses `files` |
| Feature | `document.agent-create-update` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `title` | `string (<= 300)` | Yes | The title, which is also the name of the file, without .md |
| `path` | `string (<= 1000)` | No | In which folder; a note stands for its folder, and empty means the top of the vault |
| `text` | `string (<= 1000000)` | No | Its Markdown; left out, the note is empty |
| `authors` | `array<string (<= 80)> (<= 50)` | No | Co-authors of a team note, excluding yourself |
| `creditMe` | `boolean` | No | Credit yourself on this shared note only, from the New note window. Does not change team settings. |
| `key` | `string (<= 200)` | No | A name for this piece of work: asked twice, the note is made once |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Vault-relative file path using forward slashes |
| `version` | `string (<= 80)` | Yes | Version of the text, for docmodel.patch |
| `missed` | `array<string (<= 80)> (<= 50)` | Yes | Co-authors who couldn’t be written into the properties |

#### Refusals

| Code | Meaning |
| --- | --- |
| `character` | A title can’t contain \ / : * ? " < > \|, which some devices refuse in file names. |
| `empty` | Enter a title. |
| `ending` | A title can’t end in a period or a space, which Windows refuses. |
| `left-alone` | Orbit creates no notes in this folder. You can change the excluded folders in the settings. |
| `long` | The title is too long. Shorten it. |
| `no-folder` | There is no such folder. |
| `reserved` | Windows reserves this name. Choose another title. |
| `taken` | This folder already has a note with this title. |

#### Example

```json
{
  "input": {
    "title": "Harbour plan",
    "path": "Projects",
    "text": "First thoughts."
  }
}
```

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

### Import from an older store: Registered files (`document.import-files`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `document.move-tracking` |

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

### Import into this personal vault: Registered files (`document.import-files-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `document.move-tracking` |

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
