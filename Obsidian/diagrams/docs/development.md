# Diagrams development guide

How Diagrams is built, how it hooks into Obsidian's Mermaid, and how to check a change. What the plugin does for users is in the [README](../README.md); release notes are in the [changelog](../CHANGELOG.md).

## Process

- Diagrams is developed on the long-lived `diagrams` branch, apart from the branches of other tools. `main` receives it only through release pull requests, merged with a merge commit; the merge commit is tagged `diagrams-v<version>`.
- A routine release raises only the last number, for example 0.0.1 → 0.0.2, in `package.json` and `manifest.json` together. Raising the middle number is a milestone that needs `yhyfhgs`'s explicit approval.
- Release steps, checks and notes follow [the release workflow](../../../docs/releases.md), in particular [publishing a release by hand](../../../docs/releases.md#publishing-a-release-by-hand). `scripts/release-policy.mjs` knows the tool as `diagrams` (baseline 0.0.0).

## Files

| File | Role |
|---|---|
| `main.js` | The plugin, plain CommonJS. It is the source; there is no build step and no dependency besides what Obsidian supplies (`obsidian`, and Mermaid through `loadMermaid`) |
| `styles.css` | The frame, fitting, scroller fade, sparse Gantt labels, the full-size button and the full view |
| `manifest.json` | Obsidian manifest, id `orbit-diagrams` |
| `package.json` | Metadata and `npm test` |
| `install.sh` | Copies the three plugin files into a vault, never `data.json` |

## Code map of `main.js`

The file is split into sections marked `/* ---------- Name ---------- */`, in this order.

| Section | Contents |
|---|---|
| Header and constants | `FONT_SIZE` (Mermaid's base text size, the reference for the smallest text size), crop and frame padding (`FRAME_PAD` matches `--orbit-diagram-pad` in `styles.css`), `REDRAW_SHIFT` (6 %), `SOURCE_LIMIT` (400 kept sources), and the type sets `WIDTH_DRIVEN`, `PICTURES` (may shrink to `PICTURE_FLOOR`, half size), `NO_GROW`, plus `SOFT_FLOOR` (text may go 10 % below the smallest size) and `TABLEAU` (Sankey's d3 colours, replaced by the series colours) |
| Settings | `DEFAULTS`, `LIMITS`, `CHOICES` and `sanitizeSettings`, which keeps only known keys with values of the right type, clamped to range |
| Strings | `STRINGS.en` and `STRINGS.zh` for the settings page, buttons and the command |
| Colour | `parseColor` (any CSS colour through a 1×1 canvas), `flatten`, OKLab conversion, `mix`, `luminance`, `contrast`, `inkOn`, `ramp` |
| Palette | `SERIES` (eight colour-blind-safe series colours for light and dark), `STATUS`, `SEQUENTIAL`, `DIVERGING`; `readTheme` reads the theme's variables and fonts through a probe element; `cleanFont` tidies Obsidian's font stacks; `buildPalette` derives every colour the diagrams use |
| Mermaid configuration | `themeVariables` (Mermaid's `base` theme variables per diagram type), `themeCss` (extra rules scoped by Mermaid to each diagram: the five style classes, labels, sequence, Gantt, mindmap, radar, architecture, Sankey and other details), `mermaidConfig` (the full `initialize` object, all with `useMaxWidth: false`), `c4Config`, and `obsidianConfig`, a copy of Obsidian 1.14's own call |
| Width-driven charts | `sizeDirective` and `withSize` add an init directive with the target width after any front matter, unless the source already names a size; `turnDown` turns a left-to-right flowchart top-down |
| Heatmap | `parseHeatmap` (the syntax in the README), `drawHeatmap` (cells, labels shortened with an ellipsis when too long, values, hover titles, legend gradient) and `heatmapDefinition`, the external diagram that Mermaid loads |
| Ids | `isolateIds`, which gives every id that a drawing references (markers, gradients, clip paths) the drawing's own prefix, in attributes and in its style rules |
| Full view | `FullView`, a `Modal` with a cloned svg whose ids get a further suffix, wheel and pinch zoom (0.1× to 8×), drag to pan, zoom buttons, the keys `+`/`=`, `-` and `0`, and double-click |
| Plugin | `DiagramsPlugin`: loading and unloading, settings, the wrapped `render`, observers, `layout` (crop, scale, margins, reflow, height, scroll, redraw for width), `scroller`, `margins`, `addTools`, `redraw`, `redrawAll`, `check` (the check API), `refreshTheme`, `purge`; plus the helpers `crop` and `innerWidth` |
| Settings tab | `DiagramsSettingTab`, grouped into Look, Size and Other |

## How the plugin hooks into Obsidian's Mermaid

Obsidian renders each ` ```mermaid ` block itself, with its bundled Mermaid. Diagrams does not replace that renderer; it configures and wraps the shared instance.

1. **Shared instance.** `onload` calls `loadMermaid()`, which returns the Mermaid object Obsidian uses.
2. **Configuration.** `applySettings` builds the palette from the current theme and calls `mermaid.initialize` with theme `base`, the theme variables and the extra CSS. With the theme off it calls `mermaid.initialize(obsidianConfig())`, exactly Obsidian's own configuration.
3. **Wrapped `render`.** `patchRender` replaces `mermaid.render`. For a width-driven chart (Gantt, XY, Sankey, packet, heatmap) it passes the width the chart will fill, as an init directive after any front matter; the directive is skipped when the author set a size. After Sankey renders, its d3 colours are replaced with the series colours. Every source is kept by svg id (`sources`, at most 400), together with the palette signature it was drawn with, so a diagram can be drawn again later.
4. **Heatmap.** `mermaid.registerExternalDiagrams([heatmapDefinition(this)])` adds the `heatmap` type. Its renderer asks the plugin for the width the chart was given.
5. **Finding diagrams.** A `MutationObserver` per window (`watch`, also for windows opened later through `window-open`) queues new `.mermaid` blocks; `layout` runs once per animation frame for each. A diagram that cannot be measured yet (hidden, or not laid out) waits on an `IntersectionObserver` and is laid out when it becomes visible. When Obsidian shows a recycled drawing whose signature is older than the current palette, `layout` draws it again.
6. **Refitting.** A `ResizeObserver` on the element that decides a diagram's space (the Reading view sizer, the editor content, an embed or a callout) queues its diagrams again when the space changes; a window resize does the same. Width-driven charts are redrawn when their width changed by more than 6 %.
7. **Theme changes.** On `css-change`, one animation frame later, `refreshTheme` rebuilds the palette and, if it differs, initializes Mermaid again and redraws every diagram whose source is known.
8. **First render.** When the layout is ready, `purge({ unknownOnly: true })` removes only drawings made before the plugin ran, which Obsidian would otherwise recycle, and registering a no-op Markdown post-processor makes Obsidian render open notes again, now with the new configuration. This also clears heatmap error blocks rendered before the plugin loaded.
9. **Unloading.** `onunload` restores the original `render`, calls `mermaid.initialize` with Obsidian's own settings, disconnects the observers, removes the body classes, purges drawn diagrams and triggers `post-processor-change`, so open notes are rendered again by Obsidian alone.

**Ids.** Mermaid 11.13 gives some markers fixed ids, so two diagrams in one window could share them, and a hidden copy could blank another drawing's markers. Every id a drawing references (markers, gradients, clip paths) carries the drawing's own prefix: Obsidian already prefixes markers, and `isolateIds` covers the rest. The full view's clone gets a further suffix, so copies never share ids.

**Check API.** `api.check(pathOrText)` reads a vault note's ` ```mermaid ` blocks (or takes one source), renders each through the wrapped `mermaid.render` in a hidden 700 px element, and resolves to `{ path, blocks, failed, results }`; the last report is also stored in `window.orbitDiagramsCheck` for `obsidian eval`, which does not wait for promises. See the [README](../README.md#checking-diagrams).

Redrawing in place (`redraw`) renders the kept source into a hidden temporary `.mermaid` element of the same width and swaps the new svg in; diagrams whose source is unknown are handed back to Obsidian through `purge` and `post-processor-change`.

The stylesheet and `themeCss` rely on Mermaid 11.13's class names and element structure. When Obsidian ships a newer Mermaid, check every diagram type again.

## Checking a change

```sh
cd Obsidian/diagrams
npm test
git diff --check
```

`npm test` runs `node --check main.js` and `bash -n install.sh`. It checks syntax only; there are no automated rendering tests, and the maintainer does not want self-written tests added.

Rendering is checked by hand in an isolated Obsidian test vault, never in a shared vault. Install with `./install.sh /path/to/test-vault`, then turn the plugin off and on (or restart Obsidian). For a change to colours or sizing, look at the affected diagram types in light and dark mode, in a narrow and a wide pane, in Reading view and Live Preview, and with the theme and fitting switched off. The check API ([README](../README.md#checking-diagrams)) reports render errors for every block of a test note without opening it. The first version was also checked in a headless render harness that loads Obsidian 1.14.5's app CSS, the Things theme and Obsidian's Mermaid 11.13.0 bundle (all 28 types, light and dark, panes of 390, 900 and 1,500 px); that harness is not part of this repository.

Record what was checked, and what was not, in the pull request.
