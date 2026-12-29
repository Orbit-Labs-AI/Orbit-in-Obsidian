# GitHub (`forge`)

English | [简体中文](forge.zh-CN.md) | [Reference index](README.md)

Read project issues and pull requests, link them to tasks, and publish notes to GitHub.

| Property | Value |
| --- | --- |
| Module | `forge` |
| Needs | [`document`](document.md), [`project`](project.md), [`task`](task.md) |
| Availability | Can be switched off |
| Platforms | 34 all, 4 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `forge.open` | Open GitHub | — | `forge.open` | — |
| `forge.publish-note` | Publish this note to GitHub | — | `forge.open-publish` | A note is open |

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

## Operations

### Change GitHub connection (`forge.change-account`)

End the old connection. A new token can only be entered in the window.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person only; uses `secrets` |
| Feature | `forge.account-pinned` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `revision` | `integer (>= 1)` | Yes | — |

### See how a note would be published (`forge.check-note`)

The whole text that would be public, what stays here, where each file goes and whether it may go now. Nothing is sent.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `net`, `secrets`, `files` |
| Feature | `forge.publish-guard` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Path of the note |
| `as` | `enum: pull \| issue` | No | As a pull request or as an issue |
| `repository` | `string (<= 200)` | No | — |
| `ticked` | `object` | No | — |
| `to` | `string (<= 255)` | No | The path in the repository, ending in .md |
| `into` | `integer (>= 1)` | No | The issue that is updated, or the own open pull request it goes into; a new one without it |
| `title` | `string (<= 256)` | No | Title of the issue or pull request |
| `message` | `string (<= 5000)` | No | The words of the pull request |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | Yes | Path of the note |
| `account` | `object \| null` | Yes | — |
| `project` | `key(project) \| null` | Yes | — |
| `repositories` | `array<string (<= 200)> (<= 50)` | Yes | — |
| `as` | `enum: pull \| issue` | Yes | As a pull request or as an issue |
| `repository` | `string (<= 200) \| null` | Yes | — |
| `base` | `string (<= 255) \| null` | Yes | — |
| `branch` | `string (<= 255) \| null` | Yes | — |
| `title` | `string (<= 256)` | Yes | — |
| `message` | `string (<= 5000)` | Yes | — |
| `ticked` | `object` | Yes | — |
| `text` | `string (<= 2000000) \| null` | Yes | The whole text that becomes public; an agent gets null |
| `taken` | `array<object> (<= 20)` | Yes | What stays in the vault and is not published with the note |
| `files` | `array<object> (<= 101)` | Yes | — |
| `addresses` | `array<string (<= 2000)> (<= 1000)` | Yes | — |
| `notes` | `array<string (<= 1000)> (<= 100)` | Yes | Other notes whose words become public too |
| `into` | `object \| null` | Yes | — |
| `pulls` | `array<object> (<= 100)` | Yes | One’s own open pull requests that it can go into |
| `sameAs` | `object \| null` | Yes | — |
| `left` | `object \| null` | Yes | — |
| `stops` | `array<enum (9)> (<= 9)` | Yes | — |
| `sum` | `string (<= 64)` | Yes | Digest of all of this; hand it back unchanged when confirming |

### Copy GitHub link (`forge.copy-link`)

Copy the address of this issue or pull request.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `clipboard` |
| Feature | `forge.copy-open` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | Yes | — |
| `number` | `integer (>= 1)` | Yes | — |
| `of` | `union (4)` | No | — |

#### Answer

No output.

### Comment on GitHub (`forge.create-comment`)

