---
added: 2026-11-15
updated: 2026-12-23
origin: agent
status: review
---

# Navigation & Rich Content

English | [简体中文](../../zh-CN/orbit-collab/navigation-and-content.md) · [Architecture & contracts](../../../agent/orbit-collab/architecture-and-contracts.md)

> [!CAUTION]
> This guide was drafted by an agent from the verified Orbit in Obsidian Team 0.1.0-dev.20 source code and is open for team review.

A shared workspace where humans write strategy notes and AI agents maintain technical specifications quickly becomes noisy inside a flat file tree. **Orbit Split View**, **Diagrams**, and **Orbit Cards** keep day-to-day reading and navigation effortless—separating human and agent spaces in the sidebar while turning diagrams and external links into crisp visual blocks.

## Orbit Split View: Three-Pane Workspace Navigation

### Upper, Middle, and Agent Panes

Instead of dumping dozens of top-level folders into one scrolling list, **Orbit Split View** organizes your left sidebar into three purpose-built zones:

- **Upper reference pane**: Pins foundational company, team, and handbook folders that everyone consults across projects.
- **Middle domain pane**: Focuses on one active functional area at a time—such as Engineering, Research, Operations, or Design—so deep folder hierarchies have room to breathe.
- **Bottom collapsible Agent section**: Groups English agent directories (specifications, memory, tools, templates, attachments, and collaboration stores) into a dedicated drawer you can expand when inspecting agent state and collapse during focused writing. A pane's fold button stays out of sight and takes no room at the start of the pane's head until you point at the head's left edge or reach it with Tab; on a folded pane and on touch screens it stays shown.

The middle and Agent panes are created when you turn the split on, run **Show Agent section**, change the layout or the switcher in this device's settings, or on a new device's first start. On a new device the team's settings often arrive a moment after that first set-up; the set-up then adds the panes they ask for, once, so the middle pane appears without a restart (unless you closed the Agent pane). A synced setting creates no pane on any other device. Closing the Agent pane turns the split off, and Files then lists everything; closing the middle pane makes the upper pane list every switcher folder. Each pane keeps the height you give it on this device and for your account: drag the line between two panes, or focus it with Tab and use the arrow keys. The mark at the start of a pane's row folds that pane down to its row; the pane below it (or above it) takes the space, no other line moves, and unfolding brings back the height it had. From 0.1.0-dev.19 the mark stays hidden until the pointer nears the left end of the pane's head or the mark has keyboard focus; on a folded pane and on touch screens it always shows. Team layouts that arrive through **Orbit Sync** never change your heights.

### Scrollable 26 px Folder Switcher

At the top of the middle pane sits a compact horizontal icon strip for switching between domain folders:

- **Consistent 26 px targets**: Every top-level domain folder renders as a crisp 26 px icon button with hover tooltips and active-folder highlighting, never shrinking into unreadable slivers when new folders are added.
- **Smooth horizontal navigation**: When a vault has more domain folders than fit across a narrow sidebar, you can scroll horizontally with a mouse wheel or trackpad, step left and right with subtle chevron buttons, and see remaining hidden folders at a glance via edge fade masks and a compact `+N` overflow badge.

### Right-Click Pane Options and Folder Menus

To keep pane headers clean and distraction-free, there is no inline file-search button and no three-dot overflow icon crowding the toolbar. Instead, every control lives right under your cursor:

- **Pane options on right-click**: Right-click anywhere on a pane header bar, the folder switcher strip, or empty space inside a file list to open **Pane options**. From there you can create a **New folder**, switch sort order (alphabetical, modified time, created time, or natural `YYYY-MM-DD` date-prefix order), **Collapse all**, **Expand all**, or toggle **Auto-reveal current file**.
- **Full folder context menus**: Right-clicking any folder row or any icon in the 26 px folder switcher opens Obsidian's native folder menu—including peer plugin actions such as **Open project workspace** and **Bind GitHub repository…** from **Orbit Projects**.

- **Change section**: In a team vault, **Move to Agent section** and **Move to Human section** change the rules, not the note. If you cannot edit the rules, you can still move the note into an allowed folder whose section fits. When you rename a page or folder or drag it within its section, its rule follows once a maintainer's device syncs. This also works for renames outside Obsidian. If the same sync brings a new `.split-explorer` file, its rules take precedence. An exact path rule overrides a note's old `workspace` value without removing it. A vault without maintainers still uses the property.
- **Move or archive**: Relative links and embedded images keep their targets. Your hidden-item settings follow the folder unless the team controls them. If a sync is in progress, Split View waits before saving rules. If a rule save is refused, your draft stays in Settings.

### Review, Log, and Agent Content Switches

Quick filter switches let you reshape what appears in the file tree without moving files on disk:

- **To review**: The number and list include every page in the pane’s folders waiting for you, even in the Agent section or a hidden file type.
- **Logs visibility**: Shows or tucks away dated chronological log notes when you only want evergreen reference pages.
- **Agent docs visibility**: Controls whether agent-authored pages inside human folders stand out or blend quietly into your reading flow.

