# Comments (`comment`)

English | [简体中文](comment.zh-CN.md) | [Reference index](README.md)

Keeps threads on a note, block, passage or several notes.

| Property | Value |
| --- | --- |
| Module | `comment` |
| Needs | [`identity`](identity.md), [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 23 all, 3 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `comment.open-all` | Show all comments in the sidebar | — | `comment.open-list` | — |
| `comment.open-list` | Show comments in the sidebar | — | `comment.open-list` | — |
| `comment.open-new` | Comment on the selection or the note | `Mod+Shift+M` | `comment.open-new` | A note is open |
| `comment.open-on-block` | Choose a block and comment on it | `Mod+Shift+K` | `comment.open-on-block` | A note is open |
| `comment.toggle-margin` | Expand or collapse the comments beside the text | — | `comment.toggle-margin` | A note is open |

## Settings

### Auto-collapse margin comments (`comment.auto-collapse-margin`)

Automatically collapses margin comments into compact markers when not in use to reduce reading clutter. Never collapses while a draft or control is active; select any marker to expand it.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Comments beside the text collapse when nobody uses them. |
| `false` | Comments beside the text always stay open. |

### Auto-collapse margin (`comment.collapse-margin`)

Automatically collapses margin comments into compact markers when not in use to reduce reading clutter. Never collapses while a draft or control is active.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | When nobody uses them, comments beside the text collapse. |
| `false` | Comments beside the text stay expanded. |

### Comment margin width (`comment.margin-width`)

Sets the default width of the comment margin beside note text on this device, from 220 to 400 px. You can also drag the left edge of the margin directly.

| Property | Value |
| --- | --- |
| Normal | `280` |
| Type and limits | `integer (220..400)` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `280` | On this device, comments beside the text are 280 pixels wide. |

### Show comments in the margin (`comment.show-in-margin`)

Displays anchored comments directly in the margin beside note text, collapsing to compact markers when space is tight. When disabled, all threads remain available in the comment sidebar.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | On this device, comments stand beside the text. |
| `false` | On this device, comments stand only in the sidebar. |

### Show resolved threads (`comment.show-resolved`)

Shows resolved threads in both note text markers and the comment margin. Disabling hides them without deleting past discussions.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | On this device, resolved threads are shown in the text and beside it. |
| `false` | On this device, resolved threads are left out of the text and the margin. |

## Operations

### Add a passage (`comment.add-passage`)

Lets a thread point at one or several more passages of the same note; those it has stay as they are.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.write` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | Yes | Which thread |
| `on` | `object` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `anchors` | `array<key(anchor)> (<= 20)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | Discussions on this item are read-only. |
| `deleted` | This item was deleted. You can still read the discussion. |
| `missing` | Item not found. |
| `no-passage` | The passage that was chosen isn’t on this device any more; choose it again |
| `other-note` | All passages of a thread stand in one note |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `stale` | The note has changed; read it again |
| `too-many` | A thread points at 20 passages at most |
| `unproven` | This place is no longer certain; choose again |

#### Example

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p",
    "on": {
      "passages": [
        {
          "at": "file:k7m2q9xd4p/p/k3f9x2ab",
          "since": "a1b2c3d4e5"
        }
      ]
    }
  }
}
```

### Write a comment (`comment.create`)

Starts a thread on one or several passages of a note, on a whole note or on an item.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.write` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `on` | `object` | Yes | — |
| `text` | `string (<= 20000)` | Yes | The words, in Markdown |
| `names` | `array<object> (<= 100)` | No | Who and what the words name, as it was picked; a pasted name is only text |
| `comment` | `key(comment)` | No | The key that it gets: sourceOf("comment", the key of the sending, or <request>/reply); made up without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | Yes | Which thread |
| `comment` | `key(comment)` | Yes | Which comment |

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | Discussions on this item are read-only. |
| `deleted` | This item was deleted. You can still read the discussion. |
| `empty` | Nothing is written yet |
| `missing` | Item not found. |
| `no-passage` | The passage that was chosen isn’t on this device any more; choose it again |
| `other-note` | All passages of a thread stand in one note |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `stale` | The note has changed; read it again |
| `taken` | Another comment stands under this key. Nothing was written, and your words are still here |
| `too-many` | A thread points at 20 passages at most |
| `unproven` | This place is no longer certain; choose again |

