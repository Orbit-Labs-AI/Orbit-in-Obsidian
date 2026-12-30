# Make Orbit fit you

English | [简体中文](settings.zh-CN.md)

Open Settings → Orbit in Obsidian to browse by topic. In a narrow desktop window, each page fills the settings pane. Use the back button to return to the list. If you don’t know the name of a setting, describe the problem in the search field.

## Say what is wrong, or find a setting

Open the command palette (Cmd+P on macOS, Ctrl+P on Windows and Linux), run **Find in settings** and type in **Find**. The same terms work in Obsidian’s settings search.

Try an English or Chinese name, pinyin, a former name or a few words about the problem. Small typos are fine. If a problem matches best, its likely cause and fix appear first. Results also include pages, features and available commands. You can change a setting right in the results.

## Change a setting

Each setting has a short explanation, with its switch, choice, number or text field beside it, or below it on a narrow screen. A change is saved immediately; text is saved when you leave the field. On a phone, **More** beside a model account lets you check it again, replace its key, rename it or remove it.

Device settings stay on this device. Personal settings follow you when the vault syncs. Less common options are under **Advanced settings** at the bottom of a page. To take back a change, press the arrow beside the setting. It returns to the next value that applies, or to the built-in default. Locked settings can’t be changed here.

## Switch a feature off

In Features, turn off a module to stop it on this device without deleting notes or records. The notice lists any modules that stopped because they depend on it. Choose Undo there, or enable them later in Features, starting with the ones they need.

Modules that Orbit itself needs stay on. Agents can switch ordinary modules, but not those for permissions, storage protection, agents, models, tools, sign-in, context, mentions, memory or logs, nor any module that depends on them. Only you can switch those, in a window.

## Your name and your devices

Run **Open identity and devices**. Set **My name**, which is used for this device and in exports. Under **My devices** or **Agents here**, choose **Rename** to name this device or a local agent. Press Enter or click outside to save, Escape to cancel.

When asked about a device, compare the codes on both devices before choosing **It’s mine** or **Not mine**.

If you lose a device, first revoke its access in your Obsidian account or on GitHub, because Orbit can neither stop its sync nor erase its files. Then choose **Remove** beside the device (under **More** on compact rows), check the warning and confirm with **Remove device**. Removal is permanent and keeps what the device wrote. After sync, look for other devices that still accept it and remove it there too.

After local storage has been cleared, Orbit may ask who is using this device. You can read shared records while you decide, but drafts may already be missing. You can also start over yourself: under **Advanced settings**, choose **Start this device anew**.

Choose **Still me** to keep your drafts and device list, an earlier name to return to that author’s drafts, or **Somebody new** to leave earlier drafts with their author. Press **Start anew**. Compare the new code before trusting this device again.

## What opens at the start, and what stands around

In **General**, expand **Advanced settings** and find **Window**. Choose **Edit list** beside **My startup views and notes**. Add notes or views. When selecting notes, choose **Done** to add them to the list. Choose a tab or sidebar for each item. Use **More actions** to reorder, replace or remove an item, then save the list.

Orbit opens the notes and views on your personal startup list each time, skipping missing or already open items. In a personal workspace, when another device closes Obsidian or has been idle for ten minutes, Orbit can offer its open tabs, excluding private folders. You decide whether to open them and can undo the change.

On a computer, choose **Review reset** beside **Default right sidebar tabs** to see what would change. To proceed, choose **Reset tabs**. You can reverse the change with **Undo**.

Select an Orbit page title to switch pages in the same tab or open settings. Views are below the title, search and tools on the right. Look under **More** for less common actions and anything that doesn’t fit.

On a computer, disabling a feature removes its ribbon and status bar icons. To hide just a status bar entry, go to General → **Advanced settings** → **Status bar items**. Phones have no status bar; use the page title menu. For the Files sidebar, see [Arrange the file list](panes.md).

## Language, look and text width

Under General, let Orbit follow Obsidian’s language or choose Simplified Chinese or English. Views, commands and dialogs update immediately. Open threads stay open and note text doesn’t change.

In General’s window look, choose Orbit’s own look, which follows Obsidian’s light or dark setting, or your own theme. The commands **Use Orbit's own look** and **Go back to my own theme** do the same. Going back restores the theme you had before.

The **Workspace** row shows who uses this vault, which Orbit reads from its files. To share a personal vault with others, start there on a computer.

Set **Default text width** to 700–1700 px on this device. With a note open, use the desktop status bar slider or run **Make text wider**, **Make text narrower** or **Reset text width**. A note’s `editor-width` property takes precedence.

## What usage data is sent

If your build includes usage data, **Send usage data** in Maintenance is off by default. Other builds have neither the switch nor a sender. An agent must ask before changing this setting.

When enabled, Orbit sends daily totals after each UTC day ends to the configured receiver: operation counts, error categories, Orbit version, operating system, workspace type, sync method and approximate note count. No note text, titles, paths or names are included.

Choose **Show** beside **See what was sent** to inspect messages sent in the last 30 days, pending days and today’s counts. Turning the switch off stops counting and sending immediately and clears unsent counts.