Post a comment with one’s own GitHub account. Only the person can press it.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `net`, `secrets` |
| Feature | `forge.comment` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `object` | Yes | — |
| `repository` | `string (<= 200)` | Yes | The GitHub repository, as owner/name |
| `number` | `integer (>= 1)` | Yes | Number of the issue or pull request |
| `text` | `string (<= 65536)` | Yes | The words exactly as they go out, in Markdown |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `comment` | `integer (>= 1)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `account` | The GitHub account changed or is no longer connected. Nothing was sent. |
| `changed` | This changed on GitHub after you looked at it. Nothing was sent. |
| `denied` | GitHub doesn’t let this account do this here. |
| `gone` | It was deleted on GitHub. |
| `limited` | GitHub is limiting requests. Nothing was sent. |
| `missing` | GitHub doesn’t find it, or this account may not see it. |
| `offline` | You’re offline. Nothing was sent. |
| `refused` | GitHub refused this. |
| `unsure` | GitHub didn’t answer, so this may have been done. Trying again looks there first. |

### New GitHub issue (`forge.create-issue`)

Open a new issue in a GitHub repository. Only the person can press it.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `net`, `secrets` |
| Feature | `forge.new-item` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `object` | Yes | — |
| `repository` | `string (<= 200)` | Yes | The GitHub repository, as owner/name |
| `title` | `string (<= 256)` | Yes | Title of the issue |
| `text` | `string (<= 65536)` | Yes | The words exactly as they go out, in Markdown |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `number` | `integer (>= 1)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `account` | The GitHub account changed or is no longer connected. Nothing was sent. |
| `changed` | This changed on GitHub after you looked at it. Nothing was sent. |
| `denied` | GitHub doesn’t let this account do this here. |
| `gone` | It was deleted on GitHub. |
| `limited` | GitHub is limiting requests. Nothing was sent. |
| `missing` | GitHub doesn’t find it, or this account may not see it. |
| `offline` | You’re offline. Nothing was sent. |
| `refused` | GitHub refused this. |
| `unsure` | GitHub didn’t answer, so this may have been done. Trying again looks there first. |

### Read files and commits of a pull request (`forge.get-pull`)

One part at a time: files as a diff, commits, checks or threads on lines, and the commit it belongs to. At most 1,000 files; large and binary ones are only named.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `net`, `secrets` |
| Feature | `forge.item` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | Yes | The GitHub repository, as owner/name |
| `number` | `integer (>= 1)` | Yes | — |
| `part` | `enum: files \| commits \| checks \| threads` | Yes | — |
| `mode` | `enum: open \| copy \| refresh` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `enum: live \| copy \| none` | Yes | — |
| `checked` | `integer (>= 0)` | Yes | — |
| `partial` | `boolean` | Yes | — |
| `problem` | `enum (10)` | No | — |
| `until` | `integer (>= 0)` | No | — |
| `head` | `string (<= 64) \| null` | Yes | — |
| `files` | `array<object> (<= 1000)` | Yes | — |
| `commits` | `array<object> (<= 1000)` | Yes | — |
| `checks` | `array<object> (<= 2000)` | Yes | — |
| `threads` | `array<object> (<= 500)` | Yes | — |

### Read how a GitHub repository is doing (`forge.get-repository`)

The default branch, its newest commit and checks, whether it is private and whether the connected account may write.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `net`, `secrets` |
| Feature | `forge.health` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | Yes | The GitHub repository, as owner/name |
| `mode` | `enum: open \| copy \| refresh` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `enum: live \| copy \| none` | Yes | — |
| `checked` | `integer (>= 0)` | Yes | — |
| `partial` | `boolean` | Yes | — |
| `problem` | `enum (10)` | No | — |
| `until` | `integer (>= 0)` | No | — |
| `branch` | `string (<= 255) \| null` | Yes | — |
| `head` | `string (<= 64) \| null` | Yes | — |
| `checks` | `enum: none \| unknown \| pending \| success \| failure` | Yes | — |
| `private` | `boolean` | Yes | — |
| `writes` | `boolean` | Yes | — |

### Remember an act on its way to GitHub (`forge.keep-attempt`)

Notes on this device what was there before sending.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `forge.outbox` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `attempt` | `key(attempt)` | Yes | — |
| `mark` | `json` | Yes | — |

#### Answer

No output.

### Save GitHub device copies (`forge.keep-copies`)

Keep this connection’s readings on this device only.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `forge.snapshots` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `revision` | `integer (>= 1)` | Yes | — |

#### Answer

No output.

### Connect a GitHub item to a task (`forge.link-task`)

Give a task, or find one by repository and number and create it if absent. A waiting task needs the item closed or merged.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent |
| Feature | `forge.create-task` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | Yes | — |
| `number` | `integer (>= 1)` | Yes | — |
| `project` | `key(project)` | Yes | — |
| `task` | `key(task)` | No | — |
| `wait` | `boolean` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `task` | `key(task)` | Yes | — |

