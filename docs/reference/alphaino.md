# AlphainO (`alphaino`)

English | [简体中文](alphaino.zh-CN.md) | [Reference index](README.md)

The agent that lives in Orbit: reads what the question is about and writes the answer through the chosen model.

| Property | Value |
| --- | --- |
| Module | `alphaino` |
| Needs | [`context`](context.md), [`logs`](logs.md), [`model`](model.md), [`ops`](ops.md) |
| Availability | Can be switched off |
| Platforms | 12 all, 2 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `alphaino.open` | Open AlphainO | — | `alphaino.open` | — |
| `alphaino.open-new` | Ask AlphainO about this | — | `alphaino.open-new` | A note is open |

## Settings

### Answer length (`alphaino.answer-length`)

Sets the default length for AlphainO's responses (As needed, Short, or Thorough). Explicit length instructions inside a question always take priority.

| Property | Value |
| --- | --- |
| Normal | `as-needed` (As needed) |
| Type and limits | `as-needed` (As needed), `short` (Short), `thorough` (Thorough) |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `as-needed` (As needed) | AlphainO answers as long as the question needs. |
| `short` (Short) | AlphainO answers briefly. |
| `thorough` (Thorough) | AlphainO answers thoroughly. |

### Enter key sends message (`alphaino.enter-sends`)

When enabled, Enter sends and Shift with Enter starts a new line; otherwise use Mod with Enter to send, and on a touch keyboard Enter always starts a new line.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `true` | On this device, Enter in a chat sends the message. |
| `false` | On this device, Enter in a chat starts a new line. |

### Instructions for AlphainO (`alphaino.instructions`)

Specify how AlphainO should respond, including the language and the order of information. These instructions apply only to private chats and are never sent to shared chats.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 4000)` |
| Who may set it | Person (all devices) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `""` | AlphainO has no instructions to read before it answers me. |
| Text | Before it answers me, AlphainO reads my instructions. |

## Operations

### Write an answer into a chat (`alphaino.add-answer`)

Writes the answer to a request, once; the request says which chat and question. Only the run that works on it may do so.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `alphaino.live-answer` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | Which request |
| `words` | `string (<= 1000000)` | Yes | The words, in Markdown |
| `whole` | `boolean` | Yes | Whether it was finished |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `turn` | `key(turn)` | Yes | — |
| `already` | `boolean` | Yes | It stood there before |

#### Refusals

| Code | Meaning |
| --- | --- |
| `deleted` | This chat was deleted, so nothing was written; your words are still here |
| `empty` | Nothing is written yet |
| `not-yours` | Only the run that works on this request may write its answer |
| `over` | The request was withdrawn or its time has passed |
| `secret` | This reply may contain a key or sign-in credential. It was not added to the team chat. |

### Clear attachments and choices for the next question (`alphaino.clear-next`)

Clear what this sending used on this device, without clearing anything added since.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `alphaino.attach` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `chat` | `string (<= 80)` | Yes | Which chat, or new |
| `after` | `string (<= 80) \| null` | No | Undo only this change |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `back` | `object` | Yes | — |

### Write a question into a chat (`alphaino.create-question`)

Omit chat to start a conversation. Questions are private unless the member supplies a share key for a team chat. This operation does not call an agent.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `alphaino.chat` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `share` | `string (<= 240)` | No | Share this new question and its reply with the team. Reuse the same sending key for a retry. |
| `turn` | `key(turn)` | No | The key that the question gets, made from the key of the sending; made up without it |
| `chat` | `key(chat)` | No | Which chat |
| `words` | `string (<= 1000000)` | Yes | The words, in Markdown |
| `names` | `array<object> (<= 10000)` | No | — |
| `about` | `array<object> (<= 1000)` | No | — |
| `files` | `array<object> (<= 20)` | No | Files brought in from outside the vault |
| `model` | `string (<= 400)` | No | Which model, such as anthropic/claude-opus-5-6 |
| `thinking` | `string (<= 80)` | No | Thinking level, one that this model offers |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | Yes | — |
| `turn` | `key(turn)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `audience` | Only the member who started a team chat can send text to it. Keep private context, attachments and credentials out of team chats. |
| `deleted` | This chat was deleted, so nothing was written; your words are still here |
| `empty` | Nothing is written yet |
| `taken` | Something else stands under this key. Nothing was written, and your words are still here |

#### Example

```json
{
  "input": {
    "words": "What does this note leave open?"
  }
}
```

### Delete a chat (`alphaino.delete-chat`)

Hides a chat on all your devices, and it can be restored; its words stay in the files of your records.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `alphaino.chat-list` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | Yes | Which chat |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `at-work` | AlphainO is still working in this chat; stop it first |

#### Example

```json
{
  "input": {
    "chat": "chat:k7m2q9xd4p"
  }
}
```

### Read a chat (`alphaino.get-chat`)

Gives the newest entries that fit, in reading order; left says how many are older.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `alphaino.chat` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | Yes | Which chat |
| `before` | `key(turn)` | No | Only what stands before this one |
| `budget` | `integer (200..1000000)` | No | Characters at most, 12,000 unless said otherwise |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `title` | `string (<= 200)` | Yes | The title of the chat |
| `about` | `array<object> (<= 1000) \| null` | Yes | — |
| `model` | `string (<= 400) \| null` | Yes | Which model, such as anthropic/claude-opus-5-6 |
| `thinking` | `string (<= 80) \| null` | Yes | Thinking level, one that this model offers |
| `turns` | `array<object> (<= 10000)` | Yes | — |
| `left` | `integer (0..1000000)` | Yes | — |

