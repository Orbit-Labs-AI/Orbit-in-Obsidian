# Properties (`property`)

English | [简体中文](property.zh-CN.md) | [Reference index](README.md)

Reads, writes and tidies the properties at the head of a note after the workspace's own scheme.

| Property | Value |
| --- | --- |
| Module | `property` |
| Needs | [`access`](access.md), [`docmodel`](docmodel.md), [`document`](document.md) |
| Availability | Can be switched off |
| Platforms | 11 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `property.open` | Undo property tidying… | — | `property.open` | — |
| `property.tidy` | Tidy the properties of this note | — | `property.tidy` | A note is open |

## Settings

### Auto-record note authors (`property.auto-author`)

Automatically records the author and date in note properties when notes are created or edited. Undoing the edit reverts these property updates as well.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `true` | When the body changes, Orbit records the author and date after you stop typing. |
| `false` | When the body changes, Orbit doesn't record the author or date. |

### Properties of notes (`property.own-scheme`)

Choose whether Orbit maintains dates, agents, and note kinds in note properties, or writes no properties at all. All other Orbit features keep working if disabled.

| Property | Value |
| --- | --- |
| Normal | `four` (dates, agents and kinds) |
| Type and limits | `four` (dates, agents and kinds), `none` (none) |
| Who may set it | Person (all devices) |
| Level | Advanced |
| When | Personal space |

| Value | Sentence |
| --- | --- |
| `four` (dates, agents and kinds) | Orbit keeps the dates, the agents and the kinds of a note. |
| `none` (none) | Orbit writes no properties into notes. |

### Properties of shared notes (`property.team-scheme`)

Applies to the whole team and controls which properties Orbit maintains in shared notes, or disables writing them. All other features keep working without these properties.

| Property | Value |
| --- | --- |
| Normal | `seven` (dates, people, agents and kinds) |
| Type and limits | `seven` (dates, people, agents and kinds), `four` (dates, agents and kinds), `none` (none) |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `seven` (dates, people, agents and kinds) | Orbit keeps the dates, authors, owner, reviewers, agents and kinds of a note. |
| `four` (dates, agents and kinds) | Orbit keeps the dates, the agents and the kinds of a note. |
| `none` (none) | Orbit writes no properties into notes. |

## Operations

### Go on tidying (`property.continue-tidy`)

Goes on with a tidying that was stopped; what is done isn't done again.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `property.normalize-all` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | Which tidying, from its answer or from property.list-runs |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | Which tidying, from its answer or from property.list-runs |
| `name` | `string (<= 1130)` | Yes | When and where, such as 2026-12-29 10:31 · Projects |
| `at` | `date-time` | Yes | When it began |
| `state` | `enum: writing \| done \| undoing \| undone` | Yes | — |
| `notes` | `integer (0..1000000)` | Yes | How many notes it is about |
| `left` | `integer (0..1000000)` | Yes | How many of them were left as they are |
| `rows` | `array<object> (<= 500)` | Yes | The notes that were left, and why |
| `next` | `integer (0..1000000) \| null` | Yes | There are more: pass it as after to property.get-run |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-properties` | This workspace writes no properties into notes |
| `no-run` | This device doesn't know of this tidying |
| `no-way-back` | The way back could not be saved, so no note was changed |
| `not-yours` | Only a maintainer can tidy all notes |
| `running` | Orbit is tidying already |

### Record author and date (`property.credit`)

Called by Orbit itself once the person has stopped writing: brings author and date up to what he has just typed, or back when he took it back. Without such an edit it writes nothing.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `property.edit-credit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `added` | `date \| null` | Yes | — |
| `updated` | `date \| null` | Yes | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | Yes | — |
| `types` | `array<enum (12)> (<= 12) \| null` | Yes | — |
| `people` | `object \| null` | Yes | Authors, owner and reviewers; null where the workspace keeps no people in its notes |
| `unclear` | `array<string (<= 200)> (<= 500)` | Yes | Properties that stand there and can't be read |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `no-note` | There is no such note |
| `no-properties` | This workspace writes no properties into notes |
| `nothing` | Nothing was named that should change |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

