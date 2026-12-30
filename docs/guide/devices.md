# Keep your computers in step

English | [简体中文](devices.zh-CN.md)

For a personal vault, start with the device you write on. A phone or tablet can use Obsidian Sync. Computers can also use Git. If you keep the vault on just one device, you can leave both off.

## Choose what carries your vault

Choose one way to carry changes in both directions. If Obsidian Sync already does that, leave Git sync off. On a computer, you can still turn on **Live backup with Git** beside Obsidian Sync to save copies to a Git repository without bringing remote edits back into the vault, and [read earlier versions](versions.md#where-versions-come-from) from Git history.

## Set up Obsidian Sync

Connect each device to the same remote vault in Obsidian Sync. In Orbit's settings, open **Sync and backup** and check the Obsidian Sync status on each device.

Orbit checks two Obsidian Sync settings and offers to turn them on with your consent: **Turn on “Sync all other types”** (so tasks and comments arrive with your notes) and **Save a separate copy on conflict** (so Obsidian Sync saves a separate conflict copy instead of auto-merging). Check excluded folders too. Wait for the first download to finish before you start editing on a new device.

## Let Git carry the vault

1. Use a computer with Git installed. The vault folder itself must be the root of a Git repository.
2. Set your name and email in Git, connect the repository to a remote and push the branch once.
3. On another computer, clone that repository with its history and open the copy as a vault. On Windows, add `--config core.autocrlf=false` to `git clone`.
4. On each computer, open Orbit's settings, choose **Sync and backup** and turn on **Git sync**. Don't have another plugin sync the same repository at the same time.

If the folder is already cloned on Windows, close Obsidian, make sure `git status` lists no modified file, then run `git config --local core.autocrlf false` and `git checkout -- .` (see also [When a change is held back](trouble.md#when-a-change-is-held-back)).

Turning Git sync off does not turn on Obsidian Sync or turn off **Live backup with Git**. Check each status separately: a confirmed backup doesn't mean that incoming edits have arrived.

## See whether a change has arrived

Run **Show the state of sync** from the command palette. With Git, **Sync now** checks for changes in both directions. **Synced** means this computer has sent and received its changes, with no conflicts awaiting review. When a conflict remains, the settings show how many decisions are pending. To see whether the other computer has picked them up, check there too. With Obsidian Sync, look at Obsidian's own sync icon.

## What stays on this device

When syncing through Git, Orbit skips folders named `private`, `私有` or `私人`, as well as `Orbit-Ob/private` (and legacy `Orbit/private`). Git sync also skips hidden files and folders starting with `.`, Git-ignored files, files larger than 50 MB, and files converted by Git LFS or Git filters. Obsidian Sync uses its own exclusions: exclude private folders there on every device. Excluding a folder won't erase copies already sent.

On the sync page, expand the count of files waiting or the count of files kept only on this device. Each list gives the path and the reason. A count appears only when that list has files.

## Pause, and work offline

When you're offline, keep writing. Git sync resumes when the connection returns. On the sync page, you can pause Git sync temporarily with **Pause sync** (**Pause for an hour** or **Pause until I resume**) and restart with **Resume sync**; Orbit reminds you if it stays paused for more than a day. To turn Git sync off completely on this computer, turn off **Git sync** and turn it back on when you want to sync again.

## When syncing stops

Read the reason on the sync page before trying again. If two copies of a file have changed, [choose which one to keep](two-versions.md#choose-between-two-versions).

If the question is about your own Git commits, **Keep my branch** leaves them on the current branch. **Follow again** saves them on a separate branch whose name starts with `orbit-kept-` and puts the current branch back in step with the server. This step doesn't change your working files.
