# Models (`model`)

English | [简体中文](model.zh-CN.md) | [Reference index](README.md)

Says which model is used, through which account and within which limits.

| Property | Value |
| --- | --- |
| Module | `model` |
| Needs | [`auth`](auth.md), `host` |
| Availability | Can be switched off |
| Platforms | 8 all, 2 different ([details](platforms.md)) |

## Settings

### Maximum tokens per answer (`model.longest-answer`)

Caps the number of tokens one answer may use, reasoning included; an answer that reaches the cap is cut there and marked. Lower model-specific caps still apply; 0 lets the model decide. If a model can't keep to a cap, nothing is sent and Orbit says why.

| Property | Value |
| --- | --- |
| Normal | `16000` |
| Type and limits | `integer (0..1000000)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `0` | How long an answer may get is up to the model. |
| `16000` | An answer has at most 16000 tokens, with its thinking. |

### Monthly cost limit (estimated) (`model.month-limit`)

Sets a monthly estimated spending limit (in US dollars) for model requests on this device based on published pricing; actual provider bills may differ. Interrupted requests or responses missing usage counts reserve their maximum estimate; set to 0 for no limit.

| Property | Value |
| --- | --- |
| Normal | `20` |
| Type and limits | `integer (0..10000)` |
| Who may set it | This device only |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `0` | This device sets no limit on what models may cost a month. |
| `20` | By Orbit's estimate, this device spends at most 20 US dollars a month on models. |

## Operations

### Check a model server of my own (`model.check-server`)

Asks the server which models it has and notes them. Nothing of your notes is sent, and it costs nothing.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `net` |
| Feature | `model.own-server` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `server` | `key(server)` | Yes | Which model server |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `models` | `integer (0..200)` | Yes | — |
| `trouble` | `enum: unreachable \| refused \| no-list \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This model server is no longer on this device. |
| `no-key` | Enter the key of this server first. |

### Choose a model (`model.choose`)

Choose the model for answers on this device. On a computer, choose models for semantic search and ranking too. Changing or turning off a search model withdraws consent for that use.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; uses `workers`, `surroundings` |
| Feature | `model.choose` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `enum: answers \| vectors \| ranking` | No | For which work; without it answering |
| `model` | `string (<= 200) \| null` | Yes | Which model, such as anthropic/claude-opus-5-6 |
| `level` | `string (<= 20)` | No | Thinking level, one that this model offers |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `back` | `object` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This model isn't in the list. |
| `level` | Choose a thinking level that this model offers. |
| `unready` | The list of models can't be read now. |

### Choose the account that pays (`model.choose-account`)

Sets which account this device uses at a provider. Another one never steps in by itself.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `model.account-in-use` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `key(account)` | Yes | Which account |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This account is no longer on this device. |

### Agree to send text to a provider (`model.create-consent`)

Agrees, on this device, that text for this work goes to this model through this account, to the place and at the price that were read.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; preview required; uses `workers`, `surroundings` |
| Feature | `model.disclosure` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `enum: answers \| vectors \| ranking` | No | For which work; without it answering |
| `account` | `key(account)` | Yes | Which account |
| `model` | `string (<= 200)` | Yes | Which model, such as anthropic/claude-opus-5-6 |
| `notice` | `string (<= 80)` | Yes | Number of the notice that was read |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The recipient, account, key or price has just changed. Please read it again. |
| `unready` | The list of models can't be read now. |

### Add a model server of my own (`model.create-server`)

Adds a model server by its address, such as Ollama on this computer.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; uses `surroundings` |
| Feature | `model.own-server` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `address` | `string (<= 400)` | Yes | Its address, such as http://localhost:11434 or https://models.example.org/v1 |
| `name` | `string (<= 60)` | No | A name by which you know it; without it the address gives one |
| `keyed` | `boolean` | No | Whether it needs an API key |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `server` | `key(server)` | Yes | Which model server |

#### Refusals

| Code | Meaning |
| --- | --- |
| `address` | This address can't be used. Write it like http://localhost:11434 or https://models.example.org/v1. |
| `http` | An address on the internet must begin with https; http is only for this computer or your own network. |
| `not-on-phone` | Add a model server of your own on a computer. |
| `too-many` | There are too many model servers. Remove one that you don't use first. |

### Stop sending text to a provider (`model.delete-consent`)

Revoke consent on this device for one purpose or, if omitted, for all uses of this account.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `model.disclosure` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `key(account)` | Yes | Which account |
| `work` | `enum: answers \| vectors \| ranking` | No | For which work; without it answering |

#### Answer

No output.

### Remove a model server of my own (`model.delete-server`)

Removes it from Orbit only; the program itself goes on running.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `model.own-server` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `server` | `key(server)` | Yes | Which model server |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This model server is no longer on this device. |
| `has-key` | Remove its key first, then the server. |

### List models (`model.list`)

The models for this work, their thinking levels and prices, and why one can't be used.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `workers`, `surroundings` |
| Feature | `model.choose` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `enum: answers \| vectors \| ranking` | No | For which work; without it answering |
| `find` | `string (<= 80)` | No | Words of its name |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `models` | `array<object> (<= 2000)` | Yes | — |
| `blocked` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "find": "opus"
  }
}
```

### List accounts that can pay (`model.list-accounts`)

The model accounts on this device, which one is in use at each provider, and why one can't be used.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `model.account-in-use` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `provider` | `string (<= 80)` | No | Which model provider |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `accounts` | `array<object> (<= 100)` | Yes | — |
| `blocked` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "provider": "anthropic"
  }
}
```

