# Write and rearrange

English | [简体中文](write.zh-CN.md)

Wherever you write sentences, from task descriptions and comments to review notes, questions for an agent, memories, issues and forms inside a note, Orbit uses Obsidian's own editor, so writing there works much like writing in a note. Names, numbers, paths and searches stay plain fields. You can insert formatting and blocks with `/`, paste pictures and web text, edit rendered text where it stands, and keep unsent words safe on this device.

## Insert something with /

Use `/` when you want to insert headings, lists, links, tables, code blocks, math, callouts, attachments or formatting without typing Markdown symbols by hand.

Type `/` at the start of a line, after a space, or after an opening bracket, inside a note body or an Orbit text field. Type a few letters to narrow the list; spaces close the menu. Press Enter to choose the match for what you typed, click a row to choose what you see, or press Escape to close the menu without inserting anything.

Single-line fields (such as titles and decision options) show only inline formatting and link commands, not headings, lists or tables. The menu stays closed inside note properties, code blocks, inline code, math, comments, and right after `[[`.

Inside a field, opening the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux) shows only text commands that are safe for that field. Picked names that wait to be sent work in the note body itself, not inside a table cell or a canvas card.

## Paste pictures and text

Paste pictures or web text directly into an Orbit field or dialog when you want them kept as Markdown and attachments beside the note, without saving files manually first.

A pasted or dropped picture is saved using the note's attachment location and inserted as an embed. Web text is converted to Markdown as you paste. A pasted `@` name stays plain text and asks nobody.

## Write in a task or comment as in a note

Multi-line fields behave like a note, so you can read links, tick checkboxes and edit text without leaving the task, comment or decision. Single-line fields take links, mentions and formulas while staying on one line with no blocks.

Rendered titles and descriptions stay interactive where they stand: follow a link, click a tag, or tick a checkbox directly. To edit the text, click it (or press Enter when it is focused), then leave the field to save.

- Use the form's button (such as **Send** or **Save**) to submit with a mouse or finger. On a computer, Cmd+Enter (Ctrl+Enter on Windows and Linux) sends in a field, or asks waiting names in the current paragraph of a note.
- In a multi-line field, Enter starts a new line (and continues lists, tables or code blocks); in a single-line field, Enter saves or sends.
- Outside lists and code blocks, Tab moves to the next control. Inside a list, Tab indents; press Control+Shift+M on macOS (Control+M on Windows and Linux) and then Tab to leave the list.
- In a multi-line composer (such as a new comment or reply), Escape leaves the field and keeps your unsent draft; in an in-place multi-line field (such as an existing task description), Escape leaves and saves unless a conflict, failed save, or restored draft still needs your choice; in a single-line field, Escape restores the saved text. None of these keys interrupt a word being composed in an input method.

Unsent words stay on this device until you send or discard them, so closing a window or restarting Obsidian keeps them. When you return to an unsaved field, Orbit shows **Save** and **Throw away**. Only confirmed drafts count as kept; if this device cannot store drafts, Orbit warns you to send before closing Obsidian.

## Move, split and reuse blocks

Select a passage and choose **Move to another note…**. Search for a note or heading, then press Enter. Your last destination appears first. To make a new note, type a title and choose the option to create a note. On a computer you can also drag the selection handle in the note header to a block in another open note. Footnotes and link definitions go with the text. If a reference elsewhere cannot be updated, a link stays at the old location even if you usually leave nothing there.

Orbit copies the passage before removing it. If another editor changes the source in between, look in both notes: Orbit keeps the copy and leaves the changed source alone. Press **Undo** in the short notice to take the move back. Orbit will not erase the copy if it cannot first restore the original.

Split at a heading level to make a note for each section. Orbit checks all the names before writing. Links between sections follow them. Join all the untouched sections back into the original note in order to restore its text. Join notes in the order you want, with the destination first. Orbit keeps its properties, combines tags and alternative note names, and moves the other notes to the trash only after saving the combined note. Undo restores those notes before removing the copy. If a name is taken, the new note and the combined text both stay. If a note has unfinished Markdown, such as an unclosed code block, fix it before joining. Orbit checks each source before moving any of them to the trash.

A discussion moves only when all its selected words move together and both notes are shared. A task follows its checkbox by ID, or by its unique position if it has no ID. A move or undo does not post a reply or wake an agent. Private discussions and tasks stay in place.

Choose **Show in another note…** and **Live embed** to keep one editable original. Orbit adds a block ID if needed. In the other note, put the cursor in the standalone embed and choose **Edit original…** from the editor menu. Check the source path and block ID above the text before you press **Save original**. If either note changes or you cannot edit the source, the dialog keeps your words so you can copy them. A **Dated copy** has a source link but no option to edit the original.

## Show a task, decision or message in the text

A task, decision, thread or other item in a note appears as a link that shows its present title and state, or as a card with its title, state, one sentence and the next step when the link stands alone with `card` after its address. A task or decision on its own line can become a live block: tick it or answer it there, while its title and ID stay in the note. Paste an item's address to get its title at once and a strip for link, card or live block; change the form from its menu, which offers only what fits the place and kind.

A card's button runs the next step with the same rights and Undo as on its own page. Opening a note never changes it; after a rename, an old title in a note changes only when the note check, an agent or you ask. A message in a note has its own block, described in [Show messages in a note](messages.md#show-messages-in-a-note).

## When the note changes while you write

When an Orbit text field changes on another of your devices or in another program while you are editing it, Orbit joins non-overlapping edits automatically and stops before overwriting conflicting changes so you never lose your words silently.

On a conflict, Orbit shows the other version below the field and offers **Keep mine** and **Take theirs**. Choose which version to continue with, then save or send. If you are composing a word in an input method when the change arrives, Orbit waits until you finish composing before asking.
