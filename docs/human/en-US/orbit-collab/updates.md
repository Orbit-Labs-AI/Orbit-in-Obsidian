---
added: 2026-12-23
---

# When a new version arrives

English | [简体中文](../../zh-CN/orbit-collab/updates.md)

> [!CAUTION]
> An agent wrote this guide from the source code. No person has reviewed it yet.

In a team you install nothing. A maintainer puts the new version of Orbit into the vault, and it comes to your computer with the [sync](sync.md). You only restart Obsidian once.

## What you do

1. Go on working until the [inbox](notifications.md) says **{name} released {title}**. The new version is on your computer then.
2. Send or save what you are writing in Orbit, for example a comment.
3. Quit Obsidian and open it again.

If Obsidian was closed when the version came out, the version arrives soon after the next start. Restart once more when the inbox names it.

## What you see before the restart

- When you pause for 5 seconds, the plugins start again with the new version, one after the other. The panes of Orbit may go for a moment and come back. Your notes stay open, with everything you have written.
- The plugins wait while a dialog is open or a comment is not sent. The plugin in front of you, such as the Board, waits until you go to another tab.
- Orbit Sync comes last, so it waits for all others. If you archive, delete or restore a page before that, you may read **Nothing was changed: this needs the new Orbit Sync, and its update has not finished. Restart Obsidian to finish it, then try again.**
- The inbox may show the to-do **Update to {item}**, and the status bar **Orbit · Needs attention**. Both are gone after the restart.

## Whether it worked

Click the time of the last sync in the status bar. If none of these lines stands under **Team settings**, all of Orbit is new.

| You read | What to do |
| --- | --- |
| **Reloading {plugins} when you pause.**, **Updated {plugins} load at the next pause or when Obsidian restarts.** | Restart Obsidian |
| **{path} was changed by @{login}, who does not maintain the team settings; the maintainers' version was put back.**, **{path} was changed by @{login} and has no version from the maintainers; this device keeps it as it is and neither applies nor shares it.** | If the file lies in `.obsidian/plugins/`, the old version has refused the new file. Restart once more. If the line comes back, tell a maintainer |
| **{plugin} could not load its update; its previous build runs until the next update arrives.**, **The files of {plugin} differ from the build that the team's plugin list names; this device keeps the build it ran until the two agree.** | Go on working, and tell a maintainer |
