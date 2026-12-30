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

| Module | What it does | Optional | Guide |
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

The document model works behind the scenes. It identifies an ordered tree of blocks so an edit can target one passage. It distinguishes ordinary text from literal sections such as code, formulas, comments and properties, and preserves byte order marks and Windows line endings.

Suppose an agent reads a paragraph and you edit it before the agent replies. Use the version and block location from that read. A unique block ID written by an author can identify a block without the version. Orbit refuses ambiguous targets, and rejects changes that require an exact match when the text differs. A successful patch is one undo step and returns the edits needed to reverse it; a retried write can return no inverse edits if the note changed again. Automatic updates to dates, authors and moved links stay out of your typing history.

A note button cannot edit a managed vote, review or task section directly. It must use the corresponding module’s operation. A streaming agent reply appears first in a preview below the target block. Orbit checks editing rights at the start and again before writing. A run that reads a private note may write only where that person alone can read.

When Orbit displays external Markdown, it does not give it vault access, run active HTML or load media. An error in one block does not prevent adjacent blocks from displaying.

### What an agent can do

For a long note, read the outline first, then the sections you need. The block read includes unsaved editor text. Use that read’s version and locations for the edit, even if you started with a line excerpt.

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

When you move or rename an open note, Orbit keeps the tab, cursor position and undo history, updates indexed links and lists links it cannot repair. Private paths stay out of shared file identifiers. Even before a file has an identifier, Orbit treats an open private file as private.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Check a filename, scan scope or file identifier | `document.check-name`, `document.check`, `document.get-key` |
| Create a note without replacing a file | `document.create` |
| Assign or update file keys and snapshots | `document.ensure-key`, `document.update-register`, `document.save-snapshot` |

See the [notes and files reference](../reference/document.md).

### Alone and on a phone

A personal workspace has no team co-authors, owners or reviewers to select. If you use Obsidian Sync in a personal workspace, it can carry moved files to phones and tablets; Orbit does not require it and does not offer it as a team transport. On computers, Orbit can recognize renames during a Git sync.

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

Unsent drafts are stored on this device and survive window closures and restarts. Nothing is sent automatically. **Open unsent drafts** lets you resume, copy or delete a draft. **Undo** reverses deletion. A device keeps up to 200 drafts and clears closed drafts after 90 days of use without changes. At 200 drafts, saving a new closed draft may replace the oldest closed one; if all 200 drafts are open, Orbit cannot save another.

Edits from another device or program merge without moving the cursor or adding an undo step if they affect different text. For overlapping edits, compare the other version below the field, then choose **Keep mine** or **Take theirs**. If the native editor is unavailable, Orbit reports the missing support and uses a plain Markdown field with preview.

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

Moving a section by hand can leave its footnotes, links and discussions behind. To keep them together, use the selection menu for a passage. To join notes, select several notes in the file explorer or run **Join notes…** and add another note; on one note’s file menu, **Split at headings…** splits it. The commands also appear in the command palette. On desktop you can drag the selection handle at the top of a note.

- **Move to another note…** searches notes and headings together, with the last destination first. Enter a new title to extract the selection into a new note. **Leave in place after extract** controls whether the original location stays empty, links to the new note or shows the live text.
- **Split at headings…** checks every filename first, then splits at the chosen heading level and leaves links in the original.
- **Join notes…** combines notes in your chosen order, merges tags and aliases into the first note’s properties and redirects incoming links. Orbit saves the result before moving the other originals to the trash.

To reuse a passage without moving it, choose **Show in another note…**. A **Live embed** keeps a single original and adds a block ID if needed. If the source isn’t private and you can edit it, choose **Edit original…** from the editor menu on a standalone live embed. Check the note path and block ID, then choose **Save original**. A **Dated copy** includes the date and a source link but does not follow later edits.

### If a move is interrupted

Orbit writes to the destination before removing text from the source and records its progress on this device. After a restart, it checks both notes. If the source is unchanged it can finish the move. If someone edited the source, it keeps both copies for inspection.

