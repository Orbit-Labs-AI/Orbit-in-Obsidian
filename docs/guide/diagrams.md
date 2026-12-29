# Draw diagrams and maps

English | [简体中文](diagrams.zh-CN.md)

Orbit colors Mermaid diagrams to match your theme, draws heatmaps and live folder maps from text blocks, and lets you enlarge or copy any diagram as a PNG without changing your note.

## Draw a diagram

Use a `mermaid` block for flowcharts or sequence diagrams that follow Obsidian's light and dark themes automatically.

```mermaid
flowchart LR
  A[Draft]:::accent --> B[Review]:::warn --> C[Done]:::ok
  B --> D[Blocked]:::crit --> E[Later]:::muted
```

Classes color nodes by meaning: `accent` uses the theme accent, `ok` is green, `warn` is yellow, `crit` is red, and `muted` is grey dashed; series use an eight-color palette. In Settings under **Writing and export**, expand **Advanced** and **Diagrams** to toggle **Use Orbit theme for diagrams**, **Scale diagrams to fit width**, and **Diagram full-size button**, or bring back the default with the arrow beside the name. Diagrams redraw on their own when themes or settings change.

## Draw a heatmap

Use a heatmap to compare numbers across rows and columns in a `mermaid` block (a standalone `heatmap` block works the same way). Write `-` or leave an entry empty for a missing value, drawn faintly as `–`; point at a cell for its row, column and value. Optional lines set `title`, `unit`, `scale` (for example `scale 0 --> 10`), `colors` (`sequential`, `diverging` with `center`, or `risk`), and `values` (`on` or `off`).

```mermaid
heatmap
  columns [Mon, Tue, Wed]
  row Writing [3, 5, 0]
  row Reading [1, -, 4]
```

## Show a map of folders

Use an `orbit-folders` block for a folder tree that updates automatically when folders change. Leave it empty for the whole vault; set `root`, `depth` (`1`–`20` or `all`), `title`, or `agent` (`top`, `all`, or `none`; `store: false` also hides agent folders). Files, hidden folders starting with `.`, and top-level `Archive` and `私有` are always left out.

```orbit-folders
root: Projects
depth: 2
```

## Enlarge and copy

Enlarge a diagram when labels are small, or copy a diagram or image as PNG. Move the pointer onto a diagram to reveal **Copy image** and **Full size**. Inside **Full size**, use the buttons, scroll wheel, drag, double-click (**Fit to window** / **Actual size**), or `+`, `-` and `0` to zoom and pan. Copying an embedded SVG, WebP, GIF, AVIF, BMP or TIFF from Obsidian's image menu converts it to PNG.

## When nothing is drawn

Errors appear in place of the diagram while your note stays untouched; heatmaps show the line and column there (such as `L3:1: ...`). Scripts and agents can run **Check diagram syntax** on a note or snippet to check every block and get the line and column of each error, including in folder maps.
