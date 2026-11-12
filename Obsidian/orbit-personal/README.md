# Orbit Personal

English | [简体中文](README.zh-CN.md)

Orbit Personal is the Orbit suite for one person's Obsidian vault: tasks, to-dos with due-date banners, a feed of what changed in the vault, and a file explorer split into your own notes and your agents' files. It is built from the [Orbit collaboration suite](../orbit-collab-core/README.md) (Orbit Collab) without the parts that only a team needs. There is no account to set up, the vault does not have to be a Git repository, and syncing stays with whatever you already use, such as Obsidian Sync.

**Current version: 0.0.1**, built from Orbit Collab 0.1.0-dev.6. Obsidian desktop 1.14 or newer; checked on Obsidian 1.15.0 on macOS.

| Plugin | In Obsidian's list | What it does |
| --- | --- | --- |
| `orbit-identity` | Orbit Personal | The record service behind the other plugins: it keeps tasks, reminders and reviews in the vault. It has no identity features here. Also the text width slider in the status bar. |
| `orbit-board` | Orbit Board | Your tasks in list, table, board and whiteboard layouts, with subtasks, due dates, priorities, projects and relations; the checkboxes of your notes; reviews of pages that agents wrote. |
| `orbit-notify` | Orbit Notify | To-dos for tasks that are due soon or overdue and for pages that wait for your review, with system banners; notices from your agents; **My activity**, a feed of what changed in the vault. |
| `orbit-split-explorer` | Orbit Split View | The file explorer in a Human and an Agent section over the same folders, with a row of icons for your top-level folders, drops that move files, archiving and an undo history. |

The plugin IDs and versions are those of the upstream plugins (the plugins find each other by ID, and a version names the upstream code), so a vault runs either Orbit Personal or Orbit Collab, never both.

## What it leaves out

| Orbit Collab has | Orbit Personal |
| --- | --- |
| A GitHub identity read from the vault's Git repository, members, aliases, mentions | One fixed local account, `me`, shown as "Me". Nothing reads Git, nothing asks for a name. An `@name` in a note is plain text, and typing `@` opens no picker. |
| Orbit Sync: Git commit, merge and push, team settings, team layout | Not included. No plugin commits, pulls, pushes or starts any process. |
| Authors recorded in each note's properties, document priority and permission, folder owners | Not included. The plugins never add author properties to your notes. |
| Orbit Decisions (votes), Orbit Comments (threads), Orbit Projects (GitHub), Orbit Cards, Diagrams | Not included. Board shows two tabs, Tasks and Reviews. |
| A Git activity feed and the team activity board | **My activity**: the same view, fed by a change log that Orbit Notify keeps on this device. |
| A getting-started guide for new members, release notices, team maintenance | Not included. |

## Requirements

- Obsidian desktop 1.14 or newer (the plugins are desktop only). Obsidian 1.15.0 on macOS is the version this release was checked on; Windows and Linux are not checked.
- Node.js 22.19 or newer, to build and install from this repository. No other dependency, no network access.
- A vault that does not run the Orbit collaboration suite. The installer refuses a vault that has Orbit Sync, Orbit Decisions, Orbit Comments or Orbit Projects.

## Install

From a clone of this repository:

```sh
cd "Orbit Tools/Obsidian/orbit-personal"
node build.mjs
node install.mjs "/path/to/your vault" --enable
```

