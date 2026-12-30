# Decisions (`decision`)

English | [简体中文](decision.zh-CN.md) | [Reference index](README.md)

Keeps questions to decide with their options, outcome and reason, so that they can be looked up later.

| Property | Value |
| --- | --- |
| Module | `decision` |
| Needs | [`detail`](detail.md), [`task`](task.md) |
| Availability | Can be switched off |
| Platforms | 37 all |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `decision.create` | New decision | — | `detail.open-new` | — |
| `decision.open` | Open decisions | — | `decision.open` | — |

## Settings

### Default tie-breaker (`decision.tie-breaker`)

Enter a confirmed member’s exact ID, or leave blank for the owner. This applies only to new decisions without their own choice. A default that no longer names a confirmed member is not used, and the owner breaks ties.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 80)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `""` | For new decisions, the owner breaks ties by default. |
| Text | For new decisions, … breaks ties by default. |

## Operations

### Carry it out (`decision.apply`)

Makes the changes that follow in one step: starts, cancels, or assigns tasks and creates new ones. Uses the decision revision you saw and offers Undo. Notes stay as they are; their card shows the outcome.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `decision.apply` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `review` | `string (<= 100000)` | Yes | The decision revision shown for confirmation |
| `checks` | `array<object> (<= 300)` | No | Task title, state and affected fields as seen before acting |
| `start` | `array<string> (<= 100)` | No | — |
| `cancel` | `array<string> (<= 100)` | No | — |
| `assign` | `array<object> (<= 100)` | No | — |
| `create` | `array<string (<= 300)> (<= 20)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The record changed. Check it before confirming. |
| `decided` | This decision has been made. Reopen it before making changes. |
| `not-owner` | Only the owner can do that. |
| `not-voting` | It isn't open for votes |
| `task-changed` | A related task changed or is no longer available. Check the updated effects before deciding. |
| `unrelated` | Choose a task related to this decision or waiting for it. |

### Archive a decision (`decision.archive`)

Puts decisions out of sight. They stay readable, remind nobody and hold up no task.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `decision.archive` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | Which decisions |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

### Decide (`decision.conclude`)

Settles on one option, on several, or on words of one's own, with the reason. Tasks that waited for it can begin. What follows from it goes along in apply and is written in the same act; one undo takes both back. Only a person does this.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; allowed in note buttons |
| Feature | `decision.outcome` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `wording` | `string (<= 40)` | Yes | The wording that was shown, as decision.get gives it |
| `review` | `string (<= 100000)` | No | The decision revision shown for confirmation |
| `outcome` | `array<string (<= 40)> (<= 20)` | No | The options that were chosen |
| `words` | `string (<= 200)` | No | A decision that is none of the options |
| `apply` | `object` | No | What is carried out with it: related tasks to start, cancel or give out, and new ones |
| `preparedBy` | `object` | No | Names the decider’s agent when it prepared the answer, or null for the decider in person |
| `preparedVersion` | `string (<= 40)` | No | — |
| `reason` | `string (<= 10000)` | No | The reason |
| `again` | `date \| null` | No | The day on which to look again whether it still holds |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `archived` | Restore this decision from the archive first. |
| `competing` | There are two versions of the question or an option. Choose one first. |
| `decided` | This decision has been made. Reopen it before making changes. |
| `no-option` | There is no such option |
| `nothing-chosen` | Choose an option or write what you decided |
| `replaced` | This decision has been replaced. Open its successor instead. |
| `reworded` | The question or an option has changed. Read it before you choose. |
| `task-changed` | A related task changed or is no longer available. Check the updated effects before deciding. |
| `unrelated` | Choose a task related to this decision or waiting for it. |

### Copy decision block (`decision.copy-block`)

Returns the block for another note. Only a person’s press also copies it to the clipboard.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `clipboard` |
| Feature | `decision.place` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `block` | `string (<= 8192)` | Yes | — |
| `copied` | `boolean` | Yes | — |

### Correct the wording (`decision.correct`)

Corrects a slip without changing the meaning. Only a person can keep existing votes. An agent can correct before a ballot is cast or use decision.reword to ask anew.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `decision.wording` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `wording` | `string (<= 40)` | Yes | The wording that was shown, as decision.get gives it |
| `question` | `string (<= 300)` | No | What has to be decided |
| `options` | `array<object> (<= 20)` | No | Options with new words |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `ballots-cast` | People have voted. Say whether this is only a correction, or a new question that everybody answers again. |
| `competing` | There are two versions of the question or an option. Choose one first. |
| `decided` | This decision has been made. Reopen it before making changes. |
| `no-option` | There is no such option |
| `reworded` | The question or an option has changed. Read it before you choose. |
| `same-option` | This option is there already |
| `untitled` | It needs a question |

### Record a question (`decision.create`)

Writes down a question with its options, what speaks for and against them, background and relations. It never decides.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `decision.create` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `several` | `boolean` | No | Several answers allowed |
| `own` | `boolean` | No | An answer in one's own words is allowed |
| `majority` | `boolean` | No | Require more than half of the ballots for a single winner |
| `quorum` | `integer (1..1000)` | No | How many people have to vote for it to count |
| `voters` | `array<string (<= 80)> (<= 100)` | No | Who may vote; without one every member |
| `tieBreaker` | `string (<= 80)` | No | Tie-breaker; a new decision uses the team default if omitted, or the owner if none is set |
| `question` | `string (<= 300)` | Yes | What has to be decided |
| `options` | `array<object> (<= 20)` | No | What can be chosen |
| `background` | `string (<= 10000)` | No | What one should know before deciding |
| `closes` | `date \| date-time` | No | A day or a moment; a day means its end |
| `again` | `date` | No | The day on which to look again whether it still holds |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | No | Which one comes first |
| `related` | `array<string> (<= 100)` | No | Tasks, notes and decisions that it is about |
| `sourceNote` | `string (<= 1100)` | No | Source note, registered only when the decision is created |
| `follows` | `array<string> (<= 100)` | No | Decisions from which it follows |
| `replaces` | `array<string> (<= 100)` | No | Decisions that it replaces |
| `waiting` | `array<string> (<= 100)` | No | Tasks that have to wait for it |
| `open` | `boolean` | No | Open right away after creation |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `decided` | This decision has been made. Reopen it before making changes. |
| `not-voting` | It isn't open for votes |
| `past` | The deadline has passed |
| `same-option` | This option is there already |
| `two-options` | A vote needs two options |
| `untitled` | It needs a question |
| `voting-rules` | Check the voters and voting rules. |

#### Example

```json
{
  "input": {
    "question": "Which printer do we order from?",
    "options": [
      {
        "words": "North Press",
        "for": [
          "Two days faster"
        ]
      },
      {
        "words": "Lotus Print"
      }
    ]
  }
}
```

### Delete a decision (`decision.delete`)

Moves decisions to the trash, from where they can be restored. Tasks no longer wait for them.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `decision.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | Which decisions |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

