# Logs and state (`logs`)

English | [简体中文](logs.zh-CN.md) | [Reference index](README.md)

Shows by program what agents and modules did and where each piece of work stands right now, for both people and agents.

| Property | Value |
| --- | --- |
| Module | `logs` |
| Needs | `events`, [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 5 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `logs.open` | Open Logs and state | — | `logs.open` | — |
| `logs.open-state` | Open current state | — | `logs.open` | — |

## Operations

### Clear device error log (`logs.clear-incidents`)

Clears error and refusal entries on this device when clicked by the person; workspace acts are untouched.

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
| `person-only` | Only the person in the window can clear this device’s error log. |

#### Example

```json
{
  "input": {}
}
```

### Clear device run traces (`logs.clear-runs`)

Clears agent run traces on this device when clicked by the person; workspace acts are untouched.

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
| `person-only` | Only the person in the window can clear this device’s run traces. |

#### Example

```json
{
  "input": {}
}
```

### Build a report excerpt (`logs.export-report`)

Formats a chosen slice of logs, runs and state for copying; strips names, paths and contents unless the person ticks them in.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `logs.report` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `day` | `date` | No | Which day to load; today if omitted |
| `kind` | `enum: mine \| agent \| incoming \| failed` | No | Filter by kind |
| `person` | `string (<= 80)` | No | Person ID |
| `agent` | `string (<= 80)` | No | Agent ID |
| `item` | `string (<= 500)` | No | Item or file key |
| `runs` | `array<string> (<= 20)` | No | — |
| `includeState` | `boolean` | No | Include current state summary |
| `includeNames` | `boolean` | No | Include member names, paths and titles (off by default) |
| `includeContents` | `boolean` | No | Include question summaries and error messages (off by default) |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string (<= 128000)` | Yes | — |
| `bytes` | `integer (0..128000)` | Yes | — |
| `redacted` | `object` | Yes | — |
| `counts` | `object` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `agent-unredacted` | An agent may only read a redacted report, never names or contents. |

#### Example

```json
{
  "input": {
    "day": "2026-12-29",
    "includeState": true
  }
}
```

### Read one agent run (`logs.get-run`)

Returns one agent run's question, read sources, written acts, duration, cost and outcome.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `logs.runs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | No | — |
| `request` | `key(request)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | — |
| `request` | `key(request)` | Yes | — |
| `agent` | `string (<= 80)` | Yes | Agent ID |
| `person` | `string (<= 80)` | Yes | Person ID |
| `started` | `date-time` | Yes | — |
| `ended` | `date-time \| null` | Yes | — |
| `durationMs` | `integer (>= 0) \| null` | Yes | — |
| `outcome` | `enum: running \| answered \| stopped \| failed` | Yes | — |
| `why` | `string (<= 80) \| null` | Yes | — |
| `model` | `string (<= 200) \| null` | Yes | — |
| `question` | `string (<= 400)` | Yes | — |
| `read` | `array<object> (<= 64)` | Yes | — |
| `changed` | `array<object> (<= 64)` | Yes | — |
| `steps` | `integer (0..10000)` | Yes | — |
| `answer` | `string (<= 500) \| null` | Yes | Item or file key |
| `answerState` | `string (<= 40) \| null` | Yes | — |
| `usage` | `object \| null` | Yes | — |
| `private` | `boolean` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-found` | This run trace was not found on this device. |

#### Example

```json
{
  "input": {
    "run": "run:demo1"
  }
}
```

### List log entries (`logs.list`)

Lists what I did, what my agents did, incoming changes and failures one day at a time, enforcing privacy.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `logs.acts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `day` | `date` | No | Which day to load; today if omitted |
| `kind` | `enum: mine \| agent \| incoming \| failed` | No | Filter by kind |
| `person` | `string (<= 80)` | No | Person ID |
| `agent` | `string (<= 80)` | No | Agent ID |
| `item` | `string (<= 500)` | No | Item or file key |
| `before` | `string (<= 300)` | No | Cursor returned by the previous page |
| `limit` | `integer (1..200)` | No | Max entries, 50 by default |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `day` | `date` | Yes | — |
| `entries` | `array<object> (<= 200)` | Yes | — |
| `next` | `string (<= 300) \| null` | Yes | — |
| `daysAvailable` | `array<date> (<= 366)` | Yes | — |
| `droppedOnDay` | `integer (0..1000000)` | Yes | — |
| `incomplete` | `boolean` | Yes | — |
| `missing` | `array<object> (<= 50)` | Yes | — |

#### Example

```json
{
  "input": {
    "day": "2026-12-29",
    "kind": "agent",
    "limit": 20
  }
}
```

### Open Logs and state (`logs.open`)

Opens the Logs and state page, optionally focused on a tab, day, item or agent run.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `logs.acts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tab` | `enum: log \| state` | No | — |
| `day` | `date` | No | Which day to load; today if omitted |
| `kind` | `enum: mine \| agent \| incoming \| failed` | No | Filter by kind |
| `person` | `string (<= 80)` | No | Person ID |
| `agent` | `string (<= 80)` | No | Agent ID |
| `item` | `string (<= 500)` | No | Item or file key |
| `run` | `key(run)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "tab": "state"
  },
  "output": {
    "shown": "here"
  }
}
```

### Record an error or refusal (`logs.record-incident`)

Records a module error, refused operation, job or sync failure in this device's bounded log without note text or secrets.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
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
| Rights | Person only |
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

### Remove local incident entries referencing erased records (`logs.scrub-incidents`)

Removes local incident entries referencing permanently erased records.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `logs.incidents` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `incidents` | `array<object> (<= 30)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `removed` | `integer (0..10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself records program log entries. |

### Remove local run traces referencing erased records (`logs.scrub-runs`)

Removes local run traces referencing permanently erased records.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `logs.runs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `runs` | `array<key(run)> (<= 1000)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `removed` | `integer (0..1000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself records program log entries. |

### Read current state (`logs.state`)

Lists what is running, waiting, syncing or blocked right now, with the reason and one action for each, the most urgent first. What waits for the person's decision is in inbox.list.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `logs.state` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `bucket` | `enum: blocked \| waiting \| syncing \| running` | No | Only this group |
| `module` | `string (<= 80)` | No | Only this module |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `at` | `date-time` | Yes | — |
| `counts` | `object` | Yes | — |
| `items` | `array<object> (<= 200)` | Yes | — |
| `missing` | `array<object> (<= 50)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```
