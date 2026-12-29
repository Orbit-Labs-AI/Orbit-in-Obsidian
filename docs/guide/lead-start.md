# Set up a team space

English | [简体中文](lead-start.zh-CN.md)

This page covers what a maintainer sets up when sharing a vault with a team. For entering an existing team vault and confirming devices, see [Join a team](join.md) and [Your name and your devices](settings.md#your-name-and-your-devices).

## Choose how the vault is shared

Team spaces require Git. Obsidian Sync is for personal vaults only. If Obsidian Sync is still connected to that vault, disconnect it in Obsidian's settings first or Git sync stays blocked. Use a computer for a team space: phones and tablets cannot run Git.

On each computer, open Orbit in Obsidian's settings, go to **Sync and backup** and turn on **Keep the vault in step through Git**. Orbit keeps its records in `Orbit-Ob/` (with local private paths under `Orbit-Ob/private/`). Before the first upload, [choose which folders stay private](lead-rules.md#protect-files-and-the-top-folders).
