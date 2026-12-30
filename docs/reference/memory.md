# Memory (`memory`)

English | [简体中文](memory.zh-CN.md) | [Reference index](README.md)

Keeps what is worth knowing about people, projects, times and more, each with its source, and hands it to your agent when you ask.

| Property | Value |
| --- | --- |
| Module | `memory` |
| Needs | [`detail`](detail.md) |
| Availability | Can be switched off |
| Platforms | 15 all |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `memory.create` | New memory | — | `detail.open-new` | — |
| `memory.open` | Open Memory | — | `memory.open` | — |
| `memory.open-new` | Remember this | — | `memory.open-new` | A note is open |

## Settings

### Memories sent with questions (`memory.along`)

A few memories that fit go along when you ask an agent; below the answer you see which.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | Fitting memories go along with a question. |
| `false` | Questions go out without memories. |

### Automatic memories of agents (`memory.by-itself`)

Agents can privately remember useful details as they answer; you can see and undo each addition below the answer.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | Agents remember by themselves what will matter later. |
| `false` | Agents remember nothing by themselves. |

### Most memories per question (`memory.most-along`)

Sets how many memories may go along with one question. More of them give more context and cost more.

| Property | Value |
| --- | --- |
| Normal | `12` |
| Type and limits | `integer (1..40)` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `12` | At most 12 memories can go along with one question. |

## Operations

### See what would be forgotten (`memory.check-forget`)

Lists these memories with all that was made from them. It changes nothing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `memory.forget` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<key(memory)> (<= 500)` | Yes | Which memories |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `goes` | `array<object> (<= 500)` | Yes | — |
| `stays` | `array<object> (<= 500)` | Yes | Made from it but somebody else's: they stay and are marked |

#### Refusals

| Code | Meaning |
| --- | --- |
| `too-many` | Too many memories depend on this one. Forget some of the summaries first. |

#### Example

```json
{
  "input": {
    "entries": [
      "memory:k7m2q9xd4p"
    ]
  }
}
```

### Say that it still holds (`memory.confirm`)

For an entry that is still true although its source was changed or is gone: keeps the words that stand there now, and the mark goes away.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `memory.sources` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<key(memory)> (<= 500)` | Yes | Which memories |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `forgotten` | The person took this back or let it be forgotten |
| `private-source` | A shared memory can only cite sources that everybody can read. |
| `secret` | This looks like a password or key. Memories go to a model with your questions, so it was not kept |
| `two-versions` | There are two versions of this memory. Choose one first |

#### Example

```json
{
  "input": {
    "entries": [
      "memory:k7m2q9xd4p"
    ]
  }
}
```

### Write down a memory (`memory.create`)

Keeps one thing that will still matter later, for this person alone; the same sentence is never kept twice. An agent has to name each source with the exact words that stand there. It never writes again what the person took back or let be forgotten, and keeps at most 5 with one answer and 20 in a day.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `memory.write` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `text` | `string (<= 300)` | Yes | One thing, in a plain sentence or two |
| `details` | `string (<= 4000)` | No | More about it, in Markdown; a summary stands here |
| `about` | `array<string (<= 120)> (<= 8)` | No | What it is about |
| `since` | `date` | No | The first day on which it holds; left out if nobody knows |
| `until` | `date` | No | The last day on which it holds |
| `sources` | `array<object> (<= 20)` | No | Where it comes from |
| `always` | `boolean` | No | Goes along with every question about its people or things; without any, with every question |
| `shared` | `boolean` | No | Lets everybody in this workspace read it; without it only the person himself |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | — |
| `already` | `boolean` | Yes | It was there before, and nothing was changed |

#### Refusals

