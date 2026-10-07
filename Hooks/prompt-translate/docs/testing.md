# Test plan, coverage and verification record

## Verified result

Latest full local run: **2026-10-07**, macOS (Darwin), Node **26.8.2**, Pi **1.0.4**,
Claude Code **2.1.292**.

| Check | Result |
|---|---|
| `npm test` | **134 passed, 0 failed, 0 skipped** (includes nested Pi tests) |
| `npm run test:claude` | Plugin validation passed; **20 native tests passed, 0 failed** |
| `npm run test:all` | Both suites passed together |
| `npm run test:coverage` | Same 134 Node tests passed; **96.57% lines, 93.35% branches, 93.70% functions** in the configured scope |
| `bash -n install.sh` | Passed |
| `node --check` on Node modules and Claude hook JS | Passed |
| `git diff --check` | Passed |
| Real local installer smoke check | Existing Pi registration migrated with backup; existing Claude link/config/history preserved; second dry run had no operations (earlier run; not repeated for the later translator-model, answer-display and literal-order changes, none of which touch the installer) |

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
bash -n install.sh
```

There are no npm runtime dependencies to install. Tests use temporary directories,
HOME/config overrides, local HTTP servers and fake executables. Claude may
regenerate its ignored `.claude-plugin/types/` declarations. Tests do not alter
personal translation config/history or register hooks in the real user's home.
The final real installation smoke check above was a separate, intentional upgrade
of the already-installed hook registration.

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

Selected line coverage in the recorded run:

| Module | Lines |
|---|---:|
| Shared translation core | 100% |
| Pi output / history / trace / model selection / subprocess backend | 100% each |
| Pi input handler | 97.62% |
| Claude Node worker | 98.70% |
| Public CLI / config command / history importer | 100% each |
| Installer implementation | 87.02% |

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
| Pure literals containing Chinese bypass the translator | `core.test.mjs`, `bridge.test.mjs` |
| Spelling/grammar/typo and unambiguous-fragment correction policy; no rephrasing/guessing | Prompt-contract assertions in `core.test.mjs` |
| Exact code, fences, inline code, CRLF, URLs and paths | `core.test.mjs`, `cli.test.mjs`, `bridge.test.mjs` |
| Missing, duplicated or damaged literal markers; reordered markers in input, while display-only output may reorder | `core.test.mjs`, `bridge.test.mjs` |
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
| Failed/empty/unchanged/obsolete entries rejected; torn JSONL recovery | `control.test.mjs` |
| Legacy import idempotence and original session bytes unchanged | `features.test.mjs`, `entrypoints.test.mjs` |
| Pi active branch, abandoned branch exclusion, no-session memory | `features.test.mjs`, Pi integration |
| Every global mode: on/off/toggle/default/status, unknown fields/permissions | `control.test.mjs` |
| Invalid global command arguments do not modify config | `control.test.mjs` |
| Language suffix, input/output independence, session mode restoration | Both real-host integrations, `features.test.mjs` |
| Write-ahead original before request, durable failed first input | `trace.test.mjs`, real Pi integration, `bridge.test.mjs` |
| New journal/cache file permissions and no-persistence behavior | `trace.test.mjs`, `features.test.mjs`, `bridge.test.mjs` |
| CLI help, JSON/plain output separation, exit codes, no fallback text | `cli.test.mjs`, `entrypoints.test.mjs` |
| Source through stdin, all isolation flags, model override, no shell evaluation | `backend.test.mjs`, `fixtures/fake-pi.mjs` |
| Subprocess stderr privacy, invalid protocol, oversized output, process abort | `backend.test.mjs` |

`agent-translate status` rejects stray arguments instead of silently accepting
them.

### Pi-specific functionality

- Real SDK loads **the installer-generated registration**, following its stable
  source symlink, with no duplicate extension.
- Input replaces only submitted text, preserves images and queue behavior, and
  leaves original text exclusively in non-context records/previews.
- TUI renderers show both full texts when collapsed and expanded; RPC shows the
  bilingual notification; headless output goes to stderr.
- Model overrides never change the main model; provider, storage, UI, config and
  session-switch failures cannot fail open to the original Chinese prompt.
- Translation uses the session's current model, read per request, at
  `thinkingLevel`. The real SDK run uses a reasoning-capable fixture model with
  the session at `max`: translation requests carry `reasoning_effort: "medium"`
  while main requests keep the session's own level (`max`, clamped to `high` for
  that model). Unit tests cover clamping and models without reasoning.
- Complete output only: no tool chatter, hidden thinking, non-assistant messages,
  aborted/unfinished turns, duplicate delivery or original-answer mutation.
- Output failure, missing model, cancellation, session switch or UI/storage loss
  retains the already-completed main answer.
- Actual provider requests are inspected before and **after reopening the native
  session file**: neither original Chinese inputs nor display-only output notices
  leak into subsequent model context.
- Failed **first** input is journaled even when Pi never creates a native session.

Files: `pi-input.test.mjs`, `pi-output.test.mjs`, `pi-integration.test.mjs`,
`features.test.mjs`, `trace.test.mjs`.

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
unavailable UI. Output warnings are best-effort: even a failed toast cannot
break or retry the completed answer. Kit cases also cover the Chinese drawn
under a translated answer's own row (never under other rows or summaries, and
nothing after a failure) and a reply of several text rows being translated once,
by its step rather than again by `turn.complete`.

The drawing was additionally checked by hand in the real terminal UI, with both
the fullscreen and the classic renderer, single- and two-block replies, against a
local API fixture. That check is not automated.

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
| Settings changed after planning | Abort instead of overwriting the newer file |
| Missing Node | Shell entry reports dependency error, no modifications |
| Layout invariants | Pi/Claude sibling directories, one Pi manifest entry, valid relative imports, root config stays put |
| Copy installed by npm (real path under `node_modules`, also through a link) | Config, cache and journals go to `~/.agents/prompt-translate/`; nothing is written into the package; links point at it |
| Installer run from npm's `_npx` cache | Refused before any write, with the permanent-install command |
| Published package (`npm pack --dry-run`) | Runtime, documentation and license only; no tests, generated declarations or local data; executable `prompt-translate` bin; mod and package share one version |

Files: `install.test.mjs`, `layout.test.mjs`, `package.test.mjs`, plus both real-host integrations.

## Explicitly not claimed as verified

- Real hosted-model translation quality, typo detection, ambiguous intent or
  guaranteed resistance to all prompt injection. Those require curated live
  evaluations and may incur model charges. Latency and cost of particular session
  models at a given `thinkingLevel` are likewise not measured.
- Production provider credentials, billing, real network outages, organizational
  policies, or every future Pi/Claude release. No paid calls were made here.
- Physical keyboard/terminal-specific shortcut reporting, all visual layouts,
  every terminal emulator, or hidden UI bands; handlers/renderers/button metadata
  are covered programmatically.
- Linux execution on a separate machine, the exact minimum Node version, Windows
  installation (explicitly unsupported), or arbitrary network filesystem behavior.
- Power loss, forced process kill halfway through installation, every possible
  disk/permission failure, or a globally coordinated multi-installer transaction.
  Rollback is tested for caught application/filesystem errors.
- Claude's special synthetic no-provider-step transcript flush edge case. The
  normal `turn.step` output path is verified; the fallback sidecar is durable but
  native-notice persistence there remains host-dependent.

These boundaries matter: broad offline coverage and real host loading are useful
regression evidence, not a promise that every external environment is identical.
