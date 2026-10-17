# Rich Markdown for Pi

English | [简体中文](README.zh-CN.md)

**Rich Markdown (richmd) 0.0.4** provides display-only rendering for **Pi 1.3.0**. It improves the TUI automatically and provides an explicit, private browser preview when a terminal cannot represent the content faithfully. Installed Pi release files, original messages, saved conversations, and model context are not rewritten. No model calls or cloud rendering services are used.

## Versions and source history

The original local README records the sequence **0.0.1 → 0.0.2 → 0.0.3 → 0.0.4**:

- **0.0.1:** initial local TUI rendering and MathJax formulas.
- **0.0.2:** richer Markdown layouts and private browser previews.
- **0.0.3:** full-row colored backgrounds, terminal Mermaid, and local raster thumbnails.
- **0.0.4:** structural text math, frameless equations, expanded inline-formatting regression coverage, and display-only recovery of translated CJK bold labels.

The available source snapshot is **0.0.4**, the first import into Orbit-Tools. Earlier versions are documented history, not independently recoverable or verified Git releases; no older source snapshots, dates or tags are fabricated. See the [changelog](CHANGELOG.md) and [release provenance](docs/provenance.md). Development uses the `rich-markdown` branch; release tags use `rich-markdown-v<version>`. The package remains private and is not published to npm.

Pi's compatibility version and dependency versions are independent and are not renumbered. Existing saved entries/conversations are not rewritten; newly generated demo entries use the current package release number. The package name `fhgs-pi-rich-markdown`, `/rich-markdown` command, settings filename and persisted entry identifiers are retained for compatibility.

## Requirements and installation

Requires **Node.js 22.19+** and **Pi exactly 1.3.0**. Pi supplies its SDK/TUI; do not install another copy of those peer dependencies. Runtime dependencies are locked in `package-lock.json`; no build or dependency lifecycle scripts are needed. macOS and Linux have supported local-image containment checks; unsupported platforms retain image references rather than reading unverifiable local files. Physical terminal graphics and browser appearance still require manual checking.

For one invocation, from an Orbit-Tools checkout:

```sh
npm --prefix Pi/rich-markdown ci --ignore-scripts --legacy-peer-deps
pi -e ./Pi/rich-markdown/index.ts
```

Do not load this test copy alongside another installed Rich Markdown copy. A branch-switching checkout is not a stable installation. For persistent use, copy the tagged source to a **new directory outside Git**, then register that path with Pi. From the repository root after fetching the release tag:

```sh
(
  set -eu
  install_dir="$HOME/.local/share/pi-extensions/rich-markdown-0.0.4"
  test ! -e "$install_dir" || { printf 'Choose a new installation directory.\n' >&2; exit 1; }
  git rev-parse --verify 'rich-markdown-v0.0.4^{commit}' >/dev/null
  mkdir -p "$install_dir"
  git archive rich-markdown-v0.0.4 Pi/rich-markdown | tar -x -C "$install_dir" --strip-components=2
  git show rich-markdown-v0.0.4:LICENSE > "$install_dir/LICENSE"
  npm --prefix "$install_dir" ci --ignore-scripts --legacy-peer-deps
  pi install "$install_dir"
)
```

`pi install` registers the local path in your personal Pi settings; it does not publish a package. If already using `local/rich-markdown`, keep that installation unchanged or deliberately replace only its package entry after testing the new copy. Never register both copies. Do not overwrite your whole settings file or replace an active installation during a session.

## Enable and use

After registering the package, run `/reload` in an existing session, or restart Pi. Defaults are `enabled: true` and `math: "auto"`. Native `terminal.showImages` and `markdown.mermaid` preferences are respected rather than changed.

```text
/rich-markdown status
/rich-markdown demo
/rich-markdown demo math
/rich-markdown demo blocks
/rich-markdown preview
/rich-markdown preview demo
/rich-markdown export
/rich-markdown export demo
/rich-markdown on
/rich-markdown off
/rich-markdown math auto
/rich-markdown math unicode
```

