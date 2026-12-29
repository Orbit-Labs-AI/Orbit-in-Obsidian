# When two devices changed the same thing

English | [简体中文](two-versions.zh-CN.md)

> [!CAUTION]
> An agent drafted this page. A person has not checked it yet.

You changed the title on one computer and finished a paragraph on another. When Git brings the two copies together, you usually get both changes. If you wrote two different titles, the file waits for you.

## What is joined by itself

Orbit compares each copy with their common starting point. It can join changes in different passages, add items to the same numbered list and put the numbers in order again. In the properties at the top of a note, it compares each name separately. If you added a tag on each computer, both can stay.

## Choose between two versions

Run **Show the state of sync** from the command palette. Choose **Review 1 conflict** to see the file name, why the edits conflict and the two versions. If several conflicts are waiting, choose the file first.

When the versions have no names and only one matches the text on this device, Orbit marks it **On this device**. Choose **Use mine** to keep that text or **Use the other version** to replace it. If you want both passages and **Keep both** is available, choose it instead.

Orbit keeps replaced content on this device for 30 days. If the file changes while you decide, compare the versions again.

## When a picture, PDF or canvas was changed twice

On a canvas, Orbit can put together changes to different cards. If the changes conflict, the choice is for the whole canvas. The same goes for a picture or PDF changed in both places. To keep both files, save a separate copy first.

## When many files are gone, or a note is empty

If Git holds a batch of deletions, check where the files were deleted and open the list of paths. Choose **Restore the files** to bring them back or **Confirm the deletion** to let the deletion go through. If the batch includes a return to an earlier version, the choices are **Use the server's version** and **Send these changes**.

If Orbit says a file is empty and the server still has the text, choose **Use the other version** to get it back.
