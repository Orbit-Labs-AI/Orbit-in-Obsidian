# Rich Markdown for Pi

English | [简体中文](README.zh-CN.md)

**Rich Markdown (richmd) 0.0.5** adds richer Markdown and locally typeset LaTeX to **Pi 1.3.0**, including completed formulas while an answer is still streaming. It does not modify Pi's installed source or rewrite messages, saved conversations or tool results. An optional, enabled-by-default prompt guideline asks the model to write mathematics as LaTeX rather than Unicode/plain-text substitutions. Rendering makes no model calls and uses no cloud service.

**For typeset equations like a mathematical document, run Pi directly in Ghostty or Kitty. Apple Terminal cannot display those pixels; no Pi setting can add an image protocol to it.** Prose remains terminal text, not proportional browser typography. Other terminals retain readable structural text and an explicit private browser preview.

## Requirements and installation

Requires **Node.js 22.19+** and **Pi SDK/TUI exactly 1.3.0**. The guarded, reversible adapter uses a small private Markdown API surface; other Pi versions retain native rendering with a warning. Pi supplies its peers: do not install a second SDK/TUI copy. Dependencies are pinned in `package-lock.json`; no build, system TeX, browser engine or dependency lifecycle scripts are required.

Try one invocation from an Orbit-Tools checkout, without another Rich Markdown copy loaded:

```sh
npm --prefix Pi/rich-markdown ci --ignore-scripts --legacy-peer-deps
pi -e ./Pi/rich-markdown/index.ts
```

For persistent use, install a tagged snapshot in a fresh stable directory **outside the branch-switching checkout**. From the repository root after fetching the release tag:

```sh
(
  set -eu
  install_dir="$HOME/.local/share/pi-extensions/rich-markdown-0.0.5"
  test ! -e "$install_dir" || { printf 'Choose a new installation directory.\n' >&2; exit 1; }
  git rev-parse --verify 'rich-markdown-v0.0.5^{commit}' >/dev/null
  mkdir -p "$install_dir"
  git archive rich-markdown-v0.0.5 Pi/rich-markdown | tar -x -C "$install_dir" --strip-components=2
  git show rich-markdown-v0.0.5:LICENSE > "$install_dir/LICENSE"
  npm --prefix "$install_dir" ci --ignore-scripts --legacy-peer-deps
  pi install "$install_dir"
)
```

`pi install` registers a personal local package; it does not publish anything. **When upgrading, replace only the existing Rich Markdown package entry after testing the new copy. Never register two copies, overwrite the whole settings file, or overwrite the active source directory.** Keep the old copy for rollback. Run `/reload` or restart Pi to activate the new registration. No npm release is published.

## Commands and configuration

```text
/rich-markdown status
/rich-markdown setup
/rich-markdown demo
/rich-markdown demo math
/rich-markdown demo blocks
/rich-markdown source
/rich-markdown preview
/rich-markdown preview demo
/rich-markdown export
/rich-markdown export demo
/rich-markdown on
/rich-markdown off
/rich-markdown math auto
/rich-markdown math text
/rich-markdown images on
/rich-markdown images off
/rich-markdown prompt on
/rich-markdown prompt off
/rich-markdown clear-images
```