- **`demo`** displays a synthetic rendering sample without making a model request or entering model context.
- **`demo math`** displays fractions, radicals, scripts, sums, integrals, matrices, cases, and aligned equations. It is also synthetic and display-only.
- **`demo blocks`** displays Markdown, code, formulas, Mermaid, and an image in the host's pink/custom, blue/user, and green/tool-result backgrounds. Exact colors depend on the active theme. Formatting samples appear both after the inner panels and outside the colored cards to check style restoration.
- **`preview`** opens the last completed assistant answer in the default browser on macOS. It does not export the conversation, user messages, thinking, or tool output. On other systems it reports the local file path.
- **`preview demo`** opens the synthetic sample instead of conversation content.
- **`export`** generates the same private HTML without opening a browser. This is a temporary preview, not a permanent export.
- **`status`** reports the active mode, terminal image capability, and fallback reason.
- **`off`** restores native TUI rendering. Preferences are stored in `~/.pi/agent/rich-markdown.json` (or the configured agent directory), not in project files.

## What renders where

| Content | Pi TUI | Local browser preview |
| --- | --- | --- |
| Headings | Six distinguishable levels, rules, indentation; no literal hash prefixes | Six typographic levels, linked outline, conventional heading anchors |
| Lists and tasks | Nested markers, aligned continuation lines, checkboxes, original-marker option | Nested ordered/unordered/task lists |
| Tables | Bordered, aligned, wrapping cells; stacked records on narrow screens | Responsive, horizontally scrollable tables |
| Code | Framed, highlighted blocks with language labels; inherit colored cards, shaded elsewhere | Highlighted, scrollable blocks |
| Links | OSC 8 when supported; visible URLs otherwise; local file targets | Web, email, document anchors, and local targets within the working directory |
| Markdown images | Small ANSI thumbnails for local/embedded PNG/JPEG/GIF; alt text and references remain; no network requests | Embedded PNG/JPEG/GIF/WebP, with alt text and captions |
| Mermaid | Native diagrams remain intact; supported fences also render as Unicode inside cards | Bundled Mermaid renders supported diagrams as SVG and retains expandable source |
| Inline math | Pi's Unicode rendering | Selectable KaTeX with MathML |
| Display math | Frameless, centered MathJax images in compatible uncolored transcripts; structural Unicode math elsewhere, with native/compact/source fallbacks | KaTeX equation blocks, including nested formulas |
| Colored surfaces | Full-line parent backgrounds, including blank rows, wrapping, borders, and padding | Document styling, not a TUI screenshot |
| Other Markdown | Native emphasis, strikethrough, quotations, rules, inline code, escaping | These features plus linked footnotes |

Code indentation, repeated spaces, blank lines, and literal content are preserved. Markdown, image syntax, and math inside ordinary code are **not interpreted**. A fence explicitly labeled `math` is an equation; `tex` and `latex` fences remain code. A supported, complete `mermaid` fence can be a diagram in both the TUI and the full preview.

Inline formatting uses Pi's Markdown parser inside and after colored cards: `**bold**`, `__strong__`, `****nested bold****`, `*italic*`, `***bold italic***`, and `~~strike~~`. Escapes, unmatched delimiters, inline code, and fenced code stay literal. In particular, `~~~~strike~~~~` is not GFM inline strikethrough, and four leading tildes can open a code fence; use `~~strike~~` for strikethrough. Background painting must not reinterpret these delimiters or leak text attributes into subsequent prose.

