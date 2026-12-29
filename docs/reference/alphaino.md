# AlphainO (`alphaino`)

English | [简体中文](alphaino.zh-CN.md) | [Reference index](README.md)

Is the agent that lives in Orbit: chats, tools through the operations, answers written into the block.

| Property | Value |
| --- | --- |
| Module | `alphaino` |
| Needs | `context`, `logs`, [`model`](model.md), [`ops`](ops.md) |
| Availability | — |
| Platforms | 13 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `alphaino.open` | Open a chat with AlphainO | — | — | — |

## Settings

### Length of answers (`alphaino.answer-length`)

Guidance for AlphainO; what the question itself asks for comes first.

| Property | Value |
| --- | --- |
| Normal | `as-needed` (As needed) |
| Type and limits | `as-needed` (As needed), `short` (Short), `thorough` (Thorough) |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `as-needed` (As needed) | AlphainO answers as long as the question needs. |
| `short` (Short) | AlphainO answers briefly. |
| `thorough` (Thorough) | AlphainO answers thoroughly. |

### Enter sends (`alphaino.enter-sends`)

Decides whether Enter sends or makes a new line in a chat.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | In a chat with AlphainO, Enter sends and Shift+Enter makes a new line. |
| `false` | In a chat with AlphainO, Enter makes a new line and Mod+Enter sends. |

### Instructions for AlphainO (`alphaino.instructions`)

It reads them before every question.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 4000)` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `""` | AlphainO has no instructions to read before it answers me. |
| Text | Before it answers me, AlphainO reads my instructions. |
