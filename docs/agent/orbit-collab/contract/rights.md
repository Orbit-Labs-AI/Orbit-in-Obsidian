---
added: 2026-12-23
---

# Rights

English | [简体中文](rights.zh-CN.md)

Who may do what in all plugins, where it is checked, and what an undo takes back. These rights order the work of a team and keep nothing secret: every device holds the whole vault. Nor do they stop a commit made with Git by hand, except on [protected paths](team-files.md#protected-paths) with `gitHook`. The guides for [members](../../../human/en-US/orbit-collab/pages.md) and [maintainers](../../../human/en-US/orbit-collab/maintainers.md) explain what they see.

Source: `access.js` and `permissions.js` in `Obsidian/orbit-core/collab`, `Obsidian/orbit-identity/src/access.js`, `Obsidian/orbit-sync/src/engine-access.js`, and the files in the tables

## People

| Who | Is |
| --- | --- |
| Member | The login that [Git names](people-and-pages.md) on this device |
| Maintainer, admin | The same people: the `maintainers` of `sync.json` as Orbit Sync has [verified](team-files.md#whose-version-counts) them. Without its answer the file decides; if that names nobody, there is no admin |
| Owner, editors, assignees of a page | `Owner` in the page; the others in its [shared record](people-and-pages.md#the-shared-record-of-a-page) |
| Owners, editors of a folder | The rules in `access.json` |
| Tie-breaker | `tieBreaker` in the team settings. It makes nobody an admin |
| Agent | Has the rights of the member whose device it runs on. No request votes or gives a verdict on a page |

## Records

The folder rules are the team file `Tools/obsidian/access.json`. Orbit Identity writes it for a maintainer.

```json
{
  "schema": 1,
  "enforce": false,
  "rules": {
    "Finance/": { "owners": ["alice"], "editors": [], "duty": "Budget and invoices" },
    "Finance/Travel.md": { "editors": ["*"] }
  }
}
```

1. A key is a folder with `/` at its end, for everything in it, or one file. Letter case does not count. The whole vault, hidden paths, the store and the private folder take no rule.
2. The `owners` of all rules along a path add up. For `editors` and `duty` the deepest rule that has the field counts.
3. `editors` holds logins, `["*"]` for every member, or `[]` for the owners alone. Without the field the folder above decides; without any, every member may edit.
4. The file has at most 200 rules and 64 KiB, a list 100 logins, `duty` 200 characters.
5. A rule with a mistake restricts nothing; the others count.
6. Only a missing file means no rules. For one that is damaged or has a newer `schema`, the newest version in Git that can be read counts; for one that cannot be opened, the version read last. Without any, a damaged file restricts nothing, and one that cannot be opened lets nobody edit until it can.
7. A change is refused while the file cannot be read or holds something unknown, so no rule is lost.
8. When a maintainer renames or moves a folder or file in Obsidian, its rule goes along.

## How a right is decided

`can(context, actor, action, path, { doc, to })` asks from top to bottom. The first layer with an answer decides.

| Layer | Its answer | In force |
| --- | --- | --- |
| Path, rules | A path that leads out of the vault is refused (`unknown`). Everybody waits until the rules are read (`loading`) | Always |
| Account | Everybody waits until the login is known (`unknown`); at commit only what is restricted | In a team's vault; elsewhere for what is written in a name |
| Maintainer | Allowed | Always |
| [Protected path](team-files.md#protected-paths) | Refused (`protected`) | Always |
| Owner of the folder | Allowed | Always |
| Permission of the page | `owner` lets only its owner pass, `participants` also its editors and assignees. The others are refused (`document`); until the record is read they wait (`loading`) | Always; for the text, the refusal only with `enforce` |
| Owner and editors of the page | Allowed | Always |
| Editors of the folder | They are allowed, all others refused (`folder`) | With `enforce` |

1. A move or a rename is asked at both places, a folder for everything in it.
2. Only a Markdown page has a permission of its own.
3. In the tables, who *may change the text* passes these layers. Who *may edit the page* also passes its own permission, with or without `enforce`; there an owner of the folder has no advantage.
4. On a member's task page the last layer keeps nobody from editing, because each task has its own permission. It counts when somebody creates this page for another member.
5. A right is asked again before the write. If it or the account has changed, nothing is written.
6. What a pull brings is not judged, except for team files. Of the [store](store.md), a commit judges only other members' page records; everything else is checked when it is read ([Files that do not count](journal.md#files-that-do-not-count), [Whose lines count](people-and-pages.md#whose-lines-count)).
7. A maintainer cannot do for others what belongs to one person: vote, react, change a comment's words, a member's card or a saved view, withdraw a notice, give a reviewer's verdict.

### What `enforce` changes

| | Off | On |
| --- | --- | --- |
| A page closed by a folder rule or its own permission | A bar names who is in charge, with **A notice only for now**; the text is open | Editor, properties and title are locked |
| New, moved, renamed, archived and deleted files; cards, publishing, sending mentions again | Go through, in the file lists with a reminder | Are refused |
| What Orbit writes about the page, such as its people | Only the permission of the page counts | The folder rules count too |
| Orbit Sync | Commits all that is not protected | [Holds](team-files.md#held-changes) what the layers refuse; a maintainer's device lists commits that crossed them |

## Pages and folders

| Action | Who may | Checked in | Interface | Agent bridge | Orbit Sync at commit |
| --- | --- | --- | --- | --- | --- |
| Change the text of a page | Who passes the layers | `orbit-identity/src/access.js` (`lockView`, `decorate`) | Editor, properties, title | None; an agent asks `access.check` first | Protected: put aside, the team's version comes back (`orbit-sync/src/engine.js`, `protect`). Else held (`engine-access.js`, `verdictOf`), unless `access-guard.js` (`judgeChange`) lets it through |
| Create a page | The same, at the new path | `orbit-identity/src/plugin.js` (`createAttributedNote`), `workspace.js` (`createDocument`) | Dialog, file lists | `document.create` | The same |
| Move, rename, copy or delete in the file lists | The same, for all that is in a folder. A copy is asked at the new place, and no protected file is copied. The top of the vault and its folders: [maintainers](split-view.md#who-may-change-what) | `policy.js` (`mayChange`) | Drag, menu, keys, paste | None | The same; both ends of a move are held together, with every page that took over one of the names ([Held changes](team-files.md#held-changes), rule 10) |
| [Archive, delete or restore](lifecycle.md) with all that belongs to it | Who may move or delete every file. An attachment they may not move stays; each task, vote and thread asks for its own right | `lifecycle-service.js` (`assertMay`) | Dialog, menu, Obsidian's own delete | `document.archive`, `document.delete`, `document.restore` | The same |
| Finish what stopped halfway | The member who ran it, or an admin | `lifecycle-service.js` (`mayFinish`) | Clean-up dialog | `lifecycle.retry` | The same |
| Authors, reviewers, order of the properties | Who may edit the page; for all pages at once, maintainers | `page-people.js` (`assertNoteEdit`, `normalizeAll`) | Fields, commands | `document.author`, `document.authors`, `document.reviewers`, `document.normalize`, `document.normalizeAll` | As the text |
| Hand the page to another owner | Its owner or an admin; an author while it has no owner | `page-people.js` (`setOwner`) | Field | `document.owner` | As the text |
| Permission, editors, priority, assignees and linked vote of a page | The first two: its owner or an admin. The others: who may edit the page | `permissions.js` (`assertCanEdit`), `document-store.js` (`saveDocument`) | Dialog, menu, Board | `document.update` | Store. With `enforce` a change in another member's record file is held (`page-policies.js`, `foreignWriter`) |
| The link line of a card | Who may change the text | `tweet-card/src/controls.js` (`refusalOf`) | Controls | `cards.switch`, `cards.resize` | As the text |
| The section of a note or folder, and other rules in `.split-explorer` | Everybody; if this file is protected or the team shares the setting `rules`, maintainers. For a note also the right to its text | `policy.js` (`mayWriteRules`, `mayChange`) | Menu, commands, drops, settings | None | As any file |

## Tasks, votes, comments, reviews

| Action | Who may | Checked in | Interface | Agent bridge | Orbit Sync at commit |
| --- | --- | --- | --- | --- | --- |
| Create a task | Who may edit the task page it goes to and, below a restricted task, may change that one too | `workspace.js` (`createOne`), `task-relations.js` (`assertRelations`) | Board, conversions, **Ask to edit** | `task.create`, `task.accept` | Edits of members' task pages go through (`board-page.js`, `boardPageExempt`) |
| Change, finish or archive a [task](tasks.md#changing-a-task) | Whom the task's permission lets in, if they may edit its page. Permission and editors: the owner or an admin | `workspace.js` (`_updateTask`, `_toggleTask`) | Board, inbox | `task.update`, `task.toggle`, `task.link`, `task.unlink` | The same; a to-do in another page as its text |
| Start a vote, save a draft | Everybody, but not into a protected page. To turn a list into a vote: who may change the text | `blocks.js` (`checkPlacement`) | Slash menu, commands | `decision.create`, `decision.propose` | The block of one's own vote goes through (`access-guard.js`, `decisionStretch`) |
| Edit, end, reopen, link, apply, archive or delete a vote, settle its conflict | Its owner or an admin. Archived, it can only be unarchived; while its page is deleted, nothing changes it. A page review is decided on its page | `owner-gate.js` (`ownerGate`), `orbit-decisions/src/plugin.js` (`endVote`) | Dialog, Board | `decision.edit`, `decision.end`, `decision.open`, `decision.conclude`, `decision.link`, `decision.apply`, `decision.delete`; none to archive | Store |
| Break a [tie](decisions.md#ties) | The tie-breaker, in decision format 1 only one who may end the vote. Without a tie-breaker, the owner of the vote | `journal.js` (`tiebreak`), `vote-view.js` (`endPlan`) | Dialog | `decision.tiebreak`, `decision.end` | Store |
| Vote | Every member, or only those the vote names; each for themselves, until voting ends | `journal.js` (`_plan`), `owner-gate.js` (`ballotGate`) | Card, dialog, inbox | None | Store |
| [Comment](comments.md#threads), answer, react | On a page every member, also where they may not edit. On a task or a vote whom its permission lets in | `comment-writes.js` (`verify`, `verifyTopic`) | Margin, sidebar, Board, inbox | `comment.post`, `comment.add`, `comment.reply`, `comment.react` | Store |
| Change the words of a comment | Its author | `comment-writes.js` (`edit`) | Thread | `comment.edit` | Store |
| Resolve a thread, delete a comment, take either back | The author of the comment, for a thread of its first one, or an admin | `comment-writes.js` (`resolve`, `remove`, `undo`) | Thread | `comment.resolve`, `comment.state` | Store |
| Move a comment to another passage | Who may edit the page. The author or an admin changes the comment itself, others leave a hint | `comment-writes.js` (`changeRange`) | **Change range** | `comment.reattach` for the author and admins | Store |
| [Approve a page](reviews.md#steps), ask for changes | Its reviewers, also where they may not edit; not on a protected page | `review-state.js` (`canStepReview`) | Page, Board, dialog | None | The line of the step goes through (`access-guard.js`, `reviewMove`) |
| Report a revision | The authors of the page. If no author is a member, who asked for the review; if nobody is known, who may edit the page | The same | The same | `review.revised` | The same |
| Ask for a review, reopen it | Reviewers, authors, who may edit the page; if no author is a member, who asked before | `review-state.js` (`canRequestReview`) | The same | `review.request`, `notify.review` | The same |
| A member's card, a saved view | The member it belongs to | `orbit-identity/src/plugin.js` (`memberPatch`), `journal.js` (`_plan`) | Dialog, Board | None | Store |

## Messages and releases

| Action | Who may | Checked in | Interface | Agent bridge | Orbit Sync at commit |
| --- | --- | --- | --- | --- | --- |
| Send or withdraw a notice | Every member in their own name, also with co-senders. Only the sender withdraws it | `orbit-notify/src/notices.js` (`postNotice`, `withdrawNotice`) | Board | `notify.notice`, `notify.review`, `notify.withdraw` | Store |
| Send the mentions of a page again | Owner, authors, maintainers and whom `orbit_notify_senders` lists, if they may change the text | `resend.js` (`mayResend`), `orbit-notify/src/agent-requests.js` (`resendMentions`) | Command, menu | `notify.resend` | Store |
| Announce a release | Maintainers | `releases.js` (`trustedRelease`) | None | None | Store |

## Team files

| Action | Who may | Checked in | Interface | Agent bridge | Orbit Sync at commit |
| --- | --- | --- | --- | --- | --- |
| Folder rules and `enforce` | Maintainers | `orbit-identity/src/access.js` (`write`) | Dialog, settings | `access.set`, `access.remove`; none for `enforce` | A member's version is undone and counts nowhere (`config-sync.js`, `filterCommit`) |
| Maintainers, protected paths, shared settings, sidebars, Obsidian's settings, builds | Maintainers | `config-policy.js` (`classify`), `trust.js` (`authorship`) | A member's controls are locked | None | The same |
| Which folder belongs to which repository; registries | Maintainers, the registries by hand | `orbit-projects/src/plugin.js` (`changeBindings`), `lifecycle-monitor.js` (`declarations`) | Settings, menu | `projects.set` | The same |
| Tie-breaker, format of decisions | Everybody while there is none, then only the tie-breaker | `team-admin.js` (`saveTeamPatch`) | Settings | `team.set` | Store |
| Move the store | The tie-breaker | `store-ops.js` (`moveClaimedStore`) | Settings | `store.migrate` | Store |
| Clean up shared files, compact the history of tasks | Admins | `maintenance.js` (`clean`), `request-router.js` (`dispatchRequest`) | Clean-up dialog | `maintenance.clean` with `shared`, `history.compact` | Store |
| Folders that Orbit reads; places on the whiteboard | Everybody | `workspace.js` (`configure`), `board-positions.js` (`setBoardLayout`) | Board, **Scan scope…** | None; `board.layout.set` | Store |

## Orbit Sync and GitHub

| Action | Who may | Checked in | Interface | Agent bridge |
| --- | --- | --- | --- | --- |
| Pause, resume, sync now, clean this device, confirm the maintainers' key; confirm or undo a mass deletion; discard a held change or ask for the right to it; clear the list of commits that crossed the rules | Who uses the device; the list: maintainers | `orbit-sync/src/plugin.js` (`answerRequest`, `deletions`, `accessRequest`) | Status panel, settings | `sync.pause`, `sync.resume`, `sync.now`, `sync.cleanup`, `sync.signers`, `sync.deletions`, `sync.access` |
| Settle a sync conflict | Who may change the file; in a task page, who may change the task | `conflicts.js` (`refusal`), `engine-access.js` (`refusalAt`) | Conflict card, inbox | None |
| Publish a page | Who may change the text of a page in a bound folder with no open review, with their own GitHub account | `publish-run.js` (`refusal`, `reviewKey`, `checkContext`) | Dialog | None |
| [Comment, review and merge](projects.md#actions-on-github) on GitHub | GitHub decides for this account | `actions.js` (`actionGuard`) | Projects view | None |

## What an undo takes back

| Undo | Who may | Takes back | Checks first | Stops at | File |
| --- | --- | --- | --- | --- | --- |
| A protected file comes back | Orbit Sync on a member's device | The change; the member's version goes to the kept folder | The file is unchanged since the copy | The same text again, or 3 times in 10 minutes: it stays, uncommitted | `orbit-sync/src/engine.js` (`protect`) |
| A [team file](team-files.md) or a build comes back | Orbit Sync | A member's version of the file; a build that does not start | Who wrote it, by Git's history; no file of the build has changed since | Otherwise, or with nothing earlier, the device keeps what it has | `config-sync.js` (`filterCommit`), `held-files.js` (`restoreTrusted`, `putBackBuild`) |
| Discard a held change | Who uses the device | The change; a copy goes to the kept folder | The file is unchanged since the copy | A changed file stays | `engine-access.js` (`discardHeld`) |
| Undo a mass deletion | Who uses the device | The deletion, from the last commit | The file is still missing | A file that is there again | `orbit-sync/src/engine.js` (`restoreDeletions`) |
| Take the other version of a conflict, or both | Who may change the file | The kept version | The passage or file is as the conflict left it | Newer work stays, and so does the conflict | `conflicts.js` (`assertUntouched`, `rewrite`) |
| Bring back a comment or vote deleted for good | Who deleted it, or an admin | The deletion with all that went along | Its receipt is still there | Another deletion that names it too | `journal.js` (`restore`) |
| Undo a vote just started | Its owner | The vote and its block; a list that became the vote returns | The block is in the page | A changed block stays, and the member is told | `orbit-decisions/src/plugin.js` (`undoStart`), `blocks.js` (`removePlacement`) |
| Restore an archived page, or what belonged to a deleted one | Who may move every file back. If the page came back another way: a device of the member who ran the operation, after 1 day a maintainer's | The move, the attachments and the records, each with its own right, an attachment also with that of the member who ran the operation. Of what another operation did, only the [items that this page keeps](lifecycle.md#when-a-page-comes-back) | It is the page that went, by its ID or words | Another page at its place: it comes back beside that one | `lifecycle-service.js` (`restore`, `bringBack`, `reconcile`), `lifecycle-items.js` (`STEP_UNDO`) |
| Undo and Restore in the [file lists](split-view.md#undo-and-restore) | Who may move the item | One entry; Restore takes all newer ones too | The item is where the entry left it | Undo: if one item was moved since, nothing is undone | `move-engine.js` (`undo`, `restore`) |

An undone edit also takes back its [entry in `Author`](people-and-pages.md#who-edited-a-page) and its date.

## Errors

| The member reads | When |
| --- | --- |
| **{owners} in charge · you cannot edit this note** | The bar in a page that the member may not change |
| **Access rules are still loading. Wait a moment and try again.** | `loading` |
| **Configure a GitHub noreply Git email, then refresh Orbit Identity before writing.** | `unknown` |
| **Protected file: {path}{owners}** | `protected` |
| **Document permissions restrict this edit{owners}.** | `document` |
| **Access rules restrict {action} on {path}{owners}.** | `folder` |
| **You do not have permission to edit this item.** | The permission of a page, task or vote |

A request gets `NOT_READY` for `loading` and `unknown`, otherwise `FORBIDDEN`.

## Interface

| Name | Gives |
| --- | --- |
| `api.access.can(action, path, { actor, to })` | `ok`, `reason`, `owners`, `enforced`. `action` is `edit`, `create`, `rename`, `move`, `delete` or `manage` |
| `api.access.editRefusal(path)`, `editRefusal(verdict, { managed })` | `null` if the text may be changed, else `reason`, `owners` and `pending`. Every writer asks this; in a team's vault no answer is a refusal |
| `api.access.effective(path)`, `rules()`, `enforce()` | Owners, editors and duty of a path with their rules; all rules; the switch |
| `api.access.openDialog(path)`, `askToEdit(path, owner)` | **Owners and permissions**; a task for the owner |
| `orbit-access:changed` | The rules, the admins, the login or a permission changed: ask again |

A code block `orbit-access` shows the rules in a page, all or those of the path in its first line. Agents [ask](../agent-bridge-reference.md) with `access.get` and `access.check`.

## Older builds

Up to 0.1.0-dev.22 Orbit Sync does not look into the shared record of a page, so it commits what the permission there refuses; anybody can settle a conflict; and the tie-breaker is an admin while `sync.json` names nobody.
