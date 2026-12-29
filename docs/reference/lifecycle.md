# Archive and delete (`lifecycle`)

English | [简体中文](lifecycle.zh-CN.md) | [Reference index](README.md)

Archives, deletes and restores notes with everything that belongs to them.

| Property | Value |
| --- | --- |
| Module | `lifecycle` |
| Needs | [`document`](document.md), `index`, [`store`](store.md) |
| Availability | — |
| Platforms | 11 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `lifecycle.archive` | Archive this note | — | — | — |
| `lifecycle.restore` | Restore this archived note | — | — | — |

## Settings

### Archive folder (`lifecycle.archive-folder`)

Subfolders are kept, and an archived note can be restored.

| Property | Value |
| --- | --- |
| Normal | `"Archive"` |
| Type and limits | `string (<= 200)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `"Archive"` | Archived notes move to Archive. |