### Read the properties of a note (`property.get`)

Gives the properties that Orbit keeps; null means that one is missing or can't be read.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `property.model` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `added` | `date \| null` | Yes | — |
| `updated` | `date \| null` | Yes | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | Yes | — |
| `types` | `array<enum (12)> (<= 12) \| null` | Yes | — |
| `people` | `object \| null` | Yes | Authors, owner and reviewers; null where the workspace keeps no people in its notes |
| `unclear` | `array<string (<= 200)> (<= 500)` | Yes | Properties that stand there and can't be read |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note |

#### Example

```json
{
  "input": {
    "path": "Projects/Delta.md"
  }
}
```

### Read a tidying run (`property.get-run`)

Says how far a tidying got, and which notes it left as they are and why.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `property.undo` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | Which tidying, from its answer or from property.list-runs |
| `after` | `integer (0..1000000)` | No | next of the answer before |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | Which tidying, from its answer or from property.list-runs |
| `name` | `string (<= 1130)` | Yes | When and where, such as 2026-12-29 10:31 · Projects |
| `at` | `date-time` | Yes | When it began |
| `state` | `enum: writing \| done \| undoing \| undone` | Yes | — |
| `notes` | `integer (0..1000000)` | Yes | How many notes it is about |
| `left` | `integer (0..1000000)` | Yes | How many of them were left as they are |
| `rows` | `array<object> (<= 500)` | Yes | The notes that were left, and why |
| `next` | `integer (0..1000000) \| null` | Yes | There are more: pass it as after to property.get-run |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-run` | This device doesn't know of this tidying |

### Hand over a note (`property.hand-over`)

Gives the note to another member. Only its owner or a maintainer can; without an owner an author can too. An agent never becomes the owner.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; Team space |
| Feature | `property.transfer-owner` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `to` | `string (<= 80)` | Yes | — |
| `from` | `string (<= 80) \| null` | Yes | The owner as it was read; null for nobody. One who can't be read isn't nobody: refused as unclear |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `added` | `date \| null` | Yes | — |
| `updated` | `date \| null` | Yes | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | Yes | — |
| `types` | `array<enum (12)> (<= 12) \| null` | Yes | — |
| `people` | `object \| null` | Yes | Authors, owner and reviewers; null where the workspace keeps no people in its notes |
| `unclear` | `array<string (<= 200)> (<= 500)` | Yes | Properties that stand there and can't be read |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `no-note` | There is no such note |
| `no-person` | Nobody is known by that name. Choose a member |
| `no-properties` | This workspace writes no properties into notes |
| `not-yours` | Only the owner of this note or a maintainer can hand it over |
| `nothing` | Nothing was named that should change |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

### See what tidying would change (`property.list-changes`)

Looks through the properties of all notes and lists what tidying would change, with the tags and own properties that could go. Writes nothing. To tidy, pass the choice of the answer to property.tidy-all as it is.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `property.normalize-all` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `folder` | `string (<= 1100)` | No | Only this folder; without it the whole vault |
| `removeTags` | `array<string (<= 200)> (<= 500)` | No | Tags that go; without it those that are suggested |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | No | Properties of the person's own that go; an empty list keeps all |
| `look` | `string (<= 40)` | No | Go on with this look instead of reading the notes again; another choice makes another look |
| `after` | `integer (0..1000000)` | No | next of the answer before |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `choice` | `object` | Yes | — |
| `notes` | `integer (0..1000000)` | Yes | How many notes were looked through |
| `tags` | `array<object> (<= 5000)` | Yes | — |
| `properties` | `array<object> (<= 5000)` | Yes | — |
| `rows` | `array<object> (<= 500)` | Yes | — |
| `next` | `integer (0..1000000) \| null` | Yes | Pass it as after to read on |

#### Refusals

| Code | Meaning |
| --- | --- |
| `look-again` | This look is over, or the choice is another one than it showed. Look again |

#### Example

```json
{
  "input": {
    "folder": "Projects"
  }
}
```

### List the tidying runs (`property.list-runs`)

Lists the last 50 tidyings of properties on this device, the newest first. Whoever goes on with one or takes it back finds it here.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `property.undo` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `runs` | `array<object> (<= 50)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Undo property tidying… (`property.open`)

