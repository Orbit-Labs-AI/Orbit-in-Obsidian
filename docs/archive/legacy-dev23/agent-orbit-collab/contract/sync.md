---
added: 2026-12-23
---

# Sync

English | [简体中文](sync.zh-CN.md)

How Orbit Sync shares the vault through Git: when it commits, pulls and pushes, how it merges, what it asks the members, and whose turn it is when several programs write at once. [Team files](team-files.md) says what it holds back because of the team's rules. The [guide](../../../human/en-US/orbit-collab/sync.md) is for members.

Source: `engine.js`, `engine-commit.js`, `signing.js`, `move-steps.js`, `new-records.js`, `renames.js`, `letter-case.js`, `disk-names.js`, `engine-pull.js`, `git.js`, `deletions.js`, `merge.js`, `conflicts.js`, `open-notes.js`, `canvas-view.js`, `presence.js`, `landing.js`, `holds.js` and `plugin.js` in `Obsidian/orbit-sync/src`; `Obsidian/orbit-core/storage/open-editor.js`, `Obsidian/orbit-core/storage/note-text.js`, `Obsidian/orbit-core/collab/store-removals.js`, `Obsidian/orbit-collab-core/sync-hold.js`, `Obsidian/orbit-identity/src/sync-takeover.js`

## Records