There is one narrow TUI display repair for translated **CJK colon labels**. CommonMark leaves `**语法说明：**正文` literal because punctuation immediately before the closer and a word immediately after it prevent that `**` from closing emphasis. An accidental inner space, as in `**说明： **正文`, also breaks native emphasis. Short, complete labels like these are recovered as bold using temporary inline tokens; the surrounding text and its spacing are preserved. Code, escapes, URLs, longer delimiter runs, unrelated malformed Markdown, stored source, and native lexer tokens are not rewritten. Portable source should instead use `**语法说明**：正文` or `**语法说明：** 正文`.

This repair applies to historical entries when Pi renders them again; it does not migrate session files or retranslate saved answers. Run `/reload` and revisit the entry (or restart/resume the session). Terminal-owned scrollback is previously printed output, not saved Markdown, and old copies there may remain visible. `/rich-markdown status` includes `Inline labels: CJK punctuation recovery` in this build; `/rich-markdown demo blocks` contrasts recovered labels with deliberately literal examples.

Heading anchors use GitHub-style slugs with duplicate handling. Unsafe executable link schemes are not activated. Raw HTML is shown as source rather than executed.

## Background composition

The pink/blue/green gaps came from SGR resets inside rendered rows returning to the terminal's default background instead of the enclosing card. The adapter composes each standard `theme.bg`/style scope across the entire row, including padding and truncation resets. RGB/indexed color operands are not mistaken for reset commands. Intentional nested backgrounds remain intact and return to their parent afterward.

Code, diagram, image, and fallback-math panels inherit an enclosing colored surface instead of cutting a differently shaded rectangle into it. Normal uncolored transcripts retain shaded panels; successfully rendered equations are frameless. Markdown with its own background, nested Boxes, and plain Text tool-result shells are covered; ordinary Text/log output is **not reinterpreted as Markdown**. Cached redraws, resizing, theme changes, and moving a Markdown component between surfaces are handled without modifying native cached line arrays. Opaque callbacks that transform text or move the cursor are not inferred as background scopes. Existing pixel-image rows owned by other renderers are left to the host; this adapter does not paint over their structural reservations.

## Text equation layout

Common display formulas now use an actual two-dimensional character layout, not merely a decorative box around Pi's original text. Successful equations have no full-width frame or `Equation · text`/`MathJax` label. The complete structure is centered as one unit; individually centering its rows would misalign fractions and matrices.

- Stacked fractions and nested denominators have aligned rules; adjacent fractions keep separate bars.
- Radicals have overbars, continuing stems for tall contents, and root indices.
- Scripts use Unicode only when the entire script can be represented; otherwise they occupy proper superscript/subscript rows. Named functions remain distinct from coefficients (`a sin² x`, not `asin² x`).
- Operator limits, matrices, piecewise cases, binomials, and aligned equations use consistent baselines and scalable supported delimiters.
- A layout is never wrapped or cropped to make it fit. A fitting native text layout is the next choice; otherwise a labeled linear `Equation · compact` form or original `Equation · source` is used. Narrowing and widening the terminal does not poison cached geometry. Inline, streaming, and thinking math continue to use native text handling.

The bounded text renderer consumes **public KaTeX MathML**, not private parser internals. Unsupported schema, style directives, accents, explicit row sizing, macro definitions/expansion primitives, and potentially lossy metadata select the native/text/source fallback rather than approximating away notation. KaTeX runs with trust disabled, strict errors, fresh macros, and expansion limits. The new layout is limited to 2,048 source characters, 65,536 markup characters, 1,024 nodes, depth 48, 256 × 64 cells, 8,192 occupied cells, and a cumulative layout-work budget. These synchronous limits are application guards, not an OS sandbox.

Its LRU holds at most 128 results / approximately 512 KiB, with 4,096 hashed request tombstones. Evicted/failed shapes use the fallback until `/reload` rather than repeatedly retypesetting during transcript repaint. Source strings are not retained in cache keys. Cached geometry is independent of width and theme, and returned rows are defensive copies.

## Terminal limitations