### List published notes (`forge.list-published`)

Published notes with their issue or pull request, and whether they changed since. Records from an earlier Orbit can’t be compared and are marked as unknown.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `forge.published-list` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `published` | `array<object> (<= 2000)` | Yes | — |

### Merge a pull request (`forge.merge-pull`)

Merge the commit on the screen into the target branch on the screen. Stops when either has changed.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `net`, `secrets` |
| Feature | `forge.merge` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `object` | Yes | — |
| `repository` | `string (<= 200)` | Yes | The GitHub repository, as owner/name |
| `number` | `integer (>= 1)` | Yes | Number of the issue or pull request |
| `seen` | `object` | Yes | — |
| `method` | `enum: squash \| merge \| rebase` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `commit` | `string (<= 64)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `account` | The GitHub account changed or is no longer connected. Nothing was sent. |
| `changed` | This changed on GitHub after you looked at it. Nothing was sent. |
| `denied` | GitHub doesn’t let this account do this here. |
| `gone` | It was deleted on GitHub. |
| `limited` | GitHub is limiting requests. Nothing was sent. |
| `missing` | GitHub doesn’t find it, or this account may not see it. |
| `offline` | You’re offline. Nothing was sent. |
| `refused` | GitHub refused this. |
| `unsure` | GitHub didn’t answer, so this may have been done. Trying again looks there first. |

### Open GitHub (`forge.open`)

Show a project's pull requests and issues.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `forge.view` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `project` | `key(project)` | No | — |
| `id` | `key(project)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

### Open the publish window (`forge.open-publish`)

Opens the window that publishes a note, with choices filled in if given. An agent can only prepare it; the person reads and presses.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `forge.publish-pr` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | No | Path of the note; without it the one that is open |
| `as` | `enum: pull \| issue` | No | As a pull request or as an issue |
| `repository` | `string (<= 200)` | No | — |
| `ticked` | `object` | No | — |
| `to` | `string (<= 255)` | No | The path in the repository, ending in .md |
| `into` | `integer (>= 1)` | No | The issue that is updated, or the own open pull request it goes into; a new one without it |
| `title` | `string (<= 256)` | No | Title of the issue or pull request |
| `message` | `string (<= 5000)` | No | The words of the pull request |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

### Publish to GitHub (`forge.publish-note`)

Sends the plan that was just read, no more and no less, and stops when anything of it has changed. Only the person can press it.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `net`, `secrets`, `files` |
| Feature | `forge.publish-pr` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `object` | Yes | — |
| `file` | `key(file)` | Yes | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | Yes | Path of the note |
| `as` | `enum: pull \| issue` | No | As a pull request or as an issue |
| `repository` | `string (<= 200)` | No | — |
| `ticked` | `object` | No | — |
| `to` | `string (<= 255)` | No | The path in the repository, ending in .md |
| `into` | `integer (>= 1)` | No | The issue that is updated, or the own open pull request it goes into; a new one without it |
| `title` | `string (<= 256)` | No | Title of the issue or pull request |
| `message` | `string (<= 5000)` | No | The words of the pull request |
| `sum` | `string (<= 64)` | Yes | Digest of all of this; hand it back unchanged when confirming |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `publication` | `key(publication)` | Yes | — |
| `as` | `enum: pull \| issue` | Yes | As a pull request or as an issue |
| `number` | `integer (>= 1)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `account` | The GitHub account changed or is no longer connected. Nothing was sent. |
| `changed` | This changed on GitHub after you looked at it. Nothing was sent. |
| `denied` | GitHub doesn’t let this account do this here. |
| `gone` | It was deleted on GitHub. |
| `in-review` | It is waiting for review. Publish it once it is approved. |
| `limited` | GitHub is limiting requests. Nothing was sent. |
| `missing` | GitHub doesn’t find it, or this account may not see it. |
| `no-destination` | Its project has no GitHub repository yet. |
| `no-note` | Only Markdown notes can be published. |
| `not-yours` | You can’t edit this note, so you can’t publish it. |
| `offline` | You’re offline. Nothing was sent. |
| `read-only` | This GitHub account may not write to the repository. |
| `refused` | GitHub refused this. |
| `signed-out` | Connect to GitHub first. |
| `stays-here` | It is in a private, archived or Orbit folder and stays in this vault. |
| `too-long` | An issue holds 65,536 characters. Publish it as a pull request. |
| `unconfirmed` | Somebody who is no maintainer changed where it goes. A maintainer has to confirm that first. |
| `unsure` | GitHub didn’t answer, so this may have been done. Trying again looks there first. |

### React to a GitHub item (`forge.react`)

Add or take back one’s own reaction.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `net`, `secrets` |
| Feature | `forge.reactions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `object` | Yes | — |
| `repository` | `string (<= 200)` | Yes | The GitHub repository, as owner/name |
| `number` | `integer (>= 1)` | Yes | Number of the issue or pull request |
| `reaction` | `enum (8)` | Yes | — |
| `on` | `boolean` | Yes | Whether it stands there afterwards |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `account` | The GitHub account changed or is no longer connected. Nothing was sent. |
| `changed` | This changed on GitHub after you looked at it. Nothing was sent. |
| `denied` | GitHub doesn’t let this account do this here. |
| `gone` | It was deleted on GitHub. |
| `limited` | GitHub is limiting requests. Nothing was sent. |
| `missing` | GitHub doesn’t find it, or this account may not see it. |
| `offline` | You’re offline. Nothing was sent. |
| `refused` | GitHub refused this. |
| `unsure` | GitHub didn’t answer, so this may have been done. Trying again looks there first. |