Footnotes and link definitions move with the passage. Orbit renames conflicting definitions, keeps those still in use at the source and leaves a link behind if an incoming link cannot be updated, even if you chose to leave nothing.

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

Interactive blocks in Orbit look alive inside Obsidian yet stay readable plain text on disk. The component framework has no page of its own; it defines one set of rules so every module's block draws consistently in Live Preview, Reading view, hover popovers and Canvas cards, renders cleanly in exports, and returns plain text to agents. It also arranges callouts inside a `multi-column` callout side by side when there is space, and keeps reading legacy vote, choice and permissions blocks from earlier Orbit builds without rewriting old notes.

Below is the plain Markdown behind a live chart block. Even without Orbit, the data table stays ordinary Markdown and the block lines explain what the chart draws:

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

### Safe presses, drafts and freezing

Suppose you fill half of an in-note form to append a survey row, switch notes, or Obsidian quits mid-submit. Half-filled form drafts save letter by letter on this device (hidden from agents), follow the form across note moves, and prevent an older view from overwriting newer words. Every press requires a person's own click or tap, verifies that the block and target table have not changed since drawing, and carries a request key so a double press writes once. If the app closes before confirmation and Orbit cannot tell whether the row landed, the form asks once with **Already there** and **Not there, add again** instead of guessing.

Off-screen blocks pause subscriptions and hold their last height until within one screen of the view, so long notes do not jump, and typing elsewhere in the note triggers zero redraws. When a block contains a line Orbit cannot understand, the framework highlights that line with a plain explanation and a direct fix button. Choosing **Turn into text** replaces any block with its current plain Markdown snapshot in one step of **Undo**.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Discover available block kinds and validate syntax | `component.list-kinds`, `component.check` |
| Read a frozen snapshot or turn a block into text | `component.get`, `component.to-text` |
| Append one verified row to a note table | `component.add-row` |

Full fields and refusal codes are in the [component framework reference](../reference/component.md), with walkthroughs in [Put live parts into a note](../guide/live-parts.md).

### Alone and on a phone

