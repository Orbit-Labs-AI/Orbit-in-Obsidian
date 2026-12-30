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

### Connect a program (`tool.create-access`)

Lets a program on this computer work in this vault on your behalf. It reads what you can read, except private things. Changes that can be undone go ahead; everything else asks you first. You can have it ask first for more kinds of change, and disconnect it at any time.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; Computer only; uses `secrets` |
| Feature | `tool.programs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `agent` | `string (<= 40)` | Yes | Its short name, such as claude-code |
| `name` | `string (<= 80)` | Yes | The name that is shown |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `access` | `key(access)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `taken` | There is a program of this name already |
| `too-many` | 20 programs can be connected at most; disconnect one that you don’t use |

#### Example

```json
{
  "input": {
    "agent": "claude-code",
    "name": "Claude Code"
  }
}
```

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

### Disconnect a program (`tool.delete-access`)

Its key stops working at once, and so does what it is doing now; changes that were made stay.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; Computer only; uses `secrets` |
| Feature | `tool.programs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `access` | `key(access)` | Yes | Which program |

#### Answer

No output.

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

Orbit alone removes finished records beyond the retention limit or plans for erased requests.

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

### Find out what can be done (`tool.get-help`)

Without about: whom you act for, the modules that are on, and the skills. With a skill: its text. With guide plus a slash and a page name (such as guide/start): that guide page, the same one the person opens; with guide plus a slash alone: the guide pages you can read. With a module: its operations in a sentence each. With an operation: its fields, refusals and an example. With other words: the operations that fit best. Beside each operation stands whether you may do it alone, only after the person’s yes, or not, and why; the call itself is judged again.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `tool.help` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `about` | `string (<= 200)` | No | A skill, module or operation name, a `guide` page path, or words to look for |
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

### Record the last use (`tool.mark-access`)

Recorded only by Orbit itself, once an hour at most.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `tool.programs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `access` | `key(access)` | Yes | Which program |
| `at` | `date-time` | Yes | — |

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
| Rights | Person only; uses `saveAs`, `skillTexts` |
| Feature | `tool.skills` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100) \| null` | Yes | — |

### Take back all changes of an answer (`tool.undo-steps`)

Takes back, the latest first, each change that still stands as the agent left it, and says what stayed and why. With again it brings back what was taken back.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation |
| Feature | `tool.changes` |

#### Input

`object`

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `back` | `integer (0..10000)` | Yes | — |
| `stayed` | `array<object> (<= 10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-plan` | These changes aren’t on this device |

#### Example

```json
{
  "input": {
    "request": "request:k7m2q9xd4p"
  }
}
```

### Show how to connect (`tool.view-access`)

Gives what to run or fill in there; it holds the key of that program.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person only; Computer only; uses `secrets` |
| Feature | `tool.programs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `access` | `key(access)` | Yes | Which program |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `url` | `string (<= 200)` | Yes | — |
| `secret` | `string (<= 200)` | Yes | — |
| `line` | `string (<= 2000) \| null` | Yes | A command that can be run as it is |
