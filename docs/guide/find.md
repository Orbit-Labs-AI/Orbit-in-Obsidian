# Find something again

English | [简体中文](find.zh-CN.md)

You discussed the ferry fare last week. Was it in a note, task or comment? Search for the words you remember, then narrow the results by date.

## Search while you type

Select the magnifier on the left (in the left drawer on a phone). If it opens Obsidian’s search, run **Open search** from the command palette or enable **Orbit search in the magnifier** in Orbit settings.

Type `ferry fare` for both words or `"ferry fare"` for the exact phrase. Results update as you type. Orbit searches note names, headings, paragraphs and table rows, plus non-private tasks, comments, projects and decisions you may read. Items marked private are left out of this search view.

Try another name for the note, pinyin or Chinese initials. A small typo can still match a name. To search from a note, select words and choose **Search selected text** in the editor menu. Orbit treats brackets and other search operators in the selection as text. Type operators directly in the search box to use them as filters.

## Narrow and order the results

Open **Filter and sort**. Under **Changed**, choose when you last edited the note. You can also select a **Kind**, specify a **Folder or file**, turn on **Match case** or choose **Reverse order**. Choose **Apply**. Remove any filter beside the search field without retyping.

By default, names rank above headings, then body text. For recent edits, set **Sort** to **Last changed first**. To start in a folder, use **Search in this folder** from its menu.

Set **Go on from the finds** to one or two steps to include notes connected by links, shared tags, related headings or similar meaning. These follow direct matches and say why, for example “Linked from Ferry”.

You can also type conditions:

- `heading:Fare` finds “Fare” in headings.
- `links:Ferry` finds notes linking to Ferry.
- `linked-from:"Trips/Ferry.md"` finds notes linked from Trips/Ferry.md.

## Find what means the same

If you remember the idea but not the wording, [set up a search model](models.md#choose-model-and-thinking-level) on a computer. With your approval, the default local model, EmbeddingGemma 2, compares your query with eligible passages from notes and attachments on this device. Without a model, Orbit still searches by words, names and pinyin.

On a supported computer, type a few words and select the sparkles icon beside the summary to set up local search by meaning. Review the license, download size and free space before you agree. Downloading and indexing start only after you confirm. If you cancel, your query and word matches stay in place.

Remote search can send queries and passages to a provider. Ranking results needs separate permission: even with local search, the ranking service can receive your query and up to 20 candidate excerpts.

## Search PDF, pictures and tables

Before typing, choose **What can I find in attachments?** at the bottom of the search pane to check coverage on this device. On a computer, Orbit searches inside PDFs, Word documents, Canvas and text files such as CSV and TSV, up to 50 MB per file.

To find a photo of the timetable, try a stop name printed on it. On macOS and Windows, Orbit reads text in PNG, JPEG, WebP, HEIC and BMP images and on up to 40 scanned pages per PDF. Recognition runs locally without uploading the image. macOS supports Chinese and English; Windows needs the matching recognition language packs and codecs for WebP or HEIC. Orbit does not match images by appearance. For pictures without readable words or unsupported attachments, search by filename.

On Linux, pictures and scanned pages are found by file name only, and the same applies on Windows when a required language pack or codec is missing. Orbit tells you what it couldn’t read.

On phones and tablets, search covers only the names of attachments; to search inside them, use a computer. If you ask for an excerpt there, Orbit can still read the text of a PDF, Word document, Canvas or text file up to 20 MB. This does not add its contents to the search index.

## Open the place

Matches in the same note appear under one title. Choose a passage to open it in context or go to the matching PDF page. Press the summary below the results to see what was searched and what was left out. To keep the current tab, point to a file result and choose **Open in a new tab**. On a phone, press and hold the result to see its actions. If the note has changed, Orbit opens it without highlighting. Search again for the current wording.

Move between results with **Next page** and **Previous page**. Under **More**, choose **Copy result links** or **Search in Obsidian** to run the same query there. When Orbit controls the magnifier, the extra Obsidian search tab closes as soon as you switch to another tab in that sidebar.

## Use a search again

Apply the filters, then choose **More** → **Save search**. Name it and choose **Save search** again. It syncs privately to your devices. A saved “Today” filter always means the day you run it.

Clear the query and filters to see **Saved searches** and **Recent searches**. Choose one to repeat it. To recover a deleted saved search, choose **Undo** in the notice.

**Remember recent searches** is on by default. This device keeps up to 50 searches, recorded only after you open a result. Choose **Remove from recent searches** for one entry or **Clear recent searches** under **More**.

## When something isn't found

“No matches yet” means the search isn’t complete. Select the note count at the bottom for **What was searched**. Check what was skipped and why. Retry unavailable sources later.

In Orbit settings, open Files → Advanced settings → **Folders left out of search**. Your list syncs to your devices. An agent needs your permission to change it. Searches by you or an agent skip these folders, private folders that aren’t shared, hidden paths and files excluded by Obsidian.

On the same page, **Search index** shows how many notes are ready. **Build the index again** rereads them on this device without changing them. You can still search while it runs.
