# Agents (`agent`)

English | [简体中文](agent.zh-CN.md) | [Reference index](README.md)

Hands a request that the person confirmed to the agent on this device and says truly how far it came.

| Property | Value |
| --- | --- |
| Module | `agent` |
| Needs | [`context`](context.md), [`identity`](identity.md), [`ops`](ops.md) |
| Availability | Can be switched off |
| Platforms | 15 all, 2 different ([details](platforms.md)) |

## Settings

### Requests at the same time (`agent.at-once`)

The others wait in line and begin by themselves.

| Property | Value |
| --- | --- |
| Normal | `2` requests |
| Type and limits | `integer (1..8), step 1` requests |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `2` | This device works on 2 requests at once. |

### My agents change things directly (`agent.full-access`)

Only for my own agents, and every change can be undone.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | My agents change things without asking me. |
| `false` | My agents change things only after asking me. |

### Longest run (`agent.minutes`)

Then it stops; what is done stays, and it can go on.

| Property | Value |
| --- | --- |
| Normal | `60` minutes |
| Type and limits | `integer (1..240), step 1` minutes |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `60` | An agent runs for at most 60 minutes at a time. |

### Where other agent programs are (`agent.program-paths`)

Needed only where Orbit doesn't find an installed program.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<text> (<= 20)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `[]` | This device finds other agent programs by itself. |
| 1 item | This device looks for A where I said and finds the others by itself. |
| Multiple items | This device looks for 3 agent programs where I said and finds the others by itself. |

### Try again after an interruption (`agent.try-again`)

It may cost a second request to the model, so it is off at first.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | When a request breaks off, Orbit tries once more by itself. |
| `false` | When a request breaks off, Orbit waits until I start it again. |

## Operations

### Confirm whether the answer is in the note (`agent.confirm-answer`)

Only the person who checked the note can settle an uncertain write or removal. This does not edit the note.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `agent.answer-in-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | The request that it answers |
| `seen` | `string (<= 80)` | Yes | The answer and note versions that were checked |
| `present` | `boolean` | Yes | Is the answer in the note? |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `being-undone` | This answer is being taken back |
| `being-written` | This answer is being written |
| `moved` | The passage or the answer has changed since you looked; look at what stands there now and decide again |
| `no-answer` | This answer is in its place already, or no longer on this device |
| `no-place` | There is no certain place for it; you can copy the answer |
| `not-allowed` | Only Orbit itself records this |
| `uncertain` | The answer may already be there. Check the original place or copy the answer. |
| `undo-uncertain` | The answer may still be in the note. Check the original place or copy the answer. |
| `unplaced` | It was not written; the answer is still kept for you |

### Ask the agent (`agent.create-request`)

Hands one whole request to the built-in agent on this device: a dry run shows the terms, then the person’s own click sends it.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; preview required |
| Feature | `agent.request` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ask` | `object` | Yes | — |
| `until` | `date-time` | Yes | Nobody begins after this |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `device` | `string (<= 400)` | Yes | — |
| `pays` | `string (<= 200)` | Yes | — |
| `stays` | `enum: device` | Yes | — |
| `starts` | `enum: at-once` | Yes | — |
| `change` | `enum: suggest` | Yes | — |
| `model` | `string (<= 400)` | Yes | — |
| `thinking` | `string (<= 80) \| null` | Yes | — |
| `account` | `string (<= 400)` | Yes | — |
| `destination` | `string (<= 400)` | Yes | — |
| `seal` | `string (<= 400)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `limit` | Another request is being worked on, or the limit is reached |
| `no-home` | This agent isn’t on this device |
| `not-trusted` | This device hasn’t authorized the request |
| `over` | The request was withdrawn or its time has passed |
| `reused` | The agent already has this request; it can’t be changed |
| `rule` | Your settings don’t allow this request |
| `too-long` | This is too long for the agent |
| `unavailable` | The agent can’t work here now; nothing was sent to it |

### Identify assisted changes (`agent.credit-activity`)

Classifies a change as human, agent-assisted or outside Orbit from request records, Assisted-by trailers or agent page paths, naming the person and model.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `agent.activity-credit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | No | — |
| `text` | `string (<= 20000)` | No | — |
| `path` | `string (<= 1000)` | No | — |
| `person` | `string (<= 80)` | No | — |
| `agent` | `string (<= 80)` | No | — |
| `model` | `string (<= 200)` | No | — |
| `fromOutside` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `enum: own \| agent \| outside` | Yes | — |
| `assisted` | `boolean` | Yes | — |
| `person` | `string (<= 80) \| null` | Yes | — |
| `agent` | `string (<= 80) \| null` | Yes | — |
| `model` | `string (<= 200) \| null` | Yes | — |
| `reason` | `enum: request \| trailer \| agent-page \| stamp \| outside \| person` | Yes | — |
| `says` | `object` | Yes | — |

