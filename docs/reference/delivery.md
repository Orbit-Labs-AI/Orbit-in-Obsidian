# Remote requests (`delivery`)

English | [简体中文](delivery.zh-CN.md) | [Reference index](README.md)

Ask an agent on one device to answer a shared comment or message and see its receipts.

| Property | Value |
| --- | --- |
| Module | `delivery` |
| Needs | [`identity`](identity.md), [`store`](store.md), [`sync`](sync.md) |
| Availability | Can be switched off |
| Platforms | 7 all |

## Operations

### Decide who can ask this agent (`delivery.allow`)

Allows or declines requests from a trusted device for shared comments or messages. A null decision clears the device rule so the next request asks again. For a single request, choose allow or decline.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `delivery.check` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 60)` | Yes | — |
| `agent` | `string (<= 40)` | Yes | — |
| `allow` | `boolean \| null` | Yes | — |
| `request` | `key(request)` | No | — |

#### Answer

No output.

### Save a signed message (`delivery.publish`)

The issuing device writes the signed record to the vault.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `delivery.once` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | Yes | — |

#### Answer

No output.

### Record a verified message (`delivery.remember`)

Records only a request or receipt that Orbit has just verified or authorized.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `delivery.proof` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | Yes | — |

#### Answer

No output.

### Ask an agent on another device (`delivery.send`)

Confirms the receiving device and the payer, then sends a request about a shared comment or message without note text.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; preview required; uses `host.this-device` |
| Feature | `delivery.send` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ask` | `object` | Yes | — |
| `until` | `date-time` | Yes | — |
| `to` | `object` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `device` | `string (<= 64)` | Yes | — |
| `key` | `string (<= 60)` | Yes | — |
| `on` | `string (<= 40)` | Yes | — |
| `name` | `string (<= 80)` | Yes | — |
| `payer` | `string (<= 80)` | Yes | — |
| `mine` | `boolean` | Yes | — |

### Check a remote request (`delivery.status`)

Reports verified receipts. Silence does not say whether work began.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `delivery.reach` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum: unheard \| arrived \| stop-requested \| started \| refused \| answered` | Yes | — |
| `events` | `array<object> (<= 20)` | Yes | — |
| `aside` | `enum: waiting \| untrusted \| broken \| null` | Yes | — |

### Withdraw a remote request (`delivery.stop`)

Asks the original device to stop if no start has been reported.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `delivery.send` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | — |
| `to` | `object` | Yes | — |

#### Answer

No output.