### Discard an unsaved decision draft (`decision.discard-draft`)

Discards an unsaved decision draft; it can be restored within 10 seconds and is purged afterwards.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `decision.unsaved` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | Yes | Key of an unsaved decision draft |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | Yes | Key of an unsaved decision draft |
| `restorableUntil` | `date-time` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This draft cannot be found. |

#### Example

```json
{
  "input": {
    "draft": "decision-draft:example"
  }
}
```

### Read a decision (`decision.get`)

The question, its options with their points, background, outcome and reason, and what waits for it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `decision.query` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `proposal` | `object` | No | — |
| `poll` | `object` | No | — |
| `decision` | `key(decision)` | Yes | — |
| `revision` | `string (<= 100000)` | Yes | The decision revision shown for confirmation |
| `wording` | `string (<= 40)` | Yes | The wording that was shown, as decision.get gives it |
| `question` | `string (<= 300)` | Yes | — |
| `state` | `enum (9)` | Yes | — |
| `archived` | `boolean` | Yes | — |
| `options` | `array<object> (<= 20)` | Yes | — |
| `background` | `string (<= 10000)` | Yes | — |
| `reason` | `string (<= 10000)` | Yes | — |
| `closes` | `date-time \| null` | Yes | — |
| `again` | `date \| null` | Yes | — |
| `due` | `boolean` | Yes | It is time to look again |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | Yes | — |
| `outcome` | `object \| null` | Yes | — |
| `earlier` | `object \| null` | Yes | An outcome that answered an older wording and no longer counts |
| `waiting` | `array<object> (<= 100)` | Yes | — |
| `related` | `array<object> (<= 200)` | Yes | — |
| `follows` | `array<object> (<= 100)` | Yes | — |
| `replaces` | `array<object> (<= 100)` | Yes | — |
| `replacedBy` | `array<object> (<= 100)` | Yes | — |
| `step` | `string (<= 80) \| null` | Yes | The operation that comes next |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | Decision not found |

### Read decision history (`decision.history`)

