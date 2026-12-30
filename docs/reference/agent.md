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

### Parallel Swarm subtasks (`agent.at-once`)

Each request runs at most this many Swarm subtasks at once; on this device all requests together run at most four.

| Property | Value |
| --- | --- |
| Normal | `2` |
| Type and limits | `integer (1..8)` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `2` | On this device each request runs up to 2 subtasks at once. |

### Daily remote requests (`agent.daily-remote`)

The daily limit on automatic replies resets at local midnight on this device. Your own devices don’t count. At 0, each request from someone else needs your approval.

| Property | Value |
| --- | --- |
| Normal | `20` |
| Type and limits | `integer (0..1000)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `0` | This device waits for your approval before answering each request from someone else. |
| `20` | This device automatically answers up to 20 requests per day from other people. |

### Allow my agents to edit directly (`agent.full-access`)

Allows your own agents to modify notes and tasks without asking for confirmation each time; every change remains undoable. Applies only to your own agents—votes, reviews, and final decisions always require a person.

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

Sets the longest time of a single run. The agent then stops; what is done stays, and the run can be continued.

| Property | Value |
| --- | --- |
| Normal | `60` |
| Type and limits | `integer (1..240)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `60` | An agent runs for at most 60 minutes at a time. |

### Where other agent programs are (`agent.program-paths`)

Gives the full path of agent programs. It is needed only where Orbit doesn't find an installed program.

| Property | Value |
| --- | --- |
| Normal | `[]` |
| Type and limits | `array<string> (<= 20)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `[]` | This device finds other agent programs by itself. |
| 1 item | This device looks for A where I said and finds the others by itself. |
| Multiple items | This device looks for 3 agent programs where I said and finds the others by itself. |

### Try again after an interruption (`agent.try-again`)

Tries again by itself after an interruption. This may cost another request to the model, so it is off by default.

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

### Answer an agent’s question (`agent.answer-ask-back`)

Answers the waiting question so the run continues; uses the pre-filled default answer when left blank.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `agent.ask-back` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `askBack` | `key(ask-back)` | Yes | — |
| `answer` | `string (<= 4000)` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-trusted` | Only the person on this device can answer |
| `over` | The request was withdrawn or its time has passed |

#### Example

```json
{
  "input": {
    "askBack": "ask-back:k7m2q9xd4p",
    "answer": "Use the Q4 template"
  }
}
```

### Apply proposed changes (`agent.apply-proposal`)

Applies the agent’s proposed changes once under your current rights and revisions, with ordinary Undo.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `agent.proposals` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | Yes | — |
| `applied` | `integer (0..50)` | Yes | — |
| `acts` | `array<string (<= 200)> (<= 50)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `already-applied` | This proposed change was already handled |
| `not-found` | This proposed change wasn’t found |
| `not-trusted` | Only the person can apply a proposed change |

#### Example

```json
{
  "input": {
    "proposal": "proposal:k7m2q9xd4p"
  }
}
```

### Record a question from an agent (`agent.ask-back`)

Recorded only by the active run: at most one live question per request at a time, while the run clock rests.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.ask-back` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `askBack` | `key(ask-back)` | Yes | — |
| `request` | `key(request)` | Yes | — |
| `run` | `key(run)` | Yes | — |
| `question` | `string (<= 2000)` | Yes | — |
| `defaultAnswer` | `string (<= 2000)` | Yes | — |
| `options` | `array<string (<= 400)> (<= 10)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `already-asking` | This request already has a question waiting for an answer |
| `over` | The request was withdrawn or its time has passed |

### Hand a question to an agent program (`agent.ask-program`)

Called only by the run that works on a request: hands the confirmed question and what is read for it to the program he has connected, once for each run.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `processes` |
| Feature | `agent.programs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | — |
| `run` | `key(run)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | The request was withdrawn or its time has passed |

### End a waiting question (`agent.cancel-ask-back`)

Orbit alone cancels an unanswered question when its run stops or ends.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.ask-back` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `askBack` | `key(ask-back)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | The request was withdrawn or its time has passed |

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

### Connect an agent program (`agent.connect-program`)

After reading the notice, the person agrees that his questions go to this program on this computer. A changed notice asks again.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.programs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kind` | `enum: claude \| codex \| agy \| pi` | Yes | — |
| `notice` | `string (<= 80)` | Yes | Number of the notice that was read |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-connected` | Check this program first, then connect it. |
| `notice-changed` | The description has just changed. Please read it again. |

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
| `day-limit` | {person}'s device has taken its requests for today; try after local midnight. |
| `limit` | The queue is full or the limit is reached |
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

### Disconnect an agent program (`agent.disconnect-program`)

From now on no question goes to this program, and an answer it is working on stops.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `agent.programs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kind` | `enum: claude \| codex \| agy \| pi` | Yes | — |

#### Answer

No output.

#### Example

```json
{
  "input": {
    "kind": "claude"
  }
}
```

### Dismiss proposed changes (`agent.dismiss-proposal`)

Dismisses this proposed change without applying it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `agent.proposals` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `already-applied` | This proposed change was already handled |
| `not-trusted` | Only the person can dismiss a proposed change |

#### Example

```json
{
  "input": {
    "proposal": "proposal:k7m2q9xd4p"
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

### List Swarm subtasks (`agent.list-parts`)

Lists every Swarm subtask of a request with its state, current activity and deduplicated cost summary.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `agent.swarm` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `root` | `key(request)` | Yes | Root request |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `parts` | `array<object> (<= 12)` | Yes | — |
| `active` | `integer (0..12)` | Yes | — |
| `totalCost` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "root": "request:k7m2q9xd4p"
  }
}
```

### List external agent programs (`agent.list-programs`)

Says for Claude Code, Codex, Antigravity and Pi whether each is installed and connected on this computer, with the notice to read before connecting. On a phone or tablet it says that they run on a computer.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `agent.programs` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `canRunHere` | `boolean` | Yes | — |
| `note` | `object \| null` | Yes | — |
| `programs` | `array<object> (<= 20)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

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
| `to` | `enum: waiting \| working \| publishing \| answered \| failed` | Yes | — |
| `why` | `enum (36) \| null` | Yes | — |
| `answer` | `string (<= 400) \| null` | Yes | — |
| `unread` | `integer (0..1000000)` | Yes | — |
| `cost` | `object` | No | — |
| `hadStep` | `boolean` | No | — |
| `session` | `string (<= 80)` | No | — |
| `nextRun` | `key(run)` | No | — |
| `terms` | `object` | No | — |
| `attempt` | `integer (0..1000)` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | The request was withdrawn or its time has passed |

