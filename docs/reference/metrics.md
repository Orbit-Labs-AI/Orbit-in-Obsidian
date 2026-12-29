# Statistics (`metrics`)

English | [简体中文](metrics.zh-CN.md) | [Reference index](README.md)

Counts writing, tasks, comments, decisions and reviews, each number with its definition.

| Property | Value |
| --- | --- |
| Module | `metrics` |
| Needs | `events`, [`store`](store.md), [`ui`](ui.md) |
| Availability | Can be switched off |
| Platforms | 37 all, 3 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `metrics.open` | Open statistics | — | — | — |

## Operations

### List how metrics are counted (`metrics.list-definitions`)

Every metric that can be counted here, with its name, unit and definition. Read what a number counts before quoting it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `metrics.agent-read` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `metrics` | `array<object> (<= 200)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```
