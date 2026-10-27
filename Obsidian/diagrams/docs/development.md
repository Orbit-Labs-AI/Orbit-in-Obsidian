# Diagrams development guide

How Diagrams is built, how it hooks into Obsidian's Mermaid, and how to check a change. What the plugin does for users is in the [README](../README.md); release notes are in the [changelog](../CHANGELOG.md).

## Process

- From suite 0.0.5 on, Diagrams is part of the Orbit collaboration suite, Orbit Collab. It is developed on the `orbit-collab` branch and follows the suite's [development conventions](../../orbit-collab-core/docs/development.md). `main` receives it only through the suite's release pull requests, merged with a merge commit; the merge commit is tagged `orbit-collab-v<suite version>`. The `diagrams` branch, which carried the separate releases up to `diagrams-v0.0.1` (PR #77), is kept but takes no new work, and there are no new `diagrams-v*` tags.
- A suite release raises Diagrams' version by exactly one patch when a file it ships changes (`main.js`, `styles.css`, or `manifest.json` apart from its version), in `package.json` and `manifest.json` together, and lists it in `Obsidian/orbit-collab-core/suite.json` as `orbit-diagrams`; suite 0.0.5 ships it as 0.0.2. Raising the middle number is a milestone that needs `yhyfhgs`'s explicit approval.
- Release steps, checks and notes follow [the release workflow](../../../docs/releases.md), in particular [Orbit Collab versions](../../../docs/releases.md#orbit-collab-versions) and [publishing a release by hand](../../../docs/releases.md#publishing-a-release-by-hand). `scripts/release-policy.mjs` knows Diagrams as a plugin of `orbit-collab` (baseline 0.0.1, its last separate release).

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
| Header and constants | `FONT_SIZE` (Mermaid's base text size, the reference for the smallest text size), crop and frame padding (`FRAME_PAD` matches `--orbit-diagram-pad` in `styles.css`), `REDRAW_SHIFT` (6 %), `MIN_CHART` (200 px, the narrowest drawing of a width-driven chart), `SOURCE_LIMIT` (400 kept sources), `CHECK_ID` (render ids of the check API, never kept), `LIVE` (the global key of the running plugin), and the type sets `WIDTH_DRIVEN`, `PICTURES` (may shrink to `PICTURE_FLOOR`, half size), `NO_GROW`, plus `SOFT_FLOOR` (text may go 10 % below the smallest size) and `TABLEAU` (Sankey's d3 colours, replaced by the series colours) |
| Settings | `DEFAULTS`, `LIMITS`, `CHOICES` and `sanitizeSettings`, which keeps only known keys with values of the right type, clamped to range |
| Strings | `STRINGS.en` and `STRINGS.zh` for the settings page, buttons and the command |
| Colour | `parseColor` (any CSS colour through a 1×1 canvas), `flatten`, OKLab conversion, `mix`, `luminance`, `contrast`, `inkOn`, `ramp` |
| Palette | `SERIES` (eight colour-blind-safe series colours for light and dark), `STATUS`, `SEQUENTIAL`, `DIVERGING`; `readTheme` reads the theme's variables and fonts through a probe element; `cleanFont` tidies Obsidian's font stacks; `buildPalette` derives every colour the diagrams use |
| Mermaid configuration | `themeVariables` (Mermaid's `base` theme variables per diagram type), `themeCss` (extra rules scoped by Mermaid to each diagram: the five style classes, labels, sequence, Gantt, mindmap, radar, architecture, Sankey and other details), `mermaidConfig` (the full `initialize` object, all with `useMaxWidth: false`), `c4Config`, and `obsidianConfig`, a copy of Obsidian 1.14's own call |
| Width-driven charts | `sizeDirective` and `withSize` add an init directive with the target width after any front matter, unless the source already names a size; `turnDown` turns a left-to-right flowchart top-down |
| Heatmap | `parseHeatmap` (the syntax in the README), `drawHeatmap` (cells, labels shortened with an ellipsis when too long, values, hover titles, legend gradient) and `heatmapDefinition`, the external diagram that Mermaid loads; it parses and draws through the running plugin (`globalThis[LIVE]`) |
| Ids | `isolateIds`, which gives every id that a drawing references (markers, gradients, clip paths) the drawing's own prefix, in attributes and in its style rules; `renameCopy`, which gives the full view's copy ids of its own |
| Full view | `FullView`, a `Modal` with a cloned svg whose ids get a further suffix, wheel and pinch zoom (0.1× to 8×), drag to pan, zoom buttons, the keys `+`/`=`, `-` and `0`, and double-click |
| Plugin | `DiagramsPlugin`: loading and unloading, settings (`saveSettings`, `settingsChanged`, `onExternalSettingsChange`), the suite (`identityLanguage`, `teamSettings`, `suiteChanged`, `relabel`, `redrawSettings`), the wrapped `render`, observers (`watch`, `unwatch`, `wait`), `layout` (crop, scale, margins, reflow, height, scroll, redraw for width), `mayResize`, `scroller`, `margins`, `addTools`, `redraw`, `redrawAll`, `check` (the check API), `refreshTheme`, `purge`; plus the helpers `crop`, `innerWidth` and `linkLabels` |
| Settings tab | `DiagramsSettingTab`, grouped into Look, Size and Other. While Orbit Sync shares the settings it starts with a note on who manages them, marks each team setting with a **Team** chip (`orbit-diagrams-team`) and, on a member's device, turns its controls off (`orbit-diagrams-locked`); while Orbit Identity runs, the language dropdown shows the suite language and is off |

## How the plugin hooks into Obsidian's Mermaid

Obsidian renders each ` ```mermaid ` block itself, with its bundled Mermaid. Diagrams does not replace that renderer; it configures and wraps the shared instance.

1. **Shared instance.** `onload` calls `loadMermaid()`, which returns the Mermaid object Obsidian uses.
2. **Configuration.** `applySettings` builds the palette from the current theme and calls `mermaid.initialize` with theme `base`, the theme variables and the extra CSS. With the theme off it calls `mermaid.initialize(obsidianConfig())`, exactly Obsidian's own configuration.
3. **Wrapped `render`.** `patchRender` replaces `mermaid.render`. For a width-driven chart (Gantt, XY, Sankey, packet, heatmap) it passes the width the chart will fill, as an init directive after any front matter; the directive is skipped when the author set a size. A redraw names that width exactly (`targets`): the line width that `layout` measured, without pane margins, at least 200 px. Obsidian's first render only gives a container as wide as the code block, so the frame's padding and border are taken off it while the theme draws the frame. After Sankey renders, its d3 colours are replaced with the series colours, in colour values only. Every source is kept by svg id (`sources`, at most 400; check renders are not kept), together with the signature it was drawn with (palette, theme and fitting, read when the render starts), so a diagram can be drawn again later.
4. **Heatmap.** `mermaid.registerExternalDiagrams([heatmapDefinition()])` adds the `heatmap` type. Mermaid loads a definition once and keeps it until Obsidian quits, also after the plugin is turned off, on again or updated, so the definition parses and draws through the plugin that runs now (`globalThis[LIVE]`); while the plugin is off, a heatmap block shows an error. A definition from an earlier version calls the plugin's `parseHeatmap(text)` and `drawHeatmap(model, id)`, so keep both names and arguments in every later version. The pre-release build that the team vault ran on 2026-10-27 has no such delegation: after updating from it, heatmaps use the new code once Obsidian restarts. The renderer asks the plugin for the width the chart was given.
5. **Finding diagrams.** A `MutationObserver` per window (`watch`, also for windows opened later through `window-open`; `unwatch` on `window-close`) queues new `.mermaid` blocks; `layout` runs once per animation frame for each. A diagram that cannot be measured yet (hidden, or not laid out) waits on an `IntersectionObserver` of its own window (`wait`) and is laid out when it becomes visible. When Obsidian shows a recycled drawing whose signature is older than the current palette, `layout` draws it again.
6. **Refitting.** A `ResizeObserver` on the element that decides a diagram's space (the Reading view sizer, the editor content, an embed or a callout) queues its diagrams again when its width changes (not its height, which changes with every typed line); a window resize and Obsidian's workspace `resize` (a pane split, a sidebar) do the same, and spaces of closed notes are no longer watched. Width-driven charts are redrawn when their line width changed by more than 6 %; a width that a diagram was drawn for in the last 5 seconds is not drawn again (`mayResize`), so a chart that changes its own space settles. Layout runs in the next animation frame of the window that queued it, backed by a 500 ms timer for windows that are covered, minimised or closing.
7. **Theme changes.** On `css-change`, one animation frame later, `refreshTheme` rebuilds the palette and, if it differs, initializes Mermaid again and redraws every diagram whose source is known.
8. **First render.** When the layout is ready, `purge({ unknownOnly: true })` removes only drawings made before the plugin ran, which Obsidian would otherwise recycle, and registering a no-op Markdown post-processor makes Obsidian render open notes again, now with the new configuration. This also clears heatmap error blocks rendered before the plugin loaded.
9. **Unloading.** `onunload` marks the plugin unloaded (queued layouts and redraws stop), restores the original `render` (when another plugin wrapped it later, the wrapper stays and passes every call through), calls `mermaid.initialize` with Obsidian's own settings, disconnects the observers, removes the body classes, purges drawn diagrams and triggers `post-processor-change`, so open notes are rendered again by Obsidian alone.

**Ids.** Mermaid 11.13 gives some markers fixed ids, so two diagrams in one window could share them, and a hidden copy could blank another drawing's markers. Every id a drawing references (markers, gradients, clip paths) carries the drawing's own prefix: Obsidian already prefixes markers, and `isolateIds` covers the rest. The full view's clone gets a further suffix, so copies never share ids.

**The suite.** Diagrams depends on no other plugin. It reads the other suite plugins' APIs on each use, so it works the same without them:

- `identityLanguage()` reads `app.plugins.plugins["orbit-identity"].api.preferences().language` and returns `zh`, `en` or `null`. `t()` prefers it to the plugin's own language setting.
- `teamSettings()` reads `app.plugins.plugins["orbit-sync"].api.teamSettings("orbit-diagrams")` and returns `{ shared, editable, maintainers }`, or `null` when Orbit Sync does not run or does not manage the plugin. `shared` is every settings key outside the policy's `local` list; TeamHub has no local keys, so all of them are shared.
- `suiteChanged()` runs on `orbit-identity:preferences`, `orbit-language:changed`, `orbit-identity:loaded`, `orbit-identity:changed` and `orbit-sync:team-settings`. It calls `relabel()`, which renames the full-size buttons, and `redrawSettings()`, which draws the settings page again while it is open.
- `saveSettings(before)` saves and calls `settingsChanged(before)`: the theme and fitting draw every diagram again, the other settings lay them out again, and a language change relabels the buttons.
- `onExternalSettingsChange()` runs when `data.json` changed on disk; Orbit Sync calls it after it writes the team's settings. It reads the file again through `sanitizeSettings` and, when the result differs, applies it through `settingsChanged` and `redrawSettings`; without a change it does nothing.

**Check API.** `api.check(pathOrText)` reads a vault note's ` ```mermaid ` blocks (or takes one source), renders each through the wrapped `mermaid.render` in a hidden 700 px element, and resolves to `{ path, blocks, failed, results }`; the last report is also stored in `window.orbitDiagramsCheck` for `obsidian eval`, which does not wait for promises. See the [README](../README.md#checking-diagrams).

Redrawing in place (`redraw`) renders the kept source into a hidden temporary `.mermaid` element of the same width and swaps the new svg in, after doing what Obsidian does to each drawing it shows (`linkLabels`: labels of `internal-link` nodes become note links); diagrams whose source is unknown are handed back to Obsidian through `purge` and `post-processor-change`. Settings that only place a drawing (sizes, margins, turning, the full-size button) lay diagrams out again; the theme and fitting draw them again.

The stylesheet and `themeCss` rely on Mermaid 11.13's class names and element structure. When Obsidian ships a newer Mermaid, check every diagram type again.

## Checking a change

```sh
cd Obsidian/diagrams
npm test
git diff --check
```

`npm test` runs `node --check main.js` and `bash -n install.sh`. It checks syntax only; there are no automated rendering tests, and the maintainer does not want self-written tests added.

Rendering is checked by hand in an isolated Obsidian test vault, never in a shared vault. Install with `./install.sh /path/to/test-vault`, then turn the plugin off and on (or restart Obsidian). For a change to colours or sizing, look at the affected diagram types in light and dark mode, in a narrow and a wide pane, in Reading view and Live Preview, and with the theme and fitting switched off. The check API ([README](../README.md#checking-diagrams)) reports render errors for every block of a test note without opening it. Before the first release an independent review found an endless redraw of width-driven charts (the render subtracted the frame even while the theme drew none, and the 200 px minimum was not part of the comparison) and other problems; the fixes were checked in an isolated Obsidian session that launches with `--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows` and `--disable-background-timer-throttling`, since a window behind others otherwise skips animation frames. The first version was also checked in a headless render harness that loads Obsidian 1.14.5's app CSS, the Things theme and Obsidian's Mermaid 11.13.0 bundle (all 28 types, light and dark, panes of 390, 900 and 1,500 px); that harness is not part of this repository.

Record what was checked, and what was not, in the pull request.
