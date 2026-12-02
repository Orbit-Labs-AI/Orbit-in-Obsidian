# pi-notify

English | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

Request macOS **Notification Center banners by default**, so an agent or script
can signal that it is ready without opening a centered popup. macOS normally
places banners in the upper-right corner; **permission, Focus, notification style,
position and duration belong to the OS**, not this tool. A successful request is
not proof that a notification appeared. There is no automatic dialog fallback.

A separate [host-neutral CommonJS module](shared/notification.js) provides the
same non-modal notification intent through the public Web Notification API for
desktop apps, including a thin Obsidian adapter on macOS/Windows. It does not run
the Python CLI or depend on Pi, Obsidian or Electron APIs.

## Requirements

- CLI: macOS 12+, Python 3.10+, standard library only. Uses the fixed system paths
  `/usr/bin/osascript` and, only for `--sound`, `/usr/bin/afplay`.
- Pi adapter: the CLI on `PATH` and Pi's `agent_settled`, `ctx.hasUI` and `ctx.mode`
  APIs. Pi 1.6.1 compatibility is verified with the real extension loader/runner;
  the earlier Pi 1.3.0 documentation/type review remains historical evidence.
- Shared module: a desktop host that supplies a public Web `Notification`
  constructor, static `permission`, and (for explicit permission requests) the
  modern Promise-based `requestPermission()` method. No runtime dependencies.
- JavaScript tests: Node.js 22.19+. No dependency installation or Pi SDK is needed
  to run the default offline suites. The separate `test:host` suite requires an
  installed Pi 1.6.1 SDK. CLI `--dry-run` also works on non-macOS hosts.

## Install and upgrade

Release **0.0.8** (`pi-notify-v0.0.8`) keeps the Pi 1.6.1 adapter;
notification behavior and settings are unchanged. Use that tagged source as a
reviewed stable copy outside a checkout whose tool branches change. From that
copy's repository root:

```sh
ln -s "$PWD/Pi/pi-notify/pi_notify.py" /usr/local/bin/pi-notify
chmod +x "$PWD/Pi/pi-notify/pi_notify.py"
```

The destination must be writable and on `PATH`. Alternatively, copy `pi_notify.py`
into a user-writable directory on `PATH` under the name `pi-notify`, and make it
executable. Nothing else needs installing.

Existing copies do not update automatically. Replace both the installed CLI copy
and the Pi extension copy when upgrading. The new extension explicitly requests
`--mode banner`, even if an older installed CLI still defaults to dialogs.

## Quick start

```sh
# Inspect the default without sending a real notification:
pi-notify "Build finished" --title "CI" --dry-run

# Request a system banner, with an optional independent sound and terminal bell:
pi-notify "Build finished" --title "CI" --sound --bell
```

The second command requests a Notification Center notification (usually
attributed to Script Editor), plays Glass once via `afplay`, and writes a terminal
bell. It does not open a centered alert. Terminal behavior such as Dock bouncing
depends on terminal settings; Pi's extension captures the child process's stdout,
so its `--bell` is not forwarded to the terminal.

## Usage

```text
pi-notify MESSAGE [--title TITLE] [--mode MODE] [--timeout SECONDS]
                  [--sound [NAME]] [--bell] [--dry-run]
```

| Option | Default | Behavior |
| --- | --- | --- |
| `MESSAGE` | — | Required body text. Use `--` before a message that starts with `-`. |
| `--title` | `pi-notify` | Title. Use `--title=VALUE` if the title starts with `-`. |
| `--mode` | `banner` | `banner`: Notification Center request. `dialog`: explicit centered alert. `both`: explicitly request both. `silent`: sound/bell only. |
| `--timeout` | `15` | Dialog auto-dismiss seconds, clamped to 1–300. Does not control banner duration. |
| `--sound [NAME]` | off | Play `/System/Library/Sounds/NAME.aiff` once via `afplay`; bare `--sound` uses `Glass`. Names start with an ASCII letter and contain at most 64 ASCII letters, digits, spaces, `_` or `-`; paths are rejected. |
| `--bell` | off | Write the terminal bell. Terminal.app's Settings > Profiles > Advanced > Bell controls Dock bouncing. |
| `--dry-run` | off | Print the plan without subprocesses, sound-file checks or desktop actions. |

Text is passed as subprocess arguments, not shell commands or interpolated
AppleScript source. NUL characters are rejected. Execution order is banner,
sound, bell, then dialog, including only explicitly selected actions.

### Examples

