# Say who may change what

English | [简体中文](lead-rules.zh-CN.md)

This page covers the sync protections and deletion safeguards that Orbit enforces for a team today.

## Protect files and the top folders

Orbit checks files in both directions when syncing through Git. Any folder named `private` (regardless of capitalization), `私有`, or `私人` at any depth stays on this device. Orbit skips its contents even if Git already tracks them. Trailing spaces or dots do not make a private folder public.

In **Sync and backup**, a maintainer can name one extra folder under **Additional private folder** or confirm that there are no additional private folders. Resetting that setting to undecided pauses team uploads until a maintainer sets it again; incoming changes still arrive. Personal and device settings can add more names, never remove protection set by another layer.

Git sync pauses deletions in either direction when the number of missing files exceeds the limit within ten minutes, or when a shared record disappears unexpectedly. Set **Deletion limit** between 0 and 100 in **Sync and backup**; the lowest applicable limit wins. A person must [review the files](two-versions.md#when-many-files-are-gone-or-a-note-is-empty) and confirm the deletion or restore them. Agents cannot approve a batch.

## What rules can't prevent

Orbit checks your current rights before it saves a change, including when you undo a change or choose a version after a conflict. Only a maintainer can change the team’s startup list. That role does not let you change someone else’s personal startup list, rename their saved board view, or take back their review decision. If one change is refused, Orbit saves none of the changes in that action.

Files that were already pushed to Git before being excluded remain in the remote repository until removed from the remote and its history. Stopping sync does not erase earlier copies.

These checks apply to transfers through Orbit. They cannot stop someone sending a file with another Git program.

Before replacing a file or merging incoming changes, Orbit keeps the previous version on this device for 30 days (up to 512 MiB or 20,000 versions). These kept versions never sync; close the note and restore a kept version from this device when needed.
