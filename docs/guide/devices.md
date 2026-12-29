# Keep your computers in step

English | [简体中文](devices.zh-CN.md)

> [!CAUTION]
> An agent drafted this page. A person has not checked it yet.

For a personal vault, start with the device you write on. A phone or tablet can use Obsidian Sync. Computers can also use Git. If you keep the vault on just one device, you can leave both off.

## Choose what carries your vault

Choose one way to carry changes in both directions. If Obsidian Sync already does that, leave Git sync off. You can still [read earlier versions](versions.md#where-versions-come-from) from a Git repository on a computer.

## Set up Obsidian Sync

Connect each device to the same remote vault in Obsidian Sync. In Orbit's settings, open **Sync and backup** and check the Obsidian Sync status on each device.

If notes arrive but tasks and comments don't, check whether “Sync all other types” is on in Obsidian Sync. If Orbit offers to turn it on, you can do that here. Check excluded folders too. Wait for the first download to finish before you start editing on a new device.

## Let Git carry the vault

Use a computer with Git installed. The vault folder itself must be the root of a Git repository. Set your name and email in Git, connect the repository to a remote and push the branch once. On another computer, clone that repository with its history and open the copy as a vault.

On each computer, open Orbit's settings, choose **Sync and backup** and turn on **Git sync**. Don't have another plugin sync the same repository at the same time. Turning Git sync off does not turn on Obsidian Sync or turn off **Live backup with Git**. Check each status separately: a confirmed backup doesn't mean that incoming edits have arrived.

## See whether a change has arrived

Run **Show the state of sync** from the command palette. With Git, **Sync now** checks for changes in both directions. **Synced** means this computer has sent and received its changes, with no conflicts awaiting review. When a conflict remains, the settings show how many decisions are pending. To see whether the other computer has picked them up, check there too. With Obsidian Sync, look at Obsidian's own sync icon.

## What stays on this device

Orbit skips folders named `private`, `私有` or `私人` when syncing through Git. Obsidian Sync uses its own exclusions: exclude private folders there on every device. Excluding a folder won't erase copies already sent.

On the sync page, expand **Files that aren't in step** to see which files are waiting and which stay here. Each path has a reason.

## Pause, and work offline

When you're offline, keep writing. Git sync resumes when the connection returns. To leave it off longer, turn off **Git sync** on this computer. Turn it back on when you want to send and receive changes.

## When syncing stops

Read the reason on the sync page before trying again. If two copies of a file have changed, [choose which one to keep](two-versions.md#choose-between-two-versions).

If the question is about your own Git commits, **Keep my branch** leaves them on the current branch. **Follow again** saves them on a separate branch whose name starts with `orbit-kept-` and puts the current branch back in step with the server. This step doesn't change your working files.
