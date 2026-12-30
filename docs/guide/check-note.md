# Check a note

English | [简体中文](check-note.zh-CN.md)

If the rest of a note suddenly looks like code, the code block may be missing its closing line. A check points you to the opening line without changing the note.

## See what is broken

Open the note and choose **Check this note** in the command palette. Under **Broken** you might find an unfinished code block or a link to a heading that no longer exists. **Suggestions** includes things like a missing picture description. Open a finding to go to the passage.

With **Mark problems in notes** on under **Writing and export**, press an underlined passage to see what is wrong. Underlines mark problems in **Broken**; suggestions appear only in the list.

## Mend it, or leave it so

Read the proposed repair before you choose it. On an unclosed block the buttons say Close before the next paragraph and Close at the end. If ordinary text follows the code after a blank line, choose Close before the next paragraph rather than Close at the end. The message after a repair offers **Undo**.

On a finding’s row, **More** lists any alternative repairs for that one finding first. If at least two findings of the same rule in this note have a direct-edit first fix, **More** also shows **Fix all {n} of this kind**: Orbit applies that first edit to all of them in one batch, even if some places needed a different fix. Check the list or fix them one by one when in doubt. The result message offers **Undo**.

Choose **Stop showing** to silence that rule for those exact words on this device, wherever they recur. To see them again, open **Rules** (popover **Check rules**) and under **Findings set aside** press **Show again**; you can also switch rules on or off above. Orbit always checks for merge conflicts.

## Check a folder or the whole vault

Open a note’s or folder’s menu and choose **Check for problems**; a folder check includes its subfolders. To check all the notes Orbit can read in the vault, choose **Check the whole vault** in the command palette. Excluded folders, archived and hidden notes, and notes you cannot read are skipped. Results list **Notes with findings**; open one to see its findings. You can **Stop** a check or **Check again** after making changes.
