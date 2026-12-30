# Start with Orbit

English | [简体中文](start.zh-CN.md)

Orbit brings tasks, comments, decisions and export into one Obsidian plugin. If you’ve already installed it, [try a first task](#five-things-to-try).

## Before you begin

> Use this build only in a new, empty test vault. Never use real notes. To rehearse an upgrade in an older test vault, [check the switch first](earlier.md).

The offline installer needs Obsidian 1.15.0 or later on macOS, Windows or Linux. For [iPhone and iPad](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/docs/install.md#install-on-iphone-and-ipad), transfer the plugin from a computer instead.

## Install Orbit

1. Open the vault menu at the lower left of Obsidian. Choose Manage vaults, then Create beside Create new vault. Name it `Orbit Test`, pick a folder outside your other vaults and create the vault. Open it once, then quit Obsidian.
2. Use the `orbit-installer.zip` supplied with this build. For a [published release](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases), download it and `SHA256SUMS` together. Verify the ZIP against its entry in that build’s `SHA256SUMS`.
3. Extract the whole installer to a new folder outside the vault. Keep the files together and leave the inner ZIP closed. Double-click `Install-Orbit.command` on macOS or `Install-Orbit.cmd` on Windows. On Linux, run `bash ./install.sh` in the extracted folder.
4. Check the full vault path. For one vault, press Enter at `Install into this vault? [Y/n]` or type `n` to stop. For several, enter the number beside `Orbit Test`. If asked, quit Obsidian and press Enter, or type `q` to stop. The installer checks the bundled checksum and release details and enables only `orbit`.
5. After `Installed Orbit in Obsidian` appears, reopen the test vault. Under Settings → Community plugins, allow community plugins if prompted and check that Orbit in Obsidian is on.

If Gatekeeper or SmartScreen intervenes, leave protections on and recheck the source and checksum.

With a plugin-only ZIP, verify its own `SHA256SUMS` entry and [copy the `orbit` folder](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/docs/install.md#manual-installation) into `.obsidian/plugins/`. A [source build](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/blob/next/Obsidian/orbit/README.md#build-from-source) puts the same three files in `Obsidian/orbit/dist/`.

## The first window

Orbit starts immediately. On a new device, **Orbit is ready** shows where to find it. Choose **Take the first steps** for the guide or **Start** to open the first Orbit item on the ribbon. Escape or the close button dismisses the window. If Obsidian quits before you dismiss it, it can appear once more.

If you used an earlier Orbit here, it skips the welcome. On builds that include usage data, the first run can also list the [usage data setting](settings.md#what-usage-data-is-sent); it stays off unless you turn it on. Once this page has been finished on a device, it returns only for a setting or section marked for this page that has not been shown yet, under **Orbit was updated**, listing only unshown items. Choose **Continue** to close it. Run **Open the guide** from the command palette at any time.

Installation and updates leave your theme alone. If a new vault isn’t using Orbit’s look, a notice offers **Try it** once, then **Undo** if you try it. The notice disappears on its own. You can [switch themes later](settings.md#language-look-and-text-width).

## First steps and the tour

The guide’s first page lists four steps: write a task, comment on a note, find a setting and take a tour. The next step explains why it helps. Use its button to try it or **Read how** for instructions. Orbit checks off each step when you do it. Once you write a task and a comment, the list folds into one line. Select it to expand.

**Look around** takes you through the board, inbox, comments and decisions, skipping disabled features. Try the controls with the card open. Close it and resume from the guide, even after a restart.

The first time you open a module on this device, a card introduces its controls. Close it at any point. The guide lets you replay these introductions or reset them to appear again.

Where help is available, the **How this works** question mark stands in the page header; on a narrow screen the header folds and it moves into **More**. It also stands in dialog tools and beside settings headings. Choose it to open the relevant section.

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
3. Reopen Obsidian. If the new build fails to start twice, Orbit can offer to restore a build that ran for 30 seconds on this computer. This replaces the plugin, not your notes. If necessary, repeat the manual update with the previous ZIP.

## Pause or remove it

Turn Orbit off under Community plugins to pause it. Turn it back on to see your tasks, comments and decisions again. Never edit the records in `Orbit-Ob/` by hand.

In a personal test vault, the installer’s uninstall option (`bash ./install.sh --uninstall` or `-Uninstall` in PowerShell) disables `orbit` and removes the three program files. It keeps `data.json`, notes and records. If the vault is managed by others, the installer can refuse removal.

Deleting a closed test vault’s folder removes its files, not other vaults or drafts, caches and copies stored outside the vault on this device.
