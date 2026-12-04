# Orbit in Obsidian Personal: development

How Orbit in Obsidian Personal is built, changed, checked and released. The user guide is the [README](../README.md); [design.md](design.md) holds what the product is and the rules its code follows; the repository's [release workflow](../../../docs/releases.md) holds the version and publication rules.

## The source tree

Since 0.0.6, Orbit in Obsidian Personal, Orbit in Obsidian Team and standalone local offline mode share one single-source implementation in `../orbit-core/` for runtime capabilities, UI kit/widgets/charts/windowed lists, the statistics dashboard (`stats/stats-view.js`, `stats/stats-widgets.js`, `stats/stats.js`), the task-graph DAG engine (`tasks/task-graph.js`), the Split Explorer core and stylesheet (`split-explorer/*.js`, `styles/split-explorer.css`), locales and deterministic bundling. Do not duplicate or shadow those modules inside `core/` or `plugins/*/src/`; keep shared feature and performance upgrades in `Obsidian/orbit-core/` and sync `Obsidian/orbit-core/` across release branches with `npm run sync:core` (`node ../../scripts/sync-orbit-core.mjs --from orbit-collab`).

| Part | Holds |
| --- | --- |
| `../orbit-core/` | Single-source shared foundation across `collab`, `personal` and `standalone` modes: capabilities, UI kit/widgets/charts, Markdown/frontmatter, statistics engine and dashboard (`stats/`), task DAG (`tasks/task-graph.js`), Split Explorer core (`split-explorer/`), shared styles (`styles/`), i18n/locales and deterministic bundler (`build/`) |
| `core/` | Personal-only modules: the store's places (`store-layout.js`), Personal constants (`constants.js`), the task-list parser (`personal-tasks.js`, one pass over the text however many tasks it holds), review states (`review-state.js`), safe Markdown (`safe-markdown.js`), and the thin adapter `task-graph.js` |
| `plugins/orbit-personal/` | The record service: `src/plugin.js`, structured Task DB (`workspace.js`), Choice Log (`choice-service.js`), Document Lifecycle & Attachment Auto-Registry (`lifecycle-service.js`), `reminders.js`, `review.js`, comments & history, `manifest.json`, `styles.css` |
| `plugins/orbit-board/` | Orbit Board (`src/plugin.js`, `tasks-panel.js` with inline detail pane, `choices-panel.js`, `whiteboard-panel.js`, `reviews-panel.js`, `comments-panel.js`, modals and options) |
| `plugins/orbit-notify/` | Orbit Notify: `src/change-log.js` (async buffered activity log), `src/change-stats.js` (async per-day word/change collector), `src/stats-data.js`, `src/stats-own.js`, `registerProvider` inbox sections, and thin re-exports pointing to `orbit-core/stats/` |
| `plugins/orbit-split-explorer/` | Orbit Split View: thin Personal adapter (`src/{plugin,personal-suite,personal-reviews,personal-strings}.js`) extending `SplitExplorerCorePlugin` from `orbit-core/split-explorer/` |
| `plugins/orbit-diagrams/` | Orbit Diagrams: offline Pele + Obsidian Mermaid renderer (zero UI Kit CSS) |
| `plugins/orbit-pdf/` | Orbit PDF: standalone PDF export (`src/plugin.js`, `print-document.js`, `stylesheets.js`, `fonts.js`, `outline.js`, `preview.js`, `dialog.js`, `options.js`, `model.js`) working with or without `orbit-personal` enabled |
| `plugins/orbit-projects/` | Optional (`--with-network`) Personal Projects workspace (`Orbit/projects.json`, GitHub Issue/PR status & inline diffs, sanitized `Orbit/data/publications/`, Notify provider) |
| `plugins/orbit-tweet-card/` | Optional (`--with-network`) Orbit Cards (cached link cards with Fake-IP `198.18.0.0/15` refusal and zero UI Kit CSS) |
| `agent.mjs` | The request bridge that agents run outside Obsidian |
| `install.mjs` | The installer |
| `suite.json`, `package.json` | The version and date; every plugin's `manifest.json` carries the same version |

A module that only one plugin uses lives in that plugin's `src/`. Modules reach each other with relative `require` calls.

## The build

`node build.mjs` bundles each plugin (one file of modules keyed by path) and writes `dist/<plugin id>/` with `main.js`, `manifest.json` and `styles.css`, plus `dist/agent.mjs` and `dist/suite.json`. `dist/` is not committed. The bundler (`../orbit-core/build/bundler.mjs`) strips the comments of every bundled module and escapes its text to ASCII after proving with acorn that the program is unchanged; `build.mjs` runs itself again with `--expose-internals` (`rerunWithAcorn`) so that Node's own acorn is there. A `.css` file that a core module requires becomes a string module of the bundle; `styles.css` is copied as it is. The plain build also writes `plugins/orbit-notify/src/native-notification.js`, the copy of `Pi/pi-notify/shared/notification.js` with a header line and without comments (`generatedMirrorText`). The build stops when:

- a `require` names a file that does not exist, or a bundle does not parse;
- a plugin's `styles.css` repeats a rule of `../orbit-core/styles/` (the kit is added to each window by `orbit-core/ui/kit-styles.js`, never by a plugin stylesheet);
- `--check` or `--out` finds the notification copy out of date (run `node build.mjs`);
- a manifest's `id` differs from its folder, or its `version` from `suite.json`;
- a bundle contains the text `child_process`, except modules explicitly allowlisted in `PROCESS_MODULES` (`orbit-core/node/git-history.js` in `orbit-personal` for read-only note history, and the `gh` CLI helper in opt-in `orbit-projects`); any other module that names it stops the build;
- a bundle carries a module of `orbit-core/collab/` or `orbit-core/locales/collab/` that `SHARED_COLLAB_MODULES` does not list for it;
- a text of the interface holds a word that [design.md](design.md) bans (team, member, assignee, owner, author, mention, permission, decision, vote and their Chinese forms; comment and 评论 are allowed for the comment feature, 讨论 is not), in a call of `t()`, in a catalog of `../orbit-core/locales/` that a bundle carries or in Split View's table of texts.

