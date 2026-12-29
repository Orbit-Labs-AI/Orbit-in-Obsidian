# Mention (`mention`)

English | [简体中文](mention.zh-CN.md) | [Reference index](README.md)

Turns an @ into a person, an agent, a note, an item or a tool, and hands requests to agents.

| Property | Value |
| --- | --- |
| Module | `mention` |
| Needs | [`docmodel`](docmodel.md), [`identity`](identity.md) |
| Availability | Can be switched off |
| Platforms | 16 all, 1 different ([details](platforms.md)) |

## Operations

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

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `mention.name-button` | Open a name in the text | `mention.open-name` | Show me or a local agent in Identity and devices without asking the agent. |
| `mention.places` | Where somebody is named | `mention.list` | Finds paragraphs, list items and table cells in notes where a person, agent or everyone is named, with any linked task. |
