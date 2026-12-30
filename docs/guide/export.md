# Make a PDF, Word or Markdown file

English | [简体中文](export.zh-CN.md)

Open the note menu and choose **Export…**. Use PDF for a fixed layout, Word for further editing or Markdown for GitHub, email and other editors. Check the preview for omitted content and links that could reveal your vault name or note paths. Exporting leaves the source note unchanged.

## Choose the format

On a computer, use the note or folder menu, or open the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux). Choose **Export this note**, **Export this note to Word** or **Export this note to Markdown**. Switch formats at the top of the window.

On a phone or tablet, use the note menu or the Word and Markdown commands. You can save a Word document or Markdown archive. **PDF** requires Obsidian 1.16 or later and native printing support. Export one note at a time; to combine notes in a PDF, use a computer.

For Markdown, set **For whom** to **GitHub and the like** or **Any other editor, or a mail**. Choose **Folder** or **ZIP archive** and which **Properties** to keep (none by default). Press **Source** to inspect the text. Compare **Going along** with **Stays in the vault**. If the preview includes other notes, check their names above **Export** or choose **Leave them out**.

To paste text into an email or chat, run **Copy as Markdown** from the command palette, editor menu or file menu. It copies the selection or whole note without private content or embedded notes. Use the Markdown file preview to include embedded text.

In a personal workspace on this device, notes in private folders (such as `Private/`, `私有/` or `私人/`) can be exported to Markdown, Word and PDF when you can read private content here. In a team workspace, choosing a private note itself as the source is refused, whether or not anyone else currently uses the vault.

Orbit omits private or missing link targets, embeds and pictures. Explicit labels remain as plain text unless they repeat a private title or path. Check the omissions list. For PDF it appears below the preview and again after saving. If an included source becomes private or can’t be verified at the final check, Orbit stops.

Only **Export** writes the file (Cmd+Enter on macOS, Ctrl+Enter on Windows and Linux).

## Set the page

Tap a preview page to enlarge it; tap again to return. For PDF, choose paper, orientation and page range on the right. Open **Options** for layout, content, fonts and links. In narrow windows, switch between **Preview** and **Options**. The format stays at the top and **Export** at the bottom.

On a computer, press the page count and choose **All pages** or **Some pages** (enter ranges such as `2-5, 8` under **Which pages**). Press the number below a page to exclude or reinstate it; hold Shift to change every page from the last number you pressed to this one. Removing every page selects all again. On a phone or tablet, native PDF export does not support page ranges or page-number selection.

- Under **Paper**, choose a preset, **Custom size** or **One long page** for continuous reading. To match Obsidian’s line breaks, choose **Same lines as the note** under **Margins and scale**.
- Under **Content and colors**, enable **Properties of the note** to print properties with their icons, colored tags and links. They’re off by default.
- Under **Fonts**, **Chosen for you** on macOS selects a fallback font. On Windows and Linux choose a font under **Chinese, Japanese, Korean**. The text stays selectable.
- Each left, center or right slot under **Header and footer** takes a preset or custom text with `{{title}}`, `{{date}}`, `{{page}}` or `{{pages}}`.
- Under **Page breaks**, use **Start a new page** to break at headings or horizontal rules.

For PDF-only styles, go to [settings](settings.md#change-a-setting), open **Writing and export**, then **Export**, and edit **Extra CSS for PDF export**. Under **Links and saving**, enable **Print styles of the theme** only to use print rules from themes or snippets. It starts off.

## What links become

For PDF, **Links to other notes** under **Links and saving** defaults to **Open in Obsidian**. Links outside the PDF can contain your vault name and note paths in `obsidian://` addresses. Before sharing, choose **Preview linked notes** above **Export** to inspect them, or **Keep the text only** to remove the links. **Options** also offers **Path text** and **Embed linked notes**. Private targets never contribute a path, address or preview.

On a computer, **Bookmarks from headings** creates a PDF sidebar outline by default. Links to headings in the same note, footnotes and other notes in the same PDF work inside the file. In Word and Markdown, links to notes outside the export become plain text. On a phone or tablet, native PDF export has no bookmarks, headers or footers, custom paper sizes or **One long page**; it offers only six preset paper sizes.

## What live parts become

[Interactive blocks](live-parts.md) show their content as of the export date, without controls. Mermaid diagrams and heatmaps appear on a white background regardless of the app theme.

## Choose where the file goes

On a computer, **Export** opens the system save dialog in your last folder. Choose a folder for separate files or a Markdown folder. If the name is taken, Orbit adds 2, 3 and so on instead of merging folders. A failed save leaves an existing file intact. For a private note, choose a private folder or a location outside the vault. Other vault folders are refused before writing.

To open the result and see its path, enable **Open when saved** under **Links and saving** (Word and Markdown: **After saving**).

On phones and tablets, Orbit saves the `.docx` file or Markdown `.zip` archive in the vault root without a save dialog. It numbers duplicate names and shows the path. Private exports go to `Private/` or your chosen private folder. Orbit refuses a shared or backed-up folder in the vault and explains why before writing.

## Export again, or several notes at once

On a computer, **Export this note as last time** reuses the last PDF options and folder on this device. If internal links would leave the vault, Orbit opens the preview for you to check them first.

Right-click a folder or select several Markdown notes and choose **Export…**. Under **Several notes**, choose **One file** or **One file for each note**. Separate files don’t support page ranges. Closing the window stops the batch after the current note.

Under **Writing and export**, **Replace built-in PDF export** is on by default on computers. Obsidian’s PDF command and menu then open Orbit. Turn it off for Obsidian’s dialog; Orbit’s **Export…** remains in the note menu. Orbit remembers your options locally and keeps earlier PDF window and CSS choices from the former Personal edition until you change or reset them.

## When something looks wrong

- If Obsidian’s PDF dialog opens, find **Replace built-in PDF export** in [settings](settings.md#say-what-is-wrong-or-find-a-setting) and turn it on.
- For missing characters or unexpected styling, check the [font and print settings](#set-the-page).
- If wide tables or code lines still clip, check that **Wrap long lines of code** and **Shrink wide tables and formulas** under **Page breaks** are still on (the default). Switch from **Portrait** to **Landscape**, or choose **One long page** on a computer. To shrink the content, choose **Set a scale** under **Size on paper** and lower **Scale**.
