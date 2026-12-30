# Keep the team space healthy

English | [简体中文](lead-care.zh-CN.md)

As a maintainer, use **Maintenance**, the sync view and **Identity and devices** to verify updates across the team, clean up obsolete shared files, recover unexpected deletions and close out departing members. For everyday repairs that apply to any device, see [When something is wrong](trouble.md).

## Bring a new version to everybody

Under **Maintenance** in Orbit settings, open **Version and updates** and press **Check for updates** to compare the `styles.css`, `manifest.json` and `main.js` installed on this device against official Orbit release metadata, SHA-256 checksums and the minimum Obsidian version. Synced plugin files alone are not trusted, and when the network is off the check stays offline.

When a verified update is available, open **Notes and guide** for **Release notes**, **Update guide** and **Copy update prompt**. Once the verified new files are in place on this device, press **Restart when idle**. Orbit restarts only on your press, waits for running work and unsent drafts (pausing after a minute with **Keep waiting** and **Cancel restart**), saves open tabs, verifies the files again and restarts.

Coordinate team updates on the same day before a format upgrade. The device readiness list in migration details shows each member's reported build, decision format, store compatibility, tie-breaker, maintainers and any unreadable files. Decision format 2 requires a compatible device per member, and a store upgrade requires every recently active device to be compatible; until old active devices update, format upgrades stay blocked and newer records wait for them (see [Come from an earlier Orbit](earlier.md)).

## Clean up

On a computer with Git sync, once migration is finished, sync is settled and active devices are compatible, open **Maintenance**, expand the advanced tools, and press **Review files** beside **Obsolete shared files**.

Inspect the paths and sizes of retired indexes and silent device markers, then press **Remove in one commit** to remove only that unchanged set from the shared branch while sync is held. If files, device activity, permissions or the branch change before confirmation, or the preview expires, review again. Notes, records, settings, unsynced changes and local copies stay in place, and Git history keeps a copy.

For items without a note, stopped moves and expired archived files, Orbit puts one summary entry in the inbox of whoever may decide about them and sends a new one only when more items appear. Each device calculates this on its own without electing a coordinator.

## Bring back what was deleted

Over Git, Orbit holds deletions in either direction above **Mass-deletion limit** (at most 100 files in ten minutes; the lowest active limit applies), changes to shared records without proof their acts survive compaction, and bulk returns to earlier versions (counted separately against the same limit). Moving a file one-to-one to another permitted shared path does not count as a deletion; moving a shared file into a private or Git-ignored folder removes the shared copy while keeping the local source.

Open the sync page, expand the file list (the source device appears when known), and choose **Restore the files** or **Confirm the deletion**, or **Use the server's version** and **Send these changes** when earlier versions are included (see [When many files are gone, or a note is empty](two-versions.md#when-many-files-are-gone-or-a-note-is-empty)). Only a person in the window can confirm, and the choice covers only the exact reviewed versions; if anything changes or the session ends, review again.

## When somebody leaves

Open **Identity and devices**, choose **Members**, and mark the person with **Has left the team**. That mark alone does not stop their devices.

Under **Identity and devices**, open each of their device rows. A super administrator can choose **Revoke across team**: this device stops accepting it at once, and after syncing every team device does too. Another maintainer can choose **Stop trusting on this device**, which affects only that device. A device of yours that still lets it in is listed with both names. What they wrote stays; a removal cannot be undone even by restoring the name.

A local copy of the vault remains on the removed device, so also revoke their repository access on GitHub to stop syncing. Finally, review their open tasks, notes they own and any maintainer duties so the team can reassign them.
