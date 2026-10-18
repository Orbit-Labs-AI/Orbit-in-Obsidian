# Rendering design and research

## Goal and boundary

The goal is real LaTeX typography in Pi's transcript, with completed formulas appearing while the surrounding answer streams. Ordinary terminal characters cannot reproduce arbitrary fraction rules, integral bounds, font metrics or radical geometry. Terminal settings cannot make a terminal implement a missing graphics protocol. Prose remains the terminal's font; browser-quality whole-document typography is a separate explicit preview.

All implementation lives in Rich Markdown. Pi 1.3.0 files, saved source, original message objects and lexer tokens remain unchanged. A stable, opt-out `before_agent_start` guideline asks for LaTeX delimiters. It is a formatting request, not a parser that guesses mathematics from Unicode text. JSON/RPC/print neither install hooks nor receive that guideline.

## Pipeline

1. Reuse Pi's parser, theme, transformers, escaping and layout. A version- and shape-guarded adapter wraps Markdown render/token/inline methods and existing background surfaces. Untransformed Markdown (including real Translator/custom cards) gets a default display context; Pi's transformer overrides it for thinking, streaming and user colors.
2. Admit only complete math tokens or closed `math` fences. Reserve one of 64 component-pass request slots **before** looking for a raster, so failed/pending formulas cannot consume an unlimited sequence of requests on repaint. Thinking, literal code, `renderLatex: false` and table-inline restrictions are preserved.
3. Submit bounded, snapshotted requests to a single lazy worker. Source, expansion, deadline and memory budgets remain active. A fresh TeX input object isolates macros/counters. Allowed local packages exclude autoload, require, external images and HTML. Unsupported glyphs, tagged/container-dependent layouts and potentially incomplete output retain text/source rather than silently losing notation.
4. Cache uncolored SVG geometry by a source/mode hash independently of width, foreground and cell size. Inline and display requests use their correct MathJax mode. Rasterization fits that geometry to an exact transparent cell canvas, normally at double pixel density. Test the **allocated canvas**, not theoretical viewport capacity. One-row inline math has a baseline and minimum scale; complex/tall expressions use text.
5. Reuse width/theme-specific PNGs. A miss immediately returns selectable text. Worker completion coalesces repaint after 32 ms, with no transcript polling. Warm work avoids repeated TeX parsing. The last client-side job duration is visible in `status`; cold startup, backlog, host frame throttling and terminal transport add latency.
6. On Ghostty/Kitty, upload virtual placements and return ordinary placeholder text cells. Native non-placeholder backends keep top-level uncolored image blocks and exactly empty reservation rows. Text-only paths retain the structural KaTeX-MathML renderer, then native/compact/source fallbacks.

The worker cache has bounded attempt tombstones to prevent eviction/repaint loops. Worker replacement waits for the previous termination promise. A broken installation or three consecutive deadlines disables new workers until reload; input and text rendering remain available. Captured worker stdout/stderr are discarded, not copied into logs. These are application limits, not a native-memory sandbox.

## Why placeholder pixels travel separately

Pi 1.3.0 treats lines containing a Kitty APC or iTerm2 image sequence as opaque image lines. Inserting a transfer directly inside a paragraph bypasses wrapping and background handling. Instead, the frame contains only U+10EEEE cells with canonical row/column combining marks; foreground RGB and a third mark encode a salted 32-bit image ID. A single virtual placement per image avoids the need for SGR 58: Pi 1.3.0's ANSI tracker would interpret its RGB operands as unrelated styles when wrapping/slicing.

Transfers go through the existing TUI terminal writer, after its current frame. An instance-level observer is reversible and does not replace Pi's rendering loop or globally intercept stdout. It notices clear/alternate-screen sequences and replays retained rasters only after placeholder-bearing output, including cached component output. This covers unchanged-size forced redraws and external-editor/suspend stop/start cycles, not just resize. No extra input parser, polling loop, shell utility or system terminal configuration is required.

IDs are stable across append-only components within the adapter lifetime and salted against other sessions/renderers. Numeric collision probing is bounded; exhaustion fails closed. Only owned IDs are deleted. The transport bounds retained and pending data before scheduling writes. It refuses new placements at capacity instead of evicting images that cached or offscreen rows may still reference. Reset is epoch-safe, including reset/requeue before a pending microtask flush.

