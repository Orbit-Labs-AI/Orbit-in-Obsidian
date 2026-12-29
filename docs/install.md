# Install Orbit in Obsidian

English | [简体中文](install.zh-CN.md)

Orbit in Obsidian ships as one plugin for both personal and team vaults. This page covers requirements, exact file placement, one installation path for each platform, verification, and rollback. For your first tasks inside the plugin after installation, read [Start with Orbit](guide/start.md).

> Preview build notice (version in `Obsidian/orbit/manifest.json`, package `b845c33c1`): install this preview only in a new, empty test vault, never in a vault that holds real notes. It is unfinished, has not been released publicly, and does not yet import tasks, comments, or settings from earlier plugins. Do not place it beside earlier Orbit plugins.

## What you need

- Obsidian `1.15.0` or newer (declared in `manifest.json` as `minAppVersion`).
- The release or preview zip archive, which unpacks to one folder named `orbit` containing exactly three files: `main.js`, `manifest.json`, and `styles.css`.
- Optional for AlphainO: an API key from Anthropic, OpenAI, or Google. Subscription sign-ins (Claude, ChatGPT, Google AI Ultra) are not supported.

For the fifth preview archive (package `b845c33c1`), verify the SHA-256 checksums before copying:

| File | Size (bytes) | SHA-256 |
| --- | --- | --- |
| preview archive (`b845c33c1`) | zip | `2a488bdd71415bcb431a6e9b2567c31241e359e9831118574891a74034d9445e` |
| `orbit/main.js` | 3,968,821 | `f20c9ebf9a013db4484c76356632530bf917aa8d1d0e195720f016cd084d68da` |
| `orbit/manifest.json` | 291 | `86355f4d5c13a2fd2a020b1ca416b08d576bb7dcc6fe40127dfe44e1cf5051ec` |
| `orbit/styles.css` | 180,824 | `e8276d07848b8eac5694092cb83aa7ff0cfedeaeb9efef556cfaed6d1a6a87cd` |

## Where the files go

Put the unpacked `orbit` folder inside the test vault's plugins directory. Do not place it in a parent folder or copy only the loose files.

```text
Orbit Test/
├── .obsidian/
│   └── plugins/
│       └── orbit/
│           ├── main.js
│           ├── manifest.json
│           └── styles.css
└── Welcome.md
```

After you enable Orbit and create data, Orbit writes its own records inside `Orbit Test/Orbit/`. Your notes stay ordinary Markdown files in the vault.

## Platform status at a glance

| Platform | Status for preview `b845c33c1` | Notes |
| --- | --- | --- |
| macOS | Walked on Obsidian `1.16.2` | Install, notes, board, comments, export, and restart checked in English and Chinese. Finder folder step and system save dialog were not clicked interactively. |
| Windows | Core path walked on Obsidian `1.16.2` | Clean install, Chinese note across restart, board List and Columns, subtasks, prerequisites, undo (`Ctrl+Z`), and relaunch after forced stop checked. Hidden-folder toggle, Chinese PDF/Word fonts, high contrast, and display scaling are not yet verified. |
| Linux | Automated tests only | The real Obsidian desktop app on Linux has not been walked end to end yet. |
| iPhone and iPad | Not yet walked on physical hardware | Install path below uses Obsidian Sync or a synced folder; real iOS/iPadOS devices, Chinese input, touch gestures, and exports remain unverified. |
| Android | Not tested on physical hardware | Only an Android 15 emulator (Obsidian `1.16.2` APK) has been checked, and open UI overlap defects remain. Do not treat emulator checks as hardware verification. |

## Install on macOS

1. Open Obsidian, click the vault name at the lower left, and choose Manage vaults. Beside Create new vault, click Create, name the vault `Orbit Test`, choose an ordinary folder outside any existing vault, and click Create vault.
2. Click the gear icon at the lower left to open Settings, select Community plugins, and turn off Restricted mode (click Turn on community plugins if shown).
3. Beside Installed plugins, click the folder icon (Open plugins folder). Finder opens `.obsidian/plugins/` inside `Orbit Test`. If you navigate there manually in Finder, press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd> to show dot-prefixed folders.
4. Copy the whole unpacked `orbit` folder into `.obsidian/plugins/`, so `.obsidian/plugins/orbit/manifest.json` exists.
5. Return to Obsidian, click the circular reload icon beside Installed plugins, find Orbit in Obsidian, and turn its toggle on. Close Settings.
6. You will see a small opening dialog titled Orbit is ready (“Orbit 可以用了” in Chinese). Choose between Orbit's own appearance and your current Obsidian theme (light or dark mode follows Obsidian), then click Start (“开始使用”). The dialog appears once; press <kbd>Esc</kbd> to keep your current appearance.

To check the archive hash on macOS before unpacking, run:

```sh
shasum -a 256 orbit-<version>-b845c33c1.zip
```

## Install on Windows

