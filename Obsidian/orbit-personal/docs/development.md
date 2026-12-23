# Orbit in Obsidian Personal: development

English | [简体中文](development.zh-CN.md)

How Orbit in Obsidian Personal is changed, built, checked and released. The [README](../README.md) is the guide for the person who uses it, the [design](design.md) holds the rules of the product and its files, and the repository's [release workflow](../../../docs/releases.md) holds the rules for versions and publication.

You need Node.js 22.19 or newer. There are no npm dependencies, and the tests need no network.

## The source tree

| Part | Holds |
| --- | --- |
| `core/` | What several plugins share: the places of the store (`store-layout.js`), states and priorities of tasks (`constants.js`), the reader of the old task list (`personal-tasks.js`), the graph of tasks (`task-graph.js`), the states of choices and reviews (`choice-state.js`, `review-state.js`), the order of properties (`property-order.js`), notes that Obsidian's index does not know yet (`unread-notes.js`), safe Markdown (`safe-markdown.js`), and short ways into the shared core (`excerpt.js`, `reveal.js`) |
| `plugins/orbit-personal/src/` | The record service. `plugin.js` starts it and takes the requests; `store-start.js` and `store-pages.js` make the store; `settings-tab.js`, `guide.js`, `maintenance.js`, `ui.js` and `catalog.js` hold its interface |
| – tasks | `workspace.js` with `device-lines.js`, `checkbox-lines.js`, `history-store.js`, `board-layout.js` and `canvas.js` |
| – choices, reviews, reminders | `choice-service.js`, `review.js`, `reminders.js` |
| – archive and attachments | `lifecycle-service.js` |
| – properties | `property-plan.js`, `property-service.js`, `property-dialog.js`, `properties.js` |
| – comments | `comment-store.js`, `comment-service.js`, `comment-interface.js` |
| – history of a note | `history-source.js`, `history-git.js`, `history-sync.js`, `history-recovery.js`, `history-changes.js`, `history-cache.js` |
| `plugins/orbit-board/src/` | `plugin.js`, the lists and lanes (`tasks-panel.js`), the details and the tabs for choices, reviews and comments (`detail-pane.js`, `pane-form.js`), the whiteboard (`whiteboard-panel.js`), `view-options.js`, `ui.js`, `catalog.js` |
| `plugins/orbit-notify/src/` | `plugin.js`, the panel (`view.js`, `notify-sections.js`, `todos.js`), My activity (`activity-view.js`, `activity-rows.js`), the change log and the counting of words (`change-log.js`), the statistics (`stats-data.js`, `stats-own.js`, `stats-view.js`, `stats-widgets.js`), files of the device (`device-file.js`), `catalog.js`, and `native-notification.js`, which the build writes |
| `plugins/orbit-split-explorer/src/` | The adapter over `../orbit-core/split-explorer/`: `plugin.js`, `personal-suite.js`, `personal-reviews.js`, `personal-strings.js` |
| `plugins/orbit-diagrams/src/` | `plugin.js`, `heatmap.js`, `folder-map.js` |
| `plugins/orbit-pdf/src/` | `plugin.js`, `dialog.js`, `preview.js`, `print-document.js`, `cjk-text.js`, `catalog.js` |
| `plugins/orbit-projects/src/` | `plugin.js`, `view.js`, `github.js`, `auth.js`, `bindings.js`, `publish.js`, `publish-run.js`, `catalog.js` |
| `plugins/orbit-tweet-card/src/` | `plugin.js`, `links.js`, `fetch.js`, `policy.js`, `render.js`, `store.js` |
| `agent.mjs`, `install.mjs`, `build.mjs` | The bridge for agents, the installer, the build |
| `suite.json`, `package.json` | The version and its date; every plugin's `manifest.json` carries the same version |
| `test/`, `e2e/` | The tests, and the scenarios that run in Obsidian |
| `../orbit-core/` | What both editions share: runtime, storage, Markdown, the UI kit and its styles, statistics, comments, Split View's core, locales, the bundler |
| `../orbit-testkit/` | The parts that tests are made of |

