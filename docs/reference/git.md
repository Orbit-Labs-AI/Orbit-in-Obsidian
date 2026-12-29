# Git (`git`)

English | [简体中文](git.zh-CN.md) | [Reference index](README.md)

Uses Git to sync or to keep a separate backup and shows saved states and worktrees.

| Property | Value |
| --- | --- |
| Module | `git` |
| Needs | [`guard`](guard.md), `host`, [`sync`](sync.md) |
| Availability | Can be switched off |
| Platforms | 27 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `git.backup-now` | Back up now | — | `git.backup-now` | Computer only |
| `git.open-backups` | Show Git backups | — | `git.open-backups` | — |

## Settings

### Check GitHub before fetching (`git.ask-github-first`)

When GitHub is connected, ask if the branch changed to avoid an unnecessary fetch.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space; Computer only; Git |

| Value | Sentence |
| --- | --- |
| `true` | Before fetching, Orbit asks GitHub about changes. |
| `false` | Orbit fetches without asking GitHub first. |

### Back up with Git (`git.backup`)

Saves changes to your Git repository without bringing changes back. Use Obsidian Sync to keep devices in step, or work on this computer alone.

| Property | Value |
| --- | --- |
| Normal | `false` |
| Type and limits | `boolean` |
| Who may set it | This device only |
| Level | Main |
| When | Personal space; Computer only |

| Value | Sentence |
| --- | --- |
| `true` | This computer uses Git for backup only. |
| `false` | Separate Git backup is off. |

### Synced Git branch (`git.branch`)

Leave blank to pin the branch in use at first sync. Changing branches pauses sync.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 120)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only; Git |

| Value | Sentence |
| --- | --- |
| `""` | This computer syncs the branch in use at first sync. |
| Text | This computer syncs only …. |

### Remote check interval (`git.check-interval`)

While you work, shorter intervals bring changes in sooner.

| Property | Value |
| --- | --- |
| Normal | `10` seconds |
| Type and limits | `integer (5..120), step 5` seconds |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only; Git |

| Value | Sentence |
| --- | --- |
| `10` | While you work, this computer checks for updates every 10 seconds. |

### Git program (`git.program`)

Give a path only if Orbit cannot find Git or you want another version.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 300)` |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |
| Restarts | Yes |

| Value | Sentence |
| --- | --- |
| `""` | This computer finds Git automatically. |
| Text | This computer uses Git at …. |

### Who runs Git (`git.runner`)

Only one plugin can run Git automatically. Switching back restores the previous timers.

| Property | Value |
| --- | --- |
| Normal | `orbit` (Orbit) |
| Type and limits | `orbit` (Orbit), `obsidian-git` (Obsidian Git) |
| Who may set it | This device only |
| Level | Advanced |
| When | Computer only |
| Restarts | Yes |

| Value | Sentence |
| --- | --- |
| `orbit` (Orbit) | Orbit runs Git on this computer. |
| `obsidian-git` (Obsidian Git) | Obsidian Git runs Git on this computer. |

### Approved Git destination (`git.team-destination`)

Approving the repository in Git setup shares only its fingerprint; clearing it pauses shared backups.

| Property | Value |
| --- | --- |
| Normal | `""` |
| Type and limits | `string (<= 64)` |
| Who may set it | Team (maintainers) |
| Level | Advanced |
| When | Team space; Computer only; Maintainer |

| Value | Sentence |
| --- | --- |
| `""` | This workspace has not yet approved a backup repository. |
| Text | The approved backup repository fingerprint is …. |

## Operations

### Back up now (`git.backup-now`)

Saves eligible changes to the approved repository without fetching edits into the vault.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; Computer only; uses `host.git-backup` |
| Feature | `git.live-backup` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `phase` | `enum (7)` | Yes | — |
| `cause` | `enum (40) \| null` | Yes | — |
| `says` | `object \| null` | Yes | — |
| `waiting` | `integer (>= 0)` | Yes | — |
| `held` | `integer (>= 0)` | Yes | — |
| `branch` | `string (<= 300) \| null` | Yes | — |
| `separate` | `boolean` | Yes | — |
| `last` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Check Git backup (`git.backup-status`)

Shows this computer’s progress and the last verified receipt for this vault, not whether other devices are in step.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `git.live-backup` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `local` | `object \| null` | Yes | — |
| `receipt` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Remove stale Git lock (`git.clear-lock`)

Removes the same lock only after ten minutes with no Git process running.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Computer only; uses `host.git-backup` |
| Feature | `git.stale-lock` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `version` | `string (<= 200)` | Yes | The review code shown on this computer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `accepted` | `boolean` | Yes | — |

### Use this destination for backup (`git.confirm-backup`)

Approves only the reviewed repository and branch policy on this computer.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Computer only; uses `host.git-backup` |
| Feature | `git.live-backup` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `version` | `string (<= 200)` | Yes | The review code shown on this computer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `accepted` | `boolean` | Yes | — |

### List files not backed up (`git.list-backup-holds`)

Shows the files waiting here and what prevents their backup.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only; uses `host.git-backup` |
| Feature | `git.live-backup` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `cursor` | `string (<= 300)` | No | The cursor returned with the previous page |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 100)` | Yes | — |
| `next` | `string (<= 300) \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### List saved states (`git.list-saved-states`)

Shows local Git backup commits and which ones the remote confirmed.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only; uses `host.git-backup` |
| Feature | `git.saved-states` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `cursor` | `string (<= 300)` | No | The cursor returned with the previous page |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 100)` | Yes | — |
| `next` | `string (<= 300) \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### List worktrees (`git.list-worktrees`)

Shows the local copies of this repository, their branches and whether they are locked.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only; uses `host.git-backup` |
| Feature | `git.worktrees` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `cursor` | `string (<= 300)` | No | The cursor returned with the previous page |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `entries` | `array<object> (<= 100)` | Yes | — |
| `next` | `string (<= 300) \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Show Git backups (`git.open-backups`)

Opens the backup page, or offers to open it if an agent asks.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `surroundings` |
| Feature | `git.live-backup` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

### Record the confirmed backup (`git.record-receipt`)

Records the last signed confirmation from this computer, without a file name or repository address.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; Computer only; uses `host.git-backup` |
| Feature | `git.live-backup` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `recorded` | `boolean` | Yes | — |

### Restore Obsidian Git timers (`git.restore-timers`)

Hands Git back to Obsidian Git using the settings kept on this computer.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Computer only; uses `host.git-backup` |
| Feature | `git.obsidian-git-handover` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `version` | `string (<= 200)` | Yes | The review code shown on this computer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `accepted` | `boolean` | Yes | — |

### Review Git setup (`git.review`)

Shows the destination and any decisions needed on this computer. Nothing is sent.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Computer only; uses `host.git-backup` |
| Feature | `git.safe-stops` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `backup` | `object \| null` | Yes | — |
| `lock` | `object \| null` | Yes | — |
| `restore` | `object \| null` | Yes | — |
| `ignore` | `object \| null` | Yes | — |

#### Example

```json
{
  "input": {}
}
```

### Update the Orbit rules in .gitignore (`git.update-ignore`)

After review, update only the rules that Orbit manages.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; Computer only; Maintainer; uses `host.git-backup` |
| Feature | `git.gitignore-block` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `version` | `string (<= 200)` | Yes | The review code shown on this computer |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `accepted` | `boolean` | Yes | — |
