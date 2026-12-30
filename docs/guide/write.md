# Write and rearrange

English | [简体中文](write.zh-CN.md)

Type `/` for formatting or paste a picture while writing. Orbit uses Obsidian’s editor for task descriptions, comments, reviews, questions for agents, memories, issues and forms in notes. Names, numbers, paths and searches use plain fields. If Live Preview is unavailable, Orbit explains why and opens a plain Markdown editor.

## Insert something with /

In a note or an Orbit text field, type `/` at the start of a line, after a space or after an opening bracket. Type a few letters, then press Enter to insert the match or tap a row. A space or Escape closes the menu.

Insert headings, lists, links, tables, code blocks, formulas, callouts, attachments and text formats. Only the note body also offers templates, citations, decisions and interactive blocks. Single-line fields such as titles and decision options offer only inline formatting and links. The menu stays closed in properties, code, math and Markdown comments, and immediately after `[[`.

In a field, the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux) lists only text commands that work there.

## Paste pictures and text

Paste or drop a picture into an Orbit field or dialog. Orbit saves it in the note’s attachment location and embeds it in the text. Pasted web text becomes Markdown. See [link cards](cards.md) for web addresses. Pasting an `@` name leaves it as text and sends no request.

## Write in a task or comment as in a note

Follow links, open tags and tick checkboxes directly in a title or description. To edit, click the text or focus it and press Enter. Leave the field to save. A single line can include links, mentions and formulas.

Use the form’s button, such as **Send** or **Save**. On a computer, Cmd+Enter (Ctrl+Enter on Windows and Linux) submits the field. In a note it sends [pending requests](ask-agent.md) in the current paragraph. You can queue them in the body, but not in a table cell or Canvas card.

- Enter saves or submits a single line. In a multi-line field it starts a new line and continues lists, tables and code blocks.
- Tab moves to the next control outside lists and code blocks. In a list it indents. To leave the list, press Control+Shift+M on macOS (Control+M on Windows and Linux), then Tab.
- Escape restores the saved text in a single line. It keeps an unsent comment or reply as a draft. In an existing multi-line field, such as a task description, it saves and exits unless a conflict, failed save or restored draft needs your attention.

These keys wait until you finish composing a word with an input method.

Orbit saves drafts as you type. Only confirmed saves survive a restart. If Orbit can’t save a draft, send it before closing Obsidian. When you return to a field, choose **Save** or **Throw away**.

Run **Open unsent drafts** to continue or delete a draft on this device. You can undo deletion. Agents can list drafts but must ask before deleting them. At 200 drafts, a successful new save replaces the oldest closed draft. Orbit removes dated, closed drafts after 90 days of use without a change.

## Move, split and reuse blocks

Select a passage and choose **Move to another note…** in the editor menu or **Move the selection to another note…** in the command palette. Search for a note or heading and press Enter. The last destination comes first. To create a note, type its title and choose the new note option. On a computer, you can also drag the selection handle in the note header onto a block in another open note.

Footnotes and link definitions move with the passage. If a reference can’t be updated, a link stays behind even if you normally leave nothing. A thread follows only if both notes are shared and all its passages move together. Tasks follow their checkboxes by ID or, without an ID, by unique position. Private threads and tasks stay put. Moving and undoing never post replies or wake agents.

Orbit copies the text first. If another editor changes the source before removal, check both notes: Orbit keeps the copy and leaves the changed source intact. Press **Undo** in the notice to reverse a move. Orbit restores the original before removing the copy.

Run **Split at headings…** and choose a heading level. Orbit checks all section names before creating a note for each section and updating links between them. To restore the original text, rejoin all unedited sections in order.

Choose **Join notes…** in the command palette or file menu. Put the destination first, then add the other notes in reading order. Fix unfinished Markdown such as unclosed code blocks first. Orbit keeps the destination’s properties, combines tags and other names, saves the result and checks each source before moving it to the trash. Undo restores the sources first. If a name is taken, both the new note and the combined text remain.

Select a passage and choose **Show in another note…** in the editor menu. A **Live embed** keeps a single original. Private originals can’t be edited from an embed. Orbit adds a block ID if needed. A **Dated copy** links back to the source, but editing it leaves the original untouched.

To edit the original, put the cursor in a standalone live embed and choose **Edit original…** from the editor menu. Check the source path and block ID above the text before you press **Save original**. Orbit checks the original’s identity and both notes for changes. If it detects a change or you can’t edit the source, the dialog keeps your words so you can copy them. Saving unchanged text creates no undo step.

## Show a task, decision or message in the text

Paste an item’s address to insert its title. Use the toolbar or item menu to choose a format available at that position:

- A link shows the current title and state of a task, decision, thread or other item.
- For a card, put the link on its own line and add a quoted title, as in `[Title](obsidian://orbit?task=… "card")`. The card adds a summary and the next action. The button has the same permissions and undo options as the item itself.
- A task or decision on its own line can become a live block. Tick the task or answer the question there. The note keeps the title and ID. [Messages use their own block](messages.md#show-messages-in-a-note).

Opening the note doesn’t rewrite a saved title after an item is renamed. You, an agent or a [note check](check-note.md) can request an update.

## When the note changes while you write

If another device or program changes a field as you type, Orbit merges edits to different parts. If they overlap, it shows the other version below the field after you finish composing the current word. Choose **Keep mine** or **Take theirs**, then save or send. For conflicting files, see [two versions](two-versions.md).
