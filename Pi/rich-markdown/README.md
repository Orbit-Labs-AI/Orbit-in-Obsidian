# Rich Markdown for Pi

English | [简体中文](README.zh-CN.md)

**Rich Markdown (richmd) 0.0.6** adds richer Markdown and locally typeset LaTeX to **Pi 1.3.0**, including completed formulas while an answer is still streaming. It does not modify Pi's installed source or rewrite messages, saved conversations or tool results. An optional, enabled-by-default prompt guideline asks the model to write mathematics as LaTeX rather than Unicode/plain-text substitutions. Rendering makes no model calls and uses no cloud service.

**Unreleased development:** the live draft preview described below is being developed on `rich-markdown`; it is not part of the 0.0.6 release. Existing 0.0.6 installations are unchanged. No new release, installation or automatic upgrade is implied.

**For typeset equations like a mathematical document, run Pi directly in Ghostty or Kitty. Apple Terminal cannot display those pixels; no Pi setting can add an image protocol to it.** Prose remains terminal text, not proportional browser typography. Other terminals retain readable structural text and an explicit private browser preview.

## Requirements and installation

Requires **Node.js 22.19+** and **Pi SDK/TUI exactly 1.3.0**. The guarded, reversible adapters use small private Markdown and default-editor layout API surfaces; other Pi versions retain native rendering with a warning. Pi supplies its peers: do not install a second SDK/TUI copy. Dependencies are pinned in `package-lock.json`; no build, system TeX, browser engine or dependency lifecycle scripts are required.

### Guided installation

**The guided installer is included starting with 0.0.6.** From the tagged source checkout, run:

```sh
cd Pi/rich-markdown
./install.sh --check
./install.sh
```

For an unpacked standalone archive, run the same commands from its root instead. `node scripts/install.mjs` is equivalent to `./install.sh`; `npm run setup -- --check` is also supported. There is deliberately **no npm install/postinstall hook**, startup prompt, or automatic installation when Pi loads the plugin.

The installer detects and explains the plan before asking for approval:

