# Reviews (`review`)

English | [简体中文](review.zh-CN.md) | [Reference index](README.md)

Tracks review rounds on a note by its lasting file key, approves one version, requests changes with a reason, and flags later edits without Git.

| Property | Value |
| --- | --- |
| Module | `review` |
| Needs | [`detail`](detail.md), [`document`](document.md), [`editor`](editor.md) |
| Availability | Can be switched off; Personal space |
| Platforms | 26 all, 2 different ([details](platforms.md)) |

## Commands

| ID | Name | Shortcut | Operation | When |
| --- | --- | --- | --- | --- |
| `review.approve` | Approve | — | `review.approve` | A note is open |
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