### Read GitHub issues and pull requests (`forge.read`)

Read a project repository by owner/name. Give a number for the body and thread. copy uses only this device. Check age, completeness and any problem.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `net`, `secrets` |
| Feature | `forge.lists` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `repository` | `string (<= 200)` | Yes | — |
| `number` | `integer (>= 1)` | No | — |
| `mode` | `enum: open \| copy \| refresh` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `source` | `enum: live \| copy \| none` | Yes | — |
| `checked` | `integer (>= 0)` | Yes | — |
| `partial` | `boolean` | Yes | — |
| `problem` | `enum (10)` | No | — |
| `until` | `integer (>= 0)` | No | — |
| `items` | `array<object> (<= 500)` | Yes | — |
| `conversation` | `array<object> (<= 200)` | Yes | — |

### Record a publication (`forge.record-publication`)

Notes which note was published as which issue or pull request. Publishing calls it by itself; the same place again updates its record.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person, or agent after confirmation |
| Feature | `forge.publish-record` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `file` | `key(file)` | Yes | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | Yes | Path of the note |
| `host` | `string (<= 200)` | Yes | — |
| `repository` | `string (<= 200)` | Yes | — |
| `as` | `enum: pull \| issue` | Yes | As a pull request or as an issue |
| `number` | `integer (>= 1)` | Yes | — |
| `to` | `string (<= 1000)` | No | The path in the repository; an issue has none |
| `ticked` | `object` | No | — |
| `login` | `string (<= 100)` | Yes | — |
| `sum` | `string (<= 64)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `publication` | `key(publication)` | Yes | — |

### Resolve or reopen a review thread (`forge.resolve-thread`)

Mark the thread on a line of a pull request as resolved, or open it again. An agent needs the person’s yes each time.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; uses `net`, `secrets` |
| Feature | `forge.threads` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `object` | Yes | — |
| `repository` | `string (<= 200)` | Yes | The GitHub repository, as owner/name |
| `number` | `integer (>= 1)` | Yes | Number of the issue or pull request |
| `title` | `string (<= 1024)` | Yes | Its title as it is now; nothing is done when GitHub has another |
| `thread` | `string (<= 256)` | Yes | The thread, from forge.get-pull |
| `path` | `string (<= 1000)` | Yes | The file it stands in; nothing is done when it stands elsewhere |
| `line` | `integer (>= 0) \| null` | Yes | Its line; null when that is gone |
| `resolved` | `boolean` | Yes | Whether it is resolved afterwards |

#### Answer

No output.

#### Refusals

| Code | Meaning |
| --- | --- |
| `account` | The GitHub account changed or is no longer connected. Nothing was sent. |
| `changed` | This changed on GitHub after you looked at it. Nothing was sent. |
| `denied` | GitHub doesn’t let this account do this here. |
| `gone` | It was deleted on GitHub. |
| `limited` | GitHub is limiting requests. Nothing was sent. |
| `missing` | GitHub doesn’t find it, or this account may not see it. |
| `offline` | You’re offline. Nothing was sent. |
| `refused` | GitHub refused this. |
| `unsure` | GitHub didn’t answer, so this may have been done. Trying again looks there first. |

### Review a pull request (`forge.review-pull`)

Give a verdict on the commit that is on the screen. Nothing is sent after a push, another target branch or closing. One’s own pull request can only be commented on.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person only; uses `net`, `secrets` |
| Feature | `forge.review` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `object` | Yes | — |
| `repository` | `string (<= 200)` | Yes | The GitHub repository, as owner/name |
| `number` | `integer (>= 1)` | Yes | Number of the issue or pull request |
| `seen` | `object` | Yes | — |
| `verdict` | `enum: approve \| changes \| comment` | Yes | — |
| `text` | `string (<= 65536)` | Yes | The words exactly as they go out, in Markdown |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `integer (>= 1)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `account` | The GitHub account changed or is no longer connected. Nothing was sent. |
| `changed` | This changed on GitHub after you looked at it. Nothing was sent. |
| `denied` | GitHub doesn’t let this account do this here. |
| `gone` | It was deleted on GitHub. |
| `limited` | GitHub is limiting requests. Nothing was sent. |
| `missing` | GitHub doesn’t find it, or this account may not see it. |
| `no-words` | Say what should change. |
| `offline` | You’re offline. Nothing was sent. |
| `own` | This is your own pull request. |
| `refused` | GitHub refused this. |
| `unsure` | GitHub didn’t answer, so this may have been done. Trying again looks there first. |