Lists every change, vote, objection, comment and rule-derived step (vote start, extensions, deadline, tie, outcome and carry-out) for a decision in chronological order, with author and agent attribution.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `decision.history` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | — |
| `question` | `string (<= 300)` | Yes | — |
| `state` | `enum (9)` | Yes | — |
| `archived` | `boolean` | Yes | — |
| `entries` | `array<object> (<= 500)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This decision cannot be found. |

#### Example

```json
{
  "input": {
    "decision": "decision:7d4e2a90-4c1b-4e8f-9a21-5f8b3c10d2e4"
  }
}
```

### Import from an older store: Decisions (`decision.import-decisions`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `decision.record` |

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

### Import into this personal vault: Decisions (`decision.import-decisions-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `decision.record` |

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

### Import legacy decision drafts (`decision.import-drafts`)

Imports unsaved decision drafts left on this device by dev.23 team spaces (`orbit-decisions-drafts`) and personal spaces (`orbit-ui-draft:choice`) without duplicates.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `decision.unsaved` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 50)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `imported` | `array<key(decision-draft)> (<= 50)` | Yes | — |
| `skipped` | `integer (0..50)` | Yes | — |

### Keep an unsaved decision draft (`decision.keep-draft`)

Saves half-written decision words on this device scoped by account and workspace so they survive language, window or account switches and restarts.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `decision.unsaved` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | No | Key of an unsaved decision draft |
| `target` | `string \| null` | No | — |
| `question` | `string (<= 300)` | No | — |
| `options` | `array<string (<= 200)> (<= 20)` | No | — |
| `background` | `string (<= 10000)` | No | — |
| `reason` | `string (<= 10000)` | No | — |
| `ownWords` | `string (<= 200)` | No | — |
| `closes` | `date-time \| null` | No | — |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | Yes | Key of an unsaved decision draft |

### Remember decision positions (`decision.keep-placements`)

Only the decision module updates this device’s index when a note changes.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `decision.places` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | Lasting file key (file:…) |
| `cards` | `array<object> (<= 500)` | Yes | — |

#### Answer

No output.

### List decisions (`decision.list`)

Finds decisions by words, state and relation. Without a state: those to decide first, then those to look at again, then the decided ones.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `decision.query` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `search` | `string (<= 200)` | No | Words in question, options, background or reason |
| `states` | `array<enum (9)> (<= 10)` | No | — |
| `archived` | `boolean` | No | Archived ones as well |
| `due` | `boolean` | No | Only those to look at again |
| `archiveOnly` | `boolean` | No | Only archived decisions |
| `trash` | `boolean` | No | Only decisions in the trash |
| `about` | `key(task \| file \| decision \| github)` | No | An item that it is about or that waits for it |
| `limit` | `integer (1..500)` | No | — |
| `after` | `string (<= 400)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<object> (<= 500)` | Yes | — |
| `more` | `string (<= 400) \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "states": [
      "open"
    ]
  }
}
```

### List unsaved decision drafts (`decision.list-drafts`)