`node build.mjs --check` does all of this in memory. `npm run check` adds a syntax check of every source file. `npm test` runs `npm run check` and `test/*.test.mjs`: besides behavior, the tests check that every bundle is ASCII, carries the kit's tokens once and has a catalog for every key it uses, that no plugin stylesheet holds a kit rule, that every name a module takes from a relative `require` exists, and that no file holds a comment. Performance tests count work (characters scanned, record reads, visits, canvases held), never time.

## Rules for a change

- Read [design.md](design.md) first. It is the contract: one person, no people fields, no `@`, one store folder.
- A store path is spelled only in `core/store-layout.js`. Add a place there and to the table in design.md before you use it.
- A device writes only files that carry its own device ID. A file that every device writes (the task list, a note) is changed through Obsidian's own writers.
- Interface text goes through `t("English text")`, with the Chinese text in a catalog of `../orbit-core/locales/personal/`. Remove a key when its last use goes.
- No file the plugins write may hold a field that names a person, and no code keeps an identity, not even a fixed one.
- A change to the store's layout raises `layout` in `core/store-layout.js` and needs a step in `plugins/orbit-personal/src/migrate.js` that moves what the last release wrote.
- No comments: name things, and turn a rule into a test. Before a commit run `node ../orbit-core/build/comments.mjs --fix Obsidian/orbit-personal` from the repository root (it writes a file only after proving the program unchanged); `test/comment-policy.test.mjs` fails on any comment but a hashbang.
- Startup and loading follow the shared contracts: `onload` awaits one batch of reads at most; `onOpen` never awaits data; work after layout-ready goes through `startupScheduler(app)`; busy controls go through `runBusy`, loads through `createLoadState` and `loadSurface`. A plugin entry registers the catalogs of the kit modules it carries (`locales/shared/loading` with `loading.js`) and calls `closeOverlays(this)` and `releaseKitStyles(this)` in `onunload`.

## Checking a build in Obsidian

A build is checked in an isolated Obsidian (its own HOME, profile and debug port) on a synthetic vault, never in a person's vault. The host launcher of the Orbit suite for shared vaults (`Obsidian/orbit-collab-core/e2e/host.mjs`) starts and stops such a host; its fixtures and scenarios assume Git and are not used. Orbit in Obsidian Personal's own scenarios are in `e2e/`:

```sh
ORBIT_E2E_PORT_BASE=9700 ORBIT_E2E_TMP=/private/tmp/orbit-e2e-personal node e2e/run.mjs [history] [comments] [guide] [--keep]
```

- `ORBIT_E2E_PORT_BASE` is the first of ten free ports; `ORBIT_E2E_TMP` a folder outside any Git work tree and any vault. Each run builds the plugins into a new environment there, makes its vaults, starts the hosts, and writes `results/results.json` (every check with its evidence), the screenshots and the Obsidian logs into it.
- `history`: the history page on a vault inside a Git repository (commits, a rename, changes not committed, an ignored and an untracked note), File recovery's snapshots, a stand-in for Obsidian Sync's interface, and a vault without a repository. `comments`: agents' comments through the request channel, Notify's rows, a rename, and two vaults that exchange their comment files. `guide`: the getting started guide on a new vault and on a vault that held Orbit in Obsidian Personal before.
- The vaults keep deleted files in their own `.trash` (`trashOption: "local"`), never in the system's trash, and start with the guide closed except in `guide`.
- A host never gets window focus, so Obsidian's `activeWindow` can stay on another window, such as the Settings window, and keys then go to that window: make the main window active before pressing keys in it.

- The vault must be outside any Git work tree and hold no real notes.
- Launch once to trust the vault and turn the plugins on, then launch again: only the second launch loads the plugins before the layout is ready, as a real start does.
- To check an update, install the last release into the fixture, start it once so that it writes its files, then install the new build and start again.
- The harness replaces the notification class after it attaches. Plugins that loaded before that (every launch after the first) hold the real one, so Orbit Notify can show a real system banner from the test host. Reload Orbit Notify after attaching.
- Confirm after each run that every process of the test profile exited.
- Orbit PDF depends on Obsidian's internals, and the isolated Obsidian updates itself to the newest version at its first start, so a run there shows what a new Obsidian changed (1.15.1 asked for a window token). Export with `exportFile()` and check the files; compare the print window with the same note in the app's own note view (computed styles and the position of every block); open the dialog through Obsidian's own **Export to PDF**.

## Releasing

Orbit in Obsidian Personal is its own tool: branch `orbit-personal`, tag `orbit-personal-v<version>`, a version-release pull request to `main` with a merge commit, as the [release workflow](../../../docs/releases.md) describes. A release raises the last number of the version in `package.json`, `suite.json` and all eight manifests together and dates the changelog sections in both languages.

The GitHub Release attaches one archive, `orbit-personal-<version>.zip`, built from the tagged commit: `install.mjs`, both READMEs, the license and `dist/` with all eight plugin folders, `agent.mjs` and `suite.json`.

```sh
node build.mjs
stage="$(mktemp -d)/orbit-personal-<version>"
mkdir -p "$stage" && cp -R dist install.mjs README.md README.zh-CN.md ../../LICENSE "$stage/"
(cd "$(dirname "$stage")" && zip -r -X "orbit-personal-<version>.zip" "orbit-personal-<version>")
```
