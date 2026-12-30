# Review what an agent wrote

English | [简体中文](agent-notes.zh-CN.md)

A review records whether one version of a note is good as it stands or needs changes. Orbit ties the record to the note itself, so renaming the note keeps its review attached, and keeps the reviewed text so later edits show up without Git.

## Find what waits for your review

Use **Inbox** to see notes waiting for you after an agent writes or when you want to clear your queue. Agents can submit a note with a short summary, list open reviews, and ask Orbit to offer you a note.

- Open **Inbox** from the ribbon or run **Open the inbox** in the command palette. Waiting notes appear under **To review** (edited approved notes appear 5 minutes after the edit). Select an entry to open the note (or its dialog if the note is private). Once you have opened that exact version on this device, **Approve** (or **Approve again**) also appears on the row.
- To submit a note yourself, open it and run **Submit for review** from the command palette or the note's file menu. Submitting the same version with the same summary while it is **Needs review** or **Revised, ready for re-review** keeps the current round. An unchanged **Approved** note cannot be submitted again; start a new round with **Reopen**.
- When an agent asks to show you a note, Orbit shows **Your agent wants to show you this note for review** with **Open note**. Private notes and internal paths are refused.

## Approve it, or send it back

Read the note first, then answer from the single line above it (in Live Preview or Reading mode, without editing your Markdown) or from its dialog. Only a personal press counts: agents cannot approve, request changes, reopen, or undo your decision. Pressing an action on the line offers **Undo** while nothing newer has changed.

1. To approve the version on screen, press **Approve** on the line above the note when it first waits, or open **More** and press **Approve** (on a revision) or **Approve again** (after editing an approved note). You can also press **Approve** or **Approve again** inside the dialog (opened via **What changed** or **Details**), or run **Approve** from the command palette. Orbit saves the note text from that moment.
2. To request edits with a reason, open **More** on the line above the note and press **Request changes**, write what must change under **What should change?**, and press **Request changes** (Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux). You can do the same inside the dialog: press **Request changes** (or open **All actions** if changes were already requested), fill in **What should change?**, and submit. A blank reason is refused unless you have written a comment or reply on the note since this round began.

If you decide on two devices at the same time, both answers stay on record. The answer for the newer version holds, and **Another device also decided** appears on the line above the note. On the exact same version, **Request changes** holds over **Approve**.

## When it was changed afterwards

Each review tracks rounds through **Needs review**, **Changes requested**, **Revised, ready for re-review**, **Approved**, and **Approved, changed since**. The line above the note, the dialog, and **Inbox** reflect the same state; folded sections inside the dialog hold **Comments** written since the review began and **History** by round.

- After you or your agent edits a note marked **Changes requested**, press **Mark revised** on the line above the note or inside its dialog (an agent can mark it revised too) to start the next round.
- When a note is **Approved, changed since**, or waits again after an earlier answer, press **What changed** on the line above the note to compare **The version you reviewed** (or **The approved version**) with **The version now**, then approve or request changes. If only properties changed, a sentence above the comparison names them. **Inbox** omits the quick approval button on any version you have not yet opened on this device so you inspect the note first.
- Editing the note text or its properties (including edits outside Obsidian) turns **Approved** into **Approved, changed since**, and deleting the note ends the approval. Line endings, the byte order mark, and the coloured line left by earlier builds of Orbit do not end an approval; Orbit hides that old line where its own line stands (without removing it from the file), while words written in its place stay visible and count as a change.
- To start a new round on an **Approved** or **Approved, changed since** note, open **More** on the line above the note (or **All actions** inside its dialog) and press **Reopen**, or run **Reopen review** from the command palette.
- To stop waiting for review, open **More** on the line above the note (or **All actions** inside its dialog) and press **Withdraw review**. Earlier answers and rounds stay, and **Undo** on the line takes the withdrawal back while nothing newer has changed.
