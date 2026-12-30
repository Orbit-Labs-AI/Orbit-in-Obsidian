# Statistics (`metrics`)

English | [简体中文](metrics.zh-CN.md) | [Reference index](README.md)

Counts writing, tasks, comments, decisions and reviews, each number with its definition.

| Property | Value |
| --- | --- |
| Module | `metrics` |
| Needs | `events`, [`store`](store.md), [`ui`](ui.md) |
| Availability | Can be switched off |
| Platforms | 39 all, 3 different ([details](platforms.md)) |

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

Adds your daily word counts to the team total without sharing note paths, titles, text, or active hours. Turning it off also withdraws the counts already in the team total, while your own statistics keep them; turning it on again counts only what you write afterwards.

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

### Explain a metric (`metrics.explain`)

Gives a metric's formula, version, definition, the numerator and denominator counted, samples and what is missing. It lists only numbers the caller may see, never another person's titles or names.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `metrics.measure` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | Yes | The metric, from metrics.list-definitions, such as task.done |
| `metricVersion` | `integer (1..100)` | No | Metric version; the current one unless given |
| `days` | `integer (1..400)` | No | How many days, 30 unless said otherwise |
| `to` | `date` | No | The last day; today unless said otherwise |
| `who` | `string (<= 80)` | No | me for oneself, everyone for the whole team |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | Yes | The metric, from metrics.list-definitions, such as task.done |
| `version` | `integer (1..100)` | Yes | — |
| `state` | `enum: known \| no-denominator \| incomplete \| module-off \| unknown` | Yes | — |
| `from` | `date` | Yes | — |
| `to` | `date` | Yes | — |
| `who` | `string (<= 80)` | Yes | — |
| `numerator` | `number \| null` | Yes | null where nothing was measured, never 0 in its place |
| `denominator` | `number \| null` | Yes | null where nothing was measured, never 0 in its place |
| `bounds` | `object` | No | — |
| `percentiles` | `object` | No | — |
| `samples` | `integer (0..1000000000)` | No | — |
| `missing` | `array<object> (<= 20)` | Yes | — |
| `value` | `number \| null` | Yes | null where nothing was measured, never 0 in its place |
| `name` | `object` | Yes | — |
| `domain` | `object` | Yes | — |
| `aggregation` | `object` | Yes | — |
| `formula` | `object` | Yes | — |
| `how` | `object` | Yes | — |
| `unit` | `object` | Yes | — |
| `visibility` | `object` | Yes | — |
| `sources` | `array<object> (<= 12)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-metric` | There is no such metric. See metrics.list-definitions. |
| `no-version` | This metric has no such version. |
| `only-self` | Individual metrics are visible only to that person; ask for everyone for a team total. |

#### Example

```json
{
  "input": {
    "metric": "flow.throughput",
    "days": 7
  },
  "output": {
    "metric": "flow.throughput",
    "version": 1,
    "state": "known",
    "from": "2026-12-23",
    "to": "2026-12-29",
    "who": "me",
    "value": 4,
    "numerator": 4,
    "denominator": null,
    "name": {
      "zh": "交付吞吐量",
      "en": "Delivery throughput"
    },
    "domain": {
      "zh": "任务流动",
      "en": "Task flow"
    },
    "aggregation": {
      "zh": "按主实体去重计数",
      "en": "Distinct count by grain"
    },
    "formula": {
      "zh": "期内进入 done 的末级正式任务数",
      "en": "Leaf tasks that entered done in the period"
    },
    "how": {
      "zh": "单位窗口内进入 done 的末级正式任务数。",
      "en": "Leaf tasks that entered done in the window."
    },
    "unit": {
      "zh": "项/期",
      "en": "tasks per period"
    },
    "visibility": {
      "zh": "项目与团队面板",
      "en": "Project and team panels"
    },
    "sources": [
      {
        "zh": "任务记录",
        "en": "Task records"
      }
    ],
    "missing": []
  }
}
```

### Forecast completion (`metrics.forecast`)

Resamples daily delivery throughput of the last 28 or 56 days with the given seed and returns the P50 and P85 completion days for the remaining work, plus the chance of finishing by a milestone. Without positive throughput samples it refuses instead of inventing dates. Team samples also require at least four people.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `metrics.measure` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | No | flow.throughput unless given |
| `remaining` | `integer (1..1000)` | Yes | How many items remain |
| `days` | `integer (28..56)` | Yes | Sample window of 28 or 56 days |
| `seed` | `integer (0..2147483647)` | Yes | Random seed |
| `draws` | `integer (100..50000)` | No | — |
| `to` | `date` | No | — |
| `milestone` | `date` | No | — |
| `who` | `string (<= 80)` | No | me for oneself, everyone for the whole team |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | Yes | The metric, from metrics.list-definitions, such as task.done |
| `state` | `enum: known \| unknown` | Yes | — |
| `remaining` | `integer (1..1000)` | Yes | — |
| `days` | `integer (28..56)` | Yes | — |
| `seed` | `integer (0..2147483647)` | Yes | — |
| `draws` | `integer (100..50000)` | Yes | — |
| `completed` | `integer (0..1000000000)` | Yes | — |
| `samples` | `integer (0..1000000000)` | Yes | — |
| `from` | `date` | Yes | — |
| `to` | `date` | Yes | — |
| `who` | `string (<= 80)` | Yes | — |
| `p50` | `date \| null` | Yes | — |
| `p85` | `date \| null` | Yes | — |
| `chance` | `number (0..1) \| null` | Yes | — |
| `histogram` | `array<object> (<= 1000)` | Yes | — |
| `missing` | `array<object> (<= 20)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-metric` | There is no such metric. See metrics.list-definitions. |
| `no-samples` | There are no positive throughput samples to forecast from. |
| `no-window` | The sample window must be 28 or 56 days. |
| `only-self` | Individual metrics are visible only to that person; ask for everyone for a team total. |