#### Example

```json
{
  "input": {
    "on": {
      "item": "file:k7m2q9xd4p"
    },
    "text": "Check the fee table before Friday."
  }
}
```

### Delete a comment (`comment.delete`)

Hidden on all devices. The words stay in the log.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `comment` | `key(comment)` | Yes | Which comment |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | Discussions on this item are read-only. |
| `deleted` | This item was deleted. You can still read the discussion. |
| `missing` | Item not found. |
| `not-yours` | Only the author or the owner of the agent that wrote it can delete or restore this |
| `old-record` | Comments from older Orbit versions cannot be deleted or restored yet |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `unknown-author` | Comments without a known author cannot be deleted or restored yet |

#### Example

```json
{
  "input": {
    "comment": "comment:k7m2q9xd4p"
  }
}
```

### Delete a whole thread (`comment.delete-thread`)

Hidden on all devices. The words stay in the log.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | Yes | Which thread |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | Discussions on this item are read-only. |
| `deleted` | This item was deleted. You can still read the discussion. |
| `missing` | Item not found. |
| `not-yours` | Only the author or the owner of the agent that wrote it can delete or restore this |
| `old-record` | Comments from older Orbit versions cannot be deleted or restored yet |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `unknown-author` | Comments without a known author cannot be deleted or restored yet |

#### Example

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### Move threads with their passage (`comment.follow-move`)

Updates positions only for verified moves, without notifying anyone.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.write` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `move` | `key(move)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `count` | `integer (0..100000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-prepared` | No verified move is available. |

### Read a thread (`comment.get`)

Gives the passages, as they were read when they were commented on and as they stand now, and every comment with its author, what it answers, which passage it speaks of and its revision. A comment that can’t be read says why and never looks empty.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `comment.agent-read` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | Yes | Which thread |
| `after` | `string (<= 400)` | No | more of the answer before |
| `most` | `integer (1..200)` | No | How many comments at most; 100 without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | Yes | Which thread |
| `on` | `string (<= 400)` | Yes | The key of the note or item |
| `title` | `string (<= 1000)` | Yes | What it is called now |
| `path` | `string (<= 1100) \| null` | Yes | Where the note is now |
| `is` | `enum: here \| deleted \| on-its-way \| unknown` | Yes | — |
| `state` | `enum: open \| resolved \| resolved-unseen` | Yes | — |
| `resolved` | `object \| null` | Yes | — |
| `passages` | `array<object> (<= 20)` | Yes | The passages it points at; none for a whole note or an item |
| `revision` | `string (<= 400)` | Yes | Give it back as expect when you write |
| `comments` | `array<object> (<= 200)` | Yes | — |
| `all` | `integer (0..100000)` | Yes | — |
| `more` | `string (<= 400) \| null` | Yes | Where more is left: pass it as after |

#### Refusals

| Code | Meaning |
| --- | --- |
| `deleted` | It was deleted |
| `missing` | This thread can’t be found |
| `stale` | This page cursor is no longer in the list. Request again from the start without after. |

#### Example

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### Import from an older store: Comments (`comment.import-comments`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `comment.legacy-records` |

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

### Import into this personal vault: Comments (`comment.import-comments-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `comment.legacy-records` |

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

### Import from an older store: Threads (`comment.import-threads`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `comment.legacy-records` |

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

### Import into this personal vault: Threads (`comment.import-threads-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `comment.legacy-records` |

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

### List threads (`comment.list`)

