# Orbit in Obsidian

English | [简体中文](README.zh-CN.md)

> [!CAUTION]
> This developer guide was written by an agent and awaits human review.

The `orbit` plugin loads on desktop and phone from Obsidian 1.15.0. Its [host](src/platform/host/README.md) opens one kernel per vault and profile. [Device services](src/platform/services/README.md) explain which capabilities are unavailable on a phone and how file changes and shutdown are handled. Only the [module registry](src/modules/index.ts) imports individual modules. The ten existing plugins build separately. The npm registry has no 1.15 typings, so the type check uses the preceding release, 1.14.4, to exclude newer APIs.

## Decisions in a solo workspace

Use “New decision” to record the question. The dialog stays open. Add options and the points for and against each, then choose one or “Something else”. Write a reason and set a day to look again if you wish. If the options change, read them and choose again. Your draft stays with the question. Only “Decide” saves the answer.

“Decide again” puts dependent tasks back on hold. The previous reason appears in the field when you choose. Edit it or clear it to save the new answer without a reason. A decision can follow or replace an earlier one. Use “Open decisions” to search the list or restore an item from its archive or trash.

Agents can prepare a question with `decision.create` and `decision.update` and read it with `decision.get` and `decision.list`. An agent must ask the person to reopen a settled decision before editing it. Only a person's press can call `decision.conclude` with the wording returned by [the decision contract](src/contracts/decision.ts). If `decision.conclude` omits the reason, none is recorded. A task names the decision in its prerequisites. The [task contract](src/contracts/task.ts) supplies the same answer to the task and the board through `task.ties`.

## Build and test

