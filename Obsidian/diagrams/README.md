# Diagrams

English | [简体中文](README.zh-CN.md) · [Feature catalog](../../docs/human/en-US/orbit-collab/features.md) · [Navigation & Rich Content guide](../../docs/human/en-US/orbit-collab/navigation-and-content.md) · [Changelog](CHANGELOG.md)

Zero-network adaptive diagram theming, zoomable Full View, activity heatmaps, and vault folder trees for desktop Obsidian (`1.14.0+`). Runs standalone in any vault with zero Kit CSS footprint.

## Key capabilities

- **Dual-engine compatibility (`OC-17` preserved)**: Themes and fits Obsidian `1.15+` Pele diagrams and keeps a slim lazy-loaded Obsidian `1.14` Mermaid fallback, loading renderer resources only when a note actually contains diagrams.
- **Theme adaptation, caching, copy & Full View**: Automatically matches light/dark palettes and live text-column width (including Orbit Identity's text-width slider), accelerates repeat views with a 4 MB content-hash SVG LRU cache, opens a smooth zoom/pan Full View preserving exact SVG `viewBox` origins, copies Mermaid/Heatmap diagrams as crisp 2× PNGs from both the corner toolbar and Full View, and repairs Obsidian's "Copy image" context menu for non-PNG/JPEG embeds (SVG, WebP, GIF, AVIF, BMP, TIFF) by rasterizing them to valid PNG bytes before writing to the clipboard.
- **Vault-native blocks**: Renders declarative `heatmap` activity blocks and `orbit-folders` folder-tree blocks (automatically skipping `私有/`, `Archive/`, and hidden dot-folders).

## Checking diagrams

Exposes `plugin.api.check(pathOrText)` (and `window.orbitDiagramsCheck`) to validate Mermaid/Pele blocks deterministically before publishing, reporting engine, line, and column on syntax errors.

## Development and tests

```sh
node Obsidian/orbit-collab-core/build.mjs
bash Obsidian/diagrams/install.sh "/path/to/your vault"
node --test Obsidian/diagrams/test/*.test.mjs
```

See [Build, install and distribution](../orbit-collab-core/README.md#build-install-and-distribution) and [Navigation & Rich Content Guide](../../docs/human/en-US/orbit-collab/navigation-and-content.md).
