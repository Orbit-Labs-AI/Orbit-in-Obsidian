# Mention (`mention`)

English | [简体中文](mention.zh-CN.md) | [Reference index](README.md)

Turns an @ into a person, an agent or an item, and hands requests to agents.

| Property | Value |
| --- | --- |
| Module | `mention` |
| Needs | [`docmodel`](docmodel.md), [`identity`](identity.md) |
| Availability | Can be switched off |
| Platforms | 17 not stated |

## Operations

### Clear a sending that is settled (`mention.settle-sending`)

Clear a record only when every request is known, or its words certainly never left.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person, or agent after confirmation |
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
| `other-person` | This belongs to another person; nothing was sent |

### Store the requests that are about to leave (`mention.store-sending`)

Keep the exact requests on this device before the words leave; what is stored is never rewritten, and nothing is stored once the words or a request have left.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person, or agent after confirmation |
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
| `other-person` | This belongs to another person; nothing was sent |
| `sent` | This was already sent; no agent was asked again |
| `stored` | This sending is already stored and can’t be changed |
| `unsure` | Orbit is still checking what was sent before; try again in a moment |
