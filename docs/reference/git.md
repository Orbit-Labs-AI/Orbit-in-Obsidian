# Git (`git`)

English | [简体中文](git.zh-CN.md) | [Reference index](README.md)

Commits, pulls, merges and pushes, as sync method or as live backup, with worktrees.

| Property | Value |
| --- | --- |
| Module | `git` |
| Needs | [`guard`](guard.md), `host`, [`sync`](sync.md) |
| Availability | — |
| Platforms | 27 different ([details](platforms.md)) |

## Settings

### Check GitHub before pulling (`git.ask-github-first`)

Saves traffic with a large repository, at the price of one more request.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space; Computer only; Git |

| Value | Sentence |
| --- | --- |
| `true` | Before pulling, Orbit asks GitHub whether anything is new. |
| `false` | Before pulling, Orbit doesn't ask GitHub first. |

### Synced Git branch (`git.branch`)

While you work on another branch, nothing there is committed by itself.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 120)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only; Git |

| Value | Sentence |
| --- | --- |
| `""` | This device syncs the current branch. |
| Text | This device syncs only the branch … and pauses on others. |

### Remote check interval (`git.check-interval`)

The shorter it is, the sooner changes from other devices arrive.

| Property | Value |
| --- | --- |
| Normal | `10` seconds |
| Type and limits | `integer (5..120), step 5` seconds |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only; Git |

| Value | Sentence |
| --- | --- |
| `10` | This device checks the remote repository every 10 seconds. |

### Git program path (`git.program`)

Needed only if Orbit doesn't find Git, or if you want another version.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 300)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only; Git |
| Restarts | Yes |

| Value | Sentence |
| --- | --- |
| `""` | This device uses the Git it found by itself. |
| Text | This device uses the Git at …. |

### Git sync runner (`git.runner`)

Only one of them may run, or they get in each other's way.

| Property | Value |
| --- | --- |
| Normal | `orbit` (Orbit) |
| Type and limits | `orbit` (Orbit), `obsidian-git` (Obsidian Git plugin) |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only; Git |
| Restarts | Yes |

| Value | Sentence |
| --- | --- |
| `orbit` (Orbit) | On this device, Orbit runs the Git sync. |
| `obsidian-git` (Obsidian Git plugin) | On this device, the Obsidian Git plugin runs the Git sync. |
