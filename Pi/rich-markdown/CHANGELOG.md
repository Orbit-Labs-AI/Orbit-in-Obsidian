# Changelog

English | [简体中文](CHANGELOG.zh-CN.md)

## Unreleased

### Added

- Add live Markdown/LaTeX **inside the default input field**. Completed whole blocks render when the caret is outside their source or at the block end; entering a block reveals its full original source. A rendered-block click anchors to its source start, and vertical entry reveals the first/last source position. Plain text stays native. This is block-oriented live preview, not arbitrary formula-glyph-to-TeX caret mapping.
- Add `/rich-markdown input rich|source` and `/rich-markdown assist on|off`. Deterministic local assistance continues lists/tasks/quotes with the configured newline keys (Shift+Enter/Ctrl+J by default), exits empty markers, pairs delimiters with owned-closer type-through/empty-pair Backspace, and completes unambiguous math-only `frac`, `sqrt` and Greek-letter prefixes with Tab. Enter still submits; there is no snippet placeholder navigation, model call or semantic prose inference.

### Changed

- Default to `input: "rich"`, `assist: true` and **`draft: false`**. Respect any explicitly saved `draft` boolean; missing `draft` now defaults to false. `/rich-markdown draft on|off` controls only the separate dock, not in-field rendering or assistance. `input source` retains native input without assistance; `assist off` retains rendering without typing changes.
- Keep the same native `CustomEditor` instance through guarded Pi 1.3.0 layout, hit-test and private-method wrappers, with no editor factory replacement. Preserve the paste registry/expansion, undo, history and application/extension shortcuts. Rendering never changes source submission; only explicit typing assistance edits source. Custom editors and native autocomplete retain native input; code/literal regions, command drafts, paste and IME batches are not assisted.
- Reuse bounded local images and exact-file consent for both input and dock. In-field cards use scroll-safe ANSI thumbnails/text labels (WebP may remain text); the opt-in dock can still use native pixel image protocols. Attachment metadata, uploads and model-attachment behavior are unchanged; a card is not proof of an attachment.

### Safety and limits

- Bound input projection to 16,384 source characters, 128 blocks and 256 rendered rows per block, with source fallback. Keep the native input viewport limit of 30% terminal height with a minimum limit of five rows; the dock alone retains the 18-row/35% tail viewport and oversized-source paused notice.
- Render completed input LaTeX with separately owned Kitty placements or structural text/source fallback. Input, dock and transcript placements stay independent; input admits eight math image requests across all blocks per projection pass, while input/dock share a bounded transient math worker/cache separate from the transcript.
- Preserve exact-file identity/metadata checks, image read/size limits and stale-result rejection. Reference removal revokes its bytes/consent; clearing/submitting, disabling all draft views or image display, or unloading clears applicable access. `draft off` alone does not revoke images still used by rich input. No remote input-image fetching or preview uploads are added.

### Notes

- Add regression coverage in `test/editor.test.mjs` and `test/editor-assist.test.mjs` for block/source navigation, native input preservation, graphics ownership, assistance and conservative fallbacks. Update both guides and the rendering design; no new test counts or pass results are claimed here. Physical-terminal graphics and IME remain unverified.
- This is **Unreleased development**, not a new 0.0.7 release. Package/runtime versions remain **0.0.7**, dependencies and Pi requirements are unchanged, and existing 0.0.7 installations are not updated automatically. The dated history and verification below describe the earlier snapshots, not this feature.

## 0.0.7 — 2026-10-18

### Added

- Add an enabled-by-default, read-only live draft dock immediately **above** Pi's native editor, controlled by `draft: true` and `/rich-markdown draft on|off`. Formatted Markdown and completed LaTeX appear while typing; raw source remains editable below. This is not a full in-place WYSIWYG editor: no editor replacement/input hook, preserving native input and existing custom editors.
- Preview up to four local standalone paths or Markdown image references as compact basenames/cards, including quoted/escaped paths, `@`, `~/` and local file URLs. Use native image previews when protocol and `terminal.showImages` allow, with ANSI thumbnail/text fallback elsewhere; underlying path text is preserved.
- Compact eligible standalone image-path lines in Pi's default editor as filename labels. Move the cursor inside a path to reveal its source; the line end compacts it again. Keep native cursor markers, undo, paste expansion and submission, skip custom editors/autocomplete, and restore source rendering with `draft off`.
- Add **Ctrl+Alt+I** confirmation for exact canonical files outside the working directory, including Pi clipboard temporary paths. Authorization binds verified file metadata, never a folder. In-directory reads remain automatic when images are enabled; transcript thumbnail containment is unchanged.

### Safety and limits

- Keep draft rendering display-only: no uploads, remote fetching, network/UNC paths or input `data:` images, no prompt/submission changes or new session entries. An image card does not prove image bytes are attached to a model request; Pi inserts paths on clipboard image paste. Denied/unavailable images retain labels.
- Clear the dock on empty/submitted/off drafts, revoke exact-file consent and cached bytes when references are removed, and ignore stale reads/approvals. Limit drafts to 16,384 source characters with a paused notice above that limit, and a tail viewport capped at 18 rows / 35% terminal height. Limit images to four, 8 MiB each / 16 MiB total original bytes, four million pixels / 8,192 pixels per side, with serial five-second reads.
- Give draft formulas separate worker/cache and transport budgets from transcript graphics; draft changes do not invalidate transcript layout caches. Incomplete math and ordinary code remain literal; live Mermaid stays code instead of recomputing diagrams on every keystroke.
- Share raster-structure/frame-size validation between native previews and thumbnails; sanitize PNG metadata and GIF frames, cancel stale native consent dialogs, and constrain actual iTerm2 image geometry before drawing above the editor.

### Notes

- Update both user guides and the rendering design with draft commands/defaults, compact input labels, privacy, limits, cleanup and verification. Upgrade explicitly to a fresh 0.0.7 snapshot and reload Pi; keep the 0.0.6 copy for rollback. Node.js 22.19+ and Pi SDK/TUI exactly 1.3.0 remain required; no dependency versions change.
- Local verification on macOS: 517 tests passed with zero skips, TypeScript checking, runtime dependency audit with zero vulnerabilities, 31 release-policy tests, shell/JavaScript syntax checks, whitespace checks, 22 local documentation links/anchors and 10 shell examples. Physical Ghostty/Kitty graphics, IME, Linux execution and browser appearance remain manual validation items. This local version update does not publish a GitHub release or tag.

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
