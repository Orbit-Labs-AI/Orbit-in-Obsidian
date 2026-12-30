# When something is wrong

English | [简体中文](trouble.zh-CN.md)

Open **Maintenance** in Orbit settings, or click the Orbit notice in the desktop status bar when one appears, to see what needs attention, take back a recent change, or copy a safe device report.

## Let Orbit look for it

When Orbit cannot read some records or finds records from a newer version, it marks **Maintenance** in settings on computers and phones and shows a notice in the desktop status bar. Press **Review problem** (or open **Diagnostics and maintenance** from the status bar) to see what is affected and whether an update is needed. Your work stays intact, and the warning clears once the records can be read again.

Orbit watches for moved, missing and returning files and checks once at startup. Under **Archive, trash and attachments** in Orbit settings, press **Review** to see items whose note is archived or gone, stopped moves, duplicate notes, unused attachments and expired archived files. Choose **Archive** or **Keep** for an item without a note, or **Try again** on a stopped move. Beside **Archived and deleted**, press **Show** to see past moves, press **Try again** if one stopped, or **Restore**.

If a setting or feature seems missing or switched off, see [Say what is wrong, or find a setting](settings.md#say-what-is-wrong-or-find-a-setting). If two devices changed the same note, see [Choose between two versions](two-versions.md#choose-between-two-versions).

## Take a change back

Press **Undo** in the notice right after an action, or use undo in the note or view where offered. You can take back what you or your agent did; an agent can undo only its own changes.

Before reversing a change, Orbit checks the target and current rules again. If a field has changed since, Orbit leaves that newer value untouched instead of overwriting it. Erased records cannot be restored, and if the earlier state had competing versions, Orbit asks you to choose again. Erasing a comment for good also erases the passage of the note that it quoted once nothing else points at it, together with this device's cached inbox excerpt; a passage another item still points at, or a shared one you may not erase, stays.

## When a change is held back

If a note is locked, the bar at the top explains why it is read-only and offers **Unlock** when you may open it again.

On a computer using Git sync, a file that cannot be sent or received yet stays untouched on this device and appears under sync status (see [Choose between two versions](two-versions.md#choose-between-two-versions)). Read the reason shown beside the file; nothing is lost while it waits. Depending on the reason, you can send your local version or take the other version. Taking the other version saves a copy of your local file on this device for 30 days. If the file changes while you decide, Orbit stops and asks you to look again. Phones and tablets use Obsidian Sync, which sends files without holding them back, though locked notes remain read-only there.

## What you can always do

You can safely restart Obsidian, switch a feature off and back on in Orbit settings, press **Rebuild caches** under **Maintenance** to rebuild local indexes without touching notes, drafts, settings or unsynced changes, or replace only `main.js`, `manifest.json` and `styles.css` in `.obsidian/plugins/orbit/` while keeping `data.json`.

Never edit, rename or delete the `Orbit-Ob/` folder where Orbit stores its records.

## Report a problem

Orbit keeps up to 500 recent diagnostic entries on this device: the Orbit version, known steps, entry kind (error, warning, refused, slow, information or resolved), counts, durations and times. No note text, file paths, addresses, tokens or personal details are recorded.

Open **Maintenance** in Orbit settings, expand the advanced tools, and choose **Open log** beside **Device log**. Use **Search the device log** to read and filter entries before sharing.

Press **Copy for a report** (also available inside **Review problem**) to copy the Orbit version and all recent entries with exact UTC times to your clipboard. Orbit sends nothing on its own; paste the copied report where you are reporting the issue.
