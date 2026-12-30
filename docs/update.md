# Update and migrate Orbit in Obsidian

English | [简体中文](update.zh-CN.md)

Look under “Settings → Community plugins” to see what the vault has now:

- Orbit in Obsidian is there: [update it](#update-the-single-plugin).
- Several Orbit plugins from before are there, for example Orbit Board: [move to the single plugin](#moving-from-earlier-multi-plugin-setups).
- You want an older build back, or no Orbit at all: [roll back or uninstall](#roll-back-or-uninstall).

> [!CAUTION]
> It is not proven yet that this development build takes over an existing vault without a loss. Work in a test vault or on a complete copy of your vault, and leave the vault with your real notes as it is.

Only removing the old Personal plugins? See [Remove the old Personal plugins without losing your notes](remove-personal.md).

## Before you begin

Pause sync and quit Obsidian on every device that uses the vault. Copy the whole vault, including `.obsidian/`, to a place that isn't synced, and keep the installer of the version you have now. The copy lacks what Orbit keeps on each device outside the vault, such as drafts, keys and [private work in a shared vault](privacy.md#what-is-stored-where). Save a draft that you still need as a note.

## Update the single plugin

1. [Check and unpack](install.md#check-the-download) the new `orbit-installer.zip` in a new folder. Don't mix files of different releases. A [dry run](install.md#preview-the-changes-or-choose-a-path) shows beforehand what will change.
2. Double-click `Install-Orbit.command` on macOS or `Install-Orbit.cmd` on Windows, or run `bash ./install.sh` on Linux, and choose the vault. The installer replaces `main.js`, `manifest.json` and `styles.css` in `.obsidian/plugins/orbit/` and keeps your settings in `data.json`.
3. Open the vault, check the version under “Settings → Community plugins”, and compare tasks, comments and settings with the copy. Do this on every device before you switch sync on again.

Without the installer, replace the same three files by hand while Obsidian is closed, and keep the folder and `data.json`. Several downloads carry the version `0.1.0-dev.24`; only the checksum tells them apart.

## Moving from earlier multi-plugin setups

The plugin `orbit` replaces the ten Team plugins (`0.1.0-dev.20` to `0.1.0-dev.23`) and the eight Personal plugins (up to `0.0.12`). As long as one of them is on, Orbit sleeps, so that old and new plugins never write at the same time. The old plugins, their settings and their records stay as they are, and you can go back to them. The switch is made on a computer; a phone or tablet cannot change the list of plugins.

> [!WARNING]
> The steps below are for a vault that only you use. A team that used `0.1.0-dev.23` cannot switch in place, even if you delete its maintainer list: Git keeps it in the history. Stay on that version with a backup, or keep the old Git repository as an archive, copy only the notes you want to share into a new Git repository and install Orbit afresh on each computer.

If the installer finds the vault of a team, it asks `Install anyway? [y/N]`, also on a dry run, and goes on only if you answer `y` or `yes`. With `--yes` or `-Yes` it cannot ask and stops, unless `--team-vault` or `-TeamVault` is given as well. Only a maintainer should say yes or use this option, and not in the vault of a team that worked with `0.1.0-dev.23`.

1. Disconnect the copy of the vault from shared remotes, and write down which plugins are on. Each computer needs a list of plugins of its own: in Obsidian Sync, turn off “Active community plugin list”. As long as the list is shared, Orbit does not switch.
2. Leave the old plugins on and run the installer as for an update. It adds `orbit` and changes nothing in the old plugins. If the vault shares `.obsidian/community-plugins.json` through Git, the installer leaves this list alone and says so; stop sharing it first, and then switch on `orbit`.
3. Open the vault and click **Orbit is asleep. Check the switch** in the status bar. The window **Switch Orbit plugins** says what is still missing. When nothing is missing, press **Switch and reload**. The old plugins and Obsidian Git are then off on this computer, and Orbit starts.
4. If Git carried the vault before, turn on **Git sync** under **Sync and backup** on each computer. It is off after the switch, so nothing is sent or fetched until then.
5. Run **Review legacy plugins** from the command palette and choose **Check only**. Look through **Needs review**, then press **Import records** and, for drafts that were never sent, **Import old drafts on this device**. Orbit does not follow what an old plugin writes after that.

Old decisions and their votes are not taken over; their files stay where they are and can still be read. The release notes list [what else needs your attention](release-notes/0.1.0-dev.24.md#coming-from-dev23-or-personal-0012), and [Come from an earlier Orbit](guide/earlier.md) explains what comes along and what each message means.

### What happens to records

The installer does not touch `Orbit/` or `Orbit-Ob/`. When Orbit starts for the first time on a device, it copies what it recognizes as its own records from `Orbit/` to `Orbit-Ob/` and leaves the originals as a backup. This happens once; what could not be read is tried again at the next start. Notes of yours in `Orbit/` stay where they are, so don't rename the folder.

If a file with other content already lies at the new place, Orbit keeps both and names the two paths; compare them before you share the vault. If a record can't be read, put back a readable copy and reload Orbit. If private files were left behind, make sure that Git and shared sync leave out both `Orbit/private/` and `Orbit-Ob/private/`, and reload Orbit on a computer.

### Legacy plugins recognized by Orbit

| Former setup | Plugin IDs |
| --- | --- |
| Team (`orbit-collab`) | `orbit-identity`, `orbit-board`, `orbit-decisions`, `orbit-comments`, `orbit-notify`, `orbit-sync`, `orbit-projects`, `orbit-tweet-card`, `orbit-split-explorer`, `orbit-diagrams` |
| Personal (`orbit-personal`) | `orbit-personal`, `orbit-board`, `orbit-notify`, `orbit-split-explorer`, `orbit-diagrams`, `orbit-pdf`, and optionally `orbit-projects` and `orbit-tweet-card` |
| Retired before | `orbit-service`, `orbit-core-service` |

## Roll back or uninstall

### When the installation fails

Keep Obsidian closed. The installer tries to put back the files it has changed. If it says that this was not complete, keep the backup folder named in the message; it holds only those files and does not replace your copy of the vault.

### Go back to an earlier state

Keep the updated vault aside and open the copy from before the update, with the plugins that belong to it. After a move from several plugins, switch on the ones you have written down. Don't let old plugins work on the newer records.

For an older build of the single plugin, use the installer of that build on a copy of the vault that fits it, and add `--downgrade` or `-Downgrade` to the dry run. Check the versions, then run it again without `--dry-run` or `-DryRun`. This replaces the program only; records that have been converted stay converted.

### Uninstall

Quit Obsidian and run the command for your system in the unpacked installer folder, with the path of your vault:

```sh
bash ./install.sh --vault "/path/to/Orbit Test" --uninstall --dry-run
```

```powershell
.\install.ps1 -Vault "C:\Vaults\Orbit Test" -Uninstall -DryRun
```

Check the list, then run it again without `--dry-run` or `-DryRun`. It deletes the three program files and takes `orbit` out of `.obsidian/community-plugins.json`. Your notes, the settings in `data.json`, `Orbit/` and `Orbit-Ob/` stay. In the vault of a team the installer refuses to uninstall, even with `--team-vault` or `-TeamVault`; ask a maintainer.

### Delete keys and records too

Uninstalling leaves the API keys in Obsidian's secret storage, and the device identity and private work that Orbit keeps outside the vault. To delete these as well:

1. Before you uninstall, open **Agents** → **Model and accounts** in Orbit's settings, press **Remove** on every account and confirm. If a key can't be deleted, press **Try removing again** until the account is gone. Then press **Disconnect** on the page **GitHub**, and for every program under **Agents** → **Advanced settings** → **Other programs**. If you used a key elsewhere too, revoke it on the website of the provider.
2. If you signed in to a subscription with Pi, open **Other agent programs** in the same place and run the logout command that is shown there in a terminal. It belongs to the profile in use; for another one, press **Select and check** first. The sign-ins lie in your home folder, in folders whose names begin with `.orbit-pi-`. After signing out you can delete these folders.
3. After uninstalling, delete `.obsidian/plugins/orbit/` with the settings, and `Orbit-Ob/` if you don't need the tasks, comments and decisions any more. If the vault was only for testing, delete it as a whole.
4. Device identity, drafts and private work outside the vault lie in the database `orbit:profile` (IndexedDB) of Obsidian. Deleting it removes them for every vault that you open with this Obsidian.
