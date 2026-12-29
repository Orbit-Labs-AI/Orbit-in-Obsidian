---
added: 2026-12-23
---

# Split View

English | [简体中文](split-view.zh-CN.md)

How Orbit Split View divides files into a Human and an Agent section: how an item gets its section, what a move does, who may do it, what the shared history records, what Undo takes back. What members see is in the [guide](../../../human/en-US/orbit-collab/files.md). General rights are on [rights](rights.md), archives on [lifecycle](lifecycle.md).

Source: `Obsidian/orbit-core/split-explorer/` (`classifier.js`, `rules-store.js`, `move-engine.js`, `history.js`), `Obsidian/split-explorer/src/collab/policy.js`, `Obsidian/split-explorer/src/collab/reviews.js`

## Records

| Record | Place | Goes |
| --- | --- | --- |
| Rules | `.split-explorer` at the top of the vault, for everybody | Never |
| Rules of one device | `rules` in the plugin's `data.json` | Never |
| History | `Collaboration/log/explorer/<YYYY-MM>/<device>.jsonl`, for the team | After 3 months; saved splits with a name stay |
| Entries of this device only | Local storage, `split-explorer-own-history`: in full what the team gets in part or not at all | After 3 months, saved splits with a name excepted, or when the newer ones fill 400,000 characters |
| Move under way | `pending-drop-<device>.jsonl` in the plugin's folder, on this device | When the move is in the history |
| View of this device | Local storage, keys that begin with `split-explorer-` | Never |

```text
AGENTS.md
/Tools
!/Tools/Guide.md
record: Changelog/
audit: /Research/Audits
```

1. A line of the rules is a pattern as in `.gitignore`: without `/` a name at any depth, with `/` before its end a path from the top of the vault. `/` at the end means folders only. Letter case does not count.
2. It puts what it matches into the Agent section, with `!` into the Human section. `record:` marks logs, `audit:` agent docs; with `!` after the colon, neither.
3. The last line that matches decides. The lines of the device come after those of the vault.
4. An exact line names one path, without `*` and `?`, such as `/Tools/Guide.md`.
5. When Git leaves conflict marks in the file, the lines of both sides count. **Keep both sides** in the settings removes the marks.
6. The local storage holds the device's ID in the history, the folder of each pane, whether the split is off or unified and, for each account, the heights and folds of the panes.

## The section of an item

The first row that says something decides.

| What | Example |
| --- | --- |
| The property `workspace` of a note | `workspace: agent` |
| The last line that matches the item | `/Tools` |
| For a name that begins with a dot: the setting **Show hidden items** | `.github` is Agent |
| The section of its folder | At the top of the vault: Human |

1. In a team's vault an exact line comes before the property, if it is the last line that matches.
2. The folder of the store is always Agent.
3. An empty folder stands in its own section, any other in each section that has something in it.
4. A page is a log if its `Types` say `Log` or `Changelog`, an agent doc if they say `Research` or `Summary`, and an ordinary page with any other type that Orbit knows. Without such a type the tags `orbit/log` and `orbit/agent` decide, then the rules, then the folder. Lists leave out logs and agent docs until somebody shows them.

## Panes

1. The first group of lines in **Folders of the panes** is the upper pane. The other groups, and every other top-level folder with something Human, are the middle one. Without groups, or while the middle pane is closed, all are in the upper pane.
2. The Agent pane has everything of the Agent section, logs and agent docs included. While it is closed, the split is off and Files lists everything.
3. Panes open by themselves only on a new device, in its first session.

## Changing a section

1. In a team's vault the change is a rule. An exact line for the path is written, or taken away if the section is right without it; the note stays as it is. **Save moves in** says whether the line goes to `.split-explorer` or stays on the device.
2. In a vault without maintainers a note gets the property `workspace`, and anything else a line.
3. In a team's vault this needs the right to edit the note and to write rules. A maintainer may write them, a member only if `.split-explorer` is not protected and the team does not share the setting `rules`. The menu and the commands leave out what is not possible.
4. Marking a page as a log or an agent doc writes the type `Log` or `Research` into it. Anything else gets a line.
5. Lines follow an item that is renamed or moved. A member needs no right to the rules for this: a maintainer's device writes the lines after it has pulled the change, unless this or a later pull changes `.split-explorer` first. It waits until Identity (`api.moves`) has read the commits and knows where the pages went; moves and other saves do not wait for this. Pulls that arrive meanwhile count together. A folder has moved when no file is left in it, apart from those of the system, and the folder to which most of its pages went was not in use before. If the new folder also got other new pages, at least half of what came with the move must be from the old folder, or more than one page and more than half of those that left it; otherwise the lines stay and the maintainer sees a notice.

