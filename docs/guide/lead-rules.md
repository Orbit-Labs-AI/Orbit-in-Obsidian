# Say who may change what

English | [简体中文](lead-rules.zh-CN.md)

This page covers the sync protections and deletion safeguards that Orbit enforces for a team today.

## Say who looks after a folder

Open **Who can edit…** from a folder or note menu. A maintainer can name the people in charge, describe their responsibilities and choose who else can edit. Hover over a path or focus it to see the people and responsibilities inherited from a folder above it.

With **Enforce folder edit rules** off, the notice is a reminder. With it on, a restricted note opens read-only. **Ask to edit** creates a task for the person in charge. A lock still prevents edits even when the team only uses reminders.

When Orbit holds back an edit, it stays on this device. A move and a replacement at its old path wait together. Granting access lets Git sync retry. To use the other version instead, open **Sync** and choose it for the file or the displayed batch. Orbit keeps a local copy first and stops if a version changed.

## Protect files and the top folders

Orbit checks files in both directions when syncing through Git. Any folder named `private` (regardless of capitalization), `私有`, or `私人` at any depth stays on this device. Orbit skips its contents even if Git already tracks them. Trailing spaces or dots do not make a private folder public.

In **Sync and backup**, a maintainer can name one extra folder under **Additional private folder** or confirm that there are no additional private folders. Resetting that setting to undecided pauses team uploads until a maintainer sets it again; incoming changes still arrive. Personal and device settings can add more names, never remove protection set by another layer.

Git sync pauses deletions in either direction when the number of missing files exceeds the limit within ten minutes, or when a shared record disappears unexpectedly. Set **Deletion limit** between 0 and 100 in **Sync and backup**; the lowest applicable limit wins. A person must [review the files](two-versions.md#when-many-files-are-gone-or-a-note-is-empty) and confirm the deletion or restore them. Agents cannot approve a batch.

## Show the rules in a note

Use an `orbit` code block with `access:` on the first line. Add `under: Finance` to limit the list to that folder. Choose a path to open its permissions. Private rules are omitted. An older `orbit-access` block still accepts the folder on its first line.

## What rules can't prevent

A maintainer can review incoming Git commits that cross the current edit rules, even when the author’s GitHub login is unknown. Clearing the reviewed entries does not change the files or undo the commits.

Files that were already pushed to Git before being excluded remain in the remote repository until removed from the remote and its history. Stopping sync does not erase earlier copies.

These checks apply to transfers through Orbit. They cannot stop someone sending a file with another Git program.

Before replacing a file or merging incoming changes, Orbit keeps the previous version on this device for 30 days (up to 512 MiB or 20,000 versions). These kept versions never sync; close the note and restore a kept version from this device when needed.
