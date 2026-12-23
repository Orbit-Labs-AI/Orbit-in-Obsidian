---
added: 2026-12-23
---

# Document lifecycle

English | [简体中文](lifecycle.zh-CN.md)

What happens when a page is renamed, archived, deleted or restored: how Orbit recognizes it, what goes and comes back with it, what an interruption leaves behind, and what devices repair by themselves. What members see is in the [guide](../../../human/en-US/orbit-collab/files.md), who may do what on the page [rights](rights.md), how Orbit Sync waits on the page [sync](sync.md).

Source: `Obsidian/orbit-collab-core/` (`lifecycle-service.js`, `lifecycle-steps.js`, `lifecycle-regained.js`, `lifecycle-records.js`, `lifecycle-monitor.js`, `lifecycle-registries.js`, `reference-providers.js`, `document-lifecycle.js`, `path-moves.js`, `link-guard.js`), `Obsidian/orbit-core/collab/document-state.js`

## Records

| Record | Place | Written by | Goes |
| --- | --- | --- | --- |
| Operation (archive, deletion or restore) | `Collaboration/log/lifecycle/<YYYY-MM>/<uuid>.json` | The device that runs it or tries it again | Never |
| Action log | `Collaboration/log/lifecycle/<YYYY-MM>/<device>.actions.jsonl` | The device it names | Never |
| Move that only an ID shows | `Collaboration/log/documents/<YYYY-MM>/<id>.json` | Any device | Never |
| Registries | `Tools/obsidian/registries.json` | A maintainer, by hand | Never |

```json
{
  "schema": 1, "id": "<uuid>", "action": "archive", "actor": "alice", "device": "<device>",
  "at": "2026-12-23T08:00:00.000Z", "state": "applied",
  "documents": [{ "path": "Plans/Launch.md", "to": "Archive/2026-12-23-Launch/Plans/Launch.md", "documentId": "<uuid>" }],
  "items": [{ "kind": "decision", "id": "<uuid>", "choice": "archive", "step": "flag", "done": true, "ref": "<uuid>" }],
  "attachments": [{ "path": "Attachments/plan.png", "to": "Archive/2026-12-23-Launch/Attachments/plan.png", "choice": "archive", "done": true }],
  "supersedes": [], "restores": [], "errors": []
}
```

1. `action` is `archive`, `delete` or `restore`. `state` is `planned` while the work goes on, then `applied`, `partial` when a step is still open, or `rolled-back` when nothing was done. Other devices count only `applied` and `partial`.
2. `documents` names the chosen files and folders and, below a folder, its Markdown and Canvas files. `restores` names the operation that a restore takes back, `supersedes` the earlier ones that this one replaces, `agent` the agent that did the work.
3. An item of kind `file` keeps hashes of what a file held; one of kind `belongs` says to which of the `documents` an item belongs. No record holds a title or text.
4. A record takes at most 5,000 documents, 20,000 items and 4 MiB. A folder that does not fit is recorded as one document. A path of more than 400 characters is refused.
5. `at` is later than in every related record that the device knows, even if its clock is slow. Records more than 24 hours ahead do not count here.
6. A record that is not valid is listed as `unreadable-operation` and ignored, from the next start on also by a device that had read it before.

