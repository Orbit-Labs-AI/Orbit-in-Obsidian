# Reviews (`review`)

English | [简体中文](review.zh-CN.md) | [Reference index](README.md)

Tracks review rounds on a note by its lasting file key, approves one version, requests changes with a reason, and flags later edits without Git.

| Property | Value |
| --- | --- |
| Module | `review` |
| Needs | [`detail`](detail.md), [`document`](document.md), [`editor`](editor.md) |
| Availability | Can be switched off |
| Platforms | 26 all, 2 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `review.approve` | Approve | — | `review.approve` | A note is open |
| `review.open-list` | Show notes to review in the panes | — | `review.open-list` | — |
| `review.open-new` | Ask for a review | — | `review.open-new` | A note is open; Team space |
| `review.reopen` | Reopen review | — | `review.reopen` | A note is open |
| `review.submit` | Submit for review | — | `review.submit` | A note is open |

## Operations

### Approve (`review.approve`)

Approves the version of a note that the person saw and keeps its text, so later edits show up by themselves. Only a person can do this.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; uses `files` |
| Feature | `review.approve` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | No | Review key (review:…) |
| `file` | `key(file)` | No | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | No | Vault-relative note path |
| `version` | `string (<= 64)` | No | The version that was seen, from review.check or review.list; without it the one that stood on this screen last |
| `reason` | `string (<= 4000)` | No | Optional note |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | Yes | Review key (review:…) |
| `file` | `key(file)` | Yes | Lasting file key (file:…) |
| `round` | `integer (1..100000)` | Yes | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn` | Yes | — |
| `version` | `string (<= 64)` | Yes | Digest of the whole note text |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed since you looked at it. Check what changed before deciding. |
| `deleted` | This note has been deleted. |
| `folder` | Only notes can be reviewed, not folders. |
| `no-note` | This note cannot be found. |
| `no-target` | Name a note path, file key or review key. |
| `on-its-way` | This note is still syncing. Try again in a moment. |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### Check review status (`review.check`)

Returns the current review state, round, reason, any competing decision and version verification for a note, without Git.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `review.check` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | No | Review key (review:…) |
| `file` | `key(file)` | No | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | No | Vault-relative note path |
| `withText` | `boolean` | No | Include the text that the caller last answered, or that was approved, and the present one for comparison |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `exists` | `boolean` | Yes | — |
| `approved` | `boolean` | Yes | — |
| `review` | `key(review) \| null` | Yes | Review key (review:…) |
| `file` | `key(file) \| null` | Yes | Lasting file key (file:…) |
| `path` | `string (<= 1000) \| null` | Yes | Vault-relative note path |
| `title` | `string (<= 300)` | Yes | — |
| `fileState` | `enum: here \| on-its-way \| deleted \| unknown` | Yes | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn \| null` | Yes | — |
| `round` | `integer (1..100000) \| null` | Yes | — |
| `currentVersion` | `string (<= 64) \| null` | Yes | Digest of the whole note text |
| `approvedVersion` | `string (<= 64) \| null` | Yes | Digest of the whole note text |
| `reason` | `string (<= 4000)` | Yes | — |
| `note` | `string (<= 2000)` | Yes | — |
| `waiting` | `boolean` | Yes | — |
| `since` | `date-time \| null` | Yes | — |
| `holding` | `object \| null` | Yes | — |
| `others` | `array<object> (<= 200)` | Yes | — |
| `askedBy` | `object \| null` | Yes | Who asked; alone only an agent is named |
| `people` | `array<object> (<= 250)` | Yes | Who is asked and what each has answered; empty alone |
| `turn` | `array<string (<= 80)> (<= 50)` | Yes | Whose turn it is |
| `enough` | `enum: one \| every` | Yes | — |
| `due` | `date \| null` | Yes | — |
| `can` | `array<enum (8)> (<= 8)` | Yes | What the caller may do now |
| `seen` | `boolean` | No | The caller has had this version on this screen; without it nobody knows |
| `answered` | `string (<= 64) \| null` | Yes | The version that the caller answered last; null when he hasn’t answered, or nobody knows for which one |
| `answeredText` | `string (<= 2000000) \| null` | No | The text that the caller answered last, else the one that was approved; null when none was kept |
| `currentText` | `string (<= 2000000) \| null` | No | — |
| `revision` | `string (<= 20000) \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-target` | Name a note path, file key or review key. |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### Hand in finished work (`review.hand-in`)

Called once by an agent that has finished: one sentence of summary with the notes, tasks and decisions to look at. Each note is submitted for review, and one that couldn’t be says why. Tasks and decisions are only named.

