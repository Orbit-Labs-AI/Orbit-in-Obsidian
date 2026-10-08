# Test plan, coverage and verification record

## Literal whitelist, hard corpus and prompt display verification

Local run: **2026-10-08**, macOS (Darwin), Node **26.8.2**, Pi **1.1.0**,
Claude Code **2.1.294**.

| Check | Result |
|---|---|
| `npm run test:all` | **751 Node tests + 34 native Claude tests passed, 0 failed, 0 skipped**; plugin validation (now with the `prompts` state family) and shared-copy parity passed |
| `node --test test/hard-prompts.test.mjs` | **178 passed**: 43 input and 5 output corpus cases through the whitelist, the core (perfect, flawed-then-repaired and echoed drafts), Pi's input/output handlers, the Claude worker's native protocol and the Claude mod wired to the real worker |
| `node --test test/corpus-hosts.test.mjs` | **2 passed**: 10 of the hardest prompts plus one repaired draft through the **real Pi SDK** and the **real `claude` CLI**, against local fake providers; no masked byte appeared in any real translation request |
| `node --test test/claude-integration.test.mjs` | **2 passed** (native and Pi backends): the stored English prompt row is linked to its translation, and a real `--resume` redraws earlier Chinese answers and the original under the first prompt |
| `git diff --check` | Passed |

The screenshot regression (`请阅读https://…，然后…` leaving `请阅读` untranslated)
is a corpus case and a literal test: the URL alone is masked, and a draft or echo
that leaves `请阅读` fails the stray-Chinese check, gets one repair pass, then fails
closed naming the leftover. All model traffic used local fixtures. `npm run
eval:live` (the corpus against a real model) exists but was **not** run here, so
hosted translation quality on the corpus is still not claimed.

## Compact Pi settings verification

Local run: **2026-10-08**, macOS (Darwin), Node **26.8.2**, Pi **1.1.0**,
Claude Code **2.1.294**.

| Check | Result |
|---|---|
| `npm run test:all` | **604 Node tests + 34 native Claude tests passed, 0 failed, 0 skipped**; plugin validation and shared-copy parity passed |
| `node --test test/pi-settings.test.mjs test/pi-widget-integration.test.mjs` | **18 passed, 0 failed, 0 skipped** on both Pi **1.1.0** and **1.0.4** (the latter via `PI_SDK_PATH`) |
| `bash -n install.sh`; `node --check` on `pi/settings.mjs` and both changed Pi UI tests | Passed |
| `git diff --check` | Passed |
| Documentation | Local links/anchors, reciprocal language links and example-command parity checked |
| LSP diagnostics | Tree-sitter syntax checks only; no language server/typecheck was available |

The UI regressions cover the nine-line default, switch badges, contextual help,
inline thinking differences, locks, unavailable models, Unicode, narrow widths,
theme invalidation and disposal. Three input findings were reproduced as failing
tests before fixing: shifted CSI-u `?` did not open help, search cursor/no-op keys
reset a pinned model selection, and the custom search prompt offset mouse edits.
All three now pass. The real TUI fixture mounts the panel in the editor slot (as
production does, not an overlay), and checks raw mouse routing after resize,
focus restoration, shortcuts and source reloads. All model traffic stays on local
fixtures; physical-terminal compatibility and full static type checking are not
claimed. No personal configuration or installation links were changed.

## Unified settings verification

Post-feature local run: **2026-10-08**, macOS (Darwin), Node **26.8.2**,
Pi **1.1.0**, Claude Code **2.1.294**.

| Check | Result |
|---|---|
| `npm run test:all` | **594 Node tests + 33 native Claude tests passed, 0 failed, 0 skipped**; plugin validation and scanner parity passed |
| `PI_SDK_PATH=<Pi 1.0.4 dist/index.js> node --test test/pi-*.test.mjs` | **82 passed, 0 failed, 0 skipped**, including real SDK, native settings UI and cancellation regressions |
| `bash -n install.sh` | Passed |
| `node --check` on shared/Pi Node modules, Claude worker/hooks and Node tests | Passed |
| LSP diagnostics | Tree-sitter syntax checks only; no language server/typecheck was available |
| `git diff --check` | Passed |
| Documentation | Local links/anchors, reciprocal language links and example command parity checked |

