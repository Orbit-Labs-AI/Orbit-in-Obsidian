# Properties (`property`)

English | [简体中文](property.zh-CN.md) | [Reference index](README.md)

Reads, writes and tidies note properties after the workspace's own scheme and keeps the authors.

| Property | Value |
| --- | --- |
| Module | `property` |
| Needs | [`document`](document.md), [`identity`](identity.md) |
| Availability | — |
| Platforms | — |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `property.tidy` | Tidy the properties of this note | — | — | — |

## Settings

### Auto-record note authors (`property.auto-author`)

Undoing the edit takes this back too.

| Property | Value |
| --- | --- |
| Normal | `true` |
| Type and limits | `boolean` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `true` | When a note is created or edited, Orbit records the author and the date in its properties. |
| `false` | When a note is created or edited, Orbit doesn't record the author or the date. |