- `status`: renderer, protocol, cell size, fallback reason, retained images, queue/failure counts and last worker-job latency. The latency is client-side job time, not an end-to-end guarantee.
- `setup`: terminal-specific guidance, **without changing anything**. In Apple Terminal it explains the Ghostty/Kitty requirement. Never force `PI_IMAGE_PROTOCOL` on an unsupported terminal; Pi settings override environment variables.
- `demo`, `demo math`, `demo blocks`: synthetic, display-only samples, including the Gaussian integral, Basel sum, small-angle approximation, matrices, code, Mermaid and pink/blue/green surfaces. No model request or context entry is made.
- `source`: opens the last completed assistant answer's original Markdown/LaTeX in Pi's native editor for selection/copy. Edits are discarded; nothing is sent. This is the source-copy alternative to selecting raster placeholders.
- `preview` / `export`: generate a private temporary HTML document from **only the last completed assistant answer**, excluding user messages, thinking and tools. `preview` also opens it on macOS; other platforms report its path. `demo` selects synthetic content. This is not a permanent export.
- `on` / `off`: enable Rich Markdown or restore native rendering. `math auto` uses images when supported; `math text` (also the compatible alias `math unicode`) selects text math.
- `images on|off`: explicitly saves Pi's native `terminal.showImages` preference and **reloads Pi**, so native image components and this plugin agree. Busy/compacting sessions reject this command before saving; retry when idle. Other commands do not change that preference.
- `prompt on|off`: controls the one stable LaTeX guideline added to interactive TUI turns. It requests `$...$` inline and `$$...$$` display syntax. It cannot force provider compliance and never rewrites an existing answer. Code, currency and literal symbols are not guessed into formulas.
- `clear-images`: frees owned Kitty images and reuploads on the next render; useful after an external terminal-side clear.

Preferences live in `<agent-dir>/rich-markdown.json` (normally `~/.pi/agent/rich-markdown.json`): `enabled: true`, `math: "auto"`, `prompt: true` by default. Existing `math: "unicode"` configurations remain valid. Pi's `terminal.showImages`, `markdown.mermaid`, theme and project-trust settings are respected. RPC, JSON and print mode get neither rendering hooks nor the prompt guideline.

## Rendering and terminal support

| Terminal path | Inline LaTeX | Display LaTeX |
| --- | --- | --- |
| Direct Ghostty / Kitty | Baseline-aligned one-row images when legible | Centered images, including quotes, lists and real custom/Translator cards |
| Other Kitty-protocol terminals | Text | Native images in top-level, uncolored blocks |
| iTerm2 protocol, regular mode | Text | Native images in top-level, uncolored blocks |
| iTerm2 protocol, fullscreen | Text | Text; Pi disables this protocol in fullscreen |
| Apple Terminal, tmux/screen, unsupported path | Text | Structural text or intact source |

This is capability-gated, not a promise that every terminal version works identically. Too-tall inline formulas retain text instead of shrinking into illegibility; tables keep inline text. Use display math for large fractions and matrices. An inline image that native wrapping would split across rows also falls back to text. Rasters are not selectable mathematical text: use `source` or the browser preview. Terminal-owned scrollback is already printed output and cannot be retroactively repaired. Pixel appearance, font changes and GPU behavior require a physical-terminal check.

Completed `$...$`, `\(...\)`, `$$...$$`, `\[...\]` and **closed** `math` fences can render before the answer finishes. Incomplete tokens/fences stay readable and do not enqueue transient typesetting jobs. Ordinary code, including `tex`/`latex` fences, stays literal. No second terminal renderer or Pi-source patch is installed.

MathJax produces SVG paths in a bounded worker; Resvg makes transparent PNGs on exact terminal-cell canvases, normally at double density. Geometry is cached separately from width/theme-specific rasters. Worker completions coalesce repaint requests over 32 ms; this is not a fixed latency guarantee. No timer polls the transcript. Supported image sessions prewarm the worker; text-only sessions do not pay that startup cost. A pending image shows text, then upgrades in place.

Kitty Unicode placeholder cells carry the grid and a stable per-session image ID. Pixel uploads travel through the **existing host terminal writer after the frame**, not inside visible Markdown lines, preserving wrapping and card backgrounds. A reversible instance-level observer handles same-size clears, forced redraws and stop/start recovery as well as geometry changes. Uploads are deduplicated. Only owned image IDs are deleted; budgets refuse new images rather than evicting pixels still referenced by cached rows. No SGR underline-color encoding is used, avoiding Pi 1.3.0's ANSI tracker incompatibility. The [rendering design and research](docs/rendering.md) explains the trade-offs, bounds and primary references.

## Rich Markdown beyond formulas

