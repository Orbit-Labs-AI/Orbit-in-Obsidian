# Diagrams (`diagram`)

English | [简体中文](diagram.zh-CN.md) | [Reference index](README.md)

Draws Mermaid diagrams in the workspace's colors, heatmaps and folder maps, and checks syntax.

| Property | Value |
| --- | --- |
| Module | `diagram` |
| Needs | [`component`](component.md) |
| Availability | Can be switched off |
| Platforms | 13 all, 4 different ([details](platforms.md)) |

## Settings

### Scale diagrams to fit width (`diagram.fit-width`)

Automatically scales oversized diagrams down to fit the note text width. You can still inspect full details using the full-size view button.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Diagrams that are too wide shrink to the width of the text. |
| `false` | Diagrams that are too wide keep their size and scroll sideways. |

### Diagram full-size button (`diagram.full-size-button`)

Displays a full-size button in the top-right corner of each diagram to open an interactive zoom-and-pan dialog. Disabling hides the button only.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Diagrams have a full-size button in the corner. |
| `false` | Diagrams don't have a full-size button in the corner. |

### Use Orbit theme for diagrams (`diagram.orbit-theme`)

Applies Orbit's theme-matched color palette to Mermaid and Orbit diagrams in notes. Disable to keep each diagram's default colors.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Diagrams use Orbit's colors. |
| `false` | Diagrams use their own colors. |

## Operations

### Check diagram syntax (`diagram.check`)

Check whether Mermaid diagrams, heatmaps and folder maps in a note or text can be drawn, reporting error line and column numbers.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `diagram.check` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | `string (<= 1000000)` | Yes | Note path or diagram source text |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100) \| null` | Yes | Checked note path, or null for inline source |
| `engine` | `string (<= 40)` | Yes | Diagram engine name |
| `blocks` | `integer (0..100000)` | Yes | Number of blocks checked |
| `failed` | `integer (0..100000)` | Yes | Number of failed blocks |
| `results` | `array<object> (<= 100000)` | Yes | Per-block check results |

#### Example

```json
{
  "input": {
    "target": "flowchart LR\n  A --> B"
  }
}
```

### Redraw diagrams (`diagram.redraw`)

Redraw every open diagram using the active theme and settings.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `diagram.settings` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `all` | `boolean` | No | Also claim diagrams not yet wrapped |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ok` | `boolean` | Yes | Whether redraw was triggered |

#### Example

```json
{
  "input": {}
}
```

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `diagram.fit` | Fit diagrams to the note column width | `diagram.fit-width` | Automatically scales oversized diagrams down to fit the note text width. You can still inspect full details using the full-size view button. |
