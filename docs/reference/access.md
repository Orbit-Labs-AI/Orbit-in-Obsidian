# Permissions (`access`)

English | [简体中文](access.zh-CN.md) | [Reference index](README.md)

Says who may change a folder, a note or a record, and asks the same rules before a change, an undo or a choice between versions.

| Property | Value |
| --- | --- |
| Module | `access` |
| Needs | [`identity`](identity.md), [`ops`](ops.md) |
| Availability | Always on |
| Platforms | 28 all, 6 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `access.lock` | Lock this note | — | `access.protect` | A note is open |
| `access.open` | Show who can edit this note | — | `access.open` | A note is open; Team space |
| `access.unlock` | Unlock this note | — | `access.protect` | A note is open |

## Settings

### Enforce folder edit rules (`access.enforce-rules`)

When edits are stopped, such notes open read-only and sync holds back edits against the rules.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Team (maintainers) |
| Level | Main |
| When | Team space; Maintainer |

| Value | Sentence |
| --- | --- |
| `true` | When a member edits a protected folder, Orbit stops the edit. |
| `false` | When a member edits a protected folder, Orbit reminds him and lets it through. |

## Operations

### Keep an arriving change (`access.approve-incoming`)

Records that whoever looks after a place chose to keep a held incoming change so every device accepts it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; Team space |
| Feature | `access.enforce` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 200)` | Yes | — |

#### Answer

No output.

### Ask to edit (`access.ask`)

Makes a task for whoever is in charge that says who would like to edit which notes. It gives no right, and the same request isn't made twice while it is open.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `access.ask` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 1100)> (<= 50)` | Yes | — |
| `why` | `string (<= 500)` | No | What he would like to change |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `tasks` | `array<key(task)> (<= 50)` | Yes | — |
| `open` | `array<key(task)> (<= 50)` | Yes | Asked before and still open |

#### Refusals

| Code | Meaning |
| --- | --- |
| `may-already` | You can edit it already. |
| `nobody` | Nobody is in charge here, and no maintainer is known. |

### Record push author attestation (`access.attest-push`)

Writes a device-signed author attestation before pushing shared files.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Team space |
| Feature | `access.enforce` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `base` | `string (<= 80)` | Yes | — |
| `files` | `array<object> (<= 5000)` | Yes | — |

#### Answer

No output.

### Take the rules along with a folder (`access.carry-rules`)

After folders were renamed or moved on this device, gives the rules in them their new path and changes nothing else. A rule that goes into a private folder becomes a private record.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; uses `files` |
| Feature | `access.rule-rename` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `moves` | `array<object> (<= 5000)` | Yes | — |
| `private` | `boolean` | Yes | The private records, not the shared ones |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `carried` | `integer (0..1000000)` | Yes | — |

### Check who can edit (`access.check`)

Says who is in charge of a folder or note, who can edit it, where the rule stands, and whether this can be done now; if not, why and whom to ask. Ask before you change a note.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `access.check` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | A folder or note: its path in the vault, such as Finance or Finance/Budget.md, or the lasting key of a note (file:…) |
| `does` | `enum: edit \| create \| move \| copy \| delete \| hand-over` | No | What is to be done; editing unless said otherwise |
| `into` | `string (<= 1000)` | No | The folder it is moved or copied to |
| `person` | `string (<= 80)` | No | As if this person did it; oneself unless said otherwise |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `may` | `boolean` | Yes | — |
| `code` | `string (<= 40) \| null` | Yes | — |
| `says` | `object \| null` | Yes | Why not, or what he should know |
| `ask` | `array<string (<= 80)> (<= 100)` | Yes | Whom to ask |
| `about` | `object` | Yes | — |

#### Example

```json
{
  "input": {
    "path": "Finance/Budget.md"
  }
}
```

### Clear the list (`access.clear-crossings`)

Clears the list of changes against the rules. No file changes.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; Team space; Maintainer |
| Feature | `access.crossings` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `seen` | `array<key(crossing)> (<= 200)` | Yes | — |

#### Answer

No output.

### Confirm the people in old rules (`access.confirm-people`)

Says that the people named in rules from an older version are these members. From then on they can edit.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `access.previous-assignments` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `paths` | `array<string (<= 1100)> (<= 200)` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | The rule changed. Read it again. |
| `unclear` | A name is unknown or shared by two people. Check their identities before confirming access. |

### Remove the rule (`access.delete-rule`)

Takes away who is in charge, who can edit and the duty of one folder or note, which then follows the folder above. A lock, the limit for agents and the priority stay.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; Team space; uses `files` |
| Feature | `access.change-rule` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | A folder or note: its path in the vault, such as Finance or Finance/Budget.md, or the lasting key of a note (file:…) |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `missing` | No rule is set here. |

