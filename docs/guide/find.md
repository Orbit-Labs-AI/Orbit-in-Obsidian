# Find something again

English | [简体中文](find.zh-CN.md)

You remember discussing the ferry fare last week. Was it in a note, a task or a comment? Start with the words you remember, then narrow the search by date.

## Search while you type

Choose the magnifier on the left. On a phone, open the left drawer and tap the magnifier. If it opens Obsidian’s own search, choose **Open search** in the command palette or turn on **Orbit search in the magnifier** in Orbit’s settings.

Type `ferry fare`. Orbit looks for both words and updates the results as you type. It checks note names, headings, paragraphs and table rows, as well as tasks, comments, projects and decisions you can read. For an exact phrase, type `"ferry fare"`.

A photo of the timetable counts, too. On macOS and Windows computers, Orbit reads words in PNG, JPEG, WebP and HEIC pictures and on PDF pages without text of their own, such as scans, and opens the file at that page. The computer's own text recognition does this, and nothing is sent away: macOS reads Chinese and English out of the box, while Windows needs the matching recognition language packs and WebP or HEIC codecs installed. On Linux, phones and tablets, or when Windows lacks a language pack or codec, such files are found by name only, and the search says what it could not read.

Try another name you gave the note. For a Chinese name, you can also type pinyin or just the initials. A small typo can still match a name. To start with words in a note, select them and choose **Search selected text** from the editor menu.

## Narrow and order the results

Open **Filter and sort**. Under **Changed**, choose the period when you last edited the note. You can also choose a **Kind**, enter a **Folder or file** or turn on **Match case**. Choose **Apply**. Remove any one filter beside the search field to widen the search without retyping.

By default, name matches come before headings, then body text. If you remember editing the fare today, set **Sort** to **Last changed first**. To start in one folder, choose **Search in this folder** from its menu.

To find notes that use other words but are bound to what was found, set **Go on from the finds** to one or two steps. The notes reached stand behind the others and say how they were reached, such as “Linked from Ferry”.

You can also type conditions into the search field:

- `heading:Fare` looks for “Fare” in headings.
- `links:Ferry` finds notes with a link to Ferry.
- `linked-from:"Trips/Ferry.md"` goes the other way: it finds the notes that Trips/Ferry.md links to.

## Find what means the same

On a supported computer, type a few words and choose **Find by meaning on this device** below the results. Review the [local model](models.md) licence, download size and free space. Only **Agree and download** starts the download and local indexing. Choose **Cancel** to keep your query and continue searching by words.

## Open the place

Choose a matching passage to open it in context. To leave your current tab open, choose **Open in a new tab** from a file result’s menu. If the text has changed, Orbit opens the file without a highlight and tells you why. Search again for the current wording.

Use **Next page** to see more results. To try the same words in Obsidian’s own search, open **More** beside the search field and choose **Search in Obsidian**.

## Use a search again

Apply your filters first. Open **More** beside the search field, choose **Save search**, give it a name and choose **Save search** again. Only you can see it. Save a search with “Today” and run it tomorrow to see tomorrow’s changes.

Clear the words and remove the filters to see **Saved searches** and **Recent searches**. Choose an entry to run it again. If you delete a saved search by mistake, choose **Undo** in the notice.

With **Remember recent searches** on, a search goes into history on this device only after you open a result. Choose **Remove from recent searches** on one entry or **Clear recent searches** under **More**.

## When something isn't found

“No matches yet” means Orbit is still looking. Tap the note count at the bottom to see **What was searched**, including what was left out and why. If a source was unavailable, try again when it is back.

Check **Folders left out of search** in Orbit’s settings. Orbit skips those folders, hidden paths and files excluded by Obsidian, whether you or your agent runs the search.

Under **Search index**, check how many notes Orbit has read. **Build the index again** rereads them on this device without changing your notes.
