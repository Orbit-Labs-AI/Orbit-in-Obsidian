# Chapter 4: Writing, rich content and export

English | [简体中文](04-writing-rich-content-export.zh-CN.md)

Every note in Orbit stays a plain Markdown file on disk, yet behaves like a living workspace while you write. After this chapter, you will know how Orbit edits notes safely, tracks moved files, and turns short text blocks into charts, forms, diagrams, link cards, citations and embedded items. You will also know how to catch broken links before sharing and export clean PDF, Word and Markdown files.

<!-- markdownlint-disable MD033 -->
<!-- picture: writing -->
<p align="center">
  <img src="../assets/readme/plate-writing-en.png" alt="One note in two panes. Left: its plain Markdown with a footnote, two orbit blocks, a link and a table. Right: the same note in reading view with the numbers 268 and 180, a line chart from August to November in which B2 drops and C3 stays level, and a link card." width="100%"><br>
  <em>Numbers, charts and link cards come from a few lines of Markdown, so the note stays readable without Orbit.</em>
</p>
<!-- markdownlint-enable MD033 -->

## The modules of this chapter

| Module | What it does | Can it be switched off | Read more |
| --- | --- | --- | --- |
| [Document model (`docmodel`)](#document-model-docmodel) | Parses notes into addressed blocks and acts as the single verified path for writing into Markdown files. | No; always on | — |
| [Notes and files (`document`)](#notes-and-files-document) | Assigns lasting keys so records follow renamed or moved files, checks new file names, and sets scan scope. | No; always on | [Keep files in order](../guide/files.md) |
| [Editor (`editor`)](#editor-editor) | Brings Obsidian's Live Preview editor, slash menu, pasting and device-local drafts to every Orbit text field. | No; always on | [Write and rearrange](../guide/write.md) |
| [Block reuse (`compose`)](#block-reuse-compose) | Moves, extracts, splits, joins and reuses blocks across notes while carrying footnotes, links, threads and tasks along. | Yes | [Write and rearrange](../guide/write.md#move-split-and-reuse-blocks) |
| [Component framework (`component`)](#component-framework-component) | Mounts interactive blocks inside notes, isolates failures, keeps form drafts, and freezes blocks for export and agents. | No; always on | [Put live parts into a note](../guide/live-parts.md) |
| [Interactive blocks (`genui`)](#interactive-blocks-genui) | Provides charts, summary numbers, tables of contents, buttons and forms written in plain Markdown blocks. | Yes | [Put live parts into a note](../guide/live-parts.md) |
| [Embedded items (`embed`)](#embedded-items-embed) | Displays tasks, decisions, threads and other items inside a note as live links, cards or interactive blocks. | Yes | [Write and rearrange](../guide/write.md) |
| [Diagrams (`diagram`)](#diagrams-diagram) | Styles Mermaid diagrams with the workspace theme, draws heatmaps and live folder maps, and enlarges or copies them as PNG. | Yes | [Draw diagrams and maps](../guide/diagrams.md) |
| [Link cards (`card`)](#link-cards-card) | Turns standalone X, GitHub and web addresses into cached preview cards while blocking private network destinations. | Yes | [Show links as cards](../guide/cards.md) |
| [Citations (`cite`)](#citations-cite) | Keeps each reference once, inserts footnotes and bibliographies in academic styles, checks retractions, and reads local Zotero. | Yes | [Cite sources](../guide/cite.md) |
| [Templates (`template`)](#templates-template) | Creates notes or inserts passages from reusable templates with blanks, forms and tasks, reversible in one step. | Yes | [Begin notes from a template](../guide/templates.md) |
| [Properties (`property`)](#properties-property) | Maintains ordered note properties, records authors and dates on lasting edits, and previews batch tidying with undo. | Yes | [Keep properties tidy](../guide/properties.md) |
| [Note checks (`lint`)](#note-checks-lint) | Finds broken links, unfinished Markdown, citation issues and outdated item titles, and applies repairs on request. | Yes | [Check a note](../guide/check-note.md) |
| [Export (`export`)](#export-export) | Produces PDF, Word and clean Markdown files with live parts frozen and private content stripped before leaving the vault. | No; always on | [Make a PDF, Word or Markdown file](../guide/export.md) |

## How they work together

Suppose Qing Lin starts the autumn survey report for the intertidal station from a weekly report template. The template asks for the station name and date, writes the headings and initial properties into a new note, and creates a linked follow-up task in the body. Underneath the barnacle survey table, Qing Lin inserts a chart block through the slash menu so the numbers appear as bars right below the table. When she pastes a GitHub release link on an empty line, it turns into a link card. After a key observation, she types `[^` to open her references, picks a marine ecology paper, and Orbit writes both the citation mark and the formatted bibliography entry at the bottom of the note.

Meanwhile, another member leaves margin comments (see [Chapter 5](05-collaboration-comments-messages.md#comments-comment)), and Qing Lin drops a task into the text as a live block so anyone reading the report can tick it off in place. Before sending the report to the reserve office, Qing Lin runs **Check this note**. The check flags a heading link whose target was renamed during editing and offers the matching destination; one click fixes it in a single undo step.

Qing Lin then opens **Export this note** and chooses PDF. Every live part freezes to what it shows on that day: the chart keeps its current bars, the embedded task turns into its title, state and date, and the bibliography renders separately from ordinary footnotes. Before writing the file, Orbit strips margin comments, hidden markers and unchecked properties, and warns that internal links would carry vault paths unless switched to plain words. Qing Lin picks **Keep the text only** and exports a clean PDF while the source note remains plain Markdown in the vault.

```mermaid
flowchart LR
  T["Template and properties"] --> D["Draft note in Markdown"]
  D --> L["Live parts: chart, link card, citation, task"]
  L --> C["Note checks fix broken links"]
  C --> F["Freeze live parts and strip private content"]
  F --> E["PDF for outside readers"]
```

## Document model (`docmodel`)

People never open a page for this module, yet every feature that reads or edits a note depends on it. It parses each note into an ordered tree of blocks exactly as Obsidian renders it, skipping code blocks, formulas, hidden comments and Excalidraw drawings while leaving properties, byte order marks and Windows line endings intact. It is also the sole door through which Orbit modules and agents write back into Markdown files.

Without this single verified door, concurrent edits would quietly destroy text. Suppose an agent reads a section and prepares to rewrite a paragraph while you edit that same paragraph in Obsidian, or while merge conflict markers still sit in the file. Every write carries the note version from the read and the exact block place. If the block changed, became ambiguous or sits inside a conflict, Orbit refuses the patch instead of guessing and reports what stands there now. A patch enters as one undo step and returns its inverse edits. By contrast, automatic bookkeeping that Orbit performs on its own—such as updating a date, author or moved link—stays outside your typing undo history.

Several safeguards live at this layer. Regions that a module manages for votes, reviews or task pages can only be changed through their own operation, even when triggered from a note button. An agent's streaming answer grows in a preview below the target block before entering the file, checking edit access both when streaming starts and when it commits. A run that has read a private note may write only into notes readable by that person alone. External Markdown renders safely without vault access, active HTML or loaded media, and a failing block never stops surrounding blocks from drawing.

### What an agent can do

An agent reads a long note in two steps: first the outline, then the specific sections or blocks it needs, including unsaved words open in the editor.

| Purpose | Operations |
| --- | --- |
| Read headings, blocks or line excerpts | `docmodel.get-outline`, `docmodel.get`, `docmodel.excerpt` |
| Replace, insert, remove, move or pin blocks | `docmodel.patch` |

Input fields, receipts and refusal codes are in the [`docmodel` reference](../reference/docmodel.md).

### Alone and on a phone

This layer works identically in personal and team workspaces, and across desktop, tablet and phone.

## Notes and files (`document`)

Notes move between folders and change titles all the time. This module assigns each note and attachment a lasting file key in Orbit's records, without writing anything into the note text, so comments, tasks, reviews and anchors stay attached across renames and moves even without Git. In the interface you meet it in **New note** and in the **Scanned folders** and **Excluded folders** settings.

Run **New note** from the command palette or a folder menu to create a file safely. As you type a title, Orbit checks cross-platform naming rules—reserved names, illegal characters, trailing dots or spaces, and collisions across letter case or Unicode forms—and previews the final path. Pressing Enter creates and opens the file without overwriting an existing one. In a team workspace, you can pick co-authors right in the dialog; if the team keeps 7 properties with automatic credit switched off, **Credit me on this note only** adds your name to that single note without altering the team setting.

Under settings, **Scanned folders** and **Excluded folders** (alongside the archive folder and Obsidian's excluded files) decide where Orbit looks for tasks and mentions. Excluding a folder stops automatic scans and automatic property edits there while still allowing explicit changes you request. For archiving, deleting and restoring files together with their tasks, see [Archive and delete](01-architecture-kernel-store.md#archive-and-delete-lifecycle).

### How file tracking holds up

Suppose you rename a draft note while it is open in a tab and other notes link to it. Orbit keeps your tab, cursor position and undo history intact, updates indexed links and names any link it could not repair. If you delete a note and later create a new note with the same name, Orbit does not mistake the replacement for the deleted file. Private paths never enter a shared file key, and an open private file counts as private even before a key is assigned.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Check a file name, scan scope or lasting key | `document.check-name`, `document.check`, `document.get-key` |
| Create a note safely | `document.create` |
| Assign or update file keys and snapshots | `document.ensure-key`, `document.update-register`, `document.save-snapshot` |

Full fields and refusals are in the [`document` reference](../reference/document.md); archiving and file care steps are in [Keep files in order](../guide/files.md).

### Alone and on a phone

In a personal workspace there are no co-authors, team owners or reviewers; automatic creation records only dates and local agents. Recognizing renames pulled through Git runs on computers only, while phones and tablets receive moved files through Obsidian Sync.

## Editor (`editor`)

Writing in a task description, comment box, decision reason, message or chat input should feel the same as writing in a note. The editor module places Obsidian's own Live Preview editor inside every multi-line Orbit field, while keeping single-line fields (such as titles and vote options) on one line with working links, mentions and formulas.

Rendered titles and descriptions stay interactive where they stand: follow a link, click a tag or tick a checkbox directly, then click the text to edit it in place and leave the field to save. Typing `/` at the start of a line, after a space or after an opening bracket opens a command menu for headings, lists, links, tables, callouts, math, attachments and formatting. Single-line fields offer inline formatting and links only; properties, code, formulas, comments and text right after `[[` stay quiet. Pasting or dropping a picture saves it beside the note and inserts an embed; pasted web text converts to Markdown; a pasted `@` name remains plain text and wakes nobody.

Keyboard habits follow the role of each field. Cmd+Enter (Ctrl+Enter on Windows and Linux) submits a field or sends waiting mentions in the current note paragraph. Escape leaves a composer while keeping the draft, saves an in-place multi-line field, or restores a single-line field. Tab advances to the next control outside lists and code blocks. Pressing F6 or running **Focus note panel** moves keyboard focus into an open panel below a paragraph, and Escape returns to the cursor. None of these shortcuts interrupt an input method while composing words.

### Drafts and live edits

Everything you type into a composer saves to this device immediately and survives closing a window or restarting Obsidian without sending anything on its own. Run **Open unsent drafts** to review every unsent draft on this device, jump back to finish it, copy its text or delete it with **Undo**. Up to 200 drafts are kept on a device, and closed drafts unchanged for 90 days of use are cleared automatically.

When another device or an external program changes the same field while you are typing, non-overlapping edits blend in without moving your cursor or adding an undo step. If both sides change the same words, Orbit pauses, shows the other version below the field and offers **Keep mine** and **Take theirs** so nothing is overwritten quietly. If a future Obsidian release removes an internal hook that native fields require, Orbit switches to a plain Markdown editor with preview and reports what is missing.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List or open unsent drafts on this device | `editor.list-drafts`, `editor.open-drafts` |
| Save or delete a local draft | `editor.set-draft`, `editor.delete-draft` |
| Inspect native or fallback editor status | `editor.status` |

Deleting a draft through an agent always asks first. Full details are in the [editor reference](../reference/editor.md) and [Write and rearrange](../guide/write.md).

### Alone and on a phone

In a personal workspace, incoming edits come from your own other devices or external programs rather than other members. On phones and tablets you tap **Send** and panel buttons directly, paste through the system menu or mobile toolbar, and use **Focus note panel** instead of F6 when on a hardware keyboard.

## Block reuse (`compose`)

Reorganizing notes by copying and deleting leaves broken links, orphaned footnotes and detached comments behind. Block reuse moves, extracts, splits, joins and reuses passages across notes while carrying their supporting pieces along. Open it from the selection menu (**Move to another note…** or **Show in another note…**) or the file menu (**Split at headings…** or **Join notes…**). You can also use the command palette or the desktop drag handle at the top of a note.

Select any blocks or a section and choose **Move to another note…** to search notes and headings together, with your last destination listed first, or type a new title to turn the selection into a new note. The setting **Leave in place after extract** decides whether the original spot keeps nothing, a link or the live text itself. **Split at headings…** checks every target file name before writing and splits a note at one heading level while leaving links in the original note. **Join notes…** combines several notes in your chosen order, merges tags and alternative names into the first note's properties, redirects incoming links and moves the merged notes to the trash only after saving the result.

When one passage should appear in two notes instead of moving, choose **Show in another note…**. Pick **Live embed** to keep one editable original (adding a block ID if needed, editable in place by anyone allowed to edit the source). Pick **Dated copy** to keep a snapshot with its date and source link that stays independent of later edits.

### Why nothing disappears halfway

Suppose Obsidian quits in the middle of moving a section with footnotes, threads and tasks. Orbit always writes the blocks to the destination before removing them from the source and records each step on this device. On restart, it verifies both notes: if the source has not changed it finishes cleanly, and if someone edited the source meanwhile it keeps both copies for inspection rather than discarding either.

Footnotes and link definitions move along, renaming clashes automatically while keeping shared definitions in the original note. If a link in another note cannot be updated, Orbit leaves a link at the old spot even when your setting leaves nothing. A thread moves only when all of its selected words move together between shared notes, and tasks follow by ID or unique line. Private threads and tasks stay in place, and moving or undoing never posts replies or wakes agents. Pressing **Undo** in the confirmation prompt takes the entire move, split or join back across every touched note, restoring originals before removing copies and keeping any later edits intact.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Move, extract, split or join notes | `compose.move`, `compose.take-out`, `compose.split`, `compose.join` |
| Embed a block or edit its original in place | `compose.show`, `compose.edit-through` |
| List, recover or undo rearrangements | `compose.list`, `compose.recover`, `compose.undo`, `compose.open` |

Input schemas and refusals are in the [block reuse reference](../reference/compose.md), with step-by-step examples in [Write and rearrange](../guide/write.md#move-split-and-reuse-blocks).

### Alone and on a phone

In a personal workspace only your own links, footnotes and tasks follow, with no shared team threads. On phones and tablets there is no dragging between panes; choosing destinations opens in a sheet above the keyboard from the selection menu.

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

- **Chart**: draws up to 120 points from a table in the note or from workspace statistics (see [Chapter 3](03-tasks-board-workflow.md#statistics-metrics)) as bars, lines or a heatmap, reporting any omitted rows.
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

An item appears in three forms depending on where it sits. Inside a sentence, heading or table it renders as an **Item link** showing the live title and state, and opens on click or via **Open the item at the cursor**. Alone on a line, it can stand as an **Item card** with its title, state, summary sentence and next action (running the same operation, permission check and undo as on its own page). A task or decision on its own line—including inside a list or quote—can also stand as a **Live block**, letting you tick the task or cast a choice directly in the note.

Run **Insert a task, decision or thread…** to pick an item at the cursor, or paste an item address to fill in its title right away alongside a strip offering link, card, live block or **Plain address**. Switch any embedded item later from its menu (**Show as link**, **Show as card**, **Show as live block**) as one undo step. Legacy `obsidian://orbit-board` links continue to display and open cleanly.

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

In `mermaid` blocks, five built-in semantic node classes (accent, positive, warning, critical and muted) and an 8-color color-blind-safe palette follow Obsidian's light and dark themes automatically. A `heatmap` block (or a Mermaid heatmap block) turns compact rows of numbers into a scaled grid with units, missing-value markers and hover values, redrawing whenever column width shifts by more than 6%.

An `orbit-folders` block draws a live folder tree with configurable root, depth, title and agent visibility. Files, hidden dot-folders, top-level archive folders and private folders are always left out.

Press any diagram or heatmap to open it full-size, zoom by wheel, pinch or keyboard, click the scale number to toggle between real size and full fit, and press **Copy image** or **Save image**. On desktop, hovering a diagram shows quick copy and enlarge controls, and copying SVG, WebP, GIF, AVIF, BMP or TIFF attachments through Obsidian's image menu rasterizes them to PNG automatically. The renderer loads on first use, draws diagrams within 300 px of the viewport first, and keeps a 4 MB memory cache. Under settings you can toggle **Use Orbit theme for diagrams**, **Scale diagrams to fit width** (hidden when Pele handles sizing) and **Diagram full-size button**. Press **Redraw** in the same section to refresh all open diagrams without changing the settings.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Validate Mermaid, heatmap and folder-map syntax | `diagram.check` |
| Redraw open diagrams with current theme and settings | `diagram.redraw` |

Full fields are in the [diagrams reference](../reference/diagram.md) and examples are in [Draw diagrams and maps](../guide/diagrams.md).

### Alone and on a phone

In a team workspace, shared diagram settings show lock indicators when synced across members; alone, there are no team locks and slow-render diagnostics stay local. On a phone, tap a diagram to enlarge it with pinch zoom and bottom buttons for **Copy image** and **Save image**, using the browser clipboard where the mobile WebView permits image writes.

## Link cards (`card`)

A bare web address in a report tells a reader very little until they open it. Link cards turn standalone URLs on their own line into cached preview cards while leaving links inside code, math, comments, properties or marked `nocard` as plain text. X posts render with text, up to 4 uncropped images, inline video, quotes, articles, community notes and metrics without signing in. GitHub repositories, issues, pull requests and commits, along with any public HTTPS page marked with the title `card`, render as cards too.

Pasting a web address on an empty line formats it as a link card without making a network request; pasting inside a sentence inserts a short link instead, with a reversible strip to switch between **Link card**, **Short link** and **Plain address**. Put the cursor on any standalone link and run **Turn a link into a card or back**, or drag a side handle on desktop to save a custom width in the link text. Open **Customize card look** to tune density, width, media height, alignment, color scheme, date format and X display options beside a live sample card.

### Network safety and offline caching

Suppose a shared note includes a link pointing to a local router address or a public page that redirects into a private network. Orbit fetches only public HTTPS addresses, checks every redirect and the site's certificate again, and refuses private or reserved addresses with an explanation and **Retry**. Before it connects, it asks Cloudflare, or AliDNS if that fails, whether the site has a public address; the resolver sees only the domain name, never the page or the note. Proxies and TUN networks work as well.

Fresh vaults start with **Fetch link cards online** switched off: opening a note reads only the device cache (up to 300 cards) and waits for your press before contacting a site. When online fetching is on (on desktop), uncached cards within 600 px of the view load after 300 ms at rest, up to 4 at once with a 20-second timeout. Archived, private and excluded notes never trigger network requests. Private GitHub repositories load on desktop through the workspace's GitHub connection (see [Chapter 3](03-tasks-board-workflow.md#github-forge)) without entering the local cache.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List cards, check cache status or diagnose missing cards | `card.list`, `card.status`, `card.check` |
| Load, fetch or refresh cards of a note | `card.get`, `card.fetch`, `card.refresh` |
| Switch card form, adjust width, toggle online mode or clear cache | `card.update`, `card.set-online`, `card.delete-cache` |

Changing device online mode through an agent always asks first. Full options and refusal codes are in the [link cards reference](../reference/card.md) and [Show links as cards](../guide/cards.md).

### Alone and on a phone

In a team workspace, shared card appearance settings can sync and lock while offline mode and cache remain device-local, and read-only edit rules hide resize handles and refuse card edits. On a phone or tablet, redirects cannot be checked locally, so every uncached card—and each picture inside it—waits for your tap; width changes use **Wider** and **Narrower** in the bottom menu, and private GitHub cards open the web page instead of signing in on mobile.

## Citations (`cite`)

<!-- markdownlint-disable MD033 -->
<!-- picture: references -->
<p align="center">
  <img src="../assets/readme/plate-references-en.png" alt="Four windows. Top left: a note with two link cards, for a mussel monitoring manual and an October B2 wave gauge record. Top right: the Cite dialog with four references, their authors, years and verification status. Bottom left: a note in reading view with two citations in one sentence and the bibliography below it. Bottom right: Note checks on a draft with two Broken items, a table with different cell counts and a block ID used twice, and two Suggestions, links to notes that do not exist yet; both groups are shown whole." width="100%"><br>
  <em>Link cards and citations stand in the note itself, and note checks keep what is broken apart from what could be improved.</em>
</p>
<!-- markdownlint-enable MD033 -->

Copying references by hand across notes invites typos and broken numbers every time a paragraph moves. Citations keep each work once for the workspace while writing standard Markdown footnotes into your notes, so every note still reads cleanly without Orbit.

Type `[^` followed by part of a title, an author (including Pinyin), a year or an identifier, or run **Cite…** to pick a work. Orbit inserts both the citation mark and the formatted entry at the bottom of the note in one undo step; citing the same work again reuses one entry. Pasting a DOI, arXiv, PubMed or ISBN identifier or a BibTeX entry leaves the pasted text alone until you press **Cite this work**. Run **Open the references** to search kept works, inspect citing notes or merge **Possible duplicates** (both old and new citation labels keep working, and a merge can be undone).

Under settings, **Citation style** offers Orbit plain, GB/T 7714—2025, APA and IEEE for Chinese and other languages, with per-folder overrides in **Folder styles**. Running **Tidy the bibliography of this note** sorts entries in order of first use, keeps remarks you added after an entry, and names any entry you reworded manually instead of overwriting it.

### Checking works, Zotero and reference files

Both **Online reference lookup** and **Search in Zotero** are device-local settings switched off by default; typing and pasting never send a request. Only when you ask to look up an identifier or title does Orbit query Crossref, DataCite, Europe PMC or Open Library, sending nothing from your note body. The result records whether the work exists, was retracted, doubted or corrected, or whether a preprint has been published. Unconfirmed or retracted citations show a quiet mark in the note; editing a work's title, authors, date or identifier clears confirmation so it must be checked again.

On a computer, Zotero connects read-only over loopback without extra plugins (pausing 30 seconds after a connection failure). On any device, add `.bib` or CSL JSON paths to **Reference files in the vault** to search them alongside kept references, or export non-private references back to a `.bib` or `.json` file. Note checks report missing, unused, inline, duplicate, outdated or retracted citations and can turn hand-written footnotes into kept references. In PDF and Word exports, numbered references appear in a bibliography separated from ordinary footnotes.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Search, read or list citations in a note | `cite.list-references`, `cite.get-reference`, `cite.list-citations`, `cite.open`, `cite.open-cite` |
| Keep a looked-up work, cite it, adopt a footnote or tidy a bibliography | `cite.create-reference`, `cite.add-citation`, `cite.update-citation`, `cite.update-bibliography` |
| Correct, merge, delete or export references (asks first) | `cite.update-reference`, `cite.merge-references`, `cite.delete-reference`, `cite.export-references` |

An agent must look a work up before keeping it and never fills bibliographic facts from memory; online lookup and Zotero checks are triggered only by a person. Full rules are in the [citations reference](../reference/cite.md) and [Cite sources](../guide/cite.md).

### Alone and on a phone

Private notes keep private reference records under separate keys that never merge into shared references and stay out of exported reference files. On phones and tablets, local Zotero is unavailable; search a `.bib` or CSL JSON export in the vault or kept references instead.

## Templates (`template`)

Starting recurring notes from scratch repeats the same headings, properties and setup tasks every week. Templates turn ordinary Markdown notes inside **Template folder** (falling back to Obsidian's or Templater's folder if blank) into reusable starters; 5 ready-made examples (meeting notes, design proposal, decision request, weekly report and a form log) can be installed directly when the folder is empty.

Run **New note from a template…** or **Insert a template…**, or pick a template from the `/` menu. Built-in placeholders for title, date, time and relative dates (such as `{{date+7d}}`) fill themselves in, while each named blank prompts once—as text, lines, date, choice, person or yes/no—beside a live preview.

Start a checkbox line with `- [ ] {{task}}` to create linked tasks with dates and assignees in the same run, unticking any you do not need. Templates can also hold an interactive form and its table, with blanks filled before writing. Run **Save this note as a template…** to turn an existing note into a template without changing the original, then open **Advanced settings** in **Writing and export**. Under **Templates of folders**, add the folder and template paths. A new empty note opens the nearest matching template for preview and insertion. Orbit skips folders that Templater handles.

### Templater syntax, safety and one-step undo

Orbit reads common Templater expressions (dates, titles, simple prompts and choices) as plain text and never runs embedded scripts, listing skipped parts in the preview. Private templates or nested includes cannot be copied into shared notes or team tasks, and outputs over 500,000 characters are refused whole rather than truncated.

Suppose Obsidian closes halfway through creating a note and its tasks from a template. Orbit records progress on this device so resuming finishes where it stopped without making duplicate tasks. One press of **Undo** (or `template.undo`) moves the new note to the trash or removes inserted text and undoes every task created in that run, leaving any note or task edited since untouched and naming it.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| List templates, inspect blanks and preview output | `template.list`, `template.get`, `template.open` |
| Create a note, insert into a note or save a template | `template.create-note`, `template.insert`, `template.create` |
| Undo a template run (asks first) | `template.undo` |

Through `template.insert`, a caller can also place the inserted template after a named block instead of at the end of the note. Full details are in the [templates reference](../reference/template.md) and [Begin notes from a template](../guide/templates.md).

### Alone and on a phone

In a personal workspace, template tasks can only be assigned to yourself or your local agents. All template dialogs and slash triggers work on desktop, tablet and phone.

## Properties (`property`)

Notes stay easy to read when their opening properties stay small and uniform while Orbit keeps tasks, comments and history in its own records. This module maintains an ordered property scheme per workspace, updates dates and authors on lasting edits, and previews batch tidying across older notes before touching a single file.

| Workspace | Default properties | Setting |
| --- | --- | --- |
| Team workspace | 7 fields: `added`, `updated`, `Author`, `Owner`, `Agent`, `Reviewer`, `Types` (or 4 fields, or none; agent notes require dates only) | **Properties of shared notes** |
| Personal workspace | 4 fields: `added`, `updated`, optional `Agent`, `Types` (or none) | **Properties of notes** |

Local note creation fills missing fields without overwriting values already present. After 1.5 seconds of net body edits, Orbit updates `updated` (and authors in a team when **Auto-record note authors** is on); undoing back to the original text reverses Orbit's property edit cleanly. Excluded folders stay untouched.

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

Every repair runs only when you choose it and enters as one step of **Undo**; under **More actions** you can apply the first repair across all fixable findings of the same kind in the current note. If a flagged passage is intentional, choose **Stop showing** to mute it on this device, or switch off individual rules under **Rules** (merge conflicts always stay checked) and bring muted items back anytime with **Show again**.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Check a note, folder, vault or draft text and list repairs | `lint.check` |
| Open the note checks panel | `lint.open` |

Full rule details are in the [note checks reference](../reference/lint.md) and [Check a note](../guide/check-note.md).

### Alone and on a phone

Note checks behave the same in personal and team workspaces and across desktop, tablet and phone.

## Export (`export`)

<!-- markdownlint-disable MD033 -->
<!-- picture: export -->
<p align="center">
  <img src="../assets/readme/plate-export-en.png" alt="Two export dialogs. Top: the autumn report as a PDF, its 2 A4 pages side by side, with paper size, orientation, pages and file size above them. Bottom: the recount summary as Markdown; a list at the right names what stays in the vault, four properties and three links to other notes that became plain words." width="100%"><br>
  <em>The preview shows what the file will look like. For Markdown, a list beside it names what stays in the vault; for PDF, a line below the preview names what it leaves out.</em>
</p>
<!-- markdownlint-enable MD033 -->

When a note needs to reach people outside Obsidian, export turns one note, a selection or a whole folder into PDF, Word or clean Markdown while leaving the original note untouched. It stays always on and continues working even if every optional module is switched off.

Run **Export this note** (or open export from the ribbon or file menu) to switch between PDF, Word and Markdown in one window. Direct commands also open **Export this note to Word**, **Export this note to Markdown**, **Export this note as last time** and **Copy as Markdown**.

For PDF, Orbit renders the note with Obsidian's live styling, waits for math, embeds and images, preserves selectable Chinese, Japanese and Korean text with font controls, and previews whole pages side by side. Below the preview, a line names what the PDF leaves out, and the notice after saving repeats it. Click a page to inspect it at reading size, click a page number to leave that page out, or type page ranges. Layout controls cover paper presets, custom sizes or one long page, margins, headers and footers, heading bookmarks, optional properties, wrapped code, wide-table shrinking and **Extra CSS for PDF export** (affecting exported PDFs alone). **Replace built-in PDF export** routes Obsidian's own PDF command to Orbit and remembers your dialog options and last save folder on this device.

For Word, Orbit writes portable `.docx` files and reports any differences before saving. For Markdown, choose **For whom** (GitHub or another editor or mail), save as a **Folder** or **ZIP archive**, pick which **Properties** to keep (none by default), and review **Source**, **Going along** and **Stays in the vault** before saving. To publish a note straight to a GitHub pull request or issue, see [Chapter 3](03-tasks-board-workflow.md#github-forge) and [Put a note on GitHub](../guide/publish.md).

### Freezing live parts and the privacy gate

<!-- markdownlint-disable MD033 -->
<!-- picture: export-gate -->
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../assets/readme/export-gate-en-dark.svg">
    <img src="../assets/readme/export-gate-en-light.svg" alt="On the left the note in the vault, on the right the exported file. The text goes out letter by letter, a chart keeps its result of now, an internal link becomes words, with other choices for PDF, and a mention loses its @. Hidden comments, margin comments and private embeds stay in the vault. The export to Markdown lists this beforehand." width="100%">
  </picture><br>
  <em>Only what is meant for others goes out. The export to Markdown lists beforehand what stays; for PDF, a line below the preview names what it leaves out; for Word, the differences stand under Options.</em>
</p>
<!-- markdownlint-enable MD033 -->

Before any file or clipboard copy leaves the vault, live parts freeze to what they show on that day. Interactive blocks keep their current values, Mermaid diagrams and heatmaps render as images on white paper, embedded items become title, state and date, and citations build one bibliography separate from ordinary footnotes.

At the same time, Orbit strips unchecked properties, hidden comments, margin comments, review lines, hidden markers, block IDs, queries, local addresses and link-card marks, and shows you what stayed behind before saving. Word and PDF exports stop if any needed note or attachment is private or cannot be confirmed as shared. In PDF, links to outside notes default to opening in Obsidian, which embeds the vault name and paths. Orbit therefore warns you above **Export** with **Preview linked notes** and **Keep the text only**, while **Options** adds path text and embedded previews. Quick export also opens the dialog whenever internal links would leave the vault; Word and Markdown always turn outside links into plain text.

### What an agent can do

| Purpose | Operations |
| --- | --- |
| Build clean Markdown with a list of omissions and inclusions (writes no file) | `export.get-markdown` |
| Open the export dialog or save remembered options | `export.open`, `export.remember` |

Clipboard copying (`export.copy-markdown`) is triggered only by a person. Full options are in the [export reference](../reference/export.md) and [Make a PDF, Word or Markdown file](../guide/export.md).

### Alone and on a phone

Export works identically in personal and team workspaces while enforcing private-file boundaries. On phones and tablets, Word `.docx` files and Markdown `.zip` archives save into the vault root with numbered suffixes on name collisions; on Obsidian 1.16 or newer with native printing, PDF exports one note at a time with standard paper presets and internal-link warnings (without page ranges, custom sizes, CSS headers and footers, PDF bookmarks or multi-note PDFs).

## Related pages

- [Chapter 1: How Orbit is built](01-architecture-kernel-store.md): where `Orbit-Ob/` stores lasting file keys and records, and how `lifecycle` archives or deletes notes.
- [Chapter 2: Devices, history and access](02-sync-history-security.md): edit rules on shared notes, private folder boundaries and sync conflicts.
- [Chapter 3: Tasks, decisions and review](03-tasks-board-workflow.md): tasks, decisions, statistics and GitHub publishing connected to notes and blocks.
- [Chapter 5: Comments and messages](05-collaboration-comments-messages.md): margin threads, passage anchors and `@` mentions that follow your text.
- [Reference index](../reference/README.md): full input fields, settings, refusal codes and platform support for every module.