### Import from an older store: Permissions for folders and notes (`access.import-places`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Team space; Maintainer |
| Feature | `access.policy-lines` |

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

### Import into this personal vault: Permissions for folders and notes (`access.import-places-solo`)

Keep the old source, author and date without editing the original.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; Personal space |
| Feature | `access.policy-lines` |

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

### List changes against the rules (`access.list-crossings`)

Lists changes that arrived from elsewhere against the edit rules; review, compare, take back or keep them on the Sync page.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Team space; Maintainer |
| Feature | `access.crossings` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rows` | `array<object> (<= 200)` | Yes | — |

### List permission settings (`access.list-places`)

Lists the folders and notes for which something is set, all or only those in one folder.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `access.rules` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `sharedOnly` | `boolean` | No | Only rules safe to share |
| `under` | `string (<= 1000)` | No | Only in this folder |
| `after` | `string (<= 1000)` | No | Go on after this path, the last one of the page before |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rows` | `array<object> (<= 200)` | Yes | — |
| `all` | `integer (0..1000000)` | Yes | — |
| `enforced` | `boolean` | Yes | — |

#### Example

```json
{
  "input": {
    "under": "Finance"
  }
}
```

### Record changes against the rules (`access.note-crossings`)

During sync, keep a local record of commits to review without changing files.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent; Team space; Maintainer |
| Feature | `access.crossings` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `rows` | `array<object> (<= 200)` | Yes | — |

#### Answer

No output.

### Show who can edit this note (`access.open`)

Opens the window that says who can edit a folder or note.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `access.rules` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | A folder or note: its path in the vault, such as Finance or Finance/Budget.md, or the lasting key of a note (file:…) |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

### Lock, or keep agents out (`access.protect`)

Locked, it is changed or deleted by nobody until it is unlocked; or only agents may not change it. A folder means all that lies in it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; uses `files` |
| Feature | `access.protect` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | A folder or note: its path in the vault, such as Finance or Finance/Budget.md, or the lasting key of a note (file:…) |
| `locked` | `boolean` | No | Locked: nobody changes or deletes it until it is unlocked |
| `agents` | `enum: may \| never \| above` | No | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-file` | There is no such folder or note. |
| `no-place` | The whole vault, hidden folders and Orbit's own folder take no rule. Choose a folder or a note. |
| `unavailable` | It is so already. |

### Set the priority of a note (`access.set-priority`)

Sets or clears the priority of a note. Whoever may edit the note may do it.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; uses `files` |
| Feature | `access.note-policy` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | A folder or note: its path in the vault, such as Finance or Finance/Budget.md, or the lasting key of a note (file:…) |
| `priority` | `enum: none \| low \| medium \| high \| urgent` | Yes | — |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-file` | There is no such folder or note. |
| `no-place` | Only notes have a priority. |

#### Example

```json
{
  "input": {
    "path": "Projects/Delta.md",
    "priority": "high"
  }
}
```

### Set who can edit (`access.update`)

Sets who is in charge of a folder or note, who can edit it and what they take care of, and changes only what is named. Maintainers do it for a folder, the owner or a maintainer for a note. Another owner comes by property.hand-over.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation; Team space; uses `files` |
| Feature | `access.change-rule` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1100)` | Yes | A folder or note: its path in the vault, such as Finance or Finance/Budget.md, or the lasting key of a note (file:…) |
| `owners` | `object` | No | Add or remove people in charge |
| `edits` | `enum: everyone \| chosen \| owners \| above` | No | Who can edit |
| `editors` | `object` | No | Add or remove chosen people |
| `duty` | `string (<= 200)` | No | What whoever is in charge takes care of here |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-file` | There is no such folder or note. |
| `no-place` | The whole vault, hidden folders and Orbit's own folder take no rule. Choose a folder or a note. |

#### Example

```json
{
  "input": {
    "path": "Finance",
    "edits": "owners",
    "duty": "Budget and invoices"
  }
}
```

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `access.note-policy` | Set note priority and edit policy across views | `access.set-priority` | Sets or clears the priority of a note. Whoever may edit the note may do it. |
| `access.protect` | Lock a note, or keep agents out | `access.protect`, `access.lock`, `access.unlock` | Locked, it is changed or deleted by nobody until it is unlocked; or only agents may not change it. A folder means all that lies in it. Lock this note Unlock this note |
| `access.rules` | Inspect permissions and protection for notes and folders | `access.list-places`, `access.open` | Lists the folders and notes for which something is set, all or only those in one folder. Opens the window that says who can edit a folder or note. |
