# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Split Explorer, newest first. A routine release raises only the last version number; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines).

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
