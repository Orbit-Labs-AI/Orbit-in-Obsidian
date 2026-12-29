# Decisions (`decision`)

English | [简体中文](decision.zh-CN.md) | [Reference index](README.md)

Keeps questions to decide with their options, outcome and reason, so that they can be looked up later.

| Property | Value |
| --- | --- |
| Module | `decision` |
| Needs | [`detail`](detail.md), [`task`](task.md) |
| Availability | Can be switched off; Personal space |
| Platforms | 37 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `decision.create` | New decision | — | `detail.open-new` | — |
| `decision.open` | Open decisions | — | `decision.open` | — |

## Settings

### Vote tie-breaker (`decision.tie-breaker`)

Only for votes in which one option can be chosen.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 80)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `""` | When a vote is tied, everybody votes again. |
| Text | When a vote is tied, … decides. |

## Operations

### Archive a decision (`decision.archive`)

Puts decisions out of sight. They stay readable, remind nobody and hold up no task.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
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

Settles on one option, on several or on words of one's own, with the reason. Tasks that waited for it can begin. Only a person does this.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `decision.outcome` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
| `wording` | `string (<= 40)` | Yes | The wording that was shown, as decision.get gives it |
| `outcome` | `array<string (<= 40)> (<= 20)` | No | The options that were chosen |
| `words` | `string (<= 200)` | No | A decision that is none of the options |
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
| `question` | `string (<= 300)` | Yes | What has to be decided |
| `options` | `array<object> (<= 20)` | No | What can be chosen |
| `background` | `string (<= 10000)` | No | What one should know before deciding |
| `closes` | `date \| date-time` | No | A day or a moment; a day means its end |
| `again` | `date` | No | The day on which to look again whether it still holds |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | No | Which one comes first |
| `related` | `array<string> (<= 100)` | No | Tasks, notes and decisions that it is about |
| `follows` | `array<string> (<= 100)` | No | Decisions from which it follows |
| `replaces` | `array<string> (<= 100)` | No | Decisions that it replaces |
| `waiting` | `array<string> (<= 100)` | No | Tasks that have to wait for it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

#### Refusals

| Code | Meaning |
| --- | --- |
| `decided` | This decision has been made. Reopen it before making changes. |
| `same-option` | This option is there already |
| `untitled` | It needs a question |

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
| Rights | Person, or agent after confirmation |
| Feature | `decision.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | Which decisions |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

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
| `decision` | `key(decision)` | Yes | — |
| `revision` | `string (<= 20000)` | Yes | — |
| `wording` | `string (<= 40)` | Yes | The wording that was shown, as decision.get gives it |
| `question` | `string (<= 300)` | Yes | — |
| `state` | `enum: open \| decided \| replaced` | Yes | — |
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
| `states` | `array<enum: open \| decided \| replaced> (<= 10)` | No | — |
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

### Decide again (`decision.reopen`)

Only a person can reopen a decision. The previous reason can be changed or cleared. History stays and dependent tasks wait again.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only |
| Feature | `decision.outcome` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

### Restore a decision (`decision.restore`)

Brings decisions back out of the trash, or out of the archive when they aren't in the trash.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `decision.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | Which decisions |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decisions` | `array<key(decision)> (<= 1000)` | Yes | The decisions that were written |

### Change a decision (`decision.update`)

Changes question, options, points, background, reason, days and relations; of lists what is added and removed. Only the person can correct a question or its options after deciding. An agent must ask the person to reopen it before editing.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `decision.edit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `decision` | `key(decision)` | Yes | Which decision |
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
| `same-option` | This option is there already |
| `untitled` | It needs a question |
