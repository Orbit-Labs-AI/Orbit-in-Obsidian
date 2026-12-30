# Chapter 4: Writing, rich content and export

English | [简体中文](04-writing-rich-content-export.zh-CN.md)

A table in a Markdown note can supply both the latest figures and a chart. Change the table and the note updates; [export](#export-export) a copy and your readers get the results at that moment. Before sharing, [check the note](#note-checks-lint) for broken links and decide whether a PDF should include links back into your vault.

<!-- markdownlint-disable MD033 -->
<!-- picture: writing -->
<p align="center">
  <img src="../assets/readme/plate-writing-en.png" alt="One note in two panes. Left: its plain Markdown with a footnote, two orbit blocks, a link and a table. Right: the same note in reading view with the numbers 268 and 180, a line chart from August to November in which B2 drops and C3 stays level, and a link card." width="100%"><br>
  <em>The November figures and the last points on both lines come from the same row of the table.</em>
</p>
<!-- markdownlint-enable MD033 -->

## The modules of this chapter

| Module | What it does | Can you turn it off? | Guide |
| --- | --- | --- | --- |
| [Document model (`docmodel`)](#document-model-docmodel) | Locates blocks and checks proposed edits against the note you read. | No; always on | — |
| [Notes and files (`document`)](#notes-and-files-document) | Tracks files across moves and renames, checks filenames and sets the scan area. | No; always on | [Keep files in order](../guide/files.md) |
| [Editor (`editor`)](#editor-editor) | Provides Markdown editing, shortcuts, paste handling and local drafts. | No; always on | [Write and rearrange](../guide/write.md) |
| [Block reuse (`compose`)](#block-reuse-compose) | Moves, extracts, splits, joins or shares passages while keeping related material together. | Yes | [Write and rearrange](../guide/write.md#move-split-and-reuse-blocks) |
| [Component framework (`component`)](#component-framework-component) | Displays blocks, protects form drafts and supplies static copies for export. | No; always on | [Put live parts into a note](../guide/live-parts.md) |
| [Interactive blocks (`genui`)](#interactive-blocks-genui) | Builds charts, summary figures, contents, buttons and forms from short text blocks. | Yes | [Put live parts into a note](../guide/live-parts.md) |
| [Embedded items (`embed`)](#embedded-items-embed) | Shows an item in a note as a link, card or live block. | Yes | [Write and rearrange](../guide/write.md) |
| [Diagrams (`diagram`)](#diagrams-diagram) | Draws Mermaid diagrams, heatmaps and folder maps that you can enlarge or copy. | Yes | [Draw diagrams and maps](../guide/diagrams.md) |
| [Link cards (`card`)](#link-cards-card) | Previews standalone web links and caches cards on this device. | Yes | [Show links as cards](../guide/cards.md) |
| [Citations (`cite`)](#citations-cite) | Manages references, inserts citations, checks for retractions and searches local Zotero. | Yes | [Cite sources](../guide/cite.md) |
| [Templates (`template`)](#templates-template) | Creates notes or inserts text from templates with blanks, forms and tasks. | Yes | [Begin notes from a template](../guide/templates.md) |
| [Properties (`property`)](#properties-property) | Orders properties, records dates and authors, and previews batch changes. | Yes | [Keep properties tidy](../guide/properties.md) |
| [Note checks (`lint`)](#note-checks-lint) | Finds broken links, incomplete Markdown, outdated titles and citation problems. | Yes | [Check a note](../guide/check-note.md) |
| [Export (`export`)](#export-export) | Creates PDF, Word or Markdown copies and shows what they include. | No; always on | [Make a PDF, Word or Markdown file](../guide/export.md) |

## How they work together

Qing Lin starts the autumn survey report from a template. It prompts for a station name and date, supplies headings and properties and creates a follow-up task. She uses the slash menu to add a line chart of mussel density. The chart reads the table below it, so a correction to the November count also corrects the graph.

She pastes a field manual link on a line of its own, types `[^` to cite a paper and embeds the recount task beside the table. A colleague leaves a [margin comment](05-collaboration-comments-messages.md#comments-comment). Before sending the report, Qing runs **Check this note** and repairs a link to a heading she renamed.

In **Export this note**, Qing chooses PDF. The reserve office needs the findings, not the vault name or paths, so she chooses **Keep the text only** for links to other notes. She checks the preview and saves the PDF. The team can still update the original Markdown note.

```mermaid
flowchart TD
  T["Start a report from a template"] --> D["Edit the survey table"]
  D --> L["The chart updates"]
  L --> C["Check the report and repair the link"]
  C --> F["Preview the PDF without vault paths"]
  F --> E["Save the PDF for the reserve office"]
  C --> M["Keep editing the Markdown note"]

```

## Document model (`docmodel`)

The document model works behind the scenes. It reads a note as an ordered tree of blocks, so that an edit can target one passage. It tells ordinary text from code, formulas, comments and properties, and it preserves the byte order mark and Windows line endings of a file.

Suppose an agent reads a paragraph and you change it before the agent replies. The agent's edit names the version it read and the location of the block. Orbit therefore notices that the text is different, and refuses an edit that requires the original wording. A block can also be named by a unique ID that its author wrote; then no version is needed. If the target is not clear, Orbit refuses the edit.

A successful edit is one undo step and returns what is needed to reverse it. If a finished write is repeated after the note has changed again, that part of the answer can be empty. Automatic updates to dates, authors and moved links stay out of your typing history.

A button in a note cannot edit a vote, review or task section that a module manages; it has to use that module’s operation. While an agent writes its reply, the text appears in a preview below the target block. Orbit checks the right to edit at the start and again before writing. A run that has read a private note may write only where that same person alone can read.

When Orbit displays Markdown from outside, that text gets no access to the vault, its HTML is not run and no media is loaded. An error in one block does not prevent adjacent blocks from displaying.

### What an agent can do

For a long note, read the outline first and then the sections you need. Reading by block includes text that is not saved yet. Before an edit, always read the block, even after reading an excerpt by line, and use the version and location from that reading.

| Purpose | Operations |
| --- | --- |
| Read headings, blocks or line excerpts | `docmodel.get-outline`, `docmodel.get`, `docmodel.excerpt` |
| Replace, insert, remove or move blocks, or give a block a stable ID | `docmodel.patch` |

The same checks apply in both workspace types on computers, tablets and phones. See the [document model reference](../reference/docmodel.md).

## Notes and files (`document`)

Rename a note and its comments, tasks, reviews and passage links follow it, even without Git. Orbit keeps a stable identifier for each note and attachment in its own records, not in the note body. Deleting a file and creating one at the same path gives the new file its own identity.

Choose **New note** from the command palette or folder menu. Orbit previews the path and checks for reserved names, invalid characters, trailing dots or spaces and names that differ only in case or Unicode representation. Enter creates and opens the note without overwriting an existing file.

In a team you can choose co-authors here. If the team uses 7 properties with automatic credit off, **Credit me on this note only** adds your name without changing the team setting.

**Scanned folders**, **Excluded folders**, the archive and Obsidian’s exclusions determine where Orbit looks for tasks and mentions. Excluding a folder stops automatic scans and property edits there. You can still request explicit changes. For file recovery and related tasks, see [Archive and delete](01-architecture-kernel-store.md#archive-and-delete-lifecycle).

### Moving an open note

When you move or rename an open note, Orbit keeps the tab, cursor position and undo history, updates indexed links and lists links it cannot repair. Private paths stay out of shared file identifiers. An open private file is treated as private even before it has an identifier.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Check a filename, scan scope or file identifier | `document.check-name`, `document.check`, `document.get-key` |
| Create a note without replacing a file | `document.create` |
| Assign or update file keys and snapshots | `document.ensure-key`, `document.update-register`, `document.save-snapshot` |

See the [notes and files reference](../reference/document.md).

### Alone and on a phone

A personal workspace has no team co-authors, owners or reviewers to select. If you use Obsidian Sync there, it can carry moved files to phones and tablets. Orbit does not require it, and team workspaces do not use it. On computers, Orbit can recognize renames during a Git sync.

## Editor (`editor`)

Orbit uses Obsidian’s Live Preview for multi-line fields such as task descriptions, comments, decision reasons, messages and chat. Titles and vote options stay on one line and support links, mentions and formulas.

In a title or description, follow a link, select a tag or tick a checkbox directly. Select the text to edit it and leave the field to save.

Type `/` at the start of a line, after a space or after an opening bracket for headings, lists, links, tables, callouts, math, attachments and formatting. Single-line fields offer only inline formatting and links. The menu stays closed in properties, code, formulas and comments, and immediately after `[[`.

Paste or drop an image; Obsidian saves it at the attachment location for that note, and Orbit inserts an embed. Pasted web text becomes Markdown. A pasted `@` name remains text and does not wake an agent.

| Key | Effect |
| --- | --- |
| Cmd+Enter (Ctrl+Enter on Windows and Linux) | Submit the field or send pending mentions in the current note paragraph. |
| Escape | Leave a composer and keep the draft, save a multi-line edit in place or restore a single-line field. |
| Tab | Move to the next control outside lists and code blocks. |
| F6 or **Focus note panel** | Focus an open panel below a paragraph. Escape returns to the cursor. |

The shortcuts do not interrupt text composition with an input method.

### Drafts and simultaneous edits

Unsent drafts are stored on this device and survive closing the window or restarting. Nothing is sent automatically. **Open unsent drafts** lets you resume, copy or delete a draft, and **Undo** brings a deleted one back.

A device keeps up to 200 drafts. A closed draft is cleared after 90 days of use without changes. When the limit is reached, a new draft replaces the oldest closed one; if all drafts are still open, Orbit cannot save another.

If another device or program changes a different part of the text, Orbit merges the edit without moving your cursor or adding an undo step. For overlapping edits, compare the other version below the field, then choose **Keep mine** or **Take theirs**. If Obsidian's own editor cannot be used, Orbit says what is missing and offers a plain Markdown field with preview.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List unsent drafts on this device or offer to open the drafts window | `editor.list-drafts`, `editor.open-drafts` |
| Save or delete a local draft | `editor.set-draft`, `editor.delete-draft` |
| Check which editor is active and what is missing | `editor.status` |

An agent must ask before deleting a draft. It can offer to open the drafts window; you choose whether it opens. See the [editor reference](../reference/editor.md).

### Alone and on a phone

In a personal workspace, simultaneous edits can come from your other devices or programs. On phones and tablets, tap **Send** or a panel button and paste from the system menu or mobile toolbar. With an external keyboard, use **Focus note panel** in place of F6.

## Block reuse (`compose`)

Moving a section by hand can leave its footnotes, links and discussions behind. The commands below keep them together. For a passage, use the selection menu; to split a note, its file menu; to join notes, select several in the file explorer. All commands are also in the command palette. On desktop you can also drag the selection handle at the top of a note.

- **Move to another note…** searches notes and headings together, with the last destination first. Enter a new title to extract the selection into a new note. **Leave in place after extract** controls whether the original location stays empty, links to the new note or shows the live text.
- **Split at headings…** checks every filename first, then splits at the chosen heading level and leaves links in the original.
- **Join notes…** combines notes in your chosen order, merges tags and aliases into the first note’s properties and redirects incoming links. Orbit saves the result before moving the other originals to the trash.

To reuse a passage without moving it, choose **Show in another note…**. A **Live embed** keeps a single original and adds a block ID if needed. If the source isn’t private and you can edit it, choose **Edit original…** from the editor menu on a standalone live embed. Check the note path and block ID, then choose **Save original**. A **Dated copy** includes the date and a source link but does not follow later edits.

### If a move is interrupted

Orbit writes to the destination before it removes text from the source, and records its progress on this device. After an interruption, it checks both notes at the next start.

```mermaid
flowchart LR
    A[Text written to the destination] --> B{Source changed since?}
    B -->|No| C[Text removed from the source]
    B -->|Yes| D[Both copies kept for you to check]
    C --> E[Undo is offered]
```

Footnotes and link definitions move with the passage. Orbit renames definitions that clash and keeps those the source still uses. If a link to the passage cannot be updated, Orbit leaves a link in the old place, even if you chose to leave nothing.

A discussion follows only if its entire passage moves between shared notes. Tasks follow by ID or a unique matching line. Private discussions and tasks stay put. Neither moving nor undoing posts replies or wakes agents.

Choose **Undo** in the notice to reverse the move, split or join across the affected notes. Orbit restores originals before removing copies and preserves later edits.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Move, extract, split or join notes | `compose.move`, `compose.take-out`, `compose.split`, `compose.join` |
| Embed a block or edit its original in place | `compose.show`, `compose.edit-through` |
| Open or list rearrangements, or undo one | `compose.list`, `compose.undo`, `compose.open` |

`compose.recover` runs only during Orbit’s automatic startup check; an agent cannot run it. See the [block reuse reference](../reference/compose.md).

### Alone and on a phone

Personal workspaces have no shared team discussions to move. On phones and tablets, choose the destination from the selection menu in a sheet above the keyboard. You cannot drag between panes.

## Component framework (`component`)

An interactive block, such as a chart or a form, works inside Obsidian and is still readable plain text in the file. The component framework makes sure of that and has no page of its own. It sets the rules by which the blocks of every module are drawn in Live Preview, Reading view, hover previews and canvas cards, become static in exports and reach agents as plain text. It also places the callouts inside a `multi-column` callout side by side when there is room. Vote, choice and permission blocks from earlier Orbit versions are still displayed, without rewriting the notes.

This is the Markdown behind a chart. Without Orbit, the table is still an ordinary table, and the lines of the block say what the chart shows:

~~~~markdown
| Zone | Barnacles |
| --- | --- |
| High | 42 |
| Mid | 118 |
| Low | 76 |

```orbit
chart: Barnacle count by zone
as: bars
```
~~~~

### Forms and buttons

What you enter in a form is saved on this device as you type. It is hidden from agents and stays with the form when the note moves. An older view of the same form cannot overwrite newer words.

A button or form acts only when a person clicks or taps it. Before writing, Orbit checks that the block and its table have not changed since they were drawn, and a double click writes only once. If Obsidian closes before the result is certain, the form asks you to look at the table and choose **Already there** or **Not there, add again**.

### Long notes and faulty lines

Blocks far outside the visible part of a note stop updating and keep their height, so the note does not jump. Typing elsewhere in the note does not redraw them. If Orbit cannot understand a line in a block, it marks the line, explains the problem and offers a repair.

**Turn into text** replaces a block with its current content as plain Markdown. One **Undo** brings the block back.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List the available kinds of block and check syntax | `component.list-kinds`, `component.check` |
| Read a static copy or turn a block into text | `component.get`, `component.to-text` |
| Append one checked row to a table in a note | `component.add-row` |

The [component framework reference](../reference/component.md) lists all fields and refusal codes, and [Put live parts into a note](../guide/live-parts.md) shows the steps.

### Alone and on a phone

In a personal workspace, `component.list-kinds` leaves out blocks meant for teams. In a decision block you settle the question yourself, without voters (see [Chapter 3](03-tasks-board-workflow.md#decisions-decision)). On a narrow phone screen, the callouts of a multi-column callout stand below each other.

## Interactive blocks (`genui`)

<!-- markdownlint-disable MD033 -->
<!-- picture: blocks -->
<p align="center">
  <img src="../assets/readme/plate-blocks-en.png" alt="Three windows. Top left: a note in reading view with a table of quadrat counts and the form “Log a quadrat”, with fields for quadrat, zone and mussels per square metre and the button “Add a row to a table”. Top right: a heat map of monthly mean mussel density on B2 and C3 from August to November; the low shore of B2 falls from 588 in October to 308 in November. Bottom: a Mermaid flowchart from “Spring low tide” through the question “Diff > 5%?” to “Second counter” or “Save field log”." width="100%"><br>
  <em>Forms, heat maps and Mermaid diagrams all render inside ordinary Markdown notes in reading view.</em>
</p>
<!-- markdownlint-enable MD033 -->

Interactive blocks put charts, key figures, a table of contents, buttons and forms into a note. Each is written as a few readable lines in an `orbit` code block.

| Block | What it does |
| --- | --- |
| **Chart** | Draws bars, lines or a heatmap from a table in the note or from workspace statistics (see [Chapter 3](03-tasks-board-workflow.md#statistics-metrics)). It takes up to 120 rows or periods and 5 series and says what it leaves out. |
| **Numbers** | Shows up to 6 figures from a table or from statistics side by side, each with its meaning. A single figure can have a target. |
| **Contents** | Lists the headings of the note down to a chosen level and jumps to each of them. |
| **Button** | Runs one operation that is open to notes. The text beside it says exactly what will happen. If the action leaves the vault or wakes another person's agent, you confirm it first. |
| **Form** | Takes its fields from the columns of the table above or from an operation. The submit button appears only when the target is valid. |

You do not have to remember the syntax. Type `/` in a note to insert an example of any enabled block. Inside an `orbit` block, Orbit completes kinds, keys and allowed values as you type, in English or Chinese. To change an existing block without editing its lines, open its menu and choose **Edit block**. There you can change the title, chart style or options, and **Undo** takes the change back.

### What an agent can do

This module has no operations of its own. Agents use those of the component framework and the document model:

| Purpose | Operations |
| --- | --- |
| List the available blocks with their lines and examples | `component.list-kinds` |
| Insert a block into a note and check its syntax | `docmodel.patch`, `component.check` |

See the [interactive blocks reference](../reference/genui.md) and [Put live parts into a note](../guide/live-parts.md).

### Alone and on a phone

In a personal workspace, buttons and forms offer only operations that make sense for one person. All blocks can be used and edited on computers, tablets and phones.

## Embedded items (`embed`)

A report often refers to a task or a decision whose state changes later. An embedded item shows a task, decision, review, project, thread or message inside the note, with its current title and state. The file holds only plain Markdown, a title and an address without the vault name, so the note stays readable outside Orbit.

An item can take three forms:

| Form | Where it stands | What it offers |
| --- | --- | --- |
| **Item link** | In a sentence, heading or table | The current title and state. Click it, or run **Open the item at the cursor**, to open the item. |
| **Item card** | Alone on a line | Title, state, a one-sentence summary and the next action, with the same permission checks and undo as on the item's own page. |
| **Live block** | Alone on a line, also in a list or quote; for supported items such as tasks and decisions | A person with permission can finish or reopen the task, or vote in the decision, without leaving the note. |

Ticking a Markdown checkbox that carries a task ID does something else: it submits the task for acceptance.

Run **Insert a task, decision or thread…** to pick an item at the cursor, or paste an item's address. Orbit fills in the title and offers link, card, live block or **Plain address** beside it. To change the form later, choose **Show as link**, **Show as card** or **Show as live block** from the item's menu. Each change is one undo step. Older `obsidian://orbit-board` links still display and open.

### When a title changes

If somebody renames a task after you embedded it, the note shows the new title at once, but Orbit does not rewrite the file by itself. **Note checks** or an agent can update outdated titles in the Markdown when you ask. Labels you wrote yourself stay as they are.

To see which notes mention an item, expand **Notes that name it** in its details and select **Find notes that name it**. Orbit searches the notes you can read only when you ask.

In PDF, Word and Markdown exports, an embedded item becomes its title, state and date, without buttons.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List the items in a note, get their Markdown or find notes that mention an item | `embed.list`, `embed.get`, `embed.list-places` |
| Change the form or update outdated titles | `embed.update`, `embed.update-titles` |
| Open the item picker or the item at the cursor | `embed.open-picker`, `embed.open-here` |

Refusal codes and output fields are in the [embedded items reference](../reference/embed.md).

### Alone and on a phone

In a personal workspace, only your own items appear. An item that a caller may not read is shown as unknown. On a phone, press and hold a link or card to open its menu at the bottom of the screen.

## Diagrams (`diagram`)

Orbit draws diagrams from short text blocks. Their colors follow the light or dark theme, and the text in the note is not changed.

| Block | What it draws |
| --- | --- |
| `mermaid` | Flowcharts, sequences and the other Mermaid diagrams. The node classes `accent`, `ok`, `warn`, `crit` and `muted` and the color variables `--mermaid-color-1` through `--mermaid-color-8` adapt to the theme. |
| `heatmap`, or a heatmap in a Mermaid block | A grid of numbers with a scale, units, marks for missing values and the value under the pointer. |
| `orbit-folders` | A map of your folders that stays up to date. You choose the root, depth and title and whether agent folders appear. |

The folder map leaves out files, folders whose names start with a dot, the top-level `archive` folder and, at any depth, folders that are private or whose sharing has not been decided. If the chosen root cannot be shown, a question mark takes the place of its name.

If Obsidian draws Mermaid with its built-in Pele renderer, Orbit adapts its appearance and restores it when you switch this module off.

### Enlarge, copy and save

Select a diagram or heatmap to open it in full size. Zoom with the mouse wheel, two fingers or the keyboard, and select the scale number to switch between actual size and full view. **Copy image** and **Save image** are in the same view. On desktop, buttons for copying and enlarging also appear when you hover over a diagram. If you copy an SVG, WebP, GIF, AVIF, BMP or TIFF attachment through Obsidian's image menu, Orbit puts a PNG on the clipboard.

### Settings

In **Settings**, under **Writing and export**, expand **Advanced settings** and **Diagrams**. **Use Orbit theme for diagrams**, **Scale diagrams to fit width** (wide diagrams shrink to the text column) and **Diagram full-size button** are all on by default. **Redraw** in the same section refreshes all open diagrams without changing a setting.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Check the syntax of Mermaid diagrams, heatmaps and folder maps | `diagram.check` |
| Redraw open diagrams with the current theme and settings | `diagram.redraw` |

All fields are in the [diagrams reference](../reference/diagram.md), and [Draw diagrams and maps](../guide/diagrams.md) has examples.

### Alone and on a phone

In a team workspace, settings that the team shares and locks carry a lock. A personal workspace has no such locks. Reports about slow drawing stay on this device. On a phone, tap a diagram to enlarge it, zoom with two fingers and use **Copy image** or **Save image** at the bottom. Copying works only where the phone's browser component allows images on the clipboard.

## Link cards (`card`)

A standalone link can display a preview. X posts can show text, up to 4 uncropped images, inline video, quotes, articles, community notes and metrics without sign-in. GitHub cards cover repositories, issues, pull requests and commits. Other public HTTPS links can use the link title `card`. Links inside code, math, comments or properties and links marked `nocard` stay as text.

With **Paste links as cards** enabled, pasting on an empty line creates a card; pasting in a sentence creates a short link. Formatting the paste makes no network request. The strip lets you return to **Plain address** or **Short link**. It offers **Link card** only for standalone addresses. You can also run **Turn a link into a card or back** on a standalone link.

On a computer, drag the side handle to save the width in the link itself. **Customize card look** previews density, width, media height, alignment, colors, date format and X display options.

### When a card connects to a site

**Fetch link cards online** is off by default. Opening a note uses the device cache; an uncached card waits for you to request it. **Offline link card cache limit** defaults to 300 cards on each device; set it from 0 to 1,000, where 0 disables caching. Private and excluded notes are skipped. Archived notes are skipped unless you enable **Show cards in archived notes**, which uses the same network settings.

On a computer with online fetching on, cards that are not cached load when you stop scrolling near them. Private GitHub repositories use the workspace’s [GitHub connection](03-tasks-board-workflow.md#github-forge) and stay out of the cache.

```mermaid
flowchart TD
    A[A card comes into view] --> B{In the cache?}
    B -->|Yes| C[Shown without a connection]
    B -->|No| D{Computer with online fetching on?}
    D -->|Yes| E[Loaded from the site]
    D -->|No| F[Waits until you ask for it]
```

On desktop, Orbit checks public HTTPS destinations, certificates and visible redirects, including when using a proxy or TUN. It can verify the hostname through Cloudflare or AliDNS. That service sees the domain, not the path or your note. An address in a private or reserved network is refused. Read the explanation before choosing **Retry**.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List cards, check the cache or diagnose a missing card | `card.list`, `card.status`, `card.check` |
| Read, fetch or refresh cards | `card.get`, `card.fetch`, `card.refresh` |
| Change form or width, set online access or clear the cache | `card.update`, `card.set-online`, `card.delete-cache` |

An agent needs your confirmation to change online access. See the [link cards reference](../reference/card.md).

### Shared settings and mobile limits

Teams can sync and lock appearance settings. Online access and cache stay local. Read-only notes hide resize handles and reject card edits.

On phones and tablets, tap to load each uncached card and each image. There, Orbit cannot check which address a domain leads to or whether it redirects, and it cannot stop a download or limit its size on the way. Private GitHub cards open the website instead of signing in. To change card width, use **Wider** or **Narrower** in the bottom menu.

## Citations (`cite`)

<!-- markdownlint-disable MD033 -->
<!-- picture: references -->
<p align="center">
  <img src="../assets/readme/plate-references-en.png" alt="Top: two link cards and the citation picker showing four unconfirmed works. Below: a note with two citations and a bibliography. Note checks flags inconsistent table rows and a duplicate block ID separately from two links to notes not yet created." width="100%"><br>
  <em>The citation picker shows whether a work has been verified. Note checks lists problems in the draft separately from suggestions.</em>
</p>
<!-- markdownlint-enable MD033 -->

Keep a work once and cite it in several notes. Orbit writes standard Markdown footnotes, so the citations remain readable without Orbit.

Type `[^` for suggestions or run **Cite…** to start in the search field. Search by title, author (including Pinyin), year or identifier. Orbit inserts the citation mark and the formatted entry at the end of the note in one undoable edit. Citing it again reuses the entry. A pasted DOI, arXiv, PubMed or ISBN identifier or BibTeX entry stays as pasted until you choose **Cite this work**.

Use **Open the references** to search saved works, find citing notes or merge **Possible duplicates**. Both citation labels still work after a merge, and you can undo it.

Choose Orbit plain, GB/T 7714—2025, APA or IEEE under **Citation style**. Use **Folder styles** for exceptions. **Tidy the bibliography of this note** sorts by first citation, preserves remarks after entries and flags manually edited entries without overwriting them.

### Checking a reference and searching Zotero

**Online reference lookup** and **Search in Zotero** are off by default on each device. Typing and pasting do not start an online lookup. When you request one, Orbit sends the identifier or title to Crossref, DataCite, Europe PMC or Open Library, not your note body.

Results can confirm a work, flag a retraction, expression of concern or correction, or identify a published preprint. Unconfirmed and retracted citations are marked in the note. Editing the title, authors, date or identifier clears confirmation.

On a computer, Orbit reads local Zotero over a read-only connection without extra plugins. If the connection fails, Orbit pauses for a moment before it tries again. On any device, add `.bib` or CSL JSON paths under **Reference files in the vault** to search those files alongside saved works.

[Note checks](#note-checks-lint) flags missing, unused, inline, duplicate, outdated or retracted citations. You can convert handwritten footnotes to saved references. For PDF and Word exports, Orbit rewrites citations and their footnote entries with numbers; they remain among the note’s ordinary footnotes.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Search, read or list citations in a note, or offer to open a reference or citation dialog | `cite.list-references`, `cite.get-reference`, `cite.list-citations`, `cite.open`, `cite.open-cite` |
| Save supplied details, cite a work, convert a footnote or tidy the bibliography | `cite.create-reference`, `cite.add-citation`, `cite.update-citation`, `cite.update-bibliography` |
| Correct, merge, delete or export references with confirmation | `cite.update-reference`, `cite.merge-references`, `cite.delete-reference`, `cite.export-references` |

An agent can save details you supply as unconfirmed. Give it the source rather than asking it to guess missing fields. Only people can run online or Zotero lookups and save the pending results. An agent can offer to open the references or citation dialog; you choose whether it opens. See the [citations reference](../reference/cite.md).

### Private references and mobile search

Private references have separate records. They never merge with shared works or enter exported `.bib` or `.json` files. Phones and tablets cannot read local Zotero. Search saved works or a reference file in the vault instead.

## Templates (`template`)

Weekly reports, meeting notes and similar notes begin with the same headings, properties and tasks each time. A template supplies them. It is an ordinary Markdown note in the **Template folder**; if that setting is blank, Orbit uses the folder set in Obsidian or Templater. If the folder is empty, you can add 5 examples: meeting notes, a design proposal, a decision request, a weekly report and a log with a form.

### Use a template

Run **New note from a template…** or **Insert a template…**, or pick a template from the `/` menu. Orbit fills in the title, date, time and relative dates such as `{{date+7d}}`. A check marks the selected template. The preview shows the text without Markdown syntax. Orbit asks once for each named blank: a line of text, several lines, a date, a choice, a person or yes/no.

A checkbox line that begins with `- [ ] {{task}}` creates a linked task with its date and assignee. Before creating the note, clear the tasks you do not need. A template can also contain a form and its table; their blanks are filled before anything is written.

### Make your own

Run **Save this note as a template…** to make a template from a note. The original does not change.

To give a folder a template of its own, expand **Advanced settings** in **Writing and export** and add the folder and the template under **Templates of folders**. When you create an empty note there, Orbit opens the nearest matching template for preview and insertion. Folders that Templater handles are skipped.

### Limits and undo

Orbit reads common Templater expressions for dates, titles, simple prompts and choices. It never runs embedded scripts, and the preview lists the parts it skipped. A private template, or a private file it includes, cannot be copied into a shared note or a team task. If the result would exceed 500,000 characters, Orbit refuses it as a whole.

If Obsidian closes while a note and its tasks are being created, Orbit continues later where it stopped, without creating a task twice. **Undo** checks the note first. It then moves a new note to the trash, or removes the inserted text, undoes the tasks and lists whatever remains. If later edits make this unsafe, the note and all tasks from that run may stay.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List templates, read their blanks, preview the result or offer to open the template dialog | `template.list`, `template.get`, `template.open` |
| Create a note, insert into a note or save a template | `template.create-note`, `template.insert`, `template.create` |
| Undo a template run (asks first) | `template.undo` |

An agent can offer to open the template dialog; you choose whether it opens. With `template.insert`, the text can go after a named block instead of the end of the note. See the [templates reference](../reference/template.md) and [Begin notes from a template](../guide/templates.md).

### Alone and on a phone

In a personal workspace, leave the assignee blank for your own work or name one of your agents on this device. The dialogs and the slash menu work on computers, tablets and phones.

## Properties (`property`)

Properties stand at the top of a note. Orbit keeps them few and in a fixed order; tasks, comments and history stay in its own records. This module decides which properties a new note gets, can keep dates and authors up to date, and tidies older notes after showing you a preview.

| Workspace | Default properties | Setting |
| --- | --- | --- |
| Team workspace | 7 fields: `added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer`, `Types` (or 4 fields, or none; agent notes require dates only) | **Properties of shared notes** |
| Personal workspace | 4 fields: `added`, `updated`, optional `Agent`, `Types` (or none) | **Properties of notes** |

A note created on this device gets the fields it lacks; values that are already there stay. With automatic recording on, Orbit brings `updated` up to date after you have edited the text and stopped typing. In a team, it also adds you as an author while **Auto-record note authors** is on. Switching that setting off stops both the author and the date updates. If you undo your edit completely, Orbit's change to the properties is undone as well. Excluded folders stay untouched.

### Authors, owners and reviewers

In Obsidian's Properties panel, and in the note's title bar while the panel is folded, authors, owner, reviewers and agents appear with their pictures and names. Your changes are saved when you close the picker.

**Hand over** passes ownership of a note to another registered member. Only the owner or a maintainer can do this or, if nobody owns the note, an author. An agent can never become the owner. The handover is recorded in the shared history, so the editor's undo does not reverse it.

### Tidy older notes

Run **Tidy the properties of this note** for one note, or choose **Tidy the properties of notes…** in Maintenance to scan a folder or the whole vault. **Notes that change** groups notes that would change in the same way. Orbit does not guess missing values. If the properties of a note contain a syntax error, that note is left alone and the line number is reported.

Under **What to remove**, you can select redundant tags and custom properties. Orbit preselects only tags that are already stated in the title, folder or another property and are not used in body text, queries or bases.

This device keeps the last 50 tidying runs. **Undo property tidying…** restores the earlier properties. Notes that were edited or tidied again since then stay as they are and are listed by reason.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read properties, preview tidying or look at past runs | `property.get`, `property.list-changes`, `property.list-runs`, `property.get-run`, `property.open` |
| Update fields, authors or reviewers, or hand over ownership | `property.update`, `property.update-people`, `property.hand-over` |
| Tidy one note, run or resume a batch, or undo a run | `property.tidy`, `property.tidy-all`, `property.continue-tidy`, `property.undo-tidy` |

Handing over ownership always asks first. An agent can be an author but not a reviewer. See the [properties reference](../reference/property.md) and [Keep properties tidy](../guide/properties.md).

### Alone and on a phone

A personal workspace has no pickers for team members, no reviewers and no handover, and you can run or resume a batch yourself. In a team, only a maintainer can. If a phone interrupts a batch in the background, press **Go on** to continue it.

## Note checks (`lint`)

A missing closing fence can turn half a report into code, and a renamed heading can break links in several notes without any warning. Note checks finds such problems and offers repairs. It changes nothing until you choose one.

Run **Check this note** for the open note, choose **Check for problems** in a folder's menu to include its subfolders, or run **Check the whole vault** from the command palette. The findings are divided into **Broken** and **Suggestions**, and notes with problems come first. Select a finding to jump to its line. With **Mark problems in notes** on, broken passages are also underlined in the text once you stop typing. Select one to see the cause and choose a repair. Suggestions appear only in the list.

### What is checked

- Merge conflict markers. Until they are resolved, task scanning and automatic property updates skip the note.
- Links and embeds that lead nowhere. Links to notes that do not exist yet are listed separately. Orbit suggests up to 3 likely targets and keeps your link text.
- Unclosed code, formulas and comments, duplicate block IDs, tables with uneven rows, skipped heading levels and pictures without a description.
- Findings from other modules, such as outdated titles of embedded items and problems with citations.

### Repair a finding or stop showing it

Each repair is one step of **Undo**. Under **More**, you can apply the first text repair offered to all visible findings of the same kind in this note.

If a passage is meant to be that way, choose **Stop showing** to hide the finding on this device; **Show again** brings it back. Under **Rules** you can switch off individual rules, except the one for merge conflicts.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Check a note, folder, vault or draft text and list repairs | `lint.check` |
| Offer to open the note checks panel | `lint.open` |

An agent can offer to open the panel; you choose whether it opens. All rules are in the [note checks reference](../reference/lint.md), and [Check a note](../guide/check-note.md) shows the steps.

### Alone and on a phone

Note checks work the same way in personal and team workspaces and on computers, tablets and phones.

## Export (`export`)

<!-- markdownlint-disable MD033 -->
<!-- picture: export -->
<p align="center">
  <img src="../assets/readme/plate-export-en.png" alt="Two export dialogs. Top: the autumn report as a PDF, its 2 A4 pages side by side, with paper size, orientation, pages and file size above them; a notice says that the links contain the vault name and note paths and offers “Preview linked notes” and “Keep the text only”. Bottom: the recount summary as Markdown; a list at the right names what stays in the vault, four properties and three links to other notes that became plain words." width="100%"><br>
  <em>In the PDF preview, check the page breaks. In the Markdown preview, check which properties and links will stay in the vault.</em>
</p>
<!-- markdownlint-enable MD033 -->

Export creates a copy without changing the original note. It stays available even if you turn off every optional module. On desktop you can export one note, several selected notes or a folder. In a personal workspace you can export a private note you can read. In a team workspace the source note must be confirmed shared.

Run **Export this note** or choose **Export…** from the file menu. Switch formats in the same window or open **Export this note to Word** or **Export this note to Markdown** directly. **Copy as Markdown** copies the selected text or the whole note, without the body of embedded notes. To include those, preview a Markdown file instead.

### Choose a format

For PDF, Orbit uses Obsidian’s styling and waits until math, embeds and images are ready. The font settings keep Chinese, Japanese and Korean text selectable. In the preview you can look at pages side by side, enlarge a page, click its number to exclude it or enter page ranges. Whatever was left out is listed below the preview and in the notice after saving.

Desktop PDF options include paper presets, custom sizes, a single long page, margins, headers and footers, heading bookmarks, properties, code wrapping and scaling for wide tables. **Extra CSS for PDF export** affects only the PDF. **Replace built-in PDF export** routes Obsidian’s PDF command to Orbit. Options and the last save folder stay on this device. **Export this note as last time** reuses the previous PDF settings for one note on desktop.

For an editable Word document, check the differences under **Options** before saving the `.docx` file.

For Markdown, choose **For whom** (GitHub, another editor or email), then **Folder** or **ZIP archive**. Select any **Properties** to include; none are selected by default. Review **Source**, **Going along** and **Stays in the vault**. For publishing directly to an issue or pull request, see [GitHub](03-tasks-board-workflow.md#github-forge).

### What leaves the vault

<!-- markdownlint-disable MD033 -->
<!-- picture: export-gate -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/export-gate-en-dark.svg">
    <img src="../assets/readme/export-gate-en-light.svg" alt="A team note and its exported copy. The chart shows a fixed result, the link becomes text and the mention loses its @. Hidden comments, margin comments and a private embed stay in the vault. PDF has additional link options." width="100%">
  </picture><br>
  <em>In this example the recipient can read the result without seeing the team’s discussion or opening the source note.</em>
</p>
<!-- markdownlint-enable MD033 -->

Interactive blocks become static results. Embedded items can show a title, status and date without buttons. PDF and Word render diagrams and heatmaps on white backgrounds; citations written as footnotes remain among the note’s ordinary footnotes. GitHub Markdown can retain Mermaid source. For other Markdown readers, Orbit can convert a Mermaid diagram to PNG if rendering succeeds. **Copy as Markdown** yields text and may contain no image.

Orbit removes unselected properties, hidden and margin comments, review lines, hidden markers, block IDs, queries, local addresses and card markers. It omits or replaces content from private or unverified targets. If a source already included fails a later check, export stops. On desktop, save a private copy in a private folder or outside the vault.

By default, PDF links to notes outside the export open in Obsidian and include the vault name and note paths. Above **Export**, choose **Preview linked notes** to inspect them or **Keep the text only** to remove the links. **Options** also offers path text or embedded previews. Even quick export opens the dialog when internal links would leave the vault.

Word and Markdown turn links to vault notes outside the export into text. Markdown can retain links between exported notes and to included headings. This rule does not remove ordinary web links.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Prepare Markdown and list what it includes and omits, without writing a file | `export.get-markdown` |
| Offer to open the dialog or remember options on this device | `export.open`, `export.remember` |

When an agent offers to open the dialog, choose **Open** yourself. Only a person can copy Markdown to the clipboard (`export.copy-markdown`). See the [export reference](../reference/export.md).

### On phones and tablets

Word documents (`.docx`) and Markdown archives (`.zip`) normally go to the vault root. Private copies default to `Private/`. If a name is taken, Orbit adds a number.

With Obsidian 1.16 or later and native printing, you can export one note at a time to PDF with standard paper sizes and internal-link warnings. For page ranges, custom sizes, CSS headers and footers, PDF bookmarks or a combined PDF of several notes, use a computer.

## Related pages

- [Chapter 1: How Orbit is built](01-architecture-kernel-store.md): where file keys and records are stored, and how notes are archived or deleted.
- [Chapter 2: Devices, history and access](02-sync-history-security.md): edit rules on shared notes, private folder boundaries and sync conflicts.
- [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md): tasks, decisions, statistics and GitHub publishing connected to notes and blocks.
- [Chapter 5: Comments and messages](05-collaboration-comments-messages.md): margin threads, passage anchors and `@` mentions that follow your text.
- [Reference index](../reference/README.md): full input fields, settings, refusal codes and platform support for every module.
