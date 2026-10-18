# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## 0.0.6 — 2026-10-18

### Added

- Add a guided `install.sh` / `npm run setup` workflow with read-only inspection, separate plugin/Ghostty consent, non-interactive flags, stable package copying, pinned runtime-dependency checks and a PNG smoke check before registration.
- Detect installed Ghostty/Kitty executables and macOS app bundles; skip an additional terminal when one is already available. Offer optional Ghostty through an existing Homebrew installation on local macOS, with official manual guidance elsewhere; do not bootstrap package managers or install competing Pi plugins.
- Add `/rich-markdown setup install` for existing users. Keep `/rich-markdown setup` read-only; no installer runs on extension load, during normal rendering, or in RPC/JSON/print mode.

### Changed

- Replace the dense `/rich-markdown status` notification with a read-only, theme-aware overlay: grouped overview, terminal capability, preferences and useful commands. The bare command opens the same screen; `d` switches to secondary diagnostics, keyboard navigation scrolls, and `Esc`/`Enter`/`Ctrl+C`/`q` closes it.
- Distinguish effective native/text/image rendering from potential terminal capability, including off/startup-failure and stopped-worker states. Keep unavailable counters and unmeasured latency distinct from zero; label Pi cell sizes as potentially default values.
- Support Unicode widths, resize, narrow/short terminals, configured Pi navigation keys and theme changes without extra fonts. Add real-SDK command and TUI overlay regressions; status remains read-only and independent of the explicitly approved installer.

### Fixed

- Refuse reused installation bundles with symlinked or special-file path components, including nested source directories, before dependency commands or settings changes. Preserve safe canonical destination-parent aliases.
- Revalidate cancellation targets against fresh process IDs, groups and start times before escalation and cleanup; discard missing/changed identities and never signal a closed launcher's cached group. Unverifiable descendants are left alone rather than trusting stale IDs; POSIX inspection/signalling remains best-effort, not atomic.

### Safety and verification

- Update bilingual release/install references and repair verification-guide links.
- Preserve existing source copies, unrelated settings, package resource filters and prior installations; update only one personal registration under Pi's settings lock and retain a private settings backup. Refuse duplicate registrations, concurrent replacement, active-copy dependency repair and Git checkout destinations.
- Bound installation commands, discard their output, disable Homebrew auto-update/analytics per process, and cancel subprocess groups on interruption or Pi reload/exit. Do not launch applications or force graphics settings; optional failures retain text/browser fallback.
- Add offline detector, consent, installer, registration and process-lifecycle regressions plus bilingual setup, privacy and removal guidance. Actual Homebrew/distro installation and physical graphics remain manual validation items.
- Exercise the status overlay, read-only setup, busy installer rejection and non-TUI isolation together so concurrent UI/setup changes cannot silently remove either command path.

## 0.0.5 — 2026-10-18

### Added

- Typeset inline and display LaTeX on Ghostty/Kitty using exact-cell transparent PNGs and scrollable Unicode placeholders, including real custom/Translator cards, quotes and lists.
- Render closed formulas during streaming; add the three classical-result examples to `demo math`. Add `setup`, `source`, `math text`, `images on|off`, `prompt on|off` and `clear-images` commands.
- Request LaTeX source with an optional, default-on TUI prompt guideline. Source-copy opens the original answer without sending it or saving edits.
- Document the graphics-terminal requirement, public Pi prior art, resource budgets and honest physical-terminal verification limits.

### Changed

- Cache uncolored SVG geometry separately from cell/theme-specific rasters; prewarm only supported image sessions and coalesce asynchronous repaint over 32 ms. Report last worker-job latency and provide a synthetic streaming benchmark.
- Preserve released portability and local-image security fixes, pinned dependencies, existing configuration/entry identities and non-TUI isolation. No Pi source or terminal configuration is patched.

### Fixed

- Handle same-size fullscreen clears and stop/start recovery; deduplicate uploads, bound pending transport data and avoid eviction of images still referenced by cached rows.
- Avoid Pi's SGR 58 ANSI-tracking incompatibility, split inline image fragments, unclosed-fence rasterization, unbounded pending/failed per-component admission and ignored inline `renderLatex: false`.
- Honor inline MathJax mode and bound the actual canvas rather than rejecting small formulas in large viewports. Isolate macros and unsupported tagged/glyph-dependent output.
- Wait for worker retirement before replacement, disable broken/continuously timing-out workers, discard worker diagnostics and bound request storage.
- Reuse native block-image components across defensive raster-cache copies, avoiding new image IDs on unchanged redraws. Respect the host's closing-fence indentation rules.
- Reject image-preference commands while busy/compacting, then reload after accepted changes so native image components and Rich Markdown agree.

### Notes

- Apple Terminal has no compatible graphics protocol; it retains text math and browser preview. tmux/screen also use text. Pixel formulas are not selectable text: use `source` for original LaTeX.
- Physical Ghostty/Kitty graphics, Linux execution and browser appearance remain manual validation items. Synthetic proofs are not live screenshots; measured local timings are not a universal latency guarantee.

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
