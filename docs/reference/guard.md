# Protection (`guard`)

English | [简体中文](guard.zh-CN.md) | [Reference index](README.md)

Keep files private and check unexpected deletions.

| Property | Value |
| --- | --- |
| Module | `guard` |
| Needs | `host`, [`ops`](ops.md) |
| Availability | Always on |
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

### List kept versions (`guard.list-versions`)

List up to 100 versions kept on this device for 30 days and see how much space they use.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person only; uses `host.versions` |
| Feature | `guard.kept-versions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `offset` | `integer (>= 0)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `versions` | `array<object> (<= 100)` | Yes | — |
| `count` | `integer (>= 0)` | Yes | — |
| `used` | `integer (>= 0)` | Yes | — |
| `limit` | `integer (>= 0)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Restore a kept version (`guard.restore-version`)

Keep the current file first, then put the chosen version back at its original path.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `host.versions` |
| Feature | `guard.kept-versions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | Yes | ID of the kept version |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | Yes | ID of the kept version |
| `path` | `string (<= 4096)` | Yes | — |
| `bytes` | `integer (>= 0)` | Yes | — |
| `at` | `date-time` | Yes | — |
| `reason` | `enum: carrier \| takeover \| module \| merge \| restore` | Yes | — |

### Show a kept version (`guard.show-version`)

Read up to 49152 bytes from the given offset as Base64, with a text preview when available.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person only; uses `host.versions` |
| Feature | `guard.kept-versions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `id` | `string (<= 100)` | Yes | ID of the kept version |
| `offset` | `integer (>= 0)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `info` | `object` | Yes | — |
| `offset` | `integer (>= 0)` | Yes | — |
| `base64` | `string (<= 65536)` | Yes | — |
| `text` | `string (<= 49152) \| null` | Yes | — |

### Check sync protection and pending deletions (`guard.status`)

See which transfers Orbit can stop, which files are waiting, since when and where the change began. Agents see counts by reason instead of file details.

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
| `held` | `array<object> (<= 200)` | Yes | — |
| `counts` | `array<object> (<= 7)` | Yes | — |
| `setup` | `object \| null` | Yes | — |
| `waiting` | `array<object> (<= 2)` | Yes | — |

#### Example

```json
{
  "input": {}
}
```
