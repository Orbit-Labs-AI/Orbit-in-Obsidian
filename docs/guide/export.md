# Make a PDF, Word or Markdown file

English | [简体中文](export.zh-CN.md)

Open a note, choose PDF, Word or Markdown inside Orbit's export window, adjust the options if needed, and press **Export** to write clean files without changing your note.

## Choose the format

Take PDF when the layout must stay fixed for reading or printing, Word when someone needs to edit the text in Word, and Markdown when the note goes to GitHub, another editor or a mail.

On a computer, open the note and run **Export this note**, **Export this note to Word** or **Export this note to Markdown** from the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux). You can also open the export window from the menu of a note or a folder and switch between PDF, Word and Markdown at the top of the window. To paste a selection or a whole note straight into a mail or chat without private content, run **Copy as Markdown** from the command palette, the editor menu or the file menu. Before saving, check the preview for what was left out or goes along: for PDF, a line below the preview names what it leaves out, and the notice after saving repeats it. Mermaid diagrams and heatmaps go into the file as pictures on white paper, whatever the look of the app. Nothing is written until you press **Export** (Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux).

When you are alone in your own vault, your notes in private folders (Private/, 私有/ or 私人/) can be exported to Markdown, Word and PDF. In a vault shared with other people, choosing a private note to export is still refused. When exporting a private note on a computer, picking a folder inside the vault that is not private is refused before anything is written so you can choose a private folder or a place outside the vault instead. A private or missing target of a link, embed or picture is left out instead of stopping the export: explicit labels stay as plain words without the path, labels that only repeat a private title or path are left out, and the omission list names what was left out. Orbit checks every included source again before saving and still stops if one turns private or cannot be verified. Copying as Markdown leaves embedded notes out. To include their text, use the Markdown file preview and check which notes go along.

For Markdown, choose **For whom** (**GitHub and the like** or **Any other editor, or a mail**), whether to save as a **Folder** or a **ZIP archive**, and which **Properties** to keep (none by default). Press **Source** to inspect the Markdown. Check **Going along** and **Stays in the vault** beside or below the text. If the file includes text from other notes, a warning above **Export** names them and offers **Leave them out**.

On a phone or tablet, open **Export…** in the note menu or run **Export this note to Word** or **Export this note to Markdown** from the command palette. You can save Word files and Markdown archives. On Obsidian 1.16 or later, if the device supports native printing, choose **PDF** to export one note at a time. For several notes in one PDF, use a computer.

## Set the page

The preview shows whole pages. Press a page to read it closely and press it again to return. The format sits on the left above the preview. For PDF, choose paper, orientation and pages on the right. Open **Options** for margins, content, page breaks, headers and footers, fonts and links. In a narrow window, switch between **Preview** and **Options**. The format stays at the top and **Export** at the bottom.

Press the number of pages to choose **All pages** or **Some pages** and enter ranges such as `2-5, 8`. You can also press the number below a page to leave that page out or take it back; with Shift, all pages since the last number you pressed follow.

- Under **Paper**, pick a preset size, **Custom size**, or **One long page** when you want no page breaks for reading on a screen. Under **Margins and scale**, use **Same lines as the note** to match line endings in Obsidian.
- Under **Content and colors**, **Properties of the note** starts off so internal frontmatter stays out of handed-on files; turn it on to print icons, colored tags and links as Obsidian shows them.
- Under **Fonts**, Orbit keeps Chinese, Japanese and Korean text selectable. On macOS, **Chosen for you** picks a matching fallback automatically; on Windows and Linux, select a CJK font under **Chinese, Japanese, Korean**.
- Under **Header and footer**, each left, center and right slot takes a built-in value or your own text with `{{title}}`, `{{date}}`, `{{page}}`, and `{{pages}}`.
- Under **Page breaks**, **Start a new page** controls breaks at headings or horizontal lines, while **Wrap long lines of code** and **Shrink wide tables and formulas** stop wide content from clipping.

For styling beyond the dialog, open **Writing and export** and **Export** in [settings](settings.md#change-a-setting) and edit **Extra CSS for PDF export**; those rules apply only to exported PDFs, never to the app. **Print styles of the theme** under **Links and saving** stays off by default so PDFs match the screen, unless your theme or snippets define print rules you want.

## What links become

PDF exports can keep readers moving inside the file, while links to outside notes can expose where the file came from.

**Bookmarks from headings** starts on and creates a sidebar outline from your headings. Links to headings in the same note, footnotes, and other notes merged into the same PDF keep working inside the file.

Under **Links and saving**, **Links to other notes** defaults to **Open in Obsidian**, which writes `obsidian://` addresses containing your vault name and linked note paths. Above **Export**, choose **Preview linked notes** to inspect them or **Keep the text only** to remove the links. For **Path text** or **Embed linked notes**, open **Options**. Word and Markdown always turn links to notes outside the export into plain text. Links to private targets never write their path, address or preview into the PDF; their own label stays without the path, or is left out when it is just the private title.

## Choose where the file goes

Where the finished file lands depends on your device, and exporting never overwrites an existing folder or merges unrelated files.

On a computer, pressing **Export** opens the system save window (or a folder window for separate files and Markdown folders), starting in the folder you used last time. If saving fails, a file that was there before stays as it was. When **Open when saved** under **Links and saving** (for Word and Markdown, **After saving**) is on, Orbit opens the file or folder afterwards and shows its path. When separate files or a Markdown folder collide with an existing name, Orbit adds 2, 3 and so on to the new one.

On a phone or tablet, there is no system save window. For ordinary notes, Orbit still writes the `.docx` file or Markdown `.zip` archive into your vault root, adds a number suffix if that name already exists, and shows the vault path in a notice. When a private note is what you chose to export, the copy goes into a private folder in the vault (`Private/` by default, or a private folder you named); a folder in the vault that is shared or backed up is refused before anything is written, and the notice explains why.

## Export again, or several notes at once

When your layout is already settled, skip the preview window; when notes belong together, export a folder or selection in one run.

On a computer, **Export this note as last time** reuses your last PDF choices and folder. If those choices would send internal links outside the vault, Orbit opens the export window so you can review them before saving. To export several notes, right-click a folder or select multiple Markdown notes and choose **Export…**. Under **Several notes**, choose **One file** or **One file for each note**. With separate files, no page range can be chosen. Closing the window stops the batch after the current note finishes.

On a computer, **Replace built-in PDF export** starts on in **Writing and export**, routing Obsidian's own PDF export command and note menu to Orbit. Turn it off to restore Obsidian's dialog; Orbit's **Export…** stays in the note menu. Orbit remembers your dialog choices and last save folder on this device. If you used the Personal edition, Orbit uses your earlier PDF window and extra CSS choices until you change or reset each setting.

## When something looks wrong

- If Obsidian's built-in PDF dialog opens instead of Orbit's, **Replace built-in PDF export** is off. Search for it in [settings](settings.md#say-what-is-wrong-or-find-a-setting) and turn it back on.
- If Chinese, Japanese or Korean characters look wrong on Windows or Linux, select a font under **Chinese, Japanese, Korean**. If styling differs from the screen, check **Print styles of the theme** under **Links and saving** and **Extra CSS for PDF export** in [settings](settings.md#change-a-setting).
- If wide tables or code lines clip, turn on **Wrap long lines of code** and **Shrink wide tables and formulas** under **Page breaks**, or change **Portrait** to **Landscape** (or pick **One long page**). If the line about links appears, press **Keep the text only** before saving.