#### Example

```json
{
  "input": {
    "text": "fix(agent): clarify summary\n\nAssisted-by: Pi:claude-sonnet-4",
    "person": "me"
  }
}
```

### Recognize agent work in updates (`agent.describe-attribution`)

Formats the person, agent and model markers for an edit, comment or message; solo workspaces never show names of others.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `agent.notification-attribution` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `person` | `string (<= 80)` | No | — |
| `agent` | `string (<= 80)` | No | — |
| `model` | `string (<= 200)` | No | — |
| `trailer` | `string (<= 500)` | No | — |
| `kind` | `enum: edit \| comment \| message` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `assisted` | `boolean` | Yes | — |
| `person` | `string (<= 200) \| null` | Yes | — |
| `agent` | `string (<= 200) \| null` | Yes | — |
| `model` | `string (<= 200) \| null` | Yes | — |
| `label` | `object` | Yes | — |
| `summary` | `object` | Yes | — |
| `tags` | `array<object> (<= 8)` | Yes | — |

#### Example

```json
{
  "input": {
    "person": "me",
    "agent": "alphaino",
    "model": "claude-sonnet-4",
    "kind": "comment"
  }
}
```

### Throw a kept answer away (`agent.drop-answer`)

Takes an answer that was not written off this device; only that it was thrown away stays.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person, or agent after confirmation |
| Feature | `agent.answer-in-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | The request that it answers |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `being-undone` | This answer is being taken back |
| `being-written` | This answer is being written |
| `moved` | The passage or the answer has changed since you looked; look at what stands there now and decide again |
| `no-answer` | This answer is in its place already, or no longer on this device |
| `no-place` | There is no certain place for it; you can copy the answer |
| `not-allowed` | Only Orbit itself records this |
| `uncertain` | The answer may already be there. Check the original place or copy the answer. |
| `undo-uncertain` | The answer may still be in the note. Check the original place or copy the answer. |
| `unplaced` | It was not written; the answer is still kept for you |

### Keep an answer (`agent.keep-answer`)

Recorded only by Orbit itself: kept before it is written, with the reason if it was not; once it stands in its place, only that stays.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.answer-in-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | The request that it answers |
| `as` | `object` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-answer` | This answer is in its place already, or no longer on this device |
| `not-allowed` | Only Orbit itself records this |

### Record the progress of a request (`agent.move-request`)

Recorded only by the run that works on the request.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.progress` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | — |
| `run` | `key(run)` | Yes | — |
| `to` | `enum: publishing \| answered \| failed` | Yes | — |
| `why` | `enum (32) \| null` | Yes | — |
| `answer` | `string (<= 400) \| null` | Yes | — |
| `unread` | `integer (0..1000000)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | The request was withdrawn or its time has passed |

### Put the answer in its place (`agent.place-answer`)

