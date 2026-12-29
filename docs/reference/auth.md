# Accounts (`auth`)

English | [简体中文](auth.zh-CN.md) | [Reference index](README.md)

Connects model providers and keeps the keys in the keychain.

| Property | Value |
| --- | --- |
| Module | `auth` |
| Needs | `host`, [`identity`](identity.md) |
| Availability | Can be switched off |
| Platforms | 4 not stated |

## Operations

### Check a model account (`auth.check-account`)

Looks whether the key is still there and asks the provider whether it works, which costs nothing.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent; Computer only; uses `secrets`, `net` |
| Feature | `auth.key-check` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `key(account)` | Yes | Which account |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `state` | `enum: missing \| unchecked \| ready \| refused \| leaving` | Yes | — |
| `blocked` | `object \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This account is no longer on this device. |

### Add a model account (`auth.create-account`)

Adds an account without a key on this device. The key is only entered in the window.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; Computer only; uses `secrets` |
| Feature | `auth.api-key` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `provider` | `string (<= 80)` | Yes | Which provider, such as anthropic |
| `label` | `string (<= 60)` | Yes | A name by which you know it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `key(account)` | Yes | Which account |

#### Refusals

| Code | Meaning |
| --- | --- |
| `name-is-key` | The name seems to contain a key, and names are shown. Choose another. |
| `name-taken` | An account at this provider already has this name. Choose another. |
| `no-name` | Give the account a name. |
| `provider` | Orbit can't connect to this provider with an API key yet. |
| `too-many` | There are too many accounts. Remove one that you don't use first. |

### Remove a model account (`auth.delete-account`)

The account ends at once, and its key is then deleted from the keychain. At the provider the key stays valid.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; Computer only; uses `secrets` |
| Feature | `auth.remove-account` |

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

### Finish a removal (`auth.finish-removal`)

Takes an account that is being removed off the list once its key has left the keychain.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person, or agent after confirmation; Computer only; uses `secrets` |
| Feature | `auth.remove-account` |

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

### List model accounts (`auth.list-accounts`)

The model accounts on this device and whether they work, never a key.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only |
| Feature | `auth.api-key` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `provider` | `string (<= 80)` | No | Which provider, such as anthropic |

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

### List ways to connect (`auth.list-ways`)

The model providers and ways to connect them, with the reason where one isn't open.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only |
| Feature | `auth.ways` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `ways` | `array<object> (<= 100)` | Yes | — |
| `blocked` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Change a model account (`auth.update-account`)

Changes its name, or ends the present key at once so that another can take its place.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; Computer only; uses `secrets` |
| Feature | `auth.api-key` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `key(account)` | Yes | Which account |
| `label` | `string (<= 60)` | No | A name by which you know it |
| `newKey` | `boolean` | No | Another key |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This account is no longer on this device. |
| `name-is-key` | The name seems to contain a key, and names are shown. Choose another. |
| `name-taken` | An account at this provider already has this name. Choose another. |
| `no-name` | Give the account a name. |