Opens the tidying window. Set history to true to review past runs and choose one to undo.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `property.normalize-all` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `history` | `boolean` | No | Start with the most recent run |

#### Answer

No output.

### Keep a handover (`property.save-handover`)

Called by Orbit itself while it hands a note over; it only names which handover.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `property.transfer-owner` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `handover` | `key(handover)` | Yes | Which handover |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-prepared` | Only Orbit itself calls this |

### Keep a run (`property.save-run`)

Called by Orbit itself.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `property.undo` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | Which tidying, from its answer or from property.list-runs |
| `name` | `string (<= 1130)` | Yes | When and where, such as 2026-12-29 10:31 · Projects |
| `original` | `date-time` | No | When Personal tidied these notes |
| `state` | `enum: writing \| done \| undoing \| undone` | Yes | — |
| `steps` | `array<object> (<= 1000000)` | Yes | — |
| `stopped` | `boolean` | Yes | Stopped by a person, or tried once by Orbit itself: it doesn't go on by itself |
| `single` | `boolean` | No | Only the active note was tidied |

#### Answer

No output.

### Take over the tidying runs of the old version (`property.take-over`)

Called by Orbit once after the switch: the last tidyings of Personal can still be taken back. Notes that were changed since are named.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `transfer.old-device` |
| Feature | `property.undo` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `taken` | `integer (0..1000000)` | Yes | — |
| `left` | `array<object> (<= 500)` | Yes | — |

### Tidy the properties of this note (`property.tidy`)

Brings old names, order and form into the workspace's own scheme. Missing values are never guessed, and what isn't clear stays.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `property.normalize-note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `dryRun` | `boolean` | No | Check everything and write nothing |
| `removeTags` | `array<string (<= 200)> (<= 500)` | No | Tags that go; without it all stay |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | No | Properties of the person's own that go; without it all stay |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `changes` | `array<object> (<= 500)` | Yes | — |
| `kept` | `array<string (<= 200)> (<= 500)` | Yes | Properties that stay because their value is not clear |
| `missing` | `array<string (<= 200)> (<= 500)` | Yes | Properties that the note lacks; they are told, never guessed |
| `refused` | `enum (10) \| null` | Yes | — |
| `stands` | `object` | No | What exactly is in the way, and in which line of the note |
| `run` | `key(run)` | No | For property.undo-tidy; missing when nothing was changed |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `no-note` | There is no such note |
| `no-properties` | This workspace writes no properties into notes |
| `no-way-back` | The way back could not be saved, so no note was changed |
| `not-yours` | Tidying would change who can hand over the note. Ask a maintainer to tidy it in person. |
| `nothing` | Nothing was named that should change |
| `running` | Orbit is tidying already |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

### Tidy the properties of all notes (`property.tidy-all`)

Does what the choice of property.list-changes says, no more and no less. A note that was changed since is left and named; property.undo-tidy takes it back. One look is tidied once: asked again, it is finished. In a team a maintainer does it.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `property.normalize-all` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `look` | `string (<= 40)` | Yes | Which look |
| `notes` | `integer (0..1000000)` | Yes | How many notes change |
| `folder` | `string (<= 1100)` | No | Only this folder; without it the whole vault |
| `removeTags` | `array<string (<= 200)> (<= 500)` | Yes | Tags that go; an empty list keeps all |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | Yes | Properties of the person's own that go; an empty list keeps all |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | Which tidying, from its answer or from property.list-runs |
| `name` | `string (<= 1130)` | Yes | When and where, such as 2026-12-29 10:31 · Projects |
| `at` | `date-time` | Yes | When it began |
| `state` | `enum: writing \| done \| undoing \| undone` | Yes | — |
| `notes` | `integer (0..1000000)` | Yes | How many notes it is about |
| `left` | `integer (0..1000000)` | Yes | How many of them were left as they are |
| `rows` | `array<object> (<= 500)` | Yes | The notes that were left, and why |
| `next` | `integer (0..1000000) \| null` | Yes | There are more: pass it as after to property.get-run |

