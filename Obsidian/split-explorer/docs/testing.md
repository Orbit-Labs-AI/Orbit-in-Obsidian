# Orbit Split View test record

Verification for 0.0.4 and 0.0.3, followed by historical checks for 0.0.2 and 0.0.1. Automated tests run with `npm test`; host checks use an isolated Obsidian instance and synthetic vault, never the user's profile or notes. The [development record](development.md) explains the decisions behind the behaviour tested here.

## Unreleased verification — 2026-11-22: Feature 16 (0.1.0-dev.12)

- **Offline:** `npm test` 238 passed, 0 failed in each of the three full runs of the round's verification (Node.js 26, macOS); the round added tests in `test/sync-renames.test.mjs` for renames beside a pull, a pull whose end never comes and a failed pull, and `test/explorer-core.test.mjs` checks that folding and the pane rules write no pane size (`setDimension`, `requestSaveLayout`).
- **Suite:** `node Obsidian/orbit-collab-core/test/run-suites.mjs` ran the suite's rule, budget and leak checks over Split View's bundle in the same runs.
- **Not checked:** nothing ran in Obsidian or in the isolated e2e harness in this round, so the fold, the hidden divider, the pane creation on a new device and the language switch are not verified on screen.

## Unreleased verification — 2026-11-09: three panes and newest first

- **Offline:** `npm test` 105 passed, 0 failed, 0 skipped (Node.js 26.12.1, macOS). No tests were added; `settings.test.mjs` expects `layout: "panes"`, the new `newestFirst` key and that a saved `switch` becomes `panes`.
- **Throwaway script outside the repository:** `newestFirst` on mixed siblings (folders before files kept, dated names in descending order in their own slots, equal dates in their order, undated names unmoved) and `dateKey` for `YYYY-MM`, `YYYYMMDD`, `YYYY-MM-DD-…` and a bare year.
- **Read, not run:** Obsidian 1.15.0's `app.js` for the explorer's sort, collapse-all, auto-reveal and new-item methods that the pane row calls.
- **Not checked:** anything in Obsidian; the lead session runs the host check.

## Unreleased verification — 2026-11-09: Orbit Split View, switch views, record and audit views

- **Offline:** `npm test` 105 passed, 0 failed, 0 skipped (Node.js 26.12.1, macOS). No tests were added. `settings.test.mjs` now expects the new keys `layout`, `switcher` and `memberRoot` and their validation; `history.test.mjs` expects the new name in the description of an entry from a newer version.
- **Throwaway script outside the repository:** kinds from `record:`/`audit:` lines with `!` and inheritance; `visible` per mode, including a folder that holds both an ordinary note and records; `parseSwitcher` with groups, comments, `lucide-` prefixes and bad icon names; `kindRulesFor` adding and removing an `audit:` line; `renameInRules` moving `audit:` lines; and the 6384a96 build (before records) placing nothing by `record:` or `audit:` lines.
- **Read, not run:** Obsidian 1.15.0's `app.js` (from `obsidian-1.15.0.asar`) for `FileExplorerView.sort`, `vChildren.setChildren`, `NavHeader.addNavButton` and where the nav header sits, which the switcher and the folder-as-root listing rely on.
- **Not checked:** anything in Obsidian (the lead session runs one isolated check); Obsidian 1.14; Orbit Sync's team layout with an Agent leaf on a member device; the member folders with real bindings.

## Unreleased verification — 2026-11-09: records (folding UI, replaced the same day)