```sh
# The default is a Notification Center banner, not a centered popup:
pi-notify "Ready for input" --title "Pi"

# Explicit banner with one sound request:
pi-notify "Backup done" --mode banner --sound Hero

# A centered dialog remains opt-in; it may take focus:
pi-notify "Review required" --mode dialog --timeout 15

# Only sound and terminal bell, no visual request:
pi-notify "Tests passed" --mode silent --sound Ping --bell
```

## Use with Pi

[examples/pi-notify-extension.ts](examples/pi-notify-extension.ts) calls the CLI
with **`--mode banner`** only after a run settles (`agent_settled`), not after each
low-level `agent_end`. The title identifies the session directory (`Pi · <folder>`).
Aborted runs (including an aborted context signal), headless print/JSON runs,
contexts without UI, and children marked `PI_SUBAGENT_CHILD=1` stay silent. Main
TUI/RPC sessions still request notifications. Unmarked children that advertise a
main-session UI cannot be distinguished; child launchers must set the marker or
provide a headless context.

Copy the example to `~/.pi/agent/extensions/notify.ts` and restart Pi. No process
starts merely by loading the extension. It uses `execFile` with separate arguments,
no shell, a 25-second deadline and an 8 KiB output limit. CLI failures become
bounded in-Pi warnings, never modal desktop fallbacks. Successful OS suppression
cannot be detected. For RPC, the desktop request runs on the **Pi process's
machine**, not automatically on the remote RPC client's desktop; a warning uses
the RPC UI protocol and the client may ignore it.

## Shared desktop module

The source of truth is **`shared/notification.js`**. Its adjacent
[`package.json`](shared/package.json) marks it as CommonJS within this tool's ESM
package. The collaboration builder generates and verifies an Obsidian-local mirror,
then bundles it into [Orbit Notify](../../Obsidian/orbit-notify/README.md). The module
collector stays inside the Obsidian root; the explicit generation step reads this
canonical source. Do not keep a second hand-maintained implementation. Orbit Notify
adds Identity-driven reminders after local Git arrival/scan, a sidebar inbox,
snooze and device-local deduplication. It requires its own installation, matching
Identity and system permission; this module alone is not an installed plugin.

```js
const { createNotifier } = require("./shared/notification.js");

// In the desktop renderer, not Electron's main process:
const notifier = createNotifier({
  Notification: globalThis.Notification,
  onError: ({ status, message }) => console.warn(status, message),
});

// Only from an explicit user gesture, if permission is not yet granted:
// await notifier.requestPermission();

const result = notifier.notify({
  title: "Task updated",
  body: "Open the task to review changes.",
  tag: "task-42",
  onClick: () => { /* Host adapter opens/focuses the relevant view. */ },
});
// result.ok && result.status === "submitted" is NOT proof of display.
// result.close() releases this request; call notifier.dispose() on plugin unload.
```

### Module contract (not a delivery guarantee)

- `createNotifier({ Notification, onError? })` has no import-time/global/desktop
  side effects. Inject the public **Web** Notification constructor; do not use
  Electron's main-process Notification or `remote`/private APIs.
- `notify({ title?, body?, tag?, onClick? })` never requests permission implicitly.
  It returns `{ ok: true, status: "submitted", close() }` if construction succeeded,
  or `{ ok: false, status, message }`. Failure statuses are `unsupported`,
  `permission-default`, `permission-denied`, `invalid`, `error`, and `disposed`.
- `requestPermission()` is an explicit, async user-gesture operation. It returns
  `{ ok: true, status: "granted" }` or the failure shape above. It does not send a
  notification, re-prompt denied permission, or bypass OS settings. Permission is
  checked again on every `notify()` call.
- Titles/bodies/tags are limited to **120/500/128 Unicode code points** respectively;
  control characters become spaces, edges are trimmed, and a blank title becomes
  `Notification`. Text remains literal; other native options (icons, URLs, data,
  persistent interaction, etc.) are not forwarded.
- `onClick()` runs at most once, closes/releases the notification and may return
  a Promise. The adapter decides whether to focus a window or open a document.
  `onError(failure)` receives immediate failures and later host/click errors;
  synchronous throws and rejected callback Promises are contained. Diagnostics
  do not include notification text or raw host exceptions.
- `close()` and `dispose()` clear handlers and request native closure; `dispose()`
  is idempotent and blocks future sends/callbacks. It cannot cancel an OS permission
  prompt already open. At most **32** active notifications are retained; the oldest
  is closed/released at that limit. OS history removal is not guaranteed.
- No shell/process fallback, Electron dependency, centered dialog, network request,
  persistence or hidden retry exists. Unsupported hosts fail closed.

