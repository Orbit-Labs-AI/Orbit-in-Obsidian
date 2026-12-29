# Projects (`project`)

English | [简体中文](project.zh-CN.md) | [Reference index](README.md)

Tasks and notes of one goal.

| Property | Value |
| --- | --- |
| Module | `project` |
| Needs | [`identity`](identity.md), [`store`](store.md) |
| Availability | Can be switched off |
| Platforms | 11 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `project.create` | New project | — | `project.create` | — |
| `project.open` | Open projects | — | — | — |

## Operations

### Archive a project (`project.archive`)

It is over and leaves pickers and groups; its tasks stay as they are.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `project.end` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | — |

### New project (`project.create`)

Creates a project without merging duplicate names; every change can be undone. In a team workspace it names the user as project lead without granting rights.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `project.record` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string (<= 100)` | Yes | What it is called |
| `about` | `string (<= 20000)` | No | What is to come of it, in a few sentences |
| `note` | `key(file)` | No | The note that says what it is for |
| `files` | `array<string> (<= 500)` | No | Notes and files elsewhere that belong to it as well |
| `repositories` | `array<string (<= 200)> (<= 50)` | No | Repositories to read on GitHub, as owner/name |
| `again` | `boolean` | No | It is a former name of a project; make a new one all the same |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `former-name` | A project had this name before |
| `name-taken` | A project has this name already |

#### Example

```json
{
  "input": {
    "name": "Spring guide"
  }
}
```

### Delete a project (`project.delete`)

Puts it into the trash, from where it comes back for 30 days; tasks keep its key and are in it again afterwards.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `project.end` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | — |

### Get a project (`project.get`)

Every field of a project.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `project.record` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `name` | `string (<= 100)` | Yes | What it is called |
| `formerNames` | `array<string (<= 100)> (<= 100)` | Yes | — |
| `about` | `string (<= 20000)` | Yes | — |
| `note` | `key(file) \| null` | Yes | — |
| `folders` | `array<string (<= 1000)> (<= 50)` | Yes | — |
| `files` | `array<key(file)> (<= 500)` | Yes | Notes and files elsewhere that belong to it as well |
| `repositories` | `array<string (<= 200)> (<= 50)` | Yes | Repositories to read on GitHub, as owner/name |
| `lead` | `string (<= 80) \| null` | Yes | — |
| `members` | `array<string (<= 80)> (<= 100)` | Yes | Who works on it, and so is offered first |
| `archived` | `boolean` | Yes | It is over |
| `branches` | `record<string, string (<= 250)>` | Yes | The branch of each repository to which notes are published |
| `targets` | `record<string, string (<= 1000)>` | Yes | The folder of each repository to which notes are published |
| `key` | `key(project)` | Yes | — |
| `revision` | `string (<= 1600)` | Yes | — |

### Import from an older store: Projects (`project.import-projects`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `project.legacy-records` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### Import into this personal vault: Projects (`project.import-projects-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `project.legacy-records` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string (<= 200)` | Yes | — |
| `private` | `boolean` | No | — |
| `sum` | `string (<= 20)` | No | — |
| `record` | `object` | Yes | — |

#### Answer

`enum (9) | object`

### List projects (`project.list`)

Lists projects, or the one that a key or a name means.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `project.of-file` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `search` | `string (<= 200)` | No | Words of the name |
| `called` | `string (<= 200)` | No | A key or a name; several that fit are all given, for a person to choose |
| `in` | `enum: open \| archive \| all` | No | Without it: those that aren't over |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `projects` | `array<object> (<= 500)` | Yes | — |

### Restore a project (`project.restore`)

Brings it back out of the trash, or out of the archive when it isn't in the trash.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `project.end` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | — |

### Set lead and members of a project (`project.set-people`)

Says whom to ask and who works on it; gives nobody a right.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `project.people` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |
| `set` | `object` | Yes | Only what changes |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `unknown-person` | Nobody is known by that name. Choose a member. |

### Change a project (`project.update`)

Changes its name, its description, notes and repositories to read on GitHub. After a new name the old one still finds it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `project.record` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |
| `set` | `object` | Yes | Only what changes |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `name-taken` | A project has this name already |
