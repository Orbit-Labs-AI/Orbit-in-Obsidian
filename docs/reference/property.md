# Properties (`property`)

English | [简体中文](property.zh-CN.md) | [Reference index](README.md)

Reads, writes and tidies the properties at the head of a note after the workspace's own scheme.

| Property | Value |
| --- | --- |
| Module | `property` |
| Needs | [`document`](document.md), [`identity`](identity.md) |
| Availability | Can be switched off |
| Platforms | 12 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `property.tidy` | Tidy the properties of this note | — | `property.tidy` | A note is open |

## Settings

### Auto-record note authors (`property.auto-author`)

Undoing the edit takes this back too.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `true` | When a note is created or edited, Orbit records the author and the date in its properties. |
| `false` | When a note is created or edited, Orbit doesn't record the author or the date. |

### Properties of notes (`property.own-scheme`)

Without them, everything else in Orbit works on.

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

Holds for the whole team. Without them, everything else in Orbit works on.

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

Goes on with a run that was stopped; what is done isn't done again.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `property.normalize-all` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | Yes | Which run, such as run:… |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | Yes | Which run, such as run:… |
| `written` | `integer (0..1000000)` | Yes | — |
| `left` | `array<object> (<= 500)` | Yes | — |
| `more` | `integer (0..1000000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `look-again` | This look is over. Look again |
| `no-note` | There is no such note |
| `no-properties` | This workspace writes no properties into notes |
| `no-way-back` | The way back could not be saved, so no note was changed |
| `running` | Orbit is tidying already |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

### Drop a run (`property.delete-run`)

Called by Orbit itself.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `property.undo` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | Yes | Which run, such as run:… |

#### Answer

No output.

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
| `authors` | `array<string (<= 80)> (<= 500) \| null` | Yes | — |
| `owner` | `string (<= 80) \| null` | Yes | — |
| `reviewers` | `array<string (<= 80)> (<= 500) \| null` | Yes | — |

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
| `from` | `string (<= 80) \| null` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `added` | `date \| null` | Yes | — |
| `updated` | `date \| null` | Yes | — |
| `agents` | `array<string (<= 200)> (<= 500) \| null` | Yes | — |
| `types` | `array<enum (12)> (<= 12) \| null` | Yes | — |
| `authors` | `array<string (<= 80)> (<= 500) \| null` | Yes | — |
| `owner` | `string (<= 80) \| null` | Yes | — |
| `reviewers` | `array<string (<= 80)> (<= 500) \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `no-note` | There is no such note |
| `no-person` | Nobody is known by that name. Choose a member |
| `no-properties` | This workspace writes no properties into notes |
| `not-yours` | Only the owner of this note or a maintainer can hand it over |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

### See what tidying would change (`property.list-changes`)

Looks through the properties of all notes and lists what tidying would change, with the tags and own properties that could go. Writes nothing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `property.normalize-all` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `folder` | `string (<= 1100)` | No | Only this folder; without it the whole vault |
| `removeTags` | `array<string (<= 200)> (<= 500)` | No | Tags that go; without it those that are suggested, an empty list keeps all |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | No | Properties of the person's own that go; without it all stay |
| `look` | `string (<= 40)` | No | Go on with an earlier look instead of reading the notes again |
| `after` | `integer (0..1000000)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `look` | `string (<= 40)` | Yes | Names this look; pass it on to property.tidy-all |
| `notes` | `integer (0..1000000)` | Yes | — |
| `changing` | `integer (0..1000000)` | Yes | — |
| `tags` | `array<object> (<= 5000)` | Yes | — |
| `properties` | `array<object> (<= 5000)` | Yes | — |
| `rows` | `array<object> (<= 500)` | Yes | — |
| `next` | `integer (0..1000000) \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `look-again` | This look is over. Look again |

#### Example

```json
{
  "input": {
    "folder": "Projects"
  }
}
```

### Tidy the properties of notes… (`property.open`)

Opens the window for tidying: look first, then choose, then change.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `property.normalize-all` |

#### Input