| Code | Meaning |
| --- | --- |
| `alone` | You are alone in this workspace, so there is nobody to share it with |
| `backwards` | It can't end before it begins |
| `empty` | Write down what should be remembered |
| `enough` | Enough was remembered with this answer or today |
| `forgotten` | The person took this back or let it be forgotten |
| `no-name` | Say what it is about |
| `no-person` | Nobody is known by that ID. For somebody without an account write people/NAME |
| `no-project` | This project can't be found |
| `no-source` | Say where it comes from, with the exact words that stand there |
| `no-time` | Write a stretch of time as time/2026-12, time/2026-W52 or time/2026-12-29 |
| `not-asked` | Somebody else asked this, so nothing goes into the person's memory |
| `not-there` | These words don't stand at that place |
| `not-wanted` | The person has switched off that agents remember. Tell him the sentence, and he can keep it himself |
| `own-act` | Sharing is up to the person himself |
| `private-source` | A shared memory can only cite sources that everybody can read. |
| `secret` | This looks like a password or key. Memories go to a model with your questions, so it was not kept |

#### Example

```json
{
  "input": {
    "text": "Lin is away until 4 January.",
    "about": [
      "people/Lin"
    ],
    "until": "2027-01-04",
    "sources": [
      {
        "at": "comment:72a294ccff2e740bb22a",
        "title": "Comment on Harbour plan",
        "words": "I'm away until the 4th"
      }
    ]
  }
}
```

### Take away the copy that moved (`memory.end-copy`)

Called by sharing and taking back: this copy goes only once the other one is written.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `memory.share` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | Which memory |
| `copy` | `key(memory)` | Yes | The other copy, which is written |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-moved` | The other copy isn't written yet, so this one stays |

#### Example

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p",
    "copy": "memory:t4w8zc2n6h"
  }
}
```

### Forget (`memory.forget`)

Takes away all that goes of memory.check-forget lists, with the revision of each. No agent remembers it again. The interface says what can't be reached: the history of Git, devices that are offline, backups.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `memory.forget` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<key(memory)> (<= 500)` | Yes | Which memories |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `more` | Something more was made from it meanwhile. Look at it again before you forget it |
| `not-author` | Only the author can forget, merge or take back a shared memory. |
| `not-several` | Choose two or more, all of them private or all of them shared |
| `too-many` | Too many memories depend on this one. Forget some of the summaries first. |

#### Example

```json
{
  "input": {
    "entries": [
      "memory:k7m2q9xd4p"
    ]
  }
}
```

### Read one memory (`memory.get`)

Gives one entry whole with its details, what held before and after it, and what was made from it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `memory.look-up` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | Which memory |
| `on` | `date` | No | The day for which it is asked; without it today |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | — |
| `revision` | `string (<= 20000)` | Yes | — |
| `text` | `string (<= 300)` | Yes | One thing, in a plain sentence or two |
| `about` | `array<object> (<= 8)` | Yes | — |
| `since` | `date \| null` | Yes | The first day on which it holds; left out if nobody knows |
| `until` | `date \| null` | Yes | The last day on which it holds |
| `holds` | `boolean` | Yes | It holds on that day |
| `always` | `boolean` | Yes | Goes along with every question about its people or things; without any, with every question |
| `shared` | `boolean` | Yes | Everybody in the workspace can read it |
| `lent` | `boolean` | Yes | May also be used where others read the answer |
| `by` | `string (<= 80) \| null` | Yes | Who wrote it down |
| `agent` | `boolean` | Yes | An agent remembered it, not the person himself |
| `at` | `string (<= 40) \| null` | Yes | When it was written down |
| `sources` | `array<object> (<= 20)` | Yes | — |
| `look` | `boolean` | Yes | A source was changed or is gone, so somebody should look |
| `more` | `boolean` | Yes | It has details that aren't shown here; read them with memory.get, also before replacing them |
| `details` | `string (<= 4000)` | Yes | More about it, in Markdown; a summary stands here |
| `detailsDigest` | `string (<= 40)` | Yes | The detailsDigest from memory.get, which shows that all of its details were read |
| `before` | `array<object> (<= 20)` | Yes | — |
| `next` | `array<key(memory)> (<= 20)` | Yes | What held after it |
| `after` | `array<key(memory)> (<= 500)` | Yes | What was made from it |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This memory can't be found |

