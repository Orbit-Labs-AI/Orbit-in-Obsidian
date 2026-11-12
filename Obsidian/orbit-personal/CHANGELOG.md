# Changelog

All notable changes to Orbit Personal are recorded here. Versions follow the repository's [release workflow](../../docs/releases.md).

## Unreleased

## 0.0.1 — 2026-11-13

The first release: the Orbit suite for one person's Obsidian vault, built from Orbit Collab 0.1.0-dev.6.

### Highlights

- **Four plugins for one person.** Orbit Board (tasks and reviews), Orbit Notify (to-dos, due-date banners, agent notices), Orbit Split View (the file explorer in a Human and an Agent section) and the record service behind them, shown as Orbit Personal.
- **No identity system and no Git.** One fixed local account, `me`. The vault does not have to be a repository, and no plugin can start a process.
- **My activity.** The activity view lists what changed in the vault since your last visit, from a change log kept on the device: your own edits as "Me", everything else (agents, sync, edits while Obsidian was closed) as "Outside".

### Added

- `build.mjs` builds the four plugins from an unchanged snapshot of the upstream sources (`upstream/`, recorded in `upstream.json`) and the exact-text patches of `patches.mjs`; it stops when a patch no longer matches, when a bundle names `child_process`, or when a wording override no longer matches an upstream text.
- `vendor.mjs` copies the upstream snapshot from a commit of the `orbit-collab` branch and verifies it by SHA-256.
- `install.mjs` installs the plugins into a vault, keeps every `data.json`, marks the store at `Collaboration/` in a vault without one, and takes the task folder, the project folder and excluded folders as options.
- The change log of Orbit Notify (`src/local-history.js`): changes seen while Obsidian runs and changes found at start by comparing the vault with its last known state, kept for 120 days in a folder per device, without text. Open batches are written when Obsidian quits.
- With Obsidian Sync set up for the vault, the record service waits at a device's first start until Sync has nothing left to download before it registers the account and creates the task folder.
- The agent bridge `agent.mjs` ships with the build unchanged.

### Changed from Orbit Collab

- Notes are scanned for checkbox tasks only: an `@name` is no mention and a `#decision` tag is no decision request.
- Notes never receive author properties; the document priority and permission controls, folder owners, the mention picker and the getting-started guide are left out.
- Board shows the Tasks and Reviews tabs. Task dialogs show no discussion, linked decision or edit permission.
- Notify raises to-dos for due and overdue tasks of the person's own task list without an assignee, and none for a task without a due date. The inbox lists tasks, reviews and notices only.
- A new vault keeps its records in `Collaboration/` (store layout 2) from the first start; the task folder is created under `Orbit/` by default.
- Split View starts each pane on all of its folders, keeps its change history for 24 months and has no "Owners and permissions" menu item.

### Fixed

- Split View removes its emptied old history folder on Obsidian 1.15, which refuses a non-recursive removal of a folder (the upstream build logs an error at every start instead).

### Notes

- A vault runs either Orbit Personal or Orbit Collab: the plugin IDs are the same, and the installer refuses a vault that has Orbit Sync, Orbit Decisions, Orbit Comments or Orbit Projects.
- Checked once in an isolated Obsidian 1.15.0 on macOS with a synthetic vault; Windows, Linux and mobile are not checked.
