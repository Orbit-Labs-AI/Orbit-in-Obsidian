---
added: 2026-11-15
updated: 2026-12-23
---

# Agent bridge reference

English | [简体中文](agent-bridge-reference.zh-CN.md)

With one command an agent reads and changes a vault that is open in Obsidian. This page describes all 114 requests: what each one changes, who may send it, what it answers and when it refuses. The rules behind them stand on the contract pages that are named here. The text of a page is no matter of the bridge: an agent writes it in the file. It never writes the files in `Collaboration/` itself, except in `Collaboration/reports`.

Source: `Obsidian/orbit-core/node/agent.mjs`, `Obsidian/orbit-core/runtime/request-errors.js`, `Obsidian/orbit-identity/src/request-router.js`, `Obsidian/orbit-decisions/src/agent.js`, `Obsidian/orbit-notify/src/agent-board.js`, `Obsidian/orbit-notify/src/notices.js` and `plugin.js` in the `src` folders of Orbit Notify, Sync, Projects and Cards. The columns of parameters and the table of codes are written by `bridge-reference.mjs --write` in `Obsidian/orbit-collab-core/test/helpers`.

## Sending a request

```bash
node Obsidian/orbit-collab-core/agent.mjs --vault <registered-name> --path <absolute-vault-root> --input <request.json> [--mode collab|personal|auto]
```

1. The request is a file with one JSON object in UTF-8, at most 1 MiB. `operation` names the request, the other fields are its parameters, as in `{"operation":"document.author","path":"Notes/Plan.md","member":"bob"}`. A request cannot stand on the command line.
2. `--vault` is the name that the vault has in Obsidian's own CLI, `--path` its top folder. If these are two different vaults, nothing is sent.
3. Obsidian has to run with this vault, with its CLI turned on and the plugins of Orbit enabled.
4. The beginning of the name chooses the plugin: `decision.` is for Orbit Decisions, `notify.` for Orbit Notify, `sync.` for Orbit Sync, `projects.` for Orbit Projects, `cards.` for Orbit Cards, everything else for Orbit Identity.
5. `--mode` matters only with the Personal edition. With `personal` it gets all requests except `notify.`, `projects.` and `cards.`; with `auto`, the default, those whose plugin of the Team edition is not loaded.
6. No text of a request passes through Obsidian's CLI. The bridge writes it into a temporary folder; Obsidian checks its SHA-256, carries it out and leaves the answer there. The bridge waits 120 seconds for it.

## Answers and refusals

1. After a success the command prints the answer of the plugin as JSON, with no envelope around it, and ends with 0.
2. Otherwise it writes one line to the error output and ends with 1: `Orbit agent request [<code>]: <message>`. If the plugin has a word of its own for the reason, such as `stale`, it follows as `[<code>/<detail>]`.
3. Decide by the code. The message is for people, in the language of the interface or in English.

| Code | Meaning |
| --- | --- |
| `INVALID_ARGUMENT` | A parameter is missing, unknown or invalid, a path among them that climbs out of the vault or starts at its root. Fix the request; do not send it unchanged again. |
| `UNKNOWN_OPERATION` | No plugin of this build answers the operation. |
| `FORBIDDEN` | The operator may not do this: the edit rules, a protected page, the page's or folder's owners, the maintainers or the tie-breaker decide. |
| `HIDDEN_PATH` | The path lies where agents do not work: a hidden, archived or private folder, or a path that the settings or the protocol exclude. |
| `NOT_FOUND` | The item does not exist, or no longer exists. |
| `CONFLICT` | The item changed during the request, or its state does not allow the action now. Read it again, then decide. |
| `NOT_READY` | The vault or the plugin is not ready: the identity, the store, the shared log or the rules are loading or need repair. |
| `PLUGIN_DISABLED` | The plugin that answers the operation is disabled, or older than the operation needs. |
| `TRANSPORT_ERROR` | The request did not reach the plugin, or its result did not come back. Do not repeat a write before you read its state. |
| `FAILED` | Any other failure. Read the message; do not repeat a write whose result is unknown. |

4. After `TRANSPORT_ERROR` a write may have happened. Read the item before you repeat anything.
5. Not every refusal has the right code yet. `FAILED` also comes when nothing was written, for example in `document.create`, `document.update`, `task.`, `review.`, `lifecycle.`, in archiving, deleting and restoring, in `workspace.canvas`, `board.layout.set`, `comment.open`, `projects.set`, `sync.access` and `notify.resend`. The message then names the reason. If it says that something has changed, read it again and decide anew; for a missing right, ask the people in charge.
6. `document.create` and `document.update` answer `NOT_READY` when a path leaves the vault or is missing.

## Rules for all requests

