# Make a PDF or Word document

English | [简体中文](export.zh-CN.md)

Open a note, choose PDF or Word inside Orbit's export window, adjust the layout if needed, and press **Export** to write a clean file without changing your note.

## Choose the format

Take PDF when the layout must stay fixed for reading or printing, and Word when someone needs to keep editing the text.

On a computer, open the note and run **Export the current note to PDF** (or **Export the current note to Word**) from the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux), or click **Export to PDF** in the ribbon. Switch between PDF and Word under **Format**. Choosing a format or changing options writes nothing until you press **Export** (Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux). For Word, **What will be left out or couldn't be drawn** lists anything that cannot be carried over before you save.

On a phone or tablet, PDF export is unavailable because it needs a desktop print window. Tap **Export to Word** in the ribbon, choose **Export to Word…** in the note menu, or run **Export the current note to Word** from the command palette to open Word export directly.

## Set the page

Check the live preview on the left before saving, and change only the settings that affect how the document reads; the window shows the rest.

Under **Pages to export**, choose **All** or **Some pages** and enter ranges such as `2-5, 8`. On a computer you can also click a page in the preview to start there and Shift-click another page to end there.

- Under **Paper**, pick a preset size, **Custom size**, or **One long page** when you want no page breaks for reading on a screen. Use **Same lines as the note** to match line endings in Obsidian.
- Under **Content**, **Properties of the note** starts off so internal frontmatter stays out of handed-on files; turn it on to print icons, colored tags and links as Obsidian shows them.
- Under **Fonts**, Orbit keeps Chinese, Japanese and Korean text selectable. On macOS, **Chosen for you** picks a matching fallback automatically; on Windows and Linux, select a CJK font under **Font for Chinese, Japanese and Korean**.
- Under **Header and footer**, each left, center and right slot takes a built-in value or **Your own text…** with `{{title}}`, `{{date}}`, `{{page}}`, and `{{pages}}`.
- Under **Page breaks and fit**, **Start a new page** controls breaks at headings or horizontal lines, while **Wrap long lines of code** and **Shrink wide tables and formulas to the page** stop wide content from clipping.

For styling beyond the dialog, open **Writing and export** and **Export** in [settings](settings.md#change-a-setting) and edit **Extra CSS for PDF export**; those rules apply only to exported PDFs, never to the app. **Print styles of the theme** under **More** stays off by default so PDFs match the screen, unless your theme or snippets define print rules you want.

## What links become

PDF exports can keep readers moving inside the file, while links to outside notes can expose where the file came from.

**Bookmarks from headings** starts on and creates a sidebar outline from your headings. Links to headings in the same note, footnotes, and other notes merged into the same PDF keep working inside the file.

Under **More**, **Links to other notes** defaults to **Open the note in Obsidian**, which writes `obsidian://` addresses containing your vault name and linked note paths. Whenever any such link is present, the banner says **The PDF will hold the name of the vault and the paths of the linked notes.** Press **Text only** beside it before saving a file that leaves your vault.

## Choose where the file goes

Where the finished file lands depends on your device, and exporting several separate files never overwrites an existing one.

On a computer, pressing **Export** opens the system save window (or a folder window for separate files), starting in the folder you used last time. If saving fails, a file that was there before stays as it was. When **Open the PDF when it is saved** (or **Open the file when it is saved** for Word) is on, Orbit opens the file or folder afterwards and shows its path. When separate files are saved and a name is taken, Orbit adds 2, 3 and so on to the new one.

On a phone or tablet, there is no system save window. The dialog shows **This file will be saved in your vault.** Orbit writes the `.docx` file into your vault root, adds a number suffix if that name already exists, and shows the vault path in a notice.

## Export again, or several notes at once

When your layout is already settled, skip the preview window; when notes belong together, export a folder or selection in one run.

On a computer, run **Export the current note to PDF with the last options** to go straight to the save window using your last PDF choices and folder. To export several notes, right-click a folder and choose **Export the folder to PDF…**, or select multiple Markdown notes and pick the multi-file PDF export item. Under **Several notes**, choose **One PDF** or **One PDF for each note** (for Word, **One Word file** or **One Word file for each note**). Separate mode hides **Pages to export**, and closing the window stops the batch after the current note finishes.

On a computer, **Replace built-in PDF export** starts on in **Writing and export**, routing Obsidian's own PDF export command and note menu to Orbit. Turn it off to restore Obsidian's dialog; Orbit's **Export to PDF with Orbit…** stays in the note menu. Orbit remembers your dialog choices and last save folder on this device.

## When something looks wrong

- If Obsidian's built-in PDF dialog opens instead of Orbit's, **Replace built-in PDF export** is off. Search for it in [settings](settings.md#say-what-is-wrong-or-find-a-setting) and turn it back on.
- If Chinese, Japanese or Korean characters look wrong on Windows or Linux, select a font under **Font for Chinese, Japanese and Korean**. If styling differs from the screen, check **Print styles of the theme** under **More** and **Extra CSS for PDF export** in [settings](settings.md#change-a-setting).
- If wide tables or code lines clip, turn on **Wrap long lines of code** and **Shrink wide tables and formulas to the page** under **Page breaks and fit**, or switch **Orientation** to **Landscape** (or pick **One long page**). If the link warning banner appears, press **Text only** before saving.