This run covers the single command and five-option panels, direct subcommands,
translator-only model/thinking changes, synchronized original toggle rows,
branch/session persistence, and cancellation in both directions. Review findings
were reproduced with failing regressions before fixing them: Pi now invalidates
pending translations **before** changing branches, even when a post-navigation
handler waits; Claude stops offering cancellation before irreversible completed
result publication. Both regressions pass in the full suite.

All model traffic used local fixtures with dummy keys. The checks did not call
paid models, reinstall into personal configuration, or change existing local
installation links. Physical keyboard routing, hosted translation quality and
full static type checking are not claimed. Coverage was not rerun; the numbers
below remain historical, not measurements of this change.

## Historical full-suite baseline

Recorded full local run **before the unified `/translator` feature**:
**2026-10-08**, macOS (Darwin), Node **26.8.2**, Pi **1.0.4**, Claude Code **2.1.292**.
The results below are retained as a historical baseline, not current-feature
full-suite or coverage results.

| Check | Result |
|---|---|
| `npm test` | **546 passed, 0 failed, 0 skipped** (includes literal-aware input/output, safety regressions, real-host, fullscreen TUI and live-upgrade tests) |
| `npm run test:claude` | Plugin validation passed; **30 native tests passed, 0 failed** |
| `npm run test:all` | Both suites passed together |
| `npm run test:coverage` | Same 546 Node tests passed; raw V8 report: **92.20% lines, 88.68% branches, 93.16% functions** (see jiti caveat below) |
| `npm run check:shared` | Generated Claude scanner matches the canonical shared scanner byte-for-byte after its header |
| `bash -n install.sh` | Passed |
| `node --check` on Node modules and Claude hook JS | Passed |
| LSP diagnostics | Tree-sitter syntax checks only; no language server/typecheck was available |
| `git diff --check` | Passed |
| Changed documentation local links/anchors and README language links | Passed |
| Existing local registrations | Read-only dry runs for Pi, Claude and an alternate Claude account had no operations; no personal config, links or records were modified |
| npm package checks | Runtime/data separation, temporary npx-cache refusal, package/mod version agreement and tarball inclusion/exclusion tests passed |
| Packed npm installation | Installed the real tarball into a temporary prefix/home; both host registrations, repeat-install idempotence, external config updates, scanner parity and Claude plugin validation passed |

All model responses in automated tests are **local fixtures**, not hosted model
calls. The real installed host binaries/SDK are used, but their model requests go
to local HTTP servers. Fixtures supply dummy keys; tests do not parse or copy
credential files.

## Reproduce

From `Hooks/translator/`:

```sh
npm test
npm run test:claude
npm run test:all
npm run test:coverage
npm run check:shared
bash -n install.sh
```

There are no npm runtime dependencies to install. Tests use temporary directories,
HOME/config overrides, local HTTP servers and fake executables. Claude may
regenerate its ignored `.claude-plugin/types/` declarations. Tests do not alter
personal translation config/history or register hooks in the real user's home.
Read-only smoke checks additionally confirm that existing local registrations
need no changes; package installation checks use isolated temporary homes.

Pi integration normally discovers its managed SDK; set `PI_SDK_PATH` to the
installed `dist/index.js` if needed. Claude integration requires `claude` on PATH.
Missing hosts cause **explicit skips** in the Node suite: a skipped host must not
be claimed as tested. `test:claude` / `test:all` need Claude actually installed.

`KEEP_TRANSLATION_TEST=1 node --test test/claude-integration.test.mjs` keeps the
temporary transcripts/debug logs for investigation. They contain only fixture
prompts/responses but should still not be committed.

## Coverage scope and interpretation

The coverage command includes:

- `shared/*.mjs`;
- `pi/*.mjs`;
- `claude-code/bridge.mjs`;
- `scripts/*.mjs`;
- public `cli.mjs`, `control.mjs`, `import-history.mjs`.

The reload-safe Pi entry now evaluates local implementations through jiti. V8's
path-based report combines native modules and jiti-transformed scripts with the
same filenames; these are raw script metrics, not fully source-mapped coverage.
Individual percentages can also fluctuate between runs (notably the widget), so
they are not directly comparable to the earlier native-import-only percentages.
The live-upgrade TUI test additionally runs a temporary copy of the source, which
is outside the original-path coverage scope.

Selected raw V8 line figures in the **historical baseline only** (not measurements
of the new settings/cancellation code):