| Record | Place | Goes |
| --- | --- | --- |
| Conflict record | `Collaboration/state/conflicts/<uuid>.json`, for the team | When somebody settles it |
| Choices of this device | `device.json` in the plugin's folder | Never |
| Pause and holds | `.git/orbit-sync.pause` | When neither is left |
| Vault lock | `.git/orbit-sync.lock` | When the cycle or action ends |
| Files that still have to arrive: from a pull, or because their deletion was refused | `.git/orbit-sync/pull.json` | When the last one has arrived |
| Files on their way into the vault | `.git/orbit-sync/landing/` | At the end of the pull, or in the next cycle |
| Newest commit seen on the team's branch | `.git/orbit-sync/remote-tip` | Never |
| Conflicts in files that are not committed yet: open notes and [held changes](team-files.md#held-changes) | `.git/orbit-sync/held-conflicts/` | When the file is committed or the conflict is over |
| Files that lost their text in a crash | `.git/orbit-sync/emptied.json` | When the member has decided, or the text is back |
| Pages whose new place is not synced, with their old one | `.git/orbit-sync/half-moves.json` | When the new place syncs, or the old one has the team's text again |
| Names that this disk still has to take from the team, and that it was compared once | `.git/orbit-sync/disk-names.json` | A name goes when the disk has it; the file stays |
| Renames that Obsidian reported and that are not committed yet | `.git/orbit-sync/renames.json` | When their commit is made, or the page is back at its old place |
| Versions kept aside | `.git/orbit-sync/kept/<UTC time>/<path>` | At a clean-up, after 30 days |

```json
{
  "schema": 1, "id": "<uuid>", "path": "Projects/Plan.md", "kind": "text", "at": 1798012800000,
  "line": 4, "from": 18, "to": 37, "quote": "We ship on Friday.\n",
  "prefix": "# Plan\n\n## Dates\n\n", "suffix": "\n## Risks\n\nNone.\n",
  "base": "We ship soon.\n", "ours": "We ship on Friday.\n", "theirs": "We ship on Monday.\n",
  "oursLogin": "alice", "theirsLogin": "bob", "copyPath": ""
}
```

1. Without `device.json` the device syncs. While the file is damaged or cannot be read, sync is off. Only the member's own choice replaces a damaged one, and the old file stays beside it.
2. A record in `.git/orbit-sync/` is replaced as a whole, so a power cut leaves the old one or the new one. What cannot be read is unknown, never empty: what depends on it waits, and it is read again. A damaged JSON file becomes `<file>.unreadable-<time>`, and a new one begins. `pull.json`, `held-merges.json` and `half-moves.json`, which nothing else could tell again, have a copy, `<file>.copy`: it takes the place of a damaged file in one step, and until it can, what depends on the record waits. Only when `pull.json` and its copy are both damaged do they stay, and all commits stop.

## Git

1. Orbit Sync runs the computer's Git, version 2.38 or newer, without questions, always in the vault's own repository.
2. The first sync of a device fixes its branch and the upstream (`branch`, `upstream`). With another branch or upstream sync stops; Orbit Sync never switches.
3. It never rebases, never moves a branch back and never overwrites commits of others.
4. A command that reads may take 1 minute, one that writes 2. `fetch` and `push` go on while they make progress: they end after 2 minutes without any, over HTTPS after 20 seconds below 1,000 bytes a second. Time asleep does not count. What Git has started ends with it.
5. A lock file of Git is waited for. One that is older than 10 minutes while no Git process runs in the vault stops sync until the member removes it.

## The cycle

1. A cycle finishes what was cut off, commits, fetches, merges, brings the result into the vault and pushes. Between these steps it looks for a pause, a hold and another branch.
2. The next cycle starts:

| After | In |
| --- | --- |
| An edit, once it is saved | 3 seconds after the last one, at most 15 after the first |
| A change in `events`, `purged`, `flags`, `admin`, `documents`, `releases` or `conflicts` of the [store](store.md) | 0.4 seconds, 4 times a minute; then as after an edit |
| The start, **Sync now**, **Resume**; the network returns or the computer wakes; the window comes to the front more than 5 seconds after a sync, or gets input again after 2 minutes | At once |
| Nothing | `fetchSeconds` while the device is in use (10, or 5 to 120 by choice), otherwise at least 60 seconds |
| A pull | 5 seconds. While the device is in use, every 5 seconds for 2 minutes, and while a note is being edited on another device |
| A change from another device to the note in front, less than 5 minutes old, while this device is in use | 3 seconds. Such a cycle commits only when Orbit Sync last asked Git for changed files 2 minutes ago or more; when a commit came due while it ran, the next one commits |

3. A device is in use while its window is in front and got input in the last 2 minutes. When nothing happens for 2, 10 and 30 minutes, the wait becomes 2, 3 and 6 times as long, up to 60 seconds in use and 5 minutes otherwise.
4. Files that plugins write by themselves start no cycle. They leave with the next commit, or alone after a while: `accounts` after 10 minutes, `diagnostics` after 4 hours, `devices`, `anchors`, `index`, `boards`, `history` and `explorer` after 1 minute.
5. Orbit Sync asks Git for changed files after a change that Obsidian reports, at the start, on request and after a pause, otherwise every 2 minutes. A file that it wrote itself does not count while it holds exactly that text. A clean Git status is not enough for a tracked file that Obsidian reported or for a copy that kept an earlier modification time. Orbit Sync checks the reported file against the indexed content and looks for changes to the copy's timestamps down to the nanosecond, checking the content when the timestamps are in doubt.
6. With the team setting `remoteHeadProbe`, Orbit Projects asks GitHub every 2 seconds in use and every 15 otherwise whether the branch has moved. If it has, Orbit Sync fetches. The cycles above go on.

## What a commit holds

1. Open notes are saved first. A note that cannot be saved, or is only half written, waits for the next commit; the rest goes out.
2. A commit holds exactly the bytes that were checked. After finding the candidates, Orbit Sync stages each file once in a private index. Every rule looks at that copy. What is saved or staged meanwhile belongs to the next commit.
3. Orbit Sync does not run `git commit`. It runs the repository's hooks for a commit, and moves the branch only from the commit at which the step began. A commit or a change of branch that came in between wins.
4. The message is `docs(sync): <time> · <n> files`, with the [notes that were edited](#who-is-editing).
5. Some files stay on the device, unchanged, and the team keeps its version. `status().skipped` names them with the reason.

| Stays here | Which |
| --- | --- |
| Only a new file | A name that Windows does not allow, or that differs from another only in letter case; programs, such as `.exe`, `.dmg` and `.app`; a hidden folder at the top of the vault in which the team has nothing |
| Any file | Above 50 MB; a symbolic link, or what lies behind a linked folder, which is one that Git does not go through or that leads nowhere; what cannot be read; a binary file that `.gitattributes` would change; a repository inside the vault, also a new submodule; the private folder |

6. A deletion waits while the new place of the page is not in the commit. So the team keeps the old name, and a move never goes out by half. The new place is known from `half-moves.json`, from what Obsidian reported, or by the text; while a new file cannot be read, every page that left in the same step waits. A page that takes the old name of one that waits, whatever it waits for, waits with it, and so does every further page that took over a name from one of these. This holds without edit rules too, for a new page as for a renamed one, and for a rename by another program as far as the text tells it. So nothing of the team's page is replaced, `status().skipped` names every one of them, and all go out by themselves in the step in which the first one can. A page in the private folder or in `.trash` counts as deleted.
7. A file whose text is gone when Orbit Sync first looks after a start, or that ends in zeros, as after a power cut, waits too. `status().heldEmptied` names them. The member restores the team's version or publishes the file as it is. If the team changes the file first, its version comes in place: what the member has written there since stays beside it as a conflict copy, and a file without such words goes to `kept/`. A page that Obsidian reported as renamed is compared with the team's version under its earlier name, at every commit step and not only after a start. It waits under the new name, further renames included, and the team keeps the old one. A new page that takes the old name meanwhile waits with it, unless it holds the team's text: then nothing is lost, and the question ends. If the team changes, moves or deletes that page first, a renamed file without words goes to `kept/`, and one with words becomes a page of its own.
8. A page that was renamed and changed in the same step goes out in two commits. The first moves the old bytes to the new name, together with every other page that Obsidian reported as renamed; the second holds the rest. So every device, every build and Git itself know the move for certain, and a change made elsewhere follows the page. The names that Obsidian reports are taken as Git spells them; only the links that Obsidian rewrites follow the names as they were reported. The branch moves once, over both. Both carry the same time and the same `Orbit-Editing` lines, so they count as one step. A page that takes the name of another one moves after it, in a commit of its own, up to 8 in a row.
9. One commit is enough when only the name changed. It also stays at one when the member may put a page at the new place but not change it there, and when another program renamed the file: Orbit Sync never guesses a move. Should another page take the old name of a page that may only be put there, that page moves first, with its new text. A rename that waits for its commit outlasts a restart.
10. Git on Mac and Windows does not see a change of only the letter case in a name. When Obsidian reported one, it goes out in a commit of its own before the others, as a rename that changes nothing else (`letter-case.js`). So every device has the new name, and comments, tasks and rights stay with the page. A folder goes with every file in it or not at all: it waits while one of them waits for a merge, an answer or its arrival, and as long as the member may not rename one of them. `status().skipped` names it, and what is written meanwhile goes out under the old name. The store, `<config>` and the team files keep their spelling, because Orbit looks for them by name. A change of letter case made outside Obsidian is reported by nobody, so Orbit Sync finds it itself (`disk-names.js`): it compares the names on the disk with those in Git once after every start, then for each new name that Obsidian reports and each place that a pull adds. A spelling that Git never had for this place is the member's and goes out in the same way. A spelling that Git had before is one that a pull left behind: the disk takes the team's, and nothing is sent. So no two devices send a letter case back and forth, and an earlier letter case comes back only by a rename in Obsidian. When a pull brings the first file of a folder that is here in other letters, the folder takes the team's too. So does every folder at the first look of a device with this build, because an older build can stop at the new letter case of a folder. While another program holds the name, `status().skipped` names it.
11. A new event in the store that names a page by a name which the page has left since goes out in the commit of that rename, not after it. The time in the event decides, not that of its file. Within one commit, what was written counts as older than what was renamed or deleted, so the event needs no commit of its own.
12. When an event uses a name that a page had only for a moment, or the first name of a new page, one commit before shows the page under that name. This is left out when the name is private, ignored by Git or not allowed for the member, when another page gets it before the commit, and when the page comes back to an earlier name. The event then follows in the last commit.
13. A new letter case waits for one commit step while a new event names a page under the old one.

## Deletions that wait

1. When a commit would delete more than 100 files outside the store, their deletion waits. A file that only moved does not count: the commit has its content under another name, or Obsidian reported the new name.
2. In the store one file is enough, whatever its place: it waits unless Orbit removed it itself. Orbit writes its own removals down on the device before the file goes, see rule 5 of [Store](store.md#records). So they go out without a question, also after a restart, and also when the file was the only one of its folder.
3. A record is not lost either if the commit shows where it went: to its place in the other layout, into a whole pack, or away with a restore that is done. The same record anywhere else does not count.
4. A page of the store that only moved is not lost either, wherever it went and whatever was written in it since. While its new name waits, the team keeps the old one, as [What a commit holds](#what-a-commit-holds) says in rule 6. Two cases wait all the same. A task page that leaves `tasks`, because Orbit keeps task pages only there. And, while records are missing too, as when a whole folder was dragged away, every page that left its place or was changed.
5. The rest of the commit goes out. **Restore the files** brings back those whose place is still empty. Until all are back, `pull.json` keeps the rest from going out as deletions. **Confirm deletion** sends the deletion with the next commit.

## A pull

1. Only the team's branch is fetched. If its history was rewritten or the branch is gone, sync stops and merges nothing.
2. If both sides have new commits, they are [merged](#merging) inside Git first. Only the finished commit reaches the vault, so no note ever holds conflict markers.
3. If two names of the pull would be one file on Mac or Windows, nothing is pulled. This happens only when a commit holds both, for example one made on github.com. Names that two members chose at the same time are [joined](#merging). An older build stops there too, for as long as a folder has its new letter case and the device has a new or renamed file in it that is not sent yet; it goes on when the folder gets its old name back.
4. Files that changed here since the last commit step are committed first, at most 3 times. After that they are merged in place. A file that is gone from its place counts as changed. So a rename or a deletion during the fetch is treated as if it had come a moment earlier, also when another program did it.
5. Git writes the new files completely into `landing/`, and `pull.json` names every path with its old and its new version, and for a settings or plugin file that is new in Git also what this device had there. Then the files are replaced one by one: the old one is taken away and compared with these versions, and the new one takes its place. So Orbit Sync never leaves half a page, also on another disk, where it copies the file beside its place first. A half copy that a quit leaves there is removed when the next cycle begins, and no commit takes one. `pull.json` also notes which version has arrived. An old file that another program still reads is marked in `landing/spent/`, never returns, and goes later. In `<config>` the old file keeps its place until the new one replaces it in one step, because Obsidian reads these files before Orbit Sync can put one back.
6. A file that holds anything else stays, and the team's change is merged into it; if the new version had arrived already, what the member deleted from it stays deleted, except where that gives exactly the old version, which nobody can tell from a discard in a Git panel. A file that this device does not sync and that is in the way becomes a conflict copy, with a notice; one that Git ignores goes to `kept/`. A maintainer's setting that [cannot go out yet](team-files.md#what-a-device-keeps-back) stays in its place. What is saved under the old name of a page while the pull moves it goes along to the new name. So does an edit that waits, because it is not allowed or because the renames in Git have not been read yet, together with the record of what it disputes; under the new name it is judged like any other, so a refused one still waits there. If the team deleted the page, or Git does not show its new name for certain, a refused edit stays at the old name, as a new file. Where a folder has taken the place of a file, the team's version becomes a copy beside it, with a `moved` record.
7. A file that cannot be replaced, for example because another program has it open or a virus scanner has taken its new version, waits in `pull.json` and is listed as not synced. So does a changed or deleted file behind a [linked folder](#what-a-commit-holds). The others arrive. Every commit step tries again, and until then nothing of this file is committed.
8. The branch moves last. Then the pulled team files are checked, and open notes take in the change.
9. A page that Obsidian renames while the files arrive does not come back under its old name. The team's change goes into it under the new one, also while that name is [not synced](#what-a-commit-holds), and a merge that waits follows the page through every further rename. So does a record that waits with a page whose name cannot be synced, or whose move is refused, also after a restart; it goes out with the page. A place in the private folder, in `.trash` or that Git ignores is no new place: the old name comes back with the team's change. If the team renamed the page too, both names stay, with a `special` record. If the team deleted it, it stays under its new name, with a `deleted` record. Only a report of Obsidian, or a move that is already [held](team-files.md#held-changes), tells all this: when another program renames the file in that instant, or the pull brings another page of the new name, the old name comes back, and both files are complete.

| Cut off | The next cycle |
| --- | --- |
| While a commit is made | Commits again, because the branch has not moved |
| Between commit and push | Pushes |
| While two histories are merged | Merges again, because the vault has not changed |
| While files are replaced | Puts back what was taken away and finishes the pull. A page whose place is still empty is back before that: Orbit Sync returns it while it loads, before Obsidian lists the vault, also when sync is paused or off (`returned-pages.js`). A new text of which bytes are lost to zeros, as after a power cut, counts as not written; a shortened one is the member's edit |
| The same, and somebody has moved the branch since | Gives the files in `pull.json` the version of the new commit |
| During a push | Learns from a fetch whether the push arrived |

## A push

1. A push sends exactly the commit that was checked, and only if it follows the newest commit of the team that this device knows and that the server still has. So it overwrites no commit and brings back no removed branch.
2. If somebody else was faster, Orbit Sync fetches, merges and pushes again: at once, then after 0.3 to 1.5 seconds, 6 times in all.
3. A file name that Windows cannot use, in a commit from elsewhere, stops the push.
4. The first push creates the branch only in a repository without any branch or tag, on a device that has never seen one. Two clones that began without each other are never joined; sync stops.

## Merging

*Ours* is the version on the device that merges, *theirs* the one of the team's branch.

1. What one side changed is taken. Where both changed the same thing differently, ours stays in the file and a [conflict record](#conflict-records) keeps theirs.

| File | Is merged |
| --- | --- |
| Markdown and other text | Front matter key by key, the rest by lines and by the words within a line |
| A member's task note | Task by task, each task field by field |
| `.json`, `.canvas` | Key by key; lists of objects by their `id`, other lists as one value. An empty file has no keys |
| Code, `.yaml`, `.html`, `.svg`, `.base` | By whole lines |
| Drawings (`.excalidraw.md`), Git LFS, all that is not text | Not at all: ours stays, theirs becomes `<name> (conflict <login> <YYYY-MM-DD HHmm>).<ext>` beside it |
| Symbolic links, submodules | Not at all: ours stays, with a record |
| `boards`, `explorer` | Not at all: the version of the device that writes the file |
| `diagnostics` | The lines of both |
| `index`, `anchors`, `members`, `catalog` | Key by key; where they clash, the newer file as a whole |

2. A line counts as the new form of another only when nothing else comes into question: the same kind of line, the same block ID and enough words in common (`similar()` in `text-align.js`). If a passage has as many lines as before, of the same kinds, its lines also count by their place. Otherwise ours stays and the record keeps theirs, in whole lines. Where several neighbouring lines changed, each is settled by itself: the record holds only those that both sides changed.
3. What both sides kept is in the merged file. A sentence that stands in ours and in theirs stands in the result, too (`text-kept.js`). It ends at a full stop, an exclamation or question mark, a semicolon or the end of the line, and only its words count, not its punctuation. Every copy of a sentence that a member took out counts, the last copy always stays, and none is left only where both wrote something else in its place. So if theirs moved a sentence into a line that both sides changed, the line that it left goes back to ours, however far away it is, and gets a record of its own. Records of neighbouring lines become one. What else theirs changed still reaches the file.
4. In text that merges by words the same holds for a sentence that changed on its way: at least half of it, 4 words or Chinese characters in a row or more, stands in the disputed line, or all of a shorter one. Within one changed passage a part between commas counts as a sentence. At least half of these words must be gone from the line that they left, with no other words in their place. So a date, a name or a number that theirs alone changed is no move: it reaches the file, also when the disputed line now holds the old one.
5. Within a line, changes to different sentences are joined. In one sentence, 2 unchanged words or Chinese characters must stand between them. Words are joined only if no neighbouring line changed too.
6. New lines of both sides stay, ours first; the same line at the same place stands once. Paragraphs that a blank line kept apart stay apart. A new line that would land under another heading or list item than its author's is a conflict. If one side deleted a list item and moved its sub-item one level up, and the sub-item stays as the other side has it, the deleted item comes back with it, in the same record.
7. The number of a list item is not part of its text. The list is numbered again afterwards. Fenced code is merged by whole lines.
8. In front matter the keys in `SET_KEYS`, such as `Author` and `tags`, are merged as sets, and `updated` takes the later date. A key that one side deleted and the other changed stays.
9. A file that one side deleted and the other changed stays, with a record. A file that both renamed differently stays under both names, with a record.
10. A change follows a page that the other side moved, if the move is known: a commit moved the same bytes, as [every rename in Obsidian](#what-a-commit-holds) does, Obsidian reported it on this device, or both names are one file on Mac and Windows. Otherwise the page stays in its place, with a `deleted` record. A change of a task follows it into another note. A task there is the same one only when its ID, `createdAt` and `createdBy` are the same.
11. A name is not the page. Once a page was deleted or renamed, the next one of that name is a page of its own and keeps the name. The old page, if the other side moved or changed it, stays at its new place, or beside the new page as `<name> (conflict <login> <time>)`, with a `deleted` record that names who deleted it. A name that differs from the taken one only in letter case is no new place. If both sides began a new page there, the two are merged without the old one as their base. The same bytes at the old place are the same page again. A commit speaks of the page that had the name when it was made, so what a member did to the old page while offline never touches the new one. Within one commit the pages are told apart by their unchanged bytes and, on the device where it happened, by Obsidian's reports, taken in their order (`renames.js`).
12. When two reviewers decide at the same time, the review line of the page is no conflict: a request for changes wins over an approval.
13. Line ends and a byte order mark follow ours.
14. Both sides are joined under the names that their files had when they parted, and a new letter case is put on the result. So what one side adds, renames or deletes in a folder that the other side spells anew goes along without a question. If both sides spell a name anew, or both bring a page or folder whose names differ only in letter case, it is one name, spelled as the team already has it. The merge itself renames no page and puts none aside: where the result has another name than one of the sides, `<name> (conflict <login> <time>)` included, that side gets it first, in an ordinary commit of the device that merges. So what was written about the page under either name [goes with it](lifecycle.md#which-page-it-is).

## Conflict records

1. The record is part of the merge, so every member gets it, and so is its end. `pointer` names the value in a JSON file, or the task and its part. For a file with two new names, `base`, `ours` and `theirs` hold the old name and the two new ones. For a `deleted` file that stands beside the next page of its name, `base` holds the name that was deleted, so that `keep` finds what went with it. If a text is above 20 KB, the other version lies beside the file as a copy instead, `copyPath`.

| `kind` | In the vault now | `keep` | `theirs` | `both` |
| --- | --- | --- | --- | --- |
| `text` | Our passage | It stays | Theirs takes its place | Theirs is added below it |
| `frontmatter` | Our property, or our field of a task | It stays | Theirs takes its place | |
| `json` | Our value | It stays | Theirs takes its place | |
| `binary` | Our file and the copy | The copy goes | The copy takes the file's place | Both stay |
| `deleted` | The file, though one side deleted it | It stays, and [what went with it](lifecycle.md#when-a-page-comes-back) comes back | It goes | |
| `moved` | A folder with the name of our file, and our file as a copy | Both stay | | |
| `special` | Both names of a file, or our link or submodule | It stays; if one name is in the archive, what went there with the page comes back to the other | | |

2. A choice touches only what the conflict left: a passage between its recorded neighbours, a value that is still ours, a file that equals the version in the commit that brought the record. If it has changed since, or Git cannot tell, nothing happens and the card says why. `keep` then closes the conflict. The cards of one task can be settled in any order.
3. A choice for a passage or a property goes through `rewriteNote` (see [Open notes](#open-notes)), never into an editor, so words that are typed in the open note stay. For every other choice they are saved first. The record goes last; if that fails, the same choice again only finishes it. A deleted file and a copy go to the trash.
4. Every choice, `keep` too, needs the right to edit the file, or the task; `theirs` for `deleted` needs the right to delete. While the rules or the account are not known, every choice is refused. See [rights](rights.md).
5. Any member can write into the store. `copyPath` therefore counts only if it is the name that Orbit Sync gives a copy of this file.
6. The record keeps the path from the time of the conflict. The card, the rights and every choice follow the file to its present name (`placeOf` in `conflicts.js`, over `api.moves`), also when another file has the old name by now. Which file is meant is told by the merge that brought the record; only for a record that came without a merge does its time count. While it is not known where the file is, every choice waits. If the file is gone, `keep` closes the conflict.

## Open notes

1. An open note and its file are brought together in one way, `meet()`: read the file, join it with what the panes hold, write it back, all in one `vault.process()`. The text that is compared is the text that is replaced.
2. A plugin changes a note only with `rewriteNote(app, file, edit)`, and its properties also with `rewriteProperties(app, file, change)`. `edit(text, saved)` gets the text with the words that are typed and not saved yet, and returns the whole new text or throws to refuse. The panes show it in the same step, without an undo step. If the typed words and the file do not fit together, nothing is written, and the error has the code `CONFLICT`; while Orbit Sync is on, they are merged instead. A plugin never uses `view.save()` or `vault.modify()` and never writes a text that it read earlier. Only the links that follow a rename are written with `vault.process()`.
3. While Orbit Sync is on, it stands in for Obsidian's own save and reload, in panes and in canvas cards: what is typed and what the file holds are [merged](#merging). That adds no undo step and leaves cursor and scroll position alone. While a note is being written or half-written, or another pane or card holds unsaved words of it, Obsidian's save of its panes is never skipped as unchanged, so a line taken out in that moment stays out, also when the tab closes at once. In Reading view the editor behind it takes the text in too, so one undo after going back to editing takes back the member's own last change: what was typed, or a box ticked in Reading view. An undo never breaks a task that has changed in the file meanwhile: a box is replaced whole (`pane-text.js`), and where whole lines change, what the undo brings back lands in an empty line or behind the line above.
4. Where both changed the same words, the typed ones stay. First the other version is saved on this device. The team's version then leaves with the note as a conflict record; any other goes to `kept/`, or without Git to Obsidian's File recovery, with a notice.
5. While an input method is composing, the pane follows later. A pull that changes this note waits for it, 10 seconds at most.
6. When a pull renames, moves or archives an open note, every tab of it goes along, with or without unsaved words, also when only capital letters of the name change, or when Obsidian sees first that the old file is gone. The tab keeps its editor: cursor, scroll position and undo stay, and words typed meanwhile are merged. The move must be known: one commit took the same bytes to another place, as [every rename in Obsidian](#what-a-commit-holds) does. A note that another program moved and rewrote in one commit counts as deleted. When the team has deleted a note while somebody was typing, it comes back with a `deleted` record. This holds until Obsidian closes the tab, also when the pull fails at its last step or the old file goes only later.
7. When a save fails, the words stay in the pane or the card. The next commit step tries again, also after the tab or the canvas has been closed. What a closed tab showed counts in full until another tab or card of the note changes; from then on, only what was typed in it counts. If a conflict leaves open which words a tab only took over from another one, everything it has changed since its last save counts.

## Open canvases

An open canvas follows the rules for [open notes](#open-notes), in a tab and in a window of its own. What differs:

1. Two texts of a canvas are compared in the rows that Obsidian writes (`plainIn()` in `note-text.js`). The layout of another program is no change, and neither are the sides of an arrow that Obsidian fills in. An empty file is an empty canvas.
2. What the member drew and what the file holds are joined key by key, as in [Merging](#merging). The text of a card is one value: if two people write in the same card, one text stays, and a conflict record keeps the other. Before Orbit Sync reads an open canvas, it takes in the words that a card in edit mode has not handed over yet (`takeInWriting()` in `canvas-view.js`).
3. While the pointer moves a card or draws an arrow, the file takes in what the team changed, and the canvas shows it after the drop.
4. The undo steps of a canvas are whole states. Each of them takes in what the team changed (`canvas-view.js`), so undo takes back only what the member did. Where a colleague has changed the same value since, the colleague's stays.
5. If the file is no JSON any more, the open canvas stays as it is. As soon as the member changes something, the canvas is written, and a conflict record keeps the text of the file.
6. Without Orbit Sync, Obsidian alone saves and loads canvases. The view of a base (`.base`) is not guarded.

## Who is editing

1. A commit names the notes that a person edited in it, one line each: `Orbit-Editing: <session> <path>#<heading>`. A session begins with the person's own input. It ends after 2 minutes without any, or when the cursor leaves the section or the note closes.
2. A member counts as editing a note for 3 minutes after such a commit, unless a commit of that note without a session follows.
3. In the [activity](activity.md#how-an-edit-becomes-one-row) a session is one change.

## Locks and turns

Who needs several of these takes them from top to bottom.

| | Lock | Keeps waiting | Taken by |
| --- | --- | --- | --- |
| 1 | A [hold](#holds) | All of Orbit Sync | Work that changes many files, until its end |
| 2 | The vault lock | Every other step of Orbit Sync, also in a second Obsidian | A cycle, or a single action such as discarding a change |
| 3 | Obsidian's rename queue, `fileManager.updateQueue` | Renames with their link updates | One rename; Orbit Sync while a pull arrives |
| 4 | Git's `index.lock` | Git commands that stage, commit or switch | Such a command; Orbit Sync while a pull arrives |
| 5 | The journal's queue | Changes of the shared records | Identity, for one change |
| 6 | Obsidian's file queue, `vault.adapter.queue` | Every read and write of Obsidian | One `vault.process()`; Orbit Sync while it compares and replaces files |

1. A cycle that finds a second Obsidian at work ends and comes again after 3 seconds. A pause waits for the running step as long as it takes, a hold 30 seconds.
2. A pull waits 10 seconds at most for a rename that is under way. The next renames wait until Obsidian knows the pulled files, 30 seconds at most.
3. A file is compared and replaced in the same turn of the file queue. Obsidian gives up a turn after 60 seconds. If the work then goes on beside the queue, the pull compares the open notes once more. `landing/` is cleared in such a turn too, because the settings files that Orbit Sync writes between two cycles also go through it.
4. The vault lock of a program that has ended is taken over at once, one without a sign of life after 60 seconds.
5. Whoever is in one of Obsidian's queues or in the journal's never waits for a hold, a pause or a sync. Inside a turn of the file queue nobody calls the adapter, the vault or another plugin: that would wait for itself. So a pull asks before its turn whether this device keeps a settings file its own way, and the answer counts only while the file stays the same. Who has the vault lock does not ask for it again, or for a hold.

### Holds

1. `withSyncHold(app, { reason, operation, required }, work)` stops Orbit Sync, runs the work and lets sync go on, so the team gets the change in one piece. A running fetch or push is broken off. If sync cannot stop, nothing is changed, and the error has `beforeWork`. Where nothing syncs, the work just runs; with `required` it is refused.
2. Every hold is an entry of its own in the pause file, with a token, its process number and a reason. The member's pause is another one. Nobody ends an entry of somebody else, and sync goes on when none is left.
3. A hold has no time limit. When its window or process has ended, or gives no sign of life for 2 minutes, it is left behind and ends at the next look, unless it belongs to an operation.
4. An operation is work that the team must not get half done. It has an ID and answers `isOver()` from its own record. Only this answer ends its hold, at the end of the work or later through `settleHold()`. An error, a crash or a record that cannot be read leaves it; the error then has `syncWaits`.
5. **Resume** ends the member's pause. If there is none, it ends the wait for an operation that stopped, and what is there now is shared. After that, Orbit's own further tries stop sync only while they run. It never ends the hold of running work.

| Operation | Is over when | Who finishes it |
| --- | --- | --- |
| Archive, deletion, restore | Its record is no longer `planned` | Orbit, at the next start and every minute |
| `store-move` | The store has `store.json`, or nothing has moved | The tie-breaker moves the store again |
| `history-compaction` | It has ended, or removed nothing | A maintainer runs it again |

The shared clean-up, `document.normalizeAll` and the move of finished tasks hold sync without an operation.

## States

| `state` | When | Tries again |
| --- | --- | --- |
| `idle` | Before the first cycle, and after a pause | At once |
| `syncing` | A saved edit awaits its commit, or a cycle commits, brings a pull into the vault or pushes | |
| `synced` | The last cycle went through | See [The cycle](#the-cycle) |
| `offline` | The server was not reached, or a transfer stood still | After 10, 30 and 60 seconds, then every 5 minutes, in use every minute; also after an edit |
| `waiting` | Another Git process or a second Obsidian is at work, a record cannot be read, an input method is composing, or the editor saved too late for this commit or is still writing the file | After 2 or 3 seconds, or at the next commit for a pending save |
| `busy`, `paused` | A pause waits for the running step; a pause or a hold | When it ends |
| `auth`, `unavailable` | The server refuses the login or its key is unknown; Git cannot be started | After 5 minutes |
| `blocked` | A person has to act: see [Errors](#errors) | After 1 minute |
| `error` | Anything else | After 1 minute |
| `unsupported` | Git is older than 2.38 | At the next start |
| `off` | Sync is switched off, or Obsidian Git has the device | |

## Obsidian Git

1. After the first cycle that ends as `synced` or `offline`, Orbit Sync switches off what Obsidian Git does by itself: `autoSaveInterval`, `autoPullInterval`, `autoPushInterval`, `autoPullOnBoot` and `autoBackupAfterFileChange`. `device.json` keeps the former values.
2. They come back when sync is switched off or handed over, when Git is too old, when Orbit Sync is turned off as a plugin, and when an update of it does not start.
3. Orbit Sync does not load on a phone. Obsidian Git stays as it is there.
4. Orbit Identity turns Orbit Sync on, once at each start, where its build and `sync.json` exist. If it is on but has not loaded after 5 seconds, Identity offers **Let Obsidian Git sync**.

## Errors

The [guide](../../../human/en-US/orbit-collab/sync.md#when-sync-stops) lists the messages of a sync that has stopped, with what to do. Other messages:

| The member reads | When |
| --- | --- |
| **Git's index has unmerged files (for example after git stash pop). Resolve them with Git, then sync again.** | A merge by hand is not finished. It stops sync, as a rebase, cherry-pick, revert or bisect does |
| **This file changed after the conflict, so nothing was replaced or deleted. Open it and decide by hand, then keep this version to close the conflict.** | Conflict records, rule 2 |
| **This note changed a moment ago. Try again in a moment.** | Open notes, rule 2 |
| **Nothing was changed, because Orbit Sync could not stop first: {error} Try again in a moment.** | Holds, rule 1 |

The diagnostics name the cause, for example `sync.error`, `sync.pull-waits`, `sync.deletions-held` and `sync.file-queue-given-up`.

## Interface

| Name | Gives |
| --- | --- |
| `status()` | `state`, `message`, `at`, `ahead`, `behind`, and what waits: `skipped`, `heldDeletes`, `heldEmptied`, `paused`, `holds`, `nameClashes` |
| `syncNow()`, `pause(ms)`, `resume()` | A cycle, a pause (`0` until resumed), its end. Each answers when it is done |
| `hold()`, `releaseHold()` | Only for `sync-hold.js`: see [Holds](#holds) |
| `conflicts()`, `openConflict(id)`, `resolveConflict(id, choice)`, `renderConflict(container, id)` | The open conflicts; shows one, settles it, draws its card |
| `presence(path)` | Who edits a note: `login`, `section`, `at`, and `self` for another device of the member |
| `delivery(path)` | How far the last change of a file got: `local`, `committed` or `pushed` |
| `whyNotSettled(app)` | Runs a cycle and says why the device is not level with the team, or `""` |
| `orbit-sync:pulling`, `orbit-sync:pulled` | Events around every pull with `added`, `modified` and `deleted`, `null` while unknown. After a pull that failed the lists are empty and `after` equals `before`; `unfinished` is `true` when it had begun to write files, or when Orbit Sync cannot tell |
| `orbit-sync:pushed`, `orbit-sync:changed` | Events after a push, and when the visible status changes |
| `sync.state`, `sync.delivery`, `git.head` | The same on the change bus |

Agents use the `sync.*` requests of the [bridge reference](../agent-bridge-reference.md).

## Older builds

- Builds before 0.1.0-dev.23 know neither the vault lock nor holds. They take a pause file with only holds for a pause until somebody resumes.
- They merge a member's task note as text, which can leave a task twice.