Lists unsaved decision drafts kept on this device for the current account and workspace, including drafts imported from dev.23 or Personal.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person only |
| Feature | `decision.unsaved` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `includeDiscarded` | `boolean` | No | Whether to include drafts discarded within the 10-second Undo window |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `drafts` | `array<object> (<= 100)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Raise an objection (`decision.object`)

Record your objection to this outcome. Leave it empty to withdraw it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space |
| Feature | `decision.discussion` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `wording` | `string (<= 40)` | Yes | The wording that was shown, as decision.get gives it |
| `review` | `string (<= 100000)` | Yes | The decision revision shown for confirmation |
| `words` | `string (<= 1000)` | Yes | Objection |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The record changed. Check it before confirming. |
| `not-voting` | It isn't open for votes |
| `reworded` | The question or an option has changed. Read it before you choose. |

### Open decisions (`decision.open`)

Opens the searchable list of decisions.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `decision.browse` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

### Put the decision in a note (`decision.place`)

Inserts a block referring to this decision. Supply the note version with an explicit offset.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `decision.place` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | — |
| `path` | `string (<= 1100)` | No | Path of the note in the vault |
| `since` | `string (<= 40)` | No | Note version that was read |
| `at` | `integer (0..100000000)` | No | Offset in the note with LF line endings |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | — |
| `block` | `string (<= 8192)` | Yes | — |
| `path` | `string (<= 1100) \| null` | Yes | Path of the note in the vault |
| `version` | `string (<= 40) \| null` | Yes | Note version that was read |
| `receipt` | `string (<= 200) \| null` | Yes | Receipt for undoing this insertion |

### Notes containing a decision (`decision.places`)

Lists visible references to a decision, including renamed, archived and deleted notes.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `decision.places` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `places` | `array<object> (<= 10000)` | Yes | — |
| `archived` | `boolean` | Yes | — |

### Prepare a decision (`decision.propose`)

Privately prepares an answer, reason, and task changes, shown only when it is your turn to decide. Does not vote, decide, or change a task. The suggestion expires when the question or counted ballots change.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `decision.outcome` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `wording` | `string (<= 40)` | Yes | The wording that was shown, as decision.get gives it |
| `review` | `string (<= 100000)` | Yes | The decision revision shown for confirmation |
| `outcome` | `array<string (<= 40)> (<= 20)` | No | The options that were chosen |
| `words` | `string (<= 200)` | No | A decision that is none of the options |
| `apply` | `object` | No | What is carried out with it: related tasks to start, cancel or give out, and new ones |
| `reason` | `string (<= 10000)` | Yes | Why to choose this answer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `archived` | Restore this decision from the archive first. |
| `changed` | The record changed. Check it before confirming. |
| `competing` | There are two versions of the question or an option. Choose one first. |
| `decided` | This decision has been made. Reopen it before making changes. |
| `no-option` | There is no such option |
| `nothing-chosen` | Choose an option or write what you decided |
| `replaced` | This decision has been replaced. Open its successor instead. |
| `reworded` | The question or an option has changed. Read it before you choose. |
| `task-changed` | A related task changed or is no longer available. Check the updated effects before deciding. |
| `unrelated` | Choose a task related to this decision or waiting for it. |

### Purge an expired decision draft (`decision.purge-draft`)

By the module itself: permanently removes a discarded decision draft once its 10-second Undo window has expired.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `decision.unsaved` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | Yes | Key of an unsaved decision draft |

#### Answer

No output.

### Turn a list into a decision (`decision.quick`)

Uses the line above a selection as the question and the list as options. Team votes end in three days by default.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `decision.quick` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | No | Path of the note in the vault |
| `since` | `string (<= 40)` | No | Note version that was read |
| `at` | `integer (0..100000000)` | No | Offset in the note with LF line endings |
| `end` | `integer (0..100000000)` | No | Offset in the note with LF line endings |
| `question` | `string (<= 300)` | No | — |
| `options` | `array<string (<= 200)> (<= 20)` | No | — |
| `closes` | `date` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: dialog \| placed` | Yes | — |
| `decision` | `key(decision) \| null` | Yes | — |
| `block` | `string (<= 8192)` | Yes | — |
| `path` | `string (<= 1100) \| null` | Yes | Path of the note in the vault |
| `version` | `string (<= 40) \| null` | Yes | Note version that was read |
| `receipt` | `string (<= 200) \| null` | Yes | Receipt for undoing this insertion |

### Decide again (`decision.reopen`)

Only a person can reopen a decision. The previous reason can be changed or cleared. History stays and dependent tasks wait again. A vote opens again; what was never voted on goes back to a draft.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `decision.outcome` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `closes` | `date \| date-time \| null` | No | The new deadline, or null for none. It can be left out while the present one lies ahead |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `archived` | Restore this decision from the archive first. |
| `competing` | There are two versions of the question or an option. Choose one first. |
| `deadline` | Say until when people can vote, or that there is no deadline. |
| `not-voting` | It isn't open for votes |
| `past` | The deadline has passed |
| `replaced` | This decision has been replaced. Open its successor instead. |
| `two-options` | A vote needs two options |

### Propose a decision (`decision.request`)

Opens a new decision from a #decision paragraph with a link back to the source, without writing to the note.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `decision.request` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | No | Path of the note in the vault |
| `since` | `string (<= 40)` | No | Note version that was read |
| `at` | `integer (0..100000000)` | No | Offset in the note with LF line endings |
| `file` | `key(file)` | No | Lasting file key (file:…) |
| `paragraph` | `string (<= 10000)` | No | — |
| `task` | `key(task)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: dialog \| offered` | Yes | — |

### Restore a decision (`decision.restore`)

Brings decisions back out of the trash, or out of the archive when they aren't in the trash.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `decision.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | Which decisions |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

### Restore a discarded decision draft (`decision.restore-draft`)

