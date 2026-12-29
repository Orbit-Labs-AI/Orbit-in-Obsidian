# Embedded items (`embed`)

English | [简体中文](embed.zh-CN.md) | [Reference index](README.md)

Lets tasks, decisions and threads stand in the text of a note, with their title and state always up to date.

| Property | Value |
| --- | --- |
| Module | `embed` |
| Needs | [`detail`](detail.md), [`docmodel`](docmodel.md) |
| Availability | Can be switched off |
| Platforms | 9 all, 2 different ([details](platforms.md)) |

## Operations

### Get what to write for an item (`embed.get`)

Gives the Markdown that puts an item into a note. A reader without Orbit sees its title.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `embed.read` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | Yes | Which one, such as task:it12bhwxblp5xmmv |
| `as` | `enum: link \| card \| block` | No | How it stands there |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | Yes | Which one, such as task:it12bhwxblp5xmmv |
| `title` | `string (<= 1000)` | Yes | Its present title; empty if it can't be seen |
| `state` | `string (<= 200) \| null` | Yes | Its present state |
| `says` | `string (<= 2000) \| null` | Yes | One sentence, such as who has it and when it is due |
| `is` | `enum: here \| deleted \| on-its-way \| unknown` | Yes | — |
| `markdown` | `string (<= 8192)` | Yes | Copy it into the note; a card and a live block need a line of their own |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-block` | This kind of item has no live block. |

#### Example

```json
{
  "input": {
    "item": "task:it12bhwxblp5xmmv",
    "as": "card"
  }
}
```

### List the items in a note (`embed.list`)

Lists the tasks, decisions, threads and other items that a note names, each with its present title and state, so that none has to be looked up by itself.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `embed.read` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `at` | `string (<= 2000)` | No | The block in which the item stands, as embed.list or docmodel.get gave it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `since` | `string (<= 40)` | Yes | The version of the note that was read |
| `items` | `array<object> (<= 500)` | Yes | — |
| `left` | `integer (0..1000000)` | Yes | How many aren't listed |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | There is no such note. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md"
  }
}
```
