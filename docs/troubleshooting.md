# Troubleshooting

English | [简体中文](troubleshooting.zh-CN.md)

Each section below starts with what you see in Obsidian or Orbit, followed by the check and fix. For settings questions, you can also open Find in settings (<kbd>Cmd</kbd>+<kbd>P</kbd> on macOS, <kbd>Ctrl</kbd>+<kbd>P</kbd> on Windows and Linux) and describe the problem in your own words (`config.complaints`).

## Orbit does not appear in Community plugins

- Check the folder depth: confirm `<vault>/.obsidian/plugins/orbit/manifest.json` exists directly inside `orbit/`, not inside an extra nested folder such as `orbit/orbit/`.
- Check all three files: the `orbit` folder must contain `main.js`, `manifest.json`, and `styles.css`. Compare SHA-256 checksums against [Install Orbit in Obsidian](install.md#what-you-need).
- Show hidden folders: on macOS Finder press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd>; on Windows File Explorer turn on View → Show → Hidden items; on Linux press <kbd>Ctrl</kbd>+<kbd>H</kbd>.
- Reload the list: click the circular reload button beside Installed plugins in Settings → Community plugins, and make sure Restricted mode is off.

## Orbit stays disabled or shows no commands

- Legacy plugins are enabled: if any recognized legacy plugin (such as `orbit-board`, `orbit-sync`, or `orbit-personal`) is enabled in `.obsidian/community-plugins.json`, `orbit` deliberately stays asleep without starting views, commands, or writers. See [Update and migrate](update.md#moving-from-earlier-multi-plugin-setups).
- Obsidian version is too old: Orbit requires Obsidian `1.15.0` or newer.

## A dialog asks whether to reuse a previous device

- If you copied or moved a test vault, Orbit may ask Use previous device and briefly block a new task dialog.
- On a fresh test vault, answer the prompt once or stop if you are testing on a mobile device that should not claim another device's identity. Once answered, the prompt does not reappear.

## Asking `@AlphainO` fails or shows a vague message

- In preview `b845c33c1`, provider error messages are still rough: low balance may say you can ask later, and an invalid key or unavailable model may say the agent cannot continue.
- Open Settings → Orbit in Obsidian → Agent and click Check again (“再检查一次”). It distinguishes offline, invalid key, and permission errors, though it cannot show remaining account balance.
- Verify these four items on the Agent page: an API key is connected (subscription logins are not supported), a model is selected, a paying account is chosen, and consent (“同意发送”) is granted.
- Check the monthly estimated cost limit (`20` USD by default); requests that could exceed it are blocked before sending.

## Replacing note text with an AlphainO answer asks to compare first

- If the original text changed after you asked AlphainO, Orbit refuses to overwrite it silently.
- Click Compare and replace (“核对后替换”), review what will be removed and inserted, and confirm Replace current text (“替换现在的文字”). You can also undo an inserted answer without deleting your question.
- Note: in preview `b845c33c1`, inserting answers below the question was walked; replacing text in place was not yet walked in that package.

## PDF export defaults to US Letter instead of A4

- In preview `b845c33c1` (fixed on `next`), PDF export defaulted to US Letter on systems whose OS language is English. Change the paper size to A4 in the export dialog before exporting.
- Chinese font selection for PDF and Word exports on Windows and Linux has not yet been verified.

## Notes sync, but tasks or comments do not appear on another device

- Obsidian Sync (personal vaults only): on both devices open Settings → Sync and turn on Sync all other types. Without it, Orbit's records inside `Orbit/` do not synchronize.
- Oversized files: check Settings → Orbit in Obsidian → Sync for files named as oversized or blocked.
- Conflicts: look for conflict cards in Orbit or conflict copies saved beside binary and canvas files.
- Git sync: Team spaces require Git on desktop, and Git backup also runs on desktop only. Phones and tablets do not run Git and rely on Obsidian Sync for personal vaults.

## Lower-right notices stack up and cover a dialog title

- In preview `b845c33c1` (fixed on `next`), rapid consecutive actions can stack toast notices in the lower-right corner and overlap dialog titles. Dismiss or wait a moment for notices to clear.

## Dialogs or buttons are hidden on a phone or tablet

- On Android (emulator-observed; physical hardware untested; active Android work is currently deferred), the status bar and Obsidian's floating bars can overlap the top or bottom of dialogs, and task dialogs opened from the right sidebar can mount behind the sidebar panel.
- On a phone, close the right sidebar before opening a task, and note that real iPhone and iPad hardware testing is still incomplete.

## You cannot edit a posted comment

- In preview `b845c33c1`, posted comments cannot be edited in place. Delete the comment and write a new one.

## Avoid bulk note organization in preview `b845c33c1`

- Forcing Obsidian to quit mid-write during large bulk note reorganizations can lose a note in preview `b845c33c1`. Do not run bulk reorganizations on important notes; fixes are in progress.

## Store health or capacity warning appears in Maintenance

- Open Settings → Orbit in Obsidian → Maintenance to view `store.state` diagnostics: unreadable quarantined records (`aside`), waiting causal gaps (`missing`), carrier-blocked files (`held`), and active log usage.
- Active log capacity warns at 75% of the 5 MiB default limit while still letting you close decisions and resolve threads.
- Do not edit or delete files inside `Orbit/` by hand.

## Reporting a problem

Include your operating system, Obsidian version, Orbit package ID (package `b845c33c1`, version from `Obsidian/orbit/manifest.json`), exact steps to reproduce, and whether the vault is solo or shared. Never include API keys, passwords, or private notes. See [CONTRIBUTING.md](../CONTRIBUTING.md) for issue guidelines.