Writes a kept answer into its place once, after the person has seen both; if the passage has changed again, nothing is written.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `agent.answer-in-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | The request that it answers |
| `seen` | `string (<= 80)` | Yes | seen of agent.view-answer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `answer` | `string (<= 400) \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `being-undone` | This answer is being taken back |
| `being-written` | This answer is being written |
| `moved` | The passage or the answer has changed since you looked; look at what stands there now and decide again |
| `no-answer` | This answer is in its place already, or no longer on this device |
| `no-place` | There is no certain place for it; you can copy the answer |
| `not-allowed` | Only Orbit itself records this |
| `uncertain` | The answer may already be there. Check the original place or copy the answer. |
| `undo-uncertain` | The answer may still be in the note. Check the original place or copy the answer. |
| `unplaced` | It was not written; the answer is still kept for you |

### Remove kept answers referencing erased records (`agent.purge-answers`)

Removes device-local kept answers referencing permanently erased records.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.answer-in-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `answers` | `array<key(request)> (<= 1000)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `removed` | `integer (0..1000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-trusted` | This device hasn’t authorized the request |

### Remove device requests referencing erased records (`agent.purge-requests`)

Removes device-local agent requests referencing permanently erased records.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.progress` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `requests` | `array<key(request)> (<= 1000)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `removed` | `integer (0..1000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-trusted` | This device hasn’t authorized the request |

### Accept a remote request (`agent.receive-request`)

Accepts only a request verified and allowed on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `agent.request` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ask` | `object` | Yes | — |
| `until` | `date-time` | Yes | Nobody begins after this |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `device` | `string (<= 400)` | Yes | — |
| `pays` | `string (<= 200)` | Yes | — |
| `stays` | `enum: device` | Yes | — |
| `starts` | `enum: at-once` | Yes | — |
| `change` | `enum: suggest` | Yes | — |
| `model` | `string (<= 400)` | Yes | — |
| `thinking` | `string (<= 80) \| null` | Yes | — |
| `account` | `string (<= 400)` | Yes | — |
| `destination` | `string (<= 400)` | Yes | — |
| `seal` | `string (<= 400)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `limit` | Another request is being worked on, or the limit is reached |
| `no-home` | This agent isn’t on this device |
| `not-trusted` | This device hasn’t authorized the request |
| `over` | The request was withdrawn or its time has passed |
| `reused` | The agent already has this request; it can’t be changed |
| `rule` | Your settings don’t allow this request |
| `too-long` | This is too long for the agent |
| `unavailable` | The agent can’t work here now; nothing was sent to it |

### Record an answer that is in its place (`agent.settle-request`)

Recorded only by Orbit itself once the answer is proven to stand in its place; a request that was stopped stays stopped.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.progress` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | — |
| `answer` | `string (<= 400) \| null` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | The request was withdrawn or its time has passed |

### Stop the request (`agent.stop-request`)

Stops a request that is being worked on; one that hasn’t arrived yet can never begin. Once the answer is being written it is too late.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `agent.stop` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | Which request |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `late` | The answer is already being written, so it can’t be stopped |
| `not-trusted` | Only the person of this device can stop a request |

### Look at a kept answer (`agent.view-answer`)

Gives the kept answer, why it was kept, and what stands in its place now.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `agent.answer-in-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | The request that it answers |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string (<= 1000000)` | Yes | — |
| `whole` | `boolean` | Yes | — |
| `why` | `enum (14) \| null` | Yes | — |
| `says` | `object \| null` | Yes | — |
| `how` | `enum: reply \| comment \| below \| instead \| null` | Yes | — |
| `was` | `string (<= 1000000) \| null` | Yes | — |
| `now` | `string (<= 1000000) \| null` | Yes | — |
| `over` | `string (<= 1000000) \| null` | Yes | — |
| `seen` | `string (<= 80) \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `being-written` | This answer is being written |
| `no-answer` | This answer is in its place already, or no longer on this device |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `agent.notification-attribution` | Recognize agent work in updates | `agent.describe-attribution` | Formats the person, agent and model markers for an edit, comment or message; solo workspaces never show names of others. |
