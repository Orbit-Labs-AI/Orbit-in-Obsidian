# Diagnostics and maintenance (`system`)

English | [简体中文](system.zh-CN.md) | [Reference index](README.md)

Shows what is wrong and helps: diagnostics, guide, updates, clean-up and the last build that worked.

| Property | Value |
| --- | --- |
| Module | `system` |
| Needs | [`runtime`](runtime.md), [`store`](store.md) |
| Availability | — |
| Platforms | 29 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `system.open-guide` | Open the guide | — | — | — |

## Settings

### Team full guide note (`system.guide-note`)

The built-in guide links to it.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 200)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space |

| Value | Sentence |
| --- | --- |
| `""` | The team has no guide of its own, only the built-in one. |
| Text | The team's own guide is …. |