#### Refusals

| Code | Meaning |
| --- | --- |
| `look-again` | This look is over, or the choice is another one than it showed. Look again |
| `no-properties` | This workspace writes no properties into notes |
| `no-way-back` | The way back could not be saved, so no note was changed |
| `not-yours` | Only a maintainer can tidy all notes |
| `running` | Orbit is tidying already |

### Take back a tidying (`property.undo-tidy`)

Gives notes the properties that they had before one of the last 50 tidyings, which has to be named. A note that was changed since is left and named.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `property.undo` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | Which tidying, from its answer or from property.list-runs |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `key(run)` | Yes | Which tidying, from its answer or from property.list-runs |
| `name` | `string (<= 1130)` | Yes | When and where, such as 2026-12-29 10:31 · Projects |
| `at` | `date-time` | Yes | When it began |
| `state` | `enum: writing \| done \| undoing \| undone` | Yes | — |
| `notes` | `integer (0..1000000)` | Yes | How many notes it is about |
| `left` | `integer (0..1000000)` | Yes | How many of them were left as they are |
| `rows` | `array<object> (<= 500)` | Yes | The notes that were left, and why |
| `next` | `integer (0..1000000) \| null` | Yes | There are more: pass it as after to property.get-run |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-properties` | This workspace writes no properties into notes |
| `no-run` | This device doesn't know of this tidying |
| `no-way-back` | The way back could not be saved, so no note was changed |
| `not-yours` | Only a maintainer can tidy all notes |
| `running` | Orbit is tidying already |

### Change properties of a note (`property.update`)

Changes the dates, the agents that worked on it and the kinds of note. Name only what changes; every other line and the text stay as they are.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `property.safe-edit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `added` | `date` | No | — |
| `updated` | `date` | No | — |
| `agents` | `object` | No | — |
| `types` | `array<enum (12)> (<= 12)` | No | — |
| `dryRun` | `boolean` | No | Check everything and write nothing |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `added` | `date \| null` | Yes | — |
| `updated` | `date \| null` | Yes | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | Yes | — |
| `types` | `array<enum (12)> (<= 12) \| null` | Yes | — |
| `people` | `object \| null` | Yes | Authors, owner and reviewers; null where the workspace keeps no people in its notes |
| `unclear` | `array<string (<= 200)> (<= 500)` | Yes | Properties that stand there and can't be read |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `no-note` | There is no such note |
| `no-properties` | This workspace writes no properties into notes |
| `nothing` | Nothing was named that should change |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

#### Example

```json
{
  "input": {
    "path": "Projects/Delta.md",
    "types": [
      "Plan"
    ]
  }
}
```

### Change authors and reviewers (`property.update-people`)

Adds or takes out authors and reviewers, or sets exactly this list. An agent can be an author, written as agent, never a reviewer.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; Team space |
| Feature | `property.change-reviewers` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note: its path in the vault, such as Projects/Delta.md, or its lasting key (file:…) |
| `authors` | `object` | No | — |
| `reviewers` | `object` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `added` | `date \| null` | Yes | — |
| `updated` | `date \| null` | Yes | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | Yes | — |
| `types` | `array<enum (12)> (<= 12) \| null` | Yes | — |
| `people` | `object \| null` | Yes | Authors, owner and reviewers; null where the workspace keeps no people in its notes |
| `unclear` | `array<string (<= 200)> (<= 500)` | Yes | Properties that stand there and can't be read |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `no-note` | There is no such note |
| `no-person` | Nobody is known by that name. Choose a member |
| `no-properties` | This workspace writes no properties into notes |
| `not-yours` | You cannot give yourself the right to hand over an unowned note by adding yourself as an author |
| `nothing` | Nothing was named that should change |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `property.safe-edit` | Safely edit one property without altering formatting | `property.update` | Changes the dates, the agents that worked on it and the kinds of note. Name only what changes; every other line and the text stay as they are. |
