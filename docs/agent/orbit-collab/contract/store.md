---
added: 2026-12-23
---

# Store

English | [简体中文](store.zh-CN.md)

What Orbit keeps in the shared vault and what each device keeps for itself: every place, who writes it, when it goes and who can read it. The page on the [journal](journal.md) explains the events, packs and history that lie here.

Source: `Obsidian/orbit-core/collab/store-layout.js`, `Obsidian/orbit-core/collab/store-removals.js`, `Obsidian/orbit-collab-core/store-catalog.js`, `Obsidian/orbit-collab-core/store-move.js`, `Obsidian/orbit-core/storage/account-state.js`, `Obsidian/orbit-core/runtime/diagnostics.js`, `Obsidian/orbit-core/runtime/quit.js`, `Obsidian/orbit-identity/src/store-ops.js`, `Obsidian/orbit-identity/src/maintenance.js`

## Records

The store is the folder `Collaboration/` at the top of the vault. Orbit Sync shares it through Git like the notes. In the table, `<YYYY-MM>` is the month of the record in UTC, `<login>` a GitHub login and `<device>` the ID of a device.

| Place | Path | Holds | Written by | Goes |
| --- | --- | --- | --- | --- |
| `readme` | `Collaboration/README.md` | What the folder is for | Identity, when it is missing | Never |
| `catalog` | `Collaboration/catalog.json` | This table, for agents | Identity on a maintainer's device | Never |
| `scope` | `Collaboration/team/scope.json` | Folders that are read for tasks and mentions; the roster page | Board, for a member | Never |
| `team` | `Collaboration/team/team.json` | Tie-breaker and decision format | Identity, for the tie-breaker | Never |
| `members` | `Collaboration/team/members.json` | Logins from the roster page | Identity, when the roster changes | Never |
| `memberFolders` | `Collaboration/team/folders` | `<login>.json`: the folders that belong to a member | Identity | Never |
| `tasks` | `Collaboration/records/tasks` | `<uuid>.md`: task notes of early builds; new tasks stand in the members' notes | Members and agents | When somebody deletes the note |
| `tasksDb` | `Collaboration/records/tasks-db` | `<YYYY-MM>/<login>--<device>.jsonl`: permission, editors, priority, assignees, decision and ID of pages | The device it names | Never |
| `tasksBase` | `Collaboration/records/tasks.base` | A list of tasks that early builds wrote | Nobody | When the store moves, unless somebody changed it |
| `decisions` | `Collaboration/records/decisions` | `<uuid>.md`: a note that shows a decision | Decisions | With its decision, unless somebody added text |
| `canvases` | `Collaboration/records/canvases` | `<uuid>.canvas`: tasks exported as a canvas | Board | Never |
| `releases` | `Collaboration/records/releases` | `<tool>-v<version>.json`: a release that everybody should install | A maintainer | Never |
| `publications` | `Collaboration/records/publications` | `<uuid>.json`: where a page was published | Projects | When the page is published again |
| `notices` | `Collaboration/records/notices` | `<YYYY-MM>/<uuid>.json`: a notice on the message board | Notify | 30 days after its end, by its sender's device, or when the sender withdraws it |
| `noticeAddresses` | `Collaboration/records/notice-addresses` | `<YYYY-MM>/<uuid>.json`: which agents a notice is from and for | Notify | With its notice |
| `events` | `Collaboration/log/events` | `<YYYY-MM>/<uuid>.json`: one change of a decision, vote, comment, reaction, member card or view | Every plugin, through the journal | Into a pack |
| `history` | `Collaboration/log/history` | `<YYYY-MM>/<uuid>.json`: a change of tasks or mentions in notes | Identity | Into a pack |
| `packs` | `Collaboration/log/packs/events` | `<uuid>.json` and `<uuid>.index.json`: settled events | Identity | Never |
| `historyPacks` | `Collaboration/log/packs/history` | `<uuid>.json` and `<uuid>.index.json`: older history | Identity | Never |
| `purged` | `Collaboration/log/purged` | `<uuid>.json`: what a member deleted | Identity | When the deletion is undone |
| `flags` | `Collaboration/log/flags` | `<uuid>.json`: archived, tie broken or vote extended | Identity | `archived`: when the decision leaves the archive |
| `admin` | `Collaboration/log/admin` | `<YYYY-MM>/<event>.json`: which admin made a change in the owner's name | Identity | Never |
| `documents` | `Collaboration/log/documents` | `<YYYY-MM>/<id>.json`: a deleted page that lives on under another path | Identity | Never; records of plain deletions by early builds at a clean-up |
| `lifecycle` | `Collaboration/log/lifecycle` | `<YYYY-MM>/<uuid>.json`: an archive, deletion or restore; `<YYYY-MM>/<device>.actions.jsonl`: what Identity then did by itself | Identity | Never |
| `diagnostics` | `Collaboration/log/diagnostics` | `<YYYY-MM>/<login>--<device>.jsonl`: errors and warnings | The device it names | After 3 months |
| `explorer` | `Collaboration/log/explorer` | `<YYYY-MM>/<device>.jsonl`: changes of the sections | Split View on that device | After 3 months, except saved states with a name |
| `staging` | `Collaboration/log/staging` | Files of a change that is being written | The journal | At once; a leftover after 1 day |
| `accounts` | `Collaboration/state/accounts` | `<login>/<namespace>--<device>.json`: [account state](#account-state) | The device it names | Entry by entry; the file at a [clean-up](#clean-up) |
| `devices` | `Collaboration/state/devices` | `<login>--<device>.json`: which build a device runs | The device it names, when its build changes | At a clean-up |
| `anchors` | `Collaboration/state/anchors` | `<topic>--<login>--<device>.json`: where the passage of a comment is now | Comments on that device | When no thread needs it |
| `index` | `Collaboration/state/index` | `<login>.json` of early builds; nothing reads it | Nobody | At a clean-up |
| `conflicts` | `Collaboration/state/conflicts` | `<uuid>.json`: the other version of a passage that two members changed | Sync | When somebody chooses a version |
| `boards` | `Collaboration/state/boards` | `default/<login>--<device>.jsonl`: positions on the whiteboard | The device it names | With its task |
| `reports` | `Collaboration/reports` | Reports of agents; Orbit does not read them | Agents | Never |

1. A file with `<device>` in its name is written by that device alone; the others read it, and at most remove it. The ID is the one in `orbit-identity-device`; `anchors` takes its first 8 characters, and `explorer` an ID of its own.
2. A name that ends in `.tmp` belongs to a write that is under way. Orbit Sync never commits such a file from the store.
3. Orbit reads no tasks or mentions from the store, except from the notes in `tasks`.
4. When Obsidian quits, writes to `accounts`, `diagnostics` and `boards` that still wait are made first. All of them together get at most 3 seconds.
5. Before Orbit removes a file from the store, it writes the path and a mark of the content down on this device (`removeRecord`, `noteRemovals`). The note counts only for the content that was removed. In `anchors` it counts for every version, because Orbit rewrites these files in place and only one device writes each. Orbit Sync asks about every other file that is missing, even a single one; [Deletions that wait](sync.md#deletions-that-wait) names what is not missing but moved.

## Who can read what

1. Everybody who has the vault can read the whole store. It is shared, not secret.
2. These places hold text that people or agents wrote: `tasks`, `tasksDb` (copies of tasks from early builds), `decisions`, `canvases`, `releases`, `notices`, `events`, `history`, `packs`, `historyPacks`, `anchors`, `conflicts` and `reports`.
3. The other places hold IDs, logins, paths, times, settings and names, but no text of a note, a comment or a task.
4. What is deleted or archived is hidden, not erased: see [Deletion and restore](journal.md#deletion-and-restore).

## Layouts

The team's store has layout 2, shown above. Early builds used layout 1, and a vault keeps it until its store is moved.

| Layout 1, below `Agent/collaboration/` | Layout 2, below `Collaboration/` |
| --- | --- |
| `settings.json`, `team.json`, `members.json`, `member-folders/` | `team/scope.json`, `team/team.json`, `team/members.json`, `team/folders/` |
| `tasks/`, `tasks-db/`, `tasks.base`, `decisions/`, `canvases/`, `releases/`, `publications/` | The same names below `records/` |
| `notices/`, `notice-addresses/` | The same names below `records/`, in a folder for each month |
| `events/`, `history/`, `admin/`, `documents/`, `lifecycle/` | The same names below `log/`, in a folder for each month |
| `purged/`, `flags/`, `diagnostics/`, `staging/` | The same names below `log/` |
| `packs/`, `history/packs/`, `explorer-history/` | `log/packs/events/`, `log/packs/history/`, `log/explorer/` |
| `accounts/`, `devices/`, `anchors/`, `index/`, `conflicts/`, `boards/` | The same names below `state/` |
| `README.md`, `catalog.json`, `reports/` | The same names |

1. A vault has layout 2 when `Collaboration/store.json` is there. Only its presence counts; its text says who moved the store and when.
2. The letter case of `Collaboration` does not count; everything below it does.
3. Only a store folder that can be listed and holds no `store.json` means layout 1. A store folder that cannot be opened counts as layout 2.
4. While the vault itself cannot be listed, a device keeps the layout it knows and looks again after 2 seconds, then 10, then every 60. A device that knows none waits.
5. When `store.json` appears or goes, here or through a pull, every plugin switches at once, without a restart.

## Moving the store

`store.migrate` moves a vault from layout 1 to layout 2.

1. Only the tie-breaker can start it, and only while Orbit Sync syncs this device. Orbit Sync waits meanwhile, so the team receives the whole move in one commit.
2. It is refused while the team has no tie-breaker, while Orbit knows no members, while the journal has diagnostics, and while a member is not ready. `force: true` passes over members who are not ready.
3. A member is ready when a device of theirs runs a build that reads layout 2, and no device of theirs that was used in the last 30 days runs an older one. The day of use is the later of two times: when the device recorded its build, and its newest account state.
4. First every file is checked. If one has no safe new path, or a record that goes to a month folder has no valid `at`, nothing moves.
5. A file that is there already is never overwritten. If both are the same, the old copy goes; if they differ, both stay and are listed. Only a page that Orbit generated gives way to one that somebody wrote.
6. If a file cannot be moved, the files that have moved go back.
7. Relative links in moved notes are corrected. `store.json` is written last.
8. If the move stops in the middle, also because Obsidian quits, Orbit Sync waits on this device until the move is finished or taken back, so the team never receives half of it. `store.migrate` finishes it; of the checks in rule 2 only the one for the tie-breaker remains. Only **Resume** in Orbit Sync ends the waiting earlier; the files are then shared as they are.
9. Files that older devices still put into the old folder are filed by Identity at its start and 10 seconds after they arrive. Of `accounts`, `devices` and `anchors` the newer file wins; with equal or unknown times both stay. Of `index`, `members` and `memberFolders` the one in the new place wins. For every other file rule 5 holds. Identity's status names each file that stays, also one that cannot be compared with its copy.

## Files of this device

None of these files is committed. From the configuration folder Orbit Sync commits only Obsidian's five settings files, the builds of shared plugins, themes and snippets.

| Folder in `<config>/plugins/` | File | Holds |
| --- | --- | --- |
| Each plugin with settings | `data.json` | The settings; the page [team files](team-files.md) says which of them the team shares |
| `orbit-identity` | `index/<login>.json` | The tasks as the history last recorded them |
| `orbit-identity` | `index/sources.cache.json`, `history-entries.json`, `journal-cache/` | Caches of notes, history and journal, their text included |
| `orbit-identity` | `snapshots/moves-index.<device>.json` | Where pages went, read from Git |
| `orbit-comments` | `snapshots/comment-locations.<device>.json` | Where the comments stand |
| `orbit-notify` | `delivery/<device>/`, `stats-cache/` | What was announced here; statistics by day |
| `orbit-projects` | `snapshots/` | Answers of GitHub |
| `orbit-tweet-card` | `cache.json` | Cards |
| `orbit-sync` | `device.json`, `config-state.json` | Choices of this device; what Orbit Sync trusts |

1. `.git/orbit-sync/` holds what Orbit Sync must remember, such as changes it holds back and versions it kept aside, and the slow operations of this device.
2. Obsidian's local storage holds the device's ID (`orbit-identity-device`), drafts that were not sent, what Orbit removed from the store until that is committed (`orbit-store-removals`), whose settings wait for a page that [stays on the device](team-files.md#the-private-folder) (`orbit-kept-settings`) and how views look, under keys that begin with `orbit-` or `split-explorer-`. Clearing it gives the device a new ID; to the team it is then a new device.
3. A cache that is missing, damaged or of another version is built again. Other small records are read with `readRecord` of `Obsidian/orbit-core/runtime/record-file.js`: a file that cannot be read at the moment is not an empty one and is not written over, and a damaged one is kept as `<file>.unreadable-<time>`.
4. A view draws its last state at once from a snapshot (`viewSnapshot`, `fileSnapshot`). It counts only for the same version, account and device. One in the local storage holds at most 256 KiB, one in `snapshots/` 4 MiB unless its owner sets another limit; a larger one is not saved.

### Settings that cannot be read

Board, Comments, Notify, Split View, Diagrams and Cards read and save `data.json` through `plugin-data.js`.

1. A file that cannot be read is tried again after 200 ms. If that fails, its bytes are copied to `data.unreadable-<hash>.json` beside it, the settings in use stay, and a notice names the copy.
2. Settings that could not be read never turn into defaults that are then saved. When no copy can be kept, nothing is saved.
3. After a save the file is read back. If the new settings are not there, the save fails with `ORBIT_SETTINGS_NOT_SAVED`, and a file cut short gets its former text back. If another program wrote other settings meanwhile, those stay.

## Account state

What all devices of one GitHub account must agree on. Each device writes one file for each namespace and reads those of the account's other devices.

```json
{ "schema": 1, "login": "alice", "namespace": "notify", "device": "<device>", "entries": { "visit:at": [1766476800000, 1766476800000] } }
```

An entry is a key with its value and its time in milliseconds.

| Namespace | Holds | An entry lasts |
| --- | --- | --- |
| `identity` | Reminders that were acknowledged; the state of the guide | 180 days; `onboarding.v1` for good |
| `notify` | What was read, archived, snoozed and announced; since when the inbox counts (`feed:readBefore`, `feed:parts`); the last visit to the team's activity | 180 days; `r:`, `b:`, `ia:` and `ix:` 30 days, `z:` 31 days; `visit:` and `feed:` for good |
| `workspace` | The open tabs | 180 days |

1. The newest entry of a key counts, whichever device wrote it. Of two with the same time, the one from the greater device ID counts. The value `null` deletes the key.
2. A member's new choice wins over every version this device has seen, even one from a clock that runs fast. The writer notes the replaced version in an entry `@orbit:clock:<n>`, whose value names its key, its device and its time.
3. An entry dated more than 24 hours ahead of the device's clock stays in its file, and counts only once it is less than 24 hours ahead.
4. A device never writes its file before it has read it or knows that there is none. If the file changes meanwhile, it stays and the write is tried again.
5. A file that cannot be read, this device's or another's, is read again after 2 seconds, then after 10, then every 60.
6. Writes wait 1.5 seconds. A failed one is repeated after 5 seconds, 30 seconds, 2 minutes, and then every 5 minutes.
7. A file takes at most 20,000 entries and 900,000 bytes. After that the oldest entries go, but none that lasts for good. A file above 1 MiB is not read, and its device no longer writes it.
8. Values hold no text of notes or comments and no titles. Paths of notes do occur.

## Diagnostics

Errors, warnings and slow operations of every plugin, one JSON object in each line.

```json
{ "v": 1, "ts": "2026-12-23T08:00:00.000Z", "login": "alice", "device": "1f0c2b7a", "plugin": "orbit-identity", "build": "<build>", "level": "warn", "event": "store.layout-unseen", "data": { "layout": 2 } }
```

| Level | Goes to | Within |
| --- | --- | --- |
| `error`, `warn` | The place `diagnostics`, for the team | 60 seconds |
| `info` with `keep: true` | The place `diagnostics` | 30 minutes |
| `perf`; `info` with `keep: "local"` | `.git/orbit-sync/diagnostics/<YYYY-MM-DD>.jsonl`, on this device only | 30 minutes |
| Any other `info` | Memory, with the last 500 records of all levels | At once |

1. An operation is recorded by itself when it took at least 250 ms and is one of the 3 slowest of its kind since the last write; the others are only counted, in `perf.summary`.
2. Before a record is kept, the vault's path becomes `<vault>`, the home folder `~`, an e-mail address `<email>`, the user part of a URL `<credentials>` and a GitHub token `<token>`. The values of keys such as `text`, `body` and `excerpt` become `<redacted>`.
3. A device's file takes 4 MiB in a month, then only errors and warnings up to 1 MiB more, then nothing until the next month. The local file takes 2 MiB in a day, with one earlier part of the same size, and lasts 14 days.
4. When a write fails, its errors and warnings are tried once more; the rest of it is lost. After a write that takes over 30 seconds nothing is tried again.

## Clean-up

**Rebuild caches and clean up** lists what it would do and acts after a confirmation. `maintenance.clean` does the same for agents and only lists unless `dryRun` is `false`.

1. Nothing is removed while the store moves, while Orbit Sync is synchronizing or while the journal has diagnostics.
2. For this device it removes what an installer left more than 7 days ago, `*.tmp` files in the store older than 1 day, the history baselines of other accounts, and reminder receipts that have moved to the account state. Then it builds the caches again. It only counts what lies in `.trash`.
3. The shared step is for maintainers. It removes the files in `index`, the README pages that Orbit generated below the store's own unless they are open, records of deleted pages that early builds left in `documents`, and the files of silent devices in `devices` and `accounts`. When a folder of the store cannot be listed, it removes nothing. Orbit Sync waits meanwhile, so the team receives one commit.
4. A device is silent when its record, its newest account state and the times of all files in the store whose names hold the first 8 characters of its ID lie more than 180 days back. If one of these cannot be read, the device is not silent. Its file in `accounts` also stays while it has an entry that still counts, such as one that lasts for good.
5. The files in `index` and the README pages wait while a device used in the last 30 days runs a build that still needs them.

## Agent folders

Orbit finds these folders at the top of the vault by any of their names, in any letter case. The first name wins, and it is the one for a new folder.

| Key | Names |
| --- | --- |
| `archive` | `Archive` |
| `attachments` | `Attachments`, `attachments` |
| `store` | `Collaboration`, `collaboration` |
| `guides` | `Guides`, `guides`, `materials` |
| `memory` | `Memory`, `memory` |
| `templates` | `Templates`, `templates` |
| `tools` | `Tools`, `tools` |

## Errors

| The member reads | When |
| --- | --- |
| **Orbit is moving its shared records to the new store layout. Try again in a moment.** | A write during a move |
| **Only the tie-breaker @{login} can move the store.** | Moving, rule 1 |
| **Orbit Sync has to sync this device for this, so that the team receives the change as a whole. Turn it on, then try again.** | Moving, rule 1; Clean-up, rule 3 |
| **A store move stopped before it finished, so Orbit Sync stays paused on the tie-breaker's device.** | Moving, rule 8 |
| **{count} file(s) in {legacy} differ from their copy in {path} and stay where they are for review: {files}** | Moving, rule 9 |
| **Orbit could not read the saved state on this device; the file is unchanged and Orbit will try again.** | Account state, rule 5 |
| **Orbit could not read the saved state from another device; the file is unchanged and Orbit will try again.** | Account state, rule 5 |
| **Orbit could not list all shared folders, so nothing was removed.** | Clean-up, rule 3 |
| **{plugin}: the settings file cannot be read, so the settings in use stay. The file was kept as {path}.** | Settings, rule 1 |

## Interface

| Name | Gives |
| --- | --- |
| `store.status`, `store.migrate` | The layout, who is not ready and the last move; the move |
| `store.catalog` | The places as JSON (`catalogOf`) |
| `maintenance.status`, `maintenance.clean` | What a clean-up would do; the clean-up |
| `diagnostics.recent`, `diagnostics.stats`, `diagnostics.flush` | The records in memory; counts; writing them now |
| `place(key)`, `recordAt(key, id, at)` | The path of a place, of a record in it |
| `resolveTop(names, key)`, `teamConfigPath(names, file)` | An agent folder as this vault spells it; a file in `Tools/obsidian/` |
| `AccountState` | One namespace of the account state |
| `createLogger(app, { plugin, build })` | Diagnostics of one plugin; its owner calls `dispose()` at unload |

The requests are described in the [bridge reference](../agent-bridge-reference.md).

## Older builds

- Builds before 0.0.6 know layout 1 only. The later builds of 0.0 find the store only under the name `collaboration/`, in this spelling.
- The builds of 0.0 still read `index`. Builds before 0.1.0-dev.17 write the README pages again when they are missing.
- A build ignores a place that it does not know. The builds of 0.0 do not know `admin`, `documents`, `diagnostics`, `catalog`, `explorer` and `boards`; those before 0.1.0-dev.18 do not know `publications`, `notices`, `lifecycle` and `staging`; those before 0.1.0-dev.20 do not know `tasksDb`.