No input.

#### Answer

No output.

### Keep a run (`property.save-run`)

Called by Orbit itself.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `property.undo` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | Yes | Which run, such as run:… |
| `state` | `enum: writing \| done \| undoing \| undone` | Yes | — |
| `notes` | `integer (0..1000000)` | Yes | — |
| `parts` | `array<object> (<= 1000)` | Yes | — |

#### Answer

No output.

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
| `removeTags` | `array<string (<= 200)> (<= 500)` | No | Tags that go; without it those that are suggested, an empty list keeps all |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | No | Properties of the person's own that go; without it all stay |
| `dryRun` | `boolean` | No | Check everything and write nothing |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | — |
| `changes` | `array<object> (<= 500)` | Yes | — |
| `kept` | `array<string (<= 200)> (<= 500)` | Yes | Properties that stay because their value is not clear |
| `refused` | `enum: duplicate \| unclear \| unreadable \| locked \| changed \| right \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `no-note` | There is no such note |
| `no-properties` | This workspace writes no properties into notes |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

### Tidy the properties of all notes (`property.tidy-all`)

Tidies what property.list-changes has shown. A note that changed since is left and named; property.undo-tidy takes it back. In a team a maintainer does it.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `property.normalize-all` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `folder` | `string (<= 1100)` | No | Only this folder; without it the whole vault |
| `removeTags` | `array<string (<= 200)> (<= 500)` | No | Tags that go; without it those that are suggested, an empty list keeps all |
| `removeProperties` | `array<string (<= 200)> (<= 500)` | No | Properties of the person's own that go; without it all stay |
| `look` | `string (<= 40)` | Yes | As property.list-changes gave it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | Yes | Which run, such as run:… |
| `written` | `integer (0..1000000)` | Yes | — |
| `left` | `array<object> (<= 500)` | Yes | — |
| `more` | `integer (0..1000000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `look-again` | This look is over. Look again |
| `no-note` | There is no such note |
| `no-properties` | This workspace writes no properties into notes |
| `no-way-back` | The way back could not be saved, so no note was changed |
| `running` | Orbit is tidying already |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

### Take back a tidying (`property.undo-tidy`)

Gives notes the properties that they had before a run, one of the last 50. A note whose properties changed since is left and named.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `property.undo` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | No | Which run, such as run:… |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | Yes | Which run, such as run:… |
| `written` | `integer (0..1000000)` | Yes | — |
| `left` | `array<object> (<= 500)` | Yes | — |
| `more` | `integer (0..1000000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `look-again` | This look is over. Look again |
| `no-note` | There is no such note |
| `no-properties` | This workspace writes no properties into notes |
| `no-way-back` | The way back could not be saved, so no note was changed |
| `nothing-to-undo` | There is no tidying to take back |
| `running` | Orbit is tidying already |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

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
| `authors` | `array<string (<= 80)> (<= 500) \| null` | Yes | — |
| `owner` | `string (<= 80) \| null` | Yes | — |
| `reviewers` | `array<string (<= 80)> (<= 500) \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `no-note` | There is no such note |
| `no-properties` | This workspace writes no properties into notes |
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

Adds or takes out authors and reviewers, counted from the list as it is then. An agent can be an author, never a reviewer.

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
| `authors` | `array<string (<= 80)> (<= 500) \| null` | Yes | — |
| `owner` | `string (<= 80) \| null` | Yes | — |
| `reviewers` | `array<string (<= 80)> (<= 500) \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed a moment ago. Try again |
| `left` | Orbit leaves the properties of this file alone: it is no note, or a template, a drawing or in the archive |
| `no-note` | There is no such note |
| `no-person` | Nobody is known by that name. Choose a member |
| `no-properties` | This workspace writes no properties into notes |
| `unclear` | It is not certain how the properties of this note are meant, so they stay as they are |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `property.safe-edit` | Safely edit one property without altering formatting | `property.update` | Changes the dates, the agents that worked on it and the kinds of note. Name only what changes; every other line and the text stay as they are. |
