# Say who may change what

English | [简体中文](lead-rules.zh-CN.md)

This page covers the sync protections and deletion safeguards that Orbit enforces for a team today.

## Protect files and the top folders

Git sync and backup check files in both directions. Any folder named `private` (regardless of capitalization), `私有`, or `私人` at any depth stays on this device and is never sent by Git, even if Git already tracks it. Trailing spaces or dots do not make a private folder public.

In **Sync and backup**, a maintainer can name one extra folder under **Additional private folder** or confirm that there are no additional private folders. Resetting that setting to undecided pauses team uploads until a maintainer sets it again; incoming changes still arrive. Personal and device settings can add more names, never remove protection set by another layer.

Git sync also pauses deletions in a direction when more than 100 missing files accumulate within ten minutes, or when one shared record disappears unexpectedly. Set **Mass-deletion limit** between 0 and 100 in **Sync and backup**; the lowest applicable limit wins. A person in the window must review the batch and choose **Confirm deletion** or **Restore files** before Git proceeds; agents cannot approve a batch.

## What rules can't prevent

Files that were already pushed to Git before being excluded remain in the remote repository until removed from the remote and its history. Stopping sync does not erase earlier copies.

Obsidian Sync ignores Orbit's rules and private-folder checks. Exclude private folders inside Obsidian Sync itself on every device that uses it.

Before replacing a file or merging incoming changes, Orbit keeps the previous version on this device for 30 days (up to 512 MiB or 20,000 versions). These kept versions never sync; close the note and restore a kept version from this device when needed.