Run these commands at the repository root with Node.js 22.19 or newer and npm. Tests run directly on TypeScript sources. The strict type check includes `noUncheckedIndexedAccess`. The phone check excludes Node globals even when a desktop package references Node types.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run check:boundaries
npm run check:budgets
npm run build
npm test -- bundle
npm run test:changed -- --base HEAD~1
npm run check:docs
node Obsidian/orbit/test/e2e/lifecycle.mjs
node Obsidian/orbit/test/ui/shell/obsidian.app.check.ts ways
```

`npm run build` replaces `Obsidian/orbit/dist/`. For another destination, use `npm run build -- --out <folder>` with a new or empty folder. Only `main.js`, `manifest.json` and, when present, `styles.css` ship. Do not commit them from the build folder. [The build](scripts/build.ts) enforces a single 4,000,000-byte budget for `main.js`, the other files’ individual budgets and a 5,000,000-byte sync limit per file. Put an optional `styles.css` in `src/ui/`; local `@import` rules are bundled.

Pass test files or parts of filenames after `npm test --`; omit filters for all offline tests. The runner accepts `*.test.*` in TypeScript and JavaScript, including `.mjs` and `.cjs`, and finishes all batches before reporting failure. `test:changed` follows imports (including types and dynamic imports) and uses Node to resolve relative CommonJS `require()` (`createRequire(importer).resolve`) and local `new URL(..., import.meta.url)` file or directory references (`URL` and `fileURLToPath`) through helpers in this package and its siblings. Deleted files and folders still match whoever named them, and a changed `.snapshot` selects its owning test alongside any directory reader. Refer to fixtures with `new URL("./note.md", import.meta.url)`; when in doubt it selects the next enclosing suite and names every changed file without a known reader.

`node Obsidian/orbit/test/modules/config/connected.app.check.ts` checks the settings, the first page and the search in Obsidian; its parts are `kept`, `off`, `first`, `again`, `find`, `looks-en`, `looks-zh`, `ways-one`, `ways-six` and `ways-ribbon`. With `-own` after `kept`, `off` or `find` the settings stand in a window of their own, as Obsidian does by default.

`node Obsidian/orbit/test/modules/export/settings.app.check.ts` checks the two settings of the export in Obsidian, in English and Chinese: what `orbit-pdf` had stored is taken over, and a change counts at once for “Export to PDF”.

The last two commands need Obsidian Desktop. The second one takes one of the parts `ways`, `states`, `offered`, `lost`, `team`, `restart`, `note` and `phone`, and shows a sample module in an isolated vault. Use `detail` instead to check that a task page still receives changes and can start the task after `detail.open` returns. For the first, the [isolated harness](../orbit-collab-core/docs/testing.md) checks desktop imports and looks for leftover nodes, listeners and globals after repeated reloads alone, in phone emulation and beside the existing plugins.

## Measuring the installed plugin

From the repository root, `npm run --silent measure` writes JSON. It compares the ten Team plugins at `2d147f669`, the current [production build](scripts/build.ts) and no community plugins. It counts uncompressed files installed, including manifests, and physical JS, TS and CSS lines in product source, including modules not yet enabled. It excludes tests, tooling and generated bundle copies. Fetch the old commit first if your clone lacks it. An extracted copy of its `Obsidian` folder also works with `--legacy <folder>`; the command checks the installed files by digest.

App modes need a quiet Mac, Clang, Git and Obsidian Desktop. They use the [isolated harness](../orbit-collab-core/docs/testing.md) with fresh profiles, a local Git remote and the same 1,000 synthetic notes. No path to an existing vault is accepted. For the following commands use `npm run --silent measure --` followed by:

- `--mode verify` to check the fixture, interactions and counters without reporting performance.
- `--mode start` for three interleaved rounds, each with a first launch and restart. The clock begins at process creation. The first launch includes opening and trusting the vault. Orbit answers by reading tasks; bare Obsidian answers when the layout is available. Quiet starts only after indexing and three observed seconds of low app and child CPU use, not at a timer tick.
- `--mode exercise` to add 1,000 tasks and time a visible frame and its longest renderer task. Measure retained memory around 20 cycles of opening and closing the board, task dialog and settings. Bare Obsidian has settings only; the old plugins have no unified settings search.
- `--mode closed --variant legacy` for one ten-minute idle window. Repeat with `candidate` and `bare`, then use `--mode board` for each plugin build. Allow time for preparation and cleanup beyond the idle interval. `--minutes 5` measures five minutes, never an estimate for ten. CPU and wake-ups cover the app processes and their exited children. Reads and program starts count renderer APIs, not OS-wide events.

Each first start sees the same notes without tasks. In `exercise`, `board` and `closed`, the second launch reads the thousand tasks made in the native format of each build. The bare baseline has the notes only. Idle counters may require a reload; never use an idle receipt for startup times.

Collect three rounds of separate idle receipts, in legacy, candidate, bare order. `--mode combine file1.json file2.json …` checks that the runs belong together, then reports the range and median. Use the closed bare receipt for the open-board comparison too. In JSON, `overBare` checks each candidate run against its own round’s baseline, `absolute` checks a raw value and `worst` is the largest of those differences or values. `--check` exits unsuccessfully if a measured limit fails, there are too few observations for a verdict, or the candidate exceeds half the old line count in a build comparison. The normal production build still enforces its individual file limits.

Use a machine reservation for each measurement. If another job interferes, the command stops with a failure status and writes the clean observations so far plus `rejected` in JSON. The contaminated observation is never included. A missing sample is not zero. Compare medians and ranges only for the same mode, duration, machine and input digest. A smaller build or a faster launch can reflect missing work.

## Where code goes

`src/main.ts` wires the plugin together. Each folder can import its own files. [The import rules](scripts/policy.ts) list the CodeMirror and Lezer packages provided by Obsidian. They follow the same rules as `obsidian` and stay out of the bundle. Do not re-export packages. Each folder may also import the following:

| Under `src/` | May also import |
| --- | --- |
| `main.ts` | `kernel`, `contracts`, `platform`, `ui`, `shared`, the module registry and Obsidian |
| `modules/index.ts` | `kernel`, `contracts` and module implementations |
| `contracts/` | `kernel`. Data-only module declarations. |
| `shared/` | Types from `contracts` only. Use plain ECMAScript without DOM, Obsidian, Node globals or triple-slash references. |
| `kernel/` | `shared` |
| `platform/` | `kernel`, `contracts`, `shared`, Obsidian. Only `platform/desktop/` can import Node or Electron. Enter it with a literal `import()` from platform code on desktop only. The boundary check catches accidental `import`, `import()`, `require`, host `window.require` and `getBuiltinModule`, not aliased hosts or nested destructuring; phone emulation in the [isolated harness](../orbit-collab-core/docs/testing.md) (`node Obsidian/orbit/test/e2e/lifecycle.mjs`) guards the phone at runtime. |
| `ui/` | `kernel`, `contracts`, `shared`, Obsidian, `preact` and `@preact/signals` |
| `modules/<id>/` | `kernel`, `contracts`, `ui`, `shared` and `import type` from `platform`. Never another module. |
| `workers/` | `kernel`, `shared` and types from `contracts` |

- Contract: Add `src/contracts/<id>.ts` for data-only module declarations and service tokens.
- Module: Add `src/modules/<id>/` and matching `*.test.ts` files in `test/modules/<id>/`. Register one `{ of, load }` entry in `src/modules/index.ts`. Use ES modules, explicit `.ts` imports and syntax that Node can strip.
- Interface: Declare views, dialogs, commands, ribbon signs, menu lines and code blocks in the contract of the module. The [shell](src/ui/shell/shell.ts) puts them into Obsidian and takes them away with the module. An operation opens a declared view or dialog with `context.use(screens).open(view, input)` from [`ui.host`](src/ui/host.ts), which also names the open note and gives the ground for a dialog of your own. A ribbon sign, a command or a menu line is offered only if its operation can run here and now, for this person, with exactly its input; a press asks again and says why if the answer has changed. If input is missing, the dialog whose `main` is the operation opens, provided that it takes what is given. A view that cannot do without input is not called when the saved one no longer fits: the person reads that it can't be found, and the ribbon sign of your module that only reads is the way back, if there is exactly one. What is not for the open workspace is never named: along `when`, `when.module` and `needs`, [`belongs`](src/ui/belongs.ts) gives the one answer. Its blocks stay plain text, its ways are not registered, and a saved view shows only Orbit's sign and a neutral sentence, also until the kernel knows the workspace; its input stays in the layout. An entry that is withdrawn while its menu stands open is refused without a name. With `needs: "note"` a command is offered only while a note is open; it stays in Obsidian's list of hotkeys, and its hotkey then says what is missing. `hotkey` is what a command begins with, unless the person has given those keys to another command. Import components and `screens` from [`src/ui/index.ts`](src/ui/index.ts) only. Lines with `at: "file"` or `at: "editor"` stand in the menus of Obsidian and receive `{ path }`. Catch a refusal that you want to explain in place with `await`; the shell says every other one in a short message. [The sample](test/ui/shell/sample.ts) shows each of these.
- Settings: Declare a setting in the contract of its module, with a sentence for each value (`says`) and its place (`at`). Its words come from [the register](scripts/settings/register.jsonl); complaints, former settings and commands stand beside it. `npm run check:settings` checks them all. A setting with `first` also stands on the page that a new device sees once. Its ID is then in `told` of [`config.start`](src/contracts/config.ts), so whatever has to wait until somebody has read of it can ask. A command takes its name from its operation; `needs: "note"` offers it only while a note is open, and `hotkey` is what it begins with.
- Worker: Add `src/workers/<id>.ts`. Put helpers in subfolders; only files directly under `src/workers/` become worker entries. Platform code passes the ID to [the worker factory](src/platform/worker.ts) and terminates the worker on disposal. Its code is embedded in `main.js` and runs from a Blob.
- Dependency: Check the license, phone compatibility and bundle size. Run `npm install --save-exact --ignore-scripts <name>@<version>` at the root. Add `--save-dev` for tooling. Allow each runtime import as `npm:<specifier>` only in its owning layer, test that boundary and commit the root manifest and lockfile together.

## The server for usage data

[`server/telemetry/`](server/telemetry/pulse.ts) is a program of its own for the maintainer's machine and never part of the plugin. It shares only `src/shared/usage.ts`, the one check that every message has to pass on both sides. It needs macOS, Node.js 26 and a disk of its own for the messages, and listens on `127.0.0.1` only.

```sh
node Obsidian/orbit/server/telemetry/pulse.ts init /Volumes/<disk>/orbit-pulse
node Obsidian/orbit/server/telemetry/pulse.ts password
node Obsidian/orbit/server/telemetry/pulse.ts build <version>.json <version>.map
node Obsidian/orbit/server/telemetry/pulse.ts serve
```

The first two commands are needed once: they make the store and a pass phrase for the maintainer's page, which is shown only once. `build` announces a release before it goes out, and `serve` receives. Without a command the program lists all of them.

`npm test -- telemetry` runs its tests. Three heavier checks run by name with `node --test`: [`disk.load.check.ts`](test/server/telemetry/disk.load.check.ts) tears out, exchanges and fills a disk image, [`flood.load.check.ts`](test/server/telemetry/flood.load.check.ts) floods the server, and [`day.load.check.ts`](test/server/telemetry/day.load.check.ts) adds up the fullest days.

## Third-party data notices

Bundled linguistic tables in `src/shared/match/` carry zero npm dependencies and include data from two upstream sources, with full verbatim license texts in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt):

- `src/shared/match/pinyin-data.ts`: 8,105 characters (kTGH) and Mandarin readings (kTGHZ2013 and kXHC1983) from Unicode 18.0.0 Unihan (<https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip>), licensed under `Unicode-3.0`.
- `src/shared/match/t2s-data.ts`: 2,974 Traditional-to-Simplified pairs from `opencc-js` 1.4.2 TSCharacters (derived from `opencc-data`, <https://github.com/nk2028/opencc-data>), licensed under `Apache-2.0`.
