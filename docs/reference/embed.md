# Embedded items (`embed`)

English | [简体中文](embed.zh-CN.md) | [Reference index](README.md)

Lets tasks, decisions, and threads appear directly in a note, with their title and state kept up to date.

| Property | Value |
| --- | --- |
| Module | `embed` |
| Needs | [`detail`](detail.md), [`docmodel`](docmodel.md) |
| Availability | Can be switched off |
| Platforms | 9 all, 2 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `embed.open-here` | Open the item at the cursor | — | `embed.open-here` | A note is open |
| `embed.open-picker` | Insert a task, decision or thread… | — | `embed.open-picker` | A note is open |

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

### List the notes that name an item (`embed.list-places`)

Lists the notes that name an item, each with its line. Look here before an item is archived or deleted.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `embed.places` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `item` | `string (<= 400)` | Yes | Which one, such as task:it12bhwxblp5xmmv |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `places` | `array<object> (<= 500)` | Yes | — |
| `left` | `integer (0..1000000)` | Yes | How many aren't listed |

#### Example

```json
{
  "input": {
    "item": "decision:d2m9qa1x7k3p"
  }
}
```

### Open the item at the cursor (`embed.open-here`)

Opens the task, decision or thread at the cursor without a mouse.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `embed.act` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | No | Which note |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-item` | There is no item at the cursor. |

### Insert a task, decision or thread… (`embed.open-picker`)

Chooses an item at the cursor and writes it as a link.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `embed.insert` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | No | Which note |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-cursor` | Place the cursor in an open editable note first. |
| `no-item` | This item cannot be inserted into this note. |

### Change how an item stands in a note (`embed.update`)

Turns an item in a note into a link, a card or a live block. Nothing else in the note changes, and one undo reverts it.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `embed.form` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `since` | `string (<= 40)` | No | The version of the note that was read |
| `at` | `string (<= 2000)` | Yes | The block in which the item stands, as embed.list or docmodel.get gave it |
| `item` | `string (<= 400)` | Yes | Which one, such as task:it12bhwxblp5xmmv |
| `as` | `enum: link \| card \| block` | Yes | How it stands there |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `since` | `string (<= 40)` | Yes | The version of the note that was read |
| `at` | `string (<= 2000)` | Yes | The block in which the item stands, as embed.list or docmodel.get gave it |

#### Refusals

| Code | Meaning |
| --- | --- |
| `moved` | The item no longer stands there. Nothing was changed. |
| `no-block` | This kind of item has no live block. |
| `no-note` | There is no such note. |
| `not-alone` | It stands in a sentence, a heading or a table, where it can only be a link. |

#### Example

```json
{
  "input": {
    "file": "Projects/Delta.md",
    "at": "/k3f9x2ab",
    "item": "task:it12bhwxblp5xmmv",
    "as": "card"
  }
}
```

### Bring the titles of items up to date (`embed.update-titles`)

After items were renamed, puts their present titles in place of the old ones in a note, for readers without Orbit. Words of your own stay.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `embed.titles` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `changed` | `integer (0..10000)` | Yes | How many were changed |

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

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `embed.act` | Act on an item in the text | `embed.open-here` | Opens the task, decision or thread at the cursor without a mouse. |
| `embed.form` | Change how an item is shown | `embed.update` | Turns an item in a note into a link, a card or a live block. Nothing else in the note changes, and one undo reverts it. |
| `embed.insert` | Put an item into a note | `embed.open-picker` | Chooses an item at the cursor and writes it as a link. |
| `embed.places` | Where an item stands | `embed.list-places` | Lists the notes that name an item, each with its line. Look here before an item is archived or deleted. |
| `embed.read` | Items of a note for an agent | `embed.get`, `embed.list` | Gives the Markdown that puts an item into a note. A reader without Orbit sees its title. Lists the tasks, decisions, threads and other items that a note names, each with its present title and state, so that none has to be looked up by itself. |
| `embed.titles` | Bring titles up to date | `embed.update-titles` | After items were renamed, puts their present titles in place of the old ones in a note, for readers without Orbit. Words of your own stay. |
