# Troubleshooting

English | [简体中文](troubleshooting.zh-CN.md)

Each section below starts with what you see in Obsidian or Orbit, followed by the check and fix. For settings questions, you can also open Find in settings (<kbd>Cmd</kbd>+<kbd>P</kbd> on macOS, <kbd>Ctrl</kbd>+<kbd>P</kbd> on Windows and Linux) and describe the problem in your own words (`config.complaints`).

## Orbit does not appear in Community plugins

- Check the folder depth: confirm `<vault>/.obsidian/plugins/orbit/manifest.json` exists directly inside `orbit/`, not inside an extra nested folder such as `orbit/orbit/`.
- Make sure the `orbit` folder contains `main.js`, `manifest.json`, and `styles.css`. Compare their SHA-256 checksums with the values for your download. See [Install Orbit in Obsidian](install.md#what-you-need).
- Show hidden folders: on macOS Finder press <kbd>Cmd</kbd>+<kbd>Shift</kbd>+<kbd>.</kbd>; on Windows File Explorer turn on View → Show → Hidden items; on Linux press <kbd>Ctrl</kbd>+<kbd>H</kbd>.
- Reload the list: click the circular reload button beside Installed plugins in Settings → Community plugins, and make sure Restricted mode is off.

## Orbit stays disabled or shows no commands

- Legacy plugins are enabled: if any recognized legacy plugin (such as `orbit-board`, `orbit-sync`, or `orbit-personal`) is enabled in `.obsidian/community-plugins.json`, `orbit` deliberately stays asleep without starting views, commands, or writers. See [Update and migrate](update.md#moving-from-earlier-multi-plugin-setups).
- Obsidian version is too old: Orbit requires Obsidian `1.15.0` or newer.

## A dialog asks whether to reuse a previous device

- If you copied or moved a test vault, Orbit may ask Use previous device and briefly block a new task dialog.
- On a fresh test vault, answer the prompt once or stop if you are testing on a mobile device that should not claim another device's identity. Once answered, the prompt does not reappear.

## Asking `@AlphainO` fails or shows a vague message

- For a hosted model, open Settings → Orbit in Obsidian → Agents and check the account and key. **Check again** cannot show the remaining balance. Check your balance with the provider.
- If you use your own model server, check the address and whether it requires a key. Choose a model and [review who receives your text](guide/models.md) before sending.
- Check the monthly estimated cost limit for hosted models. Requests that could exceed it are blocked before sending.

## Replacing note text with an AlphainO answer asks to compare first

- If the original text changed after you asked AlphainO, Orbit refuses to overwrite it silently.
- Click Compare and replace (“核对后替换”), review what will be removed and inserted, and confirm Replace current text (“替换现在的文字”). You can also undo an inserted answer without deleting your question.

## The PDF preview shows US Letter instead of A4

- Orbit defaults to A4, but a saved paper size may differ. Select A4 in the [export window](guide/export.md) and check the preview.

## Notes sync, but tasks or comments do not appear on another device

- Obsidian Sync (personal vaults only): on both devices open Settings → Sync and turn on Sync all other types. Without it, Orbit's records inside `Orbit-Ob/` do not synchronize.
- Oversized files: check Settings → Orbit in Obsidian → Sync for files named as oversized or blocked.
- Conflicts: look for conflict cards in Orbit or conflict copies saved beside binary and canvas files.
- Git sync: Team spaces require Git on desktop, and Git backup also runs on desktop only. Phones and tablets do not run Git and rely on Obsidian Sync for personal vaults.

## Lower-right notices stack up and cover a dialog title

- Dismiss the notices or wait for them to clear before choosing a dialog action.

## Dialogs or buttons are hidden on a phone or tablet

- Close the right sidebar before opening a task. Check [Tested build](release-notes/0.1.0-dev.24.md#verification-status) for mobile device coverage.

## You cannot edit a posted comment

- If you cannot change the original, [reply in the same thread](guide/comment.md) with the correction so that readers can follow the discussion.

## Avoid bulk changes to notes in the preview

- Forcing Obsidian to quit while the preview is writing changes to many notes can cause data loss. Do not run bulk reorganizations on important notes.

## Store health or capacity warning appears in Maintenance

- Open Settings → Orbit in Obsidian → Maintenance to view `store.state` diagnostics: unreadable quarantined records (`aside`), waiting causal gaps (`missing`), carrier-blocked files (`held`), and active log usage.
- Active log capacity warns at 75% of the 5 MiB default limit while still letting you close decisions and resolve threads.
- Do not edit or delete files inside `Orbit-Ob/` by hand.

## Reporting a problem

Include your operating system, Obsidian version, Orbit version (from `manifest.json` in the installed plugin folder), the exact name of the file you downloaded, the steps to reproduce the problem, and whether the vault is personal or shared. Never include API keys, passwords, or private notes. See [CONTRIBUTING.md](../CONTRIBUTING.md) for issue guidelines.