#### Example

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p"
  }
}
```

### Let answers that others read use it (`memory.lend`)

The entry stays readable for its person alone, but his agent may use it for a question in a shared note or comment. He can take that back at any time.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space |
| Feature | `memory.lend` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<key(memory)> (<= 500)` | Yes | Which memories |
| `lent` | `boolean` | Yes | May also be used where others read the answer |

#### Answer

No output.

#### Example

```json
{
  "input": {
    "entries": [
      "memory:k7m2q9xd4p"
    ],
    "lent": true
  }
}
```

### Look things up in memory (`memory.list`)

Finds memories by words, by what they are about and by day, each with its source, its days and who wrote it down; summaries come first, then what always goes along, then the latest.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `memory.look-up` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `search` | `string (<= 200)` | No | Words in the entry, in what it is about or in its source |
| `about` | `string (<= 120)` | No | What it is about: person:ID for a member, person:me for the owner; project:ID; people/NAME for somebody without an account; time/2026-12, time/2026-W52 or time/2026-12-29 for a stretch of time; anything else is a dimension of one's own, such as Suppliers or Suppliers/North Press |
| `on` | `date` | No | The day for which it is asked; without it today |
| `only` | `enum: holds \| ended \| coming \| look \| agents \| all` | No | Without it: what holds on that day |
| `scope` | `enum: mine \| shared` | No | — |
| `limit` | `integer (1..200)` | No | How many at most, 50 unless said otherwise |
| `after` | `string (<= 400)` | No | more of the answer before |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 200)` | Yes | — |
| `more` | `string (<= 400) \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "about": "people/Lin"
  }
}
```

### Find what fits a question (`memory.list-fitting`)

Chosen on this device by rule, without a model: first what always goes along, then what is about the same project, person or place, then what shares its words.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `memory.along` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `words` | `string (<= 20000)` | Yes | The words of the question |
| `chosen` | `array<string> (<= 1000)` | No | Use only these entries in the given order instead of matching automatically |
| `near` | `array<string (<= 2000)> (<= 200)` | Yes | The places and items that are read for it and the people it names, such as project:ID and person:ID |
| `on` | `date` | No | The day for which it is asked; without it today |
| `most` | `integer (1..40)` | No | How many at most, 12 unless said otherwise |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 40)` | Yes | — |
| `left` | `integer (0..1000000)` | Yes | How many more would fit but had no room |

#### Example

```json
{
  "input": {
    "words": "Who prints the labels for Atlas?",
    "near": [
      "project:p4h8rs2k"
    ]
  }
}
```

### See what memory is about (`memory.list-subjects`)

Lists the dimensions and the names in them, with how many entries each has. A dimension counts all in it, a month also what began or ended then. Read it before looking something up, and put new things under a name that is there already.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `memory.look-up` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `on` | `date` | No | The day for which it is asked; without it today |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `subjects` | `array<object> (<= 20000)` | Yes | — |
| `holds` | `integer (0..1000000)` | Yes | — |
| `ended` | `integer (0..1000000)` | Yes | — |
| `coming` | `integer (0..1000000)` | Yes | — |
| `look` | `integer (0..1000000)` | Yes | How many have a changed source |

#### Example

```json
{
  "input": {}
}
```

### Merge memories (`memory.merge`)

Makes one of several and keeps the first: what they are about, their sources and their details stay, the others go. It can be undone. Pass the revision that was seen of each. To write other details, read those of each with memory.get first and pass every detailsDigest back.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `memory.merge` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<key(memory)> (<= 500)` | Yes | Which memories |
| `text` | `string (<= 300)` | Yes | One thing, in a plain sentence or two |
| `details` | `string (<= 4000)` | No | More about it, in Markdown; a summary stands here |
| `detailsDigests` | `array<string (<= 40)> (<= 500)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `details-changed` | The details have changed since they were read. Read them again |
| `empty` | Write down what should be remembered |
| `forgotten` | The person took this back or let it be forgotten |
| `not-author` | Only the author can forget, merge or take back a shared memory. |
| `not-several` | Choose two or more, all of them private or all of them shared |
| `secret` | This looks like a password or key. Memories go to a model with your questions, so it was not kept |
| `too-much` | Together they have more subjects, sources or details than one memory can hold. Merge fewer, or read them with memory.get and write shorter details |
| `two-versions` | There are two versions of this memory. Choose one first |
| `unread` | There are details here that weren't read. Read them with memory.get first and pass its detailsDigest back |