6. No rule names a place in the private folders. When an item with a line moves there, the line stays as it is, as after a deletion, and Undo finds it again. A folder or another file in there takes no section and no mark, and the person is told why; so does a note in a team's vault. The private folder itself may have a line. **Move to vault rules** leaves lines that name such a place on the device. For a place that only Git ignores this holds for moves in Split View, and otherwise once this device has asked Git about it.

## Moving

| Action | The item goes |
| --- | --- |
| Drop on a folder, on its icon or on a file | Into this folder, or the folder of the file |
| Drop on the empty part of a list | Into the one folder that the pane shows. If it shows several, only the section changes |
| **Move to…** | Into a folder that the person picks |
| Paste | Into the folder of the selected row, else the folder for new items |
| **Archive (keep the folder path)**, drop on the archive | To its old path below the archive |

1. Moves, Undo and Restore run one after another.
2. An item dropped into a list gets the section of this list. If the new folder does not give it, a line is written.
3. The whole move is planned first, and every right asked. If one part is refused, nothing starts.
4. If a name is taken, a file gets a number, such as `Plan 1.md`; a folder is not moved. In the archive a folder joins the one that is there, and a file gets the date.
5. If a step fails, what has moved stays, and the rest is not moved. A notice names what was not moved.
6. Obsidian updates the links in other notes, but not for an archive: these keep their text. In the moved note, relative links keep their targets; Split View never touches its properties, code and formulas.
7. Before an archive, Split View asks Identity (`api.references.intercept`). If something belongs to the items, Identity takes over: Split View moves nothing and records nothing, and the way back is **Restore with what went with it…**.

## Who may change what

| State | When | What is possible |
| --- | --- | --- |
| No team | Nobody is named as a maintainer | What Identity does not refuse |
| Maintainer | The login is in the list that Orbit Sync has verified; without Orbit Sync, in Identity's or in `Tools/obsidian/sync.json` | Everything |
| Member | Any other known login | What Identity allows, except rule 1 |
| Not ready | Identity is loading, does not know the account, or is turned off in a team's vault | Nothing |

1. Only maintainers create, rename, move, copy or delete a top-level folder, or put something at the top of the vault.
2. For everything else Identity is asked (`api.access.can`), for a folder also about all that lies in it and about the new places. In a team's vault a missing or incomplete answer refuses.
3. It is asked when the action begins, and again right before each write. An item that was moved, removed or replaced meanwhile is left alone, and a notice names it.
4. While the folder rules only remind, the action goes on with one reminder.
5. This covers the lists with their menus and keys, new items, imports, Undo and Restore. What another plugin or program writes is not stopped here; Orbit Sync decides what reaches the team.

## New items

1. From a pane, a new note or folder goes to the folder last chosen there, else to the one folder that the pane shows; otherwise Split View asks. It gets the section of the list; if the folder has the other one, this takes a line, and a person who may not write rules is refused. From a note, Obsidian's own place for new notes counts.
2. A name with a folder in it, as in a link to `Work/Meetings/retro`, goes exactly there. Missing folders are made.
3. A name without a folder that would land where the person may not write goes to the folder of the upper pane, else into the person's own folder below **Member root**, else it is refused.
4. While Identity is loading, a new item waits up to 5 seconds and is then refused.
5. An import ends at the first file that is refused; the files before it stay.

## History

```json
{
  "v": 1, "id": "<time>-<device>-<n>", "time": "2026-12-23T08:00:00.000Z", "sequence": 4, "clock": 12, "refs": ["<id>"],
  "device": "1f0c2b7a90de4c35", "author": "alice", "type": "drop", "target": "Projects/Acme",
  "items": [{ "path": "Inbox/Plan.md", "to": "Projects/Acme/Plan.md", "kind": "note" }],
  "changes": [{ "kind": "path", "from": "Inbox/Plan.md", "to": "Projects/Acme/Plan.md", "folder": false }]
}
```

