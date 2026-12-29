# Automations (`flow`)

English | [简体中文](flow.zh-CN.md) | [Reference index](README.md)

When something happens, asks your agent by itself.

| Property | Value |
| --- | --- |
| Module | `flow` |
| Needs | [`agent`](agent.md), [`task`](task.md) |
| Availability | Can be switched off |
| Platforms | 2 all |

## Operations

### Change an automation and agree to it (`flow.change`)

Changes an automation and agrees to what it says now. Only the person can confirm it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `flow.automation` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `automation` | `key(automation)` | Yes | Which automation |
| `when` | `string (<= 120)` | Yes | The event that starts it |
| `ask` | `string (<= 4000)` | Yes | What the agent is asked |
| `agreed` | `object` | Yes | — |

#### Answer

No output.

### Draft an automation (`flow.create`)

Writes an automation that is off. The person turns it on after reading it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `flow.automation` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `when` | `string (<= 120)` | Yes | The event that starts it |
| `ask` | `string (<= 4000)` | Yes | What the agent is asked |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `automation` | `key(automation)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Say what the agent should do |
| `unknown` | This can’t start an automation |

#### Example

```json
{
  "input": {
    "when": "task.created",
    "ask": "Look through my notes for what I already have on this, and tell me in three sentences what I should know before I start."
  }
}
```

### Delete automation (`flow.delete`)

Deletes an automation. The answers it brought stay; undoing brings it back turned off.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `flow.automation` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `automation` | `key(automation)` | Yes | Which automation |

#### Answer

No output.

### Forget an old run (`flow.forget-run`)

Done only by automations themselves: the newest runs are kept.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `flow.run` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(automation-run)` | Yes | — |

#### Answer

No output.

### List automations (`flow.list`)

The automations of this device: what starts each, what the agent is asked, whether it is on, and how its last run went.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `flow.automation` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `automations` | `array<object> (<= 1000)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Record a run (`flow.record-run`)

Recorded only by automations themselves: what started one and how far it came.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `flow.run` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(automation-run)` | Yes | — |
| `automation` | `string (<= 400)` | Yes | — |
| `under` | `string (<= 80)` | Yes | — |
| `on` | `string (<= 400)` | Yes | — |
| `at` | `date-time` | Yes | — |
| `state` | `enum: due \| asked \| skipped` | Yes | — |
| `why` | `enum: off \| late \| often \| gone \| terms \| agent \| null` | Yes | — |

#### Answer

No output.

### Turn off (`flow.turn-off`)

Turns an automation off and keeps its words. What hasn’t started yet won’t run either.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `flow.automation` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `automation` | `key(automation)` | Yes | Which automation |

#### Answer

No output.

### Turn on (`flow.turn-on`)

Saves an automation and turns it on: each time this happens, this device asks the agent by itself, with the model and account shown. Only the person can turn it on.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `flow.automation` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `automation` | `key(automation) \| null` | Yes | Which automation |
| `when` | `string (<= 120)` | Yes | The event that starts it |
| `ask` | `string (<= 4000)` | Yes | What the agent is asked |
| `agreed` | `object` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `automation` | `key(automation)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Say what the agent should do |
| `unknown` | This can’t start an automation |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `flow.run` | Run once for each event | `flow.forget-run`, `flow.record-run` | Done only by automations themselves: the newest runs are kept. Recorded only by automations themselves: what started one and how far it came. |
