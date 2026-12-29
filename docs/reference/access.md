# Permissions (`access`)

English | [简体中文](access.zh-CN.md) | [Reference index](README.md)

Checks the same rules before a change, an undo or a choice between versions.

| Property | Value |
| --- | --- |
| Module | `access` |
| Needs | [`identity`](identity.md), [`ops`](ops.md) |
| Availability | Always on |
| Platforms | 32 not stated |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `access.open` | Show who can edit this note | — | — | — |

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
