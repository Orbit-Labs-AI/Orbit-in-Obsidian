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

Classes color nodes by meaning: `accent` uses the theme accent, `ok` is green, `warn` is yellow, `crit` is red, and `muted` is grey dashed; series use an eight-color palette. In Settings under **Writing and export**, expand **Advanced settings** and **Diagrams** to toggle **Use Orbit theme for diagrams**, **Scale diagrams to fit width**, and **Diagram full-size button**, or bring back the default with the arrow beside the name. Diagrams redraw on their own when themes or settings change. To refresh all open diagrams without changing these settings, press **Redraw**.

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

Press a diagram to see it large, on a phone too. The window carries the name of the diagram or of the heading above it. Zoom with the wheel, two fingers, the buttons or `+` and `-`, and drag to move. The number between the two zoom buttons is the present scale: press it, or double-click the diagram, to change between its real size and the whole picture; `0` shows the whole picture as well. **Copy image** and **Save image** stand beside it. On a computer you can also move the pointer onto a diagram in the note and press **Copy image** there, or the sign beside it that shows the diagram large. Copying an embedded SVG, WebP, GIF, AVIF, BMP or TIFF from Obsidian's image menu converts it to PNG.

## When nothing is drawn

Errors appear in place of the diagram while your note stays untouched; heatmaps show the line and column there (such as `L3:1: ...`). Scripts and agents can run **Check diagram syntax** on a note or snippet to check every block and get the line and column of each error, including in folder maps.
