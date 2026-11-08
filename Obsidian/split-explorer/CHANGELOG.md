# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Split Explorer, newest first. A routine release raises only the last version number; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines).

## Unreleased
Records fold away in their folder: iteration records, change logs and daily summaries stay in their section and folder without burying the folder's other pages (toward Orbit Collab 0.1.0, installed in TeamHub as a development build).

### Added

- **Records.** A rule line `record: <pattern>` in `.split-explorer` or this device's rules folds what it matches away as records; `record: !<pattern>` keeps an item unfolded, and the last matching line wins. Records keep their section (Human or Agent) and their folder; a folder of records makes everything in it a record unless a line says otherwise.
- **The number on a folder's row.** A folder lists no records and no folders that hold only records; its row ends with a clock icon and how many records it folds away. A click lists them after its other items, quieter and below a dashed line, and opens the folder; another click folds them away. Each device remembers which folders list their records.
- **Show all records.** A header button in each list that has records, and the command **Show or fold away all records**, list every record in place or fold them all away.
- **Fold away from the menu.** **Fold away as a record** and **Stop folding away as a record** write or remove a `record:` line where **Save moves in** says; the change is a history entry of type `fold` and can be undone. A folder that holds records offers **List the N records folded away here** and **Fold the records here away again**.
- **Records stay findable.** Reveal file in navigation lists the records of the file's folder first; while a list's filter box has text, records are listed so that the filter finds them. Record lines naming a path follow renames and moves made in Obsidian.
- **Settings and API.** The status card counts the records folded away, **Check an item** names the record line that decides an item, the vault rules show two record examples, and `api.isRecord(path)` answers for other plugins (`api.version` 2).

## 0.0.7 — 2026-10-29
Split Explorer keeps the Orbit collaboration store in the Agent section.

- **The Orbit store is agent data.** The collaboration store folders, `Agent/collaboration` and `collaboration`, always appear in the Agent section, whatever the rules say, so the store keeps its place when the team moves it to the vault root.

## 0.0.6 — 2026-10-26
Round 6 ("Bug Fix 3"): drags between the Human and Agent sections keep links working, never land at the vault root by accident and never leave redundant properties behind.

### Fixed