A module that only one plugin uses lives in that plugin's `src/`. Modules reach each other with relative `require` calls.

`../orbit-core/` and `../orbit-testkit/` come from the branch `orbit-collab` and are never edited here. `npm run sync:core` takes them over. `node ../../scripts/sync-orbit-core.mjs --from orbit-collab --check` says whether they are the same.

## The build

`node build.mjs` bundles each plugin and writes `dist/<plugin id>/` with `main.js`, `manifest.json` and `styles.css`, and beside them `agent.mjs` and `suite.json`. `--out <folder>` writes to another folder. `dist/` is not committed. The bundler removes comments and escapes the text to ASCII, after it has proved that the program is unchanged.

The plain build also writes `plugins/orbit-notify/src/native-notification.js`, a copy of `Pi/pi-notify/shared/notification.js`.

The build stops when:

- a `require` names a file that does not exist, or a bundle does not parse;
- a manifest's `id` is not the name of its folder, or its `version` is not the one in `suite.json`;
- a stylesheet repeats a rule of the UI kit, or Orbit Diagrams or Orbit Cards carries the kit's stylesheet;
- a module names `child_process` that `PROCESS_MODULES` does not list;
- a bundle carries a module of `orbit-core/collab/` or `orbit-core/locales/collab/` that `SHARED_COLLAB_MODULES` does not list;
- a text of the interface holds a word that the [design](design.md#one-person) bans;
- `--check` or `--out` finds the notification copy out of date (run `node build.mjs`).

`node build.mjs --check` does all of this in memory and writes nothing.

## Tests

| Command | What it does |
| --- | --- |
| `npm run check` | Checks the syntax of every source file, then runs `node build.mjs --check` |
| `npm test` | Runs `npm run check`, then every `test/*.test.mjs` |
| `node --test test/pdf-*.test.mjs` | Runs a part of the tests |

- A test that needs more than one module loads the real plugin with the [test kit](../../orbit-testkit/README.md): a vault over a disk in memory, a clock that the test moves, windows with a DOM, and a stand-in for Obsidian that starts and stops plugins. The disk can fail at any write, and a second device can work on the same files.
- The helpers in `test/helpers/` put this together: `personal-host.mjs` starts the record service, `files-device.mjs` the record service with Split View, `cards.mjs` Orbit Cards, and `pdf-app.mjs` Orbit PDF.
- Some tests hold rules of the code: no comments, every name that a module takes from another one exists, every text has its Chinese, no bundle carries what it must not.
- A test of speed counts work, such as files read or characters scanned, and never measures time.
- A repair starts with a test that fails on the old code.

## Rules for a change

- Read the [design](design.md) first. It is the contract: one person, no names of people, no `@`, one folder for the store.
- Spell a path of the store only in `core/store-layout.js`, and add a new place to the [table in the design](design.md#places).
- A device writes only files that carry its own ID. A file that several devices write is read again before the change and replaced in one step. A note is changed through `orbit-core/storage/open-editor.js`, so that unsaved typing stays.
- A file that cannot be read is not an empty file. Keep what is known, say so, and read it again (`orbit-core/storage/store-retry.js`, `orbit-core/runtime/record-file.js`, `orbit-core/runtime/plugin-data.js`).
- Write a text of the interface as `t("English text")`, with the Chinese in `../orbit-core/locales/personal/` or in the plugin's `src/catalog.js`. Remove a text when its last use goes.
- A new request of agents goes into the table in the design and into the README.
- Write no comments. `node Obsidian/orbit-core/build/comments.mjs --fix Obsidian/orbit-personal`, run from the root of the repository, removes them.
- Update the documents in the same commit, in English and in Chinese, and the changelog under `## Unreleased`.

## End-to-end scenarios

A build is checked in an Obsidian of its own: its own home folder, profile and debugging port, and vaults made for the run. Never use a real vault.

```sh
ORBIT_E2E_PORT_BASE=9700 ORBIT_E2E_TMP=/private/tmp/orbit-e2e-personal node e2e/run.mjs history comments
```

| Variable | Meaning |
| --- | --- |
| `ORBIT_E2E_PORT_BASE` | The first of ten free ports; required |
| `ORBIT_E2E_TMP` | A folder outside every Git work tree and every vault; required |
| `ORBIT_PERSONAL_OLD` | The unpacked last release; required by `update` |
| `ORBIT_E2E_OBSIDIAN_APP` | Obsidian on macOS, if it is not `/Applications/Obsidian.app` |
| `ORBIT_E2E_OBSIDIAN_BIN` | The program of Obsidian on other systems |
| `ORBIT_E2E_HOST` | Another `host.mjs` than the one in `../orbit-collab-core/e2e/` |

Without a name, all scenarios run:

| Scenario | What it goes through |
| --- | --- |
| `history` | The history page with Git, File recovery and a stand-in for Obsidian Sync, and without any source |
| `comments` | Comments of agents, their rows in Orbit Notify, a rename, and two vaults that exchange their files |
| `comment-copy` | Copying a passage and a whole comment |
| `margin` | The margin, commenting on a selection and on a structure, the sidebar, archived and restored notes |
| `thread` | Replying, editing, deleting, resolving and reopening in the thread view |
| `follow` | A comment on a paragraph that was rewritten |
| `guide` | The guide in a new vault and in a vault that was updated |
| `properties` | The window for the properties of all notes, Undo, and the request of an agent |
| `pdf` | Orbit PDF: the look compared with the note, ranges, several notes, the window, a settings file that cannot be read |
| `update` | The update from the last release with everything it left behind, and a device that stays on that release |
| `journey-personal-full` | A task, a choice, a comment, an archive and reminders in one run |

- Each run builds the plugins, and writes `results/results.json`, screenshots and the logs of Obsidian into a new folder below `ORBIT_E2E_TMP`. `--keep` keeps the build as well.
- The scenarios install the six offline plugins. Orbit Projects and Orbit Cards have no scenario.
- The vaults keep deleted files in their own `.trash`, and start with the guide closed, except in `guide`.
- A window in the background may not be the active one for Obsidian. Make the main window active before you press keys in it.
- Obsidian loads plugins before the layout is ready only from the second start on.
- Orbit PDF depends on parts of Obsidian that are not public. Run `pdf` with every new version of Obsidian.
- After a run, check that every process of the test profile has ended.

## Releasing

Orbit in Obsidian Personal is released from the branch `orbit-personal`, through a pull request to `main`, with the tag `orbit-personal-v<version>`. The [release workflow](../../../docs/releases.md) describes the steps and checks.

1. Raise the last number of the version in the ten files that hold it: `package.json`, `suite.json` and the `manifest.json` of the eight plugins. Set the date in `suite.json`.
2. Write the same version into both READMEs: the current version, the name of the archive and the link to the release.
3. Date the section of the version in `CHANGELOG.md` and `CHANGELOG.zh-CN.md`.
4. Run `npm test`, the scenarios, and an update of a vault that the last release wrote.
5. After the merge, build the archive from the tagged commit:

```sh
node build.mjs
stage="$(mktemp -d)/orbit-personal-<version>"
mkdir -p "$stage" && cp -R dist install.mjs README.md README.zh-CN.md ../../LICENSE "$stage/"
(cd "$(dirname "$stage")" && zip -r -X "orbit-personal-<version>.zip" "orbit-personal-<version>")
```

The GitHub release carries this one archive: `install.mjs`, both READMEs, the license, and `dist/` with the eight plugins, `agent.mjs` and `suite.json`.
