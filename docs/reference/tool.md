# Tools (`tool`)

English | [简体中文](tool.zh-CN.md) | [Reference index](README.md)

Agents make reversible changes straight away and ask once only when a decision is yours.

| Property | Value |
| --- | --- |
| Module | `tool` |
| Needs | [`ops`](ops.md) |
| Availability | Can be switched off |
| Platforms | 5 all, 1 different ([details](platforms.md)) |

## Operations

### Find out what can be done (`tool.get-help`)

Without about: whom you act for, the modules that are on, and the skills. With a skill: its text. With a module: its operations in a sentence each. With an operation: its fields, refusals and an example. With other words: the operations that fit best. Beside each operation stands whether you may do it alone, only after the person’s yes, or not, and why; the call itself is judged again.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `tool.help` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `about` | `string (<= 200)` | No | The name of a skill, a module or an operation, or words to look for |
| `part` | `integer (1..100)` | No | Which part of a long text; the first without it |
| `language` | `enum: zh \| en` | No | Language of the answer; that of Obsidian without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string (<= 6000)` | Yes | — |
| `parts` | `integer (1..100)` | Yes | How many parts there are |

#### Example

```json
{
  "input": {
    "about": "task.create"
  }
}
```