| Module | Lines |
|---|---:|
| Shared translation core | 92.94% |
| Shared literal scanner (jiti raw-script caveat above) | 63.43% |
| Shared file-update helpers | 100% |
| Shared history | 95.45% |
| Pi history / trace / subprocess backend / toggle widget | 100% each |
| Pi controls / output handler / model selection | 100% each |
| Pi input handler | 97.52% |
| Claude Node worker | 98.70% |
| Public CLI / config command / history importer | 100% each |
| Installer implementation | 88.15% |

Coverage is **not** a percentage of all host behavior. Pi's TypeScript entry and
Claude's sandboxed JS are validated by real-host/native tests outside these V8
module metrics. Installer CLI tests execute a copied checkout in a temporary
home, so those executions are not attributed to the original source path's
coverage. The numbers are neither a translation-quality score nor proof of
exhaustively testing all external API / operating-system failures.

## Functional test matrix

### Shared translation and data protection

| Behavior / failure | Evidence |
|---|---|
| Chinese input, mixed prose, English/empty/extension bypass | `core.test.mjs` |
| Pure literals containing Chinese bypass the input translator; English that only quotes or names Chinese literals is sent as typed | `core.test.mjs`, `bridge.test.mjs`, `literals.test.mjs` |
| Whitelist only: a masked span never swallows prose (glued URLs and paths, closing tags, `和/或`); uncertain spans go to the translator | `literals.test.mjs`, `literal-edge-cases.test.mjs`, `hard-prompts.test.mjs` |
| Stray-Chinese check after the call, one repair pass, fail closed naming the leftover; an untranslated echo never passes | `literals.test.mjs`, `bridge.test.mjs`, `hard-prompts.test.mjs`, `corpus-hosts.test.mjs`, both real-host integrations |
| Hard corpus: Chinese mixed with URLs, paths, code, formulas, symbols, JSON, HTML, tables, quoted UI strings and an injection, through every host path | `hard-prompts.test.mjs` (all cases), `corpus-hosts.test.mjs` (real Pi SDK and `claude` CLI sample) |
| Han **prose** in output skips unchanged; Han only in literals does not suppress English-output translation; literal-only input bypasses even unreadable config | `core.test.mjs`, `literals.test.mjs`, `pi-input.test.mjs`, `pi-output.test.mjs`, `bridge.test.mjs`, native Claude tests and both real-host integrations |
| Exact non-overlapping spans, restoration and both language gates across code, filenames, paths, Markdown, HTML, JSON, math and assignments, whitelisted or left to the translator | `literals.test.mjs` |
| Fullwidth path brackets, apostrophes/angle destinations, next-line reference titles, deeper indented code, quoted prose and custom/self-closing HTML tags | `literal-edge-cases.test.mjs` |
| Claude uses the same scanner without forbidden cross-plugin imports; stale generated mirrors fail tests | `layout.test.mjs`, `npm run check:shared`, native Claude tests |
| Spelling/grammar/typo and unambiguous-fragment correction policy; no rephrasing/guessing | Prompt-contract assertions in `core.test.mjs` |
| Exact code, fences, inline code, CRLF, URLs and paths; same-line triple-backtick spans do not consume later prose | `core.test.mjs`, `cli.test.mjs`, `bridge.test.mjs`, `audit-regressions.test.mjs` |
| Missing, duplicated or damaged literal markers, reordered code blocks, identical repeated literals, Unicode/escape mutations and fabricated markers; inline literals may move for English word order | `core.test.mjs`, `literals.test.mjs`, `bridge.test.mjs` |
| Empty, truncated, tool-only, residual-Chinese or failed input replies | `core.test.mjs`, `bridge.test.mjs` |
| Deadlines and cancellation, including providers ignoring AbortSignal | `core.test.mjs`, `pi-output.test.mjs`, `backend.test.mjs` |
| Config types/ranges/model pairs/backend selection/thinking levels | `core.test.mjs`, `bridge.test.mjs` |
| Translator follows the current session or a branch/session/file pin; independent thinking applies to both directions; explicit follow clears file pins; a missing model blocks uncached input | `bridge.test.mjs`, `claude-code/tests/translation.test.ts`, `pi-input.test.mjs`, `pi-output.test.mjs`, `backend.test.mjs`, both real-host integrations |
| No source execution, tools, main history or hidden thinking in translation | Core assertions, backend tests and both real-host integrations |
| Display control-character sanitizing and complete bilingual text | `preview.test.mjs`, real Pi renderer assertions |

