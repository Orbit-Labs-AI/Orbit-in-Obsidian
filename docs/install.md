# Install Orbit in Obsidian

English | [简体中文](install.zh-CN.md)

Orbit is installed on a computer. The installer copies the plugin into the vault you choose and switches it on. It works offline and needs nothing else on macOS and Windows; on Linux it uses Bash and Python 3. An [iPhone or iPad](#install-on-iphone-and-ipad) gets the plugin from the computer.

> [!CAUTION]
> This is a development build. Use a new, empty test vault, never a vault with real notes. If the vault already has earlier Orbit plugins, read [Update and migrate](update.md#moving-from-earlier-multi-plugin-setups) first.

## What you need

1. Obsidian `1.15.0` or later and a test vault. In “Manage vaults”, create `Orbit Test` outside your other vaults, open it once, and quit Obsidian completely.
2. `orbit-installer.zip` and `SHA256SUMS` from the same release on the [releases page](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/releases). If you only have the plugin archive, follow [Manual installation](#manual-installation); if the page doesn't list the version you want, [build it from source](#build-from-source).

### Check the download

Before you unpack the installer, open a terminal in the download folder, run the command for your system, and compare the result with the `orbit-installer.zip` entry in `SHA256SUMS`. If both are the same, the file has arrived as it was published. If the entry is missing or differs, stop. The checksum file inside the archive says nothing about the archive itself.

| System | Command |
| --- | --- |
| macOS | `shasum -a 256 orbit-installer.zip` |
| Windows (PowerShell) | `Get-FileHash -LiteralPath .\orbit-installer.zip -Algorithm SHA256` |
| Linux | `sha256sum orbit-installer.zip` |

## Install on a computer

1. Unpack the whole installer into a new folder outside the vault and keep its files together. Leave the plugin archive inside it packed: the installer checks it before it copies anything.
2. On macOS, double-click `Install-Orbit.command`. On Windows, double-click `Install-Orbit.cmd`. On Linux, open a terminal in the unpacked folder and run `bash ./install.sh`.
3. Check the full path of the vault in the window, and answer what the installer asks; the table below says how.
4. When `Installed Orbit in Obsidian` appears, open the test vault again. Allow community plugins if Obsidian asks, and check under “Settings → Community plugins” that Orbit in Obsidian is on.

| The installer shows | What to do |
| --- | --- |
| `Install into this vault? [Y/n]`, if Obsidian knows only one vault | Press Enter to install, or type `n` to stop |
| `Number of the vault to install into`, if it knows several | Type the number of `Orbit Test`. For an ordinary vault, no second question follows |
| A request to quit Obsidian | Quit it and press Enter, or type `q` to stop |
| `Install anyway? [y/N]`, if it finds the vault of a team | [Only a maintainer should say yes](update.md#moving-from-earlier-multi-plugin-setups) |

If Gatekeeper or SmartScreen blocks the launcher, leave the protection on. Check the source and the checksum once more, and copy the plugin by hand as described under [Manual installation](#manual-installation).

### Preview the changes or choose a path

A dry run checks the package and lists what would change, without writing to the vault. It also helps when the vault is missing from the list, because you name its folder yourself. Run the command for your system in the unpacked folder, with the path of your vault:

```sh
bash ./install.sh --vault "/path/to/Orbit Test" --dry-run
```

```powershell
.\install.ps1 -Vault "C:\Vaults\Orbit Test" -DryRun
```

If the path is right, run the command again without `--dry-run` or `-DryRun`.

`--offline` or `-Offline` names another folder that holds the files of the release. `--yes` or `-Yes` turns the questions off; if Obsidian knows several vaults, you then have to name one with `--vault` or `-Vault`. None of these skips the [check for earlier plugins and team vaults](update.md#moving-from-earlier-multi-plugin-setups).

## First launch

In a new vault, a window opens first and says where to find Orbit. **Take the first steps** opens the guide; **Start** opens the first place of Orbit, usually the chat with AlphainO. Your theme stays as it is. A small notice in the corner offers Orbit's own look: **Try it** shows it, and **Undo** takes it back. In a vault that still has earlier Orbit plugins, the window stays away.

<!-- markdownlint-disable MD033 -->
<!-- picture: first-window -->
<p align="center">
  <img src="./assets/readme/plate-first-window-en.png" alt="Orbit’s first window, on a computer at the left and on a phone at the right. It says that Orbit is ready and where to find it, and offers “Take the first steps” and “Start”." width="100%"><br>
  <em>On the first start in a new vault, this window says where to find Orbit.</em>
</p>
<!-- markdownlint-enable MD033 -->

To see whether everything works, open the command palette with `Cmd+P` on macOS or `Ctrl+P` on Windows and Linux and run **Open the board**. Create a task, restart Obsidian, and look whether it is still there. [Start with Orbit](guide/start.md) goes on from here with the tour and five things to try.

## Install on iPhone and iPad

Nobody has tried this version on a real iPhone or iPad yet. Install Orbit in a personal test vault on a computer first. Then copy the plugin by hand, or let Obsidian Sync carry it if your plan allows files of this size. A team space cannot be used this way, because it needs Git.

### Copy the plugin by hand

1. In Obsidian on the iPhone or iPad, create `Orbit Test` and store it in iCloud.
2. On a Mac with the same iCloud account, open `iCloud Drive/Obsidian/Orbit Test/` in Finder and press `Cmd+Shift+.` to show hidden folders. Copy the folder `.obsidian/plugins/orbit/` from the vault on the computer to the same place there.
3. Wait until `main.js`, `manifest.json` and `styles.css` have arrived on the device.

### Let Obsidian Sync carry the plugin

`main.js` has almost 9 MB. The Standard plan of Obsidian Sync leaves out files above 5 MB, so the plugin never arrives with it; the Plus plan carries files up to 200 MB ([Obsidian's list of plans](https://help.obsidian.md/sync/plans)).

1. Connect the vault on the computer to a separate remote vault for testing, and connect a new local vault on the iPhone or iPad to the same remote.
2. In “Settings → Sync” on both devices, turn on “Active community plugin list”, “Installed community plugins” and “Sync all other types”. The last one carries the tasks and comments of Orbit; it works with every plan, so turn it on too if you have copied the plugin by hand and Obsidian Sync carries the notes.
3. Wait until the sync is finished.

### Switch it on

Open the vault on the device, allow community plugins under “Settings → Community plugins”, refresh the list, and switch on Orbit in Obsidian.

## Manual installation

1. Check the plugin archive with the command from [Check the download](#check-the-download), using its own file name and its own entry in `SHA256SUMS`. Files you have [built yourself](#build-from-source) need no check.
2. In the test vault, open “Settings → Community plugins” and click the folder icon beside “Installed plugins”. This opens `.obsidian/plugins/`. Then quit Obsidian. If you look for the folder yourself, show hidden files first: `Cmd+Shift+.` in Finder, “View → Show → Hidden items” in File Explorer, `Ctrl+H` on Linux.
3. Unpack the archive and copy its folder `orbit` into `.obsidian/plugins/`. In the end, `main.js`, `manifest.json` and `styles.css` have to lie directly in `.obsidian/plugins/orbit/`, with no further folder between.
4. Open the vault again, allow community plugins, refresh “Installed plugins”, and switch on Orbit in Obsidian. What you see then is described under [First launch](#first-launch).

## Build from source

You need Git and Node.js `22.19.0` or later. The build makes the same three files as a release.

```sh
git clone --branch main --single-branch https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian.git
cd Orbit-in-Obsidian
npm ci --ignore-scripts
npm run build
```

The files are then in `Obsidian/orbit/dist/`. Create the folder `.obsidian/plugins/orbit/` in the test vault, copy them there, and go on with the last step of [Manual installation](#manual-installation). If you want to change the code, read [Contributing](../CONTRIBUTING.md).

## Afterwards

To pause Orbit, switch it off under “Settings → Community plugins”. [Update and migrate](update.md) explains how to update, go back or uninstall. If something doesn't work, look at [Troubleshooting](troubleshooting.md). The release notes say [on which systems this version was tried](release-notes/0.1.0-dev.24.md#verification-status).
