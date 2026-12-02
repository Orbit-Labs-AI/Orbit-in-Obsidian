# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

All notable changes to Diagrams, newest first. A routine release raises only the last version number; see the [design and iteration guidelines](../../CONTRIBUTING.md#design-and-iteration-guidelines).

## Unreleased

Toward Orbit Collab 0.1.0 (not released; the changes below are part of its development builds, the newest being 0.1.0-dev.12). Obsidian 1.15 draws diagrams with its own renderer, Pele, instead of Mermaid; Diagrams now gives Pele's diagrams the look of the Mermaid version, and Pele's zoom buttons show only when wanted.

### Development build 0.1.0-dev.12

#### Improved

- Obsidian no longer loads the diagram renderer at startup; it loads when the first note with a diagram opens, or when a check needs it.
- Open notes are no longer rendered a second time right after startup.
- Diagrams of a long note that come into view together draw nearest first, frame by frame; after a theme change, a change of Diagrams' settings or Redraw diagrams, the diagrams off screen redraw when you scroll near them (also with Pele).
- Switching windows or focus relabels buttons and redraws folder maps only when the language actually changed.
- Button hover and press feedback finishes within 80 ms, and a diagram's button group appears within 100 ms.
- On Obsidian 1.14, tooltips, menus and notices no longer make Diagrams scan the whole page.

#### Fixed

- Folder maps rooted at `私有/`, `Archive/` or a dot folder no longer draw the folders inside them; they draw only the not-found node.
- Folder maps rooted in the Agent section no longer draw one level only and ignore `depth` and `agent: all`.
- A diagram that failed to draw no longer leaves the diagrams that came into view with it blank or stops heatmaps from following the theme; the failed diagram shows its error.
- Heatmap labels no longer keep the fallback font's widths after web fonts load.
- Folder maps in a pop-out window update, and the full view fits, while the main window is minimised.
- A reused heatmap block no longer keeps the old heatmap after the plugin is turned off.
- Team settings that Orbit Sync wrote while Diagrams was loading are no longer ignored.

#### Changed

- Diagrams no longer sets the classes `orbit-diagrams-pending` and `orbit-diagrams-scroll`, so CSS snippets that target them no longer apply.

#### For agents and developers

- The check API loads the renderer when it needs it; a check that cannot read its note ends as `done` with the error; folder maps rooted at a dot folder, `Archive` or `私有`, and `agent: none` below an Agent root, are reported as errors.
- Diagnostics reach sinks of version 2 and later; new records `diagrams.mount-error`, `diagrams.renderer-error` and `diagrams.renderer-mismatch`, and `diagrams.heatmap-error` also covers a failed theme refresh.
- `npm test` runs Node tests on the modules of `src/` besides the syntax checks.

### Added

- **Non-configurable Pele wrapper fix and 6.5x faster diagram parsing/checks (0.1.0-dev.9).** Fixed `pele.js` and `check.js` when Obsidian 1.15 exposes `globalThis.pele` as a non-configurable getter or frozen namespace, and added bounded LRU caches for heatmap parsing and `api.check` runs (6.5x benchmark speedup).

- **Folder maps.** A ` ```orbit-folders ` block draws the vault's folders (or one subtree: `root:`, `depth:`, `agent: top|none|all`) as a left-to-right flowchart through the same renderer as ` ```mermaid ` blocks, grouped by Orbit Split View's panes when it runs, and draws it again in place when folders change or the panes change.
- **Obsidian 1.15 and Pele.** The plugin finds out which renderer Obsidian uses. With Mermaid (Obsidian 1.14) nothing changes. With Pele it wraps Pele's `mount`, which Obsidian calls for every diagram it shows, and restores it when the plugin unloads.
- **The Orbit theme in CSS.** With Pele the theme is a stylesheet: the palette of the Mermaid version (nodes, groups, lines and labels mixed from the theme's text and background in OKLab), the frame, the style classes `accent`, `ok`, `warn`, `crit` and `muted`, the sequence details (dashed lifelines, activations in the accent colour, notes in the warn colour, quiet frames and numbers) and the colour-blind-safe series, with soft tints in timeline, treemap and quadrant charts and the critical tasks of Gantt charts. It follows light and dark mode and theme changes without drawing again.
- **The proportions of the Mermaid version.** While the theme is on, Pele draws diagrams with 14 px text and sequence diagrams without the second row of actors at the bottom; a diagram's front matter can still set either.
- **Heatmaps with Pele.** Pele does not know the `heatmap` type, so the plugin draws heatmap blocks itself, for their width, again when the width changes by more than 6 % or the theme's colours change, and switches a block between Pele and the heatmap when Obsidian reuses it for other text.

### Changed

- **Buttons with the suite's measures (0.1.0-dev.6).** The full-size button sits in a small floating group over the diagram (also without Pele), the full view's zoom buttons are 28 px icon buttons, and **Reset** in the settings is a 28 px secondary button, all with the Orbit UI kit's hover, press and focus states, also when Orbit Identity is off.
- **Zoom buttons only when wanted.** Pele's zoom buttons and the full-size button form one small, borderless group at the top right of a diagram that appears only while the pointer is over the diagram or the keyboard is in it (on touch screens it stays, faint). Before, Pele's buttons stayed in a bordered box over every shrunk diagram and covered part of it. A press on the full-size button never pans or zooms the diagram.
- **Full view.** With Pele, the full view copies the whole diagram, also while it is zoomed in the note, and keeps the colour variables it is painted with.
- **Check API.** With Pele, `api.check` draws each block with Pele, as notes do, and reports `engine` (`pele` or `mermaid`); an error names its position and what was expected, with `errorLine` (the line in the note or the given source) and `errorColumn`. It no longer fails with "this.mermaid.detectType is not a function", and with Pele it needs no vault trust.
- **Settings.** With Pele the size settings are hidden, because Pele fits and zooms diagrams itself; their values are kept. The body classes that the stylesheet waits for are set in popout windows too.
- **Drawn when near the view (0.1.0-dev.4).** With Pele, a diagram in a note (Reading view or Live Preview) is drawn only when it comes within 300 px of the visible part; hover previews, canvases, printing and other temporary renders still draw at once. Resizing the window no longer lays out every diagram again, since Pele fits its drawings itself.
- **Mermaid drawings reused (0.1.0-dev.4).** With Mermaid (Obsidian 1.14), finished drawings are kept by source, theme colours and settings (about 8 MB, the oldest go first) and reused when a note opens again, the view switches or an earlier width returns. Diagrams with `click` lines and check renders are never kept; the store is cleared when settings or the theme change. Width-driven charts (Gantt, XY, Sankey, packet, heatmap) draw again for a new width only after it held for 250 ms and are scaled until then.
- **Less work for colours and maps (0.1.0-dev.4).** The theme's colours are read once per window and theme change, and theme events are gathered for 120 ms. Folder maps draw again only while on screen; with Pele the shown drawing updates in place, file-only events are ignored, and a change of Orbit Split View's panes redraws a map only when its text changed. A heatmap update with the same text is skipped.
- **Measured (0.1.0-dev.4).** In an isolated Obsidian 1.15 vault (40 notes, 121 diagrams of 9 kinds), opening a note of 10 diagrams draws 4 at once instead of 9 in Reading view (3 instead of 6 in Live Preview); after garbage collection the page holds 3,498 DOM nodes instead of 8,116.
- **Diagnostics (0.1.0-dev.4).** While Orbit Collab provides the suite's diagnostics, slow mounts, renders, heatmaps and folder maps (100 ms or more) and their errors (the diagram type or error name only) are reported.
- **Less work while you work (0.1.0-dev.5).** With Pele, the full-size button is added by each diagram as it is drawn, and nothing watches every change of the page any more. With Mermaid, layout reads all sizes before it writes any; moving a sidebar or splitting a pane lays out only the diagrams of the panes that changed, and a window resize lays them out only when the window's height changed. After a theme change or **Redraw diagrams**, diagrams on screen are drawn first and the others when you scroll to them. Changing a setting that only places diagrams keeps the stored drawings. Folder maps sort with one shared collator and ignore the folder events of Obsidian's start-up.
- **Team settings by key (0.1.0-dev.5).** Where Orbit Sync's team configuration shares only some of Diagrams' settings (`policy: keys`), only those are marked **Team** and locked on members' devices; the others stay editable.

### Fixed

- **Heatmaps no longer hold closed notes (0.1.0-dev.4).** With Pele every heatmap ever mounted stayed in memory with its resize observer, which kept the pages of closed notes alive; a heatmap that leaves the page now stops observing.
- **Folder maps and renamed folders (0.1.0-dev.4).** Folder maps find the panes' folders without regard to case (`memory/` matches `Memory/`), so a renamed agent folder stays in its group.
- **Folder maps no longer stay blank (0.1.0-dev.5).** A map that left the page while it was drawn, or whose drawing failed, is drawn again when it comes back into view or the folders change.
- **Heatmaps in popout windows with Mermaid (0.1.0-dev.5).** With Obsidian 1.14, a heatmap in a popout window is drawn; before, it stayed empty.
- **Fewer observers left behind (0.1.0-dev.5).** With Mermaid, diagrams of closed notes that waited to be shown are no longer watched, and pane sizes in popout windows are watched by an observer of that window. With Pele, a diagram that waited when the plugin was turned off is drawn by Obsidian alone instead of being watched again.
- **Pele is wrapped, not copied (0.1.0-dev.5).** The plugin's `pele` object inherits from Obsidian's Pele instead of being a frozen copy, so properties that Pele or Obsidian add later are still there and writing to it no longer throws.

## 0.0.2 — 2026-10-27

Diagrams joins the Orbit collaboration suite and ships with Orbit Collab 0.0.5.

### Added

- **Suite language.** While Orbit Identity runs, the settings page and the buttons follow the suite's language, which is set in Orbit Identity. The plugin's own language setting applies otherwise.
- **Team settings.** In a vault where Orbit Sync shares Diagrams' settings, the settings page says who manages them and marks each team setting **Team**. On a member's device these controls are off, so every member sees diagrams the same way.
- **Settings from other devices apply at once.** When Orbit Sync writes the team's settings, open diagrams are drawn or laid out again straight away, without a restart.

## 0.0.1 — 2026-10-27

The first version: Obsidian's own Mermaid diagrams in colours from your theme, sized to their space, with a full-size view and a heatmap type.

### Added

- **Orbit theme.** Diagrams are drawn in colours read live from the current Obsidian theme (background, text, muted and faint text, accent, text and monospace fonts), natively in light and dark mode instead of Obsidian's colour inversion, inside a quiet frame. Theme changes redraw open diagrams in place.
- **Style classes.** `accent`, `ok`, `warn`, `crit` and `muted` work without a `classDef` in flowcharts, state, class, entity relationship, block, mindmap and requirement diagrams.
- **Chart colours.** Pie, XY, Sankey, radar, Venn, Git graph, journey and quadrant charts use eight colour-blind-safe series colours in a fixed order; architecture icons, C4 boxes, the Gantt grid and Sankey nodes follow the theme. Colours set with `style` or `classDef` are kept.
- **Fit to the space.** Each diagram is cropped to its drawing and scaled to its width. Small diagrams grow up to **Largest enlargement** (115 %), tall ones shrink to **Tallest diagram** (85 % of the visible height), and text stays at or above **Smallest text size** (11 px). In Reading view wide diagrams may use the pane margins; wide left-to-right flowcharts are drawn top-down when they would scroll; as a last resort a diagram scrolls inside its frame with faded edges. Gantt, XY, Sankey, packet and heatmap charts are drawn again for their new width.
- **Full view.** A button on each diagram opens it full size, with wheel and pinch zoom, drag to pan, zoom buttons, the keys `+` or `=`, `-` and `0`, and double-click to switch between fit and actual size.
- **Heatmap.** A `heatmap` diagram type with columns, rows, missing values, a scale, sequential, diverging or risk colours, values in cells, hover details and a legend. Row labels too long for the label column are shortened with an ellipsis and shown in full on hover. It renders only in Obsidian with this plugin; while the plugin is off, a heatmap block shows an error.
- **Check API.** Scripts and agents can call `app.plugins.plugins['orbit-diagrams'].api.check(pathOrText)` to render every Mermaid block of a note, or one source, as notes are drawn and get one result per block, including blocks inside callouts; a missing note, a folder or a vault that this device does not trust yet gives one failed result that says so. The last result also stays in `window.orbitDiagramsCheck` for the Obsidian CLI.
- **Settings and command.** Switches for the theme, the full-size button, fitting, pane margins and turning flowcharts; sliders for enlargement, height and text size; language (Simplified Chinese by default, English or Follow Obsidian); **Reset settings**; and the command **Redraw diagrams**.
