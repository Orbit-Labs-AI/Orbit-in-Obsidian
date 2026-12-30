# Check a note

English | [简体中文](check-note.zh-CN.md)

If the rest of a note suddenly looks like code, the code block may be missing its closing line. A check points you to the opening line without changing the note.

## See what is broken

Open the note and choose **Check this note** in the command palette. Under **Broken** you might find an unfinished code block or a link to a heading that no longer exists. **Suggestions** includes things like a missing picture description. Open a finding to go to the passage.

With **Mark problems in notes** on under **Writing and export**, press an underlined passage to see what is wrong. Underlines mark problems in **Broken**; suggestions appear only in the list.

## Repair it, or leave it

Read the proposed repair before you choose it. If a code block runs into ordinary text after a blank line, choose **Close before the next paragraph**. **Close at the end** is then under **More**. If there’s no paragraph break, only **Close at the end** is offered. The message after a repair offers **Undo**.

**More** beside a finding lists other repairs for it. If the same rule found at least two places in this note and their first repair edits the text directly, **More** also offers **Fix all {n} of this kind**. It applies the first repair to all of them in one step, even where another would fit better. When in doubt, go through them one by one. The result message offers **Undo**.

Choose **Stop showing** to silence that rule for those exact words on this device, wherever they recur. To see them again, open **Rules** and press **Show again** under **Findings set aside**. There you can also switch rules on or off. Orbit always checks for merge conflicts.

## Check a folder or the whole vault

Open a note’s or folder’s menu and choose **Check for problems** (under **Orbit** if the menu groups actions); a folder check includes its subfolders. To check all the notes Orbit can read in the vault, choose **Check the whole vault** in the command palette. Excluded folders, archived and hidden notes, and notes you cannot read are skipped. Results list **Notes with findings**; open one to see its findings. You can **Stop** a check or **Check again** after making changes.
