# Draw diagrams and maps

English | [简体中文](diagrams.zh-CN.md)

Use Mermaid for a process, a heatmap to compare numbers or a folder map to show how notes are organized. You can enlarge a diagram or copy it as a PNG without changing the note.

## Draw a diagram

Use a `mermaid` block for a flowchart or sequence diagram. The example applies classes to flowchart nodes.

```mermaid
flowchart LR
  A[Draft]:::accent --> B[Review]:::warn --> C[Done]:::ok
  B --> D[Blocked]:::crit --> E[Later]:::muted
```

Use `accent` for the theme color, `ok` for green, `warn` for yellow, `crit` for red and `muted` for a dashed gray outline.

In **Writing and export**, open **Advanced settings**, then **Diagrams**. **Use Orbit theme for diagrams** follows light and dark themes. Turn it off for each diagram’s default colors. You can also set **Diagram full-size button** and, where available, **Scale diagrams to fit width**. The arrow beside a setting restores its default. Diagrams redraw automatically. To refresh all open diagrams without changing these settings, press **Redraw**.

## Draw a heatmap

Start a `mermaid` block with `heatmap`, or use a separate heatmap block. In this example, Tuesday’s reading value is missing, while Wednesday’s writing value is zero. Write `-` or leave a cell empty for missing data. It appears as a faint dash. Point at a cell to see its row, column and value.

~~~~markdown
```mermaid
heatmap
  columns [Mon, Tue, Wed]
  row Writing [3, 5, 0]
  row Reading [1, -, 4]
```
~~~~

Optional lines set `title`, `unit` and range (for example, `scale 0 --> 10`). For `colors` choose `sequential`, `diverging` with an optional `center`, or `risk`. Set `values` to `on` or `off` to show or hide numbers. Missing values always show a dash.

## Show a map of folders

An `orbit-folders` block follows changes to your folders. Leave it empty for the whole vault. This example starts at Projects and shows two levels.

```orbit-folders
root: Projects
depth: 2
```

Choose a starting folder with `root`, set `depth` from `1` to `20` or `all`, and add a `title`. The map shows only folders the workspace identifies as shared. It omits files, folders starting with `.` and the top-level `Archive` folder (in any letter case). If the starting folder is missing, private or not yet classified, a question mark replaces its name.

Set `agent` to `top`, `all` or `none`. The last hides agent folders, so you can’t choose one as the root. `store: true` means `agent: top`; `store: false` hides them.

## Enlarge and copy

Tap a diagram to enlarge it. The window uses its title or the heading above it. Drag to pan. Zoom with the wheel, a pinch, the buttons or `+` and `-`. Press `0` to fit or `1` for actual size; pressing the scale or double-clicking the diagram switches between the two. On a phone, drag with one finger, pinch or use the bottom controls.

Choose **Copy image** or **Save image**. On a computer, point at the diagram in the note for **Copy image** and the enlarge button. Copying an embedded SVG, WebP, GIF, AVIF, BMP or TIFF from Obsidian’s image menu converts it to PNG.

## When nothing is drawn

If the diagram stays blank, press **Redraw** under **Writing and export**, **Advanced settings**, **Diagrams**. An error replaces the diagram, not your source text. For a heatmap, the message shows the line number and highlights the part to fix. To locate errors in every block, including folder maps, scripts and agents can run **Check diagram syntax** on a note or snippet.