The correction-policy assertions prove that the intended prompt is supplied.
They deliberately do **not** pretend that mocked completions demonstrate a real
model's ability to detect every linguistic mistake.

### Cache, controls, persistence and CLI

| Behavior / failure | Evidence |
|---|---|
| Exact whitespace-sensitive matching and rule-version isolation; model/thinking/backend choice remains outside the cache key | `features.test.mjs`, `shared/history.mjs` cache contract |
| Cross-store refresh, no double-counted usage, suffix applied after reuse | `features.test.mjs`, `bridge.test.mjs` |
| Failed/empty/unchanged/obsolete entries rejected; torn and non-record JSON recovery | `control.test.mjs`, `audit-regressions.test.mjs` |
| Legacy import idempotence and original session bytes unchanged | `features.test.mjs`, `entrypoints.test.mjs` |
| Current and unversioned cached translations must retain exact literal bytes/count/order; unsafe results trigger fresh translation and safe replacements are reusable | `literals.test.mjs`, `literal-edge-cases.test.mjs` |
| Pi active branch, abandoned branch exclusion, no-session memory | `features.test.mjs`, Pi integration |
| Every global mode: on/off/toggle/default/status, unknown fields/permissions | `control.test.mjs` |
| Concurrent control processes retain independent changes and toggle order, including config symlink aliases | `control.test.mjs`, `file-update.test.mjs` |
| Invalid global command arguments do not modify config | `control.test.mjs` |
| Language suffix, input/output independence, branch/session settings restoration, new-session defaults and unchanged shared config | Both real-host integrations, `features.test.mjs`, `pi-controls.test.mjs`, `claude-safety-regression.test.mjs` |
| Only `/translator` registered; no-argument native five-option panel; strict status/help, switch, model and thinking subcommands; no cancellation command | `pi-controls.test.mjs`, `pi-widget-integration.test.mjs`, `claude-safety-regression.test.mjs`, native Claude tests |
| Write-ahead original before request, durable failed first input | `trace.test.mjs`, real Pi integration, `bridge.test.mjs` |
| New journal/cache file permissions and no-persistence behavior | `trace.test.mjs`, `features.test.mjs`, `bridge.test.mjs` |
| CLI help, JSON/plain output separation, exit codes, no fallback text | `cli.test.mjs`, `entrypoints.test.mjs` |
| Public modules import from stdin/eval without executing main or resolving `-` as a file | `audit-regressions.test.mjs` |
| Source through stdin, all isolation flags, model override, no shell evaluation; real CLI wire excludes synthetic global APPEND_SYSTEM and ancestor instructions | `backend.test.mjs`, `fixtures/fake-pi.mjs` |
| Subprocess stderr privacy, invalid protocol, oversized output, process abort | `backend.test.mjs` |

The audit also tightened `translator status`: stray arguments now fail
instead of being silently accepted.

### Pi-specific functionality

- Real SDK loads **the installer-generated registration**, following its stable
  source symlink, with no duplicate extension.
- Input replaces only submitted text, preserves images and queue behavior, and
  leaves original text exclusively in non-context records/previews.
- TUI renderers show both full texts when collapsed and expanded; RPC shows the
  bilingual notification; headless output goes to stderr.
- A three-switch bar mounts below the editor only in TUI mode. Real raw SGR
  press/release/drag sequences run through Pi's fullscreen renderer and actual
  chat-dock layout with an in-memory terminal. A completed click appends exactly
  one mode entry, keeps editor focus/draft, and does not call a model or add
  model-visible messages. The bar stays fixed while the transcript scrolls.
- The only registered slash command is `/translator`. No arguments open the
  native five-option `SettingsList` in TUI mode; RPC/JSON/print report status/help
  without mounting terminal components. Direct input/instruction/output controls,
  model follow/pin and all five thinking values are validated before persistence.
- Panel/command/shortcut/click state stays synchronized without remounting the
  existing bar. Ctrl+Alt+T/L/Y retain their toggles, including inside the panel.
  Native components are exercised for model search, selection, focus/IME cursor,
  requested/effective thinking feedback, compact/default versus contextual-help
  layouts, CSI-u question marks, search selection stability, prompt mouse editing,
  Unicode, theme changes, narrow widths and dismissal back to the editor without
  draft mutation. The panel mounts in the production-style editor slot for raw
  mouse/resize checks. Real tree navigation, reload and disk resume
  restore branch settings; navigation closes the panel and rejects stale callbacks.