| Property | Value |
| --- | --- |
| Kind | External action |
| Rights | Person or agent; uses `files` |
| Feature | `review.agent-notice` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `summary` | `string (<= 200)` | Yes | One sentence of summary |
| `text` | `string (<= 10000)` | No | More about it, in Markdown |
| `notes` | `array<string (<= 1000)> (<= 20)` | No | — |
| `tasks` | `array<string> (<= 20)` | No | — |
| `decisions` | `array<string> (<= 20)` | No | — |
| `people` | `array<string (<= 80)> (<= 50)` | No | Which members should review it; an agent that names nobody asks its own person |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `submitted` | `array<key(review)> (<= 20)` | Yes | — |
| `skipped` | `array<object> (<= 20)` | Yes | — |
| `message` | `key(message) \| null` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `empty` | Write one sentence of summary and name what there is to look at. |
| `unknown-person` | This member can’t be found, or has left the team. |

#### Example

```json
{
  "input": {
    "summary": "The rollout plan is ready",
    "notes": [
      "Notes/Plan.md"
    ]
  }
}
```

### List reviews (`review.list`)

Lists reviewed notes with their current state, round, reason and whether they wait for you, waiting ones first.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `review.list` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `states` | `array<enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn> (<= 10)` | No | — |
| `waitingOnly` | `boolean` | No | Only notes waiting for your action |
| `askedByMe` | `boolean` | No | Only reviews I asked for in this round (in a team) |
| `person` | `string (<= 80)` | No | Only reviews whose turn it is now for this member (in a team) |
| `search` | `string (<= 200)` | No | Filter by path, title, reason or note |
| `limit` | `integer (1..500)` | No | — |
| `after` | `key(review)` | No | Review key (review:…) |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `reviews` | `array<object> (<= 500)` | Yes | — |
| `more` | `key(review) \| null` | Yes | Review key (review:…) |

#### Example

```json
{
  "input": {
    "waitingOnly": true
  }
}
```

### List the steps of a review (`review.list-steps`)

Lists what happened to a note under review in order: requests, answers, changes of the note, comments and replies. A source that can’t be read is named.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `review.trajectory` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | No | Review key (review:…) |
| `file` | `key(file)` | No | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | No | Vault-relative note path |
| `kinds` | `array<enum (12)> (<= 20)` | No | — |
| `limit` | `integer (1..500)` | No | — |
| `before` | `string (<= 400)` | No | Earlier ones: the id of the last step of the page before |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `steps` | `array<object> (<= 500)` | Yes | — |
| `more` | `boolean` | Yes | — |
| `missing` | `array<object> (<= 10)` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | This note cannot be found. |
| `no-target` | Name a note path, file key or review key. |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### Open note for review (`review.open`)

Opens the reviewed note in its own tab without opening private or system paths.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; uses `files` |
| Feature | `review.copy-link` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `path` | `string (<= 1000)` | Yes | Vault-relative note path |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `folder` | Only notes can be reviewed, not folders. |
| `no-note` | This note cannot be found. |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md"
  },
  "output": {
    "shown": "here"
  }
}
```

### Show notes to review in the panes (`review.open-list`)

Shows the notes that wait for you in place of the files of a pane; once more brings the files back.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent |
| Feature | `review.explorer-list` |

#### Input

No input.

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Example

```json
{
  "input": {},
  "output": {
    "shown": "here"
  }
}
```

### Ask for a review (`review.open-new`)

Opens a small dialog to choose who reviews the note, by when and how many have to approve. Nothing is written yet.

| Property | Value |
| --- | --- |
| Kind | Read |
| Rights | Person or agent; Team space |
| Feature | `review.ask` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | No | Review key (review:…) |
| `file` | `key(file)` | No | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | No | Vault-relative note path |
| `people` | `array<string (<= 80)> (<= 50)` | No | Which members should review it; an agent that names nobody asks its own person |
| `enough` | `enum: one \| every` | No | — |
| `due` | `date \| null` | No | The day by which it should be looked at; null takes the day away |
| `note` | `string (<= 2000)` | No | — |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `shown` | `enum: here \| offered` | Yes | — |

#### Refusals

| Code | Meaning |
| --- | --- |
| `no-note` | This note cannot be found. |
| `no-target` | Name a note path, file key or review key. |
| `private` | A private note stays with you, so nobody else can review it. |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### Reopen review (`review.reopen`)

Places an approved note back into review for a new round. Only a person can do this.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; uses `files` |
| Feature | `review.reopen` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | No | Review key (review:…) |
| `file` | `key(file)` | No | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | No | Vault-relative note path |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | Yes | Review key (review:…) |
| `file` | `key(file)` | Yes | Lasting file key (file:…) |
| `round` | `integer (1..100000)` | Yes | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn` | Yes | — |
| `version` | `string (<= 64)` | Yes | Digest of the whole note text |

