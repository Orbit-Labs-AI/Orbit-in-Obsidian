# Update and migrate Orbit in Obsidian

English | [简体中文](update.zh-CN.md)

These steps are for disposable test vaults only. If you are moving from the former multi-plugin setup, read [Moving from earlier multi-plugin setups](#moving-from-earlier-multi-plugin-setups) before running anything.

> [!CAUTION]
> Pause sync and quit Obsidian on every test device. Copy the entire test vault, including `.obsidian/`, to a separate location outside sync. Keep the previous package. A vault copy does not include device-local drafts and keys. Save any drafts you need separately.

## Update the single plugin

1. [Verify and unpack](install.md#what-you-need) the new `orbit-installer.zip` in a fresh folder. Do not mix files from different releases. To inspect the plan first, follow the [dry-run instructions](install.md#preview-the-changes-or-choose-a-path).
2. Double-click `Install-Orbit.command` on macOS or `Install-Orbit.cmd` on Windows. On Linux, run `bash ./install.sh` in the extracted folder. Confirm the existing test vault by path or enter its number. The installer replaces `main.js`, `manifest.json` and `styles.css` in `.obsidian/plugins/orbit/`, enables `orbit` and keeps `data.json`.
3. Reopen the vault. Check the version in “Settings → Community plugins”, then open the board and compare tasks, comments and settings with the backup. Check each device before resuming sync.

For a [manual installation or source build](install.md#manual-installation), replace only those three files while Obsidian is closed. Keep the plugin folder and `data.json`. Before importing records, check the [known issues](release-notes/0.1.0-dev.24.md#known-issues-and-what-is-not-ready-yet) for this build.

### What happens to records

The installer leaves `Orbit/` and `Orbit-Ob/` alone. When the new plugin starts, a one-time migration on each device copies only recognized Orbit records from `Orbit/` into `Orbit-Ob/`. It keeps the originals as backups. Never rename the entire folder: unrelated notes in `Orbit/` stay where they are.

If a destination differs, Orbit keeps both versions. Compare the two paths in the notice before sharing. If a record is unreadable, restore a readable copy and reload Orbit. If private files were deferred, check that Git and shared sync exclude both `Orbit/private/` and `Orbit-Ob/private/`, then reload Orbit on a computer to retry.

## Moving from earlier multi-plugin setups

The new `orbit` plugin replaces the former Team and Personal plugin sets. Installing it does not convert all historical data or switch your sync service. Keep real vaults on their current setup until the release notes confirm support for your migration.

1. To rehearse the switch, use an isolated test vault with synthetic records. Keep plugin lists local and disconnect it from shared remotes. Record which plugins are enabled before changing them.
2. Keep the old Orbit plugins enabled, including `orbit-sync` if present, and run the installer as above: it installs and enables `orbit` without changing the old plugins, their folders, their `data.json` or their place in `community-plugins.json`. Open Obsidian and click **Orbit is asleep. Check the switch** in the status bar (on a phone, open the lasting notice); if the team shares its plugin list through Orbit Sync, the installer leaves that shared list unchanged and says so, so stop sharing the active plugin list (or let a maintainer roll Orbit out) before enabling Orbit.
3. If the installer identifies a team vault, it stops even on a dry run. Only a maintainer should repeat the dry run with `--team-vault` or `-TeamVault` and keep that flag for installation. Team spaces require Git. Obsidian Sync is for personal vaults only.
4. Once Orbit is running, use **Review legacy plugins** in the command palette if available. Choose **Check only**, review the counts, then choose **Import records** only if you want to proceed. Inspect **Needs review** for unreadable or conflicting records. Import leaves source files intact and does not follow later edits by old plugins. If these controls are missing, stop rather than moving files by hand.

### Older builds

The former Team plugin set has releases from `0.1.0-dev.20` to `0.1.0-dev.23` (ten plugins), and the former Personal plugin set up to `0.0.12` (eight plugins); the unified plugin replaces both. Several downloads carry the version `0.1.0-dev.24`. Check the archive against the `SHA256SUMS` on its release page, and see [Tested build](release-notes/0.1.0-dev.24.md#verification-status) for what was actually tried.

### Legacy plugins recognized by Orbit

The unified plugin recognizes these former plugin IDs (`Obsidian/orbit/src/modules/transfer/plugins.ts`):

| Former setup | Plugin IDs |
| --- | --- |
| Former Team setup (`orbit-collab`) | `orbit-identity`, `orbit-board`, `orbit-decisions`, `orbit-comments`, `orbit-notify`, `orbit-sync`, `orbit-projects`, `orbit-tweet-card`, `orbit-split-explorer`, `orbit-diagrams` |
| Former Personal setup (`orbit-personal`) | `orbit-personal`, `orbit-board`, `orbit-notify`, `orbit-split-explorer`, `orbit-diagrams`, `orbit-pdf`, plus optional `orbit-projects` and `orbit-tweet-card` |
| Retired earlier IDs | `orbit-service`, `orbit-core-service` |

## Roll back or uninstall

If installation fails, keep Obsidian closed. The installer attempts to restore the files it changed. If it reports incomplete recovery, keep the backup directory named in the error. Its temporary backup is not a permanent copy of the vault.

To undo a completed upgrade, keep the updated vault separate and restore the pre-upgrade copy with its matching plugins. For a multi-plugin setup, use the original enabled plugin list from that copy. Do not start old plugins against newer records. The installer does not turn old plugins back on.

To install an older single-plugin build, use that build’s verified offline package on a compatible test copy. Add `--downgrade` or `-Downgrade` to its dry run, check the versions, then remove only `--dry-run` or `-DryRun` to proceed. This permits replacing newer program files; it cannot reverse a data migration.

To uninstall, quit Obsidian and run the appropriate command from the extracted installer folder with your test vault path:

```sh
bash ./install.sh --vault "/path/to/Orbit Test" --uninstall --dry-run
```

```powershell
.\install.ps1 -Vault "C:\Vaults\Orbit Test" -Uninstall -DryRun
```

Check the removal list. Remove only `--dry-run` or `-DryRun` and repeat to delete the three program files and remove `orbit` from `.obsidian/community-plugins.json`. Settings in `data.json`, Markdown notes, `Orbit/` and `Orbit-Ob/` remain. The installer refuses to uninstall from a detected team vault, even with `--team-vault` or `-TeamVault`. Ask a maintainer to manage the plugins there.

## Related pages

- [Install Orbit in Obsidian](install.md) — fresh test-vault setup and checksums.
- [Troubleshooting](troubleshooting.md) — if Orbit stays asleep beside old plugins.
- [Archived guides for former plugins](guide/earlier.md) — historical reference kept while old plugin code remains in the repository.
