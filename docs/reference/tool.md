# Tools (`tool`)

English | [简体中文](tool.zh-CN.md) | [Reference index](README.md)

Agents make reversible changes straight away and ask once only when a decision is yours.

| Property | Value |
| --- | --- |
| Module | `tool` |
| Needs | [`agent`](agent.md) |
| Availability | Can be switched off |
| Platforms | 5 all, 1 different ([details](platforms.md)) |

## Operations

### Allow the changes (`tool.allow-steps`)

Called only by Orbit itself, to ask the person for the selected changes.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person, or agent after confirmation |
| Feature | `agent.approval` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `plan` | `key(plan)` | Yes | Which set of changes |
| `steps` | `array<integer (1..50)> (<= 50)` | Yes | — |
| `of` | `string (<= 100)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | Something has changed since you looked; please decide again |
| `empty` | Nothing is chosen |
| `not-allowed` | Only Orbit itself records this |
| `over` | These changes are over; there is nothing left to decide |

### Choose the changes (`tool.choose-steps`)

A change that is not selected is not made, nor is one that depends on it.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.approval` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `plan` | `key(plan)` | Yes | Which set of changes |
| `steps` | `array<integer (1..50)> (<= 50)` | Yes | The numbers of the selected changes |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | These changes are over; there is nothing left to decide |

### Remember my choice (`tool.create-approval`)

Ask me first for this kind of change, or remember permission for rights or limits only in this place. Permission to share private information applies only to this conversation.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `tool.without-asking` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `agent` | `string (<= 40)` | Yes | Which agent, such as alphaino |
| `rule` | `object` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `always-asks` | This kind of change needs your yes every time |

#### Example

```json
{
  "input": {
    "agent": "alphaino",
    "rule": {
      "kind": "ask",
      "operation": "task.create"
    }
  }
}
```

### Say no to the changes (`tool.decline-steps`)

Skip the changes still waiting for you. You can tell the agent what to do instead.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.approval` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `plan` | `key(plan)` | Yes | Which set of changes |
| `said` | `string (<= 1000)` | No | What the agent should know |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | These changes are over; there is nothing left to decide |

### Restore the default (`tool.delete-approval`)

Withdraw this exception now. The default applies from the next change.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `tool.without-asking` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `approval` | `key(approval)` | Yes | — |

#### Answer

No output.

#### Example

```json
{
  "input": {
    "approval": "approval:k7m2q9xd4p"
  }
}
```

### Clear an old change record (`tool.forget-plan`)

Orbit alone removes finished records beyond the retention limit.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `tool.changes` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `plan` | `key(plan)` | Yes | Which set of changes |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself records this |

### See what became of changes (`tool.get-steps`)

Says of each change whether it was made. An agent sees only its own.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `tool.changes` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `plan` | `key(plan)` | Yes | Which set of changes |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `plan` | `key(plan)` | Yes | — |
| `state` | `enum: waits \| working \| done \| stopped \| declined \| over` | Yes | — |
| `steps` | `array<object> (<= 50)` | Yes | What became of each change, in their order |
| `said` | `string (<= 1000) \| null` | Yes | What the person said with a no |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-plan` | These changes aren’t on this device |

#### Example

```json
{
  "input": {
    "plan": "plan:k7m2q9xd4p"
  }
}
```

### Record the changes of an agent (`tool.keep-plan`)

Recorded only by Orbit itself, before each change begins and after it ends; old ones are cleared away.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `tool.changes` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `plan` | `key(plan)` | Yes | Which set of changes |
| `as` | `object` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself records this |

### Open the waiting changes (`tool.open-plan`)

Opens the dialog for changes that wait for your decision.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `agent.approval` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `plan` | `key(plan)` | Yes | Which set of changes |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: dialog \| none` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-plan` | These changes aren’t on this device |

### Change the vault (`tool.run-steps`)

Put the changes of one answer in one call. Reversible changes go ahead. Ask once for the decisions a person must make; only changes that need those decisions wait with them. For state waits, check tool.get-steps instead of calling again.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `agent.approval` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `steps` | `array<object> (<= 50)` | Yes | The changes in their order. Where an input needs what an earlier one returns, write {"$step": 1, "get": "task"} there |
| `why` | `string (<= 500)` | No | Why, in one sentence that the person will read |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `plan` | `key(plan)` | Yes | — |
| `state` | `enum: waits \| working \| done \| stopped \| declined \| over` | Yes | — |
| `steps` | `array<object> (<= 50)` | Yes | What became of each change, in their order |
| `said` | `string (<= 1000) \| null` | Yes | What the person said with a no |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Nothing is chosen |
| `not-a-change` | This operation only reads, or no agent may call it |

#### Example

```json
{
  "input": {
    "steps": [
      {
        "operation": "task.create",
        "input": {
          "title": "Ask the harbour office about the fee"
        }
      }
    ],
    "why": "The note leaves this question open"
  }
}
```

### Save the instructions for outside agents (`tool.save-skill`)

Saves a short text where you choose, which teaches a program without MCP how to use Orbit.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `saveAs` |
| Feature | `tool.skills` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100) \| null` | Yes | — |
