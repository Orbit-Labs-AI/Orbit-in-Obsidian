# Say who may change what

English | [简体中文](lead-rules.zh-CN.md)

Use folder rules to say who may edit a note. To keep a path protected even when folder rules only give reminders, add it to **Protected paths** in team settings.

## Say who looks after a folder

Open **Who can edit…** from a folder or note menu. A maintainer can name the people in charge, describe their responsibilities and choose who else can edit. Hover over a path or focus it to see the people and responsibilities inherited from a folder above it.

With **Enforce folder edit rules** off, the notice is a reminder. With it on, a restricted note opens read-only, and arriving Git changes from someone who was not allowed to edit at that time are held on every device without overwriting local text. **Ask to edit** creates a task for the person in charge, or for a maintainer when none is named. A lock still prevents edits even when the team only uses reminders.

When the team enforces edit rules, changes that arrive just after a restart wait until Orbit can verify the rules. Orbit then checks the changes automatically.

When Orbit holds back an edit, it stays on this device. A move and a replacement at its old path wait together. Granting access lets Git sync retry. To use the other version instead, open **Sync** and choose it for the file or the displayed batch. Orbit keeps a local copy first and stops if a version changed.

## Protect files and the top folders

Orbit checks files in both directions when syncing through Git. Any folder named `private` (regardless of capitalization), `私有`, or `私人` at any depth, as well as `Orbit-Ob/private` (and legacy `Orbit/private`), stays on this device. Orbit skips its contents even if Git already tracks them.

In **Sync and backup**, expand **Advanced settings** and find **Protection**. A maintainer can set an **Additional private folder** for the whole team. The default is none. Other members can add folder names for themselves, but never remove one that the team set. While the team’s choice is unconfirmed, for example because choices conflict or an older protection file cannot be read, team uploads pause until a maintainer confirms a folder or chooses none. Incoming changes still arrive. Resetting the setting to its default does not pause uploads.

During Git sync on a computer, **Sort Git-ignored files** is on by default. It moves stray Git-ignored files into the private folder under the same relative path. This is `Orbit-Ob/private`, or the additional private folder if Git ignores that too. Open files, keys and environment folders stay where they are.

In **Team**, find **Protected paths**. A verified maintainer can press **Edit rules** on that row to enter paths, turn on **Restrict top-level folders to maintainers** or enable the **Check protection before Git commits** hook. Only the single verified **Super administrator** can open **Hand over maintainers** to add or remove maintainers or **Transfer authority**.

Team members can [archive, delete and restore files](files.md) where the rules allow it. Orbit checks permission to remove a file for archiving or deletion and to create it where it will be restored. If Orbit cannot check the team’s rules, it stops before moving the files.

Git sync pauses deletions in either direction when the number of missing files exceeds the limit within ten minutes, or when a shared record disappears unexpectedly. Under **Protection**, set **Mass-deletion limit** between 0 and 100. The lowest applicable limit wins. Editing the number changes the limit on your own devices, not the team’s limit. A person must [review the files](two-versions.md#when-many-files-are-gone-or-a-note-is-empty) and confirm the deletion or restore them. Agents cannot approve a batch.

If a synced change to team permissions, approved plugin builds or shared settings does not take effect, open **Team**, then **Advanced settings**. Orbit shows the name on the record and the item it could not verify. The previous verified value still applies. Check the device and its owner before making the change again. If **Team** says it is waiting for the maintainer list, let the team’s records finish syncing. If it identifies an earlier team, ask one of that team’s maintainers to import the list.

## Show the rules in a note

Use an `orbit` code block with `access:` on the first line. Add `under: Finance` to limit the list to that folder. Choose a path to open its permissions. Private rules are omitted. An older `orbit-access` block still accepts the folder on its first line.

## What rules can't prevent

Orbit cannot prevent someone with access to the files from changing them outside Obsidian or sending them with another Git program. It can only record and hold changes that it sees during Git sync. In Obsidian, a note on a protected path opens read-only for members who may not edit it, including its title and properties.

When **Enforce folder edit rules** is on, arriving edits, deletions and moves that broke the rule of their time are held on the **Sync** page and don’t replace local text. Someone who looks after the place, or a maintainer, can compare both versions there and take the change back or keep it. If the record of the rules for a change is missing or can’t be read, the change waits there too and the page says so. A maintainer can also review the list of changes that crossed the rules; clearing it removes only the list entries.

Orbit recognizes an author by the signature of the sending device or by a verified SSH commit signature, never by a Git email address. An unknown author is shown as unknown, and the change is held where a rule names people.

Orbit checks your current rights before it saves a change, including when you undo a change or choose a version after a conflict. If one change is refused, Orbit saves none of the changes in that action. Only a maintainer can change the team’s startup list. That role does not let you change someone else’s personal startup list, rename their saved board view, or take back their review decision.

Files that were already pushed to Git before being excluded remain in the remote repository until removed from the remote and its history. Stopping sync does not erase earlier copies.

Before replacing a file or merging incoming changes, Orbit keeps the previous version on this device for 30 days. If the space for these versions is full, Orbit refuses to replace the file. Kept versions never sync. To restore one, close the note and open its history on this device. To browse copies by path, open **Maintenance** in Orbit settings and press **Browse** beside **Local file copies**.
