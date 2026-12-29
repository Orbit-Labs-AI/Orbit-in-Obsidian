# Comments (`comment`)

English | [简体中文](comment.zh-CN.md) | [Reference index](README.md)

Keeps threads on a note, block, passage or several notes.

| Property | Value |
| --- | --- |
| Module | `comment` |
| Needs | [`identity`](identity.md), [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 23 all, 2 different ([details](platforms.md)) |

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
| Rights | Person, or agent after confirmation |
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
| Rights | Person, or agent after confirmation |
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
| Rights | Person, or agent after confirmation |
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
| Rights | Person, or agent after confirmation |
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
