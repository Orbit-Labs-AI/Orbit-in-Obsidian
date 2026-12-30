# Say who may change what

English | [简体中文](lead-rules.zh-CN.md)

Use folder rules to say who may edit a note. To keep a path protected even when folder rules only give reminders, add it to **Protected paths** in team settings.

## Say who looks after a folder

Open **Who can edit…** from a folder or note menu. A maintainer can name the people in charge, describe their responsibilities and choose who else can edit. Hover over a path or focus it to see the people and responsibilities inherited from a folder above it.

With **Enforce folder edit rules** off, the notice is a reminder. With it on, a restricted note opens read-only and arriving Git changes from someone who was not allowed to edit under the rule that stood at that commit are held on every device without overwriting local text. **Ask to edit** creates a task for the person in charge, or for a maintainer when none is named. A lock still prevents edits even when the team only uses reminders.

After a restart, incoming changes wait until Orbit can verify the team’s edit rules. Orbit then checks the changes automatically.

When Orbit holds back an edit, it stays on this device. A move and a replacement at its old path wait together. Granting access lets Git sync retry. To use the other version instead, open **Sync** and choose it for the file or the displayed batch. Orbit keeps a local copy first and stops if a version changed.

## Protect files and the top folders

Orbit checks files in both directions when syncing through Git. Any folder named `private` (regardless of capitalization), `私有`, or `私人` at any depth, as well as `Orbit-Ob/private` (and legacy `Orbit/private`), stays on this device. Orbit skips its contents even if Git already tracks them.

In **Sync and backup**, only a maintainer sees **Additional private folder**, which defaults to no additional private folders (resetting it to default does not pause uploads). Only maintainers can see and confirm the extra folder; other members’ own protection can only add names, never remove a team name. Team uploads pause while the additional private folder is unconfirmed, including when team choices conflict or an older protection file cannot be read, until a maintainer confirms a folder or chooses none; incoming changes still arrive. Personal and device settings can add more names, never remove protection set by another layer.

In Git sync on a computer, **Sort Git-ignored files** is on by default: during sync, Orbit moves stray Git-ignored files into the private folder (`Orbit-Ob/private` by default, or the configured extra private folder when it is also Git-ignored) under the same relative path, skipping open files, keys, and environment folders.

Under **Protection rules and signing** in team settings, a verified maintainer can configure **Protected paths**, **Restrict top-level folders to maintainers**, and the optional **Check protection before Git commits** hook. Only the single verified **Super administrator** can open **Hand over maintainers** to add or remove maintainers or **Transfer authority**.

Team members can [archive, delete and restore files](files.md) where the rules allow it. Orbit checks permission to remove a file for archiving or deletion and to create it where it will be restored. If Orbit cannot check the team’s rules, it stops before moving the files.

Git sync pauses deletions in either direction when the number of missing files exceeds the limit within ten minutes, or when a shared record disappears unexpectedly. Set **Mass-deletion limit** between 0 and 100 in **Sync and backup**; the lowest applicable limit wins. In the settings interface today, **Mass-deletion limit** saves only to your own account (**On all your devices**), not to the team layer. A person must [review the files](two-versions.md#when-many-files-are-gone-or-a-note-is-empty) and confirm the deletion or restore them. Agents cannot approve a batch.

If a synced change to team permissions, approved plugin builds or shared settings does not take effect, open **Team**, then **Advanced settings**. Orbit shows the name on the record and the item it could not verify. The previous verified value still applies. Check the device and its owner before making the change again. A verified Git roster takes precedence over a synced list.

## Show the rules in a note

Use an `orbit` code block with `access:` on the first line. Add `under: Finance` to limit the list to that folder. Choose a path to open its permissions. Private rules are omitted. An older `orbit-access` block still accepts the folder on its first line.

## What rules can't prevent

Orbit checks your current rights before it saves a change, including when you undo a change or choose a version after a conflict. Only a maintainer can change the team’s startup list. That role does not let you change someone else’s personal startup list, rename their saved board view, or take back their review decision. If one change is refused, Orbit saves none of the changes in that action.

When **Enforce folder edit rules** is on, arriving edits, deletions and moves against the commit-time rule are held on the **Sync** page instead of silently replacing local text. Authorship comes from the Orbit push attestation signed by that device or a verified SSH commit signature, never an unverified Git email address; an unknown author is shown as unknown and held where a rule names people. Someone who looks after the place (or a maintainer) can open the **Sync** page to compare both versions and take the change back or keep it in one step. A maintainer can also review the audit list of crossed commits on the **Sync** page; clearing reviewed entries removes only the list items.

Files that were already pushed to Git before being excluded remain in the remote repository until removed from the remote and its history. Stopping sync does not erase earlier copies.

If the path is protected against a member’s edits, the note opens read-only for that member in Obsidian, including its title and properties. Orbit cannot prevent someone with access to the files from changing them outside Obsidian or sending them with another Git program; it can only record and hold changes that it sees during Git sync.

Before replacing a file or merging incoming changes, Orbit keeps the previous version on this device for 30 days (up to 512 MiB or 20,000 versions); if that space is full, Orbit refuses to replace the file rather than overwriting it without a backup. These kept versions never sync; close the note and restore a kept version from its note history on this device when needed. To browse copies by path on this device, open **Maintenance** in Orbit settings and choose **Local file copies**.
