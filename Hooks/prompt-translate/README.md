# Prompt Translate

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)
[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/prompt-translate?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/prompt-translate)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.19-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Integrations](https://img.shields.io/badge/integrations-Pi%20%7C%20Claude%20Code-8A2BE2)](#requirements)

**Write prompts in Chinese, send English to the model, and read the answers in Chinese if you like.**

Prompt Translate is a translation layer for the **Pi** coding agent and **Claude Code**. When you submit a prompt that contains Chinese prose, it translates the prompt into English in a separate, isolated request and submits the English instead. With answer translation turned on, it also translates each final answer into Chinese and shows the translation after the original. The model receives the translated prompt; original prompts and Chinese answer translations remain display-only records.

It is part of [Orbit Tools](../../README.md).

## Contents

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Usage](#usage)
- [How translation works](#how-translation-works)
- [Configuration](#configuration)
- [Data and privacy](#data-and-privacy)
- [Installation in detail](#installation-in-detail)
- [Command-line tool and other hosts](#command-line-tool-and-other-hosts)
- [Troubleshooting](#troubleshooting)
- [Limitations](#limitations)
- [Uninstalling](#uninstalling)
- [Development and testing](#development-and-testing)
- [Further reading](#further-reading)

## What it does

For example, when you type the first line below (the Chinese asks the agent to check a null-pointer problem in `src/app.ts` without touching the tests), the model receives something like the second line:

```text
You type:          请检查 `src/app.ts` 中的空指针问题，不要修改测试。
The model gets:    Please check the null-pointer issue in `src/app.ts`; do not modify the tests.
```

- **Translates before sending.** Chinese prose is translated by a separate request that sees only the current prompt. English prompts, and prompts whose only Chinese sits inside code or paths, pass through without a model call.
- **Keeps contexts apart.** Your original text and any Chinese answers are kept as display-only records. The model's conversation contains only the English it actually worked with.
- **Protects code and data.** Code blocks, inline code, URLs and paths are masked during translation and restored byte for byte.
- **Fails safe.** If an input translation fails, the prompt is **not** sent. If an answer translation fails, the original answer stays as it is.
- **Reuses translations.** Submitting an identical prompt again reuses its earlier translation instead of calling a model.
- **Three independent switches.** Input translation, an optional "reason in English, answer in Chinese" instruction, and answer translation can each be turned on or off per session.
- **Keeps local records.** Originals, translations and the text actually submitted are saved separately on your machine, including diagnostics for failed input.
- **Works with either agent.** Pi and Claude Code share the same translation rules and input cache, and each uses its own model; Claude Code does not need Pi.

## Requirements

- **Node.js 22.19 or newer**, available as `node` on your `PATH`. The tool has no npm dependencies.
- At least one host: **Pi 1.0.4 or newer**, or **Claude Code 2.1.292 or newer**. The installer requires these versions, which are also the ones the tool has been verified with. The Claude Code integration is a mod built on that release's Mods API.
- **macOS or Linux.** It has been exercised on macOS; Windows is not supported, and the installer refuses to run there. No `sudo` is needed.
- A working model login in your agent. Translations run on your agent's own model, so they use your usual account; the installer itself never calls a model or touches credentials.

## Quick start

1. Install the package from npm and run its installer:

   ```sh
   npm install -g @orbit-labs-ai/prompt-translate
   prompt-translate
   ```

   Or clone the repository and run the installer from the clone:

   ```sh
   git clone https://github.com/Orbit-Labs-AI/orbit-tools.git
   cd orbit-tools/Hooks/prompt-translate
   ./install.sh
   ```

   The installer finds Pi and Claude Code on your machine. If only one is installed, it sets that one up; if both are, it asks which to use. `prompt-translate` takes the same options as `./install.sh`, which you can also run by its full path from any directory; [Installation in detail](#installation-in-detail) explains them. Keep the installed package or the cloned directory: the agents load the tool from it.

2. Restart your agent (in Pi, `/reload` also works), then check that the tool loaded:

   - Pi: `/translate status`
   - Claude Code: `/translation-status`

3. Type a prompt in Chinese. Input translation is on by default.

4. Optionally, turn on the other two features for the current session:

   ```text
   /translate-output on      # show a Chinese translation of each final answer
   /translate-language on    # ask the model to reason in English and answer in Chinese
   ```

To change the defaults for new sessions, use [`agent-translate`](#default-settings-for-new-sessions). It is installed in `~/.local/bin`, which must be on your `PATH`; the installer does not edit your shell startup files.

## Usage

### Commands and shortcuts

| Feature | Command (Pi and Claude Code) | Pi shortcut | Claude Code key |
|---|---|---|---|
| Input translation | `/translate [on\|off\|toggle\|status]` | Ctrl+Alt+T | 1 |
| "Reason in English, answer in Chinese" instruction | `/translate-language [on\|off\|toggle\|status]` | Ctrl+Alt+L | 2 |
| Answer translation | `/translate-output [on\|off\|toggle\|status]` | Ctrl+Alt+Y | 3 |

- Without an argument, a command toggles the switch; `status` only reports it. Claude Code also has `/translation-status`, which shows all three.
- The switches are independent, and running a command never starts a model call.
- Switches apply to the current session: Pi keeps them per conversation branch, Claude Code per session ID. Claude serializes overlapping switch updates within each mod session, including memory-only mode.
- In Pi's fullscreen mode, click **Input EN**, **Language** or **Output ZH** below the editor. The bar wraps on narrow terminals without changing your draft or focus. Regular mode keeps keyboard controls; RPC/JSON/print do not create a terminal widget. Global defaults refresh at the next input/agent boundary or reload; `AGENT_TRANSLATE_DISABLE=1` visibly locks input off.
- In Claude Code, the keys belong to the button row above the prompt. Press a digit while the prompt is empty and pause briefly, or press **Ctrl+X, then Tab** to focus the row first; the mouse works too. Your own key bindings are never overridden. If the row is hidden, for example by a survey, use the commands.

### Cancel a pending Pi translation

Use `/translate-cancel` or **Ctrl+Alt+C**. This cancels pending input translation and blocks submission of both the original and translation, without changing your mode. On Pi 1.0.4, input preprocessing has no host operation signal, so ordinary SDK/RPC `abort()` is unreliable here; native Esc is not claimed as supported. Reload/session replacement blocks late results. Bare SDK `dispose()` blocks submission but may leave the translation request running until completion or timeout.

### What you see

- **Your prompt.** A record shows your original text next to the English that was submitted. In Pi it appears in the conversation view; in Claude Code it is a transcript notice, visible in the transcript view (Ctrl+O).
- **Answer translations.** In Claude Code, the Chinese is drawn directly under the English answer, labelled `Chinese translation · display only`. In Pi, it appears as a separate entry after the answer. In both, the model never reads it.
- **Failures.** A failed input translation blocks the prompt and says why. A failed answer translation shows a short warning and leaves the answer as it is.

### Default settings for new sessions

The installer adds an `agent-translate` command that changes the defaults in `config.json`:

```sh
agent-translate                           # show the current defaults
agent-translate input on
agent-translate language on
agent-translate output off
agent-translate cache off
# agent-translate <input|language|output|cache> [on|off|toggle|status]
```

It changes only the field you name. Concurrent invocations serialize read/modify/write on the canonical config path and preserve symlinks, permissions and unknown fields. Session switches take precedence. It does not translate text or change other agent settings; external writers must also respect the lock to prevent lost updates.

## How translation works

```text
Your prompt
  |-- input off / English / Chinese only inside protected literals --> sent unchanged
  `-- Chinese prose
       |-- same text translated before (same rules) --> reuse that translation
       `-- isolated translation request --> check and restore protected literals
                                              |
                     record for you + optional language instruction
                                              |
                                     English sent to the model

The model's final answer ----------------------------------> left unchanged
  |-- Chinese prose / no Latin prose after literal masking --> unchanged, no translation
  `-- otherwise + answer translation on --> isolated request --> Chinese shown/stored only
```

**A failed input translation blocks the prompt**: the tool never falls back to sending the Chinese original. To send the original on purpose, run `/translate off` first. **A failed answer translation keeps the original answer**: nothing is rewritten and the model is not asked again.

### Local language detection

Both directions inspect **prose after recognized literals are excluded**, before translation-model calls or records. Input translates only when Unicode Han remains in prose. Output translates only when Latin prose remains and no Han remains: Chinese or mixed Chinese/English prose skips the whole answer; Chinese only in a filename, path or code does not suppress English-output translation. Empty or literal-only output skips.

`Read 报告.md` bypasses input translation but can be translated as output, keeping the filename. `请检查 报告.md` translates the instruction only. Ordinary quoted or parenthesized prose is not automatically protected.

### Which model translates

By default, translations use **the model currently selected in your session**, read again for every request, so switching models mid-session also switches the translator. They run at the `thinkingLevel` setting (default `medium`) rather than your session's own level: a session at `max` translates with the same model at `medium`.

- **Pi** clamps the level to what the model supports, as it does for the session itself; a model without reasoning gets no reasoning option. Setting `provider` and `model` picks a different model for Pi translations only.
- **Claude Code** uses its own isolated completion API by default and drops the effort setting for models that take none. Setting `claudeModel` pins one model. Alternatively, `claudeBackend: "pi"` sends translations through an installed Pi instead.

### Small fixes, no rewriting

The input translator may make **minimal corrections** to obvious spelling, grammar or typing mistakes in prose. It completes a fragment only when the missing words are unambiguous from the original; otherwise the fragment or ambiguity stays as it is.

It must not rewrite, polish, expand or guess. Meaning, tone, detail, negation, constraints, lists and Markdown are kept. These rules apply only to translated input: English prompts still pass through untouched, and answer translation is unaffected. They are instructions to the model, not a guarantee about any particular model's quality.

### Protected literals

The local scanner masks recognized literal spans with random placeholders, validates each returned marker, then restores the original bytes. It recognizes bounded syntax, not every Markdown, HTML or shell construct:

| Form | Recognized examples and boundaries |
|---|---|
| Code | Backtick/tilde fences, blockquoted and valid unclosed fences, exact-run inline backticks, paragraph-boundary indented code. Same-line triple-backtick spans do not consume later prose |
| Files and paths | `报告.md`, explicit POSIX paths, `@file`, Windows drive/UNC paths, recognizable bare relative paths such as `src/组件.ts`, and quoted resource paths containing spaces |
| Network resources | Scheme URIs, `mailto:`, `www.`, email and IPv4-shaped address tokens |
| Markdown | Link destinations/titles, reference definitions/identifiers, footnote identifiers and wikilinks; ordinary link labels remain prose |
| HTML | Tags/attributes/comments and opaque `pre`/`code`/`script`/`style` blocks; ordinary visible body text remains prose |
| Structured values | Valid JSON objects/arrays, delimited math and quoted/single-token assignments |

Wrap ambiguous directories, all-Han slash phrases, paths embedded without delimiters, raw commands and arbitrary exact strings in backticks or fences. Ordinary quotes/parentheses alone do not protect prose. Both system prompts also ask the model to preserve unrecognized technical literals, but instructions alone cannot guarantee exact bytes. The Chinese example below asks to check a file, preserve a literal string, and not modify the file:

```text
请检查 `src/组件.ts`，保留字符串 `你好`，不要修改文件。
```

A missing, duplicated or altered marker makes the translation fail, and so does a reordered marker in input. An answer translation, which is only displayed, may move a marker to where Chinese word order puts it. Images go to the main model unchanged and are never sent for translation; there is no OCR or translation of attachments.

Pi and the shared worker use `shared/literals.mjs`. Claude's sandbox uses a generated, byte-identical mirror in `claude-code/hooks/literals.js`; it cannot import outside the plugin. Run `npm run sync:literals` after scanner changes, and `npm run check:literals` to check without writing. Do not maintain two algorithms.

### Translation reuse

- A cached translation is reused only for **exactly** the same original text under the same translation rules. Whitespace, line breaks and punctuation count; there is no fuzzy matching.
- Only successful translations are cached, never truncated, cancelled or failed ones. Changing the translation rules automatically sets older entries aside.
- Pi and Claude Code share the cache stored next to the configuration file. Changing the main model or translation backend does not clear it.
- The language instruction is added after a cache hit, never twice. Reused records are marked `reused` and do not count usage again.
- Your editor contents and prompt history are never changed. Pi reuses records from the active branch only, not abandoned branches.
- Older, unversioned Pi records can still be imported or considered from the active branch, but every candidate must have no remaining Han prose and must preserve current literal bytes, count and order. Unsafe results trigger a fresh translation; its safe result replaces the cached value without erasing old journal records. The cache contract versions both the scanner and input prompt. To force a fresh translation, turn the cache off.

## Configuration

Settings live in `config.json` in the tool directory, or in `~/.agents/prompt-translate/` for an npm install. The installer creates it from `config.example.json`, and Git ignores it. Without the file, these built-in defaults apply:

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

| Field | Type and default | Effect |
|---|---|---|
| `enabled` | boolean, `true` | Input translation. When off, the original is sent unchanged, without the language instruction |
| `cacheEnabled` | boolean, `true` | Reuse successful input translations. Turning it off does not delete the history |
| `appendLanguageInstruction` | boolean, `false` | Add the language instruction to translated or reused input |
| `outputEnabled` | boolean, `false` | Translate final answers into Chinese for display |
| `provider`, `model` | non-empty string or `null`, both `null` | Model override for the **Pi backend**; set both, or leave both `null` |
| `claudeBackend` | `"native"` or `"pi"`, `"native"` | Claude Code translates with its own completion API, or with an installed Pi |
| `claudeModel` | non-empty string or `null`, `null` | Claude Code translation model. `null` follows the session's current model, including `/model` switches; an alias or full ID pins that model, subject to Claude's model allowlist |
| `thinkingLevel` | `"low"`, `"medium"`, `"high"`, `"xhigh"` or `"max"`, `"medium"` | Thinking level for translations, independent of the session's own: effort in Claude Code, reasoning level in Pi |
| `timeoutMs` | integer from `1` to `120000`, `30000` | Deadline for each translation request, including start-up time for the Pi subprocess backend |

Settings are applied in this order, later ones winning: built-in defaults, the configuration file, the session's three switches, and finally `AGENT_TRANSLATE_DISABLE=1`, which turns input translation off. The file is read for every request, so edits take effect without a restart; **code or registration changes need a reload or restart**.

The Pi `provider` and `model` override changes only the model used for Pi translations. The standalone command-line tool and Claude Code's Pi backend have no session model, so they use **Pi's global default model** (or that override), with `--thinking` set to `thinkingLevel`. Claude Code's native backend ignores the Pi override, uses `claudeModel` only when it is set, and never reads Pi's configuration or credentials. With the Pi backend, Pi manages its own login. The installer does not check model logins, so confirm that your agent itself works after installing.

Claude Code's native translations run without tools or history, at `thinkingLevel` effort, with a 32,000-token output limit that thinking shares. Because the API does not report why a reply stopped, each request asks for a unique end marker, and a reply without it is rejected, so a truncated translation never reaches the model. The marker is removed before anything is shown or cached. A very long prompt may fail to translate; split it or use the Pi backend. A partial translation is never submitted.

### The language instruction

The instruction is fixed:

```text
Use English for intermediate reasoning. Write your final response in Simplified Chinese.
```

It is added only to translated or reused input, never to English prompts, prompts whose only Chinese is in protected literals, or input with translation turned off. In the records, `translated` holds the translation alone and `submitted` holds what was actually sent, including the instruction. The instruction does not change the thinking level or ask the model to reveal hidden reasoning.

### Environment variables and plugin options

| Variable or option | Purpose |
|---|---|
| `AGENT_TRANSLATE_CONFIG` | Absolute path to the configuration file. It also moves the input cache and the Claude Code session records, which are kept next to it |
| `AGENT_TRANSLATE_DISABLE=1` | Turn input translation off regardless of session switches; answer translation is unaffected |
| `AGENT_TRANSLATE_NO_PERSIST=1` | Claude Code: write none of this tool's history, session records or switch store, and keep switches in memory. Use it together with Claude Code's `--no-session-persistence` |
| `AGENT_TRANSLATE_PI` | Path to the Pi executable, used only by the command-line tool and Claude Code's Pi backend |
| `PI_CODING_AGENT_DIR` | Pi's configuration directory; the installer honors it |
| `CLAUDE_CONFIG_DIR` | Claude Code's configuration directory; the installer honors it |
| `HOME` | Base for the installed links, the `agent-translate` command, the default agent directories and an npm install's data directory |
| Claude Code plugin option `bridgePath` | Empty by default, which means `$HOME/.agents/hooks/prompt-translate/claude-code/bridge.mjs`. Set an absolute path to the worker for a custom installation |

To set `bridgePath` (the plugin ID depends on how the plugin was installed):

```sh
printf '%s\n' '{"bridgePath":"/absolute/path/to/prompt-translate/claude-code/bridge.mjs"}' |
  claude plugin configure local-translation@skills-dir --values-stdin
```

## Data and privacy

**Isolated does not mean offline.** Each translation request is sent to your configured model provider, and it contains the text being translated, with code and other protected literals masked. It never includes your conversation history, tool results, hidden reasoning or images. Your original answer always stays in the main conversation; its Chinese translation is only shown and stored.

The tool keeps **plain-text records** on your machine:

| Location | Contents |
|---|---|
| `history/input.jsonl`, next to the configuration file | Successful translations (original, English, rule version and source), shared by Pi and Claude Code |
| `claude-sessions/<session-id>.jsonl`, next to the configuration file | Claude Code write-ahead records for input and answers: translations, submitted text, the translating model and thinking level, usage, and request IDs |
| Pi's own session file | Entries the model does not read: bilingual records and switch states |
| `prompt-translations/` and `output-translations/`, next to Pi's session files | This tool's own write-ahead journals and results; Pi's session file is never written to directly |
| Claude Code's own transcript | Bilingual notices, which the model never reads (they are not system prompts) |
| Claude Code's private plugin store | The three session switches, kept per session ID |

New log directories are created with mode `0700` and files with `0600`, and every append is flushed to disk. The default locations are ignored by Git; if you point the configuration or logs into another repository, add your own ignore rules.

To keep nothing on disk:

- **Pi:** `--no-session` keeps records and the cache in memory only.
- **Claude Code:** use `--no-session-persistence` **and** `AGENT_TRANSLATE_NO_PERSIST=1`; a mod cannot see the former command-line flag. Claude Code's translation requests travel between the plugin and its worker only in memory and through standard input, never as extra files.

A `started` record with no result means the translation was interrupted. `translated` describes the translation only, not whether the model's whole turn succeeded. Deleting a session in your agent does not delete these records or the cache, and neither upgrading nor uninstalling removes them; delete them yourself using the table above.

Keeping translations out of the model's context does not sandbox the files: if you ask an agent to read the local logs, their contents enter that request like any other file.

To import records from older Pi sessions:

```sh
HOOK="$HOME/.agents/hooks/prompt-translate"
node "$HOOK/import-history.mjs"                    # defaults to ~/.pi/agent/sessions
node "$HOOK/import-history.mjs" "/path/to/sessions"
```

Importing is idempotent and never modifies the original sessions. Deleting the shared `history/input.jsonl` does not remove older records from Pi's active branch; to force fresh translations, run `agent-translate cache off`.

## Installation in detail

### Which agents are set up

| Agents found | What the installer does |
|---|---|
| Pi only | Sets up Pi, without touching any Claude Code directory |
| Claude Code only | Sets up Claude Code; its default backend does not need Pi |
| Both | Asks: `1` Pi, `2` Claude Code, `3` both, `0` cancel |
| Neither | Exits with code `1` and creates no configuration, links, backups or directories |

The installer looks for executables on your `PATH`, plus Pi at `~/.pi/agent/bin/pi` and Claude Code at `~/.local/bin/claude` or `~/.claude/local/claude`. It checks each selected agent's version with `--version`; a configuration directory alone does not count as an installation. Older or unrecognized versions are refused, and an agent you did not select is neither installed nor upgraded.

### Options

```sh
./install.sh --agent pi                 # Pi only
./install.sh --agent claude             # Claude Code only
./install.sh --agent both               # both, which must both be installed
./install.sh --yes                      # both if available, otherwise the one found
./install.sh --agent both --dry-run     # print the plan without writing anything
./install.sh --help

# Another Claude Code account, keeping the default account unchanged
./install.sh --agent claude --claude-dir "$HOME/.claude-work"

# A non-default Pi configuration directory
./install.sh --agent pi --pi-dir "/absolute/path/to/pi-agent"
```

Without a terminal to ask in, and with both agents installed, you must pass `--agent` or `--yes`; the installer does not guess. `--yes` does **not** skip conflict or version checks.

Configuration directories are chosen in this order: the `--pi-dir` and `--claude-dir` options, then `PI_CODING_AGENT_DIR` and `CLAUDE_CONFIG_DIR`, then the defaults. To use a configuration file elsewhere, set `AGENT_TRANSLATE_CONFIG` to an absolute path, and set it for every later agent process too.

### What the installer changes

1. Before writing anything, it checks Node, the agent versions, that the source is complete, and every destination. Any conflict stops the whole installation, so one agent is never left half set up.
2. It creates a stable link to the source and the `agent-translate` command:

   ```text
   ~/.agents/hooks/prompt-translate  ->  the prompt-translate directory in your clone
   ~/.local/bin/agent-translate      ->  ~/.agents/hooks/prompt-translate/control.mjs
   ```

3. It creates `config.json` from `config.example.json`, with mode `0600`, only if no configuration exists. Existing settings, history and logs are never overwritten.
4. **Pi:** it adds `<stable link>/pi/index.ts` to the `extensions` list in Pi's `settings.json`, keeping all other fields and extensions. Known registrations of the old `pi.ts` entry are migrated and de-duplicated.
5. **Claude Code:** it creates the link `<claude-dir>/skills/local-translation -> <stable link>/claude-code`. It does not change your settings hooks or replace an existing plugin with the same name.
6. Before changing Pi's settings, it saves a **byte-for-byte backup** named `settings.json.prompt-translate.bak.<timestamp>.<random>`. File permissions and existing symlinks are preserved.
7. Reinstallation is idempotent. File updates lock canonical targets and Pi's logical settings path, then recheck the baseline immediately before replacement. Detected changes abort installation. A failed rollback retains the original backup and reports its recovery path rather than claiming full restoration.

Locks coordinate cooperating writers, not arbitrary editors; the final comparison and rename are not an OS compare-and-swap. Avoid concurrent host-setting changes, especially first-time creation or access through unknown symlink aliases. A lock wait times out after five seconds. After a crash, inspect the reported `.lock` and confirm no writer is active before removing it; the installer never steals unknown locks.

### Moving or updating your clone

Agents load the tool through these links, so **do not delete the clone after installing**. To move it, point `~/.agents/hooks/prompt-translate` at the new location, update any registration or environment variable that names the old absolute path, then reload Pi or restart Claude Code. Move your `config.json`, history and logs along with the clone; data stored at custom external paths can stay where it is. The installer refuses to replace an existing real directory at the link's location, or a link to another clone: back up your configuration and data and resolve that by hand first.

After pulling updates, reload Pi or restart Claude Code. If Claude Code reports `The loaded translation mod is out of date`, restart it.

### Installing from npm

`npm install -g @orbit-labs-ai/prompt-translate` places the tool in npm's global package directory and adds the `prompt-translate` command, which runs the same installer as `./install.sh` and takes the same options. The `~/.agents/hooks/prompt-translate` link then points into npm's global directory.

npm replaces the package directory on every update, so an npm install keeps `config.json`, the translation cache and Claude Code's session records in `~/.agents/prompt-translate/` instead of beside the source.

- **Updating:** run `npm install -g @orbit-labs-ai/prompt-translate@latest`, then reload Pi or restart Claude Code. The links stay valid, so there is no need to run the installer again.
- **Switching Node.js installations,** for example with a version manager, moves npm's global directory. Remove the `~/.agents/hooks/prompt-translate` link, install the package for the new Node.js, and run `prompt-translate` again.
- **Do not use `npx`:** it runs packages from a temporary cache, so the installer refuses to run there.

### Upgrading from earlier versions

- Pi's entry point moved from the old top-level `pi.ts` to **`pi/index.ts`**, and all Pi code now lives in `pi/`; no compatibility shim is left at the top level. The installer migrates old paths in the Pi settings it manages; update other manual or project-level registrations and external callers yourself.
- Claude Code's worker moved from the top level to **`claude-code/bridge.mjs`**. The default plugin settings need no change, but update any custom, non-empty `bridgePath`. The `cli.mjs`, `control.mjs` and `import-history.mjs` paths are unchanged.
- Claude Code now defaults to `claudeBackend: "native"`. To keep translating through Pi, add `"claudeBackend": "pi"` to your configuration; the installer never overwrites an existing choice.

## Command-line tool and other hosts

A standalone command translates text before you hand it to any agent. **It needs Pi**: Claude Code's native backend is only available inside its plugin. The Chinese sample means "Please check the code":

```sh
HOOK="$HOME/.agents/hooks/prompt-translate"
printf '%s' '请检查代码。' | node "$HOOK/cli.mjs"
printf '%s' '请检查代码。' | node "$HOOK/cli.mjs" --json
node "$HOOK/cli.mjs" --help
```

In plain mode, the text to submit goes to standard output and a bilingual preview to standard error. In JSON mode, standard output holds only `{status,text?,error?,usage?}`. Success, including a local pass-through, exits with `0`; failure or cancellation exits non-zero **with no text to submit**. Callers must check both the status and the exit code instead of piping the output straight into an agent. The command adds no language instruction, keeps no session history and does not translate answers.

To support another host, call `translatePrompt` and `translateOutput` from `shared/core.mjs` and supply your own isolated completion and storage. An input failure must block submission, and answer translations must never be written into the model's context. The [architecture guide](docs/architecture.md) documents the Claude Code worker protocol and the dependency rules.

## Troubleshooting

| Symptom | What to do |
|---|---|
| The installer cannot find an agent | Check your `PATH`, file permissions, and `pi --version` / `claude --version`. A configuration directory alone is not an installation |
| The installer reports a conflict | Inspect the existing file, directory or link instead of overwriting it. Back it up, then decide what to keep or migrate |
| Pi still refers to the old `pi.ts` | Run the installer again with the `--pi-dir` you actually use, and check project-level or command-line registrations |
| Claude Code cannot find the worker | The worker is now `claude-code/bridge.mjs`; check for an old, non-empty `bridgePath` |
| A translation fails and the prompt is blocked | Check the backend's login, model, timeout and network. Use `/translate off` only if you mean to send the original |
| The native Claude Code model is unavailable | Pin an allowed `claudeModel`, or set `claudeBackend: "pi"` and configure Pi |
| `Prompt NOT sent: The loaded translation mod is out of date` | The clone was updated while Claude Code was running. Restart Claude Code, including any other account that uses the same link |
| Translations are slow or time out | Translations use the session model at `thinkingLevel`. Raise `timeoutMs`, lower `thinkingLevel` to `low`, or pin a faster `claudeModel` or Pi `provider` and `model` |
| Claude Code reports an incomplete or missing completion marker | The reply may have been cut off or badly formatted. Nothing was submitted; split the prompt or switch backends |
| The default settings seem to have no effect | Session switches take precedence; check `/translate status` or `/translation-status` |
| Shortcuts do nothing | Pi depends on your terminal reporting the key combination; Claude Code needs an empty prompt or a focused button row. Use the commands instead |
| Chinese prose is still sent for translation | Reload Pi or restart Claude Code to load the updated local gate; Chinese prose now skips the whole answer, even when mixed with English |
| An English answer containing a Chinese filename is translated | Expected: recognized literals are preserved and excluded from language detection |
| Need to cancel Pi input translation | Use `/translate-cancel` or Ctrl+Alt+C, not ordinary abort/Esc during Pi 1.0.4 input preprocessing |
| File lock timeout / incomplete rollback | Stop concurrent settings changes and inspect the reported lock and retained backup; never remove active locks or overwrite newer settings blindly |
| Claude Code lists "Hooks (0)" for the plugin | That count covers classic settings hooks only. Run `claude plugin validate` to see the mod's events |

## Limitations

- Chinese detection looks for Han characters, so Japanese kanji also count.
- Hidden reasoning, tool calls and unfinished answers are never translated. Text that other templates or plugins add after this tool runs is outside its guarantees.
- A classic `UserPromptSubmit` hook cannot safely replace the original prompt (its `additionalContext` only adds text), so this tool offers no such fallback and no Codex hook.
- Claude Code's safe and bare modes, disabled hooks, an untrusted workspace or an organization policy can stop the plugin from loading. A new installation should check `/translation-status` before relying on it.
- In Claude Code, the Chinese drawn under answers is kept in session state, so a session resumed in a new process shows earlier answers in English only; their notices remain in the transcript view.
- A few rare Claude Code turns finish without a regular model step. Their answers are translated through a de-duplicated fallback, and whether its transcript notice is saved depends on the host; see the [Claude Code adapter guide](claude-code/README.md).

## Uninstalling

1. **Pi:** remove this tool's `pi/index.ts` entry from `extensions` in the `settings.json` of the Pi directory you use, then reload or restart Pi.
2. **Claude Code:** remove the `skills/local-translation` **symlink** for each account you set up, then restart Claude Code.
3. Remove the `~/.local/bin/agent-translate` link if you no longer need it.
4. Remove the `~/.agents/hooks/prompt-translate` link, or the source itself, only after checking that no other agent still uses it.
5. If you installed from npm, remove the package with `npm uninstall -g @orbit-labs-ai/prompt-translate`.

Do not delete a whole agent configuration directory, and do not restore an old settings backup over a file that has changed since. These steps leave your configuration, translation history and logs in place; delete them separately using [Data and privacy](#data-and-privacy).

## Development and testing

To load the tool for a single session without installing it, set `HOOK` to the `prompt-translate` directory and run `pi -e "$HOOK/pi/index.ts"` or `claude --plugin-dir "$HOOK/claude-code"`. Do not load the same integration through two entry points at once.

```sh
npm run check:literals   # verify Claude's generated scanner matches the shared source
npm test                 # Node tests, plus real Pi and Claude Code against local HTTP fixtures
npm run test:claude      # validate the Claude Code plugin and run its mod tests
npm run test:all         # both of the above; full verification needs both agents installed
npm run test:coverage    # coverage for the Node modules; the scope is documented separately
bash -n install.sh
```

Every model response in the tests comes from a local fixture, so the tests never make paid calls. Installer tests run against temporary home and clone directories and cover all four combinations of installed agents, interactive choices, re-runs, paths with spaces, migration, conflicts, malformed settings, backups and rollback. The real-agent tests load the **entries that the installer creates**.

When the Pi SDK or Claude Code is missing, the matching integration tests are skipped and say so; **a skipped test is not a passed test**. Two variables help with debugging:

- `PI_SDK_PATH`: path to the Pi SDK's `dist/index.js`, if Pi is not installed in its usual managed layout.
- `KEEP_TRANSLATION_TEST=1`: keep the temporary directories of the Claude Code integration test.

The [testing guide](docs/testing.md) lists the full test matrix, the latest recorded results and what remains unverified.

## Further reading

- [Claude Code adapter](claude-code/README.md): how the mod works inside Claude Code.
- [Pi adapter](pi/README.md): how the extension works inside Pi.
- [Architecture](docs/architecture.md): source layout, dependency rules and the worker protocol.
- [Testing](docs/testing.md): test matrix, recorded results and limits.
- [Contributing](../../CONTRIBUTING.md): how to propose changes; the English and Chinese READMEs are maintained together.

## License

[MIT](../../LICENSE) © 2026 Orbit Labs contributors.