**Apple Terminal cannot display Pi's inline pixel images.** The improved structural text math works there and inside colored cards, but remains a monospaced character-grid approximation. Browser-quality fonts, fine positioning, and selectable typeset math require `/rich-markdown preview`; compatible terminals can instead show MathJax rasters. Small **ANSI half-block thumbnails** also work in Apple Terminal using ordinary colored character cells, not an image protocol.

- Kitty-protocol terminals, including Kitty and Ghostty, support formula images in regular and fullscreen modes. Pi supports iTerm2 images in regular mode but deliberately disables them in fullscreen mode. Multiplexers can impose further limits.
- The native `terminal.showImages` preference is respected and refreshed at prompt/agent boundaries and by `math auto`. This package does not change terminal settings.
- Completed, top-level display formulas in uncolored transcripts use local **MathJax → SVG → PNG** typesetting. Colored Markdown, enclosing Boxes, streaming, thinking, nested formulas, and custom extension cards retain text/source math. This avoids mixing pixel-image reservation rows with full-line backgrounds or Box padding. Inline formulas stay text in the TUI.
- Rasterization runs in a bounded worker. Structural text appears while an image is pending. Ready images also omit decorative frames/backend labels; the exactly empty image reservation rows required by Pi's fullscreen cropper remain intact.
- Unsupported expressions, font-dependent glyphs, and percentage-width/tagged layouts retain text/source rather than producing incomplete images. This is not a full TeX document compiler.
- Images are limited to 32 terminal rows. Extremely wide formulas shrink to fit; an impossibly narrow viewport may clip an unrepresentable wide character. Formula rasters are not selectable text; the original LaTeX is retained.
- Pi's `markdown.mermaid` setting and native Mermaid transformer remain respected. Additional card rendering supports flowcharts, sequences, classes, state diagrams, and entity relationships. The adapter retains source for unclosed/streaming fences, unsupported syntax, parser warnings, possibly shortened labels, or diagrams that cannot fit. A fitting drawing can omit decorative side borders rather than fall back solely because of frame padding. Layout is bounded to 8,192 source characters, 160 source lines, and a bounded 128-entry/approximately 2 MB cache; large diagrams remain source. The browser preview supports additional Mermaid types.

## Images and preview privacy

When Rich Markdown and `terminal.showImages` are enabled, **standalone local/embedded image references in displayed Markdown can be read automatically for TUI thumbnails**. Inline images remain references. TUI thumbnails never request remote URLs, DNS, or cloud services, and their bytes are not written to disk or added to model context. Remote images remain clickable references. These small approximations do not replace viewing the original image.

Raster decoding/downsampling runs in a lazy worker. TUI input is limited to 8 MiB, four million pixels, and an 8,192-pixel maximum side. Output is at most 64 × 40 pixels / 20 text rows, without upscaling; cell aspect ratio is respected. Transparent pixels inherit the card, and partial alpha blends against known RGB/extended-palette backgrounds. GIF uses its first frame; WebP, APNG, fully invisible images, unsupported formats, and failed decodes remain references. The queue has at most eight jobs and 24 MiB of request text, each active job has a five-second deadline, and cached RGBA is limited to 96 entries / 512 KiB. There are at most 4,096 attempts per extension lifetime. Files at the same path, failed requests, and evicted thumbnails are not retried until `/reload`, avoiding repaint/eviction loops.

Opening a **browser preview** is an explicit command, not an automatic export of every answer.

