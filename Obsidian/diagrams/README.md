# Diagrams

English | [简体中文](README.zh-CN.md) · [Product guide](../../docs/human/en-US/orbit-collab/navigation-and-content.md) · [Agent specifications](../../docs/agent/orbit-collab/README.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Obsidian](https://img.shields.io/badge/Obsidian-%3E%3D1.14.0-7C3AED?logo=obsidian&logoColor=white)](#requirements)

**Mermaid diagrams in calm colours from your theme, sized to the space they have.**

Diagrams is an Obsidian plugin. Obsidian draws every ` ```mermaid ` block itself: up to 1.14 with the Mermaid build it bundles (Mermaid 11.13.0 in Obsidian 1.14.5), from 1.15 with Pele, its own renderer of Mermaid syntax (Pele 1.8.0 in Obsidian 1.15.0, Pele 1.13.0 in Obsidian 1.15.1). Diagrams keeps that renderer and changes what is around it: the colours, the size of each diagram, a full-size view, and one diagram type that Mermaid lacks, the heatmap. It is bundled from `src/` into `main.js` by `Obsidian/orbit-collab-core/build.mjs`; `styles.css` holds the plugin's own rules. Obsidian's renderer is not loaded at startup: Diagrams waits until the first note with a diagram opens, or until a check needs it. From suite 0.0.5 on (Diagrams 0.0.2) it is part of the Team edition of Orbit in Obsidian, [Orbit in Obsidian Team](../orbit-collab-core/README.md); it also works on its own.

- [What it does](#what-it-does)
- [With Obsidian 1.15 and Pele](#with-obsidian-115-and-pele)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Heatmaps](#heatmaps)
- [Folder maps](#folder-maps)
- [Settings and commands](#settings-and-commands)
- [Data and privacy](#data-and-privacy)
- [Development and tests](#development-and-tests)
- [Limitations](#limitations)
- [Uninstalling](#uninstalling)

## What it does

This list describes Diagrams with Mermaid (Obsidian 1.14). [With Obsidian 1.15 and Pele](#with-obsidian-115-and-pele) says what stays the same there and what changes.

- **Colours from your theme.** The palette is read live from the current Obsidian theme: background, normal, muted and faint text, accent colour, and the text and monospace fonts. Diagrams are drawn natively in light and in dark mode, instead of Obsidian's colour inversion, and each one sits in a quiet frame. When you change the theme or switch between light and dark, the diagrams on screen are drawn again in place at once, and the others when you scroll to them.
- **Five style classes, no `classDef` needed.** `accent`, `ok`, `warn`, `crit` and `muted` work on flowchart nodes, states, classes, entities, blocks, mindmap nodes and requirements (see [Usage](#usage)).
- **Charts in a colour-blind-safe order.** Pie, XY, Sankey, radar, Venn, Git graph, journey and quadrant charts use eight series colours in a fixed order: blue, orange, aqua, yellow, magenta, green, violet, red. Architecture icons, C4 boxes, the Gantt grid and Sankey nodes are recoloured to the theme as well.
- **Your own colours stay.** Colours that an author sets with `style` or `classDef` win, because Mermaid writes them inline with `!important`.
- **Sized to fit.** Each diagram is cropped to its drawing and scaled to the width it has:
  - small diagrams grow, up to the **Largest enlargement** (115 % by default); charts with a fixed drawing size do not grow;
  - tall diagrams shrink to the **Tallest diagram** share of the visible height (85 % by default);
  - text never goes below the **Smallest text size** (11 px by default). It may go up to 10 % lower to avoid scrolling, and pie, quadrant, radar and Venn charts, which have few labels, may shrink to half size;
  - in Reading view, a diagram too wide for the line may extend into the pane margins (**Wide diagrams use the pane**);
  - a left-to-right flowchart that would need scrolling is drawn top-down, and turns back when there is room again (**Turn wide flowcharts**);
  - as a last resort the diagram scrolls sideways inside its frame, with faded edges.
- **Charts drawn for their width.** Gantt, XY, Sankey, packet and heatmap charts are drawn for the width they fill, and drawn again when that space changes by more than 6 %. A narrow Gantt chart labels every other date.
- **Full view.** A button at the top right of each diagram (shown on hover; always shown on touch devices) opens it full size. Use the wheel or a pinch to zoom and drag to pan. The buttons zoom out, fit the window, show the actual size and zoom in; `+` or `=` zoom in, `-` zooms out, `0` fits; a double-click switches between fit and actual size.
- **A heatmap diagram type.** A `heatmap` block draws a table of numbers as coloured cells, with values, hover details and a legend. See [Heatmaps](#heatmaps).

## With Obsidian 1.15 and Pele

Obsidian 1.15 replaced Mermaid with Pele. Pele reads Mermaid syntax (that of Mermaid 12.1), lays diagrams out itself and paints them with CSS variables. Diagrams finds out which renderer runs and keeps the same look with both:

- **The same palette, in CSS.** Node, group, line and label colours are mixed from the theme's text and background as in the Mermaid version, and so are the five style classes, the frame and the sequence details (dashed lifelines, activations in the accent colour, notes in the warn colour). Charts use the same series colours; timeline, treemap and quadrant charts use soft tints of them. Light and dark mode and theme changes apply at once, without drawing again.
- **The same proportions.** Diagrams are drawn with 14 px text, as before, and sequence diagrams name their actors once, at the top. A diagram's own front matter still overrides both.
- **Pele fits diagrams itself.** A diagram wider than its space is laid out for that width (labels wrap; below 640 px a left-to-right flowchart turns top-down) and shrinks to fit. A shrunk diagram can be zoomed with Ctrl or ⌘ and the wheel, a pinch, a double-click or the zoom buttons, and dragged while zoomed. The size settings of the Mermaid version therefore do not apply and are hidden; their values are kept for devices that still run Obsidian 1.14.
- **Buttons only when wanted.** Pele's zoom buttons and the full-size button form one small group at the top right of the diagram. It appears only while the pointer is over the diagram or the keyboard is in it, so it never covers a diagram that you are reading. On touch screens it stays, faint.
- **Drawn when you reach them.** In a note, Pele draws a diagram only when it comes within 300 px of the visible part, so a long note opens faster; hover previews, canvases and printing draw at once. Diagrams that come into view together draw nearest first, a few per frame, and one that fails shows its error without holding back the others. After a theme change, a change of Diagrams' settings or **Redraw diagrams**, the diagrams on screen draw again at once and the others when you scroll near them.
- **Full view and heatmaps as before.** The full view shows the whole diagram, also while it is zoomed in the note. Pele does not know the heatmap, so Diagrams draws heatmap blocks itself, for their width and in the theme's colours.

## Requirements

- Obsidian 1.14.0 or newer. Obsidian 1.14 bundles Mermaid 11; Obsidian 1.15 draws with Pele. The plugin is not desktop-only, but it has only been checked on desktop.
- Obsidian 1.14 asks you to trust a vault before it renders Mermaid diagrams. Diagrams does not change that: in a vault that is not trusted, nothing is drawn. Obsidian 1.15 no longer asks.

## Installation

In a team vault that runs the Team edition of Orbit in Obsidian, such as TeamHub, the suite installs Diagrams: it is installed and updated with the other suite plugins ([build, install and distribution](../orbit-collab-core/README.md#build-install-and-distribution)), and Orbit Sync shares its build with every member. In other vaults, install it on its own.

Build from the repository root and copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/orbit-diagrams/`, or let the script do it:

```sh
git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
cd orbit-tools
node Obsidian/orbit-collab-core/build.mjs
./Obsidian/diagrams/install.sh /path/to/vault
```

Then, in Obsidian, open **Settings → Community plugins**, reload the list of installed plugins (or restart Obsidian) and turn on **Diagrams**. Open notes are drawn again straight away. Updating works the same way; the script never touches the vault's `data.json`. Restart Obsidian, or turn the plugin off and on, to load a new version. Mermaid keeps the heatmap type it loaded first until Obsidian quits; from 0.0.1 on, that type always draws with the plugin that runs, but after an update from a build older than 0.0.1, heatmaps use the new code only once Obsidian restarts.

## Usage

Write Mermaid as usual. Every ` ```mermaid ` block in Reading view and Live Preview gets the theme and the fitting; nothing in the note changes.

Mark nodes with a style class instead of writing a `classDef`:

````markdown
```mermaid
flowchart LR
  A[Request]:::accent --> B{Review}
  B -->|approved| C[Merge]
  B -->|changes| D[Revise]
  class C ok
  class D warn
```
````

| Diagram | How to apply a class |
| --- | --- |
| Flowchart | `A:::accent` or `class A accent` |
| State | `A:::accent` or `class A accent` |
| Class | `cssClass "A" accent` or `class A:::accent` |
| Entity relationship | `E:::accent` |
| Block | `class a accent` |
| Mindmap | `:::accent` on the line after the node |
| Requirement | `class r accent` |

`accent` uses the theme's accent colour, `ok` green, `warn` yellow, `crit` red, and `muted` a dashed outline with muted text.

## Heatmaps

Mermaid has no heatmap, so Diagrams adds one:

````markdown
```mermaid
heatmap
  title Review load (hours)
  columns [Mon, Tue, Wed, Thu, Fri]
  row yhyfhgs [3, 5, 0, 2, 8]
  row "Second row" [1, -, 4, 6, 2]
  scale 0 --> 8
  colors sequential
  unit h
```
````

| Line | Meaning | Default |
| --- | --- | --- |
| `heatmap` | First line of the block | Required |
| `title …` | Title above the grid | None |
| `columns [a, b, …]` | Column labels; quote a label that contains a comma | Required |
| `row Label [1, 2, …]` | One row: a label (quoted if it has spaces) and one value per column; `-` or an empty entry is a missing value | At least one row |
| `scale low --> high` | The values at the two ends of the colour scale | The data's range; `sequential` and `risk` scales start at 0 when every value is positive |
| `colors sequential` / `diverging` / `risk` | One-colour ramp; two colours around a centre; green to red | `sequential` |
| `center x` | The centre of a `diverging` scale | 0 when the data crosses 0, otherwise the middle of the scale |
| `values on` / `off` | Write each value in its cell | On when cells are wide enough and there are at most 16 columns |
| `unit …` | Suffix for values in hover details and the legend | None |
| `accTitle: …`, `accDescr: …` | Accessible title and description | None |

Each cell shows its value; a missing value shows a dash. Hovering a cell shows its row, column and value. A row label longer than the label column is shortened with an ellipsis; hovering it shows the full label. A legend under the grid shows the scale. Lines starting with `%%` are comments; a line that cannot be read, or a row with the wrong number of values, shows an error that says what is wrong.

A heatmap is drawn only by Obsidian with this plugin. GitHub and other Mermaid renderers show an error instead, so use heatmaps only in notes that stay in the vault. While the plugin is turned off, a heatmap block shows an error that says so.

## Folder maps

A code block with the language `orbit-folders` draws the vault's folders as a tree from left to right, and draws it again while the note is open whenever a folder is created, deleted or renamed (gathered for 0.4 s), and when Orbit Split View's panes change:

````md
```orbit-folders
root: 团队
depth: 3
agent: top
```
````

- **Options**, one `key: value` per line, all optional; an empty block draws the whole vault:
  - `root: <folder>`: draw only that folder and what is below it. Default: the vault root.
  - `depth: <n>` or `depth: all`: how many levels below the root. Default: all.
  - `agent: top`, `none` or `all`: how much of the Agent section to draw: only its top-level folders (the default), nothing, or everything below them.
- **Folders only.** Files are never drawn, nor are dot folders, `Archive/` and `私有/` at the vault root, on any device. A `root` at or below a dot folder, `Archive/` or `私有/` draws nothing but its not-found node.
- **A root in the Agent section** draws every level with `agent: all`, one level with `agent: top` and only the root with `agent: none`; `depth` applies with `all`.
- **Panes.** While [Orbit Split View](../split-explorer/README.md) runs in its Panes layout, a map of the whole vault puts the top-level folders into one group per pane, **Upper**, **Middle** and **Lower (Agent)** (上层, 中层, 下层（智能体）), as Split View's `api.paneFolders()` gives them; below a Human area, folders that are entirely in the Agent section are left out. Without Split View, or in another layout, there is one group with every top-level folder.
- **Records and audits** (Split View's `record:` and `audit:` lines) are drawn with a dashed outline.
- **Drawing.** The map is a Mermaid flowchart (`flowchart LR`, synthetic node ids, quoted labels) drawn by the same renderer as a ` ```mermaid ` block, Pele on Obsidian 1.15 and Mermaid on 1.14, so it has the Orbit look, fitting, the full-size view and dark mode. A new drawing is laid out over the old one and takes its place once drawn, so the map does not flash; a zoom of the old drawing is not carried over.

## Settings and commands

**Settings → Diagrams** applies every change to open notes straight away.

| Setting | What it does | Default |
| --- | --- | --- |
| **Look** | | |
| Orbit theme | Draw diagrams in colours read from the current theme, in light and dark mode, inside a quiet frame. When off, Obsidian's own colours return | On |
| Full-size button | Show the button that opens a diagram with zoom and pan | On |
| **Size** (Mermaid only; hidden while Obsidian draws with Pele) | | |
| Fit to the space | Crop each diagram to its drawing and scale it to the width and height it has. When off, Obsidian's own sizing returns | On |
| Wide diagrams use the pane | In Reading view, a diagram too wide for the line may extend into the pane margins | On |
| Turn wide flowcharts | Draw a left-to-right flowchart top-down where it would need scrolling; turn it back when there is room | On |
| Largest enlargement | How far small diagrams may grow, 100–160 % | 115 % |
| Tallest diagram | Share of the visible height a diagram may take, 40–100 %; taller diagrams shrink, down to the smallest text size | 85 % |
| Smallest text size | 8–14 px; below it a diagram keeps its size and its frame scrolls | 11 px |
| **Other** | | |
| Language | Follow Obsidian, English or 简体中文, for the settings page and the buttons. While Orbit Identity runs, the language follows its setting | 简体中文 |
| Reset settings → **Reset** | Restore every setting to its default | — |

Command: **Redraw diagrams** draws every open diagram again, for example after editing a CSS snippet. The diagrams on screen are drawn at once and the others when you scroll to them, with Mermaid and with Pele.

**In the Team edition of Orbit in Obsidian.** Diagrams works on its own and adapts when the other Orbit plugins run: the language follows Orbit Identity's (and changes live), and where Orbit Sync shares this plugin's settings with the team, as in TeamHub, all of its settings are team settings (a team configuration may instead share only some of them, or keep some on each device). The settings page says who manages them and marks each one with **Team**; on a member's device they cannot be changed there, and new team values apply at once, without reloading the plugin: a change to the theme or fitting draws diagrams again, other changes lay them out again.

### Checking diagrams

Scripts and agents can check whether diagrams render without opening the note. Given a vault path, `app.plugins.plugins['orbit-diagrams'].api.check(pathOrText)` renders every ` ```mermaid ` block of that note; given Mermaid source text, it renders that one diagram. It renders exactly as notes are drawn and resolves to:

```js
{ path, engine, blocks, failed, results: [{ line, ok, type } | { line, ok: false, error, errorLine, errorColumn }] }
```

`engine` is `pele` (Obsidian 1.15 and later) or `mermaid`. The check loads the renderer when it needs it, and a check that cannot run (for example a note it cannot read) ends with one failed result instead of leaving the report pending. In folder maps it also reports a `root` at or below a dot folder, `Archive` or `私有`, and `agent: none` below an Agent root, as errors. `line` is the line where the block starts; `path` is `null` for a source. Blocks inside callouts and quotes are checked too. A path that names no note, or a folder, gives one failed result with `line` 0 that says so. With Pele, `error` names the position and what was expected, and a syntax error also gives `errorLine`, the line in the note (or in the given source) where it is, and `errorColumn` when Pele knows it. Like Obsidian 1.14, the check draws nothing in a vault that this device does not trust yet, and says so. Checks never take the place of the drawings kept for redrawing. The last result also stays in `window.orbitDiagramsCheck`, because `obsidian eval` does not wait for promises. With the Obsidian CLI, start the check, then read the result a few seconds later:

```sh
obsidian vault=<name> eval code="app.plugins.plugins['orbit-diagrams'].api.check('folder/note.md')"
obsidian vault=<name> eval code="JSON.stringify(window.orbitDiagramsCheck)"
```

## Data and privacy

- Diagrams makes no network requests, and no data leaves the device.
- Settings are stored in `.obsidian/plugins/orbit-diagrams/data.json`. Where Orbit Sync shares them, it syncs that file's values with the team. Diagrams writes no Orbit collaboration records.
- Diagram sources are kept in memory only, so that diagrams can be drawn again after a theme or width change. Notes are never changed.

## Development and tests

Diagrams is bundled from `src/` into `main.js` and `styles.css` by `node Obsidian/orbit-collab-core/build.mjs`. Node.js 22.19 or newer runs the checks:

```sh
cd Obsidian/diagrams
npm test
```

`npm test` checks the syntax of `main.js` (`node --check`) and of the installer (`bash -n install.sh`) and runs the Node tests in `test/` (46 at the end of 0.1.0-dev.12), which load the modules of `src/` on a stub host: lazy loading of the renderer, deferred mounts, folder maps, the check API, heatmap text and the diagnostics. There are no automated rendering tests. Rendering was checked by hand in two ways: in a headless render harness that loads Obsidian 1.14.5's own app CSS, the Things theme and Obsidian's Mermaid 11.13.0 bundle, covering all 28 diagram types in light and dark mode, in panes 390, 900 and 1,500 px wide, with Reading view and Live Preview layout; and in an isolated Obsidian test vault on desktop. In that vault the checks covered Reading view and Live Preview; a switch between light and dark mode, after which every diagram was drawn again, including drawings Obsidian recycled; a 480 px window with the sidebar collapsed, where wide flowcharts turned top-down, width-driven charts were drawn again and the rest scrolled; the full view, opened in the first session (the sequence markers of its copy were then verified in the harness); and the check API. An independent code review before the first release found an endless redraw of width-driven charts in narrow panes or with the theme off, and other problems; all were fixed and checked again in a second isolated session: width-driven charts settle at the width of their line (or the 200 px minimum) with the theme off in a 480 px window and in a 180 px line, turning **Fit to the space** off leaves no scroller or margin behind, note links in flowchart nodes survive a redraw, the full view's copy has ids of its own, heatmaps are drawn by the running plugin after it was turned off and on and show an error while it is off, and the check API reports missing notes, folders and blocks inside callouts. Mobile Obsidian is untested; pinch zoom in the full view is untested on a touch screen. The [development guide](docs/development.md) maps the code and describes how the plugin hooks into Obsidian's Mermaid and Pele and how to check a change.

The Pele version (Obsidian 1.15) was checked in two ways as well. A headless harness loads Obsidian 1.15.0's app CSS, the Things theme, TeamHub's CSS snippets and Obsidian's Pele 1.8.0 bundle, and runs `main.js` itself through a small stand-in for the `obsidian` module, mounting each diagram the way Obsidian does. It covered every type of the team's syntax reference (24 Mermaid types and the heatmap) in light and dark mode, the button group on hover, zoom, the full view opened while zoomed, a block switched between a heatmap and a flowchart, the check API with broken sources, the theme switch and unloading. Then one isolated Obsidian 1.15.0 test vault on desktop: the plugin wrapped Pele; six diagrams in Reading view were mounted through it, with 14 px text, actors shown once and the heatmap drawn; the full view opened; the check API reported all six blocks; in Live Preview the full-size button and the zoom buttons sat left of the code block's edit button without overlap; dark mode applied and the heatmap was drawn again; turning the plugin off gave Obsidian's own drawings back (16 px text, actors shown twice, an error for the heatmap) and turning it on again gave the plugin's. Screenshots of Live Preview and dark mode were not taken in that vault, because a full view stayed open over them; both were looked at in the harness.

From suite 0.0.5 on, Diagrams is developed on the `orbit-collab` branch and released with Orbit in Obsidian Team under the tag `orbit-collab-v<suite version>`, following the suite's [development conventions](../orbit-collab-core/docs/development.md) and the [release workflow](../../docs/releases.md). The `diagrams` branch, which carried it up to `diagrams-v0.0.1`, was deleted on 2026-10-29; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines).

## Limitations

- Diagrams drawn by other plugins that bring their own copy of Mermaid are not themed or fitted.
- The stylesheet relies on the class names of Mermaid 11.13 and of Pele 1.8. Obsidian 1.15.1 ships Pele 1.13.0, which was not checked on screen; a newer renderer may change the class names, and some parts may then lose their theme colours.
- Diagrams no longer sets the classes `orbit-diagrams-pending` and `orbit-diagrams-scroll`; a CSS snippet that targets them no longer applies.
- With Pele the layout is Pele's own: the same source can be laid out differently than by Mermaid in Obsidian 1.14 or on GitHub.
- With Pele, a diagram whose front matter sets a `sequence` section replaces the plugin's sequence defaults, so its actors are shown at the bottom again; Pele merges front matter over defaults one section at a time.
- With Pele, C4 diagrams keep Pele's neutral look; with Mermaid they are themed coarsely: people and systems in a darkened accent, external ones in grey.
- Sankey node names must be ASCII, a limitation of Mermaid 11.13.
- Colours that an author sets with `style` or `classDef` always win over the theme.
- Heatmaps render only in Obsidian with this plugin.
- With Mermaid, Live Preview does not extend wide diagrams into the pane margins; they shrink or scroll instead. With Pele no diagram extends into the margins.
- Changing the language renames the command after Obsidian restarts.
- With Pele, exporting a note to PDF while some of its diagrams have not been drawn yet is unchecked. With Mermaid, reused drawings depend on Obsidian 1.14's render IDs, and Obsidian 1.14 was not checked live for this build.
- Mobile Obsidian is untested.

## Uninstalling

Turn the plugin off in **Settings → Community plugins** and delete `<vault>/.obsidian/plugins/orbit-diagrams/`. Obsidian's default rendering returns at once; notes are not changed.

## License

[MIT](../../LICENSE)