The protocol tests use injected fakes, **not Obsidian, macOS or Windows desktop
services**. In a real desktop renderer, the app supplies the API and the OS supplies
presentation: macOS banner placement is normally upper-right, while Windows toast
placement/style follows Windows settings. App identity, permissions, Focus/Do Not
Disturb, click delivery and actual visibility require separate live-host validation.
The module cannot enforce them and does not claim a working Obsidian installation.

## Data, network and privacy

Neither implementation persists data or makes network/model calls. The CLI uses
local system services and reads the selected system sound file. The shared module
passes only bounded title/body/tag text to its injected host; click callbacks and
application event filtering remain the adapter's responsibility. OS notification
history and lock-screen previews may retain or expose text. Avoid secrets; the Pi
adapter sends a static message and the working-directory **name**, not answers or
prompts. Diagnostic callbacks may be logged by the consuming app.

## Failure behavior and troubleshooting

CLI exit codes: **0** means all selected commands completed successfully (or a dry
run completed), **1** means a host/dependency/execution failure, **2** means invalid
arguments. Even exit 0 is not delivery confirmation. Missing executables, missing
sounds, launch errors, nonzero exits and timeouts are reported to stderr; other
explicit actions still run. There are no automatic retries or dialog fallbacks.

Unlike older detached versions, the CLI waits for each command: up to 10 seconds
for a banner or sound, and the dialog timeout plus 10 seconds for an explicitly
selected dialog. Pi starts the CLI asynchronously, so it does not hold the settled
handler open while waiting. Timeout delivery is unknown; a request may already
have reached the OS.

If a request succeeds but nothing appears, inspect System Settings > Notifications
(usually **Script Editor** for the CLI; the actual desktop app for the shared
module), allow notifications, select Banners if desired, and check Focus/Do Not
Disturb and lock-screen settings. OS attribution can vary by launch context.
pi-notify cannot inspect or override those settings. A sound is independent and
may play even if the OS suppresses the banner.

## Tests

From `Pi/pi-notify`, without installing anything:

```sh
npm test                                      # All three offline suites
python3 -m unittest discover -s test -v        # CLI only
npm run test:extension                        # Pi extension only
npm run test:notification                     # Shared CommonJS module only
```

CLI tests stub subprocesses and sound files, including missing dependencies,
failures, deadlines, option parsing, data-only AppleScript arguments, dry-run
plans, opt-in dialogs and the absence of fallback. Extension tests import the
TypeScript example with stubbed execution and cover explicit banner arguments,
suppression and diagnostics. Module tests inject fake constructors and cover
permissions, bounded Unicode text, errors, clicks and disposal without host APIs.

For the additional Pi 1.6.1 compatibility suite, select the SDK explicitly:

```sh
PI_SDK_PATH="/absolute/path/to/@earendil-works/pi-coding-agent/dist/index.js" npm run test:host
```

This loads the actual adapter through Pi's real loader and event runner in a
temporary profile, with synthetic settlement events and stubbed CLI execution.
It covers TUI/RPC, headless/no-UI and aborted suppression, child markers, bounded
failure warnings, asynchronous completion, real context invalidation and a fresh
replacement runtime. Missing or incompatible SDKs fail rather than skip; the default
`npm test` remains SDK-independent. It does not exercise a complete agent run,
a real subagent launcher or desktop notification delivery.

For an editor or language server, `npm run link-host-types` links the installed
Pi SDK and the type packages it ships into `node_modules/`, so `tsconfig.json`
checks the TypeScript example against the real host declarations. The links are
local and ignored by Git.

**Local verification (2026-10-23, macOS, Node.js 26.12.0):** `npm test` passed
24 Python CLI, 21 extension and 27 shared-module tests; `npm run test:host` passed
8 additional Pi 1.4.0 checks. Zero skips; no runtime adapter change was needed.

No test sends real notifications, opens a dialog, plays sound, rings a terminal
bell, installs a plugin or calls a model. The default suites are protocol/unit
checks; the additional host suite verifies loader/runner contracts, not
Pi/subagent/Obsidian or macOS/Windows delivery/placement. Older dialog
behavior had a manual macOS 14/Python 3.15 check; that is not evidence for the new
banner default or shared module.

## Uninstall

```sh
rm /usr/local/bin/pi-notify         # Or the copy in your chosen PATH directory
rm ~/.pi/agent/extensions/notify.ts # If you installed the Pi extension
```

A consuming desktop plugin must call `dispose()` on unload and remove its bundled
copy through its own uninstall flow. pi-notify writes no configuration or data
files to clean up; OS notification history/settings are managed separately.

## License

[MIT](../../LICENSE)
