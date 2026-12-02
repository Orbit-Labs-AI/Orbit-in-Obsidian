# Changelog

English | [简体中文](./CHANGELOG.zh-CN.md)

## 0.0.9 — 2026-12-03

### Changed

- `package.json` declares the Pi SDK (`@earendil-works/pi-coding-agent`), which the TypeScript example imports, as an optional peer dependency: Pi provides it, and npm never installs a copy. Notification behavior and settings are unchanged.

## 0.0.8 — 2026-12-02

### Added

- `npm run link-host-types` and a `tsconfig.json` let an editor or language server check the TypeScript example against the installed Pi SDK.

### Changed

- The CLI tests keep their `subprocess.run` stub in `self.subprocess_run` instead of shadowing `TestCase.run`, and one invalid-sound case uses `/etc/file`. The banner branch of `main()` is one condition. The guides' language links and tables follow the repository's Markdown rules. Notification behavior and settings are unchanged.

## 0.0.7 — 2026-11-27

### Changed

- Simplified the Pi adapter without changing delivery. It still requests one banner at settlement and strips control characters from UI warnings, without retrying or opening a dialog.

## 0.0.6 — 2026-11-27

### Changed

- The host test now exercises the SDK selected by `PI_SDK_PATH`, including Pi 1.6.1, instead of rejecting every version except 1.4.0. The adapter still relies solely on native `agent_settled`; no second notification mechanism was added.

## 0.0.5 — 2026-10-23

### Added

- Verify the existing adapter on Pi 1.4.0 with a separate `npm run test:host`
  suite using the real loader, event runner and stale-context guards. Supply
  `PI_SDK_PATH`; a missing or wrong-version SDK fails, not skips. CLI execution
  is stubbed, so no desktop notification or model call occurs.
- Document the compatibility checks and limits in both READMEs. Default offline
  tests remain SDK-independent; no runtime behavior or installation is changed.

## 0.0.4 — 2026-10-22

pi-notify now requests native macOS Notification Center banners by default
instead of centered dialogs, reports failures instead of hiding them, and ships
the shared desktop notification module that Orbit Notify reuses.

### Changed

- Default to macOS Notification Center banners instead of centered dialogs.
  `dialog` and `both` remain explicit opt-ins; failures never trigger a dialog
  fallback. macOS normally places banners at the upper right, but permission,
  Focus, style, placement and visibility remain OS-controlled, not guaranteed.
- The Pi example explicitly requests `--mode banner`, retains aborted/headless/
  marked-child suppression, and reports bounded in-Pi failure warnings. RPC
  requests target the Pi host's desktop.
- Report CLI launch errors, missing sounds, nonzero exits and timeouts with exit
  code 1 rather than silently ignoring them. Commands now wait with deadlines;
  explicit dialog timeouts are clamped to 1–300 seconds. Keep text in separate
  AppleScript arguments, reject sound paths, and play sound once via `afplay`.

### Added

- Add `shared/notification.js`, a dependency-injected CommonJS Web Notification
  adapter for desktop hosts such as Obsidian on macOS/Windows. It provides
  explicit permission requests, bounded text, click/error callbacks and disposal,
  with no Electron private APIs, shell fallback or dialogs. Host integration and
  actual OS delivery still need separate validation.
- Integrate this canonical native notification module with the new Orbit Notify
  Obsidian plugin through a generated, parity-checked bundle. Orbit Notify
  consumes Identity reminders for synced mentions/tasks/decisions; its
  installation and OS permission remain separate.
- Expand offline CLI/extension tests and add `npm run test:notification` to
  `npm test`. Update both guides with the API contract, privacy, failure handling,
  upgrade instructions and protocol-versus-live-host verification limits.

### Upgrading from 0.0.3

- Replace installed CLI and extension copies to upgrade; the new extension also
  requests banners from older CLI copies.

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