- **Moved notes keep their own links.** After a drop, undo or restore, a moved note's relative Markdown links and embeds that no longer resolve from its new folder point at their targets again, also inside moved folders and for targets moved in the same drop. Only links that worked before the move and fail after it change, in their own `<…>` or `%20` style; the repair is not a history entry. It changes prose only: front matter, code (fenced, indented, inline), `$$` math and HTML comments stay as written, and Orbit-managed member task and board notes are left to Board.
- **Drops on the other list's empty area only change the section** (as on its label) instead of moving the items to the vault root; a notice offers Undo, and a notice says so when it fails. The empty area of the item's own list still means the vault root, as in Obsidian.
- **No redundant `workspace` properties.** A moved note, also one inside a moved folder, loses a `workspace` property that only repeats what its new place gives, in the same history entry, so Undo restores it. A needed `workspace` property is written at its place in the suite's property order instead of at the end.
- **New folder and New note create where you are.** In a section they create in the folder you last clicked there within the last five minutes (never inside the archive folder; New folder also falls back to the open file's folder), not at the vault root, and the Agent section no longer writes a root rule line for a new folder.
- **Quick drops wait instead of failing.** A drop, undo or restore made while the previous one is still moving waits for it; each drop stays one undoable entry.

### Added

- `api.sectionOf(path)` (`plugin.api`, version 1): `"human"`, `"agent"` or `null`, so other suite plugins (Identity's contributors) follow the sections.

## 0.0.5 — 2026-10-23
Split Explorer joins the Orbit collaboration suite: dragging works like normal dragging, archiving keeps folder paths and every drop can be undone.

### Added

- **Archiving keeps the folder path.** Items dropped into the archive folder (the new **Archive folder** setting, `Archive` by default) from outside it, or archived with the new menu item **Archive (keep the folder path)**, go to `Archive/<their path>`. Existing archived folders are reused and merged into one by one, missing ones are created, an emptied source folder is removed, and a taken file name gets ` (归档 YYYY-MM-DD)` (in English ` (archived YYYY-MM-DD)`) and then a number. Nothing is ever overwritten.
- **Every drop is one undoable change.** The history records the files and folders a drop moved, created or removed together with its property and rule changes. **Undo** moves the items back, removes the folders the drop created when they are empty and restores properties and rules; it refuses, and moves nothing, when an item is gone or its old place is taken. A notice after a drop between the lists or into the archive offers **Undo**.
- **Suite adaptation.** With Orbit Identity running, the language follows its setting live and the history names changes by the member's GitHub login. With Orbit Sync sharing the plugin's settings, the settings page marks team settings with **Team**, says who manages them and locks them on members' devices; team settings received from Orbit Sync apply at once (`onExternalSettingsChange`). Without the other Orbit plugins nothing changes.

### Changed

- **Dragging between the lists moves items into the folder under the pointer.** A drop on a folder row moves the items into that folder on disk (with links updated), a drop on a file row into its folder and a drop on the empty part of a list to the vault root; the items then belong to the section they were dropped in, writing a property or rule line only when their new folder would put them elsewhere. Dropping on a section label still changes only the section. Before, a drop anywhere in the other list only changed the section, so a note from `项目` dropped into the Agent list made `项目` appear in both lists.
- **Native drag feedback.** Obsidian's own highlight on the folder under the pointer and its opening of a folder after a short hover now work in both lists; the highlight of the whole list is gone.
- **No duplicate folders.** A dropped folder whose name is taken in the target folder stays where it is, with a notice.
- **Drops keep the list's section, within a list too.** An item dropped into a folder of the other section stays in the list it was dropped in (a property or rule line is written only when needed). A folder dropped on its own row in the other list changes only its section.
- **Archive paths reuse the spelling of existing folders.** When an archived folder exists with different letter case (`Archive/projects` for `Projects/…`), archived items go into it under its own spelling, so no second folder that differs only in case appears; new folders keep the item's spelling.
- **Rule lines follow moves.** Literal lines in this vault's and this device's rules that name a moved item, or a folder merged into the archive, move with it, and are removed when the new folder already gives the same section (for example inside `/Archive`), so no line names a path that is gone. Undo restores them exactly.

## 0.0.4 — 2026-10-22

Hidden items shown in the Agent section by default, a clearer settings page, and Simplified Chinese by default.

### Added

- **Hidden items are shown by default, in the Agent section.** The new core setting **Show hidden items** is on by default on every device, including devices that already have saved settings. Every file and folder whose name starts with a dot is listed, at any depth and with what it contains, in the section chosen beside the switch (**In Agent** by default, or **In Human**) unless a property or rule places it; what is inside a hidden folder follows that folder. **Check an item** names this reason. Turn the switch off to show only the hidden items you choose, as before.

### Changed

- **Simplified Chinese by default.** The interface defaults to Simplified Chinese, with an explicit English / Follow Obsidian language preference. Chinese section labels, commands, settings and explanations consistently use 人工 and 智能体; stored section values and rules stay unchanged. Restart to refresh command names.
- **More paths are never shown.** Besides `.git`, Obsidian's settings folder and `.split-explorer-history`, Split Explorer now always hides Obsidian's `.trash` folder at the vault root, `.DS_Store` files and `Thumbs.db` files inside hidden folders, and the settings say why.
- **Hidden-item settings became exceptions.** Each hidden folder at the vault root offers **Default**, **Show in Agent**, **Show in Human** or **Hidden**. **Hidden items to show** became **Hidden item patterns**: lines without `!` show items even with the switch off, and `!` lines now also hide what they match inside hidden folders, for example `!node_modules`. Choosing **Hidden** always writes a `!` line.
- **A clearer settings page.** A status card shows whether the split is on, where the Agent section is, how many files each section lists and how many hidden items are shown. The **Core features** follow as highlighted cards, each with one sentence on what turning it on or off does; then **Classification**, **Hidden items**, **History** and **Git**, with the language at the end. Complex settings show their default, an explanation and examples to unfold.

### Notes

- **What to check after updating.** Saved lines keep their meaning: `!` lines still hide, and other lines still show their items and place them by rules and folder. A folder set back to **Hidden** in 0.0.3 kept no line, so it is shown now; choose **Hidden** again.
- Hide large or private hidden folders and files, such as `node_modules`, `.venv`, `.cache` or `.env`, with a `!` line or **Hidden**: everything shown is indexed by Obsidian and visible to other plugins on that device.

## 0.0.3 — 2026-10-19

Hidden folders, a split that travels with the vault, and a history that can be undone.

### Added

- **Hidden folders.** Obsidian leaves out files and folders whose names start with a dot. **Settings → Split Explorer → Hidden folders** lists those at the vault root, such as `.claude` or `.github`, and shows the ones you choose in the Agent or Human section; names and paths in a list reach folders at any depth. Shown folders are listed, opened and sorted like any other, on this device only. `.git`, Obsidian's settings folder and the history are protected case-insensitively and never shown; literal allowlist paths follow Obsidian renames. Turning the plugin off hides everything again.
- **A change history with undo and restore.** While enabled, moves, saved rules edits, undos and restores are recorded in `.split-explorer-history/` at the vault root. Separate random per-device monthly journals reduce Git conflicts, but copied device identities can still conflict. **Undo** reverts one change with safety checks; **Restore** previews a return to before a recorded change; **Save the current split** keeps a restore point, and an initial snapshot precedes the first recorded change. The history window, the settings and the new commands **Undo the last section change**, **Show the history of section changes** and **Save the current split** offer them.
- **Settings that explain themselves.** The settings page is grouped into sections, notes, folders and other files, hidden folders, history and Git, with a status line, a **Split the file explorer** switch, pattern examples, the latest changes, and **Check an item**, which says which property or rule line places a file or folder.
- **Sharing a device's rules.** **Share this device's rules** moves the rule lines that only this device has into `.split-explorer`.
- **Working with the Git plugin.** Split Explorer's writes nudge the Git plugin's "commit after file edits stop" timer when available; dotfiles do not trigger it on their own. This does not enable automatic sync or guarantee that ignored/untracked files are included. A button adds `.split-explorer merge=union` to `.gitattributes`, so that Git merges two devices' rule changes line by line. A Git merge conflict in `.split-explorer` is reported, the lines from both sides apply until it is resolved, and **Keep both sides** removes the markers; review the resulting rule order.

### Changed

- **Moves are saved in the vault.** Moving a folder or a file that is not a note now writes its rule line to `.split-explorer`, so the split can travel with the vault through Git. **Save moves in → This device only** keeps the behaviour of 0.0.2. A `.split-explorer` that a move creates starts with a comment line that says what the file is.
- **Explicit textarea drafts.** Vault rules, device rules and hidden items now use **Save** / **Discard draft**, without delayed autosave. Drafts survive redraws and Git updates; saving stale rules or hidden-item selections is refused if the underlying list changed. Failed rule/settings writes retain the draft and report an error instead of claiming it was saved. Queued settings snapshots depending on a failed earlier edit are rejected too, preventing accidental persistence of a failed move's rule removal.
- **Safer history actions.** Undo checks the exact post-change property key/value (or absence) and uses ordered rule reverse patches to preserve later non-overlapping edits; ambiguous overlap is skipped. Malformed, incomplete or newer-format records are not actionable, and restore cannot cross them. Unreadable journals block history actions instead of being treated as complete. Undo and restore require recording to be enabled.
- **Snapshots cover observed notes only.** Indexed notes with available metadata have entries, with explicit `null` for known absence; notes with unavailable metadata are omitted rather than treated as having no property. Snapshot restores touch only recorded paths: new notes and notes not indexed at capture time, including different hidden-folder visibility, keep their properties. Legacy sparse snapshots restore only explicitly listed paths; restored rules may still change inherited sections.

### Notes

- Rule lines that 0.0.1 and 0.0.2 saved on a device stay on that device until **Share this device's rules** moves them to the vault.
- Changing the **Property** setting does not migrate existing notes. Use the same property name on every device; a snapshot with a different property name cannot be restored under the current setting.
- Failed writes are not advertised as saved. If a note/rule write succeeds but its history append fails, the change may remain without an undo record; fix the error and save a new restore point.
- Verify that `.split-explorer`, `.split-explorer-history/` and the notes you want to share are tracked and not unintentionally ignored; the [Git guide](README.md#sharing-through-git) provides `git check-ignore -v -- .split-explorer .split-explorer-history/` and status checks.
- Obsidian Sync skips files and folders whose names start with a dot, so it carries neither `.split-explorer` nor the history.

## 0.0.2 — 2026-10-17

Agent rules that the whole vault shares.

### Added

- **Rules for the whole vault.** A `.split-explorer` file at the vault root holds Agent rules for everyone who has the vault, for example through Git. Its rules apply before each device's own, so a device's line still wins. Edit it in **Settings → Split Explorer → Agent rules for this vault**, or with any editor or agent; changes on disk, such as a Git pull, apply at once.

### Changed

- The settings show two rule boxes: the vault's rules and this device's rules (until now simply "Agent rules").
- Renaming or moving a folder or file in Obsidian also updates the lines that name it in `.split-explorer`, keeping comments, blank lines and line endings.
- Moving an item against a vault rule adds a line to this device's rules that overrides it; moving it back removes that line again.

### Notes

- Obsidian Sync skips files whose names start with a dot, so it does not carry `.split-explorer`.

## 0.0.1 — 2026-10-17

The first version.

### Added

- **Two sections, no new folders.** The Files list becomes the Human section, with an Agent section below it (or above it, as a setting chooses). Both show the vault's real folders; each lists only the files that belong to it, with the folders needed to reach them.
- **Notes sorted by a property.** A note with `workspace: agent` or `workspace: human` goes to that section. Agents can set the property themselves when they write notes.
- **Folders and other files sorted by rules.** Agent rules in the settings use `.gitignore` patterns; `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` start in Agent. Anything without a property or rule follows its folder, and everything else is Human.
- **Moving between sections.** Drag files, folders or a selection from one list into the other, right-click and choose **Move to Agent section** or **Move to Human section**, drop items on a section's label, or use the commands. Nothing moves on disk. Notes and folders created from a section stay in it.
- **Works with Iconic.** Custom file and folder icons from the Iconic plugin also appear in the Agent section.
