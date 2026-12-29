# Comments (`comment`)

English | [简体中文](comment.zh-CN.md) | [Reference index](README.md)

Keeps threads on a note, block, passage or several notes.

| Property | Value |
| --- | --- |
| Module | `comment` |
| Needs | [`identity`](identity.md), [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 24 all, 2 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `comment.create-on-block` | Comment on a paragraph, table or picture | — | — | — |
| `comment.open` | Open comments in the sidebar | — | — | — |
| `comment.open-new` | Comment on the selection or the note | `Mod+Shift+M` | `comment.open-new` | A note is open |
| `comment.toggle-margin` | Show or hide comments beside the text | — | — | — |

## Settings

### Auto-collapse margin comments (`comment.auto-collapse-margin`)

A small mark stays and opens them at a press.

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

### Show comments in the margin (`comment.show-in-margin`)

The sidebar always has all comments.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `true` | Comments stand beside the text. |
| `false` | Comments stand only in the sidebar. |

### Show resolved threads too (`comment.show-resolved`)

Marks in the text and the margin include threads that are resolved.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | Resolved threads are shown in the text and beside it. |
| `false` | Resolved threads are left out of the text and the margin. |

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
| `no-passage` | The passage that was chosen isn’t on this device any more; choose it again |
| `other-note` | All passages of a thread stand in one note |
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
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
| `empty` | Nothing is written yet |
| `no-passage` | The passage that was chosen isn’t on this device any more; choose it again |
| `other-note` | All passages of a thread stand in one note |
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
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
| `not-yours` | Only the author or the owner of the agent that wrote it can delete or restore this |
| `old-record` | Comments from older Orbit versions cannot be deleted or restored yet |
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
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
| `not-yours` | Only the author or the owner of the agent that wrote it can delete or restore this |
| `old-record` | Comments from older Orbit versions cannot be deleted or restored yet |
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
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

### Release an unused selection (`comment.forget-selection`)

Remove a selection on this device only if no draft uses it.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `comment.drafts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `selection` | `key(selection)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `person-only` | Only a person chooses in the window |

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

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `other-thread` | That comment isn’t in this thread |

#### Example

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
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

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `needs-key` | Register the note as the agent before opening comments. |
| `no-note` | Open a note first |
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |

#### Example

```json
{
  "input": {
    "on": "file:k7m2q9xd4p"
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
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |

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
| `empty` | Nothing is written yet |
| `other-passage` | This thread doesn’t point at that passage |
| `other-thread` | That comment isn’t in this thread |
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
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

Closes a thread as you read it; a reply that you hadn’t seen opens it again.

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
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |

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
| `not-yours` | Only the author or the owner of the agent that wrote it can delete or restore this |
| `old-record` | Comments from older Orbit versions cannot be deleted or restored yet |
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |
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
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |

#### Example

```json
{
  "input": {
    "thread": "thread:k7m2q9xd4p"
  }
}
```

### Remember the passages that were chosen (`comment.set-selection`)

Called by Orbit itself; stays on this device, so that a draft still points at the words that were read after a restart.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `comment.drafts` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `selection` | `key(selection)` | No | — |
| `file` | `key(file)` | Yes | — |
| `reads` | `array<object> (<= 20)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `selection` | `key(selection)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-passage` | The passage that was chosen isn’t on this device any more; choose it again |
| `other-note` | All passages of a thread stand in one note |
| `person-only` | Only a person chooses in the window |
| `private` | Orbit can’t confirm who can see this discussion. Check the note and its sharing settings, then try again. |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `comment.agent-read` | Let an agent read threads | `comment.get`, `comment.list` | Gives the passages, as they were read when they were commented on and as they stand now, and every comment with its author, what it answers, which passage it speaks of and its revision. A comment that can’t be read says why and never looks empty. Lists threads by note or item, state, who took part and words, those with the latest comment first; deleted ones are left out. Each comes with its first and last comment and its revision; read it whole with comment.get. |
