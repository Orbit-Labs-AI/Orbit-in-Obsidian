# UI kit (`ui`)

English | [简体中文](ui.zh-CN.md) | [Reference index](README.md)

Orbit's interface and the look of the window.

| Property | Value |
| --- | --- |
| Module | `ui` |
| Needs | [`runtime`](runtime.md) |
| Availability | Always on |
| Platforms | 17 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `ui.newest-message` | Go to the newest message | — | `ui.newest-message` | — |
| `ui.use-orbit-look` | Use Orbit's own look | — | `ui.set-look` | — |
| `ui.use-own-theme` | Go back to my own theme | — | `ui.set-look` | — |

## Settings

### Interface language (`ui.language`)

Sets the language of Orbit's buttons, menus and messages.

| Property | Value |
| --- | --- |
| Normal | `obsidian` (Same as Obsidian) |
| Type and limits | `obsidian` (Same as Obsidian), `zh-CN` (Simplified Chinese), `en` (English) |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `obsidian` (Same as Obsidian) | Orbit speaks the same language as Obsidian; notes are never translated. |
| `zh-CN` (Simplified Chinese) | Orbit speaks Simplified Chinese; notes are never translated. |
| `en` (English) | Orbit speaks English; notes are never translated. |

## Operations

### Go to the newest message (`ui.newest-message`)

Moves the keyboard focus to the newest message in the window, so its action (such as Undo) can be used with the keyboard too, also from a note.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `ui.components` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `focused` | `boolean` | Yes | Whether there was a message |

#### Example

```json
{
  "input": {}
}
```

### Change the look of the window (`ui.set-look`)

Puts Orbit's own look on the window of Obsidian, or the person's own theme again. Answers which one was on before; if it is on already, nothing changes. If it fails, everything stays as it was.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; uses `themes`, `surroundings` |
| Feature | `ui.look` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `look` | `enum: orbit \| own` | Yes | Which one to wear |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `before` | `enum: orbit \| own` | Yes | Which one was on before |
| `theme` | `string (<= 300)` | Yes | The theme from before by its name in Obsidian; empty for Obsidian's own look |
| `kept` | `array<enum: theme.css \| manifest.json> (<= 2)` | Yes | Files in the theme folder Orbit that the person has changed; they were left as they are |

#### Refusals

| Code | Meaning |
| --- | --- |
| `failed` | The files could not be written, or Obsidian did not put the theme on. Nothing has changed. |
| `off` | This version of Obsidian doesn't let Orbit change the theme; it is chosen in its settings. |

#### Example

```json
{
  "input": {
    "look": "orbit"
  }
}
```

### Remember one's own theme (`ui.update-look`)

Notes on this device which theme was there before Orbit's look, for the way back.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `ui.look` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `own` | `string (<= 300)` | No | The theme from before Orbit's look; empty for Obsidian's own |
| `told` | `string (<= 40)` | No | — |

#### Answer

No output.
