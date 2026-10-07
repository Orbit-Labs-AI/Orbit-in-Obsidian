# Prompt Translate for Pi

English | [简体中文](README.zh-CN.md)

[![npm](https://img.shields.io/npm/v/@orbit-labs-ai/prompt-translate?logo=npm&label=npm)](https://www.npmjs.com/package/@orbit-labs-ai/prompt-translate)

This directory is the Pi adapter of [Prompt Translate](../README.md): a Pi extension whose entry point is **`index.ts`**. The [main guide](../README.md) covers installation, every setting and privacy. This page explains how the extension behaves inside Pi and how it is organized.

All Pi-specific code lives here; the shared translation rules live in `../shared/`. This directory handles only Pi registration, event handling, branch history, session journals and the optional Pi subprocess backend.

## Installing and loading

From the `prompt-translate` directory:

```sh
./install.sh --agent pi
```

The installer adds the extension to the `extensions` list in your Pi `settings.json` and keeps everything else:

```json
{
  "extensions": ["/absolute/HOME/.agents/hooks/prompt-translate/pi/index.ts"]
}
```

This shows the entry it adds, not a file to copy over your settings. `--pi-dir` or `PI_CODING_AGENT_DIR` selects a non-default agent directory. The installer backs up the settings it changes, keeps your other extensions, and migrates known registrations of the old `pi.ts`. It does not edit project-level registrations.

After changing the source or the registration, run `/reload` or restart Pi; `/translate status` confirms that the extension loaded. Changes to the configuration file alone are picked up at the next request.

To load only this entry during development, run `pi -e /path/to/orbit-tools/Hooks/prompt-translate/pi/index.ts`, and do not register it anywhere else at the same time. The package manifest likewise exposes only `./pi/index.ts`. Pi supplies the SDK and TUI dependencies, so there is nothing to install with npm.

## Using it in Pi

- **Switches.** Use `/translate`, `/translate-language` and `/translate-output`, each with `on`, `off`, `toggle` or `status`, or the shortcuts **Ctrl+Alt+T**, **Ctrl+Alt+L** and **Ctrl+Alt+Y**. Switch states follow the active conversation branch.
- **Your prompts.** Each translated prompt is recorded as a conversation entry that shows the full original and English text, whether collapsed or expanded. The model does not read these entries.
- **Answers.** With answer translation on, the status line shows "Translating final output to Chinese…" while it works, and the Chinese then appears as a separate entry after the answer.
- **Failures and other modes.** Failures appear as warnings. In RPC mode, records arrive as notifications; without a UI, previews go to standard error, never to the protocol's standard output.

## How it works

| Module | Responsibility |
|---|---|
| `index.ts` | Entry point: renderers for the records, the controls, and the `input` and `turn_end` handlers |
| `input.mjs` | Translates or reuses input, journals it before any model call, keeps images, and replaces or blocks the prompt |
| `output.mjs` | Translates only the complete, public final answer; shows and records it, never replaces or resubmits it |
| `controls.mjs` | The three commands and shortcuts; rebuilds the switches from the active branch |
| `history.mjs` | Older records on the active branch, plus the shared, versioned exact-match cache |
| `trace.mjs` | Journals kept beside the session; never writes to Pi's native session file |
| `model.mjs` | Chooses the translator: the session model, at `thinkingLevel` clamped to what it supports |
| `backend.mjs` | Isolated Pi subprocess used by the command-line tool and by Claude Code's optional Pi backend |

**Input.** When translation fails for any reason, including UI, storage or runtime errors, the handler returns `action: "handled"`, which blocks the prompt; Pi's ordinary handling of extension errors could otherwise let the original through. On success it returns `action: "transform"` with the English prompt and the original images. Bilingual records go into custom entries that are excluded from the model's context.

**Translation requests.** Each translation is a separate `ctx.modelRegistry.streamSimple` request with no conversation history, no tools, no cache session and no provider retries. It runs on the session's current model, read for every request, at the shared `thinkingLevel` (default `medium`) instead of the session's own level: a session at `max` translates with the same model at `medium`. The level is clamped to what the model supports, the same way Pi clamps a session's level, and a model without reasoning gets no reasoning option. The optional `provider` / `model` override selects only the translator, never the main model. The language instruction and answer translation are independent switches.

**Answers.** Answer translation ignores tool calls, hidden thinking, unfinished or aborted answers, and anything that is not an assistant message. Message IDs prevent duplicate translations on the active branch. A failure keeps the original answer, and switching sessions discards a pending translation.

**Storage.** With `--no-session`, everything stays in memory. Persistent sessions get write-ahead journals even before Pi has written its first native conversation row. The extension never edits the input editor or its history, and never changes messages the model can see.

## Verifying

From the `prompt-translate` directory:

```sh
node --test test/pi-input.test.mjs test/pi-output.test.mjs test/pi-integration.test.mjs
```

The integration test uses the real Pi SDK, a settings entry generated by the installer, an isolated agent directory and a local HTTP model fixture. It checks the requests actually sent, the renderers, cache reuse, resuming from disk, restoring switch states, the isolation of answers, and the journal written when the first input fails. If the SDK is missing, the test is skipped and says so, which is not a pass. Set `PI_SDK_PATH` when Pi is not installed in its usual managed layout.

See the [main guide](../README.md), the [architecture](../docs/architecture.md) and the [test matrix](../docs/testing.md) for configuration, privacy and limitations.

## License

[MIT](../../../LICENSE) © 2026 Orbit Labs contributors.
