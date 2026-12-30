# Mention (`mention`)

English | [简体中文](mention.zh-CN.md) | [Reference index](README.md)

Turns an @ into a person, an agent, a note, an item or a tool, and hands requests to agents.

| Property | Value |
| --- | --- |
| Module | `mention` |
| Needs | [`docmodel`](docmodel.md), [`identity`](identity.md) |
| Availability | Can be switched off |
| Platforms | 16 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `mention.open` | Ask an agent here | — | `mention.open` | A note is open |
| `mention.resend` | Send mentions again | — | `mention.resend` | A note is open; Team space |

## Operations

### Ask an agent (`mention.ask`)

Only the person in the window can review a request or retry. Nothing is sent until they confirm the words, recipients and current terms.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `mention.ask` |

#### Input

`object`

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `asked` | `array<key(request)> (<= 20)` | Yes | — |
| `open` | `array<object> (<= 20)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The passage or its discussion changed; nothing was sent to the agent |
| `invalid` | A request doesn’t match its digest |
| `no` | The request was cancelled. |
| `open` | A request is still open, so the sending stays |
| `other-person` | This belongs to another person; nothing was sent to the agent |
| `person-only` | Only the person in the window can confirm a request. |
| `sent` | This was already sent; no agent was asked again |
| `stored` | This sending is already stored and can’t be changed |
| `terms` | The present model, account and destination weren’t shown yet when you pressed, so nothing was sent. Look at them, then send again |
| `unavailable` | This agent can’t be asked |
| `unsure` | Orbit is still checking what was sent before; try again in a moment |

### Make a task of a mention (`mention.convert`)

Creates or reuses a task for a mention, or links an existing task by revision; keeps the passage without editing the note.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; Team space |
| Feature | `mention.convert` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `string (<= 400)` | Yes | — |
| `file` | `key(file)` | No | — |
| `words` | `string (<= 2000)` | Yes | — |
| `reminder` | `object` | No | — |
| `person` | `string (<= 200)` | No | — |
| `mode` | `object` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `link` | `string (<= 64)` | Yes | — |
| `task` | `key(task)` | Yes | — |
| `reused` | `boolean` | Yes | — |
| `pinned` | `boolean` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The task changed meanwhile; check it before linking |
| `duplicate` | This mention is already linked to another task |
| `not-found` | That task can’t be found or was deleted |
| `other-person` | You can only act on your own mentions. |

### Discard a request that wasn’t sent (`mention.delete-sending`)

Stops any pending requests so none start later and removes this device’s record without changing sent words.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `mention.unasked` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | Key of the sending |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `open` | A request is still open, so the sending stays |
| `other-person` | This belongs to another person; nothing was sent to the agent |
| `unsure` | Orbit is still checking what was sent before; try again in a moment |

### List where someone is named (`mention.list`)

Finds paragraphs, list items and table cells in notes where a person, agent or everyone is named, with any linked task.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `mention.places` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `who` | `union (4)` | No | — |
| `file` | `key(file)` | No | — |
| `unconverted` | `boolean` | No | — |
| `limit` | `integer (1..500)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `places` | `array<object> (<= 500)` | Yes | — |
| `scanned` | `integer (0..100000)` | Yes | — |

### List requests not asked yet (`mention.list-sendings`)

Lists unfinished sendings made by the current person on this device.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `mention.unasked` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `string (<= 400)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sendings` | `array<object> (<= 200)` | Yes | — |

### List what @ can name (`mention.list-targets`)

Lists the people, agents, notes, passages, sentences, items and tools that @ would show.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `mention.choose` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `query` | `string (<= 200)` | No | — |
| `kinds` | `array<enum (8)> (<= 10)` | No | — |
| `inside` | `object` | No | — |
| `limit` | `integer (1..100)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 100)` | Yes | — |

### Ask an agent here (`mention.open`)

Opens the small ask box for the current paragraph or selection without editing the note; the answer goes below, in place, or as a comment.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `mention.ask-here` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | No | — |
| `at` | `string (<= 4000)` | No | — |
| `agent` | `object` | No | — |
| `answer` | `enum: below \| instead \| reply` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | Open a note first |
| `off` | The interface is not open |

