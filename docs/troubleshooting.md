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

- The preview can show misleading provider errors. A message to try again later may mean your balance is too low. If the agent says it cannot continue, the key may be invalid or the model unavailable.
- Open Settings → Orbit in Obsidian → Agent and click Check again (“再检查一次”). It distinguishes offline, invalid key, and permission errors, though it cannot show remaining account balance.
- Verify these four items on the Agent page: an API key is connected (subscription logins are not supported), a model is selected, a paying account is chosen, and consent (“同意发送”) is granted.
- Check the monthly estimated cost limit (`20` USD by default); requests that could exceed it are blocked before sending.

## Replacing note text with an AlphainO answer asks to compare first

- If the original text changed after you asked AlphainO, Orbit refuses to overwrite it silently.
- Click Compare and replace (“核对后替换”), review what will be removed and inserted, and confirm Replace current text (“替换现在的文字”). You can also undo an inserted answer without deleting your question.
- In this preview, inserting an answer below the question has been tested. Replacing text in place has not.

## PDF export defaults to US Letter instead of A4

- On systems set to English, the preview defaults to US Letter. Choose A4 in the export dialog before exporting. This default has been fixed on `next`.
- Chinese font selection for PDF and Word exports on Windows and Linux has not yet been verified.

## Notes sync, but tasks or comments do not appear on another device

- Obsidian Sync (personal vaults only): on both devices open Settings → Sync and turn on Sync all other types. Without it, Orbit's records inside `Orbit-Ob/` do not synchronize.
- Oversized files: check Settings → Orbit in Obsidian → Sync for files named as oversized or blocked.
- Conflicts: look for conflict cards in Orbit or conflict copies saved beside binary and canvas files.
- Git sync: Team spaces require Git on desktop, and Git backup also runs on desktop only. Phones and tablets do not run Git and rely on Obsidian Sync for personal vaults.

## Lower-right notices stack up and cover a dialog title

- In the preview, several quick actions can stack notifications in the lower-right corner and cover dialog titles. Dismiss the notifications or wait for them to clear. This is fixed on `next`.

## Dialogs or buttons are hidden on a phone or tablet

- On Android (emulator-observed; physical hardware untested; active Android work is currently deferred), the status bar and Obsidian's floating bars can overlap the top or bottom of dialogs, and task dialogs opened from the right sidebar can mount behind the sidebar panel.
- On a phone, close the right sidebar before opening a task, and note that real iPhone and iPad hardware testing is still incomplete.

## You cannot edit a posted comment

- The preview does not support editing posted comments. Delete the comment and write a new one.

## Avoid bulk changes to notes in the preview

- Forcing Obsidian to quit while the preview is writing changes to many notes can cause data loss. Do not run bulk reorganizations on important notes.

## Store health or capacity warning appears in Maintenance

- Open Settings → Orbit in Obsidian → Maintenance to view `store.state` diagnostics: unreadable quarantined records (`aside`), waiting causal gaps (`missing`), carrier-blocked files (`held`), and active log usage.
- Active log capacity warns at 75% of the 5 MiB default limit while still letting you close decisions and resolve threads.
- Do not edit or delete files inside `Orbit-Ob/` by hand.

## Reporting a problem

Include your operating system, Obsidian version, Orbit version (from `manifest.json` in the installed plugin folder), preview archive name, the steps to reproduce the problem, and whether the vault is personal or shared. Never include API keys, passwords, or private notes. See [CONTRIBUTING.md](../CONTRIBUTING.md) for issue guidelines.
