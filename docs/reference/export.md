# Export (`export`)

English | [简体中文](export.zh-CN.md) | [Reference index](README.md)

Turns a note into good-looking PDF, Word and Markdown, with live parts frozen.

| Property | Value |
| --- | --- |
| Module | `export` |
| Needs | [`component`](component.md), [`docmodel`](docmodel.md) |
| Availability | Always on |
| Platforms | 3 all, 14 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `export.open` | Export this note | — | `export.open` | A note is open |
| `export.run` | Export this note as last time | — | `export.open` | A note is open; Computer only |
| `export.run-word` | Export this note to Word | — | `export.open` | A note is open |

## Settings

### Extra CSS for PDF export (`export.pdf-custom-css`)

It comes after Orbit's own styles and touches only the exported file.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 20000)` |
| Who may set it | Person (all devices) |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `""` | Exported PDFs use no CSS of your own. |
| Text | Exported PDFs add the CSS you wrote. |

### Replace built-in PDF export (`export.replace-builtin-pdf`)

Orbit's export offers layout, fonts, headers and footers.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Main |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `true` | On this device, “Export to PDF” opens Orbit's export. |
| `false` | On this device, “Export to PDF” opens Obsidian's own export. |

## Operations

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
| `format` | `enum: pdf \| docx` | No | The format that is chosen at first |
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
