# Projects (`project`)

English | [简体中文](project.zh-CN.md) | [Reference index](README.md)

Tasks and notes of one goal.

| Property | Value |
| --- | --- |
| Module | `project` |
| Needs | [`detail`](detail.md) |
| Availability | Can be switched off |
| Platforms | 11 all, 1 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `project.create` | New project | — | `detail.open-new` | — |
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

### Set project folders and publishing destinations (`project.connect`)

Assigns folders and repositories, follows a folder move or sets a branch and publishing folder. Use null to restore the default. Removing a folder keeps its notes. Only maintainers can do this in a team.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `project.binding` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | Which project |
| `folders` | `object` | No | — |
| `move` | `object` | No | — |
| `set` | `object` | No | — |
| `branches` | `record<string, string (<= 250) \| null>` | No | The branch of each repository to which notes are published |
| `targets` | `record<string, string (<= 1000) \| null>` | No | The folder of each repository to which notes are published |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `all` | In a team a project can't have the whole vault |
| `folder-taken` | This folder belongs to another project |
| `hidden` | A hidden folder can't belong to a project |
| `kept` | The archive and the folders of Orbit can't belong to a project |
| `no-folder` | There is no such folder |
| `private` | Only a confirmed shared folder can belong to a project |
| `too-many` | A project has 50 folders at most |

### Create a project (`project.create`)

Creates a project without merging it with another of the same name. You can undo the changes. In a team, you become the lead. The lead and maintainers can edit, archive, unarchive, delete or restore the project and change its lead and members. The creator can still edit, archive or unarchive it after handing it over. Only maintainers can link folders or repositories in a team. Agents must ask before linking either.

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
| `folders` | `array<string (<= 1000)> (<= 50)` | No | — |
| `again` | `boolean` | No | It is a former name of a project; make a new one all the same |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `all` | In a team a project can't have the whole vault |
| `folder-taken` | This folder belongs to another project |
| `former-name` | A project had this name before |
| `hidden` | A hidden folder can't belong to a project |
| `kept` | The archive and the folders of Orbit can't belong to a project |
| `name-taken` | A project has this name already |
| `no-folder` | There is no such folder |
| `private` | Only a confirmed shared folder can belong to a project |
| `too-many` | A project has 50 folders at most |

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

### Find where a note would be published (`project.get-destination`)

The repository of a note, with branch and path where set. Conflicting destinations require confirmation. Whoever publishes shows it, asks again before the first byte leaves, and stops when it differs.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `project.binding` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | The path of a note or a folder |
| `repository` | `string (<= 200)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | Yes | — |
| `repository` | `string (<= 200)` | Yes | — |
| `branch` | `string (<= 250) \| null` | Yes | Empty when none is set; publishing then takes the default branch of the repository |
| `path` | `string (<= 2000) \| null` | Yes | Empty when no folder is set; publishing then chooses one by the language of the note |

#### Refusals

| Code | Meaning |
| --- | --- |
| `all` | In a team a project can't have the whole vault |
| `hidden` | A hidden folder can't belong to a project |
| `kept` | The archive and the folders of Orbit can't belong to a project |
| `no-destination` | It belongs to no project, or its project has no repository |
| `private` | Only a confirmed shared folder can belong to a project |
| `unconfirmed` | The project folder, repository, branch or publishing path is unverified. A maintainer must confirm the destination. |

### Find the project of a note (`project.get-home`)

Says which project a note or a folder belongs to, which folder decides it, and which others name it as well.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `project.of-file` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | The path of a note or a folder |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `home` | `key(project) \| null` | Yes | — |
| `folder` | `string (<= 1000) \| null` | Yes | A folder of the vault; empty means the whole vault, which only a personal workspace can choose |
| `rivals` | `array<key(project)> (<= 500)` | Yes | Projects with the same folder; a person has to say who keeps it |
| `also` | `array<key(project)> (<= 500)` | Yes | Projects that name the note itself |

#### Example

```json
{
  "input": {
    "path": "Guides/Harbour/Tides.md"
  },
  "output": {
    "home": null,
    "folder": null,
    "rivals": [],
    "also": []
  }
}
```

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
| `hold` | `boolean` | No | — |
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
| `hold` | `boolean` | No | — |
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
| Feature | `project.record` |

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

### List suggested folders and repositories (`project.list-suggestions`)

Lists folders that belong to nothing yet and whose name fits a project without a folder, or a repository of the workspace file. A person decides whether to take one.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `project.suggest` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | No | Which project |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `suggestions` | `array<object> (<= 200)` | Yes | — |

### Follow a folder (`project.move-folder`)

After a folder was renamed or moved, changes its path in the projects that the person may change.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `project.follow-folder` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `from` | `string (<= 1000)` | Yes | A folder of the vault; empty means the whole vault, which only a personal workspace can choose |
| `to` | `string (<= 1000)` | Yes | A folder of the vault; empty means the whole vault, which only a personal workspace can choose |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `projects` | `array<key(project)> (<= 500)` | Yes | — |

### Open project (`project.open`)

Opens the project that a folder or a note belongs to.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `project.open-from-folder` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | The path of a note or a folder |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-project` | It belongs to no project |

### Make this folder a project (`project.open-new`)

Opens the empty page of a new project with the folder and its name filled in. Nothing is written before the person creates it.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent |
| Feature | `project.open-from-folder` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | The path of a note or a folder |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `all` | In a team a project can't have the whole vault |
| `folder-taken` | This folder belongs to another project |
| `hidden` | A hidden folder can't belong to a project |
| `kept` | The archive and the folders of Orbit can't belong to a project |
| `no-folder` | There is no such folder |
| `private` | Only a confirmed shared folder can belong to a project |
| `too-many` | A project has 50 folders at most |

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

Only the lead and maintainers can change the lead or members. Listing someone as a member gives no management rights. Without a lead, any team member can edit, archive or unarchive the project, but only maintainers can assign a lead, change members, delete the project or restore it from the trash.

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

Changes its name, its description, notes and GitHub repositories. Only maintainers can change repositories in a team. Agents must ask before changing repositories. After a new name the old one still finds it.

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

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `project.follow-folder` | A project follows its folder | `project.move-folder` | After a folder was renamed or moved, changes its path in the projects that the person may change. |
