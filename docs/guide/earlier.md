# Come from an earlier Orbit

English | [简体中文](earlier.zh-CN.md)

Orbit keeps earlier plugin folders, settings, and shortcuts intact while checking whether your vault is ready to change over. Switching plugin lists runs on a computer in desktop Obsidian; mobile apps do not rewrite the plugin list.

## Before you change over

When Orbit starts, it checks `community-plugins.json` and the active plugins before starting its views or writers. While an installed earlier Orbit plugin is enabled or running, Orbit stays asleep and shows **Orbit is asleep. Check the switch** in the status bar (on a phone, a lasting notice opens the same window). `obsidian-git` alone does not put Orbit to sleep.

1. Click **Orbit is asleep. Check the switch** in the status bar (or, when Orbit is running, run **Review legacy plugins** from the command palette) to open **Switch Orbit plugins**.
2. Open **Details** to check **Legacy edition**, **Settings and drafts**, and which sync channels this device uses.
3. Keep `community-plugins.json` local to each computer. In Obsidian Sync, turn off "Active community plugin list" and check "Installed community plugins".
4. If the dialog names a missing reader or a sync problem, keep using the old plugins. Once every reader is available, sync is ready, all changes are sent and the plugin list stays local, press **Switch and reload**. Orbit saves a backup before changing the list.

The earliest legacy installations (`orbit-service`, `orbit-core-service`, `Orbit/store-v1.json`, or `.orbit-personal-v1`) are refused as unsupported. Switching also stops if Obsidian or an earlier plugin has unsaved work or active sync.

## What comes along

The board keeps each card’s last position. When the task history records a completion, the task shows that day, not the day of the last edit. Imported reviews use the same shared or private storage as the note. Earlier approvals stay in the review history. They do not confirm the current text or satisfy a task that depends on that review.

When Orbit starts awake on a computer with earlier plugins installed, it reads `hotkeys.json` once and adds translated Orbit shortcuts without overwriting existing Orbit shortcuts or unrelated plugin shortcuts. It also records which earlier settings and draft files exist on disk without editing or deleting them.

Statistics keeps earlier task counts by day. In a Personal vault, the daily word counts on this device stay private. If task history and the daily counts record the same work, Orbit counts it once.

PDF export reads your saved layout and format options from `orbit-pdf/data.json` until you save new ones in Orbit. Missing fields keep the Personal edition’s defaults, including A4 paper and the theme background. If the earlier plugin never saved a layout, Orbit also reads Obsidian’s PDF preferences. Orbit uses your earlier choice of PDF export window and your extra PDF CSS until you change or reset each setting in Orbit. Saving a layout does not change either setting. Your earlier plugin folders, settings files, and drafts remain in place so you can return to them.

When Orbit is awake in a vault with earlier records, run **Review legacy plugins** to open **Switch Orbit plugins**, press **Check only**, review the counts, and then press **Import records** (or **Stop import** to pause); press **Import old drafts on this device** to recover unsent drafts without overwriting newer ones. Recognized Orbit records in `Orbit/` are also copied once into `Orbit-Ob/` while unrelated notes in `Orbit/` stay untouched, and existing `orbit-decision` and `orbit-choice` blocks keep rendering without rewriting your notes.

If you import a shared note on more than one device, keep it at the same path until the devices sync. Renaming it on just one device during the import can leave two note keys and conflicting references.

## What needs you

Choose **Import old drafts on this device** to see which settings, sidebars, tabs and unsent items still need attention in the old version. Orbit does not send anything from a queue.

Open **Details** inside **Switch Orbit plugins** to check shortcuts that cannot be moved automatically. A row shows the old command’s ID and where its action lives now, or, when shortcuts clash, the name of the Orbit command affected and what will happen to the shortcut. After checking or importing earlier records, open **Needs review** in the same window to inspect unreadable or conflicting items by path and line, and press **Reviewed, leave unchanged** once you have checked one without changing the old file.

When earlier records only carry a local placeholder author or predate a reset on this device, run **Open identity and devices** from the command palette. The prompt at the top offers **I wrote that** or **Not me**; under **Advanced settings**, **Records from the earlier Personal version** and **Records from before this device was treated as a new one** offer **I wrote that** or **Take it back**. That choice changes the display name only and grants no rights. In a team, the prompt offers **Yes, confirm** when this device itself remembers its former key; see [Join a team](join.md).

## The copy from before

Before Orbit replaces `community-plugins.json` or `hotkeys.json` on a computer, it saves a copy of the original file on that device. Earlier plugin files, settings, and drafts stay in place. Importing earlier records and copying recognized records from `Orbit/` into `Orbit-Ob/` also leave original files untouched as backups, keep both versions on a conflict, and skip duplicates if run again.

To use the earlier plugins again, enable them in Settings → Community plugins. Orbit pauses automatically. New records stay in `Orbit-Ob/`, but the earlier plugins cannot display them.
