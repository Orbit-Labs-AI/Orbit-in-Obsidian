# Logs and state (`logs`)

English | [简体中文](logs.zh-CN.md) | [Reference index](README.md)

Shows by program what agents and modules did and where each piece of work stands right now, for both people and agents.

| Property | Value |
| --- | --- |
| Module | `logs` |
| Needs | `events`, [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 6 not stated |

## Operations

### Clear local error log (`logs.clear-incidents`)

Clears local error and refusal entries on this device when clicked by the person; workspace acts are untouched.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `logs.incidents` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `clearedDays` | `integer (0..1000000)` | Yes | — |
| `clearedEntries` | `integer (0..1000000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `person-only` | Only the person in the window can clear local error logs. |

#### Example

```json
{
  "input": {}
}
```

### Clear local run traces (`logs.clear-runs`)

Clears local agent run traces on this device when clicked by the person; workspace acts are untouched.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `logs.runs` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `cleared` | `integer (0..1000000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `person-only` | Only the person in the window can clear local run traces. |

#### Example

```json
{
  "input": {}
}
```

### Record an error or refusal (`logs.record-incident`)

Records a module error, refused operation, job or sync failure in this device's bounded log without note text or secrets.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person, or agent after confirmation |
| Feature | `logs.incidents` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `at` | `date-time` | No | — |
| `kind` | `enum: error \| refused \| job \| sync \| agent` | Yes | — |
| `where` | `string (<= 160)` | Yes | — |
| `code` | `string (<= 80)` | Yes | — |
| `op` | `string (<= 120)` | No | — |
| `person` | `string (<= 80)` | No | Person ID |
| `agent` | `string (<= 80)` | No | Agent ID |
| `item` | `string (<= 500)` | No | Item or file key |
| `message` | `string (<= 400)` | Yes | — |
| `private` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `day` | `key(day)` | Yes | — |
| `id` | `string (<= 80)` | Yes | — |
| `trimmed` | `integer (0..1000000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself records program log entries. |

#### Example

```json
{
  "input": {
    "kind": "refused",
    "where": "task",
    "code": "unseen",
    "op": "task.delete",
    "message": "The record changed before deletion."
  }
}
```

### Record an agent run trace (`logs.record-run`)

Records an agent run's question summary, read sources, written acts and timestamps at start, checkpoint or end.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person, or agent after confirmation |
| Feature | `logs.runs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | — |
| `request` | `key(request)` | Yes | — |
| `agent` | `string (<= 80)` | Yes | Agent ID |
| `person` | `string (<= 80)` | Yes | Person ID |
| `started` | `date-time` | Yes | — |
| `ended` | `date-time \| null` | No | — |
| `outcome` | `enum: running \| answered \| stopped \| failed` | Yes | — |
| `why` | `string (<= 80) \| null` | No | — |
| `model` | `string (<= 200) \| null` | No | — |
| `question` | `string (<= 400)` | Yes | — |
| `read` | `array<object> (<= 64)` | No | — |
| `changed` | `array<object> (<= 64)` | No | — |
| `steps` | `integer (0..10000)` | No | — |
| `private` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself records program log entries. |

#### Example

```json
{
  "input": {
    "run": "run:demo1",
    "request": "request:demo1",
    "agent": "alphaino",
    "person": "ada",
    "started": "2026-12-29T03:00:00.000Z",
    "outcome": "answered",
    "question": "Summarize open tasks"
  }
}
```
