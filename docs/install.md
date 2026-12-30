# Install Orbit in Obsidian

English | [简体中文](install.zh-CN.md)

This internal development build is for isolated tests. If you have a plugin-only ZIP or built from source, use [manual installation](#manual-installation). The offline installer instructions apply only if you have a matching `orbit-installer.zip`.

> [!CAUTION]
> Use a new, empty test vault, never a vault with real notes. For a test vault that already has earlier Orbit plugins, follow [Update and migrate](update.md) first so Orbit stays asleep until you switch cleanly.

## What you need

Use Obsidian `1.15.0` or later. In “Manage vaults”, create `Orbit Test` outside any other vault, open it once, then quit Obsidian completely. The offline installer needs no Node.js. On Linux, have Bash and Python 3 available.

For a packaged release, look for `orbit-installer.zip` on the [releases page](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases). Before unpacking, compare the result below with the `orbit-installer.zip` entry in the same release’s published `SHA256SUMS`. Stop if the value is missing or differs. The copy inside the ZIP cannot verify the download itself.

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

For a plugin-only ZIP, use the commands above with its actual filename. Check that file’s entry in the same release’s `SHA256SUMS`, not the installer’s entry. Stop if it is missing or differs. For a [source build](../README.md#install), use `Obsidian/orbit/dist/`.

1. In the test vault, open “Settings → Community plugins”. Use the folder icon beside “Installed plugins” to locate `.obsidian/plugins/`, then quit Obsidian. To see hidden folders, use `Cmd+Shift+.` in Finder, “View → Show → Hidden items” in File Explorer, or `Ctrl+H` on Linux.
2. Unpack the verified plugin ZIP and copy its `orbit` folder into `.obsidian/plugins/`. For a source build, create that folder yourself. Place `main.js`, `manifest.json` and `styles.css` directly in `.obsidian/plugins/orbit/`, with no extra folder level.
3. Reopen the test vault, allow community plugins, refresh “Installed plugins” and enable Orbit in Obsidian.

## Build from source

A source build produces the same three program files as the release. Use Obsidian `1.15.0` or later on a computer and Node.js 22.19 or newer (`package.json`; continuous integration runs Node.js 26), and build for a test vault only.

```sh
git clone --branch next --single-branch https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts
npm run build
```

`npm run build` writes `main.js`, `manifest.json` and `styles.css` to `Obsidian/orbit/dist/`, which Git ignores (third-party notices are embedded in `main.js` from `Obsidian/orbit/THIRD_PARTY_NOTICES.txt`). Copy those three files into `Orbit Test/.obsidian/plugins/orbit/` as in [manual installation](#manual-installation), then refresh the plugin list and enable Orbit in Obsidian. The checks that run on the sources are listed in [Contributing](../CONTRIBUTING.md).

## First launch

Reopen the test vault and close Settings. Orbit starts at once and leaves your theme as it is. On the first start a window opens once and says where to find Orbit: **Take the first steps** opens the guide, **Start** closes the window. A small notice in the corner offers Orbit's own look with **Try it** (followed by **Undo** if you try it) and never comes back. To open the guide later, run **Open the guide** from the command palette.

<!-- markdownlint-disable MD033 -->
<!-- picture: first-window -->
<p align="center">
  <img src="./assets/readme/plate-first-window-en.png" alt="Orbit’s first window, on a computer at the left and on a phone at the right. It says that Orbit is ready and where to find it, and offers “Take the first steps” and “Start”." width="100%"><br>
  <em>On the very first start on a device, this window opens once.</em>
</p>
<!-- markdownlint-enable MD033 -->

Open the command palette with `Cmd+P` on macOS or `Ctrl+P` on Windows and Linux and run **Open the board**. Create a test task, restart Obsidian and check that the task is still there. Orbit stores its records in `Orbit-Ob/` at the vault root, and your notes stay in Markdown.

Among the places of Orbit, **First steps** lists what can be done first in this workspace and marks each item as done from the records, so nothing has to be ticked off. Its entry **Look around** starts the tour, which points at the main places of Orbit one after another. You can try each of them, and the tour goes on where you stopped.

## Install on iPhone and iPad

Start with a disposable personal test vault on a computer. Choose one way to transfer the plugin; desktop launchers do not run on mobile.

- Obsidian Sync: Connect the computer to a separate test remote vault. Connect a new local `Orbit Test` vault on the phone or tablet to that same remote. In “Settings → Sync” on both devices, enable “Installed community plugins”, “Active community plugins” and “Sync all other types” for Orbit records. Wait for sync to finish. Obsidian Sync is for personal vaults only. Team spaces require Git.
- iCloud Drive: Create `Orbit Test` in iCloud Drive from Obsidian on the phone or tablet. If Files hides `.obsidian`, use Finder on a Mac (`Cmd+Shift+.`) to copy the verified plugin folder to `iCloud Drive/Obsidian/Orbit Test/.obsidian/plugins/orbit/`. Wait for all three files to arrive.

Open the vault on the device. Under “Settings → Community plugins”, allow community plugins, refresh the list and enable Orbit in Obsidian.

## Platform status at a glance

See [Tested build](release-notes/0.1.0-dev.24.md#verification-status) for the exact package, systems and Obsidian versions tried. Earlier downloads can share a version number. Use the filename and checksum to tell them apart.

## How to go back or uninstall

To disable Orbit temporarily, turn it off under “Settings → Community plugins”. To preview removal, add `--uninstall` or `-Uninstall` to the dry-run command above. See [rollback and uninstall](update.md#roll-back-or-uninstall) before removing files.

## Related pages

- [Start with Orbit](guide/start.md) — first five actions after installation.
- [Update and migrate](update.md) — updating from an earlier preview or planning a move from older Orbit plugins.
- [Privacy and data](privacy.md) — where data lives, usage data, and what reaches model providers.
- [Troubleshooting](troubleshooting.md) — fixes organized by what you see.