Lists threads by note or item, state, who took part and words, those with the latest comment first; deleted ones are left out. Each comes with its first and last comment and its revision; read it whole with comment.get.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `comment.agent-read` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `on` | `array<string (<= 1100)> (<= 100)` | No | Which notes or items: a note by its path or lasting key (file:…), or an item such as task:…; a path from before a rename counts too. All without it |
| `state` | `enum: open \| resolved \| all` | No | Which state; open without it |
| `with` | `enum: me \| agents` | No | Who took part |
| `person` | `string (<= 80)` | No | Which member took part; not used alone |
| `words` | `string (<= 200)` | No | Letters in the comments, the passage or the name |
| `lost` | `boolean` | No | Only those with a passage that wasn’t found |
| `since` | `date-time` | No | With a comment since then |
| `after` | `string (<= 400)` | No | more of the answer before |
| `most` | `integer (1..100)` | No | How many at most; 50 without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `threads` | `array<object> (<= 100)` | Yes | — |
| `all` | `integer (0..10000000)` | Yes | How many there are in all |
| `more` | `string (<= 400) \| null` | Yes | Where more is left: pass it as after |

#### Refusals

| Code | Meaning |
| --- | --- |
| `stale` | This page cursor is no longer in the list. Request again from the start without after. |

#### Example

```json
{
  "input": {
    "on": [
      "Projects/Delta.md"
    ],
    "state": "open"
  }
}
```

### List the earlier wordings of a comment (`comment.list-wordings`)

Every wording of a comment with who wrote it and when, the latest first.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `comment.edit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `comment` | `key(comment)` | Yes | Which comment |
| `after` | `string (<= 400)` | No | more of the answer before |
| `most` | `integer (1..50)` | No | How many at most; 20 without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `wordings` | `array<object> (<= 50)` | Yes | — |
| `more` | `string (<= 400) \| null` | Yes | Where more is left: pass it as after |

#### Refusals

| Code | Meaning |
| --- | --- |
| `deleted` | It was deleted |
| `missing` | This comment can’t be found |
| `private` | Earlier wordings of a private comment are shown to you only. |

#### Example

```json
{
  "input": {
    "comment": "comment:k7m2q9xd4p"
  }
}
```

### Open a thread (`comment.open`)

Shows the note or item of a thread and stops at the thread or at one comment in it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `comment.jump` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | Yes | Which thread |
| `comment` | `key(comment)` | No | Which comment |
| `fromLink` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `other-thread` | That comment isn’t in this thread |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |

#### Example

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### Show comments in the sidebar (`comment.open-list`)

Lists the threads of the open note in the sidebar; with path it opens that note first, with all it lists those of every note and item.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `comment.side-view` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `all` | `boolean` | No | Of every note and item |
| `path` | `string (<= 1100)` | No | Which note; the open one without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {},
  "output": {
    "shown": "here"
  }
}
```

### Comment on the selection or the note (`comment.open-new`)

Opens the box: on what is selected, else on the whole note. Nothing is written yet.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `comment.write` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `on` | `string (<= 400)` | No | A whole note or an item; without it, what is selected now |
| `selection` | `key(selection)` | No | A kept passage selection to continue |
| `path` | `string (<= 1100)` | No | Which note; the open one without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `needs-key` | Register the note as the agent before opening comments. |
| `no-note` | Open a note first |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |

#### Example

```json
{
  "input": {
    "on": "file:k7m2q9xd4p"
  }
}
```

### Choose a block and comment on it (`comment.open-on-block`)

Lets the person choose one block or several in a row with keys or the pointer, then opens the box. Nothing is written yet.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `comment.write` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | No | Which note; the open one without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | Open a note first |

#### Example

```json
{
  "input": {},
  "output": {
    "shown": "here"
  }
}
```

### React to a comment (`comment.react`)

Likes or dislikes a comment. Each person has one reaction; null withdraws one’s own.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.react` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `comment` | `key(comment)` | Yes | Which comment |
| `reaction` | `enum: like \| dislike \| null` | Yes | Which reaction; null withdraws it |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |

#### Example

```json
{
  "input": {
    "comment": "comment:k7m2q9xd4p",
    "reaction": "like"
  }
}
```

### Reopen a thread (`comment.reopen`)

Lets a resolved thread go on.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.resolve` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | Yes | Which thread |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | Discussions on this item are read-only. |
| `deleted` | This item was deleted. You can still read the discussion. |
| `missing` | Item not found. |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |

#### Example

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### Reply (`comment.reply`)

