# Pi adapter

English | [简体中文](README.zh-CN.md)

All Pi hook code lives in this directory. The entry point is **`index.ts`**, not
`../pi.ts`. Shared policy lives in `../shared/`; this directory contains only Pi
registration, event handlers, branch history, session traces and the optional Pi
subprocess backend.

## Install / load

```sh
cd "$HOME/Projects/Orbit Labs/Orbit Tools/Hooks/prompt-translate"
./install.sh --agent pi
```

The installer merges the existing personal `settings.json`:

```json
{
  "extensions": ["/absolute/HOME/.agents/hooks/prompt-translate/pi/index.ts"]
}
```

This is an example entry, not a command to overwrite the complete settings file.
`--pi-dir` / `PI_CODING_AGENT_DIR` select a non-default agent directory. The
installer backs up changed settings, preserves other extensions and migrates
known old `pi.ts` registrations. It does not edit project-level registrations.

Run `/reload` or restart Pi after changing source/registration; `/translate status`
confirms loading. Configuration-only edits are read at request boundaries.

For development, load just this entry with `pi -e /path/to/pi/index.ts`; don't
also register it elsewhere. The package manifest likewise exposes only
`./pi/index.ts`. Pi provides the SDK and TUI dependencies; no npm install is needed.

## Responsibilities

| Module | Boundary |
|---|---|
| `index.ts` | Custom-entry renderers, controls, `input` / `turn_end` registration |
| `input.mjs` | Translate or reuse input, journal before calling, preserve images, transform or block |
| `output.mjs` | Complete final public assistant text only; display/log, never replace or resubmit |
| `controls.mjs` | Three commands/shortcuts, rebuild effective modes from the active branch |
| `history.mjs` | Branch-local legacy records plus shared versioned exact cache |
| `trace.mjs` | Sidecar journal; no direct writes to Pi's native session file |
| `model.mjs` | Translator model and thinking level: session model, clamped `thinkingLevel` |
| `backend.mjs` | Isolated Pi executable for standalone CLI / optional Claude Pi backend |

Input failure returns `action: "handled"`, including UI/storage/runtime errors:
Pi's ordinary extension-exception handling could otherwise fail open. Success
returns `action: "transform"` with the English prompt and unchanged images.
Custom entries contain bilingual records but are excluded from model context.
TUI shows both full texts; RPC receives a notification; headless previews go to
stderr, never protocol stdout.

Translation uses a separate `ctx.modelRegistry.streamSimple` request with no
main history/tools, no cache session, and no provider retries. It runs on the
session's current model, read for every request, at the shared `thinkingLevel`
(default `medium`) rather than the session's own level: a session on a model at
`max` translates with that model at `medium`. The level is clamped to the levels
the model supports, the same way Pi clamps a session's level; a model without
reasoning gets no reasoning option. Optional `provider` / `model` select only the
translator; they do not change the main model. Language suffix and output mode
are independent.

Output ignores tool calls, hidden thinking, unfinished/aborted answers and
non-assistant turns. Message IDs deduplicate retries on the active branch. Failure
retains the original final answer. Session switches invalidate a pending result.

`--no-session` uses memory only. Persistent sessions get write-ahead sidecars even
when Pi has not yet created its first native conversation row. No editing of the
input editor/history and no direct mutation of model-visible session messages.

## Verification

```sh
node --test test/pi-input.test.mjs test/pi-output.test.mjs test/pi-integration.test.mjs
```

Run from the package root. The integration test uses the real Pi SDK, an
installer-generated settings entry, an isolated agent directory and a local HTTP
model fixture. It checks actual wire requests, renderers, cache reuse, disk
resume, mode restoration, output isolation and first-input failure journaling.
Missing SDK means an explicit skip, not a verification pass; set `PI_SDK_PATH` if
Pi is not in the managed installation layout.

See the [shared user guide](../README.md), [architecture](../docs/architecture.md)
and [full test matrix](../docs/testing.md) for configuration, privacy and limitations.

## License

[MIT](../../../LICENSE) © 2026 Orbit Labs contributors.