#### Refusals

| Code | Meaning |
| --- | --- |
| `deleted` | This note has been deleted. |
| `folder` | Only notes can be reviewed, not folders. |
| `no-note` | This note cannot be found. |
| `no-review` | This note has no review yet. |
| `no-target` | Name a note path, file key or review key. |
| `not-approved` | Only an approved note can be reopened. |
| `on-its-way` | This note is still syncing. Try again in a moment. |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md"
  }
}
```

### Mark revised (`review.revise`)

Marks a note as revised after the requested changes were made, so the next round waits for re-review.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; uses `files` |
| Feature | `review.revised` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | No | Review key (review:…) |
| `file` | `key(file)` | No | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | No | Vault-relative note path |
| `note` | `string (<= 2000)` | No | Optional summary of what changed |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | Yes | Review key (review:…) |
| `file` | `key(file)` | Yes | Lasting file key (file:…) |
| `round` | `integer (1..100000)` | Yes | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn` | Yes | — |
| `version` | `string (<= 64)` | Yes | Digest of the whole note text |

#### Refusals

| Code | Meaning |
| --- | --- |
| `deleted` | This note has been deleted. |
| `folder` | Only notes can be reviewed, not folders. |
| `no-note` | This note cannot be found. |
| `no-review` | This note has no review yet. |
| `no-target` | Name a note path, file key or review key. |
| `not-sent-back` | Nobody has requested changes to this note, so it can’t be marked as revised. |
| `on-its-way` | This note is still syncing. Try again in a moment. |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md",
    "note": "Added the missing table"
  }
}
```

### Request changes (`review.send-back`)

Requests changes to the current version of a note, with a reason. Only a person can do this.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person only; uses `files` |
| Feature | `review.changes` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | No | Review key (review:…) |
| `file` | `key(file)` | No | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | No | Vault-relative note path |
| `version` | `string (<= 64)` | No | The version that was seen, from review.check or review.list; without it the one that stood on this screen last |
| `reason` | `string (<= 4000)` | Yes | What should change, and why |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | Yes | Review key (review:…) |
| `file` | `key(file)` | Yes | Lasting file key (file:…) |
| `round` | `integer (1..100000)` | Yes | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn` | Yes | — |
| `version` | `string (<= 64)` | Yes | Digest of the whole note text |

#### Refusals

| Code | Meaning |
| --- | --- |
| `changed` | This note changed since you looked at it. Check what changed before deciding. |
| `deleted` | This note has been deleted. |
| `folder` | Only notes can be reviewed, not folders. |
| `no-note` | This note cannot be found. |
| `no-reason` | Say what should change when you request changes. |
| `no-target` | Name a note path, file key or review key. |
| `on-its-way` | This note is still syncing. Try again in a moment. |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md",
    "reason": "Clarify section 2"
  }
}
```

### Submit for review (`review.submit`)

Submits a note for review so it waits for you at the top of the page and in review lists.

| Property | Value |
| --- | --- |
| Kind | Write |
| Rights | Person or agent; uses `files` |
| Feature | `review.request` |

#### Input

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | No | Review key (review:…) |
| `file` | `key(file)` | No | Lasting file key (file:…) |
| `path` | `string (<= 1000)` | No | Vault-relative note path |
| `note` | `string (<= 2000)` | No | Optional note on what changed |

#### Answer

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `review` | `key(review)` | Yes | Review key (review:…) |
| `file` | `key(file)` | Yes | Lasting file key (file:…) |
| `round` | `integer (1..100000)` | Yes | — |
| `state` | `enum: waiting \| sent-back \| revised \| approved \| changed \| withdrawn` | Yes | — |
| `version` | `string (<= 64)` | Yes | Digest of the whole note text |

#### Refusals

| Code | Meaning |
| --- | --- |
| `already-approved` | This version is already approved. Only a person can reopen an unchanged note. |
| `deleted` | This note has been deleted. |
| `folder` | Only notes can be reviewed, not folders. |
| `no-note` | This note cannot be found. |
| `no-target` | Name a note path, file key or review key. |
| `on-its-way` | This note is still syncing. Try again in a moment. |

#### Example

```json
{
  "input": {
    "path": "Notes/Plan.md",
    "note": "Drafted the rollout section"
  }
}
```

## Plain features

| Feature | Name | Declarations | Description |
| --- | --- | --- | --- |
| `review.list` | List active reviews for agents and inbox | `review.list` | Lists reviewed notes with their current state, round, reason and whether they wait for you, waiting ones first. |
