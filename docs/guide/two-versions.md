# When two devices changed the same thing

English | [简体中文](two-versions.zh-CN.md)

You changed the title on one computer and finished a paragraph on another. When Git brings the two copies together, you usually get both changes. If you wrote two different titles, that passage waits for your choice.

## What is joined by itself

Orbit compares each copy with their common starting point. It can join changes in different passages, add items to the same numbered list and put the numbers in order again. In the properties at the top of a note, it compares each name separately. If you added a tag on each computer, both can stay.

## Choose between two versions

For conflicts from Git or Obsidian Sync, run **Review sync conflicts** from the command palette or the file or editor menu. You can also choose “Review 1 conflict” on the sync page to see the file name, why the edits conflict and the two versions. If several conflicts are waiting, choose the file first.

If a note, its properties or a canvas has a common starting point, Orbit joins the passages that don’t conflict. For each passage that does, pick one version or **Keep both**. The replaced file stays on this device for 30 days.

If neither version has an author or device name and only one matches the file, it appears first as **In the file now**. It may have come from either device. Read both versions, then choose **Keep what is in the file** or **Use the other version**.

If Orbit cannot join by passage, it keeps a separate copy of each version. This happens without a common starting point, with too many or too large conflicts, and with binary files. Use **Open side by side** and choose which version to keep, or **Keep both** for binary copies. If the file changes while you decide, look again before choosing.

Git sync also holds back some files until you decide, such as an emptied file, a file from a local branch checkout or one that changed during installation. Run **Show the state of sync** and check **Files for you to decide**. The file on this computer stays as you left it until you choose:

- **Send this version** sends the file from this computer.
- **Use the other version** brings in the file from the server. Orbit keeps the previous contents on this computer for 30 days.

## When a picture, PDF or canvas was changed twice

On a canvas with a common starting point, Orbit joins changes to different cards and lets you settle conflicting cards one by one. Otherwise it keeps a copy of each version. An open canvas that is idle takes in the changes and keeps its undo history. If it is being edited, dragged or saved, Orbit asks you to close it first.

For a picture or PDF, Orbit saves a copy of each version beside the file. Use **Open side by side** or **Keep both**. Other files that can only be kept whole work the same way. Replaced contents stay on this device for 30 days.

To get a replaced file back later, open **Maintenance** in Orbit settings on the same device. Beside **Local file copies**, choose **Browse**, then **Show copies**. Filter the current page by file or folder, or choose **Older copies**. Select a path to see the time, size and a plain-text preview when available.

To put the complete copy back, save and close the note, choose **Restore**, check the path and time, then confirm with **Restore file**. Orbit keeps the current file first.

## When many files are gone, or a note is empty

If Git holds a batch of deletions, check where the files were deleted and open the list of paths. Choose **Restore the files** to bring them back or **Confirm the deletion** to let the deletion go through. If the batch includes a return to an earlier version, the choices are **Use the server's version** and **Send these changes**.

If Orbit says a file is empty and the server still has the text, choose **Use the other version** to get it back.

## When a change never arrives

If an item is waiting for an earlier change, let the other device finish syncing first. Only if it will never sync again, open the affected item, choose **Stop waiting** beside the warning and confirm. All devices will show later changes without the missing ones. The item stays marked incomplete.
