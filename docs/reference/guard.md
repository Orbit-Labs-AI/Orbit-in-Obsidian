# Protection (`guard`)

English | [简体中文](guard.zh-CN.md) | [Reference index](README.md)

Keep files private and check unexpected deletions.

| Property | Value |
| --- | --- |
| Module | `guard` |
| Needs | `host`, [`ops`](ops.md) |
| Availability | Can be switched off |
| Platforms | 17 not stated |

## Settings

### Deletion limit (`guard.deletion-limit`)

Ask before deleting more files than this in ten minutes. The lowest limit applies.

| Property | Value |
| --- | --- |
| Normal | `100` |
| Type and limits | `integer (0..100)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `100` | Ask before deleting more than 100 files in ten minutes. |

### Additional private folder (`guard.private-folder`)

Enter one folder name. Matching folders at any depth stay private. Reset pauses team uploads. Choose “No additional private folders” if there are none.

| Property | Value |
| --- | --- |
| Normal | `null` |
| Type and limits | `string (<= 201) \| null` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space; Maintainer |

| Value | Sentence |
| --- | --- |
| `null` | Additional private folder: not decided. |
| `""` | No additional private folders. |
| Text | Folders named … also stay private. |

### Trusted maintainer key (`guard.trusted-key`)

Paste the fingerprint of the key that the maintainers have published.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 120)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Team space; Computer only; Git |

| Value | Sentence |
| --- | --- |
| `""` | This device hasn't fixed a maintainer key yet. |
| Text | This device trusts only team settings signed with the key …. |

## Operations

### Confirm deletions or restore files (`guard.deletions`)

Applies only to the versions you reviewed. If the files change, review them again.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only |
| Feature | `guard.mass-deletion` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `batch` | `string (<= 160)` | Yes | ID of the deletion batch just reviewed |
| `action` | `enum: confirm \| restore` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `requested` | `integer (>= 0)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `stale` | The waiting deletions changed. Review them again. |

#### Example

```json
{
  "input": {
    "batch": "reviewed",
    "action": "restore"
  }
}
```

### Check sync protection and pending deletions (`guard.status`)

See which transfers Orbit can stop, which files are waiting, since when and where the change began.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `guard.private-folder` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `offset` | `integer (>= 0)` | No | Number of files to skip in each direction |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `limit` | `integer (>= 0)` | Yes | — |
| `git` | `object` | Yes | — |
| `obsidianSync` | `object` | Yes | — |
| `none` | `object` | Yes | — |
| `setup` | `object \| null` | Yes | — |
| `waiting` | `array<object> (<= 2)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```
