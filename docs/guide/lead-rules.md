# Say who may change what

English | [简体中文](lead-rules.zh-CN.md)

Use folder rules to say who may edit a note. To keep a path protected even when folder rules only give reminders, add it to **Protected paths** in team settings.

## Protect files and the top folders

Orbit checks files in both directions when syncing through Git. Any folder named `private` (regardless of capitalization), `私有`, or `私人` at any depth, as well as `Orbit-Ob/private` (and legacy `Orbit/private`), stays on this device. Orbit skips its contents even if Git already tracks them. Trailing spaces or dots do not make a private folder public.

In **Sync and backup**, only a maintainer sees **Additional private folder**, which defaults to no additional private folders (resetting it to default does not pause uploads). Team uploads pause only when an existing legacy protection file cannot be read, leaving the extra folder unconfirmed until a maintainer confirms a folder or selects none; incoming changes still arrive. Personal and device settings can add more names, never remove protection set by another layer.

In Git sync on a computer, **Sort Git-ignored files** is on by default: during sync, Orbit moves stray Git-ignored files into the private folder (`Orbit-Ob/private` by default, or the configured extra private folder when it is also Git-ignored) under the same relative path, skipping open files, keys, and environment folders.

Under **Protection rules and signing** in team settings, a verified maintainer can configure **Protected paths**, **Restrict top-level folders to maintainers**, and the optional **Check protection before Git commits** hook. Only the single verified **Super administrator** can open **Hand over maintainers** to add or remove maintainers or **Transfer authority**.

Team members can [archive, delete and restore files](files.md) where the rules allow it. Orbit checks permission to remove a file for archiving or deletion and to create it where it will be restored. If Orbit cannot check the team’s rules, it stops before moving the files.

Git sync pauses deletions in either direction when the number of missing files exceeds the limit within ten minutes, or when a shared record disappears unexpectedly. Set **Deletion limit** between 0 and 100 in **Sync and backup**; the lowest applicable limit wins. In the settings interface today, **Deletion limit** saves only to your own account (**On all your devices**), not to the team layer. A person must [review the files](two-versions.md#when-many-files-are-gone-or-a-note-is-empty) and confirm the deletion or restore them. Agents cannot approve a batch.

## What rules can't prevent

Files that were already pushed to Git before being excluded remain in the remote repository until removed from the remote and its history. Stopping sync does not erase earlier copies.

If the path is protected against a member’s edits, the note opens read-only for that member in Obsidian, including its title and properties. Orbit cannot prevent someone with access to the files from changing them outside Obsidian or sending them with another Git program.

Before replacing a file or merging incoming changes, Orbit keeps the previous version on this device for 30 days (up to 512 MiB or 20,000 versions); if that space is full, Orbit refuses to replace the file rather than overwriting it without a backup. These kept versions never sync; close the note and restore a kept version from this device when needed.
