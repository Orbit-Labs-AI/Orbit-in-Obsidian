# Prompt Translate for Claude Code

English | [简体中文](README.zh-CN.md)

[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/prompt-translate?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/prompt-translate)

This directory is the Claude Code adapter of [Prompt Translate](../README.md), packaged as a Claude Code mod named **`local-translation`**. The [main guide](../README.md) covers installation, every setting and privacy. This page explains how the mod behaves inside Claude Code and the design decisions behind it.

## Requirements

- **Claude Code 2.1.292 or newer**, for the Mods API this mod uses. It has been verified with 2.1.292.
- **Node.js 22.19 or newer.**
- The **complete `prompt-translate` directory**, not just this folder: the worker, `bridge.mjs`, imports `../shared/`.
- Pi is **not** required. The default native backend translates through Claude Code's own isolated `$.model.complete` API, without copying credentials or starting another Claude process.

## Installing

From the `prompt-translate` directory, run `./install.sh --agent claude`, or just `./install.sh` to let it choose. The installer links the mod into Claude Code's user `skills/` directory:

```text
<claude-config>/skills/local-translation  ->  ~/.agents/hooks/prompt-translate/claude-code
~/.agents/hooks/prompt-translate          ->  the prompt-translate directory in your clone
```

`<claude-config>` is `~/.claude` unless you pass `--claude-dir` or set `CLAUDE_CONFIG_DIR`. To use the mod in another Claude Code account, run the installer again with that account's directory; each account gets its own link to the same source.

Then start a new Claude Code session and check:

- `/translation-status` shows the three switches.
- `claude plugin details local-translation` reports `local-translation@skills-dir`. Its "Hooks (0)" counts classic settings hooks only; `claude plugin validate` lists the mod's events.

Nothing else needs to change: no settings hooks, instructions, permission rules, model settings or key bindings.

To load the mod for a single session during development:

```sh
claude --plugin-dir /path/to/orbit-tools/Hooks/prompt-translate/claude-code
```

Use one loading method at a time: do not add `--plugin-dir` in an account that already discovers the `skills/` link. If the worker lives somewhere unusual, set the `bridgePath` plugin option to the absolute path of `claude-code/bridge.mjs`. An old, non-empty `bridgePath` that points to the former top-level `bridge.mjs` must be updated.

## Using it

- **Commands.** `/translate`, `/translate-language` and `/translate-output` take `on`, `off`, `toggle` or `status`; without an argument they toggle. `/translation-status` shows all three switches.
- **Button row.** The row above the prompt shows **Input**, **EN→ZH instruction** and **Chinese output** buttons with keys **1**, **2** and **3**. Press a digit while the prompt is empty and pause briefly, or press **Ctrl+X, then Tab** to focus the row first. These are supported button hotkeys, not custom key bindings, and no global Ctrl shortcut or existing binding is replaced. When the row is collapsed or hidden, or a survey takes its place, use the commands.
- **What appears.**
  - Each translated prompt produces a `[Prompt translation · …]` notice with the original and the English. Claude Code shows these notices in the transcript view (Ctrl+O), not in the default view.
  - A prompt that cannot be translated is dropped with a `Prompt NOT sent: …` message.
  - With answer translation on, the Chinese appears directly under each final answer, labelled `Chinese translation · display only`. The same text is kept in a `[Chinese output translation · display only]` notice.
  - A failed answer translation shows a short toast; the answer itself is unchanged.

The [main guide](../README.md) covers the cache, configuration, storage locations, the language instruction, the `agent-translate` command and the no-persistence option.

Within one mod instance, controls serialize read/modify/write and refresh per
session, including memory-only mode. Overlapping switches retain both changes;
failed updates do not block later ones, and session changes invalidate stale
actions/status refreshes. This is not cross-process store locking.

## How it works

### Translation backends

- **`claudeBackend: "native"`** (the default). The worker prepares a masked request and an in-memory continuation, the mod calls `$.model.complete`, and the mod then sends `finish` back to the worker, which validates the reply, restores literals and saves the result. The mod reads `$.session.model()` for every request, so translation follows the session's current model, including `/model` switches; setting `claudeModel` pins one model instead. If neither is available, input is blocked. A mod loaded before the session-model update (0.4.0) sends no model, and the worker blocks its input with a message to restart Claude Code. `$.model.complete` has no tools and no conversation history. **Do not replace it with `$.model.fork`**, which would inherit the transcript.
- **`claudeBackend: "pi"`.** Uses the older isolated Pi subprocess backend instead. Only this mode needs Pi, and only it uses the shared `provider` / `model` override.