### See what models used this month (`model.list-usage`)

What this device used this month, by model and account, at a cost that Orbit estimates from published prices.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `workers`, `surroundings` |
| Feature | `model.usage` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `month` | `string (<= 7)` | Yes | — |
| `limit` | `integer (0..10000)` | Yes | — |
| `cost` | `integer (>= 0)` | Yes | — |
| `lines` | `array<object> (<= 500)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Check the local search model (`model.local-info`)

Checks the runtime, model size and free space on this computer, and whether another member still uses it, without going online.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `localEmbeddings` |
| Feature | `model.search-models` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `supported` | `boolean` | Yes | — |
| `storageBlocked` | `boolean` | No | This device cannot store the model safely outside the vault |
| `free` | `integer (>= 0)` | Yes | — |
| `bytes` | `integer (>= 0)` | Yes | — |
| `sha` | `string (<= 64)` | Yes | — |
| `usedByOthers` | `boolean` | Yes | Another member on this device still uses this model |

#### Example

```json
{
  "input": {}
}
```

### Manage the local search model (`model.manage-local`)

Review the licence and size of EmbeddingGemma 2, download and enable it after confirmation, or remove the local file; where the computer has no llama.cpp, the official build is downloaded with it. While another member on this device still uses the model, removing only clears your own choice.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `localEmbeddings` |
| Feature | `model.search-models` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `action` | `enum: review \| install \| remove` | Yes | — |
| `ticket` | `string (<= 80)` | No | Download confirmation or SHA-256 of the file to remove |

#### Answer

`object | null`

#### Example

```json
{
  "input": {
    "action": "review"
  }
}
```

### Save a model server check (`model.record-server-check`)

Only Orbit can save the model list or problem from the check on this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `model.own-server` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `server` | `key(server)` | Yes | Which model server |
| `revision` | `integer (>= 1)` | Yes | — |
| `models` | `array<object> (<= 200)` | No | — |
| `trouble` | `enum: unreachable \| refused \| no-list` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `models` | `integer (0..200)` | Yes | — |
| `trouble` | `enum: unreachable \| refused \| no-list \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This model server is no longer on this device. |
| `not-allowed` | Only Orbit can save a check result. |

### Reserve what a request can cost (`model.reserve-request`)

Checks the terms once more before a request is sent, and records it at the most it can write and cost.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent; uses `net`, `workers`, `surroundings` |
| Feature | `model.cost-limit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | — |
| `exchange` | `string (<= 200)` | Yes | Which sending |
| `work` | `enum: answers \| vectors \| ranking` | No | For which work; without it answering |
| `model` | `string (<= 200)` | Yes | Which model, such as anthropic/claude-opus-5-6 |
| `level` | `string (<= 20)` | No | Thinking level, one that this model offers |
| `seal` | `string (<= 80)` | Yes | — |
| `bytes` | `integer (>= 1)` | Yes | How many bytes the request has |
| `asked` | `integer (>= 0)` | Yes | Most tokens the request wants written; 0 if it writes no text |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `longest` | `integer (>= 0)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `answer-full` | This answer has used all the tokens that one answer may have. |
| `month-limit` | This request could go beyond the limit for the month, so it wasn't sent. |
| `not-allowed` | Only Orbit itself records use, when it sends a request. |
| `stopped` | This request has gone out before and isn't sent again. |

### Record what a request really used (`model.settle-request`)

Replaces the most that was reserved by what the provider counted, or by nothing if the request never left.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `model.usage` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | No | — |
| `exchange` | `string (<= 200)` | No | Which sending |
| `row` | `key(exchange)` | No | — |
| `sending` | `boolean` | No | — |
| `used` | `object \| null` | Yes | — |
| `refused` | `enum: used-up` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself records use, when it sends a request. |

### See whether a model is ready (`model.status`)

Which model and account would be used now, where text would go and at which price, or why not. Doesn't use the network.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `workers`, `surroundings` |
| Feature | `model.why-not` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `work` | `enum: answers \| vectors \| ranking` | No | For which work; without it answering |
| `model` | `string (<= 200)` | No | Which model, such as anthropic/claude-opus-5-6 |
| `level` | `string (<= 20)` | No | Thinking level, one that this model offers |
| `pictures` | `integer (0..100000)` | No | How many pictures one message carries |
| `bytes` | `integer (>= 0)` | No | How many bytes the request has |
| `seal` | `string (<= 80)` | No | The terms seen before; if any of them changed, they no longer hold |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `choice` | `object \| null` | Yes | — |
| `terms` | `object \| null` | Yes | — |
| `signIn` | `object` | No | — |
| `blocked` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Change a model server of my own (`model.update-server`)

Changes its name, its address, whether it needs a key, or its models. Another address needs a new yes.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `model.own-server` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `server` | `key(server)` | Yes | Which model server |
| `name` | `string (<= 60)` | No | A name by which you know it; without it the address gives one |
| `address` | `string (<= 400)` | No | Its address, such as http://localhost:11434 or https://models.example.org/v1 |
| `keyed` | `boolean` | No | — |
| `models` | `array<object> (<= 200)` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `address` | This address can't be used. Write it like http://localhost:11434 or https://models.example.org/v1. |
| `gone` | This model server is no longer on this device. |
| `http` | An address on the internet must begin with https; http is only for this computer or your own network. |