#### Example

```json
{
  "input": {
    "remaining": 14,
    "days": 28,
    "seed": 7
  },
  "output": {
    "metric": "flow.throughput",
    "state": "known",
    "remaining": 14,
    "days": 28,
    "seed": 7,
    "draws": 5000,
    "completed": 5000,
    "samples": 28,
    "from": "2026-12-02",
    "to": "2026-12-29",
    "who": "me",
    "p50": "2027-01-05",
    "p85": "2027-01-12",
    "chance": null,
    "histogram": [],
    "missing": []
  }
}
```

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
| `catalog` | `array<object> (<= 40)` | Yes | The single definition of each of the 36 standard metrics |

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

### Open a metric page (`metrics.page-get`)

Gives each question's metric, version, period and place. A personal page is given only to its owner.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `metrics.metric-pages` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `page` | `string (<= 120)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `page` | `string (<= 120)` | Yes | — |
| `name` | `string (<= 80)` | Yes | Page name |
| `scope` | `enum: mine \| shared` | Yes | — |
| `mine` | `boolean` | Yes | — |
| `owner` | `string (<= 80)` | No | — |
| `items` | `array<object> (<= 40)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `denied` | A personal metric page is visible only to its owner. |
| `no-page` | There is no such metric page. |

#### Example

```json
{
  "input": {
    "page": "page:abc"
  },
  "output": {
    "page": "page:abc",
    "name": "Delivery",
    "scope": "mine",
    "mine": true,
    "items": []
  }
}
```

### List metric pages (`metrics.page-list`)

Lists one's own personal pages and the team's shared pages; only questions and layout, never computed results.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `metrics.metric-pages` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `scope` | `enum: all \| mine \| shared` | No | All unless given |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `pages` | `array<object> (<= 200)` | Yes | — |

#### Example

```json
{
  "input": {},
  "output": {
    "pages": []
  }
}
```

### Save a metric page (`metrics.page-set`)

Creates or changes a metric page: stores only query declarations and layout, never computed results. Personal pages stay on this device and belong to their maker; shared pages are published by a maintainer, checked against the revision given in if.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `metrics.metric-pages` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `page` | `string (<= 120)` | No | — |
| `name` | `string (<= 80)` | Yes | Page name |
| `scope` | `enum: mine \| shared` | Yes | — |
| `items` | `array<object> (<= 40)` | Yes | — |
| `if` | `string (<= 300)` | No | The page revision being changed; a mismatch is refused |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `page` | `string (<= 120)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `denied` | A personal metric page is visible only to its owner. |
| `no-page` | There is no such metric page. |
| `not-maintainer` | Shared pages are published by a maintainer. |
| `not-shared` | A personal workspace has no shared metric pages. |
| `not-yours` | That personal page belongs to somebody else. |
| `stale` | Somebody changed this page; open it again before saving. |
| `unnamed` | It needs a name. |

#### Example

```json
{
  "input": {
    "name": "Delivery",
    "scope": "mine",
    "items": [
      {
        "widget": "figure",
        "metric": "flow.throughput",
        "version": 1,
        "days": 30,
        "col": 1,
        "row": 0,
        "span": 4
      }
    ]
  },
  "output": {
    "page": "page:abc"
  }
}
```

### Query a metric (`metrics.query`)

Returns one metric from the dictionary with its state: known, nothing to divide by, incomplete with bounds, source module off, or unknown. In the last four states value is always null, never 0. A team total gives no number while fewer than four people count, so that two questions cannot be subtracted into one person's share.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `metrics.measure` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | Yes | The metric, from metrics.list-definitions, such as task.done |
| `metricVersion` | `integer (1..100)` | No | Metric version; the current one unless given |
| `days` | `integer (1..400)` | No | How many days, 30 unless said otherwise |
| `to` | `date` | No | The last day; today unless said otherwise |
| `who` | `string (<= 80)` | No | me for oneself, everyone for the whole team |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `metric` | `string (<= 100)` | Yes | The metric, from metrics.list-definitions, such as task.done |
| `version` | `integer (1..100)` | Yes | — |
| `state` | `enum: known \| no-denominator \| incomplete \| module-off \| unknown` | Yes | — |
| `from` | `date` | Yes | — |
| `to` | `date` | Yes | — |
| `who` | `string (<= 80)` | Yes | — |
| `numerator` | `number \| null` | Yes | null where nothing was measured, never 0 in its place |
| `denominator` | `number \| null` | Yes | null where nothing was measured, never 0 in its place |
| `bounds` | `object` | No | — |
| `percentiles` | `object` | No | — |
| `samples` | `integer (0..1000000000)` | No | — |
| `missing` | `array<object> (<= 20)` | Yes | — |
| `value` | `number \| null` | Yes | null where nothing was measured, never 0 in its place |
| `unit` | `object` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-metric` | There is no such metric. See metrics.list-definitions. |
| `no-version` | This metric has no such version. |
| `only-self` | Individual metrics are visible only to that person; ask for everyone for a team total. |

#### Example

```json
{
  "input": {
    "metric": "writing.memberWords",
    "days": 7
  },
  "output": {
    "metric": "writing.memberWords",
    "version": 1,
    "state": "known",
    "from": "2026-12-23",
    "to": "2026-12-29",
    "who": "me",
    "value": 1200,
    "unit": {
      "zh": "字",
      "en": "words"
    },
    "numerator": 1200,
    "denominator": null,
    "missing": []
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