Native completions run at `thinkingLevel` effort (default `medium`, not the session's own effort), with a 32,000-token limit shared with thinking, and the configured timeout. `$.session.model()` returns the resolved ID of the main loop's model (`opus` becomes `claude-opus-5-5`, and `opus[1m]` becomes `claude-opus-5-5[1m]`), which `$.model.complete` accepts unchanged; this was checked on 2.1.292 against a local fixture. Because the completion result does not say why a reply stopped, every request carries a random end marker, and a reply without it is rejected as incomplete or truncated. The worker removes the marker before saving or submitting the translation. API, worker or validation failures block input, failed replies are never cached, and continuations are never written to disk.

### Literal-aware local checks

Before model/mode reads or worker startup, both directions exclude recognized
literals and classify the remaining prose. Input needs Han prose; output needs
Latin prose and no Han prose. Chinese or mixed prose skips output, but Chinese
filenames, paths and code do not suppress English-output translation. Empty or
literal-only output skips. Markers are restored exactly; unsafe legacy cache
values are rejected. See [protected literals](../README.md#protected-literals).

The sandbox imports `hooks/literals.js`, generated byte-for-byte from the pure
shared scanner because imports outside the plugin are forbidden. Use
`npm run sync:literals` after source changes and `npm run check:literals` to
verify consistency without writing. The Node worker uses the shared source.

### Rewriting the submitted prompt

```js
on('prompt.submit', async ($, e, next) => {
  // Translate before calling next; the original remains in editor history.
  return next({ ...e, text: english })
}).catch(() => ({ drop: 'Prompt NOT sent: translation unavailable' }))
```

`prompt.submit` is an event; `$.prompt.submit(...)` is a different method that submits **another** prompt, and the mod does not use it. The rewrite keeps attachments, existing `context`, the origin and the queue flags unchanged. Only prompts from the composer, the SDK or print mode, and remote control are translated; prompts from other plugins, peer agents, notifications, schedules and subagents pass through untouched.

No handler edits your prompt history or fills or submits the editor. Recalled prompts are served by the separate exact-text cache. In the native transcript, your message holds the English that was actually submitted; the original lives in a notice and in the local journal.

Claude Code skips a mod hook that throws without `.catch`, which would let the original prompt through. This mod's input handler therefore drops the prompt explicitly when translation, the worker, local recording or the preview fails **before** `next`. It never answers a failure by adding a translation as `additionalContext`, because that would still leave the Chinese original in the model's context.

### Records the model never reads

The generated `SessionAppendArgs` declaration distinguishes two kinds of rows:

```ts
message: {
  type: 'user' | 'system';
  content: ApiContentBlock[];
}
// user: the model reads it
// system: a notice the model never reads; exactly one text block
```

So the safe append is:

```js
await $.session.append({
  message: { type: 'system', content: [{ type: 'text', text: bilingualRecord }] }
})
```

This `system` row is a **transcript notice**, not a system prompt for the model. The engine gives it an ID and stores it as an informational row in the native JSONL. A `user` row would be hidden like other non-typed input but still **sent to the model**, so the mod never appends one. The `session.append` event, which every stored row passes through, can rewrite rows and so change context; the mod hooks it only to note which rows hold reply text (see [Drawing the Chinese answer](#drawing-the-chinese-answer)) and relays every row unchanged.

The notice holds the full original and translated text, the submitted instruction when there is one, and a request ID and path that match the private local journal. How notices are shown is up to the host: 2.1.292 stores them as `info` rows, which the terminal draws only in the transcript view (Ctrl+O) or with `--verbose`. Only native notices, never the truncated lines of `$.ui.log`, serve as translation records; the Chinese answer is drawn separately.

### Translating final answers

`turn.complete.answer` is the final **visible** text, not hidden thinking. On 2.1.292, however, a notice appended only at `turn.complete` can miss the last transcript flush in `-p` (print) mode, which the real-binary integration test caught. The normal path therefore wraps `turn.step` in an async generator:

1. `yield* next(e)` forwards every original chunk and obtains the complete result.
2. Only a main-loop `end_turn` with a non-empty answer, no tool calls, enabled output and eligible prose after literal masking is translated.
3. The Chinese is drawn under the answer (next section) and then appended as a **notice before the host's final flush**.
4. The original result is returned unchanged.

`turn.complete` is a de-duplicated fallback for turns without a provider step. Its answer is only the reply's last text row, while a step's answer joins all of them, so the fallback runs only for a turn that no step handled. A Chinese-prose bypass also counts as handled, so an English last row cannot trigger a second, partial translation. Its journal record is durable, but whether its notice reaches the native transcript depends on the host. The mod never forges transcript IDs, writes Claude Code's live JSONL directly, or modifies assistant content to work around this.

### Drawing the Chinese answer

Because the notice is hidden in the default view, the mod also draws the translation under the answer itself:

1. A `session.append` hook on door `response` notes the ID of each text row the main loop stores, and relays every row unchanged.
2. A successful translation is written to the mod's session `$.state` family `answers`, keyed only by the last stored text row's UUID (`row:<uuid>`). Text hashes are never used: repeated endings such as `Done.` cannot identify a whole answer. Without a reliable UUID, including synthetic fallback turns, only the native notice is used. The family is declared in `types/index.d.ts`, which `plugin.json` names.
3. A `ui.render` hook on `AssistantMessage` reads that family while drawing, so the write redraws the row: first the engine's own drawing, then a dim `Chinese translation · display only` line and the translation as Markdown.

A reply made of several text rows shows the translation under its last row; a summary row never shows one. Only the drawing changes: the stored reply, the transcript and the model's context keep the English answer. The drawings live in session state, so a session resumed in a new process shows its earlier answers in English, with their notices still in the transcript view. Turning answer translation off stops new translations; answers already drawn keep theirs.

Every error keeps the completed original answer. Each answer is attempted once per turn, so a failing notice cannot cause a second translation through the fallback.

## Limits and trust

- Mods are on by default in supported versions. `--safe-mode`, `--bare`, `disableAllHooks`, an untrusted workspace or a managed policy can disable the plugin, and it cannot enforce translation when the host refuses to load it. In a new installation, check `/translation-status` before relying on it. The old early-access flag `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS` is not needed.
- The mod may start its fixed Node worker, read and write its local translation records, and use Claude Code's isolated completion API (or Pi's provider, when explicitly configured). This is not a sandbox. Prompts reach the worker as JSON on standard input, never through shell interpolation or process arguments, and the main conversation is never passed to it.
- With `--no-session-persistence`, also set `AGENT_TRANSLATE_NO_PERSIST=1` so the mod writes no history, journals or switch store; a mod cannot see that command-line flag. Headless hosts decide for themselves how to show notices; local records and the isolation of the main context still apply.

## API references

- [Mods overview](https://code.claude.com/docs/en/plugins/mods/overview)
- [Mods events and methods](https://code.claude.com/docs/en/plugins/mods/reference)
- [Get the types for your build](https://code.claude.com/docs/en/plugins/mods/create#get-the-types-for-your-build)
- [UI and button keyboard rules](https://code.claude.com/docs/en/plugins/mods/interface)
- [Test a mod](https://code.claude.com/docs/en/plugins/mods/test)
- [Classic hooks](https://code.claude.com/docs/en/hooks#userpromptsubmit)

Public declarations can lag behind the installed binary. This mod was written against the **2.1.292 declarations generated locally** in `.claude-plugin/types/claude-code/index.d.ts` and checked with real requests against local fixtures. The generated declarations are ignored by Git and are not part of the source; Claude Code regenerates them.

## Verifying and removing

From the `prompt-translate` directory:

```sh
npm run check:literals
claude plugin validate ./claude-code
claude plugin test ./claude-code
node --test test/claude-integration.test.mjs
```

None of these call a hosted model. The last command runs the real Claude Code binary against an HTTP fixture with both backends: the Pi backend talks to a fake Pi process, and the native backend uses Claude Code's real completion API with Pi deliberately unavailable. It checks the notices, the English the model receives, cache reuse, failure blocking and isolation after resuming. In native mode the plugin is discovered through a skills link that the installer creates in a temporary home, so the test always exercises this clone, never another installed copy. The mod test kit covers the commands, the button row and the drawing of translated answers; it does not yet stub the `$.session.append` method added in 2.1.292. See the [test matrix](../docs/testing.md).

The real fixture also checks multi-text-block message UUIDs against display
state. Native and Node regressions cover repeated answer endings, concurrent
switches, failed updates and session changes without paid model calls.

To remove the mod, delete the `local-translation` link under each account's `skills/` directory and restart Claude Code. Keep the shared `prompt-translate` directory if Pi still uses it. Local records and caches are not deleted automatically.

## License

[MIT](../../../LICENSE) © 2026 Orbit Labs contributors.
