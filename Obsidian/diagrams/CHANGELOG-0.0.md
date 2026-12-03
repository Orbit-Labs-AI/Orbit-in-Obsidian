# Changelog: Diagrams up to 0.0.2

English | [简体中文](CHANGELOG-0.0.zh-CN.md)

The releases of Diagrams up to 0.0.2, the last one with the suite's 0.0 line, with their notes as they were written at the time. Later versions: [CHANGELOG.md](CHANGELOG.md).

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