1. The operator is the member on whose computer the agent works. The agent acts for this member and may do what this member may do, not more. No request takes the name of another member who acts.
2. Some decisions belong to people. An agent never votes, approves a page, breaks a tie or chooses what becomes of other people's work by itself. The sections name the requests that it sends only when a person has decided.
3. A parameter that a request does not take is refused and named, so a typing error is never ignored.
4. Paths begin at the top of the vault and use `/` on every system: `Notes/Plan.md`. Hidden folders, private ones and archives are closed, mostly with `HIDDEN_PATH`; only the requests of Orbit Cards work there too.
5. Read before you write. Take IDs and versions only from answers. A write names the version that it is based on: `expectedHeads` holds the `heads` of the item, `expectedHash` and `expectedSourceHash` the `documentHash` of the page. If somebody has changed it since, nothing is written. `comment.select` with only a `path` gives the `documentHash` of a page.
6. `agent` is `{ "harness": "Claude Code", "model": "Opus 5.5" }`, two texts of 1 to 40 characters without `@` and line breaks. What is written then shows the agent beside the operator. Give it wherever a request takes it.
7. A request that takes `dryRun` only says what it would do, unless `dryRun` is `false`. Show that to the person first.

## People and team

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `identity.get` | none | `{ actor, members }`: the login of the operator, and all members with `id` (the login), `label` (the alias), `aliases` and `joined` |
| `team.get` | none | `tieBreaker`, `decisionFormat`, who changed them and when; `problem` if the file is not valid; `readiness`: whose devices read decision format 2; `admins`: the maintainers |
| `team.set` | `tieBreaker`, `decisionFormat`, `force` | Changes these settings and answers with them. For the tie-breaker; for everybody while there is none. `decisionFormat` goes from 1 to 2 and never back, and only when every member has a device for it or with `force: true`. Only when a person asks for it |

## Pages

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `document.create` | `path`, `content`, `authorship` | Makes a page from `content` and adds its properties: `Author` is `agent`, `Owner` the operator. With `authorship: "operator"` the operator is the author. Answers `{ path, authors }`. The folder has to be there; an existing page is never overwritten |
| `document.update` | `path`, `patch`, `expectedHash`, `policyRevision` | Changes fields of a page, see rule 2. `expectedHash` is required. Answers `{ path, documentHash, policyRevision }` |
| `document.author` | `path`, `member` | Adds a member to `Author`. Answers `{ path, authors }` |
| `document.authors` | `path`, `add`, `remove`, `set` | The same for several: `add`, `remove`, or `set` for the whole list; `agent` is allowed |
| `document.reviewers` | `path`, `set` | Sets `Reviewer` to the whole list `set`: members, never `agent`; `[]` removes all. Answers `{ path, reviewers }` |
| `document.owner` | `path`, `to` | Hands the page to the member `to`. For its owner, for a maintainer, and for its authors when it has no owner. Answers `{ path, owner }` |
| `document.normalize` | `path`, `final` | Puts the properties of a page in order. Answers `{ path, kind, changed, changes, details, kept, missing }`; what is `missing` it only names. `final: true` also replaces the properties of old builds |
| `document.normalizeAll` | `dryRun`, `final`, `folder`, `limit` | The same for all pages, or for those below `folder`, at most `limit`. Answers `totals` and in `rows` each page with something to report. To apply it is for maintainers |