#### Example

```json
{
  "input": {
    "chat": "chat:k7m2q9xd4p"
  }
}
```

### See what an answer rests on (`alphaino.get-sources`)

Lists what was read for an answer and whether it has changed since. A source that you may not see now comes without title and place.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `alphaino.answer-sources` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | Which request |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sources` | `array<object> (<= 1000)` | Yes | — |
| `left` | `integer (0..1000000)` | Yes | — |
| `earlier` | `integer (0..1000000)` | Yes | — |

#### Example

```json
{
  "input": {
    "request": "request:k7m2q9xd4p"
  }
}
```

### Record what was read (`alphaino.keep-reading`)

Recorded only by Orbit itself, before the answer is written: the sources that went to the model, with their versions.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `alphaino.answer-sources` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | Which request |
| `sources` | `array<object> (<= 1000)` | Yes | — |
| `left` | `integer (0..1000000)` | Yes | — |
| `earlier` | `integer (0..1000000)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-allowed` | Only Orbit itself records this |

### List chats (`alphaino.list-chats`)

By their last question or answer, found by letters of the title. Words inside a chat are found by the search.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `alphaino.chat-list` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `words` | `string (<= 200)` | No | Letters of the title |
| `limit` | `integer (1..200)` | No | How many at most |
| `after` | `string (<= 400)` | No | next of the answer before |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `chats` | `array<object> (<= 200)` | Yes | — |
| `next` | `string (<= 400) \| null` | Yes | — |

#### Example

```json
{
  "input": {
    "words": "harbour"
  }
}
```

### Open AlphainO (`alphaino.open`)

Opens a chat beside the notes, at one of its entries if wanted; without a name it is the last one. Writes nothing.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `alphaino.chat` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | No | Which chat |
| `turn` | `key(turn)` | No | Which question or answer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "chat": "chat:k7m2q9xd4p"
  }
}
```

### Ask AlphainO about this (`alphaino.open-new`)

Opens a new chat on what is selected, else on the note, or on what is given, with a question already written if wanted. The question only stands in the field: the person reads and sends it, and a draft that is there stays before it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `alphaino.chat` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | No | Which note |
| `about` | `array<object> (<= 1000)` | No | — |
| `words` | `string (<= 20000)` | No | The question as it is written, for the person to send |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "path": "Projects/Delta.md"
  }
}
```

### Restore a chat (`alphaino.restore-chat`)

Brings a deleted chat back with its questions and answers.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `alphaino.chat-list` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | Yes | Which chat |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `not-deleted` | This chat is not deleted |

#### Example

```json
{
  "input": {
    "chat": "chat:k7m2q9xd4p"
  }
}
```

### Send a question to the model (`alphaino.send-question`)

Called only by the run that works on a request: hands the confirmed question and what is read for it to the chosen model, once for each run.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `workers` |
| Feature | `alphaino.program` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `request` | `key(request)` | Yes | — |
| `run` | `key(run)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `over` | The request was withdrawn or its time has passed |

### Keep what goes along (`alphaino.set-next`)

Keeps on this device the passages and files of the next question, and the model chosen for a new chat.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `alphaino.attach` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `chat` | `string (<= 80)` | Yes | Which chat, or new |
| `about` | `array<object> (<= 1000)` | Yes | — |
| `files` | `array<object> (<= 20)` | Yes | Files brought in from outside the vault |
| `model` | `string (<= 400) \| null` | No | Which model, such as anthropic/claude-opus-5-6 |
| `thinking` | `string (<= 80) \| null` | No | Thinking level, one that this model offers |
| `after` | `string (<= 80) \| null` | No | Undo only this change |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `back` | `object` | Yes | — |

### Take back all changes of one answer (`alphaino.undo-run`)

Takes back, the latest first, each change that still stands as the agent left it, and says what stayed and why. With again it brings back what was taken back.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation |
| Feature | `alphaino.undo-run` |

#### Input

`object`

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `back` | `integer (0..10000)` | Yes | — |
| `stayed` | `array<object> (<= 10000)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-plan` | These changes aren’t on this device |

#### Example

```json
{
  "input": {
    "request": "request:k7m2q9xd4p"
  }
}
```

### Change the title or model of a chat (`alphaino.update-chat`)

Changes the title, or the model and thinking level of its next questions; null means as this device is set. Answers that stand there stay as they are.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `alphaino.model-choice` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `chat` | `key(chat)` | Yes | Which chat |
| `title` | `string (<= 200)` | No | The title of the chat |
| `model` | `string (<= 400) \| null` | No | Which model, such as anthropic/claude-opus-5-6 |
| `thinking` | `string (<= 80) \| null` | No | Thinking level, one that this model offers |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | A title needs at least one letter |

#### Example

```json
{
  "input": {
    "chat": "chat:k7m2q9xd4p",
    "title": "Tides of the harbour"
  }
}
```