1. Open Obsidian, click the vault name at the lower left, choose Manage vaults, and create a new empty vault named `Orbit Test` outside your existing vaults.
2. Open Settings (gear icon at the lower left), open Community plugins, and turn off Restricted mode.
3. Beside Installed plugins, click the folder icon to open `.obsidian\plugins\` in File Explorer. If you browse manually, turn on View → Show → Hidden items in File Explorer so `.obsidian` is visible.
4. Copy the unpacked `orbit` folder into `.obsidian\plugins\`. Confirm that `main.js`, `manifest.json`, and `styles.css` sit directly inside `.obsidian\plugins\orbit\`.
5. Return to Obsidian, click the reload icon beside Installed plugins, and turn on Orbit in Obsidian. Close Settings.
6. When Orbit is ready (“Orbit 可以用了”) opens, choose between Orbit's own appearance and your current Obsidian theme (light or dark mode follows Obsidian), then click Start (“开始使用”). On Windows, shortcuts use <kbd>Ctrl</kbd> instead of <kbd>Cmd</kbd> (for example, <kbd>Ctrl</kbd>+<kbd>P</kbd> for the command palette and <kbd>Ctrl</kbd>+<kbd>Z</kbd> for undo).

To check the archive hash in PowerShell before unpacking, run:

```powershell
Get-FileHash .\orbit-<version>-b845c33c1.zip -Algorithm SHA256
```

## Install on Linux

Follow the same steps as Windows, using your file manager's hidden-files toggle (commonly <kbd>Ctrl</kbd>+<kbd>H</kbd>) to inspect `.obsidian/plugins/orbit/`, and <kbd>Ctrl</kbd>+<kbd>P</kbd> for the command palette. Automated checks run on Linux, but the desktop app walkthrough on Linux has not been completed yet.

## Install on iPhone and iPad

Mobile installation has not been walked on a physical iPhone or iPad yet. Use only a disposable test vault and never your personal vault.

### Path A: Obsidian Sync (personal vaults, recommended)

Obsidian Sync is for personal vaults (team spaces require Git on desktop).

1. Complete the macOS or Windows installation above in a disposable `Orbit Test` vault and verify it starts cleanly.
2. Connect that desktop `Orbit Test` vault to a separate, disposable Obsidian Sync remote vault.
3. On your iPhone or iPad, open Obsidian, create or connect a new local vault named `Orbit Test`, and connect it to the same disposable remote vault.
4. On both the computer and the mobile device, open Settings → Sync and turn on:
   - Installed community plugins (and Active community plugins) so `.obsidian/plugins/orbit/` arrives, and
   - Sync all other types so Orbit's records inside `Orbit/` synchronize.
5. Wait for sync to finish. Open Settings → Community plugins, turn off Restricted mode, reload if needed, and turn on Orbit in Obsidian.
6. If Orbit asks whether to reuse a previous device (Use previous device), stop and do not confirm on a test device.

### Path B: Folder kept in sync

If you synchronize a disposable test vault folder with a folder-sync tool rather than Obsidian Sync (for example, iCloud Drive for a local test folder), make sure the tool copies hidden dot-prefixed folders so `.obsidian/plugins/orbit/` reaches the device intact. Then open the vault in Obsidian, disable Restricted mode under Settings → Community plugins, and turn on Orbit in Obsidian.

To open the command palette on iPhone or iPad, pull down from the top of the note area or use the command palette icon in the mobile toolbar, then search for `orbit`. Exact toolbar layout depends on your Obsidian mobile toolbar configuration.

## Android

Active Android development and testing are currently deferred, and Orbit on Android is not tested on physical hardware yet. Only an Android 15 emulator running the official Obsidian `1.16.2` APK has been checked. Known open mobile defects include system status bars and Obsidian's floating bars overlapping dialogs, task dialogs mounting behind the right sidebar, narrow-screen footer buttons sitting under the floating bottom bar, and WebView storage clears creating a new device ID. Wait for a mobile-verified build before relying on Android.

## Verify that installation worked

Run these checks on your desktop test vault:

1. Press <kbd>Cmd</kbd>+<kbd>P</kbd> (macOS) or <kbd>Ctrl</kbd>+<kbd>P</kbd> (Windows and Linux) and type `orbit`. Orbit commands appear in the command palette.
2. Run Open the board (“打开看板”), click New task (“新建任务”), enter a title, and click Create (“新建”).
3. Quit Obsidian completely and reopen `Orbit Test`. Open the board again and confirm the task is still there.
4. Open Settings → Orbit in Obsidian and verify the settings home page opens with its search box and Features (“功能”) list.
5. Check the vault folder on disk: your Markdown notes remain untouched, and Orbit has created its own `Orbit/` folder inside the test vault.

## How to go back or uninstall

- Pause Orbit temporarily: open Settings → Community plugins and turn Orbit in Obsidian off. Your Markdown notes stay untouched, and your tasks, comments, and decisions inside `Orbit/` return when you turn Orbit back on.
- Disconnect model accounts first: if you connected an Anthropic, OpenAI, or Google API key, open Settings → Orbit in Obsidian → Agent and remove the account before deleting the vault. Removing the account deletes the key from this device's keychain; revoke it separately in your provider's dashboard if you no longer need it.
- Remove the plugin from the test vault: quit Obsidian, then delete `.obsidian/plugins/orbit/`. If you also want to discard the test data, close the test vault and delete the `Orbit Test` folder. Obsidian keeps a small amount of device-local WebView data for that vault; other vaults are never touched.

## Related pages

- [Start with Orbit](guide/start.md) — first five actions after installation.
- [Update and migrate](update.md) — updating from an earlier preview or planning a move from older Orbit plugins.
- [Privacy and data](privacy.md) — where data lives, usage data, and what reaches model providers.
- [Troubleshooting](troubleshooting.md) — fixes organized by what you see.
