# Make Orbit fit you

English | [简体中文](settings.zh-CN.md)

Open Settings → Orbit in Obsidian to browse by topic. In a narrow desktop window, each page fills the settings pane. Use the back button to return to the list. If you don’t know the name of a setting, describe the problem in the search field.

## Say what is wrong, or find a setting

Open the command palette (Cmd+P on macOS, Ctrl+P on Windows or Linux), run **Find in settings** and type in **Find**. The same terms work in Obsidian’s settings search.

Try an English or Chinese name, pinyin, a former name or a few words about the problem. Small typos are fine. If a problem matches best, its likely cause and fix appear first. Results also include pages, features and available commands. You can change a setting right in the results.

## Change a setting

Read the explanation beside each switch, choice, number or text field. On narrow screens, look below it too. Changes save immediately; for text, leave the field to save. On a phone, **More** beside a model account lets you check it, replace its key, rename it or remove it.

Device settings stay here. Personal settings follow you when the vault syncs. Expand **Advanced settings** at the bottom for less common options. The arrow beside a changed, unlocked setting clears your change and restores the inherited value above it, or the built-in default if none is set. Locked settings can’t be changed here.

## Switch a feature off

In Features, turn off a module to stop it on this device without deleting notes or records. The notice lists any modules that stopped because they depend on it. Choose Undo there, or enable them later in Features, starting with the ones they need.

Built-in modules that Orbit requires stay on. Agents can switch ordinary modules on or off, but never permission, storage-guard, agent, model, tool, sign-in, context, mention, memory or log modules, or modules that depend on them. Only you can switch those in a window.

## Your name and your devices

Run **Open identity and devices**. Set **My name** for this device and exports (1 to 80 characters). Under **My devices** or **Agents here**, choose **Rename** for this device or a local agent (1 to 40 characters). Press Enter or click outside to save, Escape to cancel.

When asked about a device, compare the codes on both devices before choosing **It’s mine** or **Not mine**.

For a lost device, choose **Remove** (under **More** on compact rows), check the warning and confirm with **Remove device**. Removal is permanent and keeps what it wrote. After sync, check for devices still accepting it and remove it there too. This neither stops sync nor erases files on the lost device. Revoke access in your Obsidian account or on GitHub as well.

If Orbit asks who is using this device after local storage was cleared, you can read shared records while you decide. Drafts may already be missing. You can also start over from **Advanced settings** with **Start this device anew**.

Choose **Still me** to keep your drafts and device list, an earlier name to return to that author’s drafts, or **Somebody new** to leave earlier drafts with their author. Press **Start anew**. Compare the new code before trusting this device again.

## What opens at the start, and what stands around

In **General**, expand **Advanced settings** and find **Window**. Open **My startup views and notes** to add notes or views, choose a tab or sidebar for each, and use **More actions** to reorder, change or remove items. Save the list when you’re done.

Orbit opens the notes and views on your personal startup list each time, skipping missing or already open items. In a personal workspace, when another device closes Obsidian or has been idle for ten minutes, Orbit can offer its open tabs, excluding private folders. You decide whether to open them and can undo the change.

On a computer, **Default right sidebar tabs** lets you review what will change before resetting those tabs. **Undo** reverses the reset.

Select an Orbit page title to switch pages in the same tab or open settings. Views are below the title, search and tools on the right. Look under **More** for less common actions and anything that doesn’t fit.

On a computer, disabling a feature removes its ribbon and status bar icons. To hide just a status bar entry, go to General → **Advanced settings** → **Status bar items**. Phones have no status bar; use the page title menu. For the Files sidebar, see [Arrange the file list](panes.md).

## Language, look and text width

Under General, let Orbit follow Obsidian’s language or choose Simplified Chinese or English. Views, commands and dialogs update immediately. Open threads stay open and note text doesn’t change.

In General’s window look, choose Orbit’s own light and dark look (which follows Obsidian’s light/dark setting) or your own theme. You can also run **Use Orbit's own look** or **Go back to my own theme**. Switching back to your own theme restores the theme you had before. The **Workspace** row identifies who uses this vault from its files. On a computer, start setup there to share a personal vault with others.

Set **Default text width** to 700–1700 px on this device. With a note open, use the desktop status bar slider or run **Make text wider**, **Make text narrower** or **Reset text width**. A note’s `editor-width` property takes precedence.

## What usage data is sent

If your build includes usage data, **Send usage data** in Maintenance is off by default. Other builds have neither the switch nor a sender. An agent must ask before changing this setting.

When enabled, Orbit sends daily totals after each UTC day ends to the configured receiver: operation counts, error categories, Orbit version, operating system, workspace type, sync method and approximate note count. No note text, titles, paths or names are included.

Choose **Show** beside **See what was sent** to inspect messages sent in the last 30 days, pending days and today’s counts. Turning the switch off stops counting and sending immediately and clears unsent counts.
