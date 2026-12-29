# Install Orbit in Obsidian

English | [简体中文](install.zh-CN.md)

The one-click offline installer for Orbit in Obsidian is not yet published. Once available, a single download, `orbit-installer.zip`, will include the `orbit` plugin with desktop PDF export. If you have a plugin-only preview or built from source, use [manual installation](#manual-installation).

> [!CAUTION]
> Use a new, empty test vault, never a vault with real notes. For a test vault that already has Orbit, follow [Update and migrate](update.md) first. Never enable the old and new plugins together.

## What you need

Use Obsidian `1.15.0` or later. In “Manage vaults”, create `Orbit Test` outside any other vault, open it once, then quit Obsidian completely. The offline installer needs no Node.js. On Linux, have Bash and Python 3 available.

Once published, download `orbit-installer.zip` from the [project releases](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases). Before unpacking, compare the result below with the `orbit-installer.zip` entry in the same release’s published `SHA256SUMS`. Stop if the value is missing or differs. The copy inside the ZIP cannot verify the download itself.

| System | Run in the download folder |
| --- | --- |
| macOS | `shasum -a 256 orbit-installer.zip` |
| Windows (PowerShell) | `Get-FileHash -LiteralPath .\orbit-installer.zip -Algorithm SHA256` |
| Linux | `sha256sum orbit-installer.zip` |

## Install offline on a computer

1. Extract the entire installer into a new folder outside the vault. Keep both launchers, `install.sh`, `install.ps1`, `SHA256SUMS`, `release.json` and `THIRD_PARTY_NOTICES.txt` together. Leave the inner plugin ZIP unopened. The installer checks it against the bundled `SHA256SUMS` and verifies the build against `release.json`.
2. On macOS, double-click `Install-Orbit.command`. On Windows, double-click `Install-Orbit.cmd`. On Linux, open a terminal in the extracted folder and run `bash ./install.sh`.
3. Check the full path in the list of vaults known to Obsidian. For one vault, press Enter at `Install into this vault? [Y/n]` to accept or type `n` to stop. For several, enter the number beside `Orbit Test` at `Number of the vault to install into`. There is no second confirmation prompt. If asked to quit Obsidian, quit and press Enter, or type `q` to stop.
4. After `Installed Orbit in Obsidian` appears, reopen the test vault. In “Settings → Community plugins”, allow community plugins for this test vault if prompted. The installer has already added Orbit to the enabled list. Check that Orbit in Obsidian is on.

If Gatekeeper or SmartScreen blocks the launcher, leave system protections on. Check the download source and checksum again. If you cannot verify the package, stop. If local policy allows only manual installation, use the verified plugin files below.

### Preview the changes or choose a path

If the vault is missing from the list, open it once in Obsidian and quit, or specify its existing folder. From the extracted folder, replace the example path and run the command for your system. An explicit path skips vault selection. A dry run checks the package and lists the changes without writing to the vault. Check the path before removing the dry-run flag.

```sh
bash ./install.sh --vault "/path/to/Orbit Test" --dry-run
```

```powershell
.\install.ps1 -Vault "C:\Vaults\Orbit Test" -DryRun
```

By default, the bundled scripts look in the extracted folder for the plugin ZIP, checksums and release metadata. To use a different folder, specify it with `--offline` or `-Offline`. Keep all files from the same release. `--yes` and `-Yes` turn off prompts; if several vaults are listed, you must still supply `--vault` or `-Vault`. These flags do not bypass the [legacy plugin or team vault checks](update.md#moving-from-earlier-multi-plugin-setups).

## Manual installation

For a plugin-only ZIP, use the checksum commands above with its actual filename and compare with the checksum for that exact file. The [fifth preview checksums](release-notes/0.1.0-dev.24.md#download-checksums) apply only to that preview, not to the installer. For a [source build](../README.md#install-in-a-test-vault), use `Obsidian/orbit/dist/`.

1. In the test vault, open “Settings → Community plugins”. Use the folder icon beside “Installed plugins” to locate `.obsidian/plugins/`, then quit Obsidian. To see hidden folders, use `Cmd+Shift+.` in Finder, “View → Show → Hidden items” in File Explorer, or `Ctrl+H` on Linux.
2. Unpack the verified plugin ZIP and copy its `orbit` folder into `.obsidian/plugins/`. For a source build, create that folder yourself. Place `main.js`, `manifest.json` and `styles.css` directly in `.obsidian/plugins/orbit/`, with no extra folder level.
3. Reopen the test vault, allow community plugins, refresh “Installed plugins” and enable Orbit in Obsidian.

## Verify that installation worked

Close Settings. Orbit starts right away without changing your theme (if **Orbit is ready** appears for a setting that needs your choice, select **Start**). Open the command palette with `Cmd+P` on macOS or `Ctrl+P` on Windows and Linux. Run **Open the board**, create a test task and check that it returns after restarting Obsidian. Orbit stores its records in `Orbit-Ob/` at the vault root. Your notes stay in Markdown.

## Install on iPhone and iPad

These steps are unverified on physical iOS and iPadOS devices. Start with a disposable personal test vault on a computer. Choose one way to transfer the plugin; desktop launchers do not run on mobile.

- Obsidian Sync: Connect the computer to a separate test remote vault. Connect a new local `Orbit Test` vault on the phone or tablet to that same remote. In “Settings → Sync” on both devices, enable “Installed community plugins”, “Active community plugins” and “Sync all other types” for Orbit records. Wait for sync to finish. Obsidian Sync is for personal vaults only. Team spaces require Git.
- iCloud Drive: Create `Orbit Test` in iCloud Drive from Obsidian on the phone or tablet. If Files hides `.obsidian`, use Finder on a Mac (`Cmd+Shift+.`) to copy the verified plugin folder to `iCloud Drive/Obsidian/Orbit Test/.obsidian/plugins/orbit/`. Wait for all three files to arrive.

Open the vault on the device. Under “Settings → Community plugins”, allow community plugins, refresh the list and enable Orbit in Obsidian.

## Platform status at a glance

These checks concern earlier previews, not the unpublished installer.

| Platform | Preview status | Notes |
| --- | --- | --- |
| macOS | Walked on Obsidian `1.16.2` | Install, notes, board, comments, export, and restart checked in English and Chinese. Finder folder step and system save dialog were not clicked interactively. |
| Windows | Core path walked on Obsidian `1.16.2` | Clean install, Chinese note across restart, board List and Columns, subtasks, prerequisites, undo (`Ctrl+Z`), and relaunch after forced stop checked. Hidden-folder toggle, Chinese PDF/Word fonts, high contrast, and display scaling are not yet verified. |
| Linux | Automated tests only | The real Obsidian desktop app on Linux has not been walked end to end yet. |
| iPhone and iPad | Not yet walked on physical hardware | Sync, iCloud, touch input and exports remain unverified. |

## Older builds

The earlier plugin-only preview and the upcoming installer both use `0.1.0-dev.24`. Look for `orbit-installer.zip` with launchers and `orbit-0.1.0-dev.24.zip` inside. An archive containing only the `orbit` folder is for manual installation.

## How to go back or uninstall

To disable Orbit temporarily, turn it off under “Settings → Community plugins”. To preview removal, add `--uninstall` or `-Uninstall` to the dry-run command above. See [rollback and uninstall](update.md#roll-back-or-uninstall) before removing files.

## Related pages

- [Start with Orbit](guide/start.md) — first five actions after installation.
- [Update and migrate](update.md) — updating from an earlier preview or planning a move from older Orbit plugins.
- [Privacy and data](privacy.md) — where data lives, usage data, and what reaches model providers.
- [Troubleshooting](troubleshooting.md) — fixes organized by what you see.