- **Node.js and Pi:** require Node.js 22.19+ and the existing Pi SDK/TUI exactly 1.3.0. Missing/incompatible hosts stop setup; it never installs or upgrades Pi or Node. `PI_SDK_PATH` can select a nonstandard host installation.
- **Renderer libraries:** inspect the pinned dependency metadata and native Resvg package. Missing/incompatible dependencies are installed with npm from `package-lock.json`, without lifecycle scripts, development dependencies or duplicate Pi peers. Complete dependencies are reused; a synthetic PNG smoke check must pass before registration. npm must already be available.
- **Ghostty / Kitty:** inspect executable PATH entries and macOS system/user application bundles. An existing Ghostty **or Kitty**, or evidence of a direct compatible terminal session, skips additional terminal installation. Environment hints are not a graphics test; uncommon application locations may need manual setup.
- **Optional Ghostty:** on a local Mac with neither terminal found and Homebrew available, offer `brew install --cask ghostty` separately. It repackages the official signed macOS DMG. Homebrew itself is never installed. Missing Homebrew, SSH, Linux distro differences and unsupported platforms receive [official installation guidance](https://ghostty.org/docs/install/binary), not downloaded shell scripts, new repositories or automatic privilege escalation. The plugin installer supports macOS/Linux; native Windows stays manual.
- **Other Pi plugins:** none are required. MathJax, KaTeX and Resvg are package dependencies, not separate Pi extensions. Competing math renderers are not installed or removed.

Approved installation copies only this package and its license into `<agent-dir>/local/rich-markdown-<version>` by default, outside Git. An identical copy is reused; a different/incomplete source copy is never overwritten. Every bundle path component must be a real directory or regular file, not a symlink into a checkout or elsewhere. Use `--dir` to choose a fresh directory, including when testing an Unreleased change against an existing installation of the same version. Broken dependencies in a registered copy are not repaired in place. Only the personal Rich Markdown package entry is added/replaced, preserving object-form resource filters and unrelated settings under Pi's settings lock. Existing settings are backed up with mode `0600` under `<agent-dir>/backups/`. Concurrent changes to this package's registration stop the update. Local `file://` registrations are recognized too. Multiple known personal registrations or a known personal `extensions` entry must be resolved/migrated first; project, command-line, wildcard and automatically discovered extension copies remain your responsibility. Preserved disabled filters stay disabled; review them in `pi config` if needed.

```sh
# Non-interactive: approve only the plugin, not an external terminal.
./install.sh --yes --without-ghostty
# Separately approve Ghostty if missing, supported, and Homebrew is available.
./install.sh --yes --with-ghostty
# Preview a different destination; never modify an active source directory.
./install.sh --check --dir "$HOME/.local/share/pi-extensions/rich-markdown-next"
```

`--check` makes no writes, network requests, command executions or consent prompts. Without `--yes`, non-interactive use cancels without changes. `--yes` alone does not approve Ghostty; `--with-ghostty` is separate, invocation-local consent. Both approvals skip an already installed compatible terminal. Each package-manager command has a 15-minute deadline; failures leave the copy for inspection, never register a failed renderer, and do not roll back package-manager changes. A failed optional terminal install does not undo a successfully installed plugin. Ctrl+C cancels installer subprocesses. Open Ghostty/Kitty yourself, return to the same folder, and run `pi --continue`; installing it does not upgrade Apple Terminal or move a running session. Run `/reload`, then `/rich-markdown setup` and `/rich-markdown demo math`. Text math and browser preview remain available when optional installation is declined.

### Manual installation and development

Try one invocation from an Orbit-Tools checkout, without another Rich Markdown copy loaded:

```sh
npm --prefix Pi/rich-markdown ci --ignore-scripts --legacy-peer-deps
pi -e ./Pi/rich-markdown/index.ts
```

For persistent use, install a tagged snapshot in a fresh stable directory **outside the branch-switching checkout**. From the repository root after fetching the release tag:

```sh
(
  set -eu
  install_dir="$HOME/.local/share/pi-extensions/rich-markdown-0.0.6"
  test ! -e "$install_dir" || { printf 'Choose a new installation directory.\n' >&2; exit 1; }
  git rev-parse --verify 'rich-markdown-v0.0.6^{commit}' >/dev/null
  mkdir -p "$install_dir"
  git archive rich-markdown-v0.0.6 Pi/rich-markdown | tar -x -C "$install_dir" --strip-components=2
  git show rich-markdown-v0.0.6:LICENSE > "$install_dir/LICENSE"
  npm --prefix "$install_dir" ci --ignore-scripts --legacy-peer-deps
  pi install "$install_dir"
)
```

`pi install` registers a personal local package; it does not publish anything. **When upgrading, replace only the existing Rich Markdown package entry after testing the new copy. Never register two copies, overwrite the whole settings file, or overwrite the active source directory.** Keep the old copy for rollback. Run `/reload` or restart Pi to activate the new registration. No npm release is published.

## Commands and configuration

```text
/rich-markdown status
/rich-markdown setup
/rich-markdown setup install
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
/rich-markdown draft on
/rich-markdown draft off
/rich-markdown math auto
/rich-markdown math text
/rich-markdown images on
/rich-markdown images off
/rich-markdown prompt on
/rich-markdown prompt off
/rich-markdown clear-images
```

- `status` (also `/rich-markdown` with no argument): a theme-aware, read-only status overlay. The summary groups effective rendering, terminal capability and preferences; press `d` for worker/image diagnostics and configuration commands. See [Reading the status screen](#reading-the-status-screen).
- `setup`: terminal-specific guidance and installed Ghostty/Kitty/Homebrew detection, **without changing anything**. In Apple Terminal it explains the Ghostty/Kitty requirement. Never force `PI_IMAGE_PROTOCOL` on an unsupported terminal; Pi settings override environment variables.
- `setup install`: the same optional Ghostty offer for existing users, with a native confirmation dialog displaying the exact command. Already installed compatible terminals are skipped. No other Pi plugins or runtimes are installed; no terminal/Pi settings or package registrations are changed. Start only while Pi is idle; duplicate setup commands are rejected. Reload/exit cancels an active installer process. This is TUI-only and is never invoked automatically.
- `demo`, `demo math`, `demo blocks`: synthetic, display-only samples, including the Gaussian integral, Basel sum, small-angle approximation, matrices, code, Mermaid and pink/blue/green surfaces. No model request or context entry is made.
- `source`: opens the last completed assistant answer's original Markdown/LaTeX in Pi's native editor for selection/copy. Edits are discarded; nothing is sent. This is the source-copy alternative to selecting raster placeholders.
- `preview` / `export`: generate a private temporary HTML document from **only the last completed assistant answer**, excluding user messages, thinking and tools. `preview` also opens it on macOS; other platforms report its path. `demo` selects synthetic content. This is not a permanent export.
- `on` / `off`: enable Rich Markdown or restore native rendering. `off` also clears the live draft preview. `math auto` uses images when supported; `math text` (also the compatible alias `math unicode`) selects text math.
- `draft on|off` **(Unreleased)**: show or clear the read-only [live draft preview](#live-draft-preview-unreleased) above the editor and compact standalone image paths in Pi's default editor, without changing editor text or transcript rendering. **Ctrl+Alt+I** separately opens exact-file confirmation for blocked local draft images; it does not approve a folder or attach images to a model request.
- `images on|off`: explicitly saves Pi's native `terminal.showImages` preference and **reloads Pi**, so native image components and this plugin agree. Busy/compacting sessions reject this command before saving; retry when idle. Other commands do not change that preference.
- `prompt on|off`: controls the one stable LaTeX guideline added to interactive TUI turns. It requests `$...$` inline and `$$...$$` display syntax. It cannot force provider compliance and never rewrites an existing answer. Code, currency and literal symbols are not guessed into formulas.
- `clear-images`: frees owned Kitty images and reuploads on the next render; useful after an external terminal-side clear.

Preferences live in `<agent-dir>/rich-markdown.json` (normally `~/.pi/agent/rich-markdown.json`): `enabled: true`, `math: "auto"`, `prompt: true` by default, plus **`draft: true` in Unreleased development**. Older files without `draft` default to enabled when loaded by that development version; the draft preference has no effect while Rich Markdown is off. Existing `math: "unicode"` configurations remain valid. Pi's `terminal.showImages`, `markdown.mermaid`, theme and project-trust settings are respected; live draft Mermaid intentionally stays source. RPC, JSON and print mode get no draft preview, rendering hooks or prompt guideline.

### Reading the status screen

The default summary fits a typical 80-column terminal and separates four groups:

- **Overview:** whether the renderer is on, off or unavailable; the effective math mode; and a short reason for that choice. Off/unavailable means native Pi rendering, not an active Rich Markdown image path. A stopped math worker is a visible warning; cached images may remain.
- **Terminal & capability:** terminal name, regular/fullscreen TUI mode, detected protocol and potential image support. Capability is **not** a claim that images are enabled or that a formula has already rendered.
- **Preferences:** automatic/text math, Pi's `terminal.showImages`, the live draft preference (Unreleased), and the LaTeX prompt guideline for future TUI turns. Draft preview is inactive when the renderer is off or unavailable; an enabled guideline is labeled inactive when the renderer is off or not initialized.
- **Commands:** terminal guidance and a formula demo to run after closing the overlay. Diagnostics also lists the existing preference and image-recovery commands; the screen itself never runs them.

Default keys:

| Key | Action |
| --- | --- |
| `d` | Switch between summary and diagnostics; start at the top of the selected view |
| `Esc`, `Enter`, `Ctrl+C` or `q` | Close and return focus to Pi |
| `Up` / `Down` | Scroll one row when content does not fit |
| `PageUp` / `PageDown` | Scroll a page |
| `Home` / `End` | Go to the top / bottom |

Pi's configured `tui.select.*` cancel, confirm and navigation keys are respected; `q`, `d`, `Home` and `End` are local shortcuts. The footer shows the configured keys and visible row range when scrolling is needed. Narrow screens wrap labels/values using Unicode terminal widths; short screens scroll with a fixed footer. Extremely small screens shorten the frame/hints, but keyboard close and navigation remain available. Only ordinary terminal text, box drawing and arrows are used—no Nerd Font or proprietary font is required. Colors follow Pi's theme, including changes while the overlay is open.

Diagnostics separates runtime versions/cell size, MathJax jobs, retained Kitty images and local thumbnails. **`Unavailable` is not zero; `Not measured` is not `0 ms`.** Last-job time is client-side worker time, not end-to-end display latency. Pi's reported cell dimensions may be defaults, not a confirmed measurement. Retained image counts do not prove current image rendering. State is read from memory on host redraws, without a polling timer.

Opening, navigating and closing status does not save preferences, edit terminal settings, add session/model-context entries, call a model or start rendering jobs. The status screen never invokes `setup install`; guided installation remains a separate, explicitly approved action.

## Live draft preview (Unreleased)

With Rich Markdown and `draft` enabled, a compact, read-only dock immediately **above the native editor** shows formatted Markdown and completed LaTeX as you type. Markdown/LaTeX source remains editable below: this is **not a full in-place WYSIWYG editor**. In Pi's default editor, eligible standalone image-path lines display compact `[Image · filename]` labels instead of long paths, with previews above. Moving the cursor into a path (Left/Home or clicking its label) reveals the exact source for editing; returning to the line end compacts it again. `draft off` restores the ordinary source view.

The dock samples text on host redraws, without polling. A separate, reversible Pi 1.3.0 layout adapter supplies detached display projections to native layout helpers; it never swaps or writes live editor state. Native input, undo, paste expansion, submission, autocomplete, history and IME handling remain with Pi. Existing custom editors and competing layout overrides are left alone; they retain source below the dock. Autocomplete also retains the native source view. Labels are display-only, not stored attachment tokens; ordinary text, inline paths mixed with prose and Markdown image syntax remain editable source.

- Complete formulas use the configured math mode: placeholder pixels on supported direct Ghostty/Kitty paths, structural text or literal source elsewhere. Incomplete math and ordinary code stay literal; closed `math` fences are eligible for formulas. Live Mermaid stays code to avoid diagram work on every keystroke.
- Up to **four distinct local images** are candidates: standalone paths (including quoted paths, backslash-escaped spaces, `@` prefixes, `~/` and local `file:///` URLs) and Markdown image references such as `![plot](./plot.png)`. For example, `"./my plot.png"` and `./my\ plot.png` are path spellings, not shell commands; no shell expansion is executed. PNG/JPEG/GIF/WebP structure and embedded frame dimensions are validated before display; PNG ancillary metadata is stripped and GIF uses its first frame. APNG and animated WebP stay unavailable. Code spans/fences are not scanned for attachments. Blocks containing math delimiters conservatively retain their image references as source; put an image on its own paragraph to preview it.
- The dock substitutes compact basenames/cards for image references; eligible standalone paths are also compacted in the default editor. When Pi's `terminal.showImages` permits images, a usable native image protocol provides pixel previews; images too narrow to fit iTerm2's integer-cell geometry fall back rather than overrun the editor. Elsewhere the dock uses ANSI thumbnails when decodable and small enough, or readable text labels. WebP can retain a text fallback without native graphics. With `terminal.showImages: false`, references remain labels and no draft image bytes are read.
- The viewport follows the **tail** of the draft, with a maximum of **18 rows and 35% of terminal height**. Earlier omitted content is labeled; short terminals can show fewer cards or just a heading. Above **16,384 source characters**, a paused notice replaces the preview; the full source remains editable and submittable. Slash/shell commands are not previewed as Markdown prompts.
- Emptying or submitting the editor clears the preview, as do `draft off` and `off`. Removing an image reference forgets its cached bytes and exact-file permission; adding it back requires new outside-file consent. Stale reads or confirmation results cannot repopulate a removed draft; removing its references also cancels an open approval dialog. Loaded images are snapshots, not file watches; remove/re-add a reference to retry a changed or failed file.

**Local-file consent:** with image display enabled, verified files whose canonical targets are inside the current working directory can be read automatically. Outside targets—including symlinks escaping that directory and Pi's clipboard temporary image paths—remain labeled until you press **Ctrl+Alt+I** and approve the listed **exact canonical files**. Consent is bound to their verified file identity/metadata, not a folder, home directory or temporary-directory root. The loader may inspect paths and metadata before consent, but does not read outside image contents until approved; changed identities, denied/unverifiable files and failures retain blocked/unavailable labels. No remote fetches, network/UNC paths or input `data:` URLs are allowed in this draft path. This permission does **not** expand the transcript's automatic-thumbnail policy or the browser preview's separate consent.

The preview uploads nothing, makes no model calls, does not add session entries and does not change submitted text or prompts; the existing optional LaTeX prompt guideline is separate. **An image card is not proof that image bytes are attached to the model request.** Pi inserts file paths when pasting clipboard images; Rich Markdown only previews those references and leaves Pi's submission behavior unchanged. See [Privacy and resource limits](#privacy-and-resource-limits) for read and rendering bounds.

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
- In the transcript, supported complete Mermaid flowcharts, sequence, class, state and entity diagrams render in the terminal; unclosed, streaming, unsupported, warning-producing or oversized drawings retain source. Pi's native Mermaid mode remains respected. Browser preview supports additional diagram types; live draft Mermaid stays code.
- In the transcript, standalone local/embedded PNG/JPEG/GIF references can produce small ANSI half-block thumbnails; GIF uses its first frame. Remote, inline, unsupported, fully transparent or failed images stay references. No TUI network request occurs. WebP/APNG are not ANSI thumbnails; browser preview can embed supported WebP, and the Unreleased draft dock can use native image previews.

## Privacy and resource limits

Explicit, approved installation contacts the configured npm registry or Homebrew/application download services and uses their normal caches; it does not send conversation content or make model calls. Package-manager output is discarded by the installer rather than saved in Pi's transcript. Package managers may retain their own logs/caches and install their own dependencies. Homebrew auto-update, analytics and sudo use (`HOMEBREW_NO_SUDO=1`) are disabled for the installer subprocess, not as global preferences. Subprocesses have no interactive stdin; password/authentication requirements fail rather than being automated. Cancellation sends SIGINT and then SIGKILL to owned process groups and observed descendants, including Homebrew's separate command groups. Before each signal, a bounded `ps` snapshot rechecks process IDs, groups and start times, never arguments or environment. Missing or changed metadata prevents descendant/group signals; only the still-live direct child has a fallback signal. Inspection and POSIX signalling are not atomic, and start-time precision is platform-limited, so cleanup remains best-effort if processes escape or cannot be verified. This is not an OS sandbox. Setup does not launch apps, change shell profiles, force graphics protocols, or install anything on session startup. Local settings backups can contain private settings: keep them private and remove them yourself when no longer needed.

Formula source and TUI rasters stay in memory, apart from the graphics stream sent to the terminal. They are not added to messages or deliberately logged/saved. Terminal logging, scrollback and terminal-managed image caches are outside the plugin's control. Worker diagnostics are discarded. A renderer is not an OS sandbox.

Automatic local **transcript** thumbnails remain confined to the working directory. Unsupported platforms and network/UNC paths are rejected **before filesystem access**. Symlinks and opened descriptors are checked using `/usr/sbin/lsof` on macOS or `/proc/self/fd` on Linux; missing verification retains references. FIFOs/non-regular files are rejected. Unsupported platforms, including native Windows, do not read unverifiable local images.

The Unreleased draft uses a separate, exact-file loader with the same supported-platform/descriptor requirements, not a broader transcript allowlist. Outside-file consent is memory-only and pinned to canonical paths plus device/inode, mode, size and modification/change timestamps; these are rechecked around opening and reading. Path substitution or file mutation fails closed. Removing a reference, clearing/submitting the draft, disabling draft/image display, or unloading revokes the applicable consent. Draft text and image bytes are not deliberately logged, saved or uploaded by the preview; terminal output/caches still fall outside its control. No input remote or `data:` image is fetched/decoded. Internally generated raster data for an already authorized local file is only a rendering handoff, not permission to load arbitrary embedded input.

Browser previews are explicit. Remote images require **per-preview confirmation**, listing hosts rather than private query parameters. Approval permits bounded public HTTPS requests/redirects, not sending the conversation; URLs themselves may contain sensitive parameters. Credentials, custom ports, LAN/loopback/link-local destinations and unsafe schemes are rejected; DNS is pinned and every redirect revalidated. No cookies, auth headers or referrers are forwarded.

Preview HTML embeds local fonts, KaTeX CSS, Highlight.js and Mermaid; no CDN is used. CSP blocks external connections, frames, forms and arbitrary scripts. Only nonce-authorized bundled Mermaid runs in strict mode, without initialization directives, click handlers or external icon packs. External SVG/HTML images are not loaded. Ordinary clickable links can contact their destinations when followed. Heading slugs handle duplicates and the preview includes an outline and footnotes.

Limits include:

- Live draft (Unreleased): 16,384 source characters; a tail viewport capped at 18 rows / 35% terminal height, with a paused notice above the source limit. At most four local image references, 8 MiB per file / 16 MiB total original file bytes (not base64 string length), four million pixels and 8,192 pixels per side. Reads are serial with five-second deadlines; a timed-out OS operation must retire and close its descriptor before another reader starts. Unchanged failed entries do not retry on every repaint. Draft formulas have a separate lazy worker/cache and Kitty transport budget from transcript formulas, with at most eight image requests per draft component pass; the worker/cache and transport bounds below apply independently.
- Transcript math: 8,192 source characters, 64 image requests per component pass, 32 queued/active jobs and 256 KB request storage, five-second job deadlines, one active/retiring worker. A broken worker or three consecutive timeouts disables new workers until reload.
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
bash -n install.sh
node --check scripts/install.mjs
```

The full suite requires macOS/Linux, Pi SDK/TUI exactly 1.3.0 and the repository Translator card. Host discovery does not depend on the author's home directory. Set `PI_SDK_PATH` to the desired SDK's `dist/index.js`; TUI resolves from that same installation. A standalone copy needs `PI_TRANSLATOR_CARD_PATH` pointing to Translator's `pi/card.mjs`. Missing dependencies **fail**, not silently skip. Type checking resolves declarations in memory, without generated host files. Native Windows full-suite execution is unsupported; its no-filesystem fallback is tested with mocks, never a real network share.

For Unreleased draft development, the same suite must also verify literal source/code and incomplete math, path parsing and compact labels, native-editor/custom-editor coexistence, commands/defaults, empty/submitted/off cleanup, stale-result rejection, exact-file consent/revocation, symlink/metadata races, serial deadlines and size/pixel limits. These are acceptance requirements, not a claim that this documentation change ran the suite or validated host behavior. The suite also checks default-editor image labels, source reveal, cursor/mouse navigation, native paste/undo/submission, Unicode widths, custom-editor fallback and reversible layout hooks. Physical checks still need typing, undo, autocomplete/history and IME, clipboard/path paste, consent deny/approve, resize and both TUI modes in graphics and text-only terminals; confirm that the dock and compact labels leave the underlying source intact.

Tests use synthetic content, isolated configuration, real Pi components/extension loading, xterm cell emulation and mocked HTTPS; no credentials or paid model calls. Coverage includes streaming closure, real custom/Translator cards, immutable source, literal code, source-copy/prompt controls, image-setting reload, wrapping/ANSI attributes, both TUI modes, same-size redraw/resume, resize/overlays, status command loading and keyboard focus/scroll/close, status theme/Unicode/narrow-screen handling and inactive/fallback states, cache/worker limits, containment/SSRF, preview consent and cleanup. See the release notes for actual counts and unresolved platform checks. Automated protocol/cell tests do **not** establish physical graphics quality or browser appearance. Installer tests use synthetic package/app inventories, isolated settings and mocked npm/Homebrew commands; real Node child processes test cancellation and argument handling. They do not install a desktop terminal or prove a live Homebrew/distro download succeeds.

Run `node scripts/benchmark.mjs` for synthetic closed-formula-to-placeholder timing through the real assistant component, worker and 32 ms repaint scheduler (no terminal transport/GPU). Optional synthetic proofs: `node test/kitty-proof.mjs` composites actual transmitted PNGs into a cell grid; `FORCE_COLOR=3 node test/render-proof.mjs` makes text-cell proofs (`--math` / `--inline` variants). Both print a private temporary directory; remove it when finished. These are not live screenshots. System-font fallback can differ from a terminal. Manually check all demos in Ghostty/Kitty and Apple Terminal, and `preview demo` in a browser. If a browser harness blocks local files, do not bypass it with a server.

## Versions, rollback and removal

Version 0.0.4 was the first repository source release. The earlier local sequence **0.0.1 → 0.0.2 → 0.0.3** is documented history, not independently recoverable Git releases. See the [changelog](CHANGELOG.md) and [import provenance](docs/provenance.md). Development uses `rich-markdown`; release tags are `rich-markdown-v<version>`. Existing package identity, commands and persisted entry IDs are retained. Dependency/Pi versions are independent of the plugin version; old demo entries are not migrated.

Use `off` for immediate native fallback and to clear the draft dock; `draft off` disables only the Unreleased draft preview and compact input labels. Both leave editor source intact. To roll back, register only the previous stable package path and reload. To uninstall a stable copy, run `pi remove /absolute/path/to/that/copy`, then `/reload`. For legacy `local/rich-markdown`, remove only that package entry from Pi settings. After unloading, optionally remove that package directory and `<agent-dir>/rich-markdown.json` (including its `draft` preference). Exact-file draft consent is memory-only; there is no separate permission file to remove. Do not remove other extensions, settings or conversations. Inspect leftover `pi-rich-preview-` temporary directories after a crash before deleting them. Saved synthetic demo entries remain. Ghostty/Kitty and Homebrew are independent applications: removing Rich Markdown does not uninstall them or their dependencies. Installer-created settings backups and failed stable copies are retained for deliberate inspection/cleanup; do not restore an old settings backup over newer unrelated changes.

## License

[MIT](../../LICENSE). Dependency licenses/notices remain with their packages. The [design references](docs/rendering.md#prior-art-and-licenses) credit related Pi extensions and the graphics specification; this package neither installs nor depends on those competing renderers.
