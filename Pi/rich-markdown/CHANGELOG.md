# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## 0.0.4 — 2026-10-17

### Added

- Import the available Rich Markdown (richmd) 0.0.4 source into Orbit-Tools, including runtime code, synthetic demo assets and regression tests. Keep the original package name, commands and persisted entry identifiers.
- Provide English and Simplified Chinese installation, configuration, privacy, compatibility, verification and removal guides. Register the independent `rich-markdown` development branch and release policy.

### Changed

- Make test and typecheck host discovery independent of the author's installation layout. Require Pi SDK/TUI exactly 1.3.0; support `PI_SDK_PATH` and a standalone `PI_TRANSLATOR_CARD_PATH` override without silently skipping required regressions.
- Use the repository's Translator card for interoperability tests. Preserve the renderer implementation and pinned dependencies.

### Fixed

- Reject local image reads on unsupported platforms and reject network file paths before filesystem lookup. This prevents a rejected Windows `file:`/UNC reference from contacting an SMB share before containment checks. Add isolated no-filesystem-access regressions; the active local installation is not modified.
- Document the full suite's macOS/Linux requirement and the limits of simulated Windows, terminal and browser checks.

### Highlights

- Structural text equations and frameless display math, full-row colored surfaces, richer Markdown layouts, supported terminal Mermaid diagrams and bounded local raster thumbnails.
- Display-only recovery of short translated CJK bold labels, with code, escapes and stored source preserved.
- Explicit private browser previews with bundled rendering assets, per-preview remote-image consent and bounded image access.

### Notes

- This is the first repository source release, not a recreation of earlier releases. The local README documents 0.0.1–0.0.3, but separate snapshots and original release dates were not available. No historical tags or verification claims are invented.
- No npm publication, live installation changes, personal settings, session history or host release files are included. Pi compatibility remains exactly 1.3.0; physical terminal/browser appearance requires manual validation.

## 0.0.3 — documented local history

- Full-row colored backgrounds, terminal Mermaid and local raster thumbnails.
- Summary preserved from the imported local README; source snapshot, original date and independent verification are unavailable.

## 0.0.2 — documented local history

- Richer Markdown layouts and private browser previews.
- Summary preserved from the imported local README; source snapshot, original date and independent verification are unavailable.

## 0.0.1 — documented local history

- Initial local TUI rendering and MathJax formulas.
- Summary preserved from the imported local README; source snapshot, original date and independent verification are unavailable.
