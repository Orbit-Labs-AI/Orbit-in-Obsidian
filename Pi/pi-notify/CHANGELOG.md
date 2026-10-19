# Changelog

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
