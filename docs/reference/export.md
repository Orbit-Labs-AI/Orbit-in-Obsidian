# Export (`export`)

English | [简体中文](export.zh-CN.md) | [Reference index](README.md)

Turns a note into good-looking PDF, Word and Markdown, with live parts frozen.

| Property | Value |
| --- | --- |
| Module | `export` |
| Needs | [`component`](component.md), [`docmodel`](docmodel.md) |
| Availability | Always on |
| Platforms | 7 all, 10 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `export.copy-markdown` | Copy as Markdown | — | `export.copy-markdown` | A note is open |
| `export.open` | Export this note | — | `export.open` | A note is open |
| `export.run` | Export this note as last time | — | `export.open` | A note is open; Computer only |
| `export.run-markdown` | Export this note to Markdown | — | `export.open` | A note is open |
| `export.run-word` | Export this note to Word | — | `export.open` | A note is open |

## Settings

### Extra CSS for PDF export (`export.pdf-custom-css`)

Custom CSS rules applied after Orbit's built-in print styles when exporting PDFs. Affects exported files only and never alters Obsidian's interface.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 20000)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `""` | Exported PDFs use no CSS of your own. |
| Text | Exported PDFs add the CSS you wrote. |

### Replace built-in PDF export (`export.replace-builtin-pdf`)

Routes “Export to PDF” on this device to Orbit's export dialog, adding layout, font, header, footer, and bookmark options. Disable to use Obsidian's built-in PDF export instead.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | On this device, “Export to PDF” opens Orbit's export. |
| `false` | On this device, “Export to PDF” opens Obsidian's own export. |

## Operations

### Copy as Markdown (`export.copy-markdown`)

Copies the selected words, or the whole note, as Markdown for a mail, a chat or GitHub, without what is private.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `clipboard`, `files`, `vault.links` |
| Feature | `export.markdown-copy` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Which note |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `copied` | `enum: note \| selection` | Yes | — |
| `left` | `array<string (<= 40)> (<= 40)` | Yes | Which kinds were left out |

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | The place is no longer in the note. |
| `no-note` | There is no such note. |
| `unsafe` | Orbit could not verify what would leave the vault. Nothing was exported. |

#### Example

```json
{
  "input": {
    "path": "Guide/Harbour.md"
  }
}
```

### Get Markdown for others (`export.get-markdown`)

Writes a note, or a part of it, as Markdown that reads well on GitHub, in another editor or in a mail, and lists what was left out and what goes along. It writes no file and sends nothing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files`, `vault.links` |
| Feature | `export.markdown` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `at` | `string (<= 2000)` | No | Only this block or section, as docmodel.get or docmodel.get-outline named it |
| `reader` | `enum: github \| plain` | No | For whom; left out, GitHub and the like |
| `properties` | `array<string (<= 200)> (<= 200)` | No | Properties of the note that go along; left out, none |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string (<= 5000000)` | Yes | The Markdown for others |
| `stays` | `array<object> (<= 40)` | Yes | What was left out |
| `files` | `array<object> (<= 5000)` | Yes | Pictures and files that have to go along |
| `notes` | `array<string (<= 1100)> (<= 5000)` | Yes | Other notes whose words are in it |
| `addresses` | `array<string (<= 4000)> (<= 10000)` | Yes | Web addresses that stand in it |

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | The place is no longer in the note. |
| `no-note` | There is no such note. |
| `unsafe` | Orbit could not verify what would leave the vault. Nothing was exported. |

#### Example

```json
{
  "input": {
    "file": "Guide/Harbour.md",
    "reader": "github"
  }
}
```

### Export this note (`export.open`)

Opens the export dialog to choose format, pages and paper; no file is written yet.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `export.pdf-dialog` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 4000)` | No | A note or a folder |
| `paths` | `array<string (<= 4000)> (<= 20000)` | No | Several notes or folders |
| `format` | `enum: pdf \| docx \| md` | No | The format that is chosen at first |
| `quick` | `boolean` | No | Without the dialog: a PDF with the last options |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-notes` | There are no notes to export. |

#### Example

```json
{
  "input": {
    "path": "Guide/Harbour.md",
    "format": "pdf"
  }
}
```

### Remember the export options (`export.remember`)

Remembers on this device the options and the folder of the last export.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `export.pdf-replace` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `options` | `json` | Yes | The options and the folder of this time |

#### Answer

No output.
