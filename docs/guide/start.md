# Start with Orbit

English | [简体中文](start.zh-CN.md)

Orbit brings tasks, comments, decisions and export into one Obsidian plugin. If you’ve already installed it, [try a first task](#five-things-to-try).

## Before you begin

> Use this build only in a new, empty test vault. Never use real notes. To rehearse an upgrade in an older test vault, [check the switch first](earlier.md).

The offline installer needs Obsidian 1.15.0 or later on macOS, Windows or Linux. For [iPhone and iPad](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/docs/install.md#install-on-iphone-and-ipad), transfer the plugin from a computer instead.

## Install Orbit

1. In Obsidian, open the vault menu at the lower left and choose Manage vaults. Choose Create beside Create new vault, name the vault `Orbit Test` and pick a folder outside your other vaults.
2. Open the new vault once, then quit Obsidian.
3. Take the `orbit-installer.zip` supplied with this build. For a [published release](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases), download it together with `SHA256SUMS` and compare the checksum of the ZIP with its entry there.
4. Extract the whole installer to a new folder outside the vault. Keep the files together and leave the inner ZIP closed.
5. Start the installer. On macOS, double-click `Install-Orbit.command`; on Windows, `Install-Orbit.cmd`. On Linux, run `bash ./install.sh` in the extracted folder.
6. Check the full vault path it shows. For one vault, press Enter at `Install into this vault? [Y/n]` or type `n` to stop. For several, enter the number beside `Orbit Test`. If asked to quit Obsidian, quit it and press Enter, or type `q` to stop.
7. When `Installed Orbit in Obsidian` appears, reopen the test vault. Under Settings → Community plugins, allow community plugins if prompted and check that Orbit in Obsidian is on.

The installer checks its package before it copies anything and enables only Orbit. If Gatekeeper or SmartScreen stops it, leave the protection on and recheck the source and checksum.

With a plugin-only ZIP, verify its own `SHA256SUMS` entry and [copy the `orbit` folder](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/docs/install.md#manual-installation) into `.obsidian/plugins/`. A [source build](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/Obsidian/orbit/README.md#build-from-source) puts the same three files in `Obsidian/orbit/dist/`.

## The first window

On a new device, **Orbit is ready** shows where to find everything. Choose **Take the first steps** for the guide or **Start** to open the first Orbit item on the ribbon. Escape or the close button dismisses the window. It comes once; if Obsidian quits while it is open, it can appear once more.

If you used an earlier Orbit on this device, you won’t see the welcome. On builds that include usage data, the first run can also list the [usage data setting](settings.md#what-usage-data-is-sent), which stays off unless you turn it on. After an update, the window returns as **Orbit was updated** only when it has new settings to show. Choose **Continue** to close it. Run **Open the guide** from the command palette at any time.

Installation and updates leave your theme alone. If a new vault isn’t using Orbit’s look, a notice offers it once: press **Try it**, then **Undo** if you prefer your own. You can also [switch themes later](settings.md#language-look-and-text-width).

## First steps and the tour

The guide’s first page lists four steps: write a task, comment on a note, find a setting and take a tour. Use the button of a step to try it, or **Read how** for instructions. Orbit checks off each step once you have done it. After your first task and comment, the list folds into one line; select it to expand.

**Look around** takes you through the board, inbox, comments and decisions, skipping disabled features. Try the controls with the card open. Close it and resume from the guide, even after a restart.

The first time you open a module on this device, a card introduces its controls. Close it at any point. The guide lets you replay these introductions or reset them to appear again.

For help with the page you are on, choose the question mark **How this works** in its header, or under **More** when the page is narrow. Dialogs and settings headings have it too. It opens the matching section of this guide.

## Five things to try

- [Write down a task](tasks.md#write-a-task-down) and see what comes next on the board.
- [Write a comment](comment.md#write-a-comment) beside a note without changing the note text.
- [Write down a decision](decide.md#write-the-question-down) so you remember why you chose an option.
- [Choose an export format](export.md#choose-the-format) to turn a note into a PDF or Word document.
- [Find a setting or say what is wrong](settings.md#say-what-is-wrong-or-find-a-setting) using your own words.

## Update Orbit

Back up the test vault outside sync and keep the previous ZIP. Updating preserves tasks, comments, resolved threads, decisions, settings and disabled features.

1. Quit Obsidian. Run the new offline installer, or extract the plugin-only ZIP (`orbit-<version>.zip` for a published release).
2. For a manual update, replace only `main.js`, `manifest.json` and `styles.css` in `.obsidian/plugins/orbit/`. Keep `data.json` and the folder itself. To see hidden folders, use Cmd+Shift+. in Finder, Hidden items in Windows File Explorer or Ctrl+H on Linux.
3. Reopen Obsidian. If the new build fails to start twice, Orbit can offer to restore the last build that ran properly on this computer. This replaces the plugin, not your notes. If necessary, repeat the manual update with the previous ZIP.

## Pause or remove it

Turn Orbit off under Community plugins to pause it. Turn it back on to see your tasks, comments and decisions again. Never edit the records in `Orbit-Ob/` by hand.

In a personal test vault, the installer’s uninstall option (`bash ./install.sh --uninstall` or `-Uninstall` in PowerShell) disables `orbit` and removes the three program files. It keeps `data.json`, notes and records. If the vault is managed by others, the installer can refuse removal.

To remove the test vault itself, close it and delete its folder. Other vaults are not affected. Drafts, caches and copies that Orbit stored outside the vault stay on this device.
