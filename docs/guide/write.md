# Write and rearrange

English | [简体中文](write.zh-CN.md)

Type `/` for formatting or paste a picture while writing. This works in notes and in Orbit’s own text fields for task descriptions, comments, reviews, questions for agents, memories, issues and forms, which use Obsidian’s editor. Names, numbers, paths and searches use plain fields. If Live Preview is unavailable, Orbit explains why and opens a plain Markdown editor.

## Insert something with /

In a note or an Orbit text field, type `/` at the start of a line, after a space or after an opening bracket. Type a few letters, then press Enter to insert the match or tap a row. A space or Escape closes the menu.

Insert headings, lists, links, tables, code blocks, formulas, callouts, attachments and text formats. Only the note body also offers templates, citations, decisions and interactive blocks. Single-line fields such as titles and decision options offer only inline formatting and links. The menu stays closed in properties, code, math and Markdown comments, and immediately after `[[`.

In a field, the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux) lists only text commands that work there.

## Paste pictures and text

Paste or drop a picture into an Orbit field or dialog. Orbit saves it in the note’s attachment location and embeds it in the text. Pasted web text becomes Markdown. See [link cards](cards.md) for web addresses. Pasting an `@` name leaves it as text and sends no request.

## Write in a task or comment as in a note

Links, tags and checkboxes in a title or description work directly. To edit, click the text or focus it and press Enter. Leave the field to save. A single line can include links, mentions and formulas.

Use the form’s button, such as **Send** or **Save**. On a computer, Cmd+Enter (Ctrl+Enter on Windows and Linux) submits the field. In a note, the same keys send the [pending requests](ask-agent.md) of the current paragraph. Requests can wait in the note body, but not in a table cell or Canvas card.

- Enter saves or submits a single line. In a multi-line field it starts a new line and continues lists, tables and code blocks.
- Tab moves to the next control outside lists and code blocks. In a list it indents. To leave the list, press Control+Shift+M on macOS (Control+M on Windows and Linux), then Tab.
- Escape restores the saved text in a single line. It keeps an unsent comment or reply as a draft. In an existing multi-line field, such as a task description, it saves and exits unless a conflict, failed save or restored draft needs your attention.

These keys wait until you finish composing a word with an input method.

Orbit saves a draft as you type, and you find it again after a restart. If Orbit reports that it can’t save a draft, send the text before closing Obsidian. When you return to a field with a draft, choose **Save** or **Throw away**.

Run **Open unsent drafts** to continue or delete a draft on this device. You can undo deletion. Agents can list drafts but must ask before deleting them. At most 200 drafts are kept; after that, each newly saved one replaces the oldest closed draft. A closed draft with a date is removed after 90 days of use without a change.

## Move, split and reuse blocks

Select a passage and choose **Move to another note…** in the editor menu or **Move the selection to another note…** in the command palette. When the editor menu groups actions, open **Orbit** to find the commands in this section. Search for a note or heading and press Enter. The last destination comes first. To create a note, type its title and choose the new note option. On a computer, you can also drag the selection handle in the note header onto a block in another open note.

Footnotes and link definitions move with the passage. Tasks follow their checkboxes; one without an ID follows only if its position is unambiguous. A thread follows only if both notes are shared and all its passages move together. Private threads and tasks stay put. If a reference can’t be updated, a link stays behind even if you normally leave nothing. Moving and undoing never post replies or wake agents.

Orbit copies the text before it removes the original. If the source is changed in between, check both notes: the copy stays and the changed source is left intact. Press **Undo** in the notice to reverse a move. Orbit restores the original before removing the copy.

Run **Split at headings…** and choose a heading level. Orbit checks all section names before creating a note for each section and updating links between them. To restore the original text, rejoin all unedited sections in order.

To join notes, first fix unfinished Markdown such as unclosed code blocks. Then choose **Join notes…** in the command palette or file menu, put the destination first and add the other notes in reading order. Orbit keeps the destination’s properties, combines tags and other names, saves the result and checks each source before moving it to the trash. Undo restores the sources first. If a name is taken, both the new note and the combined text remain.

Select a passage and choose **Show in another note…** in the editor menu. A **Live embed** keeps a single original. Private originals can’t be edited from an embed. Orbit adds a block ID if needed. A **Dated copy** links back to the source, but editing it leaves the original untouched.

To edit the original, put the cursor in a standalone live embed and choose **Edit original…** from the editor menu. Check the source path and block ID above the text before you press **Save original**. If either note has changed or you can’t edit the source, nothing is saved, and the dialog keeps your words so you can copy them.

## Show a task, decision or message in the text

Paste an item’s address to insert its title. Use the toolbar or item menu to choose a format available at that position:

- A link shows the current title and state of a task, decision, thread or other item.
- For a card, put the link on its own line and add a quoted title, as in `[Title](obsidian://orbit?task=… "card")`. The card adds a summary and the next action. The button has the same permissions and undo options as the item itself.
- A task or decision on its own line can become a live block. Complete the task or answer the question there. The note keeps the title and ID. [Messages use their own block](messages.md#show-messages-in-a-note).

Opening the note doesn’t rewrite a saved title after an item is renamed. You, an agent or a [note check](check-note.md) can request an update.

## When the note changes while you write

If another device or program changes a field as you type, Orbit merges edits to different parts. If they overlap, it shows the other version below the field after you finish composing the current word. Choose **Keep mine** or **Take theirs**, then save or send. For conflicting files, see [two versions](two-versions.md).
