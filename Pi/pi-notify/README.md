# pi-notify

English | [简体中文](README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

Reliable macOS notifications from the command line — built for letting an AI
agent or a long-running script tell you it is done.

## Why

On modern macOS, Notification Center can silently suppress banners sent by
`osascript display notification` (attributed to Script Editor) and by legacy
NSUserNotification tools such as terminal-notifier or alerter: the
notification lands in Notification Center but never pops up. pi-notify's
default `dialog` mode bypasses Notification Center entirely and shows an
alert window on top of everything, so the notification is always visible.

## Requirements

- macOS 12 or later (uses `/usr/bin/osascript` and `/usr/bin/afplay`)
- Python 3.10 or later, standard library only

## Install

```sh
# From the repository checkout:
ln -s "$PWD/Pi/pi-notify/pi_notify.py" /usr/local/bin/pi-notify
chmod +x "$PWD/Pi/pi-notify/pi_notify.py"
```

Or copy `pi_notify.py` anywhere on your `PATH` under the name `pi-notify`.
There is nothing else to install.

## Quick start

```sh
pi-notify "Build finished" --title "CI" --sound --bell
```

A dialog appears on top of all windows, plays the Glass sound, rings the
terminal bell (Terminal.app bounces its Dock icon), and disappears on its
own after 15 seconds.

## Usage

```text
pi-notify MESSAGE [--title TITLE] [--mode MODE] [--timeout SECONDS]
                  [--sound [NAME]] [--bell] [--dry-run]
```

| Option | Default | Behavior |
|---|---|---|
| `MESSAGE` | — | Notification body text (required). |
| `--title` | `pi-notify` | Notification title. |
| `--mode` | `dialog` | `dialog`: alert window on top, auto-dismisses. `banner`: Notification Center banner via Script Editor. `both`. `silent`: sound/bell only. |
| `--timeout` | `15` | Seconds before the dialog dismisses itself (minimum 1). |
| `--sound [NAME]` | off | Play a sound from `/System/Library/Sounds`; bare `--sound` uses `Glass`. |
| `--bell` | off | Ring the terminal bell. In Terminal.app, enable Dock bouncing under Settings > Profiles > Advanced > Bell. |
| `--dry-run` | off | Print the planned actions without executing anything. |

Exit code is `0` on success. Missing executables or sound files produce a
warning on stderr and the remaining actions still run.

### Examples

```sh
# Guaranteed-visible dialog with sound (the default mode)
pi-notify "Ready for input" --title "Pi" --sound

# Classic Notification Center banner instead
pi-notify "Backup done" --mode banner --sound Hero

# Only sound and Dock bounce, no window
pi-notify "Tests passed" --mode silent --sound Ping --bell
```

## Use with Pi

`examples/pi-notify-extension.ts` is a [Pi](https://github.com/earendil-works/pi)
extension that calls `pi-notify` when an agent run settles (`agent_settled`),
so you get notified when a user-facing session is waiting for you. The
notification title names the session's working directory (`Pi · <folder>`),
so you can tell several Pi windows apart. Headless print/JSON runs,
subagents marked with `PI_SUBAGENT_CHILD=1`, and runs aborted with Escape
stay silent. Main TUI and RPC sessions retain notifications. Copy it to
`~/.pi/agent/extensions/notify.ts` and restart Pi. If you already installed
a copy, replace it with the updated example and restart Pi.

## Data, network and privacy

pi-notify stores nothing, reads no files other than the requested sound, and
makes no network requests. Notifications are delivered by local system
services only.

## Failure behavior

All system commands run detached; a failing `osascript` or `afplay` never
blocks or crashes the caller. In `banner` mode, macOS may still suppress the
banner depending on the Script Editor entry in System Settings >
Notifications — that is exactly why `dialog` is the default.

## Tests

From `Pi/pi-notify`:

```sh
npm test                                      # CLI and Pi extension tests
python3 -m unittest discover -s test -v        # CLI tests only
npm run test:extension                        # Pi extension tests only
```

Extension tests additionally require Node.js 22.19 or later. They import
the TypeScript example directly and stub process execution; no Pi SDK,
model calls, or real notifications are needed.

The suites are fully offline: they cover AppleScript quoting, the dry-run
plan for every mode and option, dependency warnings, and the extension's
settled-run filtering. Extension checks cover main-session notifications,
headless and marked subagent suppression, and aborted runs. They do not pop
real windows. The CLI was previously verified on macOS 14 (Sonoma) with
Python 3.15, including interactive dialog, sound and bell checks. The
extension filtering is verified with synthetic events, not live subagent runs.

## Limitations

- macOS only.
- The dialog briefly takes focus when it appears; use `--mode silent` or
  `--mode banner` if that is disruptive.
- `banner` mode depends on per-app Notification Center settings that macOS
  does not always honor for Script Editor.

## Uninstall

```sh
rm /usr/local/bin/pi-notify        # the symlink or copy
rm ~/.pi/agent/extensions/notify.ts  # if you installed the Pi extension
```

Nothing else is written to the system.

## License

[MIT](../../LICENSE)
