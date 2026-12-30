# Remove the old Personal plugins without losing your notes

English | [简体中文](remove-personal.zh-CN.md)

> [!WARNING]
> Want to keep your tasks, comments or decisions in the new plugin? Follow [Update and migrate](update.md#moving-from-earlier-multi-plugin-setups) on a copy first. The old `Orbit/` folder holds records, not just a cache. Removing it before migration can leave the new plugin with nothing to import.

This guide is for an old Personal vault. Check for Orbit in Obsidian Personal or the folder `.obsidian/plugins/orbit-personal/`. If the vault was shared by a team, stop: several plugin names overlap. The single plugin uses `.obsidian/plugins/orbit/` and `Orbit-Ob/`. Leave both alone.

## Back up the vault first

1. Save your notes. If you use sync, let every device finish. Pause sync and close the vault on the other devices. A removal can spread to other devices, and an old device can put files back.
2. Quit Obsidian. Copy the entire vault, including the hidden `.obsidian/` folder and `.split-explorer` file if present, to a location outside all synced folders. Verify the copy contains your notes, attachments and `Orbit/` records before continuing.

## Uninstall the plugins

Open the personal vault. Under “Settings → Community plugins”, turn off each installed plugin below and uninstall it. Leave unrelated plugins enabled. The last two entries are optional and may be absent.

| Plugin | Folder in `.obsidian/plugins/` |
| --- | --- |
| Orbit in Obsidian Personal | `orbit-personal` |
| Orbit Board | `orbit-board` |
| Orbit Notify | `orbit-notify` |
| Orbit Split View | `orbit-split-explorer` |
| Orbit Diagrams | `orbit-diagrams` |
| Orbit PDF | `orbit-pdf` |
| Orbit Projects (optional) | `orbit-projects` |
| Orbit Cards (optional) | `orbit-tweet-card` |

Quit Obsidian. If any folder listed above remains, move just that folder to your backup. Do not delete the whole plugins folder or `.obsidian/community-plugins.json`. To remove only the software, stop here. The records can stay.

## For a clean start

1. Inspect `Orbit/` at the vault root. The old plugin uses `store.json` and `data/`. Look for notes you wrote, exported canvases and older task pages such as `Orbit/任务.md`. Keep anything you still use and check links to it. If you cannot tell what belongs to the plugin, leave the folder in place.
2. Once the backup is verified, move the remaining old `Orbit/` folder and the old Split View rules file `.split-explorer` out of the vault. Do not remove note properties, links, decision blocks or attachments just because Orbit created them.
3. Reopen the vault. Check that the old plugins are gone and that you can open a note and an attachment. Close any leftover panel for an unavailable plugin. Check the other devices before resuming sync. Keep your backup until you have checked them all.

If something is missing, pause sync again. Open a separate, offline copy of the backup and recover the missing files. Do not overwrite newer notes or run the old and new plugins together.