- **Offline:** `npm test` 105 passed, 0 failed, 0 skipped (Node.js 26.12.1, macOS). No tests were added (the suite adds tests only on the maintainer's request); one existing persistence test exposed that `onRename` ran on a plugin built without the records state, which `renameOpenRecords` now tolerates.
- **Throwaway script outside the repository** on a synthetic vault shaped like the team vault: record lines never change a section; `isRecord` follows lines, folders and `record: !`; folders that hold only records fold away and a folder with one unfolded note does not; counts, `outermostFolded`, `explainRecord`; record lines follow renames (`renameInRules`, `laterNames`); `recordRulesForFold` adds, removes, writes a header into a new file, writes a device line when a device pattern overrides and saves on the device when asked; a `fold` entry is actionable and described.
- **One isolated Obsidian 1.15.0 host** (own HOME, `--user-data-dir`, `--use-mock-keychain`, window at opacity 0, synthetic vault, CDP): the Human list left out `迭代记录`, `change log`, `Agent完成日志` and `/知识库/Daily`; folder rows showed 2, 3 and 2 with the clock icon. A real mouse click on a number listed the records after the folder's items, marked and below the dashed line, kept the folder open and stored the folder in local storage; a second folder level of records listed everything. The header button showed and folded all records; opening a record from a link unfolded nothing and highlighted nothing, while **Reveal file in navigation** listed its folder's records and focused it. The filter box listed a matching folded record and folded it again when cleared. Folding a note wrote `record: /…` (number 3 → 4), `undoLast` removed it; a folder rename moved `record: /知识库/Daily` with it. Menu entries for a folder, a record and two notes; **Check an item** names the record line. Light and dark themes checked by screenshot. No page errors. The host exited and its port closed.
- **Not checked:** Obsidian 1.14; native context menus (the menu builder was called directly); keyboard navigation over folded folders; vaults with thousands of records.

## Unreleased verification — 2026-10-23

Drops into folders and the archive, undo of moves, and the suite adaptation.

- `npm test` in `Obsidian/split-explorer`: **105 passed, 0 failed, 0 skipped**, Node.js on macOS, on 2026-10-23; this includes `node --check main.js`. Assertions changed only for the new `archive` setting in the settings shape (`settings.test.mjs`).
- A throwaway script (not in the repository) drove the plugin against an in-memory vault with renames, folder creation and removal: a cross-section drop into a folder and its undo and redo; a drop on the Agent list's empty area (root, `workspace: agent`, no `项目` folder in Agent) and its undo; a folder drop whose rule line follows and is dropped where the new folder already places it, and its exact undo; a taken folder name left in place and a taken file name numbered; an archive drop that reuses and merges archived folders, suffixes a clash with the date, removes the emptied folder and is undone exactly; an archive drop that creates only missing folders, whose undo removes only those; a source folder kept while it holds a file Obsidian does not list; an undo refused without changes when the old place is taken; an undo that follows a later rename of the target folder; a human note archived from its menu losing its property, restored by undo; a restore across two drops; and `onExternalSettingsChange` applying once and doing nothing the second time. All 13 checks passed. This is not a host check.
- One isolated host check: Obsidian 1.14.4 on macOS, its own HOME and user-data directory, mock keychain, debug port 9345, a synthetic vault with only Split Explorer; driven with synthetic drag events and Obsidian's drag state through CDP, then quit and checked gone with the port closed. **7 of 7 passed:** Obsidian's own highlight on the Agent folder row while a note from Human hovers it; the drop moves the note into that folder, in Agent, with no `项目` folder appearing in Agent; Undo moves it back; dropping `项目/App` on `Archive` merges into the existing `Archive/项目/App`, names the clash `b (归档 2026-10-23).md` and removes the emptied folder; Undo restores the tree exactly; a drop on the Agent label (through the drag manager, highlighted) changes only the section; no console errors.
- Follow-up on 2026-10-23 (same-list drops keep the list's section, a folder dropped on its own row changes section, rule lines follow moves and merges and are pruned inside `/Archive`): `npm test` again 105 passed, 0 failed; the throwaway script grew to 17 checks, all passed, including exact undo of the rule changes. No new host check.
- Review fix on 2026-10-23: archive targets now reuse the real spelling of existing folders. The reviewer's case (`Archive/projects/Orbit` existing, archiving `Projects/Orbit`) plans every move into `Archive/projects/Orbit/…` with no missing parent under a case-sensitive lookup; `npm test` 105 passed, 0 failed; the scratch script still passes 17 of 17.
- **Not verified:** real mouse dragging and the auto-expand after a hover; the Undo notice (it did not show in the host check's DOM query, and its construction was changed to plain DOM afterwards); the settings page with Orbit Identity and Orbit Sync running; Windows; and real Git sync of the new history entries.

## 0.0.4 verification — 2026-10-22

Hidden items by default and the settings layout. The checks below were first run on 2026-10-20 and the automated ones repeated for the release on 2026-10-22.

- `npm test` in `Obsidian/split-explorer`: **105 passed, 0 failed, 0 skipped**, Node.js 26.12.0 on macOS, on 2026-10-20 and again on the 0.0.4 release candidate on 2026-10-22; this includes `node --check main.js`. Assertions changed only where the intended behaviour changed: the settings shape and defaults (`showHidden`, `hiddenSection`), a nested hidden file example (`.claude/.env` instead of `.DS_Store`, which is now protected) and Hidden choices that now always write a `!` line.
- `git diff --check -- Obsidian/split-explorer`: passed.
- Release checks on 2026-10-22: `bash -n Obsidian/split-explorer/install.sh` passed; `node --test scripts/release-policy.test.mjs` **31 passed, 0 failed, 0 skipped**; [release PR #63](https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/63) records committed-candidate validation against `origin/main`.
- Throwaway scripts, not added to the repository, exercised the visibility rules, protected paths, `!node_modules` inside a dot folder, the default section with and without a show line, the root-folder choices, the **Check an item** reasons and, with a stand-in adapter, the pass that adds and removes hidden items when a `!` line is added or removed; they also rendered the settings tab against minimal DOM and `Setting` stand-ins in English and Chinese without errors. This is not a host check: it does not show the real layout, styles or themes.
- **Not verified:** the settings page and default-on hidden items inside Obsidian, light and dark themes, vaults with large hidden folders (startup time, memory, file-watcher load), real Git sync, and other Obsidian versions.

## 0.0.3 verification — 2026-10-19

- `npm --prefix Obsidian/split-explorer test`: **105 passed, 0 failed, 0 skipped**, Node.js 26.12.0 on macOS. This includes `node --check main.js`.
- `bash -n Obsidian/split-explorer/install.sh`: passed.
- `node --test scripts/release-policy.test.mjs`: **31 passed, 0 failed, 0 skipped** after incorporating the newer released repository baseline (25 passed on the earlier baseline). [Release PR #59](https://github.com/Orbit-Labs-AI/Orbit-Tools/pull/59) records committed-candidate validation against `origin/main`.
- `git diff --check`: passed. Bilingual language links, local documentation targets/anchors and shell examples were checked.
- Editor diagnostics: no syntax errors; the available diagnostic provider was tree-sitter, **not a type checker**.

### New automated coverage

| File | Additional coverage |
| --- | --- |
| `hidden.test.mjs` | Allowlist names/paths and exclusions; nested hidden boundaries; case-insensitive protected paths and custom configuration paths; invalid paths; adapter indexing, missing-file fallback, and hiding during an in-flight index |
| `history.test.mjs` | Payload/version validation; exact property-value and property-name checks; ordered rule reversal and ambiguous conflicts; undo/redo; snapshot observation coverage and explicit absence; renames; same-time numeric sequence ordering; cyclic descriptions |
| `persistence.test.mjs` | Full plugin operations with an in-memory adapter: reload and undo, two-device journal exchange and remote undo, failed rule/settings/journal writes, overlapping note/folder operations, initial snapshots, omitted unavailable metadata, stale rule/hidden-item drafts and restore previews, failed-predecessor settings queues and fresh retries, actual front-matter pre-write values, renames after property removal, interrupted journal tails, unreadable history, history-off guards, idempotent Git attributes, and timer-only Git notification |
| `rules.test.mjs` | Shared moves and device overrides, sharing rules, conflict markers including diff3 ancestor exclusion, and retained source line numbers |
| `settings.test.mjs` | New defaults and validation, prototype-related property names, English/Chinese parity, and draft baselines surviving redraws |

The two-device test copies synthetic persisted files between adapters; it does not perform a real Git pull or test Obsidian Git's network operations.

### Release-review regressions

A read-only AI review identified three additional edge cases. The parent reproduced all three with synthetic tests before fixing them: unavailable metadata recorded as property absence, a queued settings snapshot persisting a failed move's rule removal, and a hidden-items draft overwriting a newer visibility choice. All three regressions pass in the 105-test suite. The reviewer could inspect source but could not run Git or tests in its harness; this is not a human approval or an independent executed-test result.

### Current host checks

Obsidian **1.14.4** on macOS, default theme, a fresh temporary vault, separate home/user-data directories and mock keychain. Only Split Explorer was installed in that instance. Tests used its API plus Playwright-driven settings buttons; screenshots confirmed the rules editor layout. The final 0.0.3 source was copied into this synthetic vault and reloaded after the release-review fixes. Hidden-note opening, unavailable-metadata omission, stale hidden-list rejection, a saved split, move/undo, settings rendering, reload persistence and unload cleanup all passed again. The browser was detached and the separate instance stopped afterward.

| Check | Result |
| --- | --- |
| Plugin enables, the two sections open, and the hidden-adapter capability check succeeds | Pass |
| `.claude` shown in Agent, `.github` in Human; their contents are indexed; a hidden Markdown note opens in the editor | Pass |
| Unsupported JSON appears with the native Detect all file extensions setting enabled | Pass |
| Wildcard visibility still excludes `.git`, `.obsidian` and `.split-explorer-history` | Pass |
| A note move writes its property; Undo removes it and restores the synthetic note body | Pass |
| Saving a split includes explicit nulls; Restore opens a confirmation and restores the note after clicking Restore | Pass |
| A rules draft survives an incoming disk update; Save refuses the stale draft; Discard reloads pulled rules; a fresh Save writes the rules | Pass |
| Final-build reload reads existing history and rules; snapshot, move, undo and draft discard work | Pass |
| Disabling removes indexed hidden items, closes the hidden note, and leaves their files and history on disk | Pass |

**Still unverified for this change:** actual Obsidian Git automatic commit/pull/push, real multi-machine sync, current Chinese host rendering, current Iconic/Templater/theme interoperability, real mouse dragging, other operating systems and other Obsidian versions. The earlier session's Git-plugin/clone observations are historical evidence, not a pass for this implementation. Functional host tests did not use the live vault. Release installation/readback is separate from those tests; no paid model calls were made for verification.

## Automated

`npm test` runs `node --check main.js` and the tests in `test/` with Node.js's built-in runner. They load `main.js` the way Obsidian does, with Obsidian replaced by stubs, and build small stub vaults of files and folders.

| File | Covers |
| --- | --- |
| `rules.test.mjs` | Name and path patterns, `*`, `**` and `?`, folder-only patterns, `!` and last-match-wins, comments and blank lines, case, literal regular expression characters and Chinese names, skipping a path's own lines, the lines a move adds or removes, renames of literal paths, moves against the vault's rules, renames inside a rules file (comments, blank lines, spaces and line endings kept), reading a rules file |
| `classify.test.mjs` | Human by default; properties, rules and folders at the nearest level; a property beating a rule for the same note; only notes reading the property; which folders each section lists; empty folders and folders holding only hidden files; pending moves and cache invalidation; which section a reveal goes to; property keys and values |
| `settings.test.mjs` | Defaults, invalid and unknown values, trimmed rule lines, defaults not shared, English and Chinese strings with the same keys, the language following Obsidian |
| `wrap.test.mjs` | Wrapping and restoring prototype and instance methods, and uninstalling under another plugin's wrapper |
| `release.test.mjs` | `manifest.json` and `package.json` agree, the version stays below 1.0.0, both changelogs describe it, the plugin ID |

Result on 2026-10-17 for 0.0.2: 36 passed, 0 failed (Node.js 26.8.2 on macOS). For 0.0.1: 32 passed.

## Manual, in Obsidian (0.0.2)

The same separate Obsidian 1.14.4 instance and test vault as for 0.0.1, described below. `.split-explorer` was written from the shell, outside Obsidian, as a Git pull would write it.

| Check | Result |
| --- | --- |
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
| --- | --- |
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