- Local raster images are read only within the working directory. Unsupported platforms (including native Windows) and network file paths are rejected before any filesystem lookup, so a rejected Windows file reference cannot contact an SMB share. Static symlink escapes are rejected, and the opened file descriptor is checked to catch ancestor-path substitution. Descriptor verification uses `/usr/sbin/lsof` on macOS or `/proc/self/fd` on Linux; unsupported platforms or unavailable verification retain references. FIFOs and other non-regular files are rejected without a blocking open.
- Embedded raster data URIs are supported. External SVG/HTML, unsupported formats, missing files, and unapproved images retain labeled references. Mermaid's internally generated SVG is separate from external image loading.
- **Remote images require a confirmation for each preview.** The prompt shows destination hosts, not private query parameters. Approval allows bounded public HTTPS requests and public HTTPS redirects; it does not send the rest of the conversation. Requested URLs themselves may contain sensitive query parameters, so decline if unsure.
- Requests reject embedded credentials, custom ports, loopback/LAN/link-local addresses, and unsafe schemes. DNS is pinned to a validated public address and each redirect is revalidated. Cookies, authentication headers, and referrers are not forwarded.
- Assets are embedded into the private HTML. Fonts, KaTeX CSS, and Mermaid code are bundled locally: no CDN is used. The document's CSP blocks external browser connections, frames, forms, and arbitrary scripts. Only nonce-authorized bundled Mermaid code runs. Mermaid uses strict security mode; custom initialization directives/frontmatter, click handlers, and external icon packs are not enabled. Failures retain diagram source.
- Ordinary links remain user-clickable. Following one can contact its destination; that is distinct from loading the preview itself.
- Preview directories use mode `0700`, and HTML files use `0600`. Up to eight are retained and removed on normal `/reload` or session shutdown. A process crash or forced termination can leave files in the OS temporary directory. Browser memory, history, and user-saved copies are outside the extension's cleanup control.

Preview limits: 256 KB Markdown, 128 formulas, 8,192 characters per formula, 24 diagrams of at most 50,000 characters each, 500 Mermaid edges, 12 distinct images, 8 MB per downloaded/local image, and 24 MB of embedded image data per document (including repeated references). Network image work has a 20-second overall deadline, 5-second per-request deadline, and at most two redirects. These are application safeguards, not an OS sandbox.

## Compatibility and lifecycle

Pi's public `registerMarkdownTransformer()` accepts only strings; it cannot safely insert multi-row image components. This package uses a **guarded, reversible in-memory adapter** around `Markdown.render()`, the private `renderToken()`, `renderInlineTokens()`, and the background composition of `Box.render()` / `Text.render()`. Method shapes and writability are checked before installing any hook. The native parser, themes, escaping, highlighting, and other transformers remain in use. No managed release files are patched.

The adapter activates only in TUI sessions, restores previous methods on shutdown/reload, and clears cached placeholders. It is deliberately gated to Pi 1.3.0; other versions keep native rendering with a warning. Revalidate after upgrading Pi rather than removing the version guard. Other prototype-replacing renderers may be incompatible.

RPC, JSON, print mode, and message data are untouched. Formula jobs use local TeX package allowlists, fresh macro state, and time/expansion/pixel/cache limits. Formula source and rasters are not logged or saved by the TUI renderer. The explicit browser-preview command necessarily writes its selected source's rendered content to private temporary files.

The raster math cache retains at most 96 results / 16 MB, with 4,096 unique attempts per extension lifetime. Evicted formulas use text until `/reload`; transcript repaints cannot create an endless eviction/retypesetting loop.

Dependencies are pinned in `package-lock.json`. MathJax 3 supplies the worker SVG API, resvg supplies PNG output/raster thumbnails, and grok-mermaid supplies terminal diagrams. KaTeX supplies public MathML for the text layout and browser math; `@xmldom/xmldom` is an explicit dependency and override at patched version `0.9.12`. The preview also uses Marked, Highlight.js, Mermaid, GitHub-style heading slugs, and footnotes. `@xterm/headless` is a development-only terminal emulator for cell-level regression checks.

## Verify and remove

```sh
cd Pi/rich-markdown
npm ci --ignore-scripts --legacy-peer-deps
npm run check
npm test
npm audit --omit=dev
```