Placeholder images must remain whole. Native word wrapping normally moves a complete whitespace-delimited run; a post-layout check detects split runs in glued/overlong words and rerenders that component with inline text. This is conservative, not a new Markdown layout engine. Overlays/viewport clipping may intentionally hide part of a display grid. Selecting placeholders does not recover LaTeX, hence the `source` command.

## Capability and lifecycle choices

- Use Pi's detected protocol and show-images preference. Ghostty/Kitty are the validated placeholder-capability tier; this is not active negotiation or proof of a particular terminal build's behavior.
- No image override can enable Apple Terminal. tmux/screen intentionally use text in this integration, even when a protocol was forced. iTerm2's protocol needs regular Pi mode; Pi disables it in fullscreen.
- `setup` reports reasons, bounded executable/app-bundle detection and steps without writing settings or starting processes. `setup install` is a separate, idle-TUI-only action with an exact-command confirmation. The guided CLI installer shares its Ghostty/Kitty detector and consent/recheck/install/verification logic; it never runs as a package lifecycle hook. Existing compatible terminals suppress optional installation. Only local macOS with existing Homebrew receives a recipe; SSH and other platforms retain manual guidance. See the [installation workflow](../README.md#guided-installation) for stable-copy, dependency, registration, privacy and rollback boundaries.
- `images on|off` is an explicit preference change followed by `ctx.reload()`, synchronizing Pi's own SettingsManager/components rather than merely updating a second settings instance.
- Adapter teardown restores only hooks still owned by this instance, invalidates retained component caches, deletes owned pixels and releases the writer observer. Other prototype-replacing renderers may conflict; do not load competing math extensions together.
- Terminal-managed caches, arbitrary external clears, selection/search foreground overrides and previously printed scrollback are not fully controlled by an extension. `clear-images`, text mode and source-copy are explicit escape hatches. Physical terminal verification remains necessary.

The bilingual README is the user-facing source of truth for all resource budgets, privacy, installation and removal.

## Prior art and licenses

Primary sources inspected for this upgrade:

- [Pi TUI documentation](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/tui.md) and the installed Pi 1.3.0 TUI implementation: component widths, cache invalidation, image-line handling, fullscreen resets, native image reservation rows and ANSI tracking.
- [Kitty graphics protocol](https://sw.kovidgoyal.net/kitty/graphics-protocol/#unicode-placeholders): virtual placements, canonical diacritic data, chunking, ID encoding, deletion and the distinction between images and text placeholders. The table in `kitty.ts` is protocol data, not an alternative combining-mark algorithm.
- [@monotykamary/pi-math](https://github.com/monotykamary/pi-math), especially [image layout](https://github.com/monotykamary/pi-math/blob/main/src/image-layout.ts) and [architecture](https://github.com/monotykamary/pi-math/blob/main/docs/ARCHITECTURE.md): MathJax/Resvg, single-row inline placeholders, stable streaming IDs and separate geometry/raster caching. It is MIT licensed, including notices crediting Fadouse. This plugin uses its own bounded worker and host integration, not a runtime dependency on that renderer.
- [pi-formula](https://github.com/yasuhito/pi-formula): closed streaming display formulas, capability probing and safe fallbacks. It retains Unicode **inline** math; it is not evidence of automatic inline images. MIT licensed.
- [Ghostty features](https://ghostty.org/docs/features) and [Unicode graphics implementation](https://github.com/ghostty-org/ghostty/blob/main/src/terminal/kitty/graphics_unicode.zig): actual placeholder support. Terminal versions and multiplexers can still differ.

No external extension is installed or bundled. Preserve source licenses/notices if reusing code in future changes. Dependency licenses are not all MIT: MathJax 3 is Apache-2.0 and Resvg JS is MPL-2.0; their installed package notices remain intact. Rich Markdown's own license remains MIT.

## Verification boundaries

Regression tests use the actual Pi 1.3.0 SDK/TUI with synthetic input and no external completion requests. They check ordered transfer-after-frame output, redraw/resume, inline ANSI attributes, real custom/Translator cards, literal options, closed streaming fences, budgets, timeout retirement, copy-source and settings reload. xterm verifies text cells, not Kitty pixel display. The optional synthetic compositor verifies the actual PNG content and placement geometry, but is **not** a live terminal screenshot.

The release record must distinguish measured local checks from untested physical Ghostty/Kitty rendering, other OSs and browser appearance. A warm-geometry benchmark is not an end-to-end latency guarantee; streaming responsiveness needs both asynchronous rasterization and bounded main-thread work.
