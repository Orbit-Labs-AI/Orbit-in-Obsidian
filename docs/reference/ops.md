# Operations (`ops`)

English | [简体中文](ops.zh-CN.md) | [Reference index](README.md)

Declares every operation once and checks, runs and records each call, whoever makes it.

| Property | Value |
| --- | --- |
| Module | `ops` |
| Needs | [`runtime`](runtime.md) |
| Availability | — |
| Platforms | 9 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `ops.undo` | Undo Orbit's last change | — | — | — |

## Operations

### Approve this plan (`ops.agree`)

Approve this plan

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `ops.dispatch` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `question` | `key(question)` | Yes | — |

#### Answer

No output.

### Resolve a conflict (`ops.resolve-conflict`)

Resolve a conflict

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `sync.conflict-card` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `string (<= 160)` | Yes | — |
| `key` | `string (<= 300)` | Yes | — |
| `field` | `string (<= 300)` | No | — |
| `member` | `string (<= 300)` | No | — |
| `take` | `string (<= 100)` | Yes | — |

#### Answer

No output.

### Undo (`ops.undo`)

Undo

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `ops.undo` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `act` | `string (<= 100)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `undone` | `integer (0..1000000)` | Yes | — |
| `kept` | `array<string (<= 1000)> (<= 1000000)` | Yes | — |