| `step` | What is done with the item |
| --- | --- |
| `flag` | The decision gets the [flag](journal.md#flags) `archived` |
| `field` | The task gets `archived` |
| `purge` | The decision or thread gets a [deletion receipt](journal.md#deletion-and-restore) |
| `promote` | The mention becomes a task |
| `fact` | Nothing: this record alone says that it is archived or kept |
| `none` | Nothing: it goes with its page or, with the `choice` `left`, stays as it is |

## Which page it is

1. A name is not a page. Orbit reads from Git's history, and for the running session from Obsidian, which page stood at a path and where it went. A page that comes to a name later is another page.
2. A page stays the same when it is renamed or moved, when the same text is put back at its old path, and when it is cut and pasted: the same text is removed and added in one commit, or by the same author within 1 hour. Only one page may fit, and no empty one.
3. The order of the commits decides, never a clock, apart from this hour, the 6 days in rule 4 and rule 5. Within one commit, what was written comes before what was renamed or deleted; Orbit Sync [commits accordingly](sync.md#what-a-commit-holds).
4. A decision, comment, review, setting or task belongs to the page that its writer knew by that name. It goes with this page when it is renamed, and not with the next page of the name. When the page is deleted, a decision, comment or task goes on with the first page that gets the name afterwards, unless the same text is put back there. A page that comes back with other text is a new page.
   - This holds too when no commit shows yet how the page got its name. The settings of a page, the place of a discussion on a device and a comment that is not sent yet therefore keep what the device knew beyond Git, as `ahead`: the last commit that it had read, and where the page had gone that Git still has at this path. That place is left empty when the page was deleted or [stays on the device](team-files.md#the-private-folder).
   - When Git shows later that this page went away, the writer had known it if it went with the first commit after the one noted, which Orbit Sync may make in several steps, and either went to the place noted or was committed by the same member. In a later commit it takes both, within 6 days of the record. So a rename that was taken back is not mistaken for the next one, and a page that got several names before the commit is still recognised.
5. A task in a member's task note does not say when a page was linked. If the name changed hands between the making of the task and its last edit, the task belongs to every page that may be meant, and goes with none of them alone. As clocks differ, 10 minutes before and after count as well, but not for a rename that the maker of the task had committed before.
6. When another page now carries the `orbit_document_id` of a deleted page, the page has moved there. Identity records this in the place `documents` once the deletion is on the remote.
7. An answer counts once Orbit has read every commit whose files can be in the vault. Until then the pages that such a commit may touch are `unknown`, and nothing about them is stored: before the first read, while a pull lands, and while Git does not answer. After a pull that failed once it had begun to write files, its pages stay `unknown` until a pull ends well, at most 10 minutes. After one that failed before that, the answers count again at once. A read of Git that fails, also the first one after a start, is repeated after 2 seconds, after 10 seconds and then every minute. *Not known yet* is not *gone*: whoever asks keeps what it has and asks again after `orbit-moves:changed`.

| State of a path | When |
| --- | --- |
| `live` | A file is there |
| `moved` | Its page stands at another path |
| `archived` | Its page went into an archive |
| `deleted` | Git shows that its page was deleted, and it stands nowhere else |
| `unknown` | The file is missing and no commit that Orbit has read says why, it is not clear which of two pages of this name is meant, or Orbit does not read this folder. With `awaited: true`, Git still has the page and only this device lacks its file, as in the middle of a pull |

## What belongs to a page

| Item | Belongs to | When its last page goes |
| --- | --- | --- |
| Checkbox task, mention, review | The note it stands in | Goes with it. An open mention can be kept; it then becomes a task |
| Task on a task page | The notes it links | Is archived or kept |
| Decision | The pages with its block, the pages it links, the page it reviews | Is archived, kept or deleted |
| Thread on a page | This page | Goes with it or is deleted. An open one can be kept |
| Vote, reply, reaction, to-do, reminder, place on the whiteboard | Its task, mention, decision or comment | Follows it |
| Attachment | The notes and canvases that link or embed it | Is archived, kept or deleted |

1. An item stays while one of its pages is live. One without a page, such as a subtask, stays while an item it is related to stays.
2. Unless somebody chooses otherwise, everything is archived, also when the page is deleted. What depends on a kept item is kept too.
3. A kept item stays in its lists without a page, and a kept vote stays open. A decision that nobody kept counts as archived while all pages with its block are deleted. A review cannot be kept without its page.
4. A task or decision that the member may not change stays as it is; the dialog names who may. A decision or thread can be deleted only together with its page, by its owner or an admin.
5. An attachment stays while a live note or canvas uses it. While Orbit cannot read one of the canvases, or Obsidian has not read the links of every note, every attachment stays; the dialog says why. If the reading ends while the dialog is open, they still stay.
6. A plugin adds its own kind of item with `api.references.register`.

## Archiving and deleting

1. Orbit steps in when Obsidian deletes something or moves it into an archive, when Split View archives, and with **Archive this document with what belongs to it**. It asks only if an item would lose its last page or an attachment its last user; for a selection it asks once. Otherwise the file goes without a question and without a record, except after this command or when a deleted page had a permission or priority of its own.
2. First the right to every file is checked, below a folder too. A refusal names up to 3 files and their owners.
3. A plugin or script that deletes through `fileManager.trashFile` gets no dialog: items are archived, attachments stay, and the call fails if Orbit refuses or cannot finish.
4. What another program deletes is not recorded, nor what Obsidian deletes while Orbit starts or runs another operation. Tasks and decisions that belonged to it stay and are listed as `leak`.
5. After the confirmation Orbit Sync waits, and the plan is made again. If Orbit Sync does not stop, or a file, an item or the account has changed, nothing is done.
6. The order is: the record as `planned`, kept mentions, files, the permission and priority of deleted pages, other items, attachments, registries, the final record. The record is saved after each file and item.
7. Right before a file goes, it is compared with what was confirmed. If its content differs, an editor holds unsaved words or the right is gone, it stays with all that belongs to it, and the member is told. For an archive only the words count: the folder in a link, Orbit's marks, line ends, trailing spaces and blank lines do not.
8. An archived file goes to `Archive/<YYYY-MM-DD>-<name>/<old path>`, with at most 40 characters of the first file's name, or where the member moved it. A deleted one goes where Obsidian's settings say; its archived attachments go into the archive.
9. When two devices decided about one item without knowing of each other, Keep wins. Otherwise the later choice counts.

## After an interruption

After its next start, Orbit judges an unfinished operation by the files alone:

| It finds | Then |
| --- | --- |
| The planned words at the new place | The step is done |
| The planned file at the old place, untouched | It goes now |
| Anything else, or no file at all | The file and what belongs to it stay as they are. The record ends `partial`, and the member reads which file it is |

1. If Obsidian ends in the middle, or one of Orbit's own records cannot be written, Orbit Sync waits on this device until the operation is over or the member presses **Resume**. So the team receives it as one change.
2. The same device goes on, at its next start or every minute while it runs, but only with what it began itself: it notes each operation in Obsidian's local storage before the first record. A `planned` record that merely names the device is left alone. Under another account it does not: the record ends `partial` or `rolled-back`, and a notice says so.
3. The member who ran the operation, or a maintainer, can finish it with **Try again ({count})** in **Rebuild caches and clean up**. This confirms the same files, never new content: an unchanged file goes, a changed one leaves the operation. In a deletion a missing file counts as deleted, unless it was renamed. Once the pages are back, there is nothing to try again. A second try that is cut off is finished like the first, by the same device.
4. If the first record of an operation cannot be written, the operation is refused and stays undone.

## When a page comes back

1. A page is back when it is in the vault again and proves to be the recorded one: by its `orbit_document_id` or, if neither has one, by the same words. The name alone, an empty page, or one with another permission record proves nothing, nor does a copy while the page itself is still in the archive.
2. It does not matter how it came back: by hand, from the trash or with Git. An archived page is recognized wherever it goes from the archive. A deleted one has to come to its old path first, and may be renamed right after. Anywhere else nothing happens, and nobody is told.
3. A folder is back when all its pages are; one without pages, when it holds exactly the recorded files. Until then each page counts for itself.
4. Orbit then takes back what this operation did: it removes its flags, its deletion receipts and `archived` in tasks, and returns attachments and the permission and priority of a deleted page. What somebody else archived or deleted stays.
5. A device of the member who ran the operation does this at once, a maintainer's after 1 day. It writes a `restore`. An attachment goes back only from the archive, and only if both the account on this device and the member who ran the operation may move it; otherwise it stays, the record is `partial` and says why, and a maintainer can finish it with **Try again ({count})**.
6. A page with other words brings back nothing by itself. The member who ran the operation is told once and can choose **Restore with what went with it…** in its menu. Until then a deleted page has the permission of a new one. If one member deleted or archived the page while another changed or renamed it, **Keep the file** or **Got it** on the [conflict card](sync.md#conflict-records) says that it is the same page, as rule 5 of [Restoring](#restoring) asks. The device that answers then brings back what went with this page, also under a new name, but nothing of an older page of that name. A copy in the archive stays there. It tells its member what came back. What that member may not bring back stays open for the devices of rule 5. If nothing came back, it says why and names the menu.
7. One page takes back one removal or, if two members removed it at once, both. If pages with the same words went from one place one after another, nothing comes back by itself; the menu brings back what went with the last.
8. An item of several pages needs only one of them. If all had gone and another operation archived it with the last one, it comes back with the first that returns, even if that page went without a record. The `restore` names this page and that operation, whose own pages stay where they are; what went with this page itself comes back as well. A page that came back earlier counts only while it is still there; a new page at its place, or in a folder that was restored once, brings nothing back. An item that a member chose to delete comes back only with a page of the operation that deleted it.

## Restoring

1. **Restore with what went with it…** and `document.restore` first show what will come back. The menu has it for an archived page or folder, and for a page that is back without its items.
2. The right to every file is checked, and the plan is recorded before the first file moves.
3. If another file has the place, the page comes back beside it, such as `Launch 2.md`. If its folder was renamed, it goes to the folder's new name.
4. A folder moves as a whole if it is exactly what was archived and its place is free. Otherwise its files move one by one, and a file that somebody added stays in the archive.
5. A page that was changed in the archive, or whose record does not say what it held, comes back only after the member has accepted it. A page with another ID never does.
6. What this member may not bring back, or what cannot be written now, stays open, and the record is `partial`. The devices named under [When a page comes back](#when-a-page-comes-back), rule 5, finish it while the page is there. After a failure they try again, first in 15 seconds, later every 5 minutes.
7. A restore that was cut off goes on like any [operation](#after-an-interruption). Under another account nothing moves; only what is already back is recorded.

## What devices do by themselves

| Work | Which device | When |
| --- | --- | --- |
| Finish what was cut off | The one that began it | At its start, then every minute |
| Bring back what belongs to a page | Any of the member's, after 1 day a maintainer's | When the page is back |
| Correct the [registries](#registries) | The elected one; a maintainer's own right after an operation | After a change in the vault |
| Look for problems | Every one | 30 seconds after the start, after a pull of 50 files or more, every 6 hours |
| Remove whiteboard places of tasks that are gone, and `.tmp` files of operations older than 1 day | Every one | At its start, at most once a day |
| Tell the maintainers what needs a person | The elected one | At most once a day |

1. The elected device is a maintainer's: of those seen in the last 48 hours the one with the newest build, among equals the one with the first ID. If none was seen, all count.
2. Checks and corrections wait until nobody has typed, clicked or scrolled for 5 seconds and no operation runs.
3. A registry is written only while Orbit Sync has nothing to pull and no conflict on it, and once Obsidian has read the files and Orbit the commits. Otherwise the device tries again, first in 15 seconds, later every 2 minutes. It does the same when it cannot check at all yet, for example while Orbit Sync still runs its older build during an update, and asks nobody to do anything. Any other check that fails shows as **Orbit · Needs attention** in the status bar.
4. The notice to the maintainers says of each type below how many there are and what helps, in the interface language of the device that sends it. The same numbers are not sent again for 7 days.

| Type | Means | What helps |
| --- | --- | --- |
| `leak` | An item whose pages have all gone, and nobody decided about it | **Review {count} item(s)** or `lifecycle.settle` |
| `partial-operation` | An operation that is not finished | **Try again ({count})** or `lifecycle.retry` |
| `forked` | A page stands in the archive and, renamed or rewritten, also in the vault | Delete one of the two |
| `orphan-attachment` | A file in the attachment folder that no note or canvas uses, apart from a registry | Archive or delete it |
| `dangling-record`, `cycle` | A link to a record that does not exist; tasks that only refer to one another | Correct the task or decision |
| `unreadable-operation` | An operation that cannot be read | Repair it with Git |
| `registry-missing`, `registry-changed`, `registry-unregistered`, `registry-unreadable` | A row without its file or with another size, a file without a row, a registry or an entry of `registries.json` that is not valid | Correct the registry or the entry |
| `expired-batch` | An archive older than `retentionDays`, with files that are still there | Delete them |

Each line of the action log is one `action`: `registry.update`, `operation.resume`, `operation.revert` when what belonged to a page came back, or `collect` for the daily removal. It names `target`, `cause` and `undo`. `changes` holds at most 200 changes, for a registry with the values before and after, or the whole row if it went.

## Registries

```json
{
  "version": 1,
  "archive": { "retentionDays": 30 },
  "registries": [{ "id": "attachments", "path": "Attachments/list.json", "format": "teamhub-attachments" }]
}
```

1. A registry is a JSON file of the team with a row in `assets` for each file of a folder. Orbit corrects `path`, `original_names` and `related_notes` and leaves the other values alone.
2. `files` names the folder, by default the one of the registry. Notes in the folders of `excluded` do not count, by default `Archive`, `私有` and `系统/私有`. At most 8 registries count. An entry with a mistake is left out, and the maintainers are told.
3. A row follows its file to a new path or a new letter case, unless the size differs or another row has the path. `original_names` keeps the old name.
4. `related_notes` lists the notes outside the folder whose Markdown links or images name the file by its path from the note. Wikilinks do not count, because TeamHub's own tool, which writes the same file, does not count them. Whether an attachment [is still in use](#what-belongs-to-a-page) is another question: there wikilinks, embeds and canvas cards count too.
5. A row goes only when its file was deleted as an attachment of a page.
6. The file is written only if it is still what Orbit read. Otherwise the correction is planned again. While Obsidian has not read the links of every note, it waits.

## Links and labels

1. When Obsidian renames a file, Orbit writes the changed links in notes, properties and canvas cards, each only where the link still stands. A notice names the notes that keep the old link.
2. After a link to an archived or deleted page Orbit draws **Archive** or **Deleted**, in Reading view and Live Preview, without changing the note.
3. Decisions, tasks, comments and the inbox show the state of an item's page (`documentStates`): **Archive**, **Deleted**, or **Restored** for 7 days. Of several pages the most alive one counts. If one member archived a page while another renamed it, the one that lives on counts, on every device; its comments stand there.

## Errors

| The member reads | When | The files |
| --- | --- | --- |
| **You may not {action} {files}. Ask the people in charge; nothing was changed.** | Archiving and deleting, rule 2 | Unchanged |
| **@{actor} may not {action} {files}, so Orbit left it where it is. A maintainer can finish this with Try again in Rebuild caches and clean up.** | When a page comes back, rule 5; in the record | Still in the archive |
| **{files} changed in the meantime, so nothing was done. Look at it again, then repeat.** | The same, rules 5 and 7 | Unchanged |
| **Orbit was stopped or reloaded before this was finished. It goes on at its next start.** | Interruption, rule 1 | Partly gone; Orbit Sync waits |

For agents, `CONFLICT` says that a file was not what Orbit expected and nothing was done, `NOT_READY` that Orbit is still loading or the operation waits, `INVALID_ARGUMENT` that the path cannot be archived or deleted.

## Interface

| Name | Gives |
| --- | --- |
| `api.references.intercept("archive", files)` | For a plugin that archives files itself: `applied` or `cancelled` (it moves nothing), or `native` (it goes on) |
| `api.references.keepPage({ path, was, commit })` | A member said that the page at `path` stays, which was at `was` when somebody deleted or archived it. `commit` is the merge that kept it, for a page that stands beside the next one of its name: what happened to that next page afterwards does not count. Does nothing for a page in the archive. Brings back what went with it and tells the member what came back, or why nothing did |
| `api.references.recordState(kind, id)` | What an operation says about an item: `kept`, `archived` or `deleted` |
| `api.moves.resolve(path, { sure, since, event, at })` | Where the page is: the path itself while a file is there, else its new path, or `null` when it is gone or not known yet. Before storing the answer, await `current()` and pass `sure`. With the time and the ID of a record's event, where the page is that this record meant; with `at`, `{ since, event, names }` of a later one, where that page stood then. `names` are the pages that the later event names: they decide when the commit that brought it renamed the page as well. Both take a `commit` instead of the event: the page that was at this path in that commit |
| `api.moves.trail(path, { since, gone, ahead, here, inGit })` | For a record that must not land on another page: the places where the page may be that had this path then. With `here: true` only places where it is, none once it was deleted. With `inGit: true` where the commits have it, without the renames that this session saw and nobody has committed |
| `api.moves.names(path, { since, commit })` | The names that a page has had, newest first: `{ path, took, next }`. `took` is the commit (`sha`, `at`) in which it took that name from another page that had moved away, otherwise `null`. It follows from the order of the commits, so every device finds the same. A page that was deleted and written anew, or that comes back to its old name, takes it from nobody. `next` is the commit in which another page was first at that name after it, otherwise `null` |
| `api.moves.isCommitted(path)` | Whether a commit that has been read brought the page that is at this path. `false` for a page that was only just written or put back there: until its commit is read, nothing tells whether it is the page that was there before |
| `api.moves.livesOn(path, { since, gone, ahead, removed })` | Whether that page is still somewhere although a member (`removed.by`) deleted it at `removed.path`. A new page that Git takes for the deleted one does not count |
| `api.moves.leftFrom(path)` | `gone`, the last commit with which a page went away from this path; `reused`, whether one ever did; and `ahead`, only while Git still has another page here than this device ([Which page it is](#which-page-it-is), rule 4). `null` until the history has been read. Whoever stores a path stores `gone` and `ahead` with it, for `trail`, `livesOn` and `status` |
| `api.moves.current()`, `api.moves.ready(path)` | Reads what is new and says whether everything has been read; whether all is known about this path, or without one about every path |
| `api.moves.isLater({ sha, at }, { since, event, gone })` | Whether a commit came after a record was written; `null` until the history has been read |
| `api.places.has(path)`, `api.places.learn(paths)` | Whether a page stays on this device ([the private folder](team-files.md#the-private-folder), rule 6). `has` answers at once and knows a place that only Git ignores once `learn` has asked about it. `learn` rejects with `NOT_READY` when the rules or Git give no answer: then nothing is written to a shared record |
| `api.documentLifecycle` | `status(path)`, `history(path)`, `deletionsAt(path, since)`, `deletedPaths()`. `status(path, { since, event })` says what became of the page that a record meant; once another page has the last name of a deleted one, `path` is empty. `status`, `resolve` and `trail` also take `{ since, commit }`: the page is the one that had the path in that commit, and the time counts only where Git has no such commit |
| `orbit-moves:changed`, `orbit-identity:lifecycle`, `orbit-references:changed`, `orbit-lifecycle:health` | Pages moved; a state changed; operations or files came or went; a check ended |

The requests `document.archive`, `document.delete`, `document.restore` and `lifecycle.…` are described in the [bridge reference](../agent-bridge-reference.md). Except for `lifecycle.retry`, those that write only show what they would do unless `dryRun` is `false`.

## Older builds

- Builds 0.1.0-dev.18 to dev.22 write operations without items of kind `file`. This build moves and deletes nothing by such a record, and it cannot be tried again. It takes a page for the recorded one only by the page's own ID; the member can restore any other from its menu.
- For those builds a page without an ID of its own is back only once a `restore` record names it.
