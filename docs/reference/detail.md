# Details (`detail`)

English | [简体中文](detail.zh-CN.md) | [Reference index](README.md)

Opens any item in one dialog, the same from everywhere.

| Property | Value |
| --- | --- |
| Module | `detail` |
| Needs | [`editor`](editor.md) |
| Availability | Can be switched off |
| Platforms | 13 not stated |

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
| `among` | `array<string (<= 400)> (<= 401)` | No | Its neighbours in the list it was opened from, in that order, for previous and next |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: dialog \| offered` | Yes | — |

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

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `detail.link` | A link to a place in an item | `detail.copy-link` | Returns a link to the item and puts it in the clipboard for a person; with a place it opens there. |