### Note the models that a program offers (`agent.note-models`)

Recorded only by the run that asks: the models and thinking levels that the program named before it answered, to choose from next time.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `agent.programs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | — |
| `kind` | `enum: claude \| codex \| agy \| pi` | Yes | — |
| `models` | `array<object> (<= 1000)` | Yes | — |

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

### Erase a follow-up question (`agent.purge-ask-back`)

Remove the question and reply on this device when its request is erased.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.ask-back` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `askBack` | `key(ask-back)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-trusted` | This device hasn’t authorized the request |

### Erase a proposed change (`agent.purge-proposal`)

Remove the proposed change on this device when its request is erased.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.proposals` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | Yes | — |

#### Answer

No output.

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
| `day-limit` | {person}'s device has taken its requests for today; try after local midnight. |
| `limit` | The queue is full or the limit is reached |
| `no-home` | This agent isn’t on this device |
| `not-trusted` | This device hasn’t authorized the request |
| `over` | The request was withdrawn or its time has passed |
| `reused` | The agent already has this request; it can’t be changed |
| `rule` | Your settings don’t allow this request |
| `too-long` | This is too long for the agent |
| `unavailable` | The agent can’t work here now; nothing was sent to it |

### Record changes proposed by an agent (`agent.record-proposal`)

Recorded only by Orbit when an agent cannot apply changes directly, so the recipient can apply them with one click.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `agent.proposals` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | Yes | — |
| `request` | `key(request)` | No | — |
| `run` | `key(run)` | No | — |
| `agent` | `string (<= 40)` | No | — |
| `why` | `string (<= 1000)` | No | — |
| `steps` | `array<object> (<= 50)` | No | — |
| `state` | `enum: open \| partial \| applied \| undone` | No | — |
| `appliedActs` | `array<string (<= 200)> (<= 50)` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | The request was withdrawn or its time has passed |

### Resume an interrupted request (`agent.resume-request`)

Starts a new attempt for an interrupted request only after the owner clicks Resume and current rights and allowance still hold.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `agent.go-on` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | Which request |
| `ask` | `object` | No | — |
| `question` | `string (<= 1000000)` | No | Re-entered question text after a restart |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | — |
| `attempt` | `integer (1..1000)` | Yes | — |
| `run` | `key(run)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The passage or its discussion changed; nothing was sent to the agent |
| `day-limit` | {person}'s device has taken its requests for today; try after local midnight. |
| `limit` | The queue is full or the limit is reached |
| `need-question` | The original question isn’t kept across restarts; re-enter it to resume |
| `no-home` | This agent isn’t on this device |
| `not-trusted` | This device hasn’t authorized the request |
| `over` | The request was withdrawn or its time has passed |
| `reused` | The agent already has this request; it can’t be changed |
| `rule` | Your settings don’t allow this request |
| `too-long` | This is too long for the agent |
| `unavailable` | The agent can’t work here now; nothing was sent to it |

#### Example

```json
{
  "input": {
    "request": "request:k7m2q9xd4p"
  }
}
```

### Check external agent programs (`agent.scan-programs`)