When working alone, `component.list-kinds` hides team-only block kinds, and decision blocks in a note let you settle the choice yourself without voters (see [Chapter 3](03-tasks-board-workflow.md#decisions-decision)). Multi-column callouts stack into one column on narrow phone screens.

## Interactive blocks (`genui`)

<!-- markdownlint-disable MD033 -->
<!-- picture: blocks -->
<p align="center">
  <img src="../assets/readme/plate-blocks-en.png" alt="Three windows. Top left: a note in reading view with a table of quadrat counts and the form “Log a quadrat”, with fields for quadrat, zone and mussels per square metre and the button “Add a row to a table”. Top right: a heat map of monthly mean mussel density on B2 and C3 from August to November; the low shore of B2 falls from 588 in October to 308 in November. Bottom: a Mermaid flowchart from “Spring low tide” through the question “Diff > 5%?” to “Second counter” or “Save field log”." width="100%"><br>
  <em>Forms, heat maps and Mermaid diagrams all render inside ordinary Markdown notes in reading view.</em>
</p>
<!-- markdownlint-enable MD033 -->

Built on top of the component framework, this module supplies the everyday interactive blocks you can drop into any note using readable key-value lines inside an `orbit` fence:

- **Chart**: draws up to 120 table rows or 120 periods, with up to 5 series, from a table in the note or from workspace statistics (see [Chapter 3](03-tasks-board-workflow.md#statistics-metrics)) as bars, lines or a heatmap. It reports any omitted rows or periods.
- **Numbers**: places up to 6 figures from a table or statistics side by side, each with its meaning and an optional target when showing a single figure.
- **Contents**: renders a table of contents that tracks the note's headings to a chosen depth and jumps directly to each line.
- **Button**: binds one button to an operation opened to notes and writes out the exact action beside it before you press, confirming consequential actions that leave the vault or wake another person's agent.
- **Form**: derives input fields automatically from the columns of the table above (or from a declared operation) and shows no submit button until the target is valid.

You do not have to memorize block syntax. Type `/` in a note to insert a starter example of any enabled block kind. Inside an `orbit` fence, type in English or Chinese to complete block kinds, unused keys and allowed values. To adjust an existing block without touching its source lines, open the block menu and choose **Edit block** to change its title, chart style or options, with **Undo** ready if you change your mind.

### What an agent can do

This module declares no operations of its own. Agents work through the component framework and the note patcher:

| Purpose | Operations |
| --- | --- |
| Discover active block kinds, lines and examples | `component.list-kinds` |
| Insert blocks into a note and verify their syntax | `docmodel.patch`, `component.check` |

Details are in the [interactive blocks reference](../reference/genui.md) and [Put live parts into a note](../guide/live-parts.md).

### Alone and on a phone

In a personal workspace, buttons and forms only expose operations valid for working alone. Every block kind renders and edits cleanly across desktop, tablet and phone.

## Embedded items (`embed`)

Tasks, decisions, reviews, projects, threads and messages do not have to stay locked away on separate panels. Embedded items let you place them directly inside a note while keeping plain Markdown on disk: the file stores only the title and a vault-free address, so it still reads cleanly outside Orbit.

An item appears in three forms depending on where it sits. Inside a sentence, heading or table it renders as an **Item link** showing the live title and state, and opens on click or via **Open the item at the cursor**. Alone on a line, it can stand as an **Item card** with its title, state, summary sentence and next action (running the same operation, permission check and undo as on its own page). A task or decision on its own line—including inside a list or quote—can also stand as a **Live block**. On a live task block, a person with the required permission can finish or reopen the task; ticking a Markdown checkbox marked with a task ID instead submits the task for acceptance. A live decision block lets you cast a choice directly.

Run **Insert a task, decision or thread…** to pick an item at the cursor, or paste an item address to fill in its title right away alongside a strip offering link, card, live block or **Plain address**. Later, switch an embedded item from its menu (**Show as link**, **Show as card**, **Show as live block**) as one undo step. A card needs its own line, and a live block also needs a supported item type such as a task or decision; inside a sentence, use an item link. Legacy `obsidian://orbit-board` links continue to display and open cleanly.

### Keeping titles and exports clean

Suppose someone renames a task on the board after you embedded it in a report. Opening the note never rewrites your file silently; Orbit shows the live title on screen, while **Note checks** or an agent can update outdated Markdown titles on request without overwriting custom labels you chose yourself. When inspecting an item's details, expand **Notes that name it** and press **Find notes that name it** to search readable notes on demand rather than scanning the vault on every view. In PDF, Word and Markdown exports, embedded items freeze to their title, state and date with no active buttons.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read embedded items, generate syntax or find referencing notes | `embed.list`, `embed.get`, `embed.list-places` |
| Switch display form or refresh outdated titles | `embed.update`, `embed.update-titles` |
| Open the item picker or the item at the cursor | `embed.open-picker`, `embed.open-here` |

Refusal codes and output fields are in the [embedded items reference](../reference/embed.md).

### Alone and on a phone

In a personal workspace only your own items appear, and items unreadable to a caller appear as unknown. On a phone, press and hold a link or card to open its menu in a bottom sheet.

## Diagrams (`diagram`)

Diagrams turn short text blocks into theme-aware Mermaid graphics, heatmaps and live folder maps while leaving your note untouched and isolating SVG identifiers so multiple drawings never clash. When Obsidian uses its built-in Pele renderer, Orbit wraps it cleanly and restores it if the module is switched off.

In `mermaid` blocks, the built-in node classes `accent`, `ok`, `warn`, `crit` and `muted` and the eight numbered color variables `--mermaid-color-1` through `--mermaid-color-8` follow Obsidian’s light and dark themes automatically. A `heatmap` block (or a Mermaid heatmap block) turns compact rows of numbers into a scaled grid with units, missing-value markers and hover values, redrawing whenever column width shifts by more than 6%.

An `orbit-folders` block draws a live folder tree with configurable root, depth, title and agent visibility. The map omits files, dot folders, the top-level `archive` folder, and any folder the workspace marks as private or has not yet classified. This applies to nested folders too. If the chosen root cannot be shown, the map displays a question mark instead of its name.

Press any diagram or heatmap to open it full-size, zoom by wheel, pinch or keyboard, click the scale number to toggle between real size and full fit, and press **Copy image** or **Save image**. On desktop, hovering a diagram shows quick copy and enlarge controls, and copying SVG, WebP, GIF, AVIF, BMP or TIFF attachments through Obsidian's image menu rasterizes them to PNG automatically. The renderer loads on first use, draws diagrams within 300 px of the viewport first, and keeps a 4 MB memory cache. In **Settings**, under **Writing and export**, expand **Advanced settings** and **Diagrams** to change **Use Orbit theme for diagrams**, **Scale diagrams to fit width** (it fits wide diagrams to the text column) and **Diagram full-size button**. All three are on by default. Press **Redraw** in the same section to refresh all open diagrams without changing the settings.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Validate Mermaid, heatmap and folder-map syntax | `diagram.check` |
| Redraw open diagrams with current theme and settings | `diagram.redraw` |

Full fields are in the [diagrams reference](../reference/diagram.md) and examples are in [Draw diagrams and maps](../guide/diagrams.md).

### Alone and on a phone

In a team workspace, shared diagram settings show lock indicators when synced across members; alone, there are no team locks and slow-render diagnostics stay local. On a phone, tap a diagram to enlarge it with pinch zoom and bottom buttons for **Copy image** and **Save image**, using the browser clipboard where the mobile WebView permits image writes.

## Link cards (`card`)

A standalone link can display a preview. X posts can show text, up to 4 uncropped images, inline video, quotes, articles, community notes and metrics without sign-in. GitHub cards cover repositories, issues, pull requests and commits. Other public HTTPS links can use the link title `card`. Links inside code, math, comments or properties and links marked `nocard` stay as text.

With **Paste links as cards** enabled, pasting on an empty line creates a card; pasting in a sentence creates a short link. Formatting the paste makes no network request. The strip lets you return to **Plain address** or **Short link**. It offers **Link card** only for standalone addresses. You can also run **Turn a link into a card or back** on a standalone link.

On a computer, drag the side handle to save the width in the link itself. **Customize card look** previews density, width, media height, alignment, colors, date format and X display options.

### When a card connects to a site

**Fetch link cards online** is off by default. Opening a note uses the device cache; an uncached card waits for you to request it. **Offline link card cache limit** defaults to 300 cards on each device; set it from 0 to 1,000, where 0 disables caching. Private and excluded notes are skipped. Archived notes are skipped unless you enable **Show cards in archived notes**, which uses the same network settings.

On a computer with online fetching on, uncached cards within 600 px of the view load after 300 ms at rest. Up to 4 requests run at once, with a 20-second timeout. Private GitHub repositories use the workspace’s [GitHub connection](03-tasks-board-workflow.md#github-forge) and stay out of the cache.

On desktop, Orbit checks public HTTPS destinations, certificates and visible redirects, including when using a proxy or TUN. It can verify the hostname through Cloudflare or AliDNS. The resolver sees the domain, not the path or your note. A private or reserved address is refused. Check the explanation before choosing **Retry**.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List cards, check the cache or diagnose a missing card | `card.list`, `card.status`, `card.check` |
| Read, fetch or refresh cards | `card.get`, `card.fetch`, `card.refresh` |
| Change form or width, set online access or clear the cache | `card.update`, `card.set-online`, `card.delete-cache` |

An agent needs your confirmation to change online access. See the [link cards reference](../reference/card.md).

### Shared settings and mobile limits

Teams can sync and lock appearance settings. Online access and cache stay local. Read-only notes hide resize handles and reject card edits.

On phones and tablets, tap to load each uncached card and each image. Orbit cannot verify the resolved address or hidden redirects, stop a download in progress or limit its size before it finishes. Private GitHub cards open the website instead of signing in. To change card width, use **Wider** or **Narrower** in the bottom menu.

## Citations (`cite`)

<!-- markdownlint-disable MD033 -->
<!-- picture: references -->
<p align="center">
  <img src="../assets/readme/plate-references-en.png" alt="Top: two link cards and the citation picker showing four unconfirmed works. Below: a note with two citations and a bibliography. Note checks flags inconsistent table rows and a duplicate block ID separately from two links to notes not yet created." width="100%"><br>
  <em>The citation picker shows whether a work has been verified. Note checks lists problems in the draft separately from suggestions.</em>
</p>
<!-- markdownlint-enable MD033 -->

Keep a work once and cite it in several notes. Orbit writes standard Markdown footnotes, so the citations remain readable without Orbit.

Type `[^` or run **Cite…**. Search by title, author (including Pinyin), year or identifier. Orbit inserts the citation mark and the formatted entry at the end of the note in one undoable edit. Citing it again reuses the entry. A pasted DOI, arXiv, PubMed or ISBN identifier or BibTeX entry stays as pasted until you choose **Cite this work**.

Use **Open the references** to search saved works, find citing notes or merge **Possible duplicates**. Both citation labels still work after a merge, and you can undo it.

Choose Orbit plain, GB/T 7714—2025, APA or IEEE under **Citation style**. Use **Folder styles** for exceptions. **Tidy the bibliography of this note** sorts by first citation, preserves remarks after entries and flags manually edited entries without overwriting them.

### Checking a reference and searching Zotero

**Online reference lookup** and **Search in Zotero** are off by default on each device. Typing and pasting do not start an online lookup. When you request one, Orbit sends the identifier or title to Crossref, DataCite, Europe PMC or Open Library, not your note body.

Results can confirm a work, flag a retraction, expression of concern or correction, or identify a published preprint. Unconfirmed and retracted citations are marked in the note. Editing the title, authors, date or identifier clears confirmation.

On a computer, Orbit reads local Zotero over a read-only connection without extra plugins. A failed connection pauses requests for 30 seconds. On any device, add `.bib` or CSL JSON paths under **Reference files in the vault** to search those files alongside saved works.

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

Starting recurring notes from scratch repeats the same headings, properties and setup tasks every week. Templates turn ordinary Markdown notes inside **Template folder** (falling back to Obsidian's or Templater's folder if blank) into reusable starters; 5 ready-made examples (meeting notes, design proposal, decision request, weekly report and a form log) can be installed directly when the folder is empty.

Run **New note from a template…** or **Insert a template…**, or pick a template from the `/` menu. Built-in placeholders for title, date, time and relative dates (such as `{{date+7d}}`) fill themselves in, while each named blank prompts once—as text, lines, date, choice, person or yes/no—beside a live preview.

Start a checkbox line with `- [ ] {{task}}` to create linked tasks with dates and assignees in the same run, unticking any you do not need. Templates can also hold an interactive form and its table, with blanks filled before writing. Run **Save this note as a template…** to turn an existing note into a template without changing the original, then open **Advanced settings** in **Writing and export**. Under **Templates of folders**, add the folder and template paths. A new empty note opens the nearest matching template for preview and insertion. Orbit skips folders that Templater handles.

### Templater syntax, safety and one-step undo

Orbit reads common Templater expressions (dates, titles, simple prompts and choices) as plain text and never runs embedded scripts, listing skipped parts in the preview. Private templates or nested includes cannot be copied into shared notes or team tasks, and outputs over 500,000 characters are refused whole rather than truncated.

Suppose Obsidian closes halfway through creating a note and its tasks from a template. Orbit records progress on this device so resuming finishes where it stopped without making duplicate tasks. One press of **Undo** (or `template.undo`) checks the note first. If later edits prevent a safe undo, it can keep the note and all tasks from that run. Otherwise it moves a new note to the trash or removes inserted text, attempts to undo the tasks, and reports what remains.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List templates, inspect blanks or preview output, and offer to open the template dialog | `template.list`, `template.get`, `template.open` |
| Create a note, insert into a note or save a template | `template.create-note`, `template.insert`, `template.create` |
| Undo a template run (asks first) | `template.undo` |

An agent can offer to open the template dialog; you choose whether it opens. Through `template.insert`, a caller can also place the inserted template after a named block instead of at the end of the note. Full details are in the [templates reference](../reference/template.md) and [Begin notes from a template](../guide/templates.md).

### Alone and on a phone

In a personal workspace, leave the assignee blank for your own work, or name one of your local agents. All template dialogs and slash triggers work on desktop, tablet and phone.

## Properties (`property`)

Notes stay easy to read when their opening properties stay small and uniform while Orbit keeps tasks, comments and history in its own records. This module maintains an ordered property scheme per workspace, keeps dates and authors up to date when automatic recording is on, and previews batch tidying across older notes before touching a single file.

| Workspace | Default properties | Setting |
| --- | --- | --- |
| Team workspace | 7 fields: `added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer`, `Types` (or 4 fields, or none; agent notes require dates only) | **Properties of shared notes** |
| Personal workspace | 4 fields: `added`, `updated`, optional `Agent`, `Types` (or none) | **Properties of notes** |

Local note creation fills missing fields without overwriting values already present. With automatic recording enabled, Orbit waits for a pause of 1.5 seconds after a body edit before updating `updated` (and authors in a team, when **Auto-record note authors** is on). In a team, switching off **Auto-record note authors** stops both automatic author and date updates. Undoing back to the original text reverses Orbit's property edit cleanly. Excluded folders stay untouched.

### People fields, ownership and batch tidying

In Obsidian's Properties panel (and in the note title bar while folded), authors, owner, reviewers and agents appear with their seals and names; changes save once when the picker closes. Only the current owner or a maintainer (or an author when nobody owns the note) can **Hand over** ownership to another registered human member. An agent can never become owner, and ownership handovers record in shared history rather than reversing through editor undo.

Run **Tidy the properties of this note** on a single file, or choose **Tidy the properties of notes…** in Maintenance to scan a folder or the whole vault. Orbit groups identical changes under **Notes that change** and does not guess missing values. Under **What to remove**, you can review redundant tags and custom properties; Orbit pre-selects only tags already stated in the title, folder or another property and unused in body text, queries or bases. Malformed properties stop tidying on that note and report their line number. Up to 50 tidying runs stay on this device; **Undo property tidying…** restores prior properties while leaving notes edited or re-tidied since untouched and grouped by reason.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Read note properties, preview tidying or inspect past runs | `property.get`, `property.list-changes`, `property.list-runs`, `property.get-run`, `property.open` |
| Update fields, authors, reviewers or hand over ownership | `property.update`, `property.update-people`, `property.hand-over` |
| Tidy one note, run or resume batch tidying, or undo a run | `property.tidy`, `property.tidy-all`, `property.continue-tidy`, `property.undo-tidy` |

Handing over ownership always asks first, and agents can appear as authors but never as reviewers. Full details are in the [properties reference](../reference/property.md) and [Keep properties tidy](../guide/properties.md).

### Alone and on a phone

In a personal workspace, team people pickers, reviewers and ownership handovers are hidden, and you can apply or resume batch tidying directly (in a team only a maintainer can). On a phone, a batch interrupted in the background pauses safely and continues when you press **Go on**.

## Note checks (`lint`)

A missing closing fence can turn the bottom half of a report into code, and a renamed heading can break links across several notes without warning. Note checks scan for these issues and offer targeted repairs, without changing a note behind your back.

Run **Check this note** for the open note, pick **Check for problems** on a folder menu (including subfolders), or run **Check the whole vault** from the command palette. Findings separate into **Broken** and **Suggestions**, with affected notes shown first; clicking a finding jumps straight to its line. When **Mark problems in notes** is on, broken passages show an underline once typing pauses so you can inspect the cause and pick a repair in place (suggestions remain in the list alone).

Built-in rules catch merge conflict markers and broken links or embeds, distinguishing future notes and suggesting up to 3 likely targets without losing your link label. They also flag unclosed code, formulas or comments, duplicate block IDs, uneven tables, skipped heading levels and pictures without descriptions. Other modules plug their own rules into the same list, including outdated embedded item titles and citation issues. Notes that still hold merge conflict markers are skipped by task scanning and automatic property writes until resolved.

### Repairs and quiet findings

Every repair runs only when you choose it and enters as one step of **Undo**; in **More**, you can apply the first available text repair to all visible findings of the same kind in this note. If a flagged passage is intentional, choose **Stop showing** to mute it on this device, or switch off individual rules under **Rules** (merge conflicts always stay checked) and bring muted items back anytime with **Show again**.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Check a note, folder, vault or draft text and list repairs | `lint.check` |
| Offer to open the note checks panel | `lint.open` |

An agent can offer to open the note checks panel; you choose whether it opens. Full rule details are in the [note checks reference](../reference/lint.md) and [Check a note](../guide/check-note.md).

### Alone and on a phone

Note checks behave the same in personal and team workspaces and across desktop, tablet and phone.

## Export (`export`)

<!-- markdownlint-disable MD033 -->
<!-- picture: export -->
<p align="center">
  <img src="../assets/readme/plate-export-en.png" alt="Two export dialogs. Top: the autumn report as a PDF, its 2 A4 pages side by side, with paper size, orientation, pages and file size above them. Bottom: the recount summary as Markdown; a list at the right names what stays in the vault, four properties and three links to other notes that became plain words." width="100%"><br>
  <em>In the PDF preview, check the page breaks. In the Markdown preview, check which properties and links will stay in the vault.</em>
</p>
<!-- markdownlint-enable MD033 -->

Export creates a copy without changing the original note. It stays available even if you turn off every optional module. On desktop you can export one note, several selected notes or a folder. In a personal workspace you can export a private note you can read. In a team workspace the source note must be confirmed shared.

Run **Export this note** or choose **Export…** from the file menu. Switch formats in the same window or open **Export this note to Word** or **Export this note to Markdown** directly. **Copy as Markdown** copies the selected text or the whole note, without the body of embedded notes. To include those, preview a Markdown file instead.

### Choose a format

For PDF, Orbit uses Obsidian’s styling and waits for math, embeds and images. Font controls keep Chinese, Japanese and Korean text selectable. Inspect pages side by side, enlarge a page, click its number to exclude it or enter page ranges. Check omissions below the preview and in the notice after saving.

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

Interactive blocks become static results. Embedded items can show a title, status and date without buttons. PDF and Word render diagrams and heatmaps on white backgrounds; citations written as footnotes remain among the note’s ordinary footnotes. GitHub Markdown can retain Mermaid source. For other Markdown readers, Orbit can convert a Mermaid diagram to PNG if rendering succeeds. Clipboard text does not guarantee an image.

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

- [Chapter 1: How Orbit is built](01-architecture-kernel-store.md): where `Orbit-Ob/` stores lasting file keys and records, and how `lifecycle` archives or deletes notes.
- [Chapter 2: Devices, history and access](02-sync-history-security.md): edit rules on shared notes, private folder boundaries and sync conflicts.
- [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md): tasks, decisions, statistics and GitHub publishing connected to notes and blocks.
- [Chapter 5: Comments and messages](05-collaboration-comments-messages.md): margin threads, passage anchors and `@` mentions that follow your text.
- [Reference index](../reference/README.md): full input fields, settings, refusal codes and platform support for every module.
