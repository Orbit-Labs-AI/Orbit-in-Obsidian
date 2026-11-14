---
added: 2026-11-15
origin: agent
status: review
---

# Navigation & Rich Content

English | [简体中文](../../zh-CN/orbit-collab/navigation-and-content.md) · [Architecture & contracts](../../../agent/orbit-collab/architecture-and-contracts.md)

> [!CAUTION]
> This guide was drafted by an agent from the verified Orbit Collab 0.1.0-dev.9 source code and is open for team review.

A shared workspace where humans write strategy notes and AI agents maintain technical specifications quickly becomes noisy inside a flat file tree. **Orbit Split View**, **Diagrams**, and **Orbit Cards** keep day-to-day reading and navigation effortless—separating human and agent spaces in the sidebar while turning diagrams and external links into crisp visual blocks.

## Orbit Split View: Three-Pane Workspace Navigation

### Upper, Middle, and Agent Panes

Instead of dumping dozens of top-level folders into one scrolling list, **Orbit Split View** organizes your left sidebar into three purpose-built zones:

- **Upper reference pane**: Pins foundational company, team, and handbook folders that everyone consults across projects.
- **Middle domain pane**: Focuses on one active functional area at a time—such as Engineering, Research, Operations, or Design—so deep folder hierarchies have room to breathe.
- **Bottom collapsible Agent section**: Groups English agent directories (specifications, memory, tools, templates, attachments, and collaboration stores) into a dedicated drawer you can expand when inspecting agent state and collapse during focused writing.

### Scrollable 26 px Folder Switcher

At the top of the middle pane sits a compact horizontal icon strip for switching between domain folders:

- **Consistent 26 px targets**: Every top-level domain folder renders as a crisp 26 px icon button with hover tooltips and active-folder highlighting, never shrinking into unreadable slivers when new folders are added.
- **Smooth horizontal navigation**: When a vault has more domain folders than fit across a narrow sidebar, you can scroll horizontally with a mouse wheel or trackpad, step left and right with subtle chevron buttons, and see remaining hidden folders at a glance via edge fade masks and a compact `+N` overflow badge.

### Right-Click Pane Options and Folder Menus

To keep pane headers clean and distraction-free, `0.1.0-dev.9` removes header clutter—there is no inline file-search button and no three-dot overflow icon crowding the toolbar. Instead, every control lives right under your cursor:

- **Pane options on right-click**: Right-click anywhere on a pane header bar, the folder switcher strip, or empty space inside a file list to open **Pane options**. From there you can create a **New folder**, switch sort order (alphabetical, modified time, created time, or natural `YYYY-MM-DD` date-prefix order), **Collapse all**, **Expand all**, or toggle **Auto-reveal current file**.
- **Full folder context menus**: Right-clicking any folder row or any icon in the 26 px folder switcher opens Obsidian's native folder menu—including peer plugin actions such as **Open project workspace** and **Bind GitHub repository…** from **Orbit Projects**.

### Review, Log, and Agent Content Switches

Quick filter switches let you reshape what appears in the file tree without moving files on disk:

- **To review filter**: Highlights pages awaiting human review (such as newly drafted `status: review` notes) so reviewers can clear pending drafts rapidly.
- **Logs visibility**: Shows or tucks away dated chronological log notes when you only want evergreen reference pages.
- **Agent docs visibility**: Controls whether agent-authored pages inside human folders stand out or blend quietly into your reading flow.

## Diagrams: Theme-Matched Visuals and Vault Blocks

### Pele 1.8 Mermaid Styling and Interactive Toolbar

Standard Mermaid diagrams often clash with Obsidian themes, clip wide labels, or turn unreadable when switching between light and dark mode. The **Diagrams** plugin upgrades every Mermaid code block automatically:

- **Pele 1.8 typography & palette**: Diagrams inherit clean Pele 1.8 font metrics, balanced connector contrast, and automatic light/dark adaptation without manual CSS tweaks.
- **Interactive inspection toolbar**: Hovering a rendered diagram reveals controls to pan and zoom large architectures, reset viewport fit, copy source or SVG output, and inspect complex flows comfortably without leaving the note.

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

When writing documentation in repositories that people read both on **GitHub** (Mermaid 12.2) and inside **Obsidian** (Mermaid 11.13), stick to portable diagram conventions:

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
- **Fast, bounded local caching**: Unfurled metadata caches locally with bounded background concurrency so reopening research-heavy notes renders instantaneously without re-fetching every URL.
