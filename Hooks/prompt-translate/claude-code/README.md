# local-translation — Claude Code mod

English | [简体中文](README.zh-CN.md)

The Claude adapter of [Orbit Tools](../../../README.md)'s
[Prompt Translate hook](../README.md). Canonical source:
`Hooks/prompt-translate/claude-code/` in this repository. The shared hook guide
contains installation steps, every configuration parameter, and data-retention
rules; this page documents the Claude-specific API and compatibility decisions.

Tested with **Claude Code 2.1.292**. Requires that release's Mods API, Node >=22.19,
and this directory's `bridge.mjs` plus `../shared/`. The default native backend
uses Claude's own isolated `$.model.complete` API: **Pi is not required**. No
credential is copied and no recursive Claude subprocess is launched.

Install from the package root with `./install.sh --agent claude`, or run
`./install.sh` to auto-select the sole installed agent / choose when both exist.
The installer uses `CLAUDE_CONFIG_DIR` or `--claude-dir` for alternate accounts.
See [architecture and worker protocol](../docs/architecture.md) for the exact layout.

## Installed locally

The stable path `~/.agents/hooks/prompt-translate` is a directory symlink to
`~/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate`. The existing links below continue
to work after migration; there is no second copy of the source in `.agents/`.

```text
~/.claude/skills/local-translation          -> ~/.agents/hooks/prompt-translate/claude-code
~/.claude-account2/skills/local-translation -> the same plugin
```

Start a new Claude session. Claude discovers plugins in its user `skills/`
directory; `claude plugin details local-translation` should report
`local-translation@skills-dir`. The inventory's “Hooks (0)” counts classic
settings hooks, not the hooks module; `claude plugin validate` lists its mod events.
No edits to existing settings hooks, instructions, permission rules, model settings
or keybindings are necessary.

Development or explicit one-session loading:

```sh
HOOK="$HOME/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate"
claude --plugin-dir "$HOOK/claude-code"
```

Use only one loading method at a time. Don't also load the same plugin via
`--plugin-dir` in an account that already discovers the user-directory link.
Keep the complete package available at `~/.agents/hooks/prompt-translate/`, not
just this plugin directory: the Node worker imports shared modules. Alternatively
configure `bridgePath` to the absolute `claude-code/bridge.mjs` path. Old nonempty
`bridgePath` overrides pointing to the former root `bridge.mjs` must be updated.

Commands: `/translate`, `/translate-language`, `/translate-output`, with
`on|off|toggle|status`; `/translation-status` shows all modes. No argument toggles.
The band above the input supplies keys **1**, **2**, **3** in that order. Digits
work when the composer is empty (press and pause), or after **Ctrl+X, Tab** focuses
the band. They are supported button hotkeys, not invented custom keybinding IDs.
No global Ctrl shortcuts or user's existing bindings are replaced. Commands work
when the band is hidden/collapsed or a survey has priority.

See [`../README.md`](../README.md) for cache semantics, configuration, precise
storage locations, the language instruction, global `agent-translate` command,
and the no-persistence opt-out.

## Independent translation backends

- `claudeBackend: "native"` (default): the worker prepares a masked request and
  an in-memory continuation; the mod invokes `$.model.complete`, then sends
  `finish` back to the worker to validate, restore literals and save the result.
  The mod reads `$.session.model()` for every request, so translation follows
  the session's current model, including `/model` switches; setting `claudeModel`
  pins one model instead. With neither available, input is blocked. After updating
  the checkout, restart Claude Code: a mod loaded before this change sends no
  model, and the worker blocks its input with a restart message. This API has
  no tools or conversation history; **do not replace it with `$.model.fork`**,
  which would inherit the transcript.
- `claudeBackend: "pi"`: opt into the previous isolated Pi subprocess backend.
  Only this mode requires Pi and uses the shared `provider` / `model` override.