- Six heading levels, nested lists/tasks and preserved ordered markers; bordered, aligned, wrapping tables that become stacked records at narrow widths.
- Framed syntax-highlighted code with language labels, preserving indentation, repeated spaces, blank lines and literal contents.
- Native emphasis, strikethrough, quotes and rules; safe OSC 8 links when supported, visible targets otherwise. Executable link schemes are not activated; raw HTML is source, not executed.
- Full-row backgrounds on Markdown, Box and Text surfaces, including padding, nested backgrounds, resets and cached/theme/resize redraws. Text/log output is **not** reinterpreted as Markdown. Existing native image reservation rows remain untouched.
- A narrow display-only recovery for short translated CJK colon labels such as `**说明：**正文` and `**说明： **正文`. Code, escapes, longer delimiter runs, tokens and saved source stay unchanged. Prefer portable source `**说明**：正文` or `**说明：** 正文`.
- Structural text equations use public KaTeX MathML for fractions, radicals, scripts, limits, matrices, cases and alignment. Unsupported semantics keep native/compact/source fallbacks rather than discarding notation. Whole structures are centered, not individual rows; overflow never wraps a two-dimensional fraction into nonsense.
- Supported complete Mermaid flowcharts, sequence, class, state and entity diagrams render in the terminal; unclosed, streaming, unsupported, warning-producing or oversized drawings retain source. Pi's native Mermaid mode remains respected. Browser preview supports additional diagram types.
- Standalone local/embedded PNG/JPEG/GIF references can produce small ANSI half-block thumbnails; GIF uses its first frame. Remote, inline, unsupported, fully transparent or failed images stay references. No TUI network request occurs. WebP/APNG are not TUI thumbnails; the preview can embed supported WebP.

## Privacy and resource limits

Formula source and TUI rasters stay in memory, apart from the graphics stream sent to the terminal. They are not added to messages or deliberately logged/saved. Terminal logging, scrollback and terminal-managed image caches are outside the plugin's control. Worker diagnostics are discarded. A renderer is not an OS sandbox.

Automatic local thumbnails are confined to the working directory. Unsupported platforms and network/UNC paths are rejected **before filesystem access**. Symlinks and opened descriptors are checked using `/usr/sbin/lsof` on macOS or `/proc/self/fd` on Linux; missing verification retains references. FIFOs/non-regular files are rejected. Unsupported platforms, including native Windows, do not read unverifiable local images.

Browser previews are explicit. Remote images require **per-preview confirmation**, listing hosts rather than private query parameters. Approval permits bounded public HTTPS requests/redirects, not sending the conversation; URLs themselves may contain sensitive parameters. Credentials, custom ports, LAN/loopback/link-local destinations and unsafe schemes are rejected; DNS is pinned and every redirect revalidated. No cookies, auth headers or referrers are forwarded.

Preview HTML embeds local fonts, KaTeX CSS, Highlight.js and Mermaid; no CDN is used. CSP blocks external connections, frames, forms and arbitrary scripts. Only nonce-authorized bundled Mermaid runs in strict mode, without initialization directives, click handlers or external icon packs. External SVG/HTML images are not loaded. Ordinary clickable links can contact their destinations when followed. Heading slugs handle duplicates and the preview includes an outline and footnotes.

Limits include:

- Math: 8,192 source characters, 64 image requests per component pass, 32 queued/active jobs and 256 KB request storage, five-second job deadlines, one active/retiring worker. A broken worker or three consecutive timeouts disables new workers until reload.
- SVG geometry: 128 entries / 4 MB / 4,096 attempts. Rasters: 96 entries / 16 MB / 4,096 attempts. Evicted/failed requests do not restart endlessly during repaint. Kitty transport: 128 retained images / 16 MB encoded / 32 million decoded pixels; 4,096 bounded ID keys. A PNG is at most 2 MB / four million pixels; cell canvases at most 4,096 pixels per side, display images at most 32 rows.
- Structural math: 2,048 source characters, 1,024 nodes, depth 48, 256 × 64 cells, 8,192 occupied cells and a cumulative work budget; 128 cached results / approximately 512 KiB. Terminal Mermaid: 8,192 characters / 160 source lines, 128 cached entries / approximately 2 MB.
- Thumbnails: 8 MiB input, four million pixels, maximum side 8,192; output at most 64 × 40 pixels / 20 rows, no upscaling. Eight jobs / 24 MiB request text, five-second deadlines, 96 cached entries / 512 KiB RGBA, 4,096 attempts. Same-path files and failed/evicted results retry only after reload.
- Preview: 256 KB Markdown, 128 formulas of at most 8,192 characters, 24 diagrams of at most 50,000 characters / 500 edges, 12 distinct images, 8 MB per image / 24 MB embedded total including repetitions; 20-second total network deadline, five seconds per request, two redirects.

