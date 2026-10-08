# Test plan, coverage and verification record

## Verified result

Latest full local run: **2026-10-08**, macOS (Darwin), Node **26.8.2**, Pi **1.0.4**,
Claude Code **2.1.292**.

| Check | Result |
|---|---|
| `npm test` | **546 passed, 0 failed, 0 skipped** (includes literal-aware input/output, safety regressions, real-host, fullscreen TUI and live-upgrade tests) |
| `npm run test:claude` | Plugin validation passed; **30 native tests passed, 0 failed** |
| `npm run test:all` | Both suites passed together |
| `npm run test:coverage` | Same 546 Node tests passed; raw V8 report: **92.20% lines, 88.68% branches, 93.16% functions** (see jiti caveat below) |
| `npm run check:literals` | Generated Claude scanner matches the canonical shared scanner byte-for-byte after its header |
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

From `Hooks/prompt-translate/`:

```sh
npm test
npm run test:claude
npm run test:all
npm run test:coverage
npm run check:literals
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

Selected raw V8 line figures in the recorded run:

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
| Pure literals containing Chinese bypass the input translator | `core.test.mjs`, `bridge.test.mjs` |
| Han **prose** in output skips unchanged; Han only in literals does not suppress English-output translation; literal-only input bypasses even unreadable config | `core.test.mjs`, `literals.test.mjs`, `pi-input.test.mjs`, `pi-output.test.mjs`, `bridge.test.mjs`, native Claude tests and both real-host integrations |
| Exact non-overlapping spans, restoration and both language gates across code, filenames, paths, Markdown, HTML, JSON, math and assignments | `literals.test.mjs` |
| Fullwidth path brackets, apostrophes/angle destinations, next-line reference titles, deeper indented code, quoted prose and custom/self-closing HTML tags | `literal-edge-cases.test.mjs` |
| Claude uses the same scanner without forbidden cross-plugin imports; stale generated mirrors fail tests | `layout.test.mjs`, `npm run check:literals`, native Claude tests |
| Spelling/grammar/typo and unambiguous-fragment correction policy; no rephrasing/guessing | Prompt-contract assertions in `core.test.mjs` |
| Exact code, fences, inline code, CRLF, URLs and paths; same-line triple-backtick spans do not consume later prose | `core.test.mjs`, `cli.test.mjs`, `bridge.test.mjs`, `audit-regressions.test.mjs` |
| Missing, reordered, duplicated or damaged literal markers, including identical repeated literals, Unicode/escape mutations and fabricated markers | `core.test.mjs`, `literals.test.mjs`, `bridge.test.mjs` |
| Empty, truncated, tool-only, residual-Chinese or failed input replies | `core.test.mjs`, `bridge.test.mjs` |
| Deadlines and cancellation, including providers ignoring AbortSignal | `core.test.mjs`, `pi-output.test.mjs`, `backend.test.mjs` |
| Config types/ranges/model pairs/backend selection/thinking levels | `core.test.mjs`, `bridge.test.mjs` |
| Translator = session's current model per request (including switches) at `thinkingLevel`; `claudeModel` / Pi overrides; no model fails closed | `bridge.test.mjs`, `claude-code/tests/translation.test.ts`, `pi-input.test.mjs`, `pi-output.test.mjs`, `backend.test.mjs`, both real-host integrations |
| No source execution, tools, main history or hidden thinking in translation | Core assertions, backend tests and both real-host integrations |
| Display control-character sanitizing and complete bilingual text | `preview.test.mjs`, real Pi renderer assertions |

The correction-policy assertions prove that the intended prompt is supplied.
They deliberately do **not** pretend that mocked completions demonstrate a real
model's ability to detect every linguistic mistake.

### Cache, controls, persistence and CLI

| Behavior / failure | Evidence |
|---|---|
| Exact whitespace-sensitive matching and rule-version isolation | `features.test.mjs` |
| Cross-store refresh, no double-counted usage, suffix applied after reuse | `features.test.mjs`, `bridge.test.mjs` |
| Failed/empty/unchanged/obsolete entries rejected; torn and non-record JSON recovery | `control.test.mjs`, `audit-regressions.test.mjs` |
| Legacy import idempotence and original session bytes unchanged | `features.test.mjs`, `entrypoints.test.mjs` |
| Current and unversioned cached translations must retain exact literal bytes/count/order; unsafe results trigger fresh translation and safe replacements are reusable | `literals.test.mjs`, `literal-edge-cases.test.mjs` |
| Pi active branch, abandoned branch exclusion, no-session memory | `features.test.mjs`, Pi integration |
| Every global mode: on/off/toggle/default/status, unknown fields/permissions | `control.test.mjs` |
| Concurrent control processes retain independent changes and toggle order, including config symlink aliases | `control.test.mjs`, `file-update.test.mjs` |
| Invalid global command arguments do not modify config | `control.test.mjs` |
| Language suffix, input/output independence, session mode restoration | Both real-host integrations, `features.test.mjs` |
| Write-ahead original before request, durable failed first input | `trace.test.mjs`, real Pi integration, `bridge.test.mjs` |
| New journal/cache file permissions and no-persistence behavior | `trace.test.mjs`, `features.test.mjs`, `bridge.test.mjs` |
| CLI help, JSON/plain output separation, exit codes, no fallback text | `cli.test.mjs`, `entrypoints.test.mjs` |
| Public modules import from stdin/eval without executing main or resolving `-` as a file | `audit-regressions.test.mjs` |
| Source through stdin, all isolation flags, model override, no shell evaluation; real CLI wire excludes synthetic global APPEND_SYSTEM and ancestor instructions | `backend.test.mjs`, `fixtures/fake-pi.mjs` |
| Subprocess stderr privacy, invalid protocol, oversized output, process abort | `backend.test.mjs` |

The audit also tightened `agent-translate status`: stray arguments now fail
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
- Command/shortcut/click state stays synchronized without remounting the bar;
  real tree navigation, reload and disk resume restore its branch-relative modes.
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
- Model overrides never change the main model; provider, storage, UI, config and
  session-switch failures cannot fail open to the original Chinese prompt.
- Translation uses the session's current model, read per request, at
  `thinkingLevel`. The real SDK run uses a reasoning-capable fixture model with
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
- `/translate-cancel` cancels the actual translation HTTP request and blocks the
  pending main request without disabling the next input. A separate regression
  explicitly demonstrates Pi 1.0.4's remaining ordinary `session.abort()` gap;
  passing that test documents the limitation, not successful abort behavior.

Files: `pi-input.test.mjs`, `pi-output.test.mjs`, `pi-integration.test.mjs`,
`pi-controls.test.mjs`, `pi-widget-integration.test.mjs`, `features.test.mjs`,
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
Native requests contain one source message and no tools/history, and use the
session's `--model` with `output_config.effort: "medium"` and a 32000-token cap;
the fake Pi executable requires `--thinking medium`.

Worker tests additionally cover session-model selection, the `claudeModel` pin,
fail-closed input without any model, a restart message for a mod loaded before
the update, the translator recorded on cache reuse,
preparation/finalization, JSON-round-tripped
literal state, per-request terminal markers, missing/duplicate markers, native
API failure/cancellation, expiry, obsolete contracts, wrong sessions, no-persist,
cache-off and global-disable precedence.

Claude-native test-kit cases cover malformed/truncated/nonzero worker output,
unknown statuses, six fail-closed input paths, session-model forwarding (including
a switch and an unavailable model), command validation, per-session
modes, memory-only modes, subagent/interruption bypass, all three button actions
and declared hotkeys, native completion dispatch, and output failure with an
unavailable UI. Output warnings are now best-effort: even a failed toast cannot
break or retry the completed answer.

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

Mode controls are tested with deterministic overlapping operations in persistent
and memory-only modes, failed configuration/store/refresh calls, and session
switches. Per-session queues retain both independent changes, unblock after
failure, and never replace the active session's status with a stale refresh.
Evidence: `claude-safety-regression.test.mjs`, native test kit and real integration.

The 2.1.292 native test kit does not stub `$.session.append`; the real-binary HTTP
integration tests cover actual notices and resume instead.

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
  unwrapped strings. The scanner covers documented syntax; use backticks/fences
  for ambiguous paths, raw commands and exact strings. Model instructions for
  unrecognized technical literals are a fallback, not a byte-integrity proof.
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
- Ordinary Pi 1.0.4 SDK/RPC abort or native Esc during input preprocessing. Use
  the tested `/translate-cancel` path. Bare SDK disposal blocks submission but
  may leave the translator running until completion/timeout.
- Claude's special synthetic no-provider-step transcript flush edge case. The
  normal `turn.step` output path is verified; the fallback sidecar is durable but
  native-notice persistence there remains host-dependent.

These boundaries matter: broad offline coverage and real host loading are useful
regression evidence, not a promise that every external environment is identical.
