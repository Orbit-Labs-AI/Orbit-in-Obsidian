# Come from an earlier Orbit

English | [简体中文](earlier.zh-CN.md)

Orbit keeps earlier plugin folders, settings, and shortcuts intact while checking whether your vault is ready to change over. Switching plugin lists runs on a computer in desktop Obsidian; mobile apps do not rewrite the plugin list.

## Before you change over

When Orbit starts, it checks `community-plugins.json` and the active plugins before starting its views or writers. While any earlier Orbit plugin is enabled (or `obsidian-git` is enabled alongside installed earlier Orbit plugins), Orbit stays asleep and shows **Orbit is asleep. Review the switch** in the status bar.

1. Click **Orbit is asleep. Review the switch** in the status bar (or, when Orbit is running, run **Review legacy plugins** from the command palette) to open **Switch Orbit plugins**.
2. Open **Details** to check **Legacy edition**, **Settings and drafts**, and which sync channels this device uses.
3. Keep `community-plugins.json` local to each computer. In Obsidian Sync, turn off "Active community plugin list" and check "Installed community plugins".

The earliest legacy installations (`orbit-service`, `orbit-core-service`, `Orbit/store-v1.json`, or `.orbit-personal-v1`) are refused as unsupported. Switching also stops if Obsidian or an earlier plugin has unsaved work or active sync.

## What comes along

When Orbit starts awake on a computer with earlier plugins installed, it reads `hotkeys.json` once and adds translated Orbit shortcuts without overwriting existing Orbit shortcuts or unrelated plugin shortcuts. It also records which earlier settings and draft files exist on disk without editing or deleting them.

PDF export reads existing `orbit-pdf` settings (`replaceBuiltin` and `customCss`) from `orbit-pdf/data.json`. Your earlier plugin folders, settings files, and drafts remain in place so you can return to them.

## What needs you

Open **Details** inside **Switch Orbit plugins** to inspect shortcut entries that cannot be moved automatically. Each row names the earlier command and explains where its action lives now or warns when two commands share the same shortcut.

When earlier records only carry a local placeholder author or predate a reset on this device, run **Open identity and devices** from the command palette and expand **Advanced**. Under **Records from the earlier Personal version** or **Records from before this device was treated as a new one**, choose **I wrote that**, **Not me**, or **Take it back**. That choice changes the display name only and grants no rights.

## The copy from before

Before Orbit replaces `community-plugins.json` or `hotkeys.json` on a computer, it stores your previous plugin list and a copy of the original file in this device's local database. Old plugin program files, settings, and drafts stay untouched where they are.

To return to the earlier plugins while Orbit is running, click **Switch back to legacy Orbit** in the status bar or open **Review legacy plugins** and press **Switch back to legacy plugins**. Orbit restores your saved plugin list (or the installed earlier plugins if no list was saved), removes only unchanged shortcut additions, and reloads Obsidian. If Orbit itself is turned off, open Settings → Community plugins, turn Orbit back on, and choose **Switch back to legacy plugins**.
