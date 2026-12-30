# When something is wrong

English | [简体中文](trouble.zh-CN.md)

Open **Maintenance** in Orbit settings to check a warning or [copy a diagnostic report](#report-a-problem). On a computer, you can also select the Orbit warning in the status bar.

## Let Orbit look for it

When Orbit can’t read records, including records in a newer format, it flags **Maintenance** on both computers and phones. Choose **Review problem** to open **Diagnostics and maintenance**. Check which records are affected and whether to update Orbit. The records stay intact. The warning clears when Orbit can read them again.

Orbit checks for missing, moved and returning files at startup and as you work. In **Archive, trash and attachments**, choose **Review** to find items whose note is archived or gone, interrupted moves, duplicate notes, unused attachments and expired archives.

For an item without a note, choose **Archive**, **Keep** or, when available, **Delete**. For a stopped move, choose **Try again** here or in [the archive and deletion history](files.md#bring-something-back).

For a missing feature, [search settings](settings.md#say-what-is-wrong-or-find-a-setting). If two devices edited the same note, [compare the versions](two-versions.md#choose-between-two-versions).

## Take a change back

Choose **Undo** in the notice just after an action, or in the note or view if offered. You can undo your changes and your agent’s. An agent can undo only its own.

Orbit rechecks permissions and keeps newer edits to the same field. If the previous state had competing versions, Orbit asks you to choose again.

A deleted record may be recoverable. Permanent erasure cannot be undone. Erasing a comment leaves the note text intact and clears the cached inbox excerpt on this device. Orbit removes its stored quotation and position only when nothing else points to them and you have permission to erase them.

## When a change is held back

For a read-only note, check the bar at the top. It explains the lock and offers **Unlock** if you can lift it.

For a file held by Git sync, check the reason in sync status on your computer. The local file stays in place while you [decide which copy to use](two-versions.md#choose-between-two-versions). Phones and tablets have no Git hold list. Notes can still be locked there when you use Obsidian Sync.

## What you can always do

Restart Obsidian, [switch a feature off and back on](settings.md#switch-a-feature-off) or [replace the plugin files](start.md#update-orbit). To rebuild local indexes, open **Maintenance** → **Advanced settings** and choose **Rebuild** beside **Rebuild device caches**. This leaves notes, drafts, settings and unsynced changes alone.

Never edit, rename or delete `Orbit-Ob/`. It contains Orbit’s records.

## Report a problem

In **Maintenance** → **Advanced settings**, choose **Show** beside **Device log**. Use **Search the device log** to filter the list.

Orbit keeps up to 500 entries on this device. Each records a known step, time and type (error, warning, refused, slow, information or resolved), sometimes a count or duration in milliseconds. Entries exclude note text, file paths, addresses, tokens and personal details.

**Copy for a report** copies all retained entries, even those hidden by a filter, with exact UTC times and the Orbit version. You can also copy from **Review problem**. Nothing is sent by copying. Check the text before pasting it into a report.
