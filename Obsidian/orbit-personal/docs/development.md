# Orbit Personal: development

How Orbit Personal is built, changed, checked and released. The user guide is the [README](../README.md); [design.md](design.md) holds what the product is and the rules its code follows; the repository's [release workflow](../../../docs/releases.md) holds the version and publication rules.

## The source tree

Since 0.0.6, Orbit Personal, Orbit Collab and standalone local offline mode share one single-source implementation in `../orbit-core/` for runtime capabilities, UI kit/widgets/charts/windowed lists, the statistics dashboard (`stats/stats-view.js`, `stats/stats-widgets.js`, `stats/stats.js`), the task-graph DAG engine (`tasks/task-graph.js`), the Split Explorer core and stylesheet (`split-explorer/*.js`, `styles/split-explorer.css`), locales and deterministic bundling. Do not duplicate or shadow those modules inside `core/` or `plugins/*/src/`; keep shared feature and performance upgrades in `Obsidian/orbit-core/` and sync `Obsidian/orbit-core/` across release branches with `npm run sync:core` (`node ../../scripts/sync-orbit-core.mjs --from orbit-collab`).

| Part | Holds |
| --- | --- |
| `../orbit-core/` | Single-source shared foundation across `collab`, `personal` and `standalone` modes: capabilities, UI kit/widgets/charts, Markdown/frontmatter, statistics engine and dashboard (`stats/`), task DAG (`tasks/task-graph.js`), Split Explorer core (`split-explorer/`), shared styles (`styles/`), i18n/locales and deterministic bundler (`build/`) |
| `core/` | Personal-only modules: the store's places (`store-layout.js`), Personal constants (`constants.js`), the note/task-list scanner (`personal-tasks.js`), review states (`reviews.js`), safe Markdown (`safe-markdown.js`), `pdf-i18n.js`, and thin adapter `task-graph.js` |
| `plugins/orbit-personal/` | The record service: `src/plugin.js` and its modules (the task model in `workspace.js`, `reminders.js`, `review.js`, the move from 0.0.1 in `migrate.js`), `manifest.json`, `styles.css` |
| `plugins/orbit-board/` | Orbit Board (`src/plugin.js`, `tasks-panel.js`, `whiteboard-panel.js`, `reviews-panel.js`, modals and options) |
| `plugins/orbit-notify/` | Orbit Notify: `src/change-log.js` (activity log), `src/change-stats.js` (per-day word/change collector), `src/stats-data.js` (`buildStats` and `notify.stats`), `src/stats-own.js` (Personal's dashboard model), and 1-line re-exports `src/{stats-view,stats-widgets}.js` pointing to `orbit-core/stats/` |
| `plugins/orbit-split-explorer/` | Orbit Split View: thin Personal adapter (`src/{plugin,personal-suite,personal-reviews,personal-strings}.js`) extending `SplitExplorerCorePlugin` from `orbit-core/split-explorer/` |
| `plugins/orbit-pdf/` | Orbit PDF: `src/plugin.js` (menus, commands, the replacement of Obsidian's own export), `print-document.js` (the hidden print window), `stylesheets.js`, `fonts.js`, `outline.js`, `preview.js`, the dialog in `dialog.js` and `options.js`, the settings model in `model.js` |
| `agent.mjs` | The request bridge that agents run outside Obsidian |
| `install.mjs` | The installer |
| `suite.json`, `package.json` | The version and date; every plugin's `manifest.json` carries the same version |

A module that only one plugin uses lives in that plugin's `src/`. Modules reach each other with relative `require` calls.

## The build

`node build.mjs` bundles each plugin (one file of modules keyed by path) and writes `dist/<plugin id>/` with `main.js`, `manifest.json` and `styles.css`, plus `dist/agent.mjs` and `dist/suite.json`. `dist/` is not committed. The build stops when:

- a `require` names a file that does not exist, or a bundle does not parse;
- a manifest's `id` differs from its folder, or its `version` from `suite.json`;
- a bundle contains the text `child_process`: Orbit Personal must not be able to start a process, so Git is out of reach as well;
- a text of the interface holds a word that [design.md](design.md) bans (team, member, assignee, owner, author, mention, permission, decision, vote, comment and their Chinese forms), in a call of `t()`, in a catalog of `core/locales/` or in Split View's table of texts.

`node build.mjs --check` does all of this in memory. `npm run check` adds a syntax check of every source file.

## Rules for a change

- Read [design.md](design.md) first. It is the contract: one person, no people fields, no `@`, one store folder.
- A store path is spelled only in `core/store-layout.js`. Add a place there and to the table in design.md before you use it.
- A device writes only files that carry its own device ID. A file that every device writes (the task list, a note) is changed through Obsidian's own writers.
- Interface text goes through `t("English text")`, with the Chinese text in a catalog of `core/locales/`. Remove a key when its last use goes.
- No file the plugins write may hold a field that names a person, and no code keeps an identity, not even a fixed one.
- A change to the store's layout raises `layout` in `core/store-layout.js` and needs a step in `plugins/orbit-personal/src/migrate.js` that moves what the last release wrote.

## Checking a build in Obsidian

A build is checked in an isolated Obsidian (its own HOME, profile and debug port) on a synthetic vault, never in a person's vault. The harness of the Orbit suite for shared vaults on the `orbit-collab` branch (`Obsidian/orbit-collab-core/e2e/host.mjs`) starts and stops such a host; its fixtures and scenarios assume Git and are not used.

- The vault must be outside any Git work tree and hold no real notes.
- Launch once to trust the vault and turn the plugins on, then launch again: only the second launch loads the plugins before the layout is ready, as a real start does.
- To check an update, install the last release into the fixture, start it once so that it writes its files, then install the new build and start again.
- The harness replaces the notification class after it attaches. Plugins that loaded before that (every launch after the first) hold the real one, so Orbit Notify can show a real system banner from the test host. Reload Orbit Notify after attaching.
- Confirm after each run that every process of the test profile exited.
- Orbit PDF depends on Obsidian's internals, and the isolated Obsidian updates itself to the newest version at its first start, so a run there shows what a new Obsidian changed (1.15.1 asked for a window token). Export with `exportFile()` and check the files; compare the print window with the same note in the app's own note view (computed styles and the position of every block); open the dialog through Obsidian's own **Export to PDF**.

## Releasing

Orbit Personal is its own tool: branch `orbit-personal`, tag `orbit-personal-v<version>`, a version-release pull request to `main` with a merge commit, as the [release workflow](../../../docs/releases.md) describes. A release raises the last number of the version in `package.json`, `suite.json` and the five manifests together and dates the changelog sections in both languages.

The GitHub Release attaches one archive, `orbit-personal-<version>.zip`, built from the tagged commit: `install.mjs`, both READMEs, the license and `dist/` with the five plugin folders, `agent.mjs` and `suite.json`.

```sh
node build.mjs
stage="$(mktemp -d)/orbit-personal-<version>"
mkdir -p "$stage" && cp -R dist install.mjs README.md README.zh-CN.md ../../LICENSE "$stage/"
(cd "$(dirname "$stage")" && zip -r -X "orbit-personal-<version>.zip" "orbit-personal-<version>")
```