#### Example

```json
{
  "input": {
    "entries": [
      "memory:k7m2q9xd4p",
      "memory:t4w8zc2n6h"
    ],
    "text": "Lin reviews on Mondays and answers by phone."
  }
}
```

### Open Memory (`memory.open`)

Opens the page Memory, at a person, a project, a stretch of time or a dimension of one's own if wanted.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `memory.browse` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `about` | `string (<= 120)` | No | What it is about: person:ID for a member, person:me for the owner; project:ID; people/NAME for somebody without an account; time/2026-12, time/2026-W52 or time/2026-12-29 for a stretch of time; anything else is a dimension of one's own, such as Suppliers or Suppliers/North Press |
| `only` | `enum: ended \| look \| agents` | No | What has ended, what has a changed source, or what agents have remembered |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "about": "project:p4h8rs2k"
  }
}
```

### Remember this (`memory.open-new`)

Opens an empty memory with the selected words and their source filled in. Nothing is written before the person has read it and pressed the button.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `memory.write` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | No | Which note; what is selected in it is taken |
| `item` | `string (<= 400)` | No | Or which comment, task, decision, message or answer |
| `about` | `array<string (<= 120)> (<= 8)` | No | What it is about |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `nothing` | There are no words here to remember |

#### Example

```json
{
  "input": {
    "path": "Projects/Delta.md"
  }
}
```

### Rename a dimension or a name in it (`memory.rename-subject`)

Changes every entry that is about it at once; if the new name is there already, the two become one. An agent passes the revision that it saw of each.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `memory.dimensions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `from` | `string (<= 120)` | Yes | What it is about: person:ID for a member, person:me for the owner; project:ID; people/NAME for somebody without an account; time/2026-12, time/2026-W52 or time/2026-12-29 for a stretch of time; anything else is a dimension of one's own, such as Suppliers or Suppliers/North Press |
| `to` | `string (<= 120)` | Yes | What it is about: person:ID for a member, person:me for the owner; project:ID; people/NAME for somebody without an account; time/2026-12, time/2026-W52 or time/2026-12-29 for a stretch of time; anything else is a dimension of one's own, such as Suppliers or Suppliers/North Press |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `integer (0..1000000)` | Yes | How many entries were changed |

#### Refusals

| Code | Meaning |
| --- | --- |
| `names-inside` | There are names in this dimension, so it can only become another dimension |
| `no-name` | Say what it is about |
| `no-person` | Nobody is known by that ID. For somebody without an account write people/NAME |
| `no-project` | This project can't be found |
| `no-time` | Write a stretch of time as time/2026-12, time/2026-W52 or time/2026-12-29 |
| `own-name` | People, projects and time keep their names |
| `own-page` | Members and projects are renamed on their own pages |
| `secret` | This looks like a password or key. Memories go to a model with your questions, so it was not kept |

#### Example

```json
{
  "input": {
    "from": "Suppliers",
    "to": "Printers"
  }
}
```

### Say what holds now (`memory.replace`)

