# Identity (`identity`)

English | [简体中文](identity.zh-CN.md) | [Reference index](README.md)

Who acts here: I, my devices and my agents.

| Property | Value |
| --- | --- |
| Module | `identity` |
| Needs | `host`, [`store`](store.md) |
| Availability | Always on |
| Platforms | 19 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `identity.open` | Open identity and devices | — | `identity.open` | — |
| `identity.open-groups` | Show groups | — | `identity.open-members` | Team space |
| `identity.open-members` | Show team members | — | `identity.open-members` | Team space |

## Settings

### Member folders location (`identity.member-folder`)

Sets where the folders of the members are. Each member has a folder of their own there.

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

Names the note that holds the roster, so that members who haven't joined yet are listed too.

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

### New group (`identity.create-group`)

Puts several members under one name, so that one @ mentions them.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `identity.groups` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string (<= 60)` | Yes | The name that is shown |
| `members` | `array<string (<= 80)> (<= 500)` | Yes | Who is in it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `group` | `key(group)` | Yes | Which group |

#### Refusals

| Code | Meaning |
| --- | --- |
| `everyone` | This name is for mentioning everyone. Choose another one. |
| `shape` | A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end. |
| `taken` | Another member has this name now or had it before. Choose another one. |

#### Example

```json
{
  "input": {
    "name": "Design",
    "members": [
      "gh-bob"
    ]
  }
}
```

### Add names to the list (`identity.create-member`)

Adds people who haven’t joined themselves. It is for showing and choosing only and gives no right. Who is in the list already stays as he is.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `identity.members` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `members` | `array<object> (<= 1000)` | Yes | Whom to add |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `added` | `array<string (<= 80)> (<= 1000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `everyone` | This name is for mentioning everyone. Choose another one. |
| `shape` | A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end. |
| `taken` | Another member has this name now or had it before. Choose another one. |
| `username` | A GitHub username has only letters, digits and single hyphens. |

#### Example

```json
{
  "input": {
    "members": [
      {
        "name": "Bob",
        "username": "bob"
      }
    ]
  }
}
```

### Delete a group (`identity.delete-group`)

The group no longer stands in the @ list. Its members and the mentions that were sent stay.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `identity.groups` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `group` | `key(group)` | Yes | Which group |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-group` | There is no such group, or its record hasn’t arrived. |

### Delete a name from the list (`identity.delete-member`)

Deletes a name that nobody has joined under, such as a mistyped one. What he wrote and what he was given stays.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `identity.members` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `person` | `string (<= 80)` | Yes | The ID of a member |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `joined` | Somebody has joined under this name, so it can’t be deleted from the list. |
| `not-there` | Nobody of that ID is in the list, or the record hasn’t arrived. |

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

### Who this is (`identity.get-card`)

Who a person or an agent is, what is in his hands, and why a record shows this name.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `identity.member-card` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `person` | `string (<= 80)` | Yes | The ID of the person |
| `agent` | `string (<= 40)` | No | Which agent of his; without it he himself |
| `model` | `string (<= 200)` | No | — |
| `device` | `string (<= 64)` | No | The device that wrote the record |
| `at` | `date-time` | No | — |
| `old` | `string (<= 200)` | No | Where a record of an earlier version came from |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string (<= 200)` | Yes | — |
| `kind` | `enum: me \| person \| agent` | Yes | — |
| `says` | `string (<= 400) \| null` | Yes | — |
| `lines` | `array<object> (<= 20)` | Yes | — |
| `missing` | `array<object> (<= 20)` | Yes | — |
| `because` | `array<string (<= 400)> (<= 10)` | Yes | — |
| `source` | `string (<= 200) \| null` | Yes | The key of a device, or a name in old records such as old:personal:me |

### Import from an older store: Earlier bylines (`identity.import-earlier-names`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `identity.alias` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `hold` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Get invitation link (`identity.invite`)

Make a link with this device’s public key and name. It opens the question and grants nothing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Team space |
| Feature | `identity.invite` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `address` | `string (<= 4096)` | Yes | — |

### Join under this name (`identity.join`)

Says who I am in this team. It changes the name that is shown and trusts no device. Used again it renames me, and my earlier names still find me.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space |
| Feature | `identity.join` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string (<= 60)` | Yes | The name that is shown |
| `as` | `string (<= 80)` | No | Myself as the list has me already, such as a name from the earlier version; without it I am added |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `person` | `string (<= 80)` | Yes | The ID of a member |

#### Refusals

| Code | Meaning |
| --- | --- |
| `everyone` | This name is for mentioning everyone. Choose another one. |
| `joined-elsewhere` | Somebody has joined under this name on another device. If that is you too, say first that the device is yours. |
| `not-there` | Nobody of that ID is in the list, or the record hasn’t arrived. |
| `shape` | A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end. |
| `taken` | Another member has this name now or had it before. Choose another one. |

#### Example

```json
{
  "input": {
    "name": "Mei"
  }
}
```

### Keep my folders in place (`identity.keep-folders`)

Called by Orbit itself: notes where my folders are and moves them when my name has changed. It moves nobody else’s.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; Team space; uses `files` |
| Feature | `identity.member-folders` |

#### Input

No input.

#### Answer

No output.

### I wrote that (`identity.link-records`)

What was written there shows my name. It changes the name only and gives no right.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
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
| `person-only` | Only you can stop trusting this device. |
| `self` | This is the device you are using |
| `taken` | Another device already goes by this ID. Don’t say yes to it |
| `trusted` | This device is still trusted and can’t be marked as not mine. Remove it instead. |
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
| `invitedBy` | `string (<= 80)` | No | — |

#### Answer

No output.

### Show who this is (`identity.open-card`)

Shows who a person or an agent is and what is in his hands.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `identity.member-card` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `person` | `string (<= 80)` | Yes | The ID of the person |
| `agent` | `string (<= 40)` | No | Which agent of his; without it he himself |
| `model` | `string (<= 200)` | No | — |
| `device` | `string (<= 64)` | No | The device that wrote the record |
| `at` | `date-time` | No | — |
| `old` | `string (<= 200)` | No | Where a record of an earlier version came from |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

### Show team members (`identity.open-members`)

Opens the list of members: who is in this team and who hasn’t joined yet. Or opens the groups.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Team space |
| Feature | `identity.members` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `groups` | `boolean` | No | The groups instead of the list of members |

#### Answer

No output.

### Note a folder move (`identity.plan-folder`)

Called by Orbit itself.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent; Team space |
| Feature | `identity.member-folders` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `which` | `enum: own \| weekly` | Yes | — |
| `person` | `string (<= 80)` | Yes | The ID of a member |
| `from` | `string (<= 1000)` | No | — |
| `to` | `string (<= 1000)` | No | — |

#### Answer

No output.

### Remove a device (`identity.remove-device`)

Stops it on this device at once; other devices that trust this one stop it after syncing. What has arrived here from it keeps its effect; what arrives later counts only if you confirm it here. It cannot be undone.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `identity.remove-device` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 60)` | Yes | The key of the device |
| `late` | `boolean` | No | Confirm that what arrived after the removal was written before it |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `look-again` | Another device of yours says that it isn’t yours any more. Look at that first |
| `over` | Orbit is about to start anew on this device. Try again in a moment |
| `person-only` | Only you can stop trusting this device. |
| `self` | This is the device you are using |
| `taken` | Another device already goes by this ID. Don’t say yes to it |
| `trusted` | This device is still trusted and can’t be marked as not mine. Remove it instead. |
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

### This folder is mine (`identity.take-folder`)

A folder stands there already: say that it is mine. No file changes.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space |
| Feature | `identity.member-folders` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `which` | `enum: own \| weekly` | Yes | — |
| `path` | `string (<= 1000)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-there` | Join the team first. |
| `theirs` | This is the folder of another member. |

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
| `also` | `array<object> (<= 99)` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `look-again` | Another device of yours says that it isn’t yours any more. Look at that first |
| `over` | Orbit is about to start anew on this device. Try again in a moment |
| `person-only` | Only you can stop trusting this device. |
| `self` | This is the device you are using |
| `taken` | Another device already goes by this ID. Don’t say yes to it |
| `trusted` | This device is still trusted and can’t be marked as not mine. Remove it instead. |
| `unknown` | The record of this device hasn’t arrived, or its signature doesn’t fit |

### I didn’t write that (`identity.unlink-records`)

What was written there no longer shows my name. A device that is still trusted can’t be unlinked this way; removing it stops the trust. Only for a former key of this device itself does taking back withdraw the trust as well.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `identity.writer` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `string (<= 200)` | Yes | The key of a device, or a name in old records such as old:personal:me |
| `undecided` | `boolean` | No | Leave the author undecided |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `gone` | This device was removed for good. Start it anew over there; it gets a new comparison code |
| `look-again` | Another device of yours says that it isn’t yours any more. Look at that first |
| `over` | Orbit is about to start anew on this device. Try again in a moment |
| `person-only` | Only you can stop trusting this device. |
| `self` | This is the device you are using |
| `taken` | Another device already goes by this ID. Don’t say yes to it |
| `trusted` | This device is still trusted and can’t be marked as not mine. Remove it instead. |
| `unknown` | The record of this device hasn’t arrived, or its signature doesn’t fit |

### Change a name (`identity.update`)

Changes my name, or the name of this device.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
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

### Note where folders are (`identity.update-folders`)

Record your own folder paths or follow an observed move of a member’s folder. This moves no files.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `identity.member-folders` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `folders` | `array<object> (<= 1000)` | Yes | — |

#### Answer

No output.

### Change a group (`identity.update-group`)

Changes the name of a group, or who is in it. Mentions that were sent stay as they were.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `identity.groups` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `group` | `key(group)` | Yes | Which group |
| `name` | `string (<= 60)` | No | The name that is shown |
| `add` | `array<string (<= 80)> (<= 500)` | No | Whom to add |
| `remove` | `array<string (<= 80)> (<= 500)` | No | Whom to take out |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `everyone` | This name is for mentioning everyone. Choose another one. |
| `no-group` | There is no such group, or its record hasn’t arrived. |
| `shape` | A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end. |
| `taken` | Another member has this name now or had it before. Choose another one. |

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

### Change somebody in the list (`identity.update-member`)

Changes the name of somebody who hasn’t joined himself, or says that somebody has left or is back. It changes what is shown only. To stop his devices, remove them.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `identity.members` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `person` | `string (<= 80)` | Yes | The ID of a member |
| `name` | `string (<= 60)` | No | The name that is shown |
| `left` | `boolean` | No | Whether he has left |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `everyone` | This name is for mentioning everyone. Choose another one. |
| `his-own` | He has joined himself, so only he changes his name. |
| `maintainer` | Only he himself or a maintainer can do this. |
| `not-there` | Nobody of that ID is in the list, or the record hasn’t arrived. |
| `shape` | A name has 1 to 60 characters and begins with a letter or digit. Spaces, dots, underscores and hyphens may stand inside, no space or dot at the end. |
| `taken` | Another member has this name now or had it before. Choose another one. |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `identity.member-card` | Open the card of a person or agent | `identity.get-card`, `identity.open-card` | Who a person or an agent is, what is in his hands, and why a record shows this name. Shows who a person or an agent is and what is in his hands. |