Checks versions, model lists and the selected Pi profile’s local sign-in status on a person’s press, without refreshing credentials or asking a question.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; uses `processes` |
| Feature | `agent.programs` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `kinds` | `array<enum: claude \| codex \| agy \| pi> (<= 4)` | No | — |
| `pi` | `object` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `programs` | `array<object> (<= 20)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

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

### Start a Swarm subtask (`agent.start-part`)

Hands one subtask from your own active request to another of your own agents, with at most 2 levels, 4 running at once and 12 in total.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `agent.swarm` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `root` | `key(request)` | Yes | Root request |
| `parent` | `key(request)` | Yes | Parent request |
| `agent` | `string (<= 40)` | Yes | Which agent takes this part |
| `title` | `string (<= 200)` | Yes | Short description of this part |
| `prompt` | `string (<= 60000)` | Yes | Prompt for this part |
| `name` | `string (<= 80)` | No | A name for this part; asking again with the same name gives the same part back |
| `model` | `string (<= 200) \| null` | No | — |
| `thinking` | `string (<= 80) \| null` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `part` | `key(part)` | Yes | — |
| `request` | `key(request)` | Yes | — |
| `depth` | `integer (1..2)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `at-once-limit` | The maximum number of concurrently running subtasks is reached; wait for one to finish. |
| `cross-person` | A request from another person cannot be split into multiple Swarm subtasks. |
| `depth-limit` | Swarm subtasks can be nested at most two levels deep and cannot be split further. |
| `model` | This program doesn’t offer this model or thinking level now. Choose another. |
| `not-connected` | Check this program first, then connect it. |
| `not-running` | Only an active run can start or stop a subtask. |
| `not-trusted` | Only the person using this device can manage external agent programs or stop Swarm subtasks. |
| `parts-limit` | One request can be split into at most 12 subtasks. |
| `program-missing` | This agent program was not found on this computer. |
| `secret` | This text may hold a key or sign-in credential, so it can’t be handed to a Swarm part. |
| `unbounded` | This program’s own permissions cannot be limited to Orbit’s operations, so it only answers for its own person. |

#### Example

```json
{
  "input": {
    "root": "request:k7m2q9xd4p",
    "parent": "request:k7m2q9xd4p",
    "agent": "claude",
    "title": "Check open questions",
    "prompt": "List the unresolved questions in this note."
  }
}
```

### Ask the agent as agreed beforehand (`agent.start-request`)

Called only by Orbit itself. A request the person agreed to beforehand begins once its words, model, account and destination are proven to be those of the agreement.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person, or agent after confirmation |
| Feature | `agent.request` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `consent` | `string (<= 400)` | Yes | — |
| `ask` | `object` | Yes | — |
| `until` | `date-time` | Yes | Nobody begins after this |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `day-limit` | {person}'s device has taken its requests for today; try after local midnight. |
| `gone` | What the request is about is no longer there |
| `limit` | The queue is full or the limit is reached |
| `no-home` | This agent isn’t on this device |
| `not-agreed` | The person hasn’t agreed to this request |
| `not-trusted` | This device hasn’t authorized the request |
| `over` | The request was withdrawn or its time has passed |
| `reused` | The agent already has this request; it can’t be changed |
| `rule` | Your settings don’t allow this request |
| `too-long` | This is too long for the agent |
| `unavailable` | The agent can’t work here now; nothing was sent to it |

### Stop a Swarm subtask (`agent.stop-part`)

Stops one active Swarm subtask and its child subtasks while other subtasks continue.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `agent.stop` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `part` | `key(part)` | Yes | Which subtask to stop |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-running` | Only an active run can start or stop a subtask. |
| `not-trusted` | Only the person using this device can manage external agent programs or stop Swarm subtasks. |

#### Example

```json
{
  "input": {
    "part": "part:k7m2q9xd4p"
  }
}
```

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
| `next` | `key(request)` | No | Queued request to start next |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `late` | The answer is already being written, so it can’t be stopped |
| `not-trusted` | Only the person of this device can stop a request |

### Undo applied proposed changes (`agent.undo-proposal`)

Reverses all applied steps of this proposal in reverse order under a single click.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `agent.proposals` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `proposal` | `key(proposal)` | Yes | — |
| `undone` | `integer (0..50)` | Yes | — |
| `stayed` | `integer (0..50)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-found` | This proposed change wasn’t found |
| `not-trusted` | Only the person can undo a proposed change |
| `nothing-to-undo` | This proposed change has nothing to undo |

#### Example

```json
{
  "input": {
    "proposal": "proposal:k7m2q9xd4p"
  }
}
```

### Update Swarm subtask progress (`agent.update-part`)

Only the run executing this subtask records its live activity, cost, result or final state.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `agent.progress` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `part` | `key(part)` | Yes | — |
| `run` | `key(run)` | No | — |
| `state` | `enum: waiting \| working \| publishing \| answered \| failed \| stopped` | No | — |
| `activity` | `string (<= 240)` | No | — |
| `model` | `string (<= 200) \| null` | No | — |
| `thinking` | `string (<= 80) \| null` | No | — |
| `why` | `enum (36) \| null` | No | — |
| `cost` | `object` | No | — |
| `result` | `string (<= 200000)` | No | — |
| `endedAt` | `date-time` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-running` | Only an active run can start or stop a subtask. |

#### Example

```json
{
  "input": {
    "part": "part:k7m2q9xd4p",
    "activity": "Reading note"
  }
}
```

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
| `how` | `enum: reply \| comment \| below \| instead \| turn \| null` | Yes | — |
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
