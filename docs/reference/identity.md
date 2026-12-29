# Identity (`identity`)

English | [简体中文](identity.zh-CN.md) | [Reference index](README.md)

Who acts here: I, my devices and my agents.

| Property | Value |
| --- | --- |
| Module | `identity` |
| Needs | `host`, [`store`](store.md) |
| Availability | Always on |
| Platforms | 20 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `identity.open` | Open identity and devices | — | `identity.open` | — |

## Settings

### Member folders location (`identity.member-folder`)

Each member has a folder of his own here.

| Property | Value |
| --- | --- |
| Normal | `"团队/成员与分工"` |
| Type and limits | `string (<= 200)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `"团队/成员与分工"` | The folders of the members are in 团队/成员与分工. |

### Note with member roster (`identity.roster-note`)

So that members who haven't joined yet can be listed.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 200)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `""` | No note lists further members of the team. |
| Text | The note … lists further members of the team. |

### Weekly report folder (`identity.weekly-folder`)

{name} in the path becomes the name of the member.

| Property | Value |
| --- | --- |
| Normal | `"团队/进展汇报/周报/{name}"` |
| Type and limits | `string (<= 200)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `"团队/进展汇报/周报/{name}"` | The weekly reports of the members are in {团队/进展汇报/周报/name}. |

## Operations

### Confirm this device (`identity.confirm-device`)

Confirms this device is still yours, clearing stops from removed devices or a pause after restoring a backup.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `identity.trust` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `seen` | `array<string (<= 60)> (<= 100)` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `look-again` | Another device of yours says that it isn’t yours any more. Look at that first |
| `over` | Orbit is about to start anew on this device. Try again in a moment |

### Who I am here (`identity.get`)

This device, who uses it, agents on this device, and whether any device is waiting for a reply.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `identity.me` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `device` | `string (<= 64)` | Yes | — |
| `key` | `string (<= 60) \| null` | Yes | — |
| `code` | `string (<= 20) \| null` | Yes | — |
| `person` | `string (<= 80)` | Yes | — |
| `called` | `string (<= 80)` | Yes | — |
| `name` | `string (<= 40)` | Yes | — |
| `agents` | `array<object> (<= 20)` | Yes | — |
| `stoppedBy` | `array<string (<= 40)> (<= 100)` | Yes | — |
| `stoppedKeys` | `array<string (<= 60)> (<= 100)` | Yes | — |
| `restoredConflict` | `boolean` | Yes | — |
| `waiting` | `integer (0..1000)` | Yes | — |
| `others` | `array<object> (<= 50)` | Yes | — |

### I wrote that (`identity.link-records`)

What was written there shows my name. It changes the name only and gives no right.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `identity.writer` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `string (<= 200)` | Yes | The key of a device, or a name in old records such as old:personal:me |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `look-again` | Another device of yours says that it isn’t yours any more. Look at that first |
| `over` | Orbit is about to start anew on this device. Try again in a moment |
| `self` | This is the device you are using |
| `taken` | Another device already goes by this ID. Don’t say yes to it |
| `unknown` | The record of this device hasn’t arrived, or its signature doesn’t fit |

### List remote agents (`identity.list-agents`)

Which agents answer this device on other trusted devices.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `identity.agents` |

#### Input

No input.

#### Answer

`array<object> (<= 1000)`

### List devices (`identity.list-devices`)

The devices in this vault, whose they are, and whether other devices still let them in.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `identity.devices` |

#### Input

No input.

#### Answer

`array<object> (<= 1000)`

### Open identity and devices (`identity.open`)

Shows me, my agents and my devices.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `identity.overview` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `string (<= 200)` | No | The key of a device, or a name in old records such as old:personal:me |

#### Answer

No output.

### Remove a device (`identity.remove-device`)

Stops it on this device at once; other devices that trust this one stop it after syncing. What it wrote stays. It cannot be undone.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `identity.remove-device` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 60)` | Yes | The key of the device |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `look-again` | Another device of yours says that it isn’t yours any more. Look at that first |
| `over` | Orbit is about to start anew on this device. Try again in a moment |
| `self` | This is the device you are using |
| `taken` | Another device already goes by this ID. Don’t say yes to it |
| `unknown` | The record of this device hasn’t arrived, or its signature doesn’t fit |

### Start this device anew (`identity.renew-device`)

It gets a new signing key and comparison code, and other devices have to say yes again. For after a removal, or when somebody else uses this device from now on.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `identity.trust` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `before` | `enum: me \| other` | Yes | — |
| `person` | `string (<= 80)` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | Orbit is about to start anew on this device. Try again in a moment |
| `unknown` | That person is not in this device’s list. |

### Update this device’s record (`identity.set-device`)

Called by Orbit itself: signs the record of this device and writes it into the vault.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `identity.devices` |

#### Input

No input.

#### Answer

No output.

### Trust this device (`identity.trust-device`)

Confirms whose device this is: it may ask the agents here, and what is written on it is credited accordingly.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `identity.trust` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 60)` | Yes | The key of the device |
| `seen` | `array<string (<= 60)> (<= 100)` | No | — |
| `person` | `string (<= 80)` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `look-again` | Another device of yours says that it isn’t yours any more. Look at that first |
| `over` | Orbit is about to start anew on this device. Try again in a moment |
| `self` | This is the device you are using |
| `taken` | Another device already goes by this ID. Don’t say yes to it |
| `unknown` | The record of this device hasn’t arrived, or its signature doesn’t fit |

### I didn’t write that (`identity.unlink-records`)

What was written there no longer shows my name; if it is a device, it isn’t trusted any more either.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `identity.writer` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `string (<= 200)` | Yes | The key of a device, or a name in old records such as old:personal:me |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `look-again` | Another device of yours says that it isn’t yours any more. Look at that first |
| `over` | Orbit is about to start anew on this device. Try again in a moment |
| `self` | This is the device you are using |
| `taken` | Another device already goes by this ID. Don’t say yes to it |
| `unknown` | The record of this device hasn’t arrived, or its signature doesn’t fit |

### Change a name (`identity.update`)

Changes my name, or the name of this device.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `identity.alias` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `called` | `string (<= 80)` | No | — |
| `device` | `string (<= 40)` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | Orbit is about to start anew on this device. Try again in a moment |

### Set an agent on this device (`identity.update-agent`)

Its name, and whether it answers other devices here. Concerns this device only.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `identity.agents` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `agent` | `string (<= 40)` | Yes | — |
| `name` | `string (<= 80)` | No | — |
| `answers` | `boolean` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | Orbit is about to start anew on this device. Try again in a moment |
| `unknown` | Give it a name first |

### Read the device records (`identity.update-known`)

Called by Orbit itself.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `identity.trust` |

#### Input

No input.

#### Answer

No output.
