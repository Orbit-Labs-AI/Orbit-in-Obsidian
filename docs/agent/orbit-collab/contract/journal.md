---
added: 2026-12-23
---

# Journal

English | [简体中文](journal.zh-CN.md)

The shared log of decisions, votes, comments, reactions, member cards and saved views: what a change looks like, which changes count, how a record goes and comes back, and how old records move into packs. The page on the [store](store.md) names the folders. Who may do what stands on the page [rights](rights.md).

Source: `Obsidian/orbit-core/collab/journal.js`, `Obsidian/orbit-core/collab/journal-pack.js`, `Obsidian/orbit-core/collab/core-constants.js`, `Obsidian/orbit-core/collab/pack.js`, `Obsidian/orbit-core/storage/staged-files.js`, `Obsidian/orbit-collab-core/history-store.js`, `Obsidian/orbit-collab-core/history-compact.js`, `Obsidian/orbit-collab-core/task-observation.js`

## Records

A record is everything with one `entity` and one `entityId`. It is never stored as a whole. Each change is an event, a file that nobody changes afterwards, and every device computes the record from its events.

```json
{
  "schema": 1,
  "id": "<uuid>",
  "entity": "comment",
  "entityId": "<uuid>",
  "actor": "alice",
  "at": "2026-12-23T08:00:00.000Z",
  "parents": ["<uuid>"],
  "patch": { "resolved": true, "authors": ["alice"] }
}
```

- `id` is also the name of the file. `parents` names the events that the writer had seen last. `patch` holds only the fields that change, and in a comment also who wrote this event: `authors`, and `agent` for an agent.
- The first event of a record has no `parents`. It holds every required field and `owner`: its own `actor`, for good.

| `entity` | `entityId` | Fields |
| --- | --- | --- |
| `decision` | A UUID | `title`, `options`, `mode`, `allowOther`, `eligible`, `quorum`, `closesAt`, `status`, `outcome`, `rationale`, `taskId`, `priority`, `permission`, `editors`, `links` |
| `ballot` | `<decision>--<login>` | `decisionId`, `choices`, `otherText`, `withdrawn` |
| `comment` | A UUID | `taskId`, `decisionId`, `documentId`, `parentId`, `text`, `anchor`, `range`, `origin`, `resolved`, `deleted`, `authors`, `agent` |
| `reaction` | `<comment>--<login>` | `commentId`, `value` |
| `member` | The login | `label`, `aliases` |
| `view` | A UUID | `name`, `filters`, `groupBy`, `sortBy` |
| `task` | A UUID | The fields of a task. Only early builds created such tasks; new ones stand in notes |

Three other kinds of file change what a record shows:

| File | Keys | Says |
| --- | --- | --- |
| Deletion receipt, in `purged` | `schema`, `id`, `actor`, `at`, `entities` | These records are deleted |
| Flag, in `flags` | `schema`, `id`, `actor`, `at`, `flag`, `entities`; a `tiebreak` also `choice`, an `extension` also `deadline`, `extensions`, `reason`, `since` | This decision is archived, its tie is broken, or its vote runs longer |
| Admin receipt, in `admin` | `schema`, `event`, `entity`, `entityId`, `admin`, `owner`, `at` | An admin wrote this event in the owner's name |

## Heads and conflicts

