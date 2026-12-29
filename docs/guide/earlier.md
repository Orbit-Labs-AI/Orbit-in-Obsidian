# Come from an earlier Orbit

English | [简体中文](earlier.zh-CN.md)

Orbit keeps earlier plugin folders, settings, and shortcuts intact while checking whether your vault is ready to change over. Switching plugin lists runs on a computer in desktop Obsidian; mobile apps do not rewrite the plugin list.

## Before you change over

When Orbit starts, it checks `community-plugins.json` and the active plugins before starting its views or writers. While any earlier Orbit plugin is enabled (or `obsidian-git` is enabled alongside installed earlier Orbit plugins), Orbit stays asleep and shows **Orbit is asleep. Review the switch** in the status bar.

1. Click **Orbit is asleep. Review the switch** in the status bar (or, when Orbit is running, run **Review legacy plugins** from the command palette) to open **Switch to the new Orbit**, or **Switch back to legacy plugins** when Orbit is running.
2. Read what the switch changes and what stays. Each line below that opens to its details: shortcuts to set again, the edition and number of your legacy plugins, and **Other devices switch too** when the plugin list reaches your other devices.
3. Keep `community-plugins.json` local to each computer. In Obsidian Sync, turn off "Active community plugin list" and check "Installed community plugins".

The earliest legacy installations (`orbit-service`, `orbit-core-service`, `Orbit/store-v1.json`, or `.orbit-personal-v1`) are refused as unsupported. Switching also stops if Obsidian or an earlier plugin has unsaved work or active sync.

## What comes along

When Orbit starts awake on a computer with earlier plugins installed, it reads `hotkeys.json` once and adds translated Orbit shortcuts without overwriting existing Orbit shortcuts or unrelated plugin shortcuts. It also records which earlier settings and draft files exist on disk without editing or deleting them.

PDF export reads existing `orbit-pdf` settings (`replaceBuiltin` and `customCss`) from `orbit-pdf/data.json`. Your earlier plugin folders, settings files, and drafts remain in place so you can return to them.

## What needs you

In **Switch to the new Orbit**, open the line that counts the shortcuts to set again. It lists the entries that cannot be moved automatically. Each row names the earlier command and explains where its action lives now or warns when two commands share the same shortcut.

When earlier records only carry a local placeholder author or predate a reset on this device, run **Open identity and devices** from the command palette and expand **Advanced**. Under **Records from the earlier Personal version** or **Records from before this device was treated as a new one**, choose **I wrote that**, **Not me**, or **Take it back**. That choice changes the display name only and grants no rights.

## The copy from before

Before Orbit replaces `community-plugins.json` or `hotkeys.json` on a computer, it stores your previous plugin list and a copy of the original file in this device's local database. Old plugin program files, settings, and drafts stay untouched where they are.

To return to the earlier plugins while Orbit is running, click **Switch back to legacy Orbit** in the status bar or run **Review legacy plugins**, then press **Switch back**. Orbit restores your saved plugin list (or the installed earlier plugins if no list was saved), removes only unchanged shortcut additions, and reloads Obsidian. If Orbit itself is turned off, open Settings → Community plugins, turn Orbit back on, and choose **Switch back to legacy plugins**.
