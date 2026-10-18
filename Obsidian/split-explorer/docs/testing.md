# Split Explorer test record

What was tested for the current release, 0.0.2, and how. Automated tests run with `npm test`; the behaviour inside Obsidian was checked live in a separate test instance, described below. The [development record](development.md) explains the decisions behind the behaviour tested here.

## Automated

`npm test` runs `node --check main.js` and the tests in `test/` with Node.js's built-in runner. They load `main.js` the way Obsidian does, with Obsidian replaced by stubs, and build small stub vaults of files and folders.

| File | Covers |
|---|---|
| `rules.test.mjs` | Name and path patterns, `*`, `**` and `?`, folder-only patterns, `!` and last-match-wins, comments and blank lines, case, literal regular expression characters and Chinese names, skipping a path's own lines, the lines a move adds or removes, renames of literal paths, moves against the vault's rules, renames inside a rules file (comments, blank lines, spaces and line endings kept), reading a rules file |
| `classify.test.mjs` | Human by default; properties, rules and folders at the nearest level; a property beating a rule for the same note; only notes reading the property; which folders each section lists; empty folders and folders holding only hidden files; pending moves and cache invalidation; which section a reveal goes to; property keys and values |
| `settings.test.mjs` | Defaults, invalid and unknown values, trimmed rule lines, defaults not shared, English and Chinese strings with the same keys, the language following Obsidian |
| `wrap.test.mjs` | Wrapping and restoring prototype and instance methods, and uninstalling under another plugin's wrapper |
| `release.test.mjs` | `manifest.json` and `package.json` agree, the version stays below 1.0.0, both changelogs describe it, the plugin ID |

Result on 2026-10-17 for 0.0.2: 36 passed, 0 failed (Node.js 26.8.2 on macOS). For 0.0.1: 32 passed.

## Manual, in Obsidian (0.0.2)

The same separate Obsidian 1.14.4 instance and test vault as for 0.0.1, described below. `.split-explorer` was written from the shell, outside Obsidian, as a Git pull would write it.

| Check | Result |
|---|---|
| A `.split-explorer` created outside Obsidian is read within a second through the `raw` event. Its `/00-System` line sends the folder's scripts to Agent and its `!/00-System/Templates` line keeps the templates in Human, so `00-System` shows in both sections | Pass |
| The device's rules still apply after the vault's | Pass |
| Moving `00-System` to Human writes `!/00-System` to the device's rules and leaves the file unchanged; moving it back removes that line and the vault's rule applies again | Pass |
| Renaming `00-System` in Obsidian rewrites both of its lines in the file and keeps the comment and the blank line; the renamed folder keeps its sections; renaming it back restores the file | Pass |
| Editing the settings box writes the file; deleting the file outside Obsidian drops its rules; an empty box creates no file; a file created again outside Obsidian applies again | Pass |
| After reloading Obsidian, the file is read before the first sort | Pass |
| The settings page shows the vault's rules box with the file's text, above the device's box | Pass |

## Manual, in Obsidian (0.0.1)

Obsidian 1.14.4 (installer 1.14.4) on macOS with the Things theme. The test vault copied the top-level folder names of a personal vault, with Iconic 1.1.10 and its icon settings, notes marked by property (one with the key and value capitalised, `Workspace: Agent`), `AGENTS.md` at the root and in a project folder, an empty folder, an unsupported `.py` file and an image. Templater 2.25.1 was added for its check.

To keep the maintainer's running Obsidian and its vault list untouched, the test used a separate Obsidian instance with its own user data directory and home directory and `--use-mock-keychain`, driven through the Chrome DevTools Protocol: JavaScript evaluated in the vault window, and screenshots. (A first attempt to open the test vault in the running Obsidian with an `obsidian://open?path=` URL failed: for a folder Obsidian does not know, it shows a synchronous "Vault not found" error box that blocks its main process, and with it the CLI, until dismissed. Without `--use-mock-keychain` the separate instance waits on a macOS keychain prompt.)

