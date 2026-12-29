# GitHub (`forge`)

English | [简体中文](forge.zh-CN.md) | [Reference index](README.md)

Shows issues and pull requests of GitHub beside the notes they belong to.

| Property | Value |
| --- | --- |
| Module | `forge` |
| Needs | [`auth`](auth.md), `host` |
| Availability | — |
| Platforms | — |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `forge.publish-note` | Publish this note to GitHub | — | — | — |

## Settings

### GitHub API address (`forge.api-address`)

Only for GitHub Enterprise or a server of your own.

| Property | Value |
| --- | --- |
| Normal | `"https://api.github.com"` |
| Type and limits | `string (<= 200)` |
| Who may set it | This device only |
| Level | Advanced |

| Value | Sentence |
| --- | --- |
| `"https://api.github.com"` | On this device, GitHub is reached at https://api.github.com. |

### GitHub connection source (`forge.auth-source`)

Access tokens stay in the keychain of the system.

| Property | Value |
| --- | --- |
| Normal | `auto` (Auto-detect) |
| Type and limits | `auto` (Auto-detect), `token` (Saved access token), `gh` (GitHub CLI (gh)), `git` (Git keychain) |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |

| Value | Sentence |
| --- | --- |
| `auto` (Auto-detect) | This device chooses by itself how to connect to GitHub. |
| `token` (Saved access token) | This device connects to GitHub with a saved access token. |
| `gh` (GitHub CLI (gh)) | This device connects to GitHub with the GitHub command line. |
| `git` (Git keychain) | This device connects to GitHub with the sign-in that Git keeps. |