Restores a recently discarded decision draft within the 10-second Undo window for the account that wrote it.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `decision.unsaved` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | Yes | Key of an unsaved decision draft |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `key(decision-draft)` | Yes | Key of an unsaved decision draft |
| `question` | `string (<= 300)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `expired` | The 10-second Undo window for this draft has passed. |
| `missing` | This draft cannot be found. |
| `wrong-account` | Switch back to the account that wrote this draft to restore it. |

### Ask anew (`decision.reword`)

Really changes the question, the options or how one answers. Everybody votes again; the old votes stay in the history.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `decision.wording` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `wording` | `string (<= 40)` | Yes | The wording that was shown, as decision.get gives it |
| `question` | `string (<= 300)` | No | What has to be decided |
| `options` | `array<object> (<= 20)` | No | Options with new words |
| `add` | `array<string (<= 200)> (<= 20)` | No | — |
| `remove` | `array<string (<= 40)> (<= 20)` | No | — |
| `several` | `boolean` | No | Several answers allowed |
| `own` | `boolean` | No | An answer in one's own words is allowed |
| `closes` | `date \| date-time \| null` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `competing` | There are two versions of the question or an option. Choose one first. |
| `decided` | This decision has been made. Reopen it before making changes. |
| `no-option` | There is no such option |
| `not-voting` | It isn't open for votes |
| `past` | The deadline has passed |
| `reworded` | The question or an option has changed. Read it before you choose. |
| `same-option` | This option is there already |
| `two-options` | A vote needs two options |
| `untitled` | It needs a question |

### Set the default tie-breaker (`decision.set-tie-breaker`)

Enter a confirmed member’s exact ID, or leave blank for the owner. This applies only to new decisions without their own choice. A default that no longer names a confirmed member is not used, and the owner breaks ties.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `decision.tie-breaker` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tieBreaker` | `string (<= 80)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `voting-rules` | Check the voters and voting rules. |

### Start the vote (`decision.start`)

Opens a draft for votes. The voters see it at once.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `decision.start-end` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `review` | `string (<= 100000)` | No | The decision revision shown for confirmation |
| `rules` | `object` | No | The voting rules for a draft |
| `closes` | `date \| date-time \| null` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `past` | The deadline has passed |
| `two-options` | A vote needs two options |

### Undo decision insertion (`decision.undo-placement`)

Restores the original text and undoes only the decision created by that insertion.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `decision.quick` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `receipt` | `string (<= 200)` | Yes | Receipt for undoing this insertion |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Path of the note in the vault |

### Change a decision (`decision.update`)

Changes question, options, points, background, reason, days and relations; of lists what is added and removed. While people vote, the owner can move the deadline, and an agent only adds points, background, priority and relations. After deciding, somebody who works alone can still correct the question or its options; in a team its owner has to reopen it first. An agent must ask the person to reopen it before editing.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `decision.edit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `rules` | `object` | No | The voting rules for a draft |
| `set` | `object` | No | — |
| `closes` | `date \| date-time \| null` | No | A day or a moment; null takes the deadline away |
| `options` | `object` | No | — |
| `points` | `object` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `archived` | Restore this decision from the archive first. |
| `circle` | A decision can't replace itself |
| `competing` | There are two versions of the question or an option. Choose one first. |
| `decided` | This decision has been made. Reopen it before making changes. |
| `no-option` | There is no such option |
| `not-voting` | It isn't open for votes |
| `past` | The deadline has passed |
| `same-option` | This option is there already |
| `untitled` | It needs a question |

### Vote (`decision.vote`)

Casts one's own ballot, or changes it. It answers the wording that was shown, and a later vote takes the place of the earlier one.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; allowed in note buttons; Team space |
| Feature | `decision.vote` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `wording` | `string (<= 40)` | Yes | The wording that was shown, as decision.get gives it |
| `options` | `array<string (<= 40)> (<= 20)` | Yes | Which options; empty when the answer is in one's own words |
| `words` | `string (<= 200)` | No | An answer in one's own words |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `competing` | There are two versions of the question or an option. Choose one first. |
| `no-option` | There is no such option |
| `no-own-words` | Answers in one's own words aren't allowed here |
| `not-a-voter` | You aren't among the voters |
| `not-voting` | It isn't open for votes |
| `nothing-chosen` | Choose an option or write what you decided |
| `one-answer` | Only one answer is allowed |
| `reworded` | The question or an option has changed. Read it before you choose. |

### Withdraw the vote (`decision.withdraw-vote`)

Takes one's own ballot back while the vote runs.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; allowed in note buttons; Team space |
| Feature | `decision.withdraw` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `wording` | `string (<= 40)` | Yes | The wording that was shown, as decision.get gives it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-voting` | It isn't open for votes |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `decision.discussion` | Discuss a decision | `decision.object` | Record your objection to this outcome. Leave it empty to withdraw it. |
| `decision.history` | History of a decision | `decision.history` | Lists every change, vote, objection, comment and rule-derived step (vote start, extensions, deadline, tie, outcome and carry-out) for a decision in chronological order, with author and agent attribution. |
| `decision.record` | Record of a decision | `decision.import-decisions`, `decision.import-decisions-solo` | Keep the old source, author and date without editing the original. Keep the old source, author and date without editing the original. |