The complete test suite requires **macOS or Linux**: it checks POSIX permissions, FIFOs and platform-specific descriptor verification. Native Windows is not a supported full-test host; the unsupported-platform image fallback is tested with isolated mocks, not a real network share. This import was checked on macOS; Linux and physical terminal/browser appearance need separate verification.

Run these from the repository checkout so the Translator card regressions can load `../../Hooks/translator/pi/card.mjs`. Tests and type checking discover the installed Pi SDK/TUI without assuming this checkout lives under `~/.pi`. Discovery checks the managed current release, then local dependencies and the Pi launcher on `PATH`. For another installation, set `PI_SDK_PATH` to its `@earendil-works/pi-coding-agent/dist/index.js`; TUI must resolve from the same SDK and both must be exactly 1.3.0. A standalone source copy additionally needs `PI_TRANSLATOR_CARD_PATH` pointing to Translator's `pi/card.mjs`. Missing/incompatible hosts or a missing Translator card fail with setup guidance rather than silently skipping coverage. TypeScript is a locked development dependency; `npm run check` derives declaration paths in memory and writes no generated declarations.

Tests use the installed Pi 1.3.0 SDK/TUI, isolated settings, synthetic content, and mocked HTTPS transports. They cover layout, wrapping, native Mermaid compatibility, actual extension loading, image-row cropping, worker caching, preview generation, consent, link safety, image containment/SSRF limits, size limits, and cleanup races. New terminal-emulator checks inspect every column of colored rows, including the real translation-card, user-message, and tool-result components, nested backgrounds, compound resets, cache reuse, theme changes, and fullscreen scrolling/resizing. Inline-formatting tests use the real Pi theme and inspect bold, italic, strikethrough, underline, literal delimiters, and background boundaries after colored cards, including wrapping, cached redraws, theme changes, and fullscreen scrolling. CJK regressions include previously cached components, collapsed/expanded translation cards, immutable records/tokens, literal examples, and bounded label recovery. Math tests include exact structural snapshots, column/baseline invariants, unsupported-semantics fallbacks, macro isolation, LRU/attempt budgets, whole-block centering, narrow-screen recovery, and actual terminal-cell styling. Mermaid and thumbnail tests cover supported formats, lossy/source fallbacks, transparency, budgets, cancellation, and the host image preference. They do not use personal credentials or call a model. Browser JavaScript parsing and bootstrap tests are not a visual browser test, and synthetic terminal tests cannot prove physical graphics quality.

For an optional macOS **synthetic terminal-cell image** (not a screenshot of a live terminal), run `FORCE_COLOR=3 node test/render-proof.mjs`. It uses bundled examples and system fonts, writes 40/80-column PNGs to a new private temporary directory, and prints that path. Add `--math` for a formula-focused proof with uncolored, pink, blue, and green surfaces, or `--inline` to inspect inline formatting after code panels and after the colored cards. These optional proof files are not session previews; remove that reported directory when finished.

Manually verify `/rich-markdown demo`, `/rich-markdown demo math`, and `/rich-markdown demo blocks` in the actual terminal, and `/rich-markdown preview demo` in the actual browser. If a browser harness blocks `file:` navigation, perform full-preview visual verification manually outside that harness; do not start a server to bypass its restriction. Automated checks do not establish actual terminal or browser appearance.

For an immediate fallback, run `/rich-markdown off`. To stop loading a registered stable copy, run `pi remove /absolute/path/to/that/copy`, then `/reload`. For an existing `local/rich-markdown` installation, remove only that entry from the `packages` array in `~/.pi/agent/settings.json`, then `/reload`. Do not replace the settings file or remove unrelated extensions. After unloading, you may remove only that package directory and its `rich-markdown.json` preferences from the configured agent directory. Normal shutdown/reload removes owned previews; after a crash, inspect any leftover private `pi-rich-preview-` temporary directories before removing them. Saved synthetic demo entries are not deleted or migrated.

## License

[MIT](../../LICENSE). Dependency licenses and notices remain with the installed dependencies.