Native completion uses `thinkingLevel` as its effort (default `medium`, not the
session's own effort), a 32000-token cap shared with any thinking, and the
configured timeout. `$.session.model()` returns the resolved ID of the main
loop's model (`opus` → `claude-opus-5-5`, `opus[1m]` → `claude-opus-5-5[1m]`),
which `$.model.complete` accepts unchanged; this was verified on 2.1.292 against
a local fixture. Because its result does not expose stop reason, a random terminal marker is
required to reject incomplete/truncated replies. The worker removes it before
saving or submitting the translation. API/worker/validation failures block input;
no failed reply is cached. Continuations are not saved as ticket files.

## Verified feasibility: the important API distinctions

Official references:

- [Mods overview](https://code.claude.com/docs/en/plugins/mods/overview)
- [Mods events and methods](https://code.claude.com/docs/en/plugins/mods/reference)
- [Generate declarations for the installed version](https://code.claude.com/docs/en/plugins/mods/create#get-the-types-for-your-build)
- [UI and button keyboard rules](https://code.claude.com/docs/en/plugins/mods/interface)
- [Test a mod](https://code.claude.com/docs/en/plugins/mods/test)
- [Classic hooks](https://code.claude.com/docs/en/hooks#userpromptsubmit)

Public GitHub declarations can lag the installed binary. Implementation was
checked against the **2.1.292 declarations generated locally** in
`.claude-plugin/types/claude-code/index.d.ts`, plus real local-fixture requests.

### Rewriting the prompt

```js
on('prompt.submit', async ($, e, next) => {
  // Translate before calling next; the original remains in editor history.
  return next({ ...e, text: english })
}).catch(() => ({ drop: 'Prompt NOT sent: translation unavailable' }))
```

`prompt.submit` is an event. `$.prompt.submit(...)` is a different method that
submits **another** prompt, and is not used here. Rewriting carries attachments,
existing `context`, origin and queue flags on unchanged. Only composer, SDK/print,
and remote-control user submissions are translated; other plugins, peer agents,
notifications, schedules and subagents are left alone.

No handler edits the user's history or fills/submits the editor. A separate,
exact-text translation cache serves historical prompt recalls. Native transcript
user messages contain the actual English input; original text is in a system
notice and the local journal.

A mod throwing without `.catch` is skipped by Claude (fail-open). This mod's
input handler explicitly drops the input when translation, worker execution,
local recording or preview fails **before** `next`. It never responds to a
failure by adding a translation with `additionalContext`, which would preserve
the Chinese original in model context.

### Persisting display-only records

The generated `SessionAppendArgs` declaration explicitly distinguishes:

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

This `system` is a **transcript notice**, not an LLM system instruction. It gets
an engine-issued UUID and is stored as an informational row in the native JSONL.
A `user` append would be hidden from ordinary typed input but **sent to the model**,
so it is deliberately never used. The similarly named `session.append` event
rewrites an existing stored row and may therefore change context; it is not used
to replace main assistant output.

The bilingual notice contains full original and translated text, the submitted
suffix when applicable, and a matching request ID/path to the private sidecar.
The host controls notice folding/rendering: 2.1.292 stores the notice as an `info`
row, which the terminal draws only in the ctrl+o transcript or under `--verbose`.
The full texts remain in the native session and journal. Only native system
notices—not `$.ui.log`'s truncated lines—are used as translation records; the
Chinese answer is drawn separately (see below).

### Final output translation and a discovered host edge case

`turn.complete.answer` is final **visible** text, not hidden thinking.
However, on 2.1.292 a system notice appended only there can miss `-p`'s last
transcript flush. The real integration test caught this.

The normal path therefore wraps `turn.step` as an async generator:

1. `yield* next(e)` forwards all original chunks and obtains the complete result.
2. Only main-loop `end_turn`, with a nonempty answer and no tools, is translated.
3. Draw the Chinese under the answer (next section), then append it as a **system
   notice before the host's final flush**.
4. Return the original result unchanged.

`turn.complete` is a deduplicated fallback for paths with no provider step. Its
answer is only a reply's last text row, while a step's joins them all, so it runs
only for a turn that no step translated. The sidecar is durable there;
native-notice persistence on such synthetic paths is subject to the host edge
case. The mod never forges transcript IDs, writes Claude's live JSONL directly,
or modifies the assistant content to work around it.

### Drawing the Chinese answer

Since the notice is hidden in the terminal's default view, the mod also draws
the translation under the answer itself:

1. A `session.append` hook on door `response` notes the id of each text row the
   main loop stores; it relays every row unchanged.
2. A successful translation is written to the mod's session `$.state` family
   `answers`, under the last text row's id (`row:<uuid>`) and under the hash of
   the answer's text (`text:<length>:<FNV-1a>`), which serves the fallback path.
   The family is declared in `types/index.d.ts`, which `plugin.json` names.
3. A `ui.render` hook on `AssistantMessage` reads that family while drawing, so
   the write redraws the row: the engine's own drawing, then a dim
   `Chinese translation · display only` line and the translation as Markdown.

A reply of several text rows shows the translation under its last row; a summary
row never does. Only the drawing changes: the stored reply, the transcript and
the model's context keep the English answer. The drawings live in session state,
so a session resumed in a new process shows its earlier answers in English, with
their notices still in ctrl+o. Turning output translation off stops new
translations; answers already drawn keep theirs.

All errors keep the original completed answer. Each answer is attempted once per
turn, so a failing notice cannot trigger a second translation in the fallback.

## Restrictions and trust

Mods are enabled by default on current supported versions. `--safe-mode`, `--bare`,
`disableAllHooks`, untrusted workspaces, or managed-policy restrictions may disable
the plugin. It cannot enforce translation when the host refuses to load it. Check
`/translation-status` before relying on it in a new installation. The old early
access `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS` flag is not needed.

The mod has permission to start its fixed Node worker, read/write its local
translation records, and use Claude's isolated completion API (or Pi's provider
when explicitly configured). This is not a sandbox.
Prompts go through JSON on stdin, not shell interpolation or process arguments.
The main conversation is never passed to the worker.

For `--no-session-persistence`, also set `AGENT_TRANSLATE_NO_PERSIST=1` to prevent
our external history/journals and mode-store writes; mods cannot inspect that
native CLI flag. Headless hosts may choose how to display system notices; local
records and the main-context isolation remain in force.

## Verify / remove

```sh
HOOK="$HOME/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate"
claude plugin validate "$HOOK/claude-code"
claude plugin test "$HOOK/claude-code"
node --test "$HOOK/test/claude-integration.test.mjs"
```

No hosted model calls are used. The last command runs the real Claude binary
against an HTTP fixture in both backend modes: optional Pi uses a fake process;
native uses Claude's actual completion API with Pi explicitly unavailable. Tests
verify native notices, English model input, cache reuse, failure blocking, and
isolation after resume. Native mode discovers the plugin through the actual
installer-created skills link in a temporary HOME. It tests this checkout, never
another installed copy. See the [test matrix](../docs/testing.md).
Generated `.claude-plugin/types/` declarations are ignored by Git and can be
regenerated by Claude; they are not distributed as part of this source tree.
The built-in mod test kit tests commands, keyboard buttons and the drawing of
translated answers, but does not yet implement a stub for the new
`$.session.append` method in 2.1.292.

To remove: unlink the `local-translation` link under each account's `skills/`
and restart. Don't delete the shared translator directory if Pi still uses it.
Local records and caches are not automatically erased.

## License

[MIT](../../../LICENSE) © 2026 Orbit Labs contributors.
