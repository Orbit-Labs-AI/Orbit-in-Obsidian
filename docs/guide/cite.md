# Cite sources

English | [简体中文](cite.zh-CN.md)

## Cite while you write

Place the cursor after the claim, run **Cite…** and type a title, author or identifier in the field beside the magnifier. You can also type `[^` in the note body, then enter part of a title or author’s name to see suggestions. If Obsidian offers only a new footnote, remove the unfinished marker and use **Cite…**. Choose a source to insert both the footnote mark and its entry. Undo once to remove both. Repeated citations share one entry.

When you paste a DOI, ISBN, PubMed or arXiv identifier or a BibTeX entry, choose **Cite this work** to replace it. For BibTeX, check the title on the button and press it to add the entry. Until you choose, the pasted text stays in the note.

Search starts offline. **Look a work up** always searches **Reference files in the vault** and Zotero when **Search in Zotero** is on. To query online registers, turn on **Online reference lookup** under **Writing and export** on this device and enter an identifier or title. If the field is empty, the cursor moves there and no request is sent. Press **Look a work up** to send it to Crossref, DataCite, Europe PMC or Open Library. Typing and pasting send nothing.

## Check a reference

A dotted underline marks an unconfirmed source. A warning may indicate a correction, an expression of concern or a retraction. Open the citation and compare it with the original. Changing the title, authors, publication date or identifier clears confirmation. In the reference window, **Check references online** can confirm a work.

An index can confirm that a work exists, not that it supports your claim. If a work was retracted, reread the sentence before keeping the citation. [Check the note](check-note.md) to find missing, unused or outdated entries.

## Keep your references

Run **Open the references**. Search by author, Pinyin, title, year or identifier. Open a row to correct it or go to a note that cites it. Use **Possible duplicates** to compare similar records. Merge only when they describe the same work. Citations written as `[^label]` before a rename or merge still work with their original labels. You can undo the merge.

## Use Zotero and reference files

On a computer, open Zotero, allow other applications on this computer to communicate with it in its advanced settings, and turn on **Search in Zotero** in Orbit. No extra plugin is needed. Orbit reads from this computer only. If the connection fails, check the settings and wait 30 seconds before trying again.

On any device, add the vault path of a BibTeX or CSL JSON file to **Reference files in the vault**. Press **Look a work up** and choose a result to keep it. To write a file for another program, run **Open the references**, choose **Write a reference file**, enter a new path ending in `.bib` or `.json` and press **Export**. Private records are omitted.

## Choose a style and tidy the list

Under **Citation style**, choose **Orbit plain**, **GB/T 7714—2025, numbered**, **APA, 7th edition** or **IEEE**. To override the choice for a folder, add a row such as `Reports = gbt` under **Folder styles**. The closest matching folder wins.

Run **Tidy the bibliography of this note** to bring the list up to date. Orbit keeps remarks after generated entries and leaves rewritten entries alone.

When you export a shared note to Markdown, PDF or Word, citations become numbered `[1]` references with a numbered list, separate from ordinary footnotes. If you export a private note alone, citations stay plain footnotes in every format.

## Turn old footnotes into citations

Use the note check to locate an inline footnote. Choose a kept reference for it. When converting an existing named footnote, Orbit replaces all its marks together and keeps the old words with the entry.
