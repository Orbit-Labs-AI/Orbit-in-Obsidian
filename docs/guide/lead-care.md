# Keep the team space healthy

English | [简体中文](lead-care.zh-CN.md)

This page is for maintainers: bring an update to everybody, clean up old shared files, get deleted files back and finish up when a member leaves. For everyday repairs that apply to any device, see [When something is wrong](trouble.md).

## Bring a new version to everybody

Under **Maintenance** in Orbit settings, open **Version and updates** and press **Check for updates**. Orbit compares the files installed on this device with the official release and checks the minimum Obsidian version. Plugin files that arrived through sync are not trusted by themselves. Without a network, the check uses only this device.

When a verified update is available, open **Notes and guide** for **Release notes**, **Update guide** and **Copy update prompt**. Once the verified new files are in place on this device, press **Restart when idle**. Orbit waits for running work and unsent drafts, saves open tabs, verifies the files again and restarts. If that takes longer than a minute, it offers **Keep waiting** and **Cancel restart**. It never restarts without your press.

Before a format upgrade, have everybody update on the same day. Run **Review legacy plugins**. In the window that opens, expand the row showing how many devices there are. The list shows each member’s version, whether it can read the new decisions and records, the tie-breaker, the maintainers and any unreadable files. New decisions need one compatible device per member; new records need every recently active device to be compatible. Until then the upgrade stays blocked, and newer records wait for the old devices (see [Come from an earlier Orbit](earlier.md)).

## Clean up

On a computer with Git sync, once migration is finished, sync is settled and active devices are compatible, open **Maintenance**, expand **Advanced settings**, and press **Review files** beside **Obsolete shared files**.

Check the paths and sizes of the old indexes and device markers, then press **Remove in one commit**. This removes only the listed files from the shared branch while sync is held. If files, device activity, permissions or the branch change before you confirm, or the preview expires, review again. Notes, records, settings, unsynced changes and local copies stay in place, and Git history keeps a copy.

For items without a note, stopped moves and expired archived files, Orbit puts one summary entry in the inbox of whoever may decide about them. It sends a new one only when more items appear.

## Bring back what was deleted

Git sync pauses in either direction and waits for a person when more files are deleted within ten minutes than **Mass-deletion limit** allows (at most 100; the lowest active limit applies), when shared records change without a known reason, or when many files return to earlier versions. Moving a file to another permitted shared path does not count as a deletion. Moving a shared file into a private or Git-ignored folder removes the shared copy and keeps the local one.

Open the sync page, expand the file list (the source device appears when known), and choose **Restore the files** or **Confirm the deletion**, or **Use the server's version** and **Send these changes** when earlier versions are included (see [When many files are gone, or a note is empty](two-versions.md#when-many-files-are-gone-or-a-note-is-empty)). Only a person in the window can confirm, and the choice covers only the exact reviewed versions; if anything changes or the session ends, review again.

## When somebody leaves

Open **Identity and devices**, choose **Members**, and mark the person with **Has left the team**. That mark alone does not stop their devices.

Under **Identity and devices**, open each of their device rows. A super administrator can choose **Revoke across team**: this device stops accepting it at once, and after syncing every team device does too. Another maintainer can choose **Stop trusting on this device**, which affects only that device. A device of yours that still lets it in is listed with both names. What they wrote stays; a removal cannot be undone even by restoring the name.

A local copy of the vault remains on the removed device, so also revoke their repository access on GitHub to stop syncing. Finally, review their open tasks, notes they own and any maintainer duties so the team can reassign them.
