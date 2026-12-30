# Comment on a note

English | [简体中文](comment.zh-CN.md)

A comment lets you write beside a note without changing its text. You can attach comments to specific passages or to the whole note, and revisit every thread through one command.

## Write a comment

Use a comment when you want to record a question or thought alongside a note while leaving the note untouched.

1. Select one or more passages in the editor or Reading view, or select nothing for the whole note.
2. Run **Comment on the selection or the note** (its first shortcut is Cmd+Shift+M on macOS, Ctrl+Shift+M on Windows and Linux).
3. Type inside **Write a comment** (Markdown works, and Enter starts a new line), then press **Comment** or Cmd+Enter (Ctrl+Enter on Windows and Linux). Typing alone posts nothing.

To comment on a whole paragraph, list item, table, formula, picture or section, run **Choose a block and comment on it** (first shortcut Cmd+Shift+K on macOS, Ctrl+Shift+K on Windows and Linux). A frame shows what is chosen. The up and down arrows go to another block, the left arrow takes what stands around it, such as the list or the section, the right arrow what is inside, and Shift with an arrow adds the next one. Enter opens the box, Esc leaves. Click or tap a block to select it. On a phone, tap its name above the note for **Outer block**, **Inner block** or **Add the next block**. On a wide screen these actions sit beside the name. In the editor, both ways to comment also stand in the menu of a right click or a long press.

To attach another passage from the same note, press **Add another passage** (below the reply box in an open thread; on a phone, open **More**), select the words in the note, and press **It's this one**. On an open thread, pick **Add it to this thread** or **Start another thread**. To drop one passage from a multi-passage draft, press **Take this passage out**.

If Orbit can't place a selection inside the note, press **Comment on the whole note** or select again in the editor. On a private note, comments are kept with your private notes and cover the whole note. Pressing **Comment** twice or retrying after an interruption never creates a second copy, and typing an `@` name alone sends no request.

## Find your comments again

Run **Show comments in the sidebar**, or choose it from the menu of a note. The list stands beside the note, follows you from note to note, and is the right drawer on a phone. Mentions show the same names here, on folded cards in the margin and in the open thread.

Threads that are not resolved stand there in the order of the text, each with its first words, the passage it points at, who wrote last and when, and what was said last. Use the counts above the list to switch between **Open**, **Not sent yet**, **Resolved** and **Deleted**. Only groups with entries appear. Press a thread to read and answer it there: the note moves to its passage while the keyboard stays in the list. Each comment shows its author (**Me** until you set a name in [Settings](settings.md)) and time. Press any passage at the top of a thread to go to that spot in the note, and **All threads** beside it, or Escape, to return to the list. A thread that you leave open is open again when you come back to its note, with the reply you had begun. Renaming a note keeps its threads attached.

To find a comment, press `/` and type a word from the comments, the passage or the name of the note. **More** also narrows the list to **Resolved**, **Mine**, **With agents** or **Passage not found**. One line below the title says what is in effect, and **Clear the filter** lifts it. **Everywhere** lists the threads of all notes and items below their names, those with the latest comment first; the threads of a deleted note can still be read there. When nothing fits, the list says which choice hides how many threads.

If Orbit cannot tell which note this is yet, the sidebar says so. If a former device is waiting for confirmation, choose **Show the devices** to review it under **Identity and devices**. When Orbit can identify the note again, its comments reappear without reopening the sidebar.

While the sidebar is closed, a mark in the note or a link opens its thread in a window, and **Comment on the selection or the note** shows the same list there.

## Answer, change and react

Reply inside a thread when you want follow-up thoughts to stay beside the original comment in time order.

When a thread points to several passages, press the passage count beside the comment count to see them. In an item, the **Comments** tab shows the count. In the note margin, choose **More** and **Show resolved threads too** to include resolved threads. Remove **With resolved** to hide them again.

Open the thread and type in **Write a reply**. The underline changes color when the box has focus. When the draft is ready to send, the **Reply** button fills with color. Press it to send. If the thread was resolved, the button reads **Reply and reopen**, and sending opens the thread again.

In a comment dialog on a phone, the keyboard opens with the end of the last comment above the reply box. Scroll up to read earlier comments. Tap the shortened title to see the full title, or scroll to the end for **Resolve** and **More**.

Open the menu on your own comment and choose **Edit**. On a phone, press and hold the comment. With a keyboard, focus the comment and press Shift+F10. **Save** replaces the text. If someone changed the same words, compare the two versions before saving. Press **Edited** to read earlier versions.

**Cancel** keeps unfinished changes on this device. In the same menu, choose **Resume editing** or **Discard edit**. If you discard a draft by mistake, press **Undo** in the message that appears.

Press **Like** or **Dislike** below a comment. Press the same button again to remove your reaction, or the other button to switch. In a shared thread, **Who reacted** lists the names behind the counts. In a personal workspace, only your own choice appears, without numbers.

## Resolve, reopen or delete

Leave a thread open while a question is still active. Press **Resolve** below the reply box once it is settled: the thread moves under **Resolved**, keeps all its replies, and reopens if a reply arrives. Delete only when you want to hide a comment or thread across all devices; its words stay in the log. Erasing a comment for good also erases the passage of the note that it quoted once nothing else points at it, together with this device's cached inbox excerpt; a passage another item still points at, or a shared one you may not erase, stays.

- To continue a resolved thread, open it and press **Reopen**, or send a reply. If an unseen reply arrived from another device before you pressed **Resolve**, Orbit keeps the thread open; press **Resolve it anyway** if it is still settled.
- Choose **Delete comment** on a comment to leave its replies below **Comment deleted**. To delete the entire thread, choose **Delete thread** below the reply box. If the action is hidden, open **More**, or **More** on a phone.
- The message after deleting offers **Undo**. Later, choose **Deleted** in the note's comment window and press **Restore**, or open the deleted thread and press **Restore thread**. If a new reply arrives on a deleted thread, it reappears on its own.

## What you haven't sent yet

Unsent words stay on this device so you can close the window, switch notes, or restart Obsidian without losing what you started.

Drafts for the whole note and for threads return in the same input box. Passage drafts are listed under **Not sent yet**. Nothing appears in a thread until you press **Comment** or **Reply**, and closing an empty passage draft releases the unused selection.

## When the passage changes

When a note is edited, Orbit keeps the words you originally commented on and reports each passage's state on its own. Where two places could match, it refuses to guess.

An unchanged passage stays silent. When the text shifts, the thread marks **Passage changed**, **Same words, but the paragraph around them changed**, **These words are gone, their paragraph is still here**, or **Not found again so far**, and names how many places could match when several are alike.

Press what the thread says to read the words as they were above the words of now, with every change marked, so that a removed "not" isn’t missed. Where several places are possible, each stands there with its heading, and **It's this one** takes it. If two people chose different passages, both choices are shown with their names until one is taken. For a passage that wasn’t found, Orbit goes through the earlier versions it can read and says when it was last there, or that there is no history to check. Once another passage was chosen, the thread names who chose it, and **Go back to the original** returns to the first one.

To repoint one passage within the same note, press **Choose the passage again**, select the new words, and press **It's this one**. Other passages in the same thread stay where they were.
