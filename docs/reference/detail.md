# Details (`detail`)

English | [简体中文](detail.zh-CN.md) | [Reference index](README.md)

Opens any item in one dialog, the same from everywhere.

| Property | Value |
| --- | --- |
| Module | `detail` |
| Needs | [`editor`](editor.md) |
| Availability | Can be switched off |
| Platforms | 11 all, 2 different ([details](platforms.md)) |

## Settings

### How notes open from items (`detail.open-notes`)

Sets which tab opens a note when clicked from a task, comment, or notification on this device. Holding Ctrl or ⌘ always opens the note in a new tab.

| Property | Value |
| --- | --- |
| Normal | `known` (The tab that shows it) |
| Type and limits | `known` (The tab that shows it), `current` (The current tab), `new` (A new tab) |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `known` (The tab that shows it) | On this device, a note opened from an item or a message uses the tab that shows it already. |
| `current` (The current tab) | On this device, a note opened from an item or a message uses the current tab. |
| `new` (A new tab) | On this device, a note opened from an item or a message uses a new tab. |

## Operations

### Copy link (`detail.copy-link`)

Returns a link to the item and puts it in the clipboard for a person; with a place it opens there.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `clipboard` |
| Feature | `detail.link` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | Yes | Which one, such as task:it12bhwxblp5xmmv |
| `at` | `string (<= 400)` | No | Where in it: a part, or one thing in a part, such as comments or comments/comment:7f3k |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `link` | `string (<= 100000)` | Yes | The link to the item |

### Throw away a new item that isn’t created yet (`detail.drop-blank`)

Takes an empty page off this device.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `detail.new` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `blank` | `key(blank)` | Yes | Which empty page |

#### Answer

No output.

### Keep a new item that isn’t created yet (`detail.keep-blank`)

Remembers on this device what has been filled in on an empty page.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `detail.new` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `blank` | `key(blank)` | Yes | Which empty page |
| `by` | `string (<= 200)` | Yes | The operation that creates it |
| `values` | `json` | Yes | What has been filled in |
| `sent` | `boolean` | Yes | Create has been pressed |

#### Answer

No output.

### List the changes of an item (`detail.list-changes`)

Who changed which field from what to what, when, and the reason that was given; the latest first.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `detail.item` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | Yes | Which one, such as task:it12bhwxblp5xmmv |
| `act` | `string (<= 80)` | No | Only this change |
| `after` | `string (<= 200)` | No | more of the answer before |
| `limit` | `integer (1..100)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `changes` | `array<object> (<= 100)` | Yes | — |
| `more` | `string (<= 200) \| null` | Yes | — |
| `partial` | `boolean` | Yes | Some history is unavailable |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This item can't be found |

#### Example

```json
{
  "input": {
    "item": "task:it12bhwxblp5xmmv",
    "limit": 10
  }
}
```

### Open an item (`detail.open`)

Shows an item in the dialog, at the place that is named. While the person looks at something else it is only offered, and he opens it himself.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `detail.item` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | Yes | Which one, such as task:it12bhwxblp5xmmv |
| `at` | `string (<= 400)` | No | Where in it: a part, or one thing in a part, such as comments or comments/comment:7f3k |
| `beside` | `boolean` | No | In a second dialog beside the one that is open; without room it opens in its place, with the way back |
| `among` | `array<string (<= 400)> (<= 401)` | No | Its neighbours in the list it was opened from, in that order, for previous and next |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: dialog \| side \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-view` | No module that shows it is on |

#### Example

```json
{
  "input": {
    "item": "task:it12bhwxblp5xmmv",
    "at": "subtasks"
  },
  "output": {
    "shown": "dialog"
  }
}
```

### Open an empty page (`detail.open-new`)

Shows the empty page of a new item. Nothing is written before the person creates it.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `detail.new` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `by` | `string (<= 200)` | Yes | The operation that creates it, such as task.create |
| `with` | `json` | No | What is known already, as in the input of that operation; only what the empty page shows |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: dialog \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-page` | No page belongs to this operation |
| `no-place` | The empty page has no place for this |

#### Example

```json
{
  "input": {
    "by": "task.create",
    "with": {
      "title": "Order the labels"
    }
  },
  "output": {
    "shown": "dialog"
  }
}
```

### Show a place in a note (`detail.open-note`)

Opens a note, unfolds and marks the place, also when its words have moved. When it is gone, that is said and doesn't count as seen.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `detail.place` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | The lasting key of the note |
| `line` | `integer (0..10000000)` | No | Its line, counted from 0 |
| `block` | `string (<= 100)` | No | The ID of its block, without ^ |
| `words` | `string (<= 2000)` | No | What stood there; by it the place is found when the line is another one |
| `beside` | `boolean` | No | Always in a new tab |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: place \| note \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | This note isn't on this device |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `detail.link` | A link to a place in an item | `detail.copy-link` | Returns a link to the item and puts it in the clipboard for a person; with a place it opens there. |
| `detail.place` | Jump to the exact place | `detail.open-note` | Opens a note, unfolds and marks the place, also when its words have moved. When it is gone, that is said and doesn't count as seen. |