Answers in a thread; a resolved one is open again. To answer nothing that you haven’t read, give the revision of comment.get back as expect.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.reply` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | Yes | Which thread |
| `after` | `key(comment)` | No | Which comment it answers; without it, the thread |
| `about` | `key(anchor)` | No | Which passage of the thread it speaks of; without it, the thread |
| `text` | `string (<= 20000)` | Yes | The words, in Markdown |
| `names` | `array<object> (<= 100)` | No | Who and what the words name, as it was picked; a pasted name is only text |
| `comment` | `key(comment)` | No | The key that it gets: sourceOf("comment", the key of the sending, or <request>/reply); made up without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `comment` | `key(comment)` | Yes | Which comment |

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | Discussions on this item are read-only. |
| `deleted` | This item was deleted. You can still read the discussion. |
| `empty` | Nothing is written yet |
| `missing` | Item not found. |
| `other-passage` | This thread doesn’t point at that passage |
| `other-thread` | That comment isn’t in this thread |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `taken` | Another comment stands under this key. Nothing was written, and your words are still here |

#### Example

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p",
    "text": "Confirmed against the latest sheet."
  }
}
```

### Resolve a thread (`comment.resolve`)

Resolve what you read. To include other threads on the same item, give each revision. Unseen replies keep their threads open.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.resolve` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | Yes | Which thread |
| `also` | `array<string> (<= 999)` | No | Other threads of this item to resolve together |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | Discussions on this item are read-only. |
| `deleted` | This item was deleted. You can still read the discussion. |
| `missing` | Item not found. |
| `not-allowed` | You cannot resolve these threads together. |
| `other-item` | Only threads on the same item can be resolved together. |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |

#### Example

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### Restore a comment (`comment.restore`)

Brings a deleted comment back to where it stood.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `comment` | `key(comment)` | Yes | Which comment |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `closed` | Discussions on this item are read-only. |
| `deleted` | This item was deleted. You can still read the discussion. |
| `missing` | Item not found. |
| `not-yours` | Only the author or the owner of the agent that wrote it can delete or restore this |
| `old-record` | Comments from older Orbit versions cannot be deleted or restored yet |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `unknown-author` | Comments without a known author cannot be deleted or restored yet |

#### Example

```json
{
  "input": {
    "comment": "comment:k7m2q9xd4p"
  }
}
```

### Restore a whole thread (`comment.restore-thread`)

Brings a deleted thread back with its replies.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.delete` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `thread` | `key(thread)` | Yes | Which thread |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |

#### Example

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### Expand or collapse the comments beside the text (`comment.toggle-margin`)

Only in this pane of this device; a comment that is being written stays open.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `comment.margin` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | Open a note first |

#### Example

```json
{
  "input": {},
  "output": {
    "shown": "here"
  }
}
```

### Change a comment (`comment.update`)

Replaces the words of one’s own comment; every earlier wording can still be read. Give the revision that you read back as expect. An agent changes only what it wrote itself and nobody has changed since.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `comment.edit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `comment` | `key(comment)` | Yes | Which comment |
| `text` | `string (<= 20000)` | Yes | The words, in Markdown |
| `names` | `array<object> (<= 100)` | No | Who and what the words name, as it was picked; a pasted name is only text |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed-by-person` | Somebody has changed the words of this comment, so an agent can’t change them any more |
| `empty` | Nothing is written yet |
| `not-yours` | Only its author, or the owner of the agent that wrote it, can change this |
| `old-record` | Comments from older Orbit versions can’t be changed; you can reply |
| `private` | Orbit can’t confirm who can see this discussion on this note. Notes in a private folder or ignored by Git stay private. Nothing was sent. Your draft stays on this device. |
| `unknown-author` | Comments without a known author can’t be changed; you can reply |

#### Example

```json
{
  "input": {
    "comment": "comment:k7m2q9xd4p",
    "text": "Check the fee table before Thursday."
  }
}
```

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `comment.agent-read` | Let an agent read threads | `comment.get`, `comment.list` | Gives the passages, as they were read when they were commented on and as they stand now, and every comment with its author, what it answers, which passage it speaks of and its revision. A comment that can’t be read says why and never looks empty. Lists threads by note or item, state, who took part and words, those with the latest comment first; deleted ones are left out. Each comes with its first and last comment and its revision; read it whole with comment.get. |
