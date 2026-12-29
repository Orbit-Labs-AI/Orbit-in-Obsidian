# Make a PDF or Word document

English | [简体中文](export.zh-CN.md)

Open a note, choose PDF or Word inside Orbit's export window, adjust the layout if needed, and press **Export** to write a clean file without changing your note.

## Choose the format

Take PDF when the layout must stay fixed for reading or printing, and Word when someone needs to keep editing the text.

On a computer, open the note and run **Export this note** or **Export this note to Word** from the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux). You can also open the export window from the ribbon. Switch between PDF and Word at the top of the window. Before you save a Word file, check the preview for any differences or omissions. Mermaid diagrams and heatmaps go into the file as pictures on white paper, whatever the look of the app. Nothing is written until you press **Export** (Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux).

On a phone or tablet, open **Export…** in the note menu or run **Export this note to Word** from the command palette. You can save a Word file here. PDF export needs the print window on a computer.

## Set the page

The preview shows the pages whole, as they will come out. Press a page to read it closely, and press it again to see the whole sheet. For a PDF, paper, orientation and pages are chosen in the toolbar above. **Options** opens margins, content, page breaks, header and footer, fonts and links beside the pages, or as a separate tab in a narrow window, and the pages follow every change. The arrow beside the name of a changed option puts the default back.

In the menu for pages, choose **Some pages** and enter ranges such as `2-5, 8`. You can also press the number below a page to leave that page out or take it back; with Shift, all pages since the last number you pressed follow. In a narrow window, **Options** also shows the vault-link warning. Orbit checks the range against the final layout before saving. If a selected page is missing, revise the range first.

- Under **Paper**, pick a preset size, **Custom size**, or **One long page** when you want no page breaks for reading on a screen. Under **Margins and scale**, use **Same lines as the note** to match line endings in Obsidian.
- Under **Content and colors**, **Properties of the note** starts off so internal frontmatter stays out of handed-on files; turn it on to print icons, colored tags and links as Obsidian shows them.
- Under **Fonts**, Orbit keeps Chinese, Japanese and Korean text selectable. On macOS, **Chosen for you** picks a matching fallback automatically; on Windows and Linux, select a CJK font under **Chinese, Japanese, Korean**.
- Under **Header and footer**, each left, center and right slot takes a built-in value or your own text with `{{title}}`, `{{date}}`, `{{page}}`, and `{{pages}}`.
- Under **Page breaks**, **Start a new page** controls breaks at headings or horizontal lines, while **Wrap long lines of code** and **Shrink wide tables and formulas** stop wide content from clipping.

For styling beyond the dialog, open **Writing and export** and **Export** in [settings](settings.md#change-a-setting) and edit **Extra CSS for PDF export**; those rules apply only to exported PDFs, never to the app. **Print styles of the theme** under **Links and saving** stays off by default so PDFs match the screen, unless your theme or snippets define print rules you want.

## What links become

PDF exports can keep readers moving inside the file, while links to outside notes can expose where the file came from.

**Bookmarks from headings** starts on and creates a sidebar outline from your headings. Links to headings in the same note, footnotes, and other notes merged into the same PDF keep working inside the file.

Under **Links and saving**, **Links to other notes** defaults to **Open in Obsidian**, which writes `obsidian://` addresses containing your vault name and linked note paths. Whenever any such link is present, a line below the pages says that the links contain the name of the vault and the paths of notes. Press **Keep the text only** beside it before you save a file that leaves your vault.

Word and PDF exports stop if a note or attachment they need is private or Orbit cannot verify that it is shared. Orbit checks again before saving.

## Choose where the file goes

Where the finished file lands depends on your device, and exporting several separate files never overwrites an existing one.

On a computer, pressing **Export** opens the system save window (or a folder window for separate files), starting in the folder you used last time. If saving fails, a file that was there before stays as it was. When **Open when saved** in **Options** is on, Orbit opens the file or folder afterwards and shows its path. When separate files are saved and a name is taken, Orbit adds 2, 3 and so on to the new one.

On a phone or tablet, there is no system save window. Orbit writes the `.docx` file into your vault root, adds a number suffix if that name already exists, and shows the vault path in a notice.

## Export again, or several notes at once

When your layout is already settled, skip the preview window; when notes belong together, export a folder or selection in one run.

On a computer, **Export this note as last time** reuses your last PDF choices and folder. If those choices would send internal links outside the vault, Orbit opens the export window so you can review them before saving. To export several notes, right-click a folder or select multiple Markdown notes and choose **Export…**. Under **Several notes**, choose **One file** or **One file for each note**. With separate files, no page range can be chosen. Closing the window stops the batch after the current note finishes.

On a computer, **Replace built-in PDF export** starts on in **Writing and export**, routing Obsidian's own PDF export command and note menu to Orbit. Turn it off to restore Obsidian's dialog; Orbit's **Export…** stays in the note menu. Orbit remembers your dialog choices and last save folder on this device.

## When something looks wrong

- If Obsidian's built-in PDF dialog opens instead of Orbit's, **Replace built-in PDF export** is off. Search for it in [settings](settings.md#say-what-is-wrong-or-find-a-setting) and turn it back on.
- If Chinese, Japanese or Korean characters look wrong on Windows or Linux, select a font under **Chinese, Japanese, Korean**. If styling differs from the screen, check **Print styles of the theme** under **Links and saving** and **Extra CSS for PDF export** in [settings](settings.md#change-a-setting).
- If wide tables or code lines clip, turn on **Wrap long lines of code** and **Shrink wide tables and formulas** under **Page breaks**, or change **Portrait** to **Landscape** (or pick **One long page**). If the line about links appears, press **Keep the text only** before saving.
