# Message board (`message`)

English | [简体中文](message.zh-CN.md) | [Reference index](README.md)

What you and your agents write to each other.

| Property | Value |
| --- | --- |
| Module | `message` |
| Needs | [`detail`](detail.md), [`document`](document.md), [`editor`](editor.md), [`inbox`](inbox.md) |
| Availability | Can be switched off |
| Platforms | 21 all |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `message.create` | Write a message | — | `message.create` | — |
| `message.open` | Open the message board | — | `message.open` | — |

## Operations

### Ask people to reply (`message.ask-people`)

Name the people whose reply you wait for on a message.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `message.ask-people` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |
| `people` | `array<string (<= 80)> (<= 50)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |
| `waiting` | `array<string (<= 80)> (<= 50)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This message can’t be found |
| `nobody` | No recipient is chosen yet |
| `not-here` | This recipient isn’t in this workspace |
| `not-yours` | Only its author withdraws a message, or the person whose agent wrote it; messages of earlier versions can only be read |
| `team-only` | This is only available in a team workspace |

### Confirm as co-sender (`message.confirm-co-sender`)

A person or agent listed as a co-sender confirms (or declines) joining as sender for themselves.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `message.co-senders` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |
| `confirm` | `boolean` | No | Whether to confirm; true without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |
| `sender` | `string (<= 180)` | Yes | — |
| `confirmed` | `boolean` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This message can’t be found |
| `not-invited` | You are not listed as a co-sender on this message |
| `team-only` | This is only available in a team workspace |

### Write a message (`message.create`)

Write to people or agents, or let an agent notify with a notice, remind, or tell the person and other agents. It stands in the Inbox until read and stays on the message board afterwards; an agent wakes only when a person explicitly picks it and sends, and a message written by an agent never wakes another agent.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `message.write` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `to` | `array<union (4)> (<= 1000)` | No | Whom it is for; without it an agent writes to its person |
| `title` | `string (<= 120)` | No | A title, if it needs one |
| `text` | `string (<= 20000)` | Yes | The words, in Markdown |
| `about` | `array<string> (<= 20)` | No | The notes, tasks and decisions it is about |
| `notes` | `array<string (<= 1000)> (<= 20)` | No | The notes it is about, by their path in the vault |
| `days` | `integer (1..90)` | No | For how many days it stands on the board; 30 without it |
| `names` | `array<object> (<= 100)` | No | Who and what the words name, as it was picked; a pasted name is only text |
| `with` | `array<object> (<= 100)` | No | Up to 9 co-senders (team only); each appears as a sender only after confirming for themselves |
| `askReply` | `array<string (<= 80)> (<= 50)` | No | People whose reply you wait for (team only) |
| `sending` | `string (<= 200)` | No | The key of the sending; one key makes one message, also when it is tried again on another device |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |
| `was` | `enum: posted \| already` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Nothing is written yet |
| `no-item` | A note or item that the message names can’t be found |
| `nobody` | No recipient is chosen yet |
| `not-here` | This recipient isn’t in this workspace |
| `private` | The message names something private, so it can’t go on the message board |
| `taken` | This sending already made a message with other content; nothing was written |
| `team-only` | This is only available in a team workspace |
| `too-many` | A message goes to 50 recipients at most |
| `too-many-senders` | Up to 9 co-senders can join (10 senders in all) |

#### Example

```json
{
  "input": {
    "title": "Anchors checked",
    "text": "All 214 links in the harbour guide lead somewhere again.",
    "notes": [
      "Docs/Harbour guide.md"
    ]
  }
}
```

### Post a message from Orbit (`message.create-from-orbit`)

Called by other modules: one matter is posted once, however many devices notice it. It is shown as Orbit, with the device that noticed it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `message.from-orbit` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `matter` | `string (<= 120)` | Yes | The key of the matter, which every device computes alike, such as lifecycle/2026-12-29/7f3k |
| `to` | `array<union (4)> (<= 50)` | No | Whom it is for; without it, the person of this device |
| `title` | `string (<= 120)` | No | A title, if it needs one |
| `text` | `string (<= 20000)` | Yes | The words, in Markdown |
| `about` | `array<string> (<= 20)` | No | The notes, tasks and decisions it is about |
| `notes` | `array<string (<= 1000)> (<= 20)` | No | The notes it is about, by their path in the vault |
| `days` | `integer (1..90)` | No | For how many days it stands on the board; 30 without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |
| `was` | `enum: posted \| already` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Nothing is written yet |
| `no-item` | A note or item that the message names can’t be found |
| `orbit-only` | Only Orbit itself posts this way |
| `private` | The message names something private, so it can’t go on the message board |