- Branch state uses field patches over file defaults, including atomic model
  pairs and explicit null/null follow. Malformed persisted patches are ignored;
  invalid direct arguments and unavailable new pins leave state unchanged.
  Persisted unavailable pins are reported rather than silently replaced.
- Live-upgrade regression: first load a legacy controller via native `.mjs`
  imports, replace the installed source in a temporary checkout, then `/reload`
  in the same SDK process. The new bar must mount despite the old native ESM
  cache. A second source edit/reload must update the widget, controller and nested
  shared defaults. This covers changing code during a running session, rather
  than merely reloading already-current code.
  Tests cover narrow widths/resizing, regular-mode keyboard hints, theme
  invalidation, modified/right clicks, dragging, padding and stale hit targets.
- Environment-disabled input is visibly locked while other modes work. Config
  errors disable stale controls; persistence failures do not optimistically
  change their state. Global defaults refresh at input/agent boundaries. Disposal
  and session replacement invalidate old widgets and callbacks. RPC retains text
  status; JSON/print install no widget.
- Translator model/thinking overrides never change the main model, its thinking
  or shared config. The real SDK inspects isolated input/output requests using a
  pinned reasoning model, requested `max` clamped to `xhigh`, a non-reasoning pin
  with no reasoning option, and follow with `low`; the main request retains its
  own model/level. Pins survive disk resume. Provider, storage, UI, config and
  session-switch failures cannot fail open to the original Chinese prompt.
- Default-follow checks use the session's current model, read per request, at
  translator `thinkingLevel`. The real SDK fixture uses a reasoning-capable model with
  the session at `max`: translation requests carry `reasoning_effort: "medium"`
  while main requests keep the session's own level (`max`, clamped to `high` for
  that model). Unit tests cover clamping and models without reasoning.
- Complete output only: no tool chatter, hidden thinking, non-assistant messages,
  aborted/unfinished turns, duplicate delivery or original-answer mutation.
- The local scanner excludes literals before classifying visible prose. Chinese
  prose skips before translation config, branch history, model, trace or UI work;
  Chinese hidden thinking or Chinese resources alone do not suppress translation
  of English prose. Real SDK fixtures verify literal-only input bypass, masked
  output requests, exact filename/link/code restoration in both directions, and
  no translation request/trace for Chinese prose even with output enabled.
- Output failure, missing model, cancellation, session switch or UI/storage loss
  retains the already-completed main answer.
- Actual provider requests are inspected before and **after reopening the native
  session file**: neither the original Chinese prose from translated prompts nor
  display-only output notices leak into subsequent model context. Literal bytes
  deliberately remain unchanged, including Han in filenames and paths.
- Failed **first** input is journaled even when Pi never creates a native session.
- Real SDK pending-input tests suspend a local translator response, then reload,
  dispose or replace the runtime. No main request or late entry reaches the new
  context. Getter exceptions in cleanup cannot escape the input handler.
- The registered **Ctrl+Alt+C** shortcut cancels actual translation HTTP requests
  for input, output and both simultaneously. Cancelled input never reaches the
  main model; cancelled output retains the completed answer; subsequent
  translations remain usable. The panel also routes the shortcut while focused.
  Signal-ignoring providers cannot publish late successes. Output cleanup covers
  tree/session identity changes, throwing getters, reload and disposal without
  stale entries, notifications or status clears.
- A separate ordinary `session.abort()` regression, originally named for Pi
  1.0.4, documents the idle-input abort gap rather than successful cancellation.
  Focused evidence is on the installed 1.1.0 SDK; neither test establishes
  physical Escape-key behavior.

Files: `pi-input.test.mjs`, `pi-output.test.mjs`, `pi-integration.test.mjs`,
`pi-controls.test.mjs`, `pi-settings.test.mjs`, `pi-widget-integration.test.mjs`, `features.test.mjs`,
`trace.test.mjs`, `pi-lifecycle-regression.test.mjs`.

### Claude-specific functionality

Two real-host end-to-end paths are tested:

1. `claudeBackend: "pi"`: real Claude main requests use an HTTP fixture, while an
   isolated fake Pi executable verifies the legacy translation subprocess flags.
