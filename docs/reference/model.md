# Models (`model`)

English | [简体中文](model.zh-CN.md) | [Reference index](README.md)

Says which model is used, through which account and within which limits.

| Property | Value |
| --- | --- |
| Module | `model` |
| Needs | [`auth`](auth.md), `host` |
| Availability | Can be switched off |
| Platforms | 10 not stated |

## Settings

### Most tokens in one answer (`model.longest-answer`)

Thinking counts too, and 0 leaves the length to the model.

| Property | Value |
| --- | --- |
| Normal | `0` tokens |
| Type and limits | `integer (0..1000000), step 1000` tokens |
| Who may set it | Person (all devices) |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `0` | How long an answer may get is up to the model. |
| `10` | An answer has at most 10 tokens, with its thinking. |

### Most per month, by estimate (`model.month-limit`)

Orbit estimates it from published prices, so the provider's bill can differ; 0 means no limit.

| Property | Value |
| --- | --- |
| Normal | `20` US dollars |
| Type and limits | `integer (0..10000), step 5` US dollars |
| Who may set it | This device only |
| Level | Main |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `0` | This device sets no limit on what models may cost a month. |
| `20` | By Orbit's estimate, this device spends at most 20 US dollars a month on models. |

## Operations

### Choose a model (`model.choose`)

Sets the model and thinking level that answer on this device. Text is sent only after you agree.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; Computer only |
| Feature | `model.choose` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `model` | `string (<= 200)` | Yes | Which model, such as anthropic/claude-opus-5-6 |
| `level` | `string (<= 20)` | No | Thinking level, one that this model offers |

#### Answer

No output.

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
| Rights | Person only; Computer only |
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

Agrees, on this device, that text goes to this model through this account, to the place and at the price that were read.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; Computer only |
| Feature | `model.disclosure` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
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

### Stop sending text to a provider (`model.delete-consent`)

Takes back everything this device has agreed to for this account.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; Computer only |
| Feature | `model.disclosure` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `key(account)` | Yes | Which account |

#### Answer

No output.

### List models (`model.list`)

The models that can answer, their thinking levels and prices, and why one can't be used.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only |
| Feature | `model.choose` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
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
| Rights | Person or agent; Computer only |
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

### See whether a model is ready (`model.status`)

Which model and account would be used now, where text would go and at which price, or why not. Doesn't use the network.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only |
| Feature | `model.why-not` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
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
| `blocked` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```
