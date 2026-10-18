# Split Explorer

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D1.14%20desktop-7C3AED?logo=obsidian&logoColor=white)](#requirements)

**One vault, two file lists: your own notes above, what you keep for your agents below, and no extra folders.**

Split Explorer is an Obsidian plugin for vaults that people share with AI agents. It splits the file explorer in two: the usual **Files** list becomes the **Human** section, and an **Agent** section sits below it. Both show the vault's real folders; each lists only the files that belong to it, together with the folders that lead to them. Nothing is moved and no "Agent" or "Human" folders are created, so the folder structure stays as deep as it was. The plugin has no dependencies and no build step: `main.js` is the source.

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Settings and commands](#settings-and-commands)
- [Data and privacy](#data-and-privacy)
- [Development and tests](#development-and-tests)
- [Limitations](#limitations)
- [Uninstalling](#uninstalling)

## What it does

- **Two sections, the same folders.** A note about a project can sit in the Human section while its agent instructions sit in the Agent section, both under the same project folder. A folder appears in each section that has something inside it; an empty folder stays in the section it belongs to.
- **Notes say where they belong.** A note with the property `workspace: agent` goes to the Agent section, `workspace: human` to the Human section. Agents can set the property themselves when they write notes, and any tool that reads front matter sees it.
- **Rules for folders and other files.** Agent rules, written like `.gitignore`, send whole folders, file types or names to the Agent section; a line starting with `!` sends them back. A vault can carry its own rules in a `.split-explorer` file, so everyone who shares it sees the same split; each device can add rules of its own. `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` start in Agent.
- **Moving is one drag.** Drag files, folders or a selection from one list into the other, or right-click and choose **Move to Agent section** or **Move to Human section**. Notes and folders created from a section's buttons or menus stay in that section.
- **The rest of the explorer keeps working.** Each section is Obsidian's own file explorer, with its sorting, filter box, drag and drop, renaming and context menus. Each remembers its own expanded folders. **Reveal file in navigation**, breadcrumbs and folder bookmarks open the section that has the item, and the open file is highlighted only where it is listed.
- **Fits your vault.** Theme styles apply to both sections, icons from the [Iconic](https://github.com/gfxholo/iconic) plugin appear in both, and the plugin's words follow Obsidian's language (English or Simplified Chinese).

### Which section an item is in

1. A note's own property (`workspace: agent` or `workspace: human`; the property name can be changed, and case does not matter).
2. Otherwise the Agent rules that match the item itself: first the vault's rules, then this device's. When several lines match, the last one wins, so a device's own line beats the vault's.
3. Otherwise the section of the folder it is in, and so on up to the vault root, where everything is Human.

The nearest level decides: a note's property beats a rule for its folder, and a rule for a subfolder beats one for its parent.

### Agent rules

One pattern per line, matched without regard to case:

| Pattern | Matches |
|---|---|
| `AGENTS.md` | Every item named `AGENTS.md`, at any depth (no slash: a name) |
| `*.prompt.md` | Every name ending in `.prompt.md` |
| `/00-System` | The folder `00-System` at the vault root, and everything in it (a slash: a path from the root) |
| `Projects/*/Specs` | `Specs` one level below any folder in `Projects`; `*` stays within one folder |
| `Projects/**/Specs` | `Specs` at any depth below `Projects`; `**` crosses folders |
| `Logs/` | Folders named `Logs`, at any depth; a trailing slash limits a pattern to folders |
| `!/00-System/Templates` | Sends that folder back to Human, overriding `/00-System` above it |
| `# note` | A comment |

### Rules for the whole vault

A `.split-explorer` file at the vault root holds rules for everyone who has the vault, for example everyone who clones it from Git. It uses the same patterns, one per line:

```text
# Agent rules for this vault
/00-System
!/00-System/Templates
```

- Edit it in **Settings → Split Explorer → Agent rules for this vault**, or with any editor or agent; Obsidian hides files whose names start with a dot. The plugin notices changes on disk, such as a Git pull, at once.
- The plugin writes the file only when you edit that box, or when you rename or move a folder or file named in it inside Obsidian, so the line follows. Comments, blank lines and line endings are kept.
- Moving items between sections never edits the file: it adds or removes a line in this device's rules, which come after the vault's and so can override them.

## Requirements

- Obsidian 1.14 or newer on desktop, with the core **Files** plugin turned on. Tested with Obsidian 1.14.4 on macOS.

## Installation

Copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/orbit-split-explorer/`, or let the script do it:

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools/Obsidian/split-explorer
./install.sh /path/to/vault
```

Then, in Obsidian, open **Settings → Community plugins**, reload the list of installed plugins (or restart Obsidian) and turn on **Split Explorer**. The Agent section opens below Files, at about a third of the sidebar's height; drag the divider to resize it, or put it above Files in the settings. Updating works the same way; the script never touches the vault's `data.json`. Restart Obsidian, or turn the plugin off and on, to load a new version.

## Usage

- **Move items between sections.** Drag files, folders or a selection from one list and drop them anywhere in the other list, or on its **Agent** or **Human** label. Or right-click → **Move to Agent section** / **Move to Human section**; with several items selected, the menu offers to move those that are not already there. A command does the same for the open file.
- **What moving changes.** Moving a note sets its property, or removes it when the note's folder already puts it in the target section. Moving a folder, an image or any other file that is not a note adds a line such as `/Projects/Specs` (or `!/Projects/Specs` for Human) to this device's Agent rules, or removes it when it is no longer needed. Rule lines, the device's and the vault's, follow renames and moves made inside Obsidian.
- **Create in a section.** The **New note** and **New folder** buttons and folder menus of a section keep what they create in that section. A note created this way gets its property right away; with Templater's folder templates, the template is still applied and the property is kept.
- **Have agents file their notes.** Ask your agents, for example in `AGENTS.md`, to start the notes they write for themselves with:

  ```yaml
  ---
  workspace: agent
  ---
  ```

- **Turn the split off.** Close the Agent section's tab: Files lists everything again. **Show Agent section** (command or settings) brings it back.

Dragging between the two lists only changes the items' section: nothing moves on disk, wherever in the other list you drop them. Dragging within one list still moves files between folders, as in Obsidian.

## Settings and commands

**Settings → Split Explorer**:

| Setting | What it does | Default |
|---|---|---|
| Agent section → **Show** | Open the Agent section next to Files | — |
| Agent section position | Below Files or above Files; changing it moves an open Agent section | Below Files |
| Property | The note property that names a section; its value is `agent` or `human` | `workspace` |
| Agent rules for this vault | Patterns kept in `.split-explorer` at the vault root, shared with everyone who has the vault; see [Rules for the whole vault](#rules-for-the-whole-vault). While the box is empty, no file is created | Empty |
| Agent rules on this device | Patterns kept in this device's plugin settings, applied after the vault's; see [Agent rules](#agent-rules) | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` |
| Section labels | Show **Human** and **Agent** above the two lists; the labels are also drop targets | On |

Commands:

- **Show Agent section**
- **Move current file to Agent section**
- **Move current file to Human section**

## Data and privacy

- The plugin makes no network requests.
- Settings and this device's rules are stored in `.obsidian/plugins/orbit-split-explorer/data.json`. Vaults that keep plugin `data.json` files out of Git, as the Orbit Labs team vault does, keep these rules per device.
- The vault's rules are stored in `.split-explorer` at the vault root and travel with the vault; note properties travel with the notes.
- Notes change only when you move one: a single property is added or removed through Obsidian's own front matter editing. A note whose front matter is not valid YAML is left untouched, and a notice says so.
- A per-device flag in Obsidian's local storage records that the Agent section has been opened once, so that closing it is respected.

## Development and tests

Split Explorer is developed on the `split-explorer` branch and reaches `main` only through release pull requests; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines). Node.js 22.19 or newer runs the tests:

```sh
cd Obsidian/split-explorer
npm test
```

The tests cover rule parsing and matching, renames and moves of rule lines, how notes, folders and empty folders are sorted into sections, settings validation, the English and Chinese strings, the method wrapping that the plugin relies on, and the release metadata. The behaviour inside Obsidian was checked in Obsidian 1.14.4 on macOS, in a separate test vault with the Things theme, Iconic 1.1.10 and Templater 2.25.1: the split layout and its position setting, the vault's rules file, moving notes, folders and other files, renames, creating from each section, reveals, highlighting, dragging between the lists and onto a label, turning the plugin and the split off and on, reloading, the settings page in English and Chinese, and the time to sort 5,000 notes. The [test record](docs/testing.md) lists each check, and the [development record](docs/development.md) explains the decisions behind them.

## Limitations

- Obsidian has no public API for filtering its file explorer, so the plugin wraps five methods of the explorer that it checked against Obsidian 1.14.4. If an update removes them, the plugin stays off and says so; an update that changes what they do could still need a new version of the plugin.
- Desktop only; Obsidian on phones and tablets ignores the plugin and shows the usual Files list.
- Rule lines follow renames made in Obsidian. A folder renamed or moved outside Obsidian, for example by a script, an agent or Git, loses its rule; the old line stays until you remove it. Notes keep their property wherever they move.
- Obsidian Sync skips files whose names start with a dot, so it does not carry `.split-explorer`; vaults kept in sync by Obsidian Sync rely on each device's rules.
- Plugins other than Iconic that decorate the file explorer may only reach the Human section.
- Changing Obsidian's language renames the commands after Obsidian restarts.

## Uninstalling

Turn the plugin off in **Settings → Community plugins**, close the Agent tab (it then reads "Plugin no longer active"), and delete `<vault>/.obsidian/plugins/orbit-split-explorer/`, which also holds the settings and this device's rules. Delete `.split-explorer` at the vault root too if the vault has one and nobody else uses it. Notes keep any `workspace` property you set; search for `[workspace:agent]` or `[workspace:human]` to find them.

## License

[MIT](../../LICENSE)
