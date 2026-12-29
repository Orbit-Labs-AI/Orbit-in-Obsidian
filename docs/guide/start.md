# Start with Orbit

English | [简体中文](start.zh-CN.md)

Orbit runs inside Obsidian and brings tasks, comments, decisions, export and settings into one plugin. Install it in a new, empty test vault on a computer, read the opening window, and pick one of the five starting pages below.

## Before you begin

> Use this build only in a new, empty test vault, never in one with real notes. It does not take over tasks, comments or settings from earlier versions of Orbit, and it is not meant to run beside their plugins.

You need Obsidian 1.15 or newer on a computer (macOS, Windows or Linux) and the zip file supplied with this guide. Unpacking the zip gives you an `orbit` folder with exactly three files: `main.js`, `manifest.json` and `styles.css`.

## Install Orbit

Orbit is installed on a computer.

1. In Obsidian, open the vault menu at the lower left and choose Manage vaults. Beside Create new vault, press Create, name the vault (for example `Orbit test`), choose a folder outside your other vaults, and press Create vault.
2. Open Obsidian's settings (the gear at the lower left), open Community plugins, and exit Restricted mode.
3. Beside Installed plugins, press the folder icon to open the plugins folder, then put the whole `orbit` folder inside it.
4. Return to Obsidian, press the reload icon beside Installed plugins, and turn Orbit in Obsidian on.

When you close the settings, a small opening window appears.

## The first window

The opening window says where you find Orbit from now on, and shows the look of the window in two pictures: Obsidian's own and Orbit's. Press a picture and the window wears it at once. What Orbit has set for this device stands there in sentences whose underlined words you can change. Everything can be changed later in Obsidian's settings under Orbit in Obsidian.

Press **Start**: the window wears the picture that is marked, and the board opens. To change nothing, close the window with the cross or Escape. It appears once; if Obsidian closes before you dismiss it, it appears once more on the next start. When a later update adds new settings, **Orbit was updated** opens in the same way to show only what is new.

## Five things to try

Each guide page below walks through one task from start to finish:

- [Write down a task](tasks.md#write-a-task-down) and see what comes next on the board.
- [Write a comment](comment.md#write-a-comment) beside a note without changing the note text.
- [Write down a decision](decide.md#write-the-question-down) so you remember why you chose an option.
- [Choose an export format](export.md#choose-the-format) to turn a note into a PDF or Word document.
- [Find a setting or say what is wrong](settings.md#say-what-is-wrong-or-find-a-setting) using your own words.

## Update Orbit

Updating keeps your tasks, comments, decisions, resolved threads, settings and switched-off features inside the test vault.

1. Quit Obsidian completely.
2. Unpack the new zip file and replace `main.js`, `manifest.json` and `styles.css` inside `.obsidian/plugins/orbit` of the test vault. On macOS, press Cmd+Shift+. in Finder to show folders that begin with a dot; on Windows, enable hidden items in File Explorer; on Linux, press Ctrl+H in your file manager.
3. Open Obsidian again.

## Pause or remove it

Switch Orbit in Obsidian off under Community plugins to pause it without touching your notes. Orbit keeps its records in the `Orbit` folder of the test vault; do not edit files inside it by hand. When you switch the plugin back on, your tasks, comments and decisions return.

To remove everything from a test vault, close the vault and delete its folder. Your other vaults stay untouched, and Obsidian keeps only a small local copy for that test vault on this computer.