Or unpack `orbit-personal-0.0.1.zip` from the [release](https://github.com/Orbit-Labs-AI/Orbit-Tools/releases/tag/orbit-personal-v0.0.1) and run its `install.mjs` the same way; without Node.js, copy the four plugin folders into `<vault>/.obsidian/plugins/` yourself and turn them on.

The installer copies `main.js`, `manifest.json` and `styles.css` of each plugin into `<vault>/.obsidian/plugins/<id>/`. It keeps every `data.json` and changes no note. Its options:

| Option | Effect | Default |
| --- | --- | --- |
| `--enable` | Adds the four plugins to `community-plugins.json`; restart Obsidian to load them. Without it, turn them on in **Settings → Community plugins**, Orbit Personal first. | off |
| `--tasks <folder>` | The folder in which Orbit creates your task folder (see [Tasks](#tasks)). | `Orbit` |
| `--projects <folder>` | The folder whose subfolders Board offers as projects of a task. | `项目` |
| `--exclude <folder>` | A folder that Orbit does not read tasks in; repeat it for several. | none |
| `--from <folder>` | Where the built plugins are. | `dist/` |
| `--config <name>` | The vault's configuration folder. | `.obsidian` |

In a vault that has no Orbit store, the installer also creates `Collaboration/store.json`, which makes `Collaboration/` the place of Orbit's records (the record service does the same on its first start). A vault that already ran Split Explorer keeps its settings; its change history moves from `.split-explorer-history/` into `Collaboration/log/explorer/`.

To update, build or unpack the new version, run `install.mjs` again and restart Obsidian.

## What you get

### Tasks

- **Open Board** from the ribbon or with the command **Open board**. **New task** creates a task with a title, description, status, due date, priority, labels, project, repeat cycle, parent and related tasks.
- Your tasks live in one note that Orbit maintains, `任务与待办.md`, in your task folder `<tasks folder>/我 (@me)/` (`Me (@me)` when the interface was English at the first start). `个人看板.md` beside it links to the Board. Edit tasks in Board, not in that note. Closed tasks roll over into `已完成任务 <year> Q<n>.md`. You can move the task folder in Obsidian; Orbit finds it again.
- Every checkbox (`- [ ]`) in your notes is listed too, under **All**. Board starts on **Related to me**, which shows the tasks of your task list.
- Reviews: a page with `origin: agent`, `orbit_reviewers: [me]` and `status: review` in its properties waits for your review. Board's Reviews tab, Split View's review switch and a to-do in Notify show it; approving or asking for changes is one click.

### To-dos and banners

- Orbit Notify's panel (the bell in the ribbon) has two tabs. **To-do** lists tasks of your task list that are due within three days or overdue, and pages that wait for your review. **Activity** lists notices that your agents sent.
- A new to-do raises one system banner; a click on it opens the task or the page. Due-date banners repeat once a day while the task is open. Turn banners off in the plugin's settings, where the banner test and the macOS permission are too.
- A task without a due date raises no to-do.

### My activity

**Open my activity** (a command, and the megaphone in Notify's panel) opens one tab that lists what changed in the vault: notes created, edited, renamed, moved and deleted, attachments added, and your tasks and reviews. Choose the range (since your last visit, today, 7 or 30 days), group by day, source or folder, filter by type, search titles, and mark everything as seen.

The view shows two sources:

- **Me**: changes made in Obsidian on this device. An edit counts as yours when you typed in that note within the last 30 seconds; a new note when it opens right after it was created; a file added, renamed or deleted when it follows your own input within 3 seconds; and a save that follows your click or your own file operation within a second or two (a task ticked in Board, the links Obsidian rewrites after you rename a note).
- **Outside**: every other change. An agent or another program that writes files, Obsidian Sync bringing another device's work, and whatever changed while Obsidian was closed (found at the next start by comparing the vault with its last known state).

That split is a best guess from timing, not a record of who wrote what. The log holds paths, times and the kind of change, never text, and keeps 120 days. It is per device: `log.jsonl` and `snapshot.json` in `<vault>/.obsidian/plugins/orbit-notify/activity/<device>/`, a folder that Obsidian Sync does not carry (a tool that syncs the whole vault folder does carry it; each device still writes only its own files). The view lists changes in every folder, also in those you excluded from the task scan. "Since your last visit" counts from the time you last marked the view as seen, on any of your devices. A row opens the note; there is no "View changes", because no earlier version of a note is kept. The view opens by itself on start only if you turn on **Show my activity on start** in Notify's settings.

### Split View

Orbit Split View works as [its own guide](../split-explorer/README.md) describes, with these differences: a pane starts on all of its folders, like the file explorer it replaces; the change history is kept for 24 months instead of 3, because no Git history stands behind it; the file menu has no "Owners and permissions" item. Orbit's `Collaboration/` folder is always in the Agent section.

### Agents

Agents reach the plugins through the request bridge, `agent.mjs` (in the build folder and in the release archive), which needs the `obsidian` command-line tool on the PATH and Obsidian running with the vault:

```sh
node agent.mjs --vault "<vault name>" --path "/path/to/your vault" --input request.json
```

A request is one JSON object, for example `{"operation":"task.create","values":{"title":"Read the paper","due":"2026-11-20"}}`. Useful operations: `task.create`, `task.update`, `task.toggle`, `workspace.query`, `reminders.list`, `review.request`, `notify.review`, `notify.list`, `diagnostics.recent`. The [upstream contract](../orbit-collab-core/CONTRACT.md) describes each one. An agent acts as you: there is one account.

## What it writes in your vault

- **`Collaboration/`**, Orbit's store: task events and history, your reminders' state, device records, review records and the plugins' diagnostics (errors, warnings and slow operations, no note text). It is ordinary files in the vault, so your sync carries it to your other devices.
- **Your task folder** (see [Tasks](#tasks)), with a `周报` folder inside it that Orbit creates and that holds only a marker file.
- **Your notes, only when you act on them through Orbit**: changing or ticking a checkbox task in Board rewrites that line and adds a block ID (`^orbit-…`); a review step rewrites the reviewed page's properties and its first line; Split View writes the `workspace` property when you move a note to the other section, and rewrites links in notes you move. Nothing is written into a note that you only type in.
- **`.obsidian/`**: each plugin's `data.json`, device-local caches in the plugins' folders, and the sidebar layout that Split View arranges.

The plugins make no network request and cannot start a process: the build refuses a bundle that names Node's `child_process` module.

## Settings

- **Orbit Personal**: language (Simplified Chinese by default, or English), local reminders, the text width slider, where the task folder is created, and folders that Orbit does not read tasks in.
- **Orbit Board**: view choices are kept per device; **Scan scope…** in Board's More menu chooses the folders that are read for checkboxes.
- **Orbit Notify**: system banners, the banner test, what a click opens, **Show my activity on start**, previews in banners, and notifications for agent page reviews and agent notices.
- **Orbit Split View**: as upstream, including the folders and icons of the panes.

## Limits

- One vault scan reads at most 5,000 notes and lists at most 10,000 items; beyond that the scan stops with an error and tasks cannot be edited. Narrow the scan scope or exclude folders. Notes in `Templates`, `Attachments`, `Tools`, `Memory`, `Guides` and `Collaboration` at the vault root, and in folders named `archive` or `private`, are never read.
- The account is always `me`. Records are not meant to be merged with a team vault's.
- The task folder keeps upstream's name form, `<name> (@me)`, and the interface still says "member" or "team" in a few places (for example the **Related to me** filter and the task list's file names, which are Chinese in every language).
- The activity log is per device: another device's changes arrive as **Outside** when your sync brings them. A rename made outside Obsidian is seen as a rename only when the file's size and modification time are unchanged; otherwise as a deletion and a new file.
- A second device: let your sync finish before you turn the plugins on there, so that the store and your task folder arrive instead of being created twice. With Obsidian Sync set up for the vault, the record service waits by itself, for up to a minute at the first start on a device, until Sync has nothing left to download; with any other sync tool it cannot know.
- Without Git, a note renamed while Obsidian is closed is not followed: a review record or task link that named it keeps the old path.
- Desktop only. Mobile devices sync the files but do not run the plugins.

## How it is built

`upstream/` holds the upstream sources that the four plugins need, copied byte for byte from one commit of this repository's `orbit-collab` branch (`upstream.json` records the commit and a SHA-256 for each file). `patches.mjs` lists every change the edition makes to them as an exact-text patch with its reason; `src/` holds the edition's own modules (the account, the store's start, the change log, the stand-in for the Git feed, wording). `build.mjs` applies the patches while it bundles and stops when a patch no longer matches, so an upstream change can never drop one silently. [docs/development.md](docs/development.md) describes how to take a newer upstream snapshot and how to release.

## Checks

```sh
cd "Orbit Tools/Obsidian/orbit-personal"
npm run check
```

`npm run check` verifies the upstream snapshot against its recorded hashes, checks the syntax of the edition's modules and builds in memory: every patch applies, every bundle parses, no bundle can start a process, and every wording override still matches an upstream text. It needs no Obsidian and no network. `npm test` runs the same check; the edition has no unit tests of its own, and the upstream suites stay with the upstream sources on the `orbit-collab` branch.

For 0.0.1 the built plugins were also run once in an isolated Obsidian 1.15.0 (its own profile and a synthetic vault without Git): first start, a normal start and a start after outside edits. Checked there: all four plugins load without errors; the store and the task folder appear; a task with a due date raises a to-do; typed edits, outside edits and edits made while Obsidian was closed appear in My activity under the right source; `@names` and `#decision` tags create no records; no note changes except through the actions listed above; an old Split Explorer 0.0.5 setup upgrades and its history moves into the store. Not checked: Windows and Linux, mobile, vaults near the scan limits, and several devices of one person syncing at the same time.

## Uninstall

Turn the four plugins off and delete their folders in `<vault>/.obsidian/plugins/`. Delete `Collaboration/` and your task folder if you no longer want the records. Notes keep the block IDs that Board added; they are harmless. Split View's rules file `.split-explorer` at the vault root can be deleted too.

## License

[MIT](../../LICENSE) © 2026 Orbit Labs.
