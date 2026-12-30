# Flows and automations (`flow`)

English | [简体中文](flow.zh-CN.md) | [Reference index](README.md)

Versioned flow templates with approval gates, emergency exceptions and declarative rules, beside automations that ask your agent when something happens.

| Property | Value |
| --- | --- |
| Module | `flow` |
| Needs | [`access`](access.md), [`agent`](agent.md), [`task`](task.md) |
| Availability | Can be switched off |
| Platforms | 6 all |

## Operations

### Approve a gate step (`flow.approve`)

A qualified person approves one step of the project’s flow. Whoever did the work cannot approve a separated step, and approvals start again after a send-back.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `flow.gate` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |
| `step` | `string (<= 60)` | Yes | Step ID |
| `note` | `string (<= 400)` | No | Note |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `action` | `key(flow-action)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `already-approved` | This step is already satisfied |
| `no-step` | This template has no such step |
| `no-template` | There is no such flow template |
| `not-approval-step` | This step is decided by a review or a decision; it cannot be approved directly |
| `not-approver` | You are not among the approvers of this step |
| `not-open` | Earlier steps are not done yet; finish them first |
| `separation` | Whoever did it cannot approve this step |

### Bind a flow template to a project (`flow.bind-template`)

Binds a project to the current version of a template; a project bound to an older version moves only on an explicit upgrade.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `flow.gate` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |
| `template` | `string (<= 80)` | Yes | Template ID |
| `version` | `integer (1..10000)` | No | A version; latest without it |
| `upgrade` | `boolean` | No | Explicitly upgrade the existing binding |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |
| `template` | `string (<= 80)` | Yes | — |
| `version` | `integer (1..10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `already-bound` | The project is bound to another version; choose upgrade to move it |
| `no-project` | The project cannot be found |
| `no-template` | There is no such flow template |
| `not-lead` | Only the project lead or a maintainer can set rules or bind a template |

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

### Switch an automatic rule off (`flow.disable-rule`)

Switches a rule off when it runs round in a causal chain, leaving the reason.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `flow.rule` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rule` | `key(flow-rule)` | Yes | — |
| `why` | `enum: loop` | Yes | — |
| `at` | `date-time` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rule` | `key(flow-rule)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-trusted` | Only the rule itself can record its messages and why it switched off |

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

### Grant an emergency exception (`flow.grant-exception`)

The emergency member named in the template grants a one-off time-limited exception for a guarded act, with a mandatory reason and expiry, and a follow-up task is made. Basic rights, human-only approvals, open conflicts, and every agent are refused.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `flow.exception` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |
| `kind` | `enum: task-done \| project-close \| note-publish` | Yes | — |
| `reason` | `string (<= 400)` | Yes | Why the exception is needed |
| `expiresAt` | `date-time` | Yes | When it expires |
| `step` | `string (<= 60)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `exception` | `key(flow-exception)` | Yes | — |
| `followUp` | `key(task)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `conflict` | A conflict is open, so no exception can be granted |
| `no-reason` | An exception needs a reason |
| `no-template` | There is no such flow template |
| `not-emergency` | Only the emergency member named in the template can grant an exception |
| `not-waivable` | Basic rights and human-only approvals cannot be waived |
| `past` | An exception must expire in the future |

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

### Post a rule message (`flow.record-notice`)

Records a message, deadline reminder or switch-off explanation from a rule; one ID is kept once.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `flow.rule` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `notice` | `key(flow-notice)` | Yes | Message ID |
| `rule` | `key(flow-rule)` | No | — |
| `project` | `key(project)` | No | Which project |
| `why` | `enum: post \| deadline \| loop` | Yes | — |
| `at` | `date-time` | Yes | — |
| `text` | `string (<= 400)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `notice` | `key(flow-notice)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-trusted` | Only the rule itself can record its messages and why it switched off |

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

### Write a flow template (`flow.save-template`)

A maintainer writes a flow template with named steps, approvals and separation of duties. A real change makes a new version; bound projects keep theirs and new projects take the new one.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `flow.template` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `template` | `string (<= 80)` | No | Template ID; omit for a new one |
| `name` | `string (<= 120)` | Yes | Name |
| `guards` | `array<enum: task-done \| project-close \| note-publish> (<= 3)` | Yes | Which acts it guards |
| `stages` | `array<array<object> (<= 20)> (<= 20)` | Yes | — |
| `emergency` | `string (<= 80) \| null` | No | Emergency member |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `template` | `string (<= 80)` | Yes | — |
| `version` | `integer (1..10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `invalid` | A template needs at least one step, unique step IDs, and a required count no larger than the approvers |
| `not-maintainer` | Only a maintainer can write a flow template |

### Send a gate step back (`flow.send-back`)

An approver sends a step back for changes; this step and later ones start a new round of approvals.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `flow.gate` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |
| `step` | `string (<= 60)` | Yes | Step ID |
| `note` | `string (<= 400)` | No | Note |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `action` | `key(flow-action)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-step` | This template has no such step |
| `no-template` | There is no such flow template |
| `not-approval-step` | This step is decided by a review or a decision; it cannot be approved directly |
| `not-approver` | You are not among the approvers of this step |
| `not-open` | Earlier steps are not done yet; finish them first |
| `separation` | Whoever did it cannot approve this step |

### Set an automatic rule (`flow.set-rule`)

The project lead or a maintainer declares a rule: when this happens, post this message. A rule can only call a registered action, fires at most once per event, switches itself off with a message after three steps in a chain, and a deadline only reminds and never approves.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `flow.rule` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | No | Which project |
| `when` | `enum: task-created \| task-done \| subtasks-done \| notice-posted` | Yes | — |
| `action` | `enum: post` | Yes | — |
| `title` | `string (<= 120)` | Yes | Message title |
| `words` | `string (<= 400)` | Yes | Message |
| `deadline` | `date-time` | No | When to remind; reminds only, never approves |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rule` | `key(flow-rule)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `invalid` | A template needs at least one step, unique step IDs, and a required count no larger than the approvers |
| `no-project` | The project cannot be found |
| `not-lead` | Only the project lead or a maintainer can set rules or bind a template |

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