### End waiting for reply (`message.end-waiting`)

The sender ends waiting on one person or everyone, or an asked person marks that they replied.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `message.ask-people` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |
| `person` | `string (<= 80)` | No | — |
| `as` | `enum: replied \| ended` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |
| `ended` | `array<string (<= 80)> (<= 50)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This message can’t be found |
| `not-waiting` | This message is not waiting for a reply from this person |
| `not-yours` | Only its author withdraws a message, or the person whose agent wrote it; messages of earlier versions can only be read |
| `team-only` | This is only available in a team workspace |

### Read a message (`message.get`)

Gives a message whole, with the present name of every note and item it is about.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `message.with-context` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `object` | Yes | — |
| `text` | `string (<= 20000)` | Yes | — |
| `about` | `array<object> (<= 200)` | Yes | — |
| `coSenders` | `array<object> (<= 9)` | Yes | — |
| `gotIt` | `array<object> (<= 50)` | Yes | — |
| `waitingPeople` | `array<object> (<= 50)` | Yes | — |
| `waitingAgents` | `array<object> (<= 100)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This message can’t be found |

### Got it (`message.got-it`)

Tell the sender with one click that you have taken note; your own read mark stays private.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space |
| Feature | `message.got-it` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |
| `was` | `enum: noted \| already` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This message can’t be found |
| `team-only` | This is only available in a team workspace |

### Import from an older store: Messages (`message.import-messages`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `message.old-messages` |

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

### Import into this personal vault: Messages (`message.import-messages-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `message.old-messages` |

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

### List messages (`message.list`)

Lists messages, the newest first. An agent gets those to it and from it; it marks them as read with inbox.update.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `message.agent-reads` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `of` | `enum: to-me \| to-my-agents \| from-me` | No | Which ones; all without it |
| `words` | `string (<= 200)` | No | Words in title and text |
| `about` | `string (<= 400)` | No | About which note or item |
| `note` | `string (<= 1000)` | No | About which note, by path or key |
| `unread` | `boolean` | No | Only those not read yet |
| `waiting` | `boolean` | No | Only those still waiting for an answer |
| `since` | `date-time` | No | Written since |
| `past` | `boolean` | No | Also those that no longer stand on the board |
| `oldest` | `boolean` | No | The oldest first |
| `after` | `key(message)` | No | Go on after this one |
| `most` | `integer (1..100)` | No | At most how many; 20 without it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `messages` | `array<object> (<= 100)` | Yes | — |
| `all` | `integer (0..10000000)` | Yes | — |
| `unread` | `integer (0..10000000)` | Yes | — |
| `more` | `key(message) \| null` | Yes | Which message |

#### Refusals

| Code | Meaning |
| --- | --- |
| `stale` | This page cursor is no longer in the list; start again from the beginning |

#### Example

```json
{
  "input": {
    "of": "to-me",
    "unread": true
  }
}
```

### Open the message board (`message.open`)

Opens the message board; one message opens with detail.open.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `message.board` |

#### Input

No input.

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

### Remember whom an unsent message is for (`message.set-draft`)

Called by the dialog itself and kept on this device; without values the entry is emptied.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `message.write` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `draft` | `string (<= 240)` | Yes | Key of the draft |
| `values` | `object` | No | What is chosen in the dialog |

#### Answer

No output.

### Withdraw (`message.withdraw`)

Takes a message off the board on all devices; its words stay in the files of the log and in Git’s history.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `message.withdraw` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `message` | `key(message)` | Yes | Which message |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-yours` | Only its author withdraws a message, or the person whose agent wrote it; messages of earlier versions can only be read |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `message.with-context` | A message and what it is about | `message.get` | Gives a message whole, with the present name of every note and item it is about. |
