# Come from an earlier Orbit

English | [简体中文](earlier.zh-CN.md)

Switch plugins on a computer. Phones and tablets can show the checks but cannot change the plugin list. Back up the test vault outside sync and plan to switch all its devices on the same day.

The steps below are for a vault that only you used. A vault that several people shared through the earlier plugins cannot be taken over yet. Stay with those plugins until a later version can do it, or install Orbit freshly on every computer and begin anew.

## Before you change over

Before opening its views or writing records, Orbit checks which plugins are enabled or running. While an earlier Orbit plugin is on, the new one stays paused. Obsidian Git (`obsidian-git`) alone doesn’t pause it.

Orbit cannot migrate the earliest Personal release or installations identified by `orbit-service`, `orbit-core-service`, `Orbit/store-v1.json` or `.orbit-personal-v1`.

1. Select **Orbit is asleep. Check the switch** in the status bar to open **Switch Orbit plugins**. On a phone, use the persistent notice. If Orbit is already running, use **Review legacy plugins** in the command palette.
2. Expand the row showing the number of legacy plugins. Check **Legacy edition**, **Settings and drafts** and the sync methods. If other devices still need an update, check the device list. The dialog names anyone who must switch first.
3. Keep `community-plugins.json` local to each computer. Don’t commit the list to Git. In Obsidian Sync, turn off “Active community plugin list” and check how “Installed community plugins” is set.
4. Save all edits, send pending changes and wait for sync to finish. If Orbit cannot read an older format yet or reports a sync problem, keep using the old plugins.
5. When the checks pass, choose **Switch and reload**. This turns off the earlier Orbit plugins and Obsidian Git on this computer, then reloads Obsidian. The old plugins stay installed.

## What comes along

After the switch, run **Review legacy plugins** again.

1. If Orbit finds a supported legacy store, choose **Check only**, check the counts, then choose **Import records**. Use **Stop import** to pause. Repeating the import skips duplicates and keeps both versions of conflicting records.
2. If available, choose **Import old drafts on this device** to recover missing comment, reply and personal drafts for this account. Orbit won’t overwrite newer drafts, bring back deleted ones or send queued items. The window lists settings, layouts, tabs and unsent items left in the old files.

Orbit copies the records it recognizes from `Orbit/` to `Orbit-Ob/` once. The originals and unrelated notes stay in place. It reports conflicts and keeps both copies.

In a Git repository, private files wait until Git confirms that `Orbit/private/` and `Orbit-Ob/private/` are ignored, untracked and absent from history. If the check fails, review the exclusions and reload Orbit on a computer.

- Cards retain their positions. Tasks use the completion date from their history when available. Daily totals count the same work once, even if both history and statistics recorded it. Earlier personal word counts stay private.
- Imported reviews follow the note’s privacy setting. Old approvals remain in history but don’t approve today’s text or satisfy a task awaiting that review. Existing `orbit-decision` and `orbit-choice` blocks still display without rewriting notes.
- On first startup after switching, Orbit adopts supported settings and shortcuts without overwriting existing Orbit or unrelated shortcuts. It can add shortcuts later as commands become available.
- PDF export uses `orbit-pdf/data.json` until you save new layout and format options. Missing fields use the earlier defaults, including A4 and the theme background. If there was no saved layout, Orbit also checks Obsidian’s PDF preferences. Saving a layout leaves custom PDF CSS and the choice of whether Orbit replaces Obsidian’s built-in PDF export unchanged until you change or reset each one.

If you import a shared note on more than one device, keep it at the same path until the devices sync. Renaming it on just one device during the import can leave two note keys and conflicting references.

## What needs you

If a row shows how many shortcuts need to be set again, expand it to check for missing commands and conflicts. Orbit shows where an action moved when known, which command ID is affected and whether shortcuts will be combined or kept.

After checking or importing, open **Needs review**. Find unreadable or conflicting entries by path and line. Choose **Reviewed, leave unchanged** to dismiss one without changing its file.

For records with a placeholder author or from before a device reset, run **Open identity and devices**. Choose **I wrote that** or **Not me** at the top. In **Advanced settings**, find **Records from the earlier Personal version** or **Records from before this device was treated as a new one**. Use **I wrote that** or **Take it back** to change the displayed name only. This grants no rights.

## Go back to the old plugins

To switch back, enable the earlier plugins in Settings → Community plugins. The new Orbit pauses automatically. New records stay in `Orbit-Ob/`, but the old plugins cannot show them.

Old settings and drafts stay untouched in place. To recover a single setting, open `data.json` in the old plugin’s folder and copy the value by hand; Orbit doesn’t back up that file.

Before replacing `community-plugins.json` or `hotkeys.json`, Orbit keeps the original on this device, outside the vault, for 30 days. If there’s no room, it stops before replacing the file.