| Check | Result |
|---|---|
| First run: the Agent section opens below Files, with 65% of the sidebar for Files and 35% for Agent | Pass |
| The position setting moves an open Agent section above Files and back below, keeping the folders it had expanded | Pass, after the fix described in the development record |
| Agent lists the two notes marked by property and both `AGENTS.md` files, with the folders that lead to them; Human lists everything else, including the empty folder; the `.py` file stays hidden as before | Pass |
| Plugin off: Files lists all 33 items, both labels go, and the Agent tab shows "Plugin no longer active". Plugin on again: the split returns | Pass |
| A folder moved to Agent gets a rule line and takes its notes along | Pass |
| A note moved to Agent gets `workspace: agent`; moved back, its file is byte for byte what it was | Pass |
| A note in an Agent folder moved to Human gets `workspace: human` and the folder then appears in both sections; moved back, the property is removed | Pass |
| Renaming the folder in Obsidian rewrites its rule line | Pass |
| An image moved to Agent and back adds and removes its rule line; `data.json` holds the rules | Pass |
| Menu items: one item offers the other section; a mixed selection offers both with counts, singular for one | Pass |
| A note dropped on the Agent label moves to Agent | Pass |
| A folder dragged from the Human list onto a row of the Agent list changes section without moving on disk, and the Agent section is highlighted while the folder hovers over it | Pass |
| A note dragged from the Agent list onto the empty part of the Human list loses its property and moves to Human | Pass |
| A dragged selection of a folder and a note moves to the other section together | Pass |
| A drag within one list, and a drag that starts outside both lists, are left to Obsidian; ending a drag clears the highlight | Pass |
| **New note** in the Agent section: the note gets the property, is listed only in Agent and opens in the editor | Pass |
| **New folder** in the Agent section: the folder gets a rule line and its inline rename starts in the Agent section; renaming it keeps it there | Pass |
| With auto-reveal on in both sections: a Human file is highlighted only in Human and the Agent section expands nothing; an Agent file is highlighted only in Agent and Human expands nothing | Pass, after the fix described in the development record |
| **Reveal file in navigation** opens the Agent section for an Agent file and Files for a Human file | Pass |
| The move commands are offered only when they apply | Pass |
| Closing the Agent tab turns the split off: Files lists all 35 items and the menus offer no moves. **Show Agent section** reopens it above Files | Pass |
| An empty Agent section shows its hint | Pass |
| After reloading Obsidian: the layout, the filtering, the labels and the Iconic icons return, and each section keeps its own expanded folders | Pass |
| Templater folder template on a note created from the Agent section: the template's front matter and body are applied and `workspace: agent` is kept; a note created without the plugin gets the same template | Pass |
| The explorer's own filter box inside the Agent section | Pass |
| A note with invalid YAML front matter: left unchanged, a notice explains why, and it stays in Human | Pass |
| Obsidian in Chinese: menu items, commands and the settings page use the Chinese strings | Pass |
| The settings page in English and Chinese, including the full-width rules box | Pass |
| After adding the position setting and dragging between lists: moving folders and notes, renames, creating from Agent, highlighting, reveals and Iconic icons checked again | Pass |
| 5,141 items (5,000 notes added, every tenth marked for Agent): sorting both sections takes 3.4 ms with warm caches and 5.9 ms after re-classifying everything, against 2.2 ms for Files alone without the plugin | Measured |

## Not verified

- A second device receiving `.split-explorer` through Git: the arrival of a pulled file was simulated by writing it outside Obsidian.

- Dragging with a real mouse: dragging between the lists and onto a label was driven with synthetic drag events and Obsidian's drag state, and the highlight was checked through the DOM. Dragging within a list uses Obsidian's own code.
- Mobile (the plugin is desktop-only), Windows and Linux, Obsidian versions other than 1.14.4, themes other than the default and Things, and explorer plugins other than Iconic.
- Syncing `data.json` between devices with Obsidian Sync.
