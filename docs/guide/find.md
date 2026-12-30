# Find something again

English | [简体中文](find.zh-CN.md)

You discussed the ferry fare last week. Was it in a note, task or comment? Search for the words you remember, then narrow the results by date.

## Search while you type

Select the magnifier on the left (in the left drawer on a phone). If it opens Obsidian’s search, run **Open search** from the command palette or enable **Orbit search in the magnifier** in Orbit settings.

Type `ferry fare` for both words or `"ferry fare"` for the exact phrase. Results update as you type. Orbit searches note names, headings, paragraphs and table rows, plus accessible tasks, comments, projects and decisions.

Try another name for the note, pinyin or Chinese initials. A small typo can still match a name. To search from a note, select words and choose **Search selected text** in the editor menu.

## Narrow and order the results

Open **Filter and sort**. Under **Changed**, choose when you last edited the note. You can also select a **Kind**, specify a **Folder or file** or turn on **Match case**. Choose **Apply**. Remove any filter beside the search field without retyping.

By default, names rank above headings, then body text. For recent edits, set **Sort** to **Last changed first**. To start in a folder, use **Search in this folder** from its menu.

Set **Go on from the finds** to one or two steps to include related notes. These appear after direct matches, with an explanation such as “Linked from Ferry”.

You can also type conditions:

- `heading:Fare` looks for “Fare” in headings.
- `links:Ferry` finds notes linking to Ferry.
- `linked-from:"Trips/Ferry.md"` finds notes linked from Trips/Ferry.md.

## Find what means the same

If you remember the idea but not the wording, [set up a search model](models.md#choose-model-and-thinking-level) on a computer. With your approval, the default local model, EmbeddingGemma 2, compares your query with eligible passages from notes and attachments on this device. Without a model, Orbit still searches by words, names and pinyin.

Remote search can send queries and passages to a provider. Ranking results needs separate permission: even with local search, the ranking service can receive your query and up to 20 candidate excerpts.

## Search PDF, pictures and tables

Orbit searches text in PDFs, Word documents, canvases and text files. On macOS and Windows it can also read PNG, JPEG, WebP and HEIC images and scanned PDF pages. Text recognition runs locally. macOS supports Chinese and English; Windows needs the matching recognition language packs and codecs for WebP or HEIC.

On Linux, phones and tablets, pictures and scanned pages are found by file name only. The same applies if Windows lacks a required language pack or codec. Orbit tells you what it couldn’t read.

## Open the place

Choose a passage to open it in context or go to the matching PDF page. Choose **Open in a new tab** from a file result’s menu to keep the current tab. If the note has changed, Orbit opens it without highlighting. Search again for the current wording.

Choose **Next page** for more results, or **More** → **Search in Obsidian** to try the same words in Obsidian’s search.

## Use a search again

Apply the filters, then choose **More** → **Save search**. Name it and choose **Save search** again. Only you can see it. A saved “Today” filter always means the day you run it.

Clear the query and filters to see **Saved searches** and **Recent searches**. Choose one to repeat it. To recover a deleted saved search, choose **Undo** in the notice.

With **Remember recent searches** on, Orbit records a search on this device only after you open a result. Choose **Remove from recent searches** for one entry or **Clear recent searches** under **More**.

## When something isn't found

“No matches yet” means the search isn’t complete. Select the note count at the bottom for **What was searched**. Check what was skipped and why. Retry unavailable sources later.

Check **Folders left out of search** in Orbit settings. Those folders, hidden paths and files excluded by Obsidian are skipped for you and your agents.

Under **Search index**, check progress, memory use and unreadable notes. **Build the index again** rereads the notes on this device without changing them.