## Diagrams: Theme-Matched Visuals and Vault Blocks

### Mermaid and Pele Styling and Interactive Toolbar

Standard Mermaid diagrams often clash with Obsidian themes, clip wide labels, or turn unreadable when switching between light and dark mode. Obsidian draws every Mermaid code block itself: up to Obsidian 1.14 with its bundled Mermaid, from Obsidian 1.15 with Pele, its own renderer of Mermaid syntax (Pele 1.8 in Obsidian 1.15.0, Pele 1.13 in Obsidian 1.15.1). The **Diagrams** plugin keeps that renderer and changes what is around it:

- **Theme palette and sizing**: Diagrams take their colours and fonts from the current theme, are drawn natively in light and dark mode, and are sized to the space they have. The stylesheet was checked on screen with Pele 1.8; Pele 1.13 has not been checked on screen yet.
- **Interactive inspection toolbar & PNG copy**: A small button group at the top right of a diagram appears while the pointer is over it. It lets you copy the rendered diagram as a crisp 2× PNG image or open the full view (where you can zoom, pan, fit, show actual size, or copy as PNG); with Pele, a shrunk diagram can also be zoomed in the note. Right-clicking embedded SVG, WebP, GIF, AVIF, BMP, or TIFF images and choosing **Copy image** rasterizes them cleanly to PNG so clipboard copy works reliably on Obsidian 1.15.
- **Drawn when needed**: The renderer loads when the first note with a diagram opens, not at Obsidian's start. In a long note, diagrams draw as they come near the view, nearest first, and a diagram that fails shows its error without holding back the others.

### Vault-Only Heatmaps and Folder Maps

Inside Obsidian, **Diagrams** also supports two specialized fenced block types tailored for knowledge vaults:

- **Activity and metric heatmaps (`heatmap`)**: Renders calendar grids and intensity matrices directly from concise structured data inside vault notes.
- **Visual folder trees (`orbit-folders`)**: Generates clean annotated directory maps explaining where files belong inside a project or handbook area.

```text
Note on cross-platform rendering:
The `heatmap` and `orbit-folders` code fences are Obsidian vault extensions
provided by the Diagrams plugin. They render interactively inside Obsidian,
whereas GitHub's web Markdown viewer only renders standard Mermaid syntax.
```

### Writing Portable Diagrams for Both Obsidian and GitHub

When writing documentation in repositories that people read both on **GitHub** (Mermaid 12.2) and inside **Obsidian** (Mermaid 11.13 up to Obsidian 1.14, Pele from Obsidian 1.15), stick to portable diagram conventions:

- Use standard Mermaid diagram types (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `classDiagram`, `erDiagram`, `xychart-beta`) and reserve `heatmap` / `orbit-folders` for Obsidian-only vault pages.
- Use plain ASCII alphanumeric node IDs with quoted display labels (for example, `Sync["Orbit Sync"]`) so multilingual text and parentheses parse identically across engines.
- Omit hard-coded hex colors, `style` overrides, and `themeVariables` blocks so **Diagrams** and GitHub's native light/dark themes both keep full text contrast.

## Orbit Cards: Rich External Link Previews

### Supported Sources: X, GitHub, and Web Pages

Raw URLs break reading momentum when referencing external context in product specs or competitive research. **Orbit Cards** transforms standalone links or card blocks in Reading View and Live Preview into structured visual cards:

- **X (Twitter) posts**: Displays author name, handle, post copy, media thumbnails, and timestamp cleanly without loading third-party tracking scripts.
- **GitHub repositories, issues, and pull requests**: Surfaces repository descriptions, language/star badges, or issue/PR status and number at a glance.
- **General web articles**: Extracts page title, site favicon, summary description, and cover image into a compact editorial bookmark card.

### Drag-Resize Widths and Local Metadata Caching

- **Interactive width handles**: Drag the side handle on any rendered card to resize it smoothly beside surrounding prose; your chosen width persists cleanly in the note.
- **Fast, bounded local caching**: Unfurled metadata caches locally with bounded background concurrency so reopening research-heavy notes renders instantaneously without re-fetching every URL. Cards remember their heights, also across restarts, so the scrollbar of a long note does not jump, and the cache file stays under about 2 MB. **Refresh cards in this note** asks again for the note's cards and keeps them on screen meanwhile.
- **Clear failures**: Cards load through Obsidian's own network requests, so X posts and GitHub cards also load behind a proxy or fake-IP DNS. A card that gets no answer shows its failure with **Retry** after 20 seconds at most, and the cards behind it do not wait. A GitHub card that failed because GitHub could not be reached or because your request quota ran low loads by itself as soon as **Orbit Projects** gets an answer again and the quota is back. A web address that resolves into a private or reserved network is not loaded, and the card says why.