### Settle an act on GitHub (`forge.settle-attempt`)

It is known what became of it, so the note on this device goes.

| Property | Value |
| --- | --- |
| Kind | Silent device write |
| Rights | Person or agent |
| Feature | `forge.outbox` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `attempt` | `key(attempt)` | Yes | — |

#### Answer

No output.

### Change a GitHub item (`forge.update-item`)

Close or reopen, mark as ready for review, add or remove a label, assign it to oneself or ask for a review. An agent needs the person’s yes each time.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person, or agent after confirmation; uses `net`, `secrets` |
| Feature | `forge.actions` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `account` | `object` | Yes | — |
| `repository` | `string (<= 200)` | Yes | The GitHub repository, as owner/name |
| `number` | `integer (>= 1)` | Yes | Number of the issue or pull request |
| `title` | `string (<= 1024)` | Yes | Its title as it is now; nothing is done when GitHub has another |
| `change` | `union (5)` | Yes | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `already` | `boolean` | Yes | It was so before |

#### Refusals

| Code | Meaning |
| --- | --- |
| `account` | The GitHub account changed or is no longer connected. Nothing was sent. |
| `changed` | This changed on GitHub after you looked at it. Nothing was sent. |
| `denied` | GitHub doesn’t let this account do this here. |
| `gone` | It was deleted on GitHub. |
| `limited` | GitHub is limiting requests. Nothing was sent. |
| `missing` | GitHub doesn’t find it, or this account may not see it. |
| `no-label` | The repository has no such label. |
| `no-user` | GitHub knows no such user. Nobody was asked. |
| `offline` | You’re offline. Nothing was sent. |
| `only-pull` | Only a pull request can do this. |
| `refused` | GitHub refused this. |
| `unsure` | GitHub didn’t answer, so this may have been done. Trying again looks there first. |

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `forge.account-pinned` | Keep GitHub reads with one account | `forge.auth-source`, `forge.change-account` | Access tokens stay in the keychain of the system. End the old connection. A new token can only be entered in the window. |
| `forge.publish-record` | Track publication records across renames | `forge.record-publication` | Notes which note was published as which issue or pull request. Publishing calls it by itself; the same place again updates its record. |
| `forge.snapshots` | Show the device copy first | `forge.keep-copies` | Keep this connection’s readings on this device only. |