1. Unless a row says otherwise, these requests are for everybody who may edit the page, or create it there. [People and pages](contract/people-and-pages.md#the-seven-properties) explains the properties and the shared record.
2. `document.update` takes in `patch` the fields `priority`, `permission`, `editors`, `assignees` and `decisionId`; they go into the shared record of the page. Only the owner and the maintainers change `permission` and `editors`. A page with `orbit_kind: document-task` also takes the [fields of a task](#tasks-and-mentions), except `links` and `mentions`, in its properties.
3. `policyRevision` is the version of the shared record, from `workspace.query` or an earlier answer, `""` if there is none. When it is given and the record has changed, the answer is `CONFLICT`.
4. If `document.update` says that the note was saved but not the shared settings, read both again before the next try.

## Folder rules

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `access.get` | none | `{ file, enforce, rules, errors }`: the rules of the team. They bind only while `enforce` is `true` |
| `access.check` | `action`, `path`, `actor`, `to` | Whether the operator, or the member `actor`, may do something: `{ ok, reason, owners, enforced, effective }`. `action` is `edit`, `create`, `rename`, `move`, `delete` or `manage`, `to` the new path |
| `access.set` | `path`, `rule` | Sets the rule of a folder (`Notes/`) or a page: `{ owners, editors, duty }`. `editors: ["*"]` lets everybody edit; without `editors` the folder above decides. For maintainers. Answers all rules |
| `access.remove` | `path` | Removes this rule. For maintainers. Answers all rules |

1. Ask `access.check` before you write into a file. It weighs the folder rules, the protected paths and the permission of the page. It does not look for archives, private and hidden folders: these are closed as well.
2. `reason` is `folder`, `document`, `protected`, `manage`, `loading` or `unknown`, and `owners` names whom to ask. If `ok` and `enforced` are both `false`, the rule is only advice.
3. Nothing stops a program from writing a file against the rules, but it does not reach the team: Orbit Sync holds the change back, and undoes it in a protected place. See [Sync](#sync).

## Archive, delete, restore

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `lifecycle.impact` | `action`, `paths`, `choices` | What would go with these pages and folders; changes nothing. `action` is `archive` (default) or `delete`. `items` have a `key`, a `title`, the `choice` that stands and in `may` what is allowed; `attachments` and `links` follow |
| `document.archive` | `paths`, `choices`, `to`, `dryRun`, `agent` | Moves pages and folders into the archive with what belongs to them. `to` is the new place there, for exactly one path. Answers `{ dryRun, operation, impact }` |
| `document.delete` | `paths`, `choices`, `dryRun`, `agent` | The same, but the files go to the trash that Obsidian is set to. A decision or thread is deleted only when `choices` says so, else archived |
| `document.restore` | `path`, `operationId`, `accept`, `dryRun` | Brings back an archived page with what went with it, by its old or its present `path` or by `operationId`; for a deleted page that is back already, what went with it. See rule 4 |
| `lifecycle.retry` | `operationId` | Tries the open steps of a `partial` operation again, at once, without a dry run. For the member who ran it and the maintainers. Answers the operation |
| `lifecycle.settle` | `choices`, `dryRun`, `agent` | Archives or keeps items whose pages went without Orbit, for example through Git. `choices` takes `keep` and `archive`. Answers `{ dryRun, impact, operation }` |
| `lifecycle.scan` | none | Looks for problems and changes nothing: `{ at, counts, findings }` |
| `lifecycle.collect` | `dryRun` | Removes this device's whiteboard places of tasks that are gone and `.tmp` files of operations older than 1 day. The dry run lists them in `positions` and `temporary`, the real one gives the numbers |
| `lifecycle.health` | `refresh` | The last check of this device: `state` (`ok`, `attention` or `failed`), `findings` (at most 20), `needPerson`, `registries` and `errors`. `refresh: true` checks now |
| `lifecycle.log` | `since`, `limit`, `device` | `entries`: what devices repaired by themselves, each with `undo`; `operations`: archives, deletions and restores; `problems`: lines that cannot be read. The newest first. `since` is an ISO time, `device` the ID of one device, `limit` 1 to 500, 100 by default |

1. The right to every file is needed, also below a folder; otherwise nothing is done. The archive itself, the store and folders around it are refused.
2. Show the dry run to the person in charge. `choices` is `{ "<key>": "keep" }` with `keep`, `archive` or `delete`, for attachments with the key `attachment:<path>`. A choice with an unknown key, for an item that is `fixed`, or that `may` does not allow is ignored: look at the `choice` of each item in the dry run. An agent never chooses by itself, nor does it `accept` a file.
3. `operation.state` is `applied`, or `partial` when something stayed; `errors` says what and why.
4. The dry run of `document.restore` lists `moves` (what comes back), `here` (what is back already), `missing` (what is gone; get it from the trash or from Git first), `settings` (pages whose permission and priority apply again), `items` and `attachments`. `unsure` are files that Orbit cannot prove to be the recorded ones, with a `reason`: they stay unless a person has looked at them and `accept` names their paths. The real run answers `operations`, and in `left` what stayed.
5. [Document lifecycle](contract/lifecycle.md#what-belongs-to-a-page) says what belongs to a page, and also [what each finding means](contract/lifecycle.md#what-devices-do-by-themselves).

## Reviews

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `review.list` | none | The pages under review, the last changed first: `path`, `title`, `state`, `round`, `reviewers`, `requester`, `decisionId`, and for the operator `canReview`, `canRevise`, `canRequest`, `waiting` and `next` |
| `review.request` | `path` | Asks the reviewers for a review and adds what is missing for it in the page. An approved page starts a new round; a review under way goes on unchanged. Answers the page as in `review.list` |
| `review.revised` | `path` | Says that the requested changes are done, and starts the next round. Only in the state `changes-requested`. Answers the same |
| `review.timeline` | `path` | The history of a page: `{ path, title, review, events, lanes, notes }`, with commits, steps, verdicts and comments |

1. No request approves a page or asks for changes. That is for the reviewers.
2. The way to a review: write the page, set the reviewers with `document.reviewers`, send `review.request`, and at the end of the task one `notify.review` with all `paths`.
3. `review.request` is for the reviewers, the authors, everybody who may edit the page, and the member who asked before when only an agent is named as author. Others get `FORBIDDEN`. A page without a reviewer cannot be reviewed.
4. `bannerPending: true` means: the step counts, only the line in the page is not written yet. Do not send it again.
5. A copy of a page, and an approved page that was deleted and written anew, get a review of their own with the next request. A review without an approval goes on: when its page was written anew under the same name, the next `review.request` belongs to the same review. See [which page a review belongs to](contract/reviews.md#which-page-a-review-belongs-to).

## Tasks and mentions

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `workspace.query` | `member`, `status`, `kind`, `text`, `includeArchived` | Tasks, to-dos and mentions from the pages, the newest first. `member` is a login or `@me`: what concerns this member. `kind` is `task`, `todo`, `document-task`, `mention` or `request`. `text` looks in title and path. `includeArchived` adds archived tasks |
| `workspace.scan` | none | Reads changed pages now. Answers `{ items, diagnostics, quarantined, persistence }`: how many items, and the pages that are set aside because they cannot be read |
| `workspace.canvas` | `ids`, `title` | Writes 1 to 200 items into a new canvas in the store. Answers `{ path, count, snapshot }` |
| `task.create` | `values` | Makes a task in the task page of the first assignee, else of the operator. `values` needs a `title`; `children` makes subtasks, at most 100 of `{ id }` or `{ title }`. Answers the task; its `children` say for each whether it is `ok` |
| `task.update` | `id`, `patch`, `expectedHeads` | Changes the fields in `patch`; a list replaces the whole old list. Answers the task |
| `task.toggle` | `id`, `expectedHeads`, `done` | Completes a task or to-do, or opens it again. With `done` it does nothing when that is the state already. Answers the task |
| `task.accept` | `id`, `values` | Makes a task from a mention or request; its text stays in the page. If one was made before, answers that one. `values` may hold `title`, `description`, `assignees`, `priority`, `due`, `labels`, `project`, `cycle` and `status` |
| `task.link` | `id`, `taskId`, `expectedHeads` | Says that the task `taskId` deals with the mention `id`. The mention first gets a lasting ID in its page; if the page cannot take one, the link is made all the same, but ends when the text or the path changes. `expectedHeads` are those of the task. Answers the task |
| `task.unlink` | `id`, `taskId`, `expectedHeads` | Takes that back, also when the mention is gone |
| `board.layout.get` | none | The whiteboard: `{ nodes, revision }`, each node with `id`, `x`, `y` and `at` |
| `board.layout.set` | `nodes` | Moves cards: `nodes` of `{ id, x, y, at, base }`. `base` is the position that you saw, or `null`. If a card was moved since, it stays and stands under `conflicts`. Answers `{ path, changed }` |

1. An item has an `id`, its `heads`, the fields in `values`, the `assignees`, and in `source` the `path`, the `line`, the `documentHash` and the `policyRevision` of its page. `relatedIds` holds the related tasks of both sides, `related` only those that are stored with this task.
2. The fields of a task are `title`, `description`, `status`, `assignees`, `priority`, `due`, `labels`, `project`, `cycle`, `parentId`, `blockedBy`, `related`, `links`, `mentions`, `decisionId`, `permission`, `editors`, `rank` and `archived`. [Tasks and mentions](contract/tasks.md#a-task-page) has their values.
3. A task is changed by those whom its `permission` lets, `permission` and `editors` only by its owner and the maintainers.
4. An ID can end when the text around a to-do or mention changes. Query again before each write.
5. `links` shows where each [linked page](contract/tasks.md#linked-pages) is now. While the note still has an earlier path, `movedLinks` names it. Send the links that stay as they are shown: each keeps the page that it means.

## Comments

Orbit Comments answers these requests and has to be enabled. Everybody who sees a page may comment there, also without the right to edit it; in the archive no agent comments. [Comments](contract/comments.md#threads) explains threads and passages.

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `comment.threads` | `path`, `state`, `author`, `writer`, `since`, `limit`, `cursor`, `document` | The threads on pages, the last active first: `{ threads, next, total, revision }`. `path` may be an earlier name of the page; `state` is `open`, `resolved` or `all` (default); `author` a login; `writer` `agent`, `human` or `any`; `since` an ISO time; `document` `live` (default), `archived`, `deleted` or `any`; `limit` 1 to 100, 50 by default. `next` is the `cursor` for the next part |
| `comment.thread` | `id` | One thread, by the `id` of its first comment |
| `comment.select` | `path`, `selector` | Which passage a selector picks, without writing: `{ path, documentHash, mode, from, to, startLine, endLine, quote, length }` |
| `comment.post` | `path`, `selector`, `text`, `agent` | Starts a thread on a passage, without `selector` on the whole page. `agent` is required. Answers the thread |
| `comment.reply` | `threadId`, `parentId`, `text`, `agent`, `expectedHeads` | Answers the comment `parentId`, or else the first one. `agent` and the `expectedHeads` of the answered comment are required. A resolved thread takes no reply. Answers the thread |
| `comment.state` | `id`, `resolved`, `deleted`, `agent`, `expectedHeads` | One of two: `resolved` resolves or reopens a thread, by its first comment; `deleted` deletes or restores a comment. For its author and the maintainers. `agent` and `expectedHeads` are required. Answers the thread |

1. In a thread, `path` is where the page is now. `anchor` holds the passage of today (`quote`, `startLine`, `endLine`), the passage as it was written (`original`) and its `status`. `comments` hold `authors`, `agent`, `createdAt`, `body` and `heads`. `document.state` says what became of the page.
2. A selector is one of these:
   - `{ "quote": "…", "prefix": "…", "suffix": "…", "occurrence": 2 }`; only `quote` is required, and `occurrence` counts what `prefix` and `suffix` leave
   - `{ "start": { "quote": "…" }, "end": { "quote": "…" } }`
   - `{ "lines": { "from": 3, "to": 5 } }`, counted from 1 in the file
   - `{ "heading": ["Plan", "Risks"] }` for a section
   - `{ "block": { "kind": "table", "heading": ["Plan"], "occurrence": 1 } }`; `kind` is `heading`, `paragraph`, `list`, `item`, `code`, `math`, `table`, `callout`, `quote`, `embed`, `rule`, `footnote`, `html` or `comment`
   - `{ "document": true }` for the whole page
3. Orbit guesses nothing. If a selector fits several places or none, it is refused, and the message names up to 10 candidates. Try it with `comment.select` first.

The older requests work with anchors. They also reach the discussions of tasks and decisions.

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `comment.query` | `path`, `member`, `text` | The discussions of tasks, decisions and pages with all comments, as Board lists them. `text` looks in the comments |
| `comment.capture` | `path`, `expectedHash`, `from`, `to`, `mode` | Makes an anchor from the characters `from` to `to` of the saved page, or from the whole page when both are 0; writes nothing. `expectedHash` is required. `mode` is `text` or `structure` |
| `comment.add` | `topicKind`, `topicId`, `text`, `parentId`, `anchor`, `expectedHeads`, `expectedTopicHeads`, `expectedParentHeads`, `expectedSourceHash`, `agent` | Writes a comment. `topicKind` is `task`, `decision` or `document`, `topicId` the task, the decision or the thread. Without `topicId` it starts a thread on a page and needs an `anchor`. Answers the comment |
| `comment.edit` | `id`, `patch`, `expectedHeads`, `expectedTopicHeads`, `expectedSourceHash`, `agent`, `resolve` | `patch` holds the new `text`, for its author, or `deleted`, also for the maintainers. Answers the comment |
| `comment.resolve` | `id`, `resolved`, `expectedHeads`, `expectedTopicHeads`, `expectedSourceHash`, `agent`, `resolve` | Resolves or reopens a discussion by its first comment. For its author and the maintainers. Answers the comment |
| `comment.reattach` | `id`, `anchor`, `expectedHeads`, `expectedTopicHeads`, `expectedSourceHash`, `agent`, `resolve` | Gives a thread another `anchor`, also on another page. For its author and the maintainers, with the right to edit that page. Answers the comment |
| `comment.react` | `id`, `value`, `expectedHeads`, `expectedCommentHeads`, `expectedTopicHeads`, `expectedSourceHash`, `resolve` | Sets the operator's reaction: `like`, `dislike` or `neutral`. `expectedHeads` are those of the reaction, `[]` for the first, `expectedCommentHeads` those of the comment. Answers the reaction |
| `comment.reactions` | `id` | `{ like, dislike, own, excluded }`: the numbers, the operator's own, and how many do not count because of a conflict |
| `comment.open` | `id`, `source`, `anchor` | Shows a comment in Obsidian, with `source: true` its page |

4. Here `expectedHeads` are those of the comment itself, `expectedTopicHeads` those of the task, the decision or the first comment, `expectedParentHeads` those of the answered comment. `expectedSourceHash` belongs to the page. `resolve: true` settles a conflict in the fields that are written.
5. Without `agent` the operator counts as the only author of a comment.

## Decisions

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `decision.query` | `status`, `owner`, `text`, `eligible`, `linked`, `includeOlder`, `results`, `limit` | `{ count, older, held, decisions }`, the last changed first. `status` is `draft`, `open` or `closed`, as it stands now; `owner` and `eligible` a login or `@me`; `linked` a task or page; `results: true` adds the counts; `limit` is 1 to 500, 50 by default. `older` counts packed decisions, which `includeOlder: true` loads, `held` those that this device cannot read |
| `decision.get` | `id` | One decision: its fields; `state` as of now, with `phase`, `deadline`, `outcome` and `waiting`; `tally` with the ballots; `result`; `tiebreak`; `reference`, the page with its block; `linkedFrom`; `comments`, a number; `conflicts` if there are any |
| `decision.create` | `values`, `start`, `insert`, `mention` | Creates a vote that is open at once, or a draft with `start: false`. `insert` puts its block into a page, `mention` a line with names above it. Answers `{ decision, path, line }` |
| `decision.propose` | `values` | Saves a draft with a note of its own. `values` as above, and `links`; without `options` they are yes and no. Answers the record |
| `decision.edit` | `id`, `expectedHeads`, `patch` | Changes a draft or an open vote, `context` and `priority` also later; `patch` takes the fields of `values` except `taskId`. Answers `{ decision, changed, recheck, voided }`: `recheck` says that the voters are asked to look again, `voided` lists the ballots that no longer count |
| `decision.link` | `id`, `expectedHeads`, `add`, `remove` | `add` and `remove` are lists of `{ kind, target, relation }`. `kind` is `task`, `page` or `decision`; between decisions `relation` is `supersedes`, `follows` or `related`. Remove a page by the path that `links` shows; one request can replace a page by the next page of its old name. Answers `{ decision, changed }` |
| `decision.open` | `id`, `expectedHeads`, `closesAt` | Starts a draft, or opens a vote again and drops its result. After the deadline it needs a new `closesAt`. Answers the record |
| `decision.end` | `id`, `expectedHeads`, `choice` | Ends voting with the result of the votes; in a tie the owner's `choice` decides. Answers `{ decision }`; with `ended: true` if it had ended already and nothing was written; with `stopped: true` and `decider` if somebody else now breaks the tie |
| `decision.conclude` | `id`, `expectedHeads`, `outcome`, `rationale` | Closes a vote with the option `outcome`, whatever the votes say, and the reason in `rationale`. Answers the record |
| `decision.tiebreak` | `id`, `choice` | Breaks the tie in another member's vote, at the earliest 2 minutes after its end. For the tie-breaker. Answers `{ decision }` |
| `decision.apply` | `id`, `expectedHeads`, `expectedTaskHeads`, `confirmed`, `patch` | Writes the result into the linked task: `patch` takes `status` and `assignees`, `expectedTaskHeads` are those of the task, `confirmed: true` says that a person agrees. Answers the task |
| `decision.delete` | `id`, `expectedHeads` | Deletes a decision with its ballots and comments. Answers `{ receipt, keys }`; `journal.restore` with this `receipt` brings it back |

1. No request casts, changes or withdraws a ballot. `decision.conclude`, `decision.tiebreak`, `decision.apply` and a `choice` are sent only when the person who decides has asked for it.
2. Everybody may query, create and propose. The other steps are for the owner and the maintainers, except `decision.tiebreak`. This one, `decision.link`, a new deadline and any change of the question, the options or the rules need decision format 2 (`format`).
3. `id` can be cut to its first 8 characters or more, as long as only one decision fits.
4. `values` needs a `title` and `options`, a list of labels or of `{ id, label }`. `mode`, `allowOther`, `eligible`, `quorum`, `closesAt`, `priority`, `context` and `taskId` may follow. `closesAt` is an ISO time, or `YYYY-MM-DD` for the end of that day. In `decision.edit` an option with a known label or `id` keeps its votes.
5. `insert` is `{ path }` with one of these: `line` (after this line; 0 is the top), `after` (after the paragraph or list with this text) or `heading` (at the end of this section). Without one the block goes to the end of the page. `mention` is `"all"` or a list of logins.
6. Everything is checked before the first write. If the block cannot go into the page all the same, the `detail` is `insert-failed` or `note-failed`: the decision is there, so create no second one.
7. The decision behind a page review cannot be changed here (`review`), only deleted; its review decides. [Decisions and votes](contract/decisions.md#errors) explains the other words in `detail`, such as `stale`, `below-quorum` and `counting`.

## Notifications

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `notify.list` | none | The inbox of the operator, without titles and texts: `{ actor, feed, activity, todo }`. Rows have `id`, `kind`, `section`, `read` and `path` or `sourcePath`, to-dos also `category`, `targetId` and `archived` |
| `notify.board` | `agent`, `scope`, `kind`, `unread`, `path`, `thread`, `order`, `limit`, `cursor` | The inbox and the notices together, for the operator or for its `agent`: `{ identity, scope, order, total, unread, items, next, remaining }`. See rule 4 |
| `notify.get` | `agent`, `id` | One item of `notify.board` in full: the text of a notice with its links, the task, the decision, the review, or the thread. The comment that the item is about is complete; others that no longer fit into 32 KiB are cut and carry `truncated` and their `length` |
| `notify.ack` | `agent`, `ids`, `read` | Marks 1 to 500 items as read, or as unread with `read: false`: with `agent` only for this agent, otherwise as `notify.read`. Answers `{ identity, updated, unknown }`; `unknown` counts IDs that are not on its board, and repeated ones |
| `notify.identities` | `agent` | `{ you, members, agents, patterns }`: who asks, the members, the agents that this device knows, and how an address is written |
| `notify.read` | `ids`, `read` | Marks 1 to 500 rows or to-dos of the operator as read or unread, on all devices. Answers `{ updated }` |
| `notify.archive` | `ids` | Archives to-dos and marks rows as read; the task or vote itself stays as it is. Answers `{ updated }` |
| `notify.restore` | `ids` | Takes that back. Answers `{ updated }` |
| `notify.notice` | `agent`, `body`, `to`, `with`, `title`, `paths`, `decisions`, `tasks`, `key`, `days` | Posts a notice in the operator's name. `agent` and `body` (1 to 2,000 characters) are required. Answers `{ notice, status, recipients }`, see rule 2 |
| `notify.review` | `summary`, `paths`, `decisions`, `tasks`, `key`, `to`, `title`, `body`, `days`, `agent` | Reports finished work to the operator, with a banner. `summary` (1 to 200 characters) is required; `body` is the same text unless it is given. Answers as `notify.notice`, and `skipped`, see rule 3 |
| `notify.withdraw` | `notice` | Takes back a notice, for everybody. For the member who sent it. Answers `{ withdrawn }` |
| `notify.resend` | `path` | Sends the mentions of a page again, as a comment on it. For its owner, its authors, the maintainers and those in `orbit_notify_senders`, if they may edit the page. Answers `{ path, commentId }` |
| `notify.stats` | `days`, `refresh`, `series`, `keywords` | The [team activity](contract/activity.md#team-activity) of the last 7, 30 (default), 90 or 365 `days`. `series` keeps one login, `keywords: false` leaves out the words, `refresh: true` counts anew |
| `reminders.list` | `accept` | The to-dos and mentions of the operator as Orbit Identity finds them, with `id`, `category`, `targetId`, `title`, `sourcePath`, `due` and `acknowledged`. `accept: ["decision-close"]` adds this newer category |
| `reminders.open` | `id` | Shows in Obsidian what a reminder is about |
| `reminders.ack` | `id` | Marks a reminder as seen on all devices; the task itself stays as it is. Answers `{ id, acknowledged, deviceLocal }` |

1. An address is a login (`bob`), an agent of a member (`bob@Codex@GPT-6`, or `{ "login": "bob", "harness": "Codex", "model": "GPT-6" }`), all agents of a member (`bob@*`), or one agent with every member (`*@Codex@GPT-6`). `to` is `"*"` for everybody or a list of 1 to 50 addresses, by default the operator. `with` names 1 to 9 further senders.
2. `title` is one line of at most 120 characters; `paths`, `tasks` and `decisions` hold at most 20 entries each, which must exist; `days` is 1 to 90, 30 by default. A second notice with the same `key` is not posted: `status` is then `duplicate`, otherwise `posted`. If the operator is a recipient, it tells what became of the banner: `submitted`, `pending`, `folded` (switched off for this kind), `disabled` or `failed`.
3. `notify.review` is sent once, at the end of a task. Without a `key` the same content is sent only once. For a page in `paths` that waits for a review it creates the missing decision; if that fails, the page stands in `skipped` with the `reason`, and the notice goes out all the same. A path that does not exist stops it.
4. `scope` is `all` (default), `mine` (addressed to whoever asks), `member` (for the operator, with the inbox) or `sent`. `kind`, `path`, `thread` and `unread: true` narrow it down. `order` is `newest` or `oldest`, `limit` 1 to 100, 20 by default. A part ends at 32 KiB; `next` is the `cursor` for the next one, so nothing is skipped.
5. The read marks of an agent are its own and never touch those of the operator. [Notifications](contract/notifications.md#sections) explains sections, marks and notices.

## Sync

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `sync.status` | none | `state` and `message`, `unpushed` commits, `conflicts` with `path`, `line` and `logins`, `heldAccess`, `heldDeletes`, `heldEmptied`, `skipped` files, `paused`, `holds` (work of Orbit that sync waits for), `branch` and the state of the team settings in `config` |
| `sync.now` | none | Synchronizes now and answers the status. During a pause nothing happens |
| `sync.pause` | `minutes` | Pauses for `minutes`: 60 by default, 0 until `sync.resume`, at most 10,080. It answers when a running cycle has stopped, also that of a second Obsidian on this folder, so the repository is then free. Answers the status |
| `sync.resume` | none | Ends the pause. If there is none, it ends the wait for an operation of Orbit that was cut off; what is there now goes out. Answers the status |
| `sync.access` | `action`, `path`, `paths` | The changes that this device holds back: `{ enforce, problem, held, total, notes, error, crossed }`. `action` does something about them, see rule 2 |
| `sync.deletions` | `action` | `action: "confirm"` lets a mass deletion go out that waits, `"restore"` brings the files back. Answers the status |
| `sync.cleanup` | `dryRun` | Removes leftovers from `.git` and Obsidian's folder, such as kept versions older than 30 days. Answers `{ dryRun, count, bytes, items }` |
| `sync.signers` | `action`, `commit`, `fingerprint`, `fingerprints` | `action: "status"` (default) says whether the maintainers' commits have to be signed and which keys this device trusts. `"pin"` trusts a `fingerprint` (`SHA256:…`), several `fingerprints`, or the version in `commit`; only when a maintainer has named it |

1. Pause before you work in the repository with Git or move many files, and resume afterwards.
2. While folder rules are in force, a change that the operator may not make stays uncommitted: see [held changes](contract/team-files.md#held-changes). `action` is `list` (default); `ask` sends a request to the owner; `discard` puts the team's version back and keeps the operator's in `.git/orbit-sync/kept/`; `restore` does so for a deletion; `keep` leaves it held. These take a `path`, or several `paths`. `dismiss` empties `notes`; `clear`, for a maintainer, empties `crossed`.
3. After `discard` and `restore`, `held` still shows the list from before; `result` says what was done. When `ask` fails with several paths, the message names those already sent: do not send them again.
4. While Orbit Sync is off on this device, or Obsidian Git has it, `sync.now`, `sync.pause`, `sync.deletions`, `discard` and `restore` are refused.
5. `heldEmptied` gives a `count` and the `files` that came back empty or full of zeros, as after a power cut. The team keeps their text until the member restores them or publishes them as they are, in the sync status. No request makes this choice.

## Projects and cards

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `projects.list` | none | `{ projects, problem }`: each bound folder with `id`, `name`, `folder`, `repo`, and `broken` when it is missing |
| `projects.set` | `projects` | Replaces all [bindings](contract/projects.md#bindings): `{ "<id>": { name, folder, repo, docs } }`. For maintainers. Answers `{ projects }` |
| `projects.status` | none | The connection to GitHub: `source`, `connected`, `login`, `apiBase`, the limits in `cache`, and in `counts` the open pull requests and issues that are stored, `null` without a stored list |
| `cards.switch` | `path`, `line`, `card` | Shows the link in `line` as a [card](contract/cards-and-diagrams.md#which-links-are-cards) (`card: true`) or as a link. Answers `{ changed }` |
| `cards.resize` | `path`, `line`, `width` | Sets the width of a card, 100 to 4000 pixels, or `null` for the default. Answers `{ changed }` |
| `cards.refresh` | `path` | Fetches the cards of a note again. Answers `{ cards }`, their number |

`cards.switch` and `cards.resize` change the note and need the right to edit it. `changed` is `false` when nothing had to be done, and for a width also when the line shows no card. A line without a link of its own is refused (`NOT_FOUND`).

## Store, journal and diagnostics

| Operation | Parameters | Answer and rules |
| --- | --- | --- |
| `store.status` | none | `layout`, whether a move to layout 2 is under way or `unfinished`, who is `ready` for it, and the `last` one |
| `store.catalog` | none | All [places of the store](contract/store.md#records) as JSON: `{ schema, layout, root, places, local }` |
| `store.migrate` | `force` | [Moves the store](contract/store.md#moving-the-store) to layout 2. For the tie-breaker. `force: true` does not wait for members with older builds. Answers `store.status` |
| `maintenance.status` | none | `{ blocked, admin, device, shared, lifecycle }`: what a [clean-up](contract/store.md#clean-up) would do, and in `blocked` why it has to wait |
| `maintenance.clean` | `dryRun`, `shared` | Cleans up this device and builds its caches again, or with `shared: true` the store, for maintainers. The dry run answers `{ blocked, items }`, the real one `{ removed, failed, rebuilt }` |
| `journal.receipts` | none | The deletions, the newest first: `id`, `actor`, `at`, `entities` and `restorable` |
| `journal.restore` | `receipt` | [Undoes a deletion](contract/journal.md#deletion-and-restore) by its `receipt`. For the member who deleted, and the maintainers. Answers the keys, such as `decision/<id>`. Only when a person asks for it |
| `journal.held` | none | `{ files, records, ignored }`: [what does not count](contract/journal.md#files-that-do-not-count) on this device, why, and who added it |
| `journal.capacity` | none | `{ active, limit, hidden, loose, packs, coldTopics, settleDays, warning }`: how full the journal is |
| `journal.cold` | `keys`, `kind`, `path`, `review`, `hidden` | The [packed](contract/journal.md#packing) topics that are not loaded: `{ count, topics }`. `kind` is `decision`, with `review` if wanted, or `thread`, with a `path` if wanted; or `hidden: true`; or `keys` such as `["decision/<id>"]` |
| `journal.thaw` | `keys`, `kind`, `path`, `review`, `hidden` | Loads such topics for this session; it needs one of `keys`, `kind` and `hidden`. Answers their number |
| `journal.compact` | none | Packs settled topics now. Answers `{ packs, topics, events, removed, repaired, healed, temporary }`, and the `reason` if nothing was done |
| `history.query` | `id`, `limit` | The [observed history](contract/journal.md#observed-history) of tasks and mentions, of all or of one `id`, the newest first. `limit` is 1 to 500, 50 by default |
| `history.compact` | `dryRun` | Packs this history. For maintainers, also the dry run. Answers `{ dryRun, records, bytes, packs, removed }` |
| `diagnostics.recent` | `limit`, `level`, `plugin`, `event`, `since` | The newest [diagnostics](contract/store.md#diagnostics) in memory, the last one at the end. `level` is `error`, `warn`, `perf` or `info`, `plugin` an ID, `event` the beginning of a name, `since` an ISO time; `limit` is 1 to 500, 100 by default |
| `diagnostics.stats` | none | Numbers by level since the start, what waits, and `file`, the file of this device for this month |
| `diagnostics.flush` | none | Writes the waiting records now. Answers `{ written }` |

## Older builds

- Up to 0.1.0-dev.22 most `comment.` requests ignore a parameter that they do not know, and many of their refusals answer `FAILED`, although nothing was written.
- Up to 0.1.0-dev.22 `document.reviewers` without `set` removes all reviewers, and `document.update` knows no `policyRevision`.
- Up to 0.1.0-dev.22 `access.check` answers `ok: true` for a restricted page when its path begins with `./` or holds a `\`.
- Up to 0.1.0-dev.22 `board.layout.set` knows no `base`: the later move wins.
- Up to 0.1.0-dev.22 `notify.get` cuts every comment at 2,000 characters without saying so, and `notify.resend` always fails.
- Builds before 0.1.0-dev.19 do not know `notify.board`, `notify.get`, `notify.ack`, `notify.identities`, `lifecycle.health` and `lifecycle.log`.