1. Each action is one entry: `drop` for a move or an archive, `move` for a section, `create`, `fold` for a line that marks logs or agent docs, `rules`, `share`, `resolve`, `undo`, `restore`, and `snapshot` for a saved split. Copies are not recorded.
2. A `rename` is recorded only if it changed a line or if an entry names the path. The list does not show it; Undo needs it to find the item.
3. An entry holds paths, names, logins, rules, the section property and link targets, never the text of a note.
4. Each device writes its own file and reads all. `refs` names the newest entries that the writer knew. The order follows `refs`, then the time.
5. A damaged line is skipped with a notice. Undo and Restore do not work across an entry of a newer build, nor while a file cannot be read.
6. Once a month a device removes its own files from before the last 3 months.
7. While **Keep a change history** is off, nothing is recorded, and Undo and Restore do not work.
8. Without the store, or with a store of layout 1, the history is in `.split-explorer-history/<YYYY-MM>-<device>.jsonl`.
9. The history names no place that stays on the device ([the private folder](team-files.md#the-private-folder), rule 6). For the team a page that goes there is gone, and one that comes out is new: Split View leaves out the items, changes, link targets, properties and lines of the device's rules that name such a place, and writes no entry if no change is left. What is left of a move that also changed the shared rules is of the type `rules`. The device keeps the full entry in its local storage and reads it instead of its own shared line, so that Undo and Restore work both ways. While Git or the rules give no answer, the whole entry stays on the device.

## Undo and Restore

1. Undo takes back one entry: the items return to their folders; lines, properties and relative links are as before. **Undo the last section change** takes the newest entry of this device. In the history everybody can undo every entry, as far as their rights go.
2. What happened since stays. An item that was renamed returns under its new name. If one item was moved or archived, the whole Undo is refused, and a notice names it. A line or a property that somebody changed stays, and the rest is taken back.
3. Undoing an Undo makes the change again.
4. **Restore…** at an entry takes back this entry and all newer ones, even if an item was moved again since. At a saved split it restores rules and section properties and moves nothing. It first shows what it will do, and does nothing if something changes before the person confirms.
5. If a step fails, the completed steps are taken back. If this fails too, the entry says **Partially completed**, the lines stand where the items are, and the same Undo can be repeated.
6. In a team's vault, one that would add `workspace` to a note is refused.

## A move that was cut off

1. A move with more than one step first writes its plan, then a line after each step; so does every Undo or Restore that moves something. If the plan cannot be written, nothing moves.
2. After a quit, a crash or a reload, Split View compares the plan with the files. What has provably moved is recorded with its lines and links, and Undo works. Nothing more moves.
3. An Undo or Restore that was cut off says **Partially completed**. Repeating it finishes the rest.
4. This waits until account, rights and team settings are known. Without the right to write rules, the moves are recorded without lines.
5. A damaged plan is renamed to `damaged-drop-…`, and nothing is moved.

## Saving the rules

1. A save waits up to 1 minute for a pull that is under way. If the pull does not end, or another one arrives, the file stays as it was.
2. Lines that somebody else changed meanwhile are joined. If both changed the same place, nothing is saved.
3. The file is replaced as a whole: after a crash it holds the old or the new rules.

## To review

1. The switch counts and lists the pages in the pane's folders that wait for the member, whatever their section or type. Those at the top of the vault are in the upper pane.
2. Identity says whether a page waits (`api.reviews.get`, page [reviews](reviews.md)). Without Identity or a known account there is no switch.

## Errors

| The member reads | When |
| --- | --- |
| **This change was not made because permissions are not ready. Try again shortly.** | Not ready: loading |
| **{path} was moved, removed or replaced in the meantime, so nothing was done to it.** | Who may change what, rule 3 |
| **Moved {path}, but some links could not be updated.** | The item has moved; the notice names the notes |
| **History unreadable or incompatible; nothing restored.** | History, rule 5 |
| **Split View could not save the move record. Check the files and restart before moving more items.** | A move that was cut off, rule 1 |
| **Sync interrupted the save. The shared rules are unchanged; try again after syncing.** | Saving the rules, rule 1 |

A refusal names the maintainers or the people in charge. The cause stands in the diagnostics, for example as `move.failed`, `drop.recovery` or `rules.rename`.

## Interface

`app.plugins.plugins["orbit-split-explorer"].api`, version 3:

| Name | Gives |
| --- | --- |
| `sectionOf(path)` | `human` or `agent`, also while the split is off and for a path that does not exist yet; `null` for what is no path in the vault |
| `kindOf(path)`, `isRecord(path)` | `record` for a log, `audit` for an agent doc, else `null`; whether it is a log |
| `paneFolders()` | The top-level folders in `upper`, `middle` and `agent`; `null` in another layout or while the split is off |
| `inheritedWorkspace(file)` | The section that a note would have without its property |
| `isLoaded()`, `isSplitActive()`, `deviceId()` | Whether the plugin is loaded and the split on; the device's ID in the history |
| `orbit-split-view:changed` | An event after a change of the settings or of the open panes |

`hasUnsavedWork()` of the plugin is `true` while a move or a save is under way; Orbit Sync then waits with an update.

## Older builds

- Builds before 0.1.0-dev.20 kept the folder of each pane and the switch for the split under `split-explorer-scopes` and `split-explorer-split-off`. These choices are taken over once.
- Builds before 0.1.0-dev.23 write `workspace` into a note also in a team's vault, leave the lines behind when a member renames something, and take a partly completed Undo for a whole one.