Preview directories are private (`0700`), HTML files `0600`; at most eight previews are retained and removed on normal reload/shutdown. A crash can leave temporary files; browser memory/history and user-saved copies are not cleaned by the plugin.

## Verification

```sh
cd Pi/rich-markdown
npm ci --ignore-scripts --legacy-peer-deps
npm run check
npm test
npm audit --omit=dev
```

The full suite requires macOS/Linux, Pi SDK/TUI exactly 1.3.0 and the repository Translator card. Host discovery does not depend on the author's home directory. Set `PI_SDK_PATH` to the desired SDK's `dist/index.js`; TUI resolves from that same installation. A standalone copy needs `PI_TRANSLATOR_CARD_PATH` pointing to Translator's `pi/card.mjs`. Missing dependencies **fail**, not silently skip. Type checking resolves declarations in memory, without generated host files. Native Windows full-suite execution is unsupported; its no-filesystem fallback is tested with mocks, never a real network share.

Tests use synthetic content, isolated configuration, real Pi components/extension loading, xterm cell emulation and mocked HTTPS; no credentials or paid model calls. Coverage includes streaming closure, real custom/Translator cards, immutable source, literal code, source-copy/prompt controls, image-setting reload, wrapping/ANSI attributes, both TUI modes, same-size redraw/resume, resize/overlays, cache/worker limits, containment/SSRF, preview consent and cleanup. See the release notes for actual counts and unresolved platform checks. Automated protocol/cell tests do **not** establish physical graphics quality or browser appearance.

Run `node scripts/benchmark.mjs` for synthetic closed-formula-to-placeholder timing through the real assistant component, worker and 32 ms repaint scheduler (no terminal transport/GPU). Optional synthetic proofs: `node test/kitty-proof.mjs` composites actual transmitted PNGs into a cell grid; `FORCE_COLOR=3 node test/render-proof.mjs` makes text-cell proofs (`--math` / `--inline` variants). Both print a private temporary directory; remove it when finished. These are not live screenshots. System-font fallback can differ from a terminal. Manually check all demos in Ghostty/Kitty and Apple Terminal, and `preview demo` in a browser. If a browser harness blocks local files, do not bypass it with a server.

## Versions, rollback and removal

Version 0.0.4 was the first repository source release. The earlier local sequence **0.0.1 → 0.0.2 → 0.0.3** is documented history, not independently recoverable Git releases. See the [changelog](CHANGELOG.md) and [import provenance](docs/provenance.md). Development uses `rich-markdown`; release tags are `rich-markdown-v<version>`. Existing package identity, commands and persisted entry IDs are retained. Dependency/Pi versions are independent of the plugin version; old demo entries are not migrated.

Use `off` for immediate native fallback. To roll back, register only the previous stable package path and reload. To uninstall a stable copy, run `pi remove /absolute/path/to/that/copy`, then `/reload`. For legacy `local/rich-markdown`, remove only that package entry from Pi settings. After unloading, optionally remove that package directory and `<agent-dir>/rich-markdown.json`. Do not remove other extensions, settings or conversations. Inspect leftover `pi-rich-preview-` temporary directories after a crash before deleting them. Saved synthetic demo entries remain.

## License

[MIT](../../LICENSE). Dependency licenses/notices remain with their packages. The [design references](docs/rendering.md#prior-art-and-licenses) credit related Pi extensions and the graphics specification; this package neither installs nor depends on those competing renderers.