2. `claudeBackend: "native"`: **Pi is explicitly unavailable**. The actual Claude
   completion API makes isolated HTTP requests and the plugin is discovered
   through the **installer-created user skills link**, not `--plugin-dir`.

Both verify prompt rewriting, native system-notice persistence, unchanged main
answers, independently enabled output, cache reuse after resume, failure blocking,
slash-command behavior and absence of bilingual notices from main wire context.
Native requests contain one source message and no tools/history. Default-follow
checks use the session's `--model`, `output_config.effort: "medium"` and a
32000-token cap; the fake Pi executable checks `--thinking medium` by default.
The added real-host settings path pins a different translator and `high` thinking
for both input and output, verifies the actual native requests / Pi worker traces,
then restores follow. It checks unchanged main-model requests and config bytes,
settings restored on resume, and file defaults in a new session.

Worker tests additionally cover session-model selection, file and session pins,
all five thinking overrides in both directions, explicit follow clearing a file
pin, native versus Pi-default follow semantics, malformed session settings and
environment-lock precedence. They also cover fail-closed input without any model,
a restart message for a mod loaded before the update, the original translator
recorded on cache reuse, preparation/finalization, JSON-round-tripped literal
state, per-request terminal markers, missing/duplicate markers, native
API failure/cancellation, expiry, obsolete contracts, wrong sessions, no-persist,
cache-off and global-disable precedence.

Claude-native test-kit cases cover malformed/truncated/nonzero worker output,
unknown statuses, six fail-closed input paths, session-model forwarding (including
a switch and an unavailable model), unified command validation, per-session
settings, memory-only settings, subagent/interruption bypass, the native five-option
Pane and its alias/full-ID input, all three retained button actions and declared
hotkeys, native completion dispatch, and output failure with an unavailable UI.
The pane, commands and band are exercised together for immediate synchronization,
model follow and invalid-input rejection without any main-model turn. Pending-only
key 4 is tested on native input and output completions, rejecting late replies
without invoking finish or publishing a translation. Output warnings are
best-effort: even a failed toast cannot break or retry the completed answer.

Chinese/mixed **prose** skips before model/mode reads or worker startup, with
output explicitly enabled; Chinese resources alone do not. The native test kit
verifies local literal-only input bypass and that a Chinese-prose `turn.step`
answer is marked handled even if `turn.complete` carries only its English last
row. Both real backend integrations verify unchanged Chinese-prose answers with
no translation request/trace, as well as English output containing Chinese
filenames, Markdown destinations/titles and code. Their isolated translator sees
markers instead of those literal bytes; the restored output and translated input
retain the original filenames. Real HTTP fixtures also return multiple text
blocks: their stored message UUIDs are checked against display-state keys. Native
and Node regression fixtures prove that repeated last rows cannot associate one
answer's whole translation with another, and synthetic fallback uses no text key.

Settings controls are tested with deterministic overlapping panel, command and
button operations in persistent and memory-only modes, failed config/store/
refresh calls, environment locks, invalid syntax and session switches. Per-session
queues retain independent changes, unblock after failure, and never replace the
active session's status or settings through a stale pane/band callback. Evidence:
`claude-safety-regression.test.mjs`, native test kit and real integration.

Cancellation Node regressions cover input/output during worker preparation,
native completion and finish, plus host dispatch signals, `turn.abort` and session
refresh. They check signal propagation, closed worker streams, discarded late
results, no submitted input or drawn/appended output, and no fallback retry.
`claude-cancellation.test.mjs` adds real **2.1.294** output-abort fixtures for both
backends: a test mod calls the supported `$.turn.abort` API while translation is
pending. The original answer remains, no translated output is published, the
native HTTP exchange closes, and the optional Pi child exits when its bridge
stream closes. This tests native abort integration, not physical key routing or
real-host input-stage Escape behavior. No custom global Ctrl binding is installed.

The native test kit's `$.session.append` stub gap was documented on 2.1.292;
real-binary HTTP integration tests cover actual notices and resume instead.

### Installer and directory structure

