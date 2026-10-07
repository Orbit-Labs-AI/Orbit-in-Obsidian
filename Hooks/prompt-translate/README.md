# Prompt Translate

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Integrations](https://img.shields.io/badge/integrations-Pi%20%7C%20Claude%20Code-8A2BE2)](#installation)

**Write requests in Chinese, submit English to the main model, and optionally read Chinese translations of its answers.**

A bidirectional translation hook in [Orbit Tools](../../README.md), supporting **Pi** and **Claude Code Mods**. Input translation replaces the prompt actually submitted; output translation is displayed and stored separately, never added to the main model's context.

- Defaults: input translation and history reuse on; language instruction and output translation off. Translations run on the session's current model at `medium` thinking.
- Requires **Node.js >=22.19**; verified with Pi **1.0.4** and Claude Code **2.1.292**.
- **Either agent works independently:** Pi uses its own models; Claude defaults to its own isolated completion API and **does not require Pi**. Claude can explicitly select the legacy Pi backend instead.
- No npm runtime dependencies. The installer does not download agents, copy authentication, or call paid models.

## Contents

- [Installation](#installation)
- [Features and behavior](#features-and-behavior)
- [Commands and shortcuts](#commands-and-shortcuts)
- [Configuration reference](#configuration-reference)
- [CLI and integration interfaces](#cli-and-integration-interfaces)
- [Data storage and privacy](#data-storage-and-privacy)
- [Testing](#testing)
- [Troubleshooting and limitations](#troubleshooting-and-limitations)
- [Uninstalling](#uninstalling)
- [Directory and architecture specification](docs/architecture.md)
- [Test matrix, results, and boundaries](docs/testing.md)
- [Pi adapter](pi/README.md) / [Claude adapter](claude-code/README.md)
- [License](#license)

## Installation

### One-command installation

After downloading or cloning the repository:

```sh
cd "$HOME/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate"
./install.sh
```

Or run it from any directory:

```sh
bash "$HOME/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate/install.sh"
```

| Detected hosts | Default action |
|---|---|
| Pi only | Install the Pi hook automatically; leave Claude directories untouched |
| Claude Code only | Install the Claude hook automatically; the default native backend does not require Pi |
| Both | Ask interactively: `1` Pi / `2` Claude / `3` both / `0` cancel |
| Neither | Fail with exit code `1`; create no configuration, links, backups, or installation directories |

Detection checks executables on `PATH`, plus Pi's `~/.pi/agent/bin/pi` and Claude's `~/.local/bin/claude` / `~/.claude/local/claude`. It verifies selected host versions using `--version`; a configuration directory alone does not count as an installation. Older or unrecognized versions are rejected. Unselected hosts are not installed or upgraded.

### Non-interactive installation, previews, and custom directories

```sh
./install.sh --agent pi                 # Pi only
./install.sh --agent claude             # Claude only
./install.sh --agent both               # Both hosts must be installed
./install.sh --yes                      # Both if available; otherwise the only host
./install.sh --agent both --dry-run     # Print the plan without writing anything
./install.sh --help

# A second Claude account; leave the default account directory unchanged
./install.sh --agent claude --claude-dir "$HOME/.claude-account2"

# A non-default Pi configuration directory
./install.sh --agent pi --pi-dir "/absolute/path/to/pi-agent"
```

Without a TTY, if both hosts are present, specify `--agent` or `--yes`; the installer will not guess. `--yes` does **not** bypass conflict or version checks.

Directory precedence: CLI `--pi-dir` / `--claude-dir` → `PI_CODING_AGENT_DIR` / `CLAUDE_CONFIG_DIR` → default directories. `AGENT_TRANSLATE_CONFIG` can select a translation configuration file; use an absolute path and set the same variable for subsequent host processes.

The installer targets macOS / Linux and has been exercised locally on macOS. Windows installation is explicitly rejected. `node` must be on `PATH`; `sudo` is not required.

### What the installer changes

1. Checks Node, host versions, source completeness, and every destination before writing. A conflict aborts the entire selected installation rather than partially installing the other host.
2. Creates a stable source link and a global configuration command:
   ```text
   ~/.agents/hooks/prompt-translate -> current source directory
   ~/.local/bin/agent-translate     -> stable source directory/control.mjs
   ```
3. Creates `config.json` from `config.example.json` with mode `0600` only if configuration is absent. Existing preferences, history, and logs are not overwritten.
4. Pi: merges the existing `settings.json` `extensions` array and registers `stable source directory/pi/index.ts`. Preserves unrelated fields/extensions and migrates/deduplicates known old `pi.ts` registrations.
5. Claude: creates `<claude-dir>/skills/local-translation -> stable source directory/claude-code`. Does not modify ordinary settings hooks or replace an existing conflicting plugin.
6. Before changing Pi settings, saves a **byte-for-byte backup** as `settings.json.prompt-translate.bak.<timestamp>.<random>`. Preserves original file permissions and existing file symlinks.
7. Reinstallation is idempotent. Filesystem failures roll back this run's writes. Unrelated files, directories, and conflicting links are never force-replaced; settings changed after planning cause an abort.

Source is loaded through symlinks: **do not delete the checkout after installation**. To relocate it, retarget `~/.agents/hooks/prompt-translate` and update any registrations or environment variables that directly reference the old absolute path, then reload Pi / restart Claude. Preserve configuration, history, and logs inside the checkout; external custom data paths do not need to move. The installer refuses an existing physical installation directory or a link to another checkout; back up configuration/data and resolve such conflicts manually first.

After installation:

- Pi: run `/reload` or restart, then `/translate status`.
- Claude: restart, then `/translation-status`; `claude plugin details local-translation` should identify `local-translation@skills-dir`.
- Add `~/.local/bin` to `PATH` to use `agent-translate`. The installer does not modify shell startup files.

### Upgrading from the old layout

The former root `pi.ts` is now **`pi/index.ts`**. All Pi implementation code lives in `pi/`; no root-level hook shim remains. The installer migrates old paths in the selected personal Pi settings. Update other manual registrations, project-level configuration, and external callers yourself.

The Claude plugin remains in `claude-code/`; its worker moved from the root to **`claude-code/bridge.mjs`**. Default plugin options need no changes. If you set a nonempty custom `bridgePath`, update it to the new worker's absolute path. Public `cli.mjs`, `control.mjs`, and `import-history.mjs` paths remain unchanged.

Claude now defaults to `claudeBackend: "native"`. To keep using an existing Pi translation model, add `"claudeBackend": "pi"` to your configuration. The installer does not overwrite existing choices.

For development, temporarily load `pi -e "$HOOK/pi/index.ts"` or `claude --plugin-dir "$HOOK/claude-code"`, with `HOOK` set to the package root. Do not load the same integration through two entry points.

## Features and behavior

```text
Original user input
  |-- input disabled / English / Chinese only in literals --> unchanged to main model
  `-- Chinese prose requiring translation
       |-- exact original + rule version found in history --> reuse translation
       `-- isolated translation request --> validate / restore literals
                                              |
                             bilingual preview + optional language instruction
                                              |
                                      English to main model

Main model's final visible answer -----------------------> original remains unchanged
  `-- output translation enabled --> isolated request --> Chinese for display/storage only
```

**Input translation failure blocks submission**; it never falls back to sending Chinese. To send the original deliberately, run `/translate off`. **Output translation failure retains the original answer**, without rewriting it or retrying the main model.

### Minimal corrections, not rewriting

The input translation prompt permits **minimal corrections** to obvious spelling, grammar, or typing errors in prose. A fragment may be completed only when the missing wording is unambiguous from the original; otherwise it remains a fragment or preserves the ambiguity.

No substantial rewriting, polishing, expansion, or guessing is allowed. Meaning, tone, details, negation, constraints, lists, and Markdown must be preserved. This applies only when input is actually translated: **English-only input still bypasses translation**, and output translation rules are unchanged. Prompt instructions are not a formal guarantee of every real model's correction quality.

### Literal protection

Before translation, the tool masks fenced code, inline code, HTTP(S) URLs, `@file` references, and paths beginning with `/`, `./`, `../`, or `~/`. It then checks that each marker comes back exactly once and unchanged (and, for input, in its original order) and restores the exact original bytes.

Wrap other strings and bare relative paths that must remain unchanged in backticks. This is intentional Chinese sample input, followed by its English meaning:

```text
请检查 `src/组件.ts`，保留字符串 `你好`，不要修改文件。
```

“Please check the specified file, preserve the literal string, and do not modify the file.”

Missing, duplicated, or modified markers cause failure, as do reordered markers in input. Display-only output may move a marker where Chinese word order puts it. Images pass through to the main model unchanged and are not sent for translation; there is no OCR or attachment-content translation.

### History reuse

- Matches the complete original input and the rule version derived from `SYSTEM_PROMPT`. Whitespace, line breaks, and punctuation participate in the key; no fuzzy matching.
- Reuses only successful results. Truncated, cancelled, or failed translations are not cached. Changing translation rules isolates older versioned entries automatically.
- Pi and Claude share the successful-input cache next to the same configuration file. Changing the main model or translation backend does not automatically invalidate it.
- The language suffix is appended after a cache hit, without duplication. Reused records are marked `reused` and do not double-count usage.
- Does not change editor contents or input history. Pi reuses records from the active branch only, not abandoned branches.
- Unversioned legacy Pi records can still be imported or reused from the active branch. Disable caching to force a fresh translation.

## Commands and shortcuts

| Feature | Pi / Claude command | Pi shortcut | Claude button hotkey |
|---|---|---|---|
| Input translation | `/translate [on\|off\|toggle\|status]` | Ctrl+Alt+T | 1 |
| English-reasoning / Chinese-final-answer instruction | `/translate-language [on\|off\|toggle\|status]` | Ctrl+Alt+L | 2 |
| Final-answer translation | `/translate-output [on\|off\|toggle\|status]` | Ctrl+Alt+Y | 3 |

No argument means `toggle`; `status` is read-only. Claude also has `/translation-status`. The three switches are independent, and commands do not start a main-model call. Pi modes follow the active branch; Claude modes are isolated by session ID.

In Claude, press a digit with an empty composer and pause briefly, or use **Ctrl+X, then Tab** to focus the button band before pressing the digit. Mouse interaction also works. Use commands if a survey occupies or hides the band. User-wide keybindings are not overridden.

Global defaults:

```sh
agent-translate                        # status
agent-translate input on
agent-translate language on
agent-translate output off
agent-translate cache off
# agent-translate <input|language|output|cache> [on|off|toggle|status]
```

This changes only the selected field; session overrides take precedence. It does not translate text or modify other agent settings.

## Configuration reference

`config.json` is ignored by Git. Built-in defaults apply when it is absent:

```json
{
  "enabled": true,
  "cacheEnabled": true,
  "appendLanguageInstruction": false,
  "outputEnabled": false,
  "provider": null,
  "model": null,
  "claudeBackend": "native",
  "claudeModel": null,
  "thinkingLevel": "medium",
  "timeoutMs": 30000
}
```

| Field | Type / default | Purpose |
|---|---|---|
| `enabled` | boolean / `true` | Input master switch; when off, forwards the original without a language suffix |
| `cacheEnabled` | boolean / `true` | Reuse successful input translations; disabling does not delete history |
| `appendLanguageInstruction` | boolean / `false` | Append the language instruction only to successfully translated/reused input |
| `outputEnabled` | boolean / `false` | Translate final output for display only |
| `provider`, `model` | Nonempty string or `null`; both default to `null` | **Pi backend** model override; set both together or leave both `null` |
| `claudeBackend` | `"native"` / `"pi"`; default `"native"` | Use Claude's own completion API or explicitly use an installed Pi |
| `claudeModel` | Nonempty string or `null` / `null` | Native Claude translation model. `null` follows the session's current model, including `/model` switches; an alias or full ID pins one model, checked against Claude's model allowlist |
| `thinkingLevel` | `"low"`, `"medium"`, `"high"`, `"xhigh"`, `"max"` / `"medium"` | Translation thinking level, independent of the session's own: Claude effort, Pi reasoning level |
| `timeoutMs` | Integer `1`–`120000` / `30000` | Isolated translation deadline; includes startup time for the Pi subprocess backend |

By default, both hosts translate with the **model currently selected in the session**, at `thinkingLevel` instead of the session's own level: a session at `max` thinking translates with the same model at `medium`. The model is read for every request, so switching models mid-session also switches the translator. For Pi, `thinkingLevel` is clamped to the levels the model supports, the same way Pi clamps a session's own level, and a model without reasoning gets no reasoning option; Claude drops effort for a model that takes none.

A Pi `provider` / `model` override replaces the session model for Pi translations only. The standalone CLI and Claude's Pi backend have no session model and use **Pi's global default model** (or that override), with `--thinking` set to `thinkingLevel`. Native Claude ignores Pi's `provider` / `model`, uses `claudeModel` only when it is set, and does not copy Pi credentials.

Native Claude completions have no tools or history, run at `thinkingLevel` effort, and have a 32000-token output cap shared with any thinking. Because the API does not expose a stop reason, the result must contain a request-specific terminal marker before it is accepted. This prevents truncated translations from reaching the main model. The marker is removed before display/caching. Very long translations may fail; split the input or explicitly use the Pi backend. Partial translations are never submitted.

The language suffix is fixed:

```text
Use English for intermediate reasoning. Write your final response in Simplified Chinese.
```

It is appended only to successful translations or cache hits, not English bypasses, Chinese-only literals, or disabled input. `translated` is the translation alone; `submitted` includes the suffix when enabled. The instruction does not change the thinking level or request disclosure of hidden reasoning.

Precedence: built-in defaults → configuration file → the current session's three mode overrides → `AGENT_TRANSLATE_DISABLE=1` forcibly disables input. Configuration is read per request; configuration-only edits need no reload. **Code or registration-path changes require reload/restart.**

### Environment variables and plugin options

| Variable / option | Purpose |
|---|---|
| `AGENT_TRANSLATE_CONFIG` | Absolute translation-config path; also determines adjacent history and Claude sidecar locations |
| `AGENT_TRANSLATE_DISABLE=1` | Disable input regardless of session overrides; does not disable output |
| `AGENT_TRANSLATE_NO_PERSIST=1` | Claude does not write this tool's history, sidecars, or mode store; modes stay in memory. Use with Claude's `--no-session-persistence` |
| `AGENT_TRANSLATE_PI` | Explicit Pi executable path, used only by the standalone CLI / Claude Pi backend |
| `PI_CODING_AGENT_DIR` | Pi configuration directory; honored by the installer |
| `CLAUDE_CONFIG_DIR` | Claude configuration directory; honored by the installer |
| `HOME` | Base for the stable source link, command, and default agent directories |
| `PI_SDK_PATH` | Test-only path to the Pi SDK's `dist/index.js`; managed installations are discovered by default |
| `KEEP_TRANSLATION_TEST=1` | Retain temporary Claude integration-test directories for debugging |
| Claude plugin `bridgePath` | Empty by default, resolving to `$HOME/.agents/hooks/prompt-translate/claude-code/bridge.mjs`; set an absolute worker path for custom installations |

Example `bridgePath` override; plugin IDs depend on the installation method:

```sh
printf '%s\n' '{"bridgePath":"/absolute/path/to/prompt-translate/claude-code/bridge.mjs"}' |
  claude plugin configure local-translation@skills-dir --values-stdin
```

Native Claude completions do not read Pi configuration or authentication. When the Pi backend is selected, Pi still manages its own authentication. The installer does not verify paid-model login; confirm that the selected agent itself works after installation.

## CLI and integration interfaces

The public CLI path is unchanged. **The standalone CLI still requires Pi**; native Claude completion is available only inside the Claude plugin.

The Chinese sample below means “Please check the code” and intentionally exercises translation rather than the English bypass:

```sh
HOOK="$HOME/.agents/hooks/prompt-translate"
printf '%s' '请检查代码。' | node "$HOOK/cli.mjs"
printf '%s' '请检查代码。' | node "$HOOK/cli.mjs" --json
node "$HOOK/cli.mjs" --help
```

Plain mode writes submittable text to stdout and a bilingual preview to stderr. JSON mode writes only `{status,text?,error?,usage?}` to stdout. Success or local bypass exits `0`; failure or cancellation exits nonzero, **without submittable `text`**. Callers must check both status and exit code rather than blindly piping output into an agent. The CLI does not add a suffix, maintain host-session history, or translate output.

For another host, call `translatePrompt` / `translateOutput` from `shared/core.mjs` and inject isolated completion and persistence. Input failure must block submission. Output translations must not be written into main-model context.

Claude's internal JSON worker is `claude-code/bridge.mjs`: `config` queries settings; `input` / `output` prepare or complete translation; `finish` validates a native completion. Native mode may first return `prepared`, which is **not submittable text**. The plugin must run isolated completion and send the continuation / response back to `finish`. See the [architecture guide](docs/architecture.md) for the protocol and dependency direction.

## Data storage and privacy

| Location | Contents |
|---|---|
| `history/input.jsonl` beside the configuration file | Successful original → English translation, rule version, and source; shared by Pi / Claude |
| `claude-sessions/<session-id>.jsonl` beside the configuration file | Claude input/output write-ahead records, translations, submitted text, translator model and thinking level, usage, and correlation IDs |
| Pi native session JSONL | Non-context custom entries: bilingual records and modes |
| `prompt-translations/` / `output-translations/` beside Pi session files | Tool-owned write-ahead journals and results; no direct writes to host JSONL |
| Claude native transcript | Bilingual system / informational notices, not model system prompts |
| Claude private plugin store | Three mode overrides isolated by session ID |

These are **plaintext records**. New log directories use `0700`, files use `0600`, and appends are flushed. Default locations are ignored by Git. If you put custom configuration/logs in another repository, add the appropriate ignore rules yourself.

An isolated translation receives only the current text, with code and other protected literals masked. It does not receive main-conversation history, tool results, hidden reasoning, or images. The model provider still receives translation requests; local isolation is not a network block. The original answer remains in the main conversation; its Chinese translation is display/storage only.

Pi's `--no-session` keeps records and cache in memory. For Claude, use both `--no-session-persistence` and `AGENT_TRANSLATE_NO_PERSIST=1`; Mods cannot inspect the former CLI flag. Native completion continuations travel only through memory and stdin between the worker and plugin, not extra on-disk tickets.

A `started` record without a result indicates interruption. `translated` does not imply that the main model's entire turn succeeded. Deleting a host session does not delete sidecars or caches. Upgrades and uninstall do not automatically remove these records either.

Import legacy records:

```sh
node "$HOOK/import-history.mjs"                  # Defaults to ~/.pi/agent/sessions
node "$HOOK/import-history.mjs" "/path/to/sessions"
```

Import is idempotent and does not modify original sessions. Deleting shared `history/input.jsonl` does not erase old records in the active Pi branch; use `agent-translate cache off` to force fresh translation. Context isolation is not a filesystem sandbox: explicitly asking an agent to read local logs can include them in that tool context.

## Testing

```sh
npm test                 # Node unit tests + real Pi / Claude with local HTTP fixtures
npm run test:claude      # Native plugin validation + Claude Mods tests
npm run test:all         # Both suites; full verification needs both hosts
npm run test:coverage    # Node module coverage; scope is documented separately
bash -n install.sh
```

All model responses are local fixtures; no paid model calls are made. Installer tests run in temporary HOME / checkout directories and cover all four host-detection combinations, interactive selection, idempotence, paths with spaces, migration, conflicts, malformed configuration, backups, and rollback. Real-host tests load **entries created by the installer**.

Missing Pi SDK / Claude installations cause explicit skips in the corresponding Node integration tests. **Skipped is not verified.** Native Claude tests require that host. See [docs/testing.md](docs/testing.md) for the complete matrix, recorded results, and unverified network/model-quality boundaries.

## Troubleshooting and limitations

| Symptom | Action |
|---|---|
| Installer cannot find a host | Check `PATH`, executable permissions, and `pi --version` / `claude --version`; configuration directories alone are insufficient |
| Installer reports a conflict | Inspect the existing file/directory/link; do not force-overwrite it. Back up before choosing what to retain or migrate |
| Pi still references old `pi.ts` | Rerun the installer for the actual `--pi-dir`; inspect project-level / command-line registrations too |
| Claude worker not found | The default is now `claude-code/bridge.mjs`; check old nonempty `bridgePath` overrides |
| Translation fails and blocks input | Check the selected backend's login, model, timeout, and network; use `/translate off` only when you intend to send the original |
| Native Claude model unavailable | Pin an allowed `claudeModel`, or explicitly set `claudeBackend: "pi"` and configure Pi |
| `Prompt NOT sent: The loaded translation mod is out of date` | The checkout was updated while Claude Code was running; restart Claude Code (every account using the link) |
| Translation is slow or times out | Translation runs on the session model at `thinkingLevel`; raise `timeoutMs`, lower `thinkingLevel` to `low`, or pin a faster `claudeModel` / Pi `provider` + `model` |
| Claude reports an incomplete / missing completion marker | The result may be truncated or incorrectly formatted. Input was not submitted; split it or change backends |
| Global configuration appears ineffective | Session overrides take precedence; inspect `/translate status` / `/translation-status` |
| Shortcuts do not work | Pi depends on terminal key reporting; Claude needs an empty composer or focused button band. Use commands instead |
| Output containing Chinese still triggers translation | The check looks for Latin letters outside protected literals; embedded English terms can trigger it |
| Claude lists Hooks (0) | That inventory may count only classic hooks; use `claude plugin validate` to inspect mod events |

Han detection may also match Japanese kanji. Hidden reasoning, tool calls, and unfinished answers are not translated. Text added by later templates/plugins is outside this hook's guarantees. Ordinary `UserPromptSubmit.additionalContext` cannot safely replace original input; this tool offers no such substitute and no Codex hook.

Claude safe/bare modes, disabled hooks, workspace trust, or organization policies can prevent loading. On 2.1.292, output notices are appended after `turn.step` completes but before the host flushes the transcript. Special synthetic turns without a provider step use a deduplicated fallback; native-notice persistence still depends on host behavior. See the Claude adapter guide.

## Uninstalling

1. Pi: remove this tool's `pi/index.ts` entry from `extensions` in the actual agent directory's `settings.json`, then reload/restart.
2. Claude: remove the `skills/local-translation` **symlink** for each relevant account, then restart.
3. Remove the `~/.local/bin/agent-translate` link if no longer needed.
4. Remove the `~/.agents/hooks/prompt-translate` link or source only after confirming no other host uses it.

Do not delete an entire agent configuration directory or overwrite newer settings wholesale with an old backup. These steps do not remove configuration, translation history, or logs; clean them separately using the storage table.

## Documentation

Maintain this guide and [README.zh-CN.md](README.zh-CN.md) together. The same English / Simplified Chinese README requirement applies to every future tool; see [CONTRIBUTING.md](../../CONTRIBUTING.md).

## License

[MIT](../../LICENSE) © 2026 Orbit Labs contributors.
