# Settings (`config`)

English | [简体中文](config.zh-CN.md) | [Reference index](README.md)

One entry, one page for each kind, found in one's own words.

| Property | Value |
| --- | --- |
| Module | `config` |
| Needs | [`runtime`](runtime.md), [`store`](store.md) |
| Availability | Always on |
| Platforms | 14 all, 2 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `config.open` | Find in settings | — | `config.open` | — |

## Settings

### Keep this device's appearance (`config.keep-own-appearance`)

Keeps this device's theme, colors, fonts, and CSS snippets independent from team appearance updates. Disable to follow the team's appearance again.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `true` | When the team changes its appearance, this device keeps its own. |
| `false` | When the team changes its appearance, this device follows. |

## Operations

### Begin the first start (`config.begin-start`)

Says whether this device is starting for the first time or has settings not yet told of on the first page; if Obsidian ended before it was closed, it comes once more.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `config.first-start` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `settings` | `array<string (<= 160)> (<= 200)` | Yes | — |
| `welcome` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `show` | `boolean` | Yes | — |
| `again` | `boolean` | Yes | — |
| `settings` | `array<string (<= 160)> (<= 200)` | Yes | — |

### Finish the first start (`config.finish-start`)

Notes which settings stood on the first page when it was closed; usage data is sent only after it was told of.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `config.first-start` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `settings` | `array<string (<= 160)> (<= 200)` | Yes | — |

#### Answer

No output.

### Find in settings (`config.open`)

Opens Orbit in Obsidian in Obsidian's settings, at a page or a setting if one is named.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `config.unified-settings` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `page` | `string (<= 40)` | No | — |
| `setting` | `string (<= 160)` | No | — |

#### Answer

No output.

### Revert to team appearance (`config.revert-appearance`)

Clears local appearance overrides and follows the team appearance again.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `config.own-appearance` |

#### Input

No input.

#### Answer

No output.

### Save device appearance overrides (`config.save-appearance-state`)

Saves this device's personal appearance overrides on top of team appearance.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `config.own-appearance` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `overrides` | `json` | No | — |
| `base` | `json` | No | — |
| `saved` | `json` | No | — |
| `hotkeysBase` | `json` | No | — |

#### Answer

No output.

### Share an Obsidian settings file (`config.share-obsidian`)

Shares a scrubbed Obsidian settings file, theme, or snippet with the team.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; Team space; Maintainer |
| Feature | `config.obsidian-shared` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 240)` | Yes | — |
| `content` | `string (<= 500000)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 240)` | Yes | — |
| `removed` | `array<string (<= 200)> (<= 1000)` | Yes | — |

### Change settings (`config.update`)

Change settings

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `config.unified-settings` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `set` | `record<string, json>` | Yes | — |
| `for` | `enum: team \| person \| device` | Yes | — |
| `lock` | `boolean` | No | — |

#### Answer

No output.
