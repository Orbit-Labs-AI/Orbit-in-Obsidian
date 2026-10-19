# Changelog

## 0.0.3 — 2026-10-18

- The example Pi extension no longer notifies for headless print/JSON runs
  or subagents marked with `PI_SUBAGENT_CHILD=1`. Main TUI/RPC sessions
  still notify when settled; aborted runs stay silent. Replace your installed
  extension copy with the updated example and restart Pi to apply the fix.
- Add offline extension regression tests to `npm test` (Node.js 22.19 or
  later required). The Python-only CLI tests remain available separately.

## 0.0.2 — 2026-10-17

- The example Pi extension now names the session's working directory in the
  notification title (`Pi · <folder>`), so several concurrent Pi windows are
  distinguishable, and no longer notifies for runs aborted with Escape.

## 0.0.1 — 2026-10-17

First release.

- `pi_notify.py` command-line tool: `dialog` (default), `banner`, `both` and
  `silent` notification modes, `--title`, `--timeout`, `--sound`, `--bell`
  and `--dry-run` options.
- The dialog mode shows an auto-dismissing alert window on top of all other
  windows, bypassing Notification Center, which can silently suppress
  `osascript` banners and legacy NSUserNotification tools on modern macOS.
- Offline unit tests: `python3 -m unittest discover -s test -v`.
- Example Pi extension (`examples/pi-notify-extension.ts`) that notifies when
  an agent run settles.
