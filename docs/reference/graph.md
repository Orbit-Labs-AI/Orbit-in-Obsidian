# Relations (`graph`)

English | [简体中文](graph.zh-CN.md) | [Reference index](README.md)

Knows what belongs to what and what waits for what, and draws it from beginning to end.

| Property | Value |
| --- | --- |
| Module | `graph` |
| Needs | [`board`](board.md), [`detail`](detail.md), [`task`](task.md) |
| Availability | Can be switched off |
| Platforms | 13 all, 2 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `graph.open` | Open the dependency graph | — | `board.open` | — |

## Operations

### Check for contradictions between tasks (`graph.check`)

Finds tasks that wait for each other, days in the wrong order, prerequisites that are gone and records that are there twice, and names the relation that settles it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `graph.contradictions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | No | Only this project |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `faults` | `array<object> (<= 500)` | Yes | — |
| `all` | `integer (0..1000000)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Export to a canvas (`graph.create-canvas`)

Writes the chosen tasks and other items with their notes and prerequisites into a new Obsidian canvas. It never overwrites a file, and what is changed there doesn't come back into the tasks.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files` |
| Feature | `graph.canvas-export` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `items` | `array<string (<= 400)> (<= 200)` | Yes | Which of what the board shows, 200 at most |
| `name` | `string (<= 160)` | Yes | Name of the canvas |
| `folder` | `string (<= 400)` | No | In which folder; without it where new notes go |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | — |
| `left` | `array<string (<= 400)> (<= 200)` | Yes | Those that only you can see, which were left out |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-written` | It could not be written; try again |
| `nothing` | Choose at least one |
| `private` | Only you can see these, so they can't go into a file that others read |
| `unnamed` | It needs a name |

### Explain what comes before and after a task (`graph.explain`)

Says whether a task can begin, what it waits for and where that begins, what it frees, to which goal it leads and what contradicts itself.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `graph.explain` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | Which task |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |
| `ready` | `boolean` | Yes | — |
| `steps` | `object \| null` | Yes | In which steps it is done; 1 is now |
| `waits` | `array<object> (<= 200)` | Yes | — |
| `until` | `date \| null` | Yes | It can begin on this day |
| `roots` | `array<object> (<= 200)` | Yes | Where it all begins |
| `dependents` | `array<object> (<= 200)` | Yes | What waits for this task itself |
| `frees` | `array<object> (<= 200)` | Yes | What can begin as soon as it is done |
| `affects` | `integer (0..1000000)` | Yes | How many open tasks wait for it in the end |
| `goals` | `array<object> (<= 200)` | Yes | Where it leads in the end |
| `chain` | `enum: critical-path \| longest-chain \| null` | Yes | It lies on the chain that decides one of these goals |
| `faults` | `array<object> (<= 200)` | Yes | — |
| `partial` | `boolean` | Yes | More than is listed here, or something isn't on this device |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This task is no longer here |

#### Example

```json
{
  "input": {
    "task": "task:it12bhwxblp5xmmv"
  }
}
```

### Import from an older store: Places of cards (`graph.import-places`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `graph.positions` |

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

### Import into this personal vault: Places of cards (`graph.import-places-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `graph.positions` |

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

### What to do next (`graph.list-next`)

What can be done now, also what is under way and what awaits acceptance, the most worthwhile first, each with its reasons. The same tasks as in the column Now of the dependency graph; only a person accepts.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `graph.next` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | No | Only this project |
| `mine` | `boolean` | No | Only what I or my agents have |
| `limit` | `integer (1..100)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<object> (<= 100)` | Yes | — |
| `all` | `integer (0..1000000)` | Yes | — |

#### Example

```json
{
  "input": {
    "limit": 5
  }
}
```

### Read where the cards lie (`graph.list-places`)

Where people have put the cards of Free arrangement; those that nobody has moved are left out.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `graph.positions` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `cards` | `array<object> (<= 10000)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### List the steps to a goal (`graph.list-steps`)

The chain that decides when a goal is reached, from what can be done now to the last step; without a goal, the longest one.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `graph.deciding-chain` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `to` | `key(task)` | No | Which goal |
| `project` | `key(project)` | No | Only this project |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `chain` | `enum: critical-path \| longest-chain` | Yes | — |
| `goal` | `object \| null` | Yes | — |
| `due` | `date \| null` | Yes | — |
| `days` | `number (0..1000000) \| null` | Yes | Sum of the working days, given only when every step has an estimate; no forecast |
| `steps` | `array<object> (<= 1000)` | Yes | — |
| `held` | `object \| null` | Yes | This one starts later than all before it is finished, so its start day decides the end |
| `lacks` | `array<enum: estimate \| unread \| loop \| holidays> (<= 4)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Move plane cards (`graph.move-card`)

Puts cards of Free arrangement into a new place, for everybody in the team. Say where you saw them: a card that somebody else has moved meanwhile stays where they put it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `graph.positions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `cards` | `array<object> (<= 10000)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `moved` | `integer (0..10000)` | Yes | — |
| `kept` | `array<key(task)> (<= 10000)` | Yes | Those that somebody else had moved meanwhile |
