# Templates (`template`)

English | [简体中文](template.zh-CN.md) | [Reference index](README.md)

Makes notes or parts of notes from templates, asks for the blanks first, makes the tasks along with them, and takes everything back in one step.

| Property | Value |
| --- | --- |
| Module | `template` |
| Needs | [`docmodel`](docmodel.md) |
| Availability | Can be switched off |
| Platforms | 13 all |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `template.insert-here` | Insert a template… | — | `template.open` | A note is open |
| `template.new-note` | New note from a template… | — | `template.open` | — |
| `template.save-note` | Save this note as a template… | — | `template.open` | A note is open |

## Settings

### Template folder (`template.folder`)

Every note in this folder can be used as a template, falling back to the folder set in Obsidian or Templater when left blank.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 1000)` |
| Who may set it | Team (maintainers) |
| Level | Main |

| Value | Sentence |
| --- | --- |
| `""` | Templates are in the folder that Obsidian or Templater uses. |
| Text | Templates are in the folder you chose. |

### Templates of folders (`template.for-folders`)

When you create an empty note in a folder, Orbit opens its template for you to preview and insert. Enter both paths from the vault root.

| Property | Value |
| --- | --- |
| Normal | `{}` |
| Type and limits | Folder and template paths (up to 200 pairs) |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `{}` | Default templates apply to no folders. |
| 1 item | A default template applies to 1 folder. |
| Multiple items | Default templates apply to 3 folders. |

## Operations

### Make a template (`template.create`)

Saves a note as a template, or puts a ready-made one into the template folder. The note itself stays as it is.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files` |
| Feature | `template.save` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `from` | `object` | Yes | — |
| `name` | `string (<= 300)` | No | Name of the template |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `template` | `string (<= 1100)` | Yes | Which template: its name, such as Meeting notes, or its path in the vault |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | The note can't be written at this moment. |
| `exists` | A template of that name exists. |
| `no-note` | There is no such note. |
| `private` | This note is not known to be shared. Choose a private template folder. |

#### Example

```json
{
  "input": {
    "from": {
      "example": "meeting"
    }
  }
}
```

### New note from a template (`template.create-note`)

Makes a note from a template, and the tasks that the template names. After an interruption the same call goes on where it stopped and does nothing twice. template.undo takes all of it back in one step.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; allowed in note buttons; uses `files`, `template.host` |
| Feature | `template.note` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `template` | `string (<= 1100)` | Yes | Which template: its name, such as Meeting notes, or its path in the vault |
| `answers` | `record<string, string (<= 20000)>` | No | What goes into each blank, by its name |
| `title` | `string (<= 300)` | No | Title of the new note; as the template says unless given |
| `folder` | `string (<= 1100)` | No | Folder of the new note; as the template says unless given |
| `tasks` | `array<integer (1..1000000)> (<= 100)` | No | Make only the tasks of these lines; all unless given |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Where the new note is |
| `run` | `string (<= 80)` | Yes | Which use of a template |
| `version` | `string (<= 40)` | Yes | The version after writing |
| `saved` | `boolean` | Yes | Whether it is in the file; false: it is saved with the open note |
| `tasks` | `array<key(task)> (<= 100)` | Yes | The tasks that were made |
| `left` | `array<object> (<= 200)` | Yes | Parts that were left alone and don't go into the note |

#### Refusals

| Code | Meaning |
| --- | --- |
| `blanks` | A blank that has to be filled in is empty. |
| `busy` | The note can't be written at this moment. |
| `exists` | A note of that name exists. |
| `no-template` | There is no such template. |
| `private` | The template or an included note is not shared. Choose a private note and deselect team tasks. |
| `several` | Several templates have this name; give the path. |
| `tasks` | The note is there, but its tasks weren't made. Trying again only adds the tasks. |
| `title` | The new note needs a title. |

#### Example

```json
{
  "input": {
    "template": "Meeting notes",
    "title": "Harbour survey",
    "folder": "Meetings",
    "answers": {
      "Topic": "Harbour survey"
    }
  }
}
```

### Look at a template (`template.get`)

