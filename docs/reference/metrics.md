# Statistics (`metrics`)

English | [简体中文](metrics.zh-CN.md) | [Reference index](README.md)

Counts writing, tasks, comments, decisions and reviews, each number with its definition.

| Property | Value |
| --- | --- |
| Module | `metrics` |
| Needs | `events`, [`store`](store.md), [`ui`](ui.md) |
| Availability | Can be switched off |
| Platforms | 37 all, 3 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `metrics.open` | Open statistics | — | `metrics.open` | — |

## Settings

### Statistics by member (`metrics.by-member`)

Allows viewing and comparing individual member statistics across the team. When disabled, statistics show the team total while each member can still see their own.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space; Maintainer |

| Value | Sentence |
| --- | --- |
| `true` | The statistics show and compare single members. |
| `false` | The statistics show only the team as a whole. |

### Include my writing in team stats (`metrics.share-writing`)

Adds your daily word counts to the team total without sharing note paths, titles, text, or active hours. Disabling withdraws your already stored and unsent counts from team totals while keeping your own view; enabling it again counts only later writing.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `true` | My words count for the team. |
| `false` | My words are seen by nobody else. |

## Operations

### Import from an older store: Counts of a day (`metrics.import-days`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `metrics.incremental` |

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

### Import into this personal vault: Counts of a day (`metrics.import-days-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `metrics.incremental` |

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

### Read the statistics (`metrics.list`)

Numbers of writing, tasks, comments, decisions and reviews over a period, compared with the one before, and what isn’t covered. Sums only unless also asks for more.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `metrics.agent-read` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `days` | `integer (1..400)` | No | How many days, 30 unless said otherwise |
| `to` | `date` | No | The last day; today unless said otherwise |
| `who` | `string (<= 80)` | No | Whose; alone always one’s own, in a team everyone unless said otherwise |
| `metrics` | `array<string (<= 100)> (<= 200)` | No | Only these metrics, also among those of now |
| `also` | `array<enum (8)> (<= 8)` | No | What else |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `from` | `date` | Yes | — |
| `to` | `date` | Yes | — |
| `before` | `object \| null` | Yes | The period compared with; null where its numbers aren’t complete |
| `who` | `string (<= 80)` | Yes | me, everyone in the team, or the name of a member |
| `figures` | `array<object> (<= 200)` | Yes | — |
| `days` | `array<date> (<= 400)` | No | — |
| `now` | `array<object> (<= 200)` | No | — |
| `score` | `object` | No | — |
| `folders` | `array<object> (<= 12)` | No | — |
| `keywords` | `array<object> (<= 60)` | No | — |
| `hours` | `array<array<integer (0..1000000000)> (<= 24)> (<= 7)` | No | From Monday on, 24 numbers for each |
| `pairs` | `array<object> (<= 200)` | No | — |
| `people` | `array<object> (<= 1000)` | No | — |
| `coverage` | `object` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-metric` | There is no such metric. See metrics.list-definitions. |
| `no-person` | Nobody in the team has this name. |
| `not-by-member` | This team counts sums only. A maintainer can allow statistics by member in the settings. |

#### Example

```json
{
  "input": {
    "days": 7,
    "metrics": [
      "task.done",
      "metrics.words"
    ],
    "also": [
      "days"
    ]
  }
}
```

### List how metrics are counted (`metrics.list-definitions`)

Every metric that can be counted here, with its name, unit and definition. Read what a number counts before quoting it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `metrics.agent-read` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `metrics` | `array<object> (<= 200)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Open statistics (`metrics.open`)

Opens the statistics, with a period, a day and whose they are if you like, for this visit only.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `metrics.statistics` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `days` | `integer (1..400)` | No | The last so many days |
| `day` | `date` | No | Only this day |
| `who` | `string (<= 80)` | No | me, everyone in the team, or the name of a member |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "days": 7
  },
  "output": {
    "shown": "here"
  }
}
```

### Count what Git remembers (`metrics.run-count`)

Reads the commits of Git’s history that haven’t been counted yet and keeps their numbers day by day. Opening the statistics does this by itself; again forgets what was counted and begins anew.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; Computer only; uses `vaultHistory`, `workers` |
| Feature | `metrics.git-word-delta` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `again` | `boolean` | No | Begin anew |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `commits` | `integer (0..1000000000)` | Yes | — |
| `days` | `integer (0..1000000000)` | Yes | — |
| `from` | `date \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `unread` | Git’s history can’t be read right now. The numbers stay as they are; try again later. |

#### Example

```json
{
  "input": {}
}
```

### Keep the counts of days (`metrics.update-days`)

Keeps the person’s own numbers of a day, from this device or from Git’s history, for his other devices and, in a team, for its sums. Numbers only: no path, title or text.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `metrics.incremental` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `days` | `array<object> (<= 400)` | Yes | — |
| `complete` | `boolean` | No | Replace the previous count of this entire day |
| `private` | `boolean` | No | Stays on the person’s own devices |

#### Answer

No output.

#### Example

```json
{
  "input": {
    "days": [
      {
        "day": "2026-12-29",
        "from": "counted",
        "notes": {
          "3k9x1m2p7qwe": {
            "own": 120,
            "ownCut": 4,
            "is": "new"
          }
        },
        "changes": 3
      }
    ]
  }
}
```
