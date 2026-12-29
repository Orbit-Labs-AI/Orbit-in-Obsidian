# Export (`export`)

English | [简体中文](export.zh-CN.md) | [Reference index](README.md)

Turns a note into good-looking PDF, Word and Markdown, with live parts frozen.

| Property | Value |
| --- | --- |
| Module | `export` |
| Needs | `component`, [`docmodel`](docmodel.md) |
| Availability | Always on |
| Platforms | 18 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `export.open` | Export this note | — | — | — |
| `export.run` | Export this note as last time | — | — | — |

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
