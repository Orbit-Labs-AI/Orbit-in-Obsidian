# Start with Orbit

English | [简体中文](start.zh-CN.md)

Orbit runs inside Obsidian and brings tasks, comments, decisions, export and settings into one plugin. Install it in a new, empty test vault on a computer, and pick one of the five starting pages below.

## Before you begin

> Use this build only in a new, empty test vault, never in one with real notes. If you are rehearsing a move from an earlier Orbit test vault, follow [Come from an earlier Orbit](earlier.md) first so Orbit stays asleep beside the old plugins until you switch.

Use Obsidian 1.15.0 or later on a computer (macOS, Windows or Linux). Install from a packaged release with the offline installer, from a plugin-only ZIP, or from a source build.

## Install Orbit

Orbit is installed on a computer.

1. In Obsidian, open the vault menu at the lower left and choose Manage vaults. Beside Create new vault, press Create, name the vault (for example `Orbit Test`), choose a folder outside your other vaults, and press Create vault. Open the vault once and quit Obsidian. For a packaged release, find `orbit-installer.zip` on the [releases page](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases) and verify it against the `SHA256SUMS` entry in the same release.
2. Extract the whole installer into a new folder outside the vault and keep its files together; leave the inner plugin ZIP unopened. On macOS, double-click `Install-Orbit.command`; on Windows, double-click `Install-Orbit.cmd`; on Linux, run `bash ./install.sh` in the extracted folder.
3. Check the full path in the list of vaults known to Obsidian. For one vault, press Enter at `Install into this vault? [Y/n]`, or type `n` to stop. For several vaults, enter the number beside `Orbit Test`. If asked to quit Obsidian, quit and press Enter, or type `q` to stop. The installer checks the package against the bundled checksum and release metadata and enables only the plugin `orbit`.
4. After `Installed Orbit in Obsidian` appears, reopen the test vault. In Settings → Community plugins, allow community plugins for this test vault if prompted, and check that Orbit in Obsidian is on.

For a plugin-only ZIP, verify that file’s entry in the release’s `SHA256SUMS`, then follow [manual installation](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/docs/install.md#manual-installation) to copy its `orbit` folder into `.obsidian/plugins/`. A source build produces the same three files in `Obsidian/orbit/dist/`; the [package guide](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/Obsidian/orbit/README.md#build-from-source) gives the commands. Behind Gatekeeper or SmartScreen, leave system protections on and check the download source and checksum again.

When you close the settings, Orbit starts right away without changing your theme.

## The first window

On install or update, Orbit starts at once and leaves your Obsidian theme alone. After a first start in a new vault (when you are not already using Orbit's look), one quiet notice appears in the corner offering Orbit's own look with **Try it** (followed by **Undo** if you try it), goes away by itself, and never comes back. You can also switch looks any time in Obsidian's settings under Orbit in Obsidian or from the command palette (see [Language, look and text width](settings.md#language-look-and-text-width)).

On the very first start on a device, **Orbit is ready** opens once. It says where to find Orbit on this device. Press **Take the first steps** to open the guide, or **Start** to look around on your own; Escape and the cross close the window too, and it doesn't come back. If you used an earlier version of Orbit here, the window stays away, and as long as the old plugins are on, switching from them comes first (see [Come from an earlier Orbit](earlier.md)).

Later it opens only when a setting has no good default and needs your choice, as **Orbit is ready** or, after an update, as **Orbit was updated**, and shows only what is new. You can open the guide at any time with **Open the guide** in the command palette.

## First steps and the tour

Above the first page of the guide stands a short list: write down a task, comment on a note, find a setting, look around. The next step says what it is good for and has a button that takes you there; **Read how** beside it opens the page that explains it. A step is marked as done once you have really done it. When you have written a task and a comment, the list folds into one line; press the line to open it again.

**Look around** starts the tour. It points at the board, the inbox, comments and decisions, one after another. You can try each place while its card stays open. Close the card whenever you like: the guide goes on from there, even after a restart. The tour leaves out whatever is switched off.

The first time a module opens on this device, a floating card also points at its main controls step by step. Close it whenever you like; the guide keeps each module’s guide for replay and can reset them so they appear again.

The question mark at the head of a page or a dialog, and beside a heading in the settings, is **How this works**. It opens the guide at the place that explains what you are looking at. Where there is no room for it, it stands in **More**.

## Five things to try

Each guide page below walks through one task from start to finish:

- [Write down a task](tasks.md#write-a-task-down) and see what comes next on the board.
- [Write a comment](comment.md#write-a-comment) beside a note without changing the note text.
- [Write down a decision](decide.md#write-the-question-down) so you remember why you chose an option.
- [Choose an export format](export.md#choose-the-format) to turn a note into a PDF or Word document.
- [Find a setting or say what is wrong](settings.md#say-what-is-wrong-or-find-a-setting) using your own words.

## Update Orbit

Updating keeps your tasks, comments, decisions, resolved threads, settings and switched-off features inside the test vault. Keep a copy of the test vault outside sync and keep the previous zip so you can restore it if a new build does not start.

1. Quit Obsidian completely.
2. Run the new offline installer from `orbit-installer.zip`, or unpack the plugin-only ZIP (`orbit-<version>.zip`) and replace only `main.js`, `manifest.json` and `styles.css` inside `.obsidian/plugins/orbit/` of the test vault (keeping `data.json`, not replacing the whole folder). On macOS, press Cmd+Shift+. in Finder to show folders that begin with a dot; on Windows, enable hidden items in File Explorer; on Linux, press Ctrl+H in your file manager.
3. Open Obsidian again.

## Pause or remove it

Switch Orbit in Obsidian off under Community plugins to pause it without touching your notes. Orbit keeps its records in the `Orbit-Ob/` folder of the test vault; do not edit files inside it by hand. When you switch the plugin back on, your tasks, comments and decisions return.

Removing only `main.js`, `manifest.json` and `styles.css` (and disabling `orbit`) keeps `data.json`, your notes and `Orbit-Ob/`. To remove everything from a test vault, close the vault and delete its folder. Your other vaults stay untouched, and Obsidian keeps only a small local copy for that test vault on this computer.
