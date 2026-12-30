# Comment on a note

English | [简体中文](comment.zh-CN.md)

You can comment without editing the note, even if you don’t have permission to change it. Comments are unavailable in excluded folders, on archived notes and while Orbit can’t determine whether a note is private.

## Write a comment

In the editor or Reading view, select one or more passages, or none for the whole note. Run **Comment on the selection or the note** (by default, Cmd+Shift+M on macOS or Ctrl+Shift+M on Windows and Linux). On a phone, press and hold the words, then tap **Comment** near the bottom of the screen.

Type in **Write a comment**. Markdown works and Enter starts a new line. Press **Comment** or Cmd+Enter (Ctrl+Enter on Windows and Linux) to post. Typing an `@` name alone sends no request. Pressing twice or retrying after an interruption won’t post a duplicate.

To select a paragraph, list item, table, formula, picture or section, run **Choose a block and comment on it** (Cmd+Shift+K on macOS, Ctrl+Shift+K on Windows and Linux by default). In the editor, right-click or press and hold for either comment command.

- Click or tap a block to frame it. On a phone, tap the block name above the note for **Outer block**, **Inner block** or **Add the next block**. On wider screens these controls sit beside the name.
- Use Up or Down to switch blocks, Left to select the enclosing list or section and Right to select a block inside. Hold Shift with Up or Down to extend the selection. Enter opens the comment box; Escape exits.

To add a passage from the same note, press **Add another passage**, select the words and press **It's this one**. In a thread, look below the reply box (on a phone, open **More**), then choose **Add it to this thread** or **Start another thread**. To remove one passage from a draft with several, press **Take this passage out**.

If Orbit can’t locate your selection, select it again in the editor or press **Comment on the whole note**. Comments on private notes cover the whole note. In a personal workspace they stay with your private notes. In a shared workspace private comments stay on this device only.

## Find your comments again

To keep margin comments open when idle on this device, go to **Writing and export**, open **Advanced settings** and turn off **Auto-collapse margin comments**. The button in the margin folds comments only temporarily.

Run **Show comments in the sidebar** from the command palette or note menu. The sidebar follows the current note. On a phone it opens on the right. Mentions show the same names here, on folded cards in the margin and in the open thread. A folded card shows the time of the opening comment at the top and the reply count below the text.

Whole-note threads come first, then passages in reading order, then passages Orbit couldn’t find. Each row shows the opening words, the passage, the latest comment, its author and time. Switch lists with the counts for **Open**, **Not sent yet**, **Resolved** and **Deleted**. Empty groups stay hidden, as does the switcher if only open threads are listed.

Open a thread to read or reply. The note scrolls to the passage. If a reply arrives below what you can see, press **Jump to latest** to read it. Each comment shows its time and author (**Me** until you set a name in [settings](settings.md)). Press any passage at the top to go to it. Press **All threads** or Escape to return. When you revisit a note, its open thread and unfinished reply return. Renaming the note preserves its threads.

A mark or link opens the thread in the sidebar if visible, otherwise in the margin if available. If neither can show it, Orbit opens a dialog. **Comment on the selection or the note** also shows the thread list there.

Press `/` to search comments, passages and note names. Under **More**, filter by status, **Mine**, **With agents** or **Passage not found**. When filters are on, a chip above the list shows the active conditions; removing it clears them. When no thread fits, the list says which condition hides how many threads, with a **Clear the filter** button to reset them all.

Switch from **This note** to **Everywhere** to group threads by note or item. The group with the most recent comment comes first. Threads within the current note keep their reading order. You can still read threads from deleted notes here.

If Orbit cannot tell which note this is yet, the sidebar says so. If a former device is waiting for confirmation, choose **Show the devices** to review it under **Identity and devices**. When Orbit can identify the note again, its comments reappear without reopening the sidebar.

## Answer, change and react

Open the thread and type in **Write a reply**. When you focus the reply box, its border changes to the focus color. When **Reply** fills with color, press it to post in time order. For a resolved thread the button reads **Reply and reopen**.

For a task, project, decision or review, open **Comments** beside the count. In a thread, press the passage count beside the comment count to see all passages. In the note margin, choose **More**, then **Show resolved threads too**. Remove **With resolved** to hide them again.

In a comment’s menu, choose **Copy as Markdown**. If you can share the comment and create tasks, **Make a task of it** starts a [new task](tasks.md).

In a comment dialog on a phone, the keyboard opens with the end of the last comment above the reply box. Scroll up to read earlier comments. Tap the shortened title to see the full title, or scroll to the end for **Resolve** and **More**.

Open the menu on your own comment and choose **Edit**. On a phone, press and hold the comment. With a keyboard, focus the comment and press Shift+F10. **Save** replaces the text. If someone changed the same words, compare the two versions before saving. Press **Edited** to read earlier versions.

**Cancel** keeps unfinished changes on this device. In the same menu, choose **Resume editing** or **Discard edit**. If you discard a draft by mistake, press **Undo** in the message that appears.

Press **Like** or **Dislike** below a comment. Press the same button again to remove your reaction, or the other button to switch. In a shared thread, **Who reacted** lists the names behind the counts. In a personal workspace, only your own choice appears, without numbers.

## Resolve, reopen or delete

When the question is settled, press **Resolve** below the reply box. The thread moves to **Resolved** with all its replies. Press **Reopen** or reply to open it again. If another device sent a reply you haven’t seen yet, the thread stays open. Press **Resolve it anyway** only if that reply doesn’t change the answer.

- **Delete comment** hides the comment on all devices. Replies remain under **Comment deleted**. To hide everything, press **Delete thread** below the reply box. If a control is hidden, open **More**.
- Press **Undo** in the notice, or later open **Deleted** and press **Restore**. Inside a deleted thread, press **Restore thread**. A new reply brings the thread back automatically.

**Delete** only hides a comment or thread across devices; its words stay in the log and can be restored. To remove them permanently from Orbit’s own logs and this device’s caches, use Erase for good… on the item’s menu and confirm it yourself (agents cannot). This cannot be undone, and Orbit’s preview lists what it cannot reach (other devices until they sync, Git or Obsidian Sync history, external backups). It also removes the stored passage record of an erased comment once no other comment, thread, task or link uses it — your note’s text is never changed — and scrubs this device’s cached inbox views. See [erasure limits](../reference/store.md).

## What you haven't sent yet

[Saved drafts](write.md#write-in-a-task-or-comment-as-in-a-note) stay on this device across note changes and restarts. Whole-note comments and replies return to their fields. Find passage drafts under **Not sent yet**. Closing an empty passage draft releases its selection. Only **Comment** or **Reply** publishes your words.

## When the passage changes

Orbit keeps each original passage and reports changes separately. Unchanged passages need no action. Press **Passage changed**, **Same words, but the paragraph around them changed**, **These words are gone, their paragraph is still here** or **Not found again so far** to compare the original with the current text. Differences are marked.

If several places match, Orbit lists the count and headings rather than guessing. Choose **It's this one** beside the right passage. If two people chose differently, both names and choices remain visible until one is selected. If no passage matches, Orbit checks available versions and reports the last match or that no history is available.

To point to a different passage in the same note, press **Choose the passage again**, select the words and press **It's this one**. Other passages stay attached. The thread names who changed the selection. **Go back to the original** restores the first passage.
