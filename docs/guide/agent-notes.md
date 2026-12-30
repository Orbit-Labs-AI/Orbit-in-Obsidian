# Review what an agent wrote

English | [简体中文](agent-notes.zh-CN.md)

Run **Open the inbox** and select a note under **To review**. Read the current version before approving it or asking for changes. Your decision stays with the note even if you rename it.

## Find what waits for your review

Open **Inbox** from the ribbon or command palette, including on your phone. A private note opens in a review dialog. After you open this version on this device, the row also offers **Approve** or **Approve again**. On a computer, run **Show notes to review in the panes** to browse the list by keyboard. If you see the list in a pane, run the command again to restore the file list. If it opens in a dialog, close the dialog when you finish.

An agent can list pending reviews or submit notes with a summary covering up to 20 related notes, tasks and decisions. It reports why it skipped a note. If you see **Your agent wants to show you this note for review**, choose **Open note**. This invitation and **Copy link** in the note or dialog work only for shared notes, not private or internal paths.

To submit a note yourself, choose **Submit for review** from the command palette or file menu. During **Needs review** or **Revised, ready for re-review**, resubmitting the same version and summary keeps the current round. You can’t resubmit an unchanged approved note.

## Approve it, or send it back

In Live Preview or Reading mode, use the review line above the note. It doesn’t change your Markdown. Look under **More** for other actions, or choose **Details** or **What changed** to open the dialog. Only you can decide, reopen or undo your decision.

- Choose **Approve**, or **Approve again** if you’re checking a change after approval. You can also run **Approve** from the command palette.
- Choose **Request changes**, fill in **What should change?** and press **Request changes** (Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux). You may leave the reason blank only if you’ve commented or replied on the note during this round.

The review line offers **Undo** until a later change prevents it. If you see **Another device also decided**, Orbit kept both decisions. The decision on the current version takes priority, otherwise the newer version wins. For the same version, a request for changes takes priority over approval.

## When it was changed afterwards

- After **Changes requested**, you or the agent can edit the note and choose **Mark revised** to start the next round. In the dialog, expand **Comments** for discussion since the review began and **History** for earlier rounds and decisions.
- Editing the body or a non-exempt property, even outside Obsidian, changes **Approved** to **Approved, changed since**. The note returns to the inbox 5 minutes after the last edit. Deleting it ends the approval.
- Changes only to **Review-exempt properties** don’t affect approval. The defaults are `Status`, `Reviewer`, `updated` and `modified`. The colored status line of an older Orbit doesn’t count either. Orbit hides that line without deleting it; text you write in its place stays visible and counts as an edit.

Use **What changed** to compare **The version you reviewed** or **The approved version** with **The version now**, even without Git. Orbit names the properties if only those changed. If a note is too long to compare or its text hasn’t synced yet, the dialog says so; the decision itself is kept.

To start a new round after approval, choose **Reopen** under **More** or run **Reopen review**. To stop a pending review, choose **Withdraw review** under **More**. You can give a reason. Choose **Withdraw review** again to confirm. Earlier rounds and answers stay in the history.