### Preview a mention and task (`mention.open-convert`)

Review the passage and task title, or choose an existing task.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Team space |
| Feature | `mention.convert` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `string (<= 400)` | Yes | — |
| `file` | `key(file)` | No | — |
| `words` | `string (<= 2000)` | Yes | — |
| `reminder` | `object` | No | — |

#### Answer

No output.

### Open a mentioned identity (`mention.open-name`)

Show me or a local agent in Identity and devices without asking the agent.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `mention.name-button` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `target` | `object` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This name is no longer available here. |

### Put a request away in its note (`mention.put-away-request`)

A request that has ended is no longer shown in its note; an answer that was kept stays on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `mention.ask-here` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | — |
| `at` | `string (<= 40)` | Yes | — |

#### Answer

No output.

### Update a local mention reminder (`mention.remember`)

Keep track of passages that name me in shared notes on this device, so a small edit does not notify me twice.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent; Team space |
| Feature | `mention.called` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | — |
| `version` | `string (<= 80)` | Yes | — |

#### Answer

No output.

### Send mentions again (`mention.resend`)

After checking edit and resend rights, posts one whole-note comment naming the distinct people mentioned on the page (excluding self) without editing note properties.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; Team space |
| Feature | `mention.resend` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | No | — |
| `path` | `string (<= 1000)` | No | — |
| `seenVersion` | `string (<= 80)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `told` | `array<union (4)> (<= 500)` | Yes | — |
| `comment` | `key(comment) \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The note changed meanwhile; review it and send again |
| `nobody` | Nobody else is named in this note |
| `not-allowed` | You don’t have permission to send mentions on this note again |
| `other-person` | This belongs to another person; nothing was sent to the agent |
| `too-many` | These names do not fit in one comment. Nothing was sent. |

### Clear mention links of erased records (`mention.scrub-links`)

Clears the excerpt, task and passage pointers of mention-to-task rows after their task or passage is erased for good, restoring the pending mention.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `mention.convert` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `links` | `array<string (<= 64)> (<= 500)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scrubbed` | `integer (0..500)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself clears mention links. |

### Clear a sending that is settled (`mention.settle-sending`)

Clear a record only when every request is known, or its words certainly never left.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `mention.unasked` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | Key of the sending |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `open` | A request is still open, so the sending stays |
| `other-person` | This belongs to another person; nothing was sent to the agent |

### Open a referenced paragraph or sentence (`mention.show-place`)

Find the quoted words without changing the note.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `mention.reference` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `block` | `string (<= 1024)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | The original passage could not be found. |

### Show a hidden request again (`mention.show-request`)

Show a hidden request in its note without sending it again.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `mention.ask-here` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | — |

#### Answer

No output.

### Store the requests that are about to leave (`mention.store-sending`)

Keep the exact requests on this device before the words leave; what is stored is never rewritten, and nothing is stored once the words or a request have left.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `mention.unasked` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | Key of the sending |
| `asks` | `array<object> (<= 1000)` | Yes | — |
| `source` | `string (<= 400) \| null` | Yes | — |
| `at` | `date-time` | Yes | Written at |
| `until` | `date-time` | Yes | Nobody begins after this |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `invalid` | A request doesn’t match its digest |
| `other-person` | This belongs to another person; nothing was sent to the agent |
| `sent` | This was already sent; no agent was asked again |
| `stored` | This sending is already stored and can’t be changed |
| `unsure` | Orbit is still checking what was sent before; try again in a moment |

### Unlink a mention from its task (`mention.unlink`)

Removes the link between a mention and a task, restoring the pending mention reminder.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; Team space |
| Feature | `mention.convert` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `link` | `string (<= 64)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `other-person` | You can only act on your own mentions. |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `mention.name-button` | Open a name in the text | `mention.open-name` | Show me or a local agent in Identity and devices without asking the agent. |
| `mention.places` | Where somebody is named | `mention.list` | Finds paragraphs, list items and table cells in notes where a person, agent or everyone is named, with any linked task. |