| Scenario | Expected result / test |
|---|---|
| Neither host present | Nonzero error; no config, registration, directory or backup writes |
| Only Pi / only Claude present | Automatic selection; other agent's directories remain absent |
| Both present | Interactive Pi/Claude/both/cancel choices; non-TTY requires explicit choice |
| `--agent pi`, `claude`, `both`; `--yes` | Selected available hosts only; missing requested host fails |
| Old/unknown versions; invalid flags/choices | Reject before applying changes |
| Managed executable paths and non-executable files | Proper discovery; shell-visible broken install is not silently bypassed |
| Help / dry run | No installation writes, including personal config and backups |
| Paths containing spaces / unrelated CWD | Node and shell entry points work |
| Custom config dirs and alternate/shared Claude skills | Honor CLI/env locations; preserve directory symlinks |
| Existing symlinked Pi settings | Update target, keep link, retain unrelated settings |
| Existing config/history/extensions | Preserve content/preferences; backup exact old settings bytes |
| Reinstall | No duplicate entries, no extra backups or operations |
| Legacy Pi root paths | Migrate/deduplicate to `pi/index.ts`; no root hook shim |
| Conflicting files/directories/dangling links | Preflight abort; neither selected host partially installed |
| Invalid settings/config schemas | Error without replacing original bytes |
| Late filesystem exception | Roll back this run's links/files/settings/empty directories |
| Settings changed after planning or while preparing temp/backup files | Late baseline comparison rejects detected changes instead of overwriting them |
| Pi settings lock compatibility, including symlinked settings | Real Pi 1.0.4 FileSettingsStorage interoperability with deterministic process barriers |
| Rollback fails due to an external write | Preserve external content and the original backup; report its exact recovery path |
| Missing Node | Shell entry reports dependency error, no modifications |
| Layout invariants | Pi/Claude sibling directories, one Pi manifest entry, valid relative imports, clone config stays put |
| npm packaging | Stable external data directory, npx-cache refusal, every runtime helper/scanner included, no personal data/tests/generated host declarations |

Files: `install.test.mjs`, `layout.test.mjs`, `package.test.mjs`, plus both real-host integrations.

## Explicitly not claimed as verified

- Real hosted-model translation quality, typo detection, ambiguous intent or
  guaranteed resistance to all prompt injection. Those require curated live
  evaluations and may incur model charges. Latency and cost of particular session
  models at a given `thinkingLevel` are likewise not measured.
- A complete Markdown/HTML/shell parser or infallible classification of arbitrary
  unwrapped strings. The whitelist masks only documented, certain syntax; the
  rest is the translator's, and model instructions for it are not a
  byte-integrity proof. The stray-Chinese check accepts Chinese copied verbatim
  inside quotes, backticks or literal-like tokens, so a translator that keeps a
  glued token such as `打开中文说明.md` whole is accepted. Use backticks for exact
  strings.
- Production provider credentials, billing, real network outages, organizational
  policies, or every future Pi/Claude release. No paid calls were made here.
- Physical keyboard/mouse/terminal-specific input reporting, all visual layouts,
  every terminal emulator, or hidden UI bands. Pi's fullscreen renderer/layout
  and raw SGR mouse routing are tested programmatically through an in-memory
  terminal; that is not a hardware or visual compatibility check on every terminal.
- Linux execution on a separate machine, the exact minimum Node version, Windows
  installation (explicitly unsupported), or arbitrary network filesystem behavior.
- Power loss, forced process kill halfway through installation, every possible
  disk/permission failure, or a globally coordinated multi-installer transaction.
  Rollback is tested for caught application/filesystem errors. Locks coordinate
  cooperating processes only: no OS CAS against arbitrary editors, no guarantee
  for unknown symlink aliases or Pi's first-create read-before-lock race. Crashed
  owners can leave locks requiring manual inspection.
- Reliable ordinary Pi SDK/RPC abort during idle input preprocessing, or physical
  Escape-key cancellation in either host. Pi cancellation evidence invokes the
  registered Ctrl+Alt+C handler against the real SDK and routes programmatic keys
  through its native panel. Claude evidence includes native button actions for
  input/output and real-host `turn.abort` during output in both backends, not a
  guarantee that a physical key reaches an abort in every UI/dispatch phase.
  Bare Pi SDK disposal blocks late writes but may leave the translator running
  until completion/timeout.
- Claude's special synthetic no-provider-step transcript flush edge case. The
  normal `turn.step` output path is verified; the fallback sidecar is durable but
  native-notice persistence there remains host-dependent.

These boundaries matter: broad offline coverage and real host loading are useful
regression evidence, not a promise that every external environment is identical.