1. A head is an event that no other event of the record names in `parents`. A record can have several; `heads` lists them.
2. Neither the clock nor the order of arrival decides, only `parents` does. Devices with the same files compute the same record.
3. When two devices change different fields without having seen each other's event, both changes count.
4. When they change the same field, equal values are no conflict. Different values are one: `conflicts` lists each with `event`, `actor` and `at`, and `values` leaves the field out.
5. A record with a conflict takes only a change with `resolve: true` that sets every field in conflict.
6. A decision whose outcome is no longer one of its options has a conflict in `outcome`.
7. A member can create the same ballot, reaction or member card on two devices; the two are joined like other changes. Two first events of any other record do not fit together, and the record is held (see [Files that do not count](#files-that-do-not-count)).

## Writing

Writes of one device take turns.

1. The journal first reads what has changed on the disk, and wakes packed records that the write touches.
2. It checks the write. Nothing has been written yet.
3. `onPending` receives the record as it will be, so that a view can show it. Then `beforeWrite` of the caller is asked, once.
4. Every file is written under a temporary name, in `staging` or, for a pack, beside its place. Then the files are renamed into place: events that return from a pack, the admin receipt, the extension of a vote, the event itself. A file that has to go, goes last.
5. Before the first file and before every rename and removal the journal checks three things: that it is still open, that the account is still the same, and that the right to this change still holds.
6. When a check or the disk refuses, everything that has appeared is taken back, and the caller gets the reason.

The journal refuses a write when

- no GitHub login is known, a field is unknown or its value not valid, or the event would be larger than 64 KiB;
- the record is deleted, archived or held;
- others have changed the record: `expectedHeads` differs from its heads. Reactions, deletions and archiving always need `expectedHeads`; other changes are checked when they pass it;
- the member may not make this change;
- a task, decision or comment that it names is missing or has a conflict, subtasks or blocking tasks would form a circle, or a reply belongs to another topic than its parent or to a resolved thread;
- it would change a fixed field: `decisionId` of a ballot, `commentId` of a reaction, or `taskId`, `decisionId`, `documentId`, `parentId` or `origin` of a comment;
- the record has 1,000 events;
- the journal has 50,000 active events: events in single files, without those of deleted records. Even then a decision can be closed, and a comment resolved or marked `deleted`.

Deleting a record and archiving a decision add no event to it. Both also work with a conflict and at these two limits, and an archived decision can be deleted.

## Reading

1. Every file is checked as strictly as at a write: its keys, `schema`, name, size and values. The same goes for each event in a pack.
2. A record counts only if all `parents` are there, no fixed field changes, and each event is by somebody who may write it: its owner; for a task everybody, but only its owner changes `permission` and `editors`. The decision behind a page review can also be closed and reopened by a reviewer, and reopened by everybody whom its `permission` lets edit.
3. `actor` is what the writing device states; nothing proves it. A member who forges a name is not stopped here.
4. Parsed files stay in `journal-cache` on the device and are used while the size and the time of a file are the same. 15 seconds after the start the journal checks them against the disk: every file whose size or time differs, and a sample of the others.
5. `list` and `get` give frozen copies, without records that are deleted, held or packed.

### Files that do not count

One bad file never stops the others.

| Found | Result |
| --- | --- |
| A file that cannot be parsed, a flag that is not valid, or an event of an `entity` that only a newer build knows | It is listed. Records keep their older state and can be changed |
| An event with a value that is not valid | Its record is held |
| An event or flag with a key, a field, a `flag` or a `schema` of a newer build | Its record is held until this device has that build |
| Such an event or flag in the name of somebody who may not change the record | The file is ignored. The record stays as it was |
| Such an event when nothing else of its record is there | It is listed and holds nothing. But a vote in the voter's own name holds the vote, and a first event its new record |
| Two different files with the same `id`, two first events, or valid events that break rule 2 of [Reading](#reading) | The record is held |
| A pack that is missing or not valid although a shown record needs it | The records it is needed for are held |
| A deletion receipt, an admin receipt or the index of a pack that is not valid | It is skipped with a notice |
| Any other file or folder | It is ignored; a file in `purged` or `admin` with a notice |

1. In this table a record may be changed by its owner, by an admin and, unless it is a comment or a reaction, by everybody whom its `permission` lets edit. A vote belongs to the voter alone.
2. A held record is in no list and takes no change. It comes back by itself when its files are in order.
3. While a vote is held, its decision has no result, unless its owner has already closed it.
4. [Packing](#packing) leaves held events and their topics where they are.
5. `journal.held` gives the held records and the listed and ignored files with their reasons, and for a file the Git author who added it. **Rebuild caches and clean up** shows the same list, and maintainers see a hint in Identity's status. Notices appear in this status for every member.
6. While `events`, `purged`, `flags` or `packs` cannot be listed, nothing can be written. While `admin` cannot be listed, no admin receipt counts.

### Files that cannot be read at the moment

Another program holds the file, or the disk reports an error. That does not mean that the file is missing or damaged.

1. What was read of it before still counts.
2. It is read again before the next write, and also after 2 seconds, then after 10, then every 60.
3. A file in `events`, `purged` or `flags` stops every write and all packing for 2 minutes, because it may delete, end or archive any record. After that it is only listed.
4. A pack stops only what needs it, an admin receipt nothing.

## Deletion and restore

1. `purge` deletes a decision or a comment. It writes one receipt that names every record that goes with it: all replies of a comment, the whole thread of a page when its first comment goes, the ballots and comments of a decision, and their reactions.
2. The events stay. Events that arrive later for a deleted record are hidden too, also a reply or a vote that the receipt does not name.
3. `restore` removes the receipt. The member who deleted can do that, or an admin. What another receipt also names stays deleted.
4. `deleted: true` is something else: it hides one comment and keeps its replies, and it can be taken back like any change.
5. Nothing is erased. The text stays in the vault, in Git's history and on every device.

## Flags

1. `archive` writes a flag `archived` for a decision. The decision can still be read, but nobody can change it, vote, comment or react. `unarchive` removes all such flags of the decision.
2. A flag `tiebreak` holds the choice of the tie-breaker, a flag `extension` the longer time of a vote. Both stay for good; the page [decisions](decisions.md) says when they count.

## Changes by an admin

1. An admin's change of another member's decision, comment or task `permission` and `editors` is written with the owner as `actor`. An admin receipt, written before the event, names the admin. The words of a comment stay its author's alone.
2. A change of a task that touches these two fields and others becomes two events. Both are checked before the first is written.
3. A receipt counts while its event is there and fits it, the owner it names owns the record, and the admin it names is still an admin. History and conflicts then show the admin in `by`.
4. Archiving and deleting for somebody else needs no admin receipt: the flag or the deletion receipt names the admin. A restore only removes that file; who did it stands in Git's history alone.

## Packing

Settled records leave their single files for packs, so that Orbit starts faster. No event changes.

1. A topic moves as a whole: a decision with its ballots, comments and reactions, a thread on a page, or everything that one deletion took. Member cards, views, tasks and the threads on tasks never move.
2. A decision is settled when it is closed or a draft, or when its vote has ended and nobody has to act; a thread when it is resolved or deleted. A topic with a conflict or a held record is not settled.
3. A topic moves 7 days after its last event, a draft after 30 days, a deletion after 3 days. From 30,000 active events on it is 3 days and 1 day. A vote that ended by its deadline counts from its end, or from the choice of the tie-breaker if that came later.
4. Identity starts a pass about 2 minutes after its start and then once a day; once an hour after a failed pass or with 40,000 active events. Every member's device packs for all.
5. A pass writes packs when 20 events are due, or a topic from an earlier month, or one that is 7 days over its time.
6. A pack is a body `<uuid>.json` with at most 4,000 events and 4 MiB, and an index `<uuid>.index.json` with at most 512 KiB. Both are read back and compared. Then Git is asked whether it ignores the packs: only a clear no counts, otherwise the pass fails and removes nothing. After that each single file is read once more, compared and removed, later events before earlier ones. A pass that is interrupted leaves events twice, never a gap, and an event that is there twice counts once.
7. At the start only the indexes are read, and a body only where its index is missing or not valid. A packed record is in no list. `get` answers `null` and wakes it, and `warming` says when it is there; `thaw` wakes records, decisions, deletions or the threads of a page.
8. A write to a packed topic first brings all its events back as single files.
9. A pass also brings back a topic that got new events, or was restored, on a device that did not know the pack. It removes leftovers in `staging` after 1 day, and an event file that was cut short when a pack holds the event.

## Observed history

`history` tells what changed in the tasks and mentions that stand in notes.

1. A device compares every scan with the state it recorded last. It writes a change 60 seconds after the latest one, at most 10 minutes after the first. What was changed back by then leaves nothing.
2. The devices of the assignees and the owner write it; if an item has neither, those of the page's authors; if there are none, every device. A member's second device does not repeat what the first has recorded, unless something else was recorded about the item since: a task that was ticked, reopened and ticked again keeps every step.
3. The record, a `source-observation`, holds the fields that differ, before and after. An item with an Orbit ID, such as a task, is held whole when it appears or goes; for other items this is not recorded. Of `source.text`, the item's text in the note, only the SHA-256 value is kept when it is longer than 240 characters.
4. What somebody does through Orbit is recorded by its name, as `…-intent` before and `…-completed` after it. The device that did it writes no `source-observation` for it; those of other people concerned do.
5. Items that went into the archive or were deleted are only named, at once, in `moved-to-archive` and `source-deleted`.
6. A new device takes its first scan as the state to compare with and writes nothing.
7. Once in a session, 3 minutes after its start, a device packs its member's records that are older than 30 days, if there are at least 200. A pack holds at most 5,000 records and 8 MiB. Git is asked here too before anything is removed, see rule 6 of [Packing](#packing). `history.compact`, for maintainers, packs the records of all members at once when `dryRun` is `false`; Orbit Sync waits meanwhile. It drops a change that was recorded again within an hour, unless another change of the same item lies between.
8. A question fails when a record cannot be read at that moment. If the next question cannot read it either, the record is left out, and every later question tries it again. A damaged record is left out at once, until its file changes. Identity's status counts both. Two different copies of one record are an error.

## Errors

| The member reads | When |
| --- | --- |
| **This record changed during your action. Refresh and review before saving; your draft is not discarded.** | `expectedHeads` differs |
| **Review and explicitly resolve every conflicting field before writing.** | Conflicts, rule 5 |
| **This item was deleted. Refresh to see the current list.** | A write to a deleted record |
| **This decision is archived. Restore it before changing it, voting or commenting.** | A write to an archived decision |
| **Your account changed before this was saved, so nothing was changed. Check the account in Orbit Identity and try again.** | Writing, rule 5 |
| **You are no longer an admin of this team, so your change to someone else's item was not saved.** | Writing, rule 5 |
| **Orbit was turned off or updated before this was saved, so nothing was changed. Try again.** | Writing, rule 5 |
| **This item cannot be changed on this device yet, because a newer Orbit build changed it. Update Orbit here, then try again.** | A write to a record that is held because of a newer build |
| **This item cannot be changed on this device yet, because one of its files is damaged or missing. Ask a maintainer to repair it; Rebuild caches and clean up names the file.** | A write to a record that is held for another reason |
| **A file of the shared log cannot be read at the moment, so nothing was changed. Try again shortly.** | The first 2 minutes of an unreadable file |
| **A history pack is missing or unreadable; finish Git sync before writing.** | A write that needs this pack |
| **Git could not say whether it ignores the history packs, so nothing was removed.** | Packing, rule 6: Git is missing, failed or took more than 5 seconds |
| **This item has reached 1,000 changes and is now read-only. Copy it into a new item to continue.** | A record with 1,000 events |
| **These items' events are no longer in the vault. Restore them from Git history.** | A deletion whose events are gone |

A record with more than 5,000 events is left out of every list, with a notice.

## Interface

Identity's `api` gives the other plugins `get`, `list`, `mutate`, `purge`, `restore`, `archive`, `unarchive`, `held`, `hidden`, `isCold`, `warming` and `thaw`. A plugin that misses a record asks `held(kind, id)` and `isCold(kind, id)` before it treats the record as gone. `orbit-collab:changed` names the `keys` of the records that changed and the `places` whose files did; without `keys` anything may have changed.

| Request | Gives |
| --- | --- |
| `journal.receipts`, `journal.restore` | The deletions, packed ones too; undoes one |
| `journal.held` | What does not count, and why |
| `journal.capacity` | Active events, their limit, packs, and a warning from 30,000 active events or 100,000 files on |
| `journal.cold`, `journal.thaw` | The packed topics; wakes some |
| `journal.compact` | A packing pass now |
| `history.query`, `history.compact` | The history of an item, newest first; packs all history, or only says what that would do |

The [bridge reference](../agent-bridge-reference.md) describes their parameters.

## Older builds

- Build 0.0.9 wrote an admin's change as an event of the admin with `admin: true`. It still counts unless it is a first event; in a comment it may change only `resolved`.
- The first builds kept events in `.orbit-collab/events/`. Identity copies them into `events` and leaves the originals alone. A topic with such an event is never packed.
- An early build removed the events of what it deleted. Such a deletion cannot be restored here.
- Builds before 0.1.0-dev.18 stop every write as soon as one file does not count.
- The history of the builds of 0.0 holds whole items and records named `initial-index`. They are read as they are.
