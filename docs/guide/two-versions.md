# When two devices changed the same thing

English | [简体中文](two-versions.zh-CN.md)

You changed the title on one computer and finished a paragraph on another. When Git brings the two copies together, you usually get both changes. If you wrote two different titles, that passage waits for your choice.

## What is joined by itself

Orbit compares each copy with their common starting point. It can join changes in different passages, add items to the same numbered list and put the numbers in order again. In the properties at the top of a note, it compares each name separately. If you added a tag on each computer, both can stay.

## Choose between two versions

For conflicts from Git or Obsidian Sync, run **Review sync conflicts** from the command palette or the file or editor menu. You can also choose “Review 1 conflict” on the sync page to see the file name, why the edits conflict and the two versions. If several conflicts are waiting, choose the file first.

When a note, its properties or a canvas has a common base (up to 100 conflicts per file and 20 KiB per passage), Orbit joins the non-conflicting passages automatically, keeps the replaced file on this device for 30 days, and lets you decide each conflicting passage separately—pick one version or **Keep both**.

If neither version has an author or device name and only one matches the file, it appears first as **In the file now**. It may have come from either device. Read both versions, then choose **Keep what is in the file** or **Use the other version**.

When Orbit cannot join by passage (for example, no common base, too many or too large conflicts, or a binary file), it keeps separate copies of both versions so you can **Open side by side** and choose which version to keep, or **Keep both** for binary copies. If the file changes while you decide, look again before choosing.

Run **Show the state of sync** and check **Files for you to decide** for held files such as an emptied file, a local branch checkout or a file changed during installation. There, the file on this computer stays as you left it until you choose:

- **Send this version** sends the file from this computer.
- **Use the other version** brings in the file from the server. Orbit keeps the previous contents on this computer for 30 days.

## When a picture, PDF or canvas was changed twice

On a canvas with a common base, Orbit joins changes to different cards and can let you resolve conflicting cards individually; otherwise it falls back to whole-file copies. An idle open canvas merges the changes and keeps its undo history. If the canvas is being edited, dragged or saved, Orbit asks you to close it before applying changes.

For a picture or PDF, Orbit saves separate copies of both versions beside the file so you can use **Open side by side** or **Keep both** (other whole-file conflicts also save copies you can open side by side), and keeps replaced contents on this device for 30 days.

Even after the notice disappears, open **Maintenance** in Orbit settings on the same device. Beside **Local file copies**, choose **Browse**, then **Show copies**. Filter the current page by file or folder, or choose **Older copies**. Select a path to see the time, size and a plain-text preview when available. To put the complete copy back, save and close the note, choose **Restore**, check the path and time, then confirm with **Restore file**. Orbit keeps the current file first.

## When many files are gone, or a note is empty

If Git holds a batch of deletions, check where the files were deleted and open the list of paths. Choose **Restore the files** to bring them back or **Confirm the deletion** to let the deletion go through. If the batch includes a return to an earlier version, the choices are **Use the server's version** and **Send these changes**.

If Orbit says a file is empty and the server still has the text, choose **Use the other version** to get it back.

## When a change never arrives

If an item is waiting for an earlier change, let the other device finish syncing first. Only if it will never sync again, open the affected item, choose **Stop waiting** beside the warning and confirm. All devices will show later changes without the missing ones. The item stays marked incomplete.