For something that has changed: the old entry ends the day before, the new one begins on this day, today unless said otherwise, and is about the same if nothing else is given. Both can be read in their order. If it was wrong from the start, use memory.update. An agent has to name each source with its exact words.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `memory.now` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | Which memory |
| `text` | `string (<= 300)` | Yes | One thing, in a plain sentence or two |
| `details` | `string (<= 4000)` | No | More about it, in Markdown; a summary stands here |
| `about` | `array<string (<= 120)> (<= 8)` | No | What it is about |
| `since` | `date` | No | The first day on which it holds; left out if nobody knows |
| `until` | `date` | No | The last day on which it holds |
| `sources` | `array<object> (<= 20)` | No | Where it comes from |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `backwards` | It can't end before it begins |
| `empty` | Write down what should be remembered |
| `enough` | Enough was remembered with this answer or today |
| `forgotten` | The person took this back or let it be forgotten |
| `no-name` | Say what it is about |
| `no-person` | Nobody is known by that ID. For somebody without an account write people/NAME |
| `no-project` | This project can't be found |
| `no-source` | Say where it comes from, with the exact words that stand there |
| `no-time` | Write a stretch of time as time/2026-12, time/2026-W52 or time/2026-12-29 |
| `not-asked` | Somebody else asked this, so nothing goes into the person's memory |
| `not-before` | The old entry begins on that day or later, so nothing held before it. Correct it instead |
| `not-there` | These words don't stand at that place |
| `not-wanted` | The person has switched off that agents remember. Tell him the sentence, and he can keep it himself |
| `private-source` | A shared memory can only cite sources that everybody can read. |
| `secret` | This looks like a password or key. Memories go to a model with your questions, so it was not kept |
| `two-versions` | There are two versions of this memory. Choose one first |

#### Example

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p",
    "text": "Ann leads Atlas.",
    "since": "2027-01-01"
  }
}
```

### Keep how a source stands (`memory.set-look`)

Called by Orbit itself and kept on this device: looks at a source again once its file has changed.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `memory.sources` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `looks` | `array<object> (<= 500)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only this device can record source checks |

### Share with the team workspace (`memory.share`)

Writes an entry that everybody can read, in the words the person has seen, and then takes his private one away. Private sources are left out.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Team space |
| Feature | `memory.share` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | Which memory |
| `text` | `string (<= 300)` | Yes | One thing, in a plain sentence or two |
| `details` | `string (<= 4000)` | No | More about it, in Markdown; a summary stands here |
| `about` | `array<string (<= 120)> (<= 8)` | Yes | What it is about |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `alone` | You are alone in this workspace, so there is nobody to share it with |
| `empty` | Write down what should be remembered |
| `not-moved` | The other copy isn't written yet, so this one stays |
| `own-act` | Sharing is up to the person himself |
| `two-versions` | There are two versions of this memory. Choose one first |

#### Example

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p",
    "text": "Lin reviews on Mondays.",
    "about": [
      "person:gh-lin"
    ]
  }
}
```

### Keep to myself again (`memory.unshare`)

Writes an entry that only the person can read and then takes the shared one away. What others have read can't be taken back.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Team space |
| Feature | `memory.share` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | Which memory |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-author` | Only the author can forget, merge or take back a shared memory. |
| `not-moved` | The other copy isn't written yet, so this one stays |
| `own-act` | Sharing is up to the person himself |
| `two-versions` | There are two versions of this memory. Choose one first |

#### Example

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p"
  }
}
```

### Correct a memory (`memory.update`)

Changes the words, what it is about, its days or sources; the earlier wording stays in the history. Where more is true, read the entry whole with memory.get and pass its detailsDigest back before you replace the details; nothing else needs it, and the details stay. If the matter itself has changed, use memory.replace.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `memory.correct` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entry` | `key(memory)` | Yes | Which memory |
| `set` | `object` | Yes | — |
| `detailsDigest` | `string (<= 40)` | No | The detailsDigest from memory.get, which shows that all of its details were read |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `backwards` | It can't end before it begins |
| `details-changed` | The details have changed since they were read. Read them again |
| `empty` | Write down what should be remembered |
| `forgotten` | The person took this back or let it be forgotten |
| `no-name` | Say what it is about |
| `no-person` | Nobody is known by that ID. For somebody without an account write people/NAME |
| `no-project` | This project can't be found |
| `no-time` | Write a stretch of time as time/2026-12, time/2026-W52 or time/2026-12-29 |
| `private-source` | A shared memory can only cite sources that everybody can read. |
| `secret` | This looks like a password or key. Memories go to a model with your questions, so it was not kept |
| `two-versions` | There are two versions of this memory. Choose one first |
| `unread` | There are details here that weren't read. Read them with memory.get first and pass its detailsDigest back |

#### Example

```json
{
  "input": {
    "entry": "memory:k7m2q9xd4p",
    "set": {
      "until": "2027-01-04"
    }
  }
}
```