Says what a template asks for, which tasks it makes and which parts are left alone. With answers it also gives the whole text that would be written. Nothing is written.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files`, `template.host` |
| Feature | `template.questions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `template` | `string (<= 1100)` | Yes | Which template: its name, such as Meeting notes, or its path in the vault |
| `answers` | `record<string, string (<= 20000)>` | No | What goes into each blank, by its name |
| `title` | `string (<= 300)` | No | Title of the new note |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `template` | `string (<= 1100)` | Yes | Which template: its name, such as Meeting notes, or its path in the vault |
| `name` | `string (<= 300)` | Yes | — |
| `about` | `string (<= 1000)` | No | — |
| `version` | `string (<= 40)` | Yes | The version of the template |
| `folder` | `string (<= 1100)` | No | The folder in which new notes go |
| `title` | `string (<= 300)` | No | Title of the new note |
| `blanks` | `array<object> (<= 60)` | Yes | The blanks in their order |
| `tasks` | `array<object> (<= 100)` | Yes | — |
| `left` | `array<object> (<= 200)` | Yes | Parts that were left alone and don't go into the note |
| `text` | `string (<= 500000)` | No | The whole text, filled in |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-template` | There is no such template. |

#### Example

```json
{
  "input": {
    "template": "Meeting notes",
    "answers": {
      "Topic": "Harbour survey"
    }
  }
}
```

### Insert a template (`template.insert`)

Writes a template into a note, and makes the tasks that the template names. Of its properties only those are added that the note lacks. template.undo takes all of it back in one step.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files`, `template.host` |
| Feature | `template.insert` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `template` | `string (<= 1100)` | Yes | Which template: its name, such as Meeting notes, or its path in the vault |
| `file` | `string (<= 1100)` | Yes | The note: its path in the vault or its lasting key (file:…) |
| `since` | `string (<= 40)` | Yes | The version of the note that was read |
| `at` | `string (<= 2000)` | No | The block behind which it goes, as docmodel.get named it; the end of the note unless given |
| `answers` | `record<string, string (<= 20000)>` | No | What goes into each blank, by its name |
| `tasks` | `array<integer (1..1000000)> (<= 100)` | No | Make only the tasks of these lines; all unless given |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | The note that was written |
| `run` | `string (<= 80)` | Yes | Which use of a template |
| `version` | `string (<= 40)` | Yes | The version after writing |
| `saved` | `boolean` | Yes | Whether it is in the file; false: it is saved with the open note |
| `tasks` | `array<key(task)> (<= 100)` | Yes | The tasks that were made |
| `left` | `array<object> (<= 200)` | Yes | Parts that were left alone and don't go into the note |

#### Refusals

| Code | Meaning |
| --- | --- |
| `blanks` | A blank that has to be filled in is empty. |
| `busy` | The note can't be written at this moment. |
| `changed` | The note has changed since it was read. Nothing was written. |
| `no-note` | There is no such note. |
| `no-template` | There is no such template. |
| `private` | The template or an included note is not shared. Choose a private note and deselect team tasks. |
| `several` | Several templates have this name; give the path. |
| `tasks` | The note is there, but its tasks weren't made. Trying again only adds the tasks. |

#### Example

```json
{
  "input": {
    "template": "Meeting notes",
    "file": "Projects/Delta.md",
    "since": "k3f9x2ab01",
    "at": "/7mq2c1xd",
    "answers": {
      "Topic": "Harbour survey"
    }
  }
}
```

### Keep a use of a template (`template.keep-run`)

Notes on this device how far a use of a template got, to finish it after an interruption and to take it back.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only |
| Feature | `template.undo` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | Yes | Which use of a template |
| `template` | `string (<= 1100)` | Yes | Which template: its name, such as Meeting notes, or its path in the vault |
| `path` | `string (<= 1100)` | Yes | The note that was written |
| `isNew` | `boolean` | Yes | — |
| `was` | `string (<= 40)` | No | The version of the note that was read |
| `version` | `string (<= 40)` | Yes | The version of the note that was read |
| `beforeMarks` | `string (<= 80)` | No | — |
| `back` | `array<object> (<= 100)` | Yes | — |
| `acts` | `array<string (<= 200)> (<= 100)` | Yes | — |
| `tasks` | `array<key(task)> (<= 100)` | Yes | — |
| `state` | `enum: meant \| noted \| done \| back` | Yes | — |
| `at` | `date-time` | Yes | — |

#### Answer

No output.

### List the templates (`template.list`)

Lists the templates in the template folder, with how many blanks each has and how many tasks it makes.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files`, `template.host` |
| Feature | `template.choose` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `words` | `string (<= 300)` | No | Words to look for |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `folder` | `string (<= 1100) \| null` | Yes | The template folder; null if there is none |
| `templates` | `array<object> (<= 2000)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Open the templates (`template.open`)

Shows the dialog in which a template is chosen; nothing is written yet. While the person looks at something else it is only offered.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `template.choose` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `as` | `enum: note \| insert \| save` | Yes | What for |
| `path` | `string (<= 1100)` | No | The note to write into, or the folder of the new note |
| `template` | `string (<= 1100)` | No | Which template: its name, such as Meeting notes, or its path in the vault |
| `answers` | `record<string, string (<= 20000)>` | No | What goes into each blank, by its name |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {
    "as": "note"
  }
}
```

### Take a used template back (`template.undo`)

Takes one use of a template back in one step: a new note goes to the trash, what was written into a note comes out, and the tasks are undone. A note or task that somebody has changed since stays, and is named.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; uses `files` |
| Feature | `template.undo` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `run` | `string (<= 80)` | Yes | Which use of a template |
| `path` | `string (<= 1100)` | Yes | The note that was written, as the answer gave it |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | Which note |
| `note` | `enum: gone \| kept` | Yes | — |
| `tasks` | `integer (0..100)` | Yes | How many tasks were undone |
| `kept` | `array<key(task)> (<= 100)` | Yes | Tasks that were changed since and stay |

#### Refusals

| Code | Meaning |
| --- | --- |
| `busy` | The note can't be written at this moment. |
| `no-run` | This device doesn't know of this use. |

#### Example

```json
{
  "input": {
    "run": "8f2k0c",
    "path": "Meetings/Harbour survey.md"
  }
}
```
