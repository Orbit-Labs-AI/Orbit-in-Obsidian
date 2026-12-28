---
added: 2026-10-23
updated: 2026-12-29
---

# Developing Orbit in Obsidian Team

English | [简体中文](development.zh-CN.md)

Members keep editing while their devices update. A fix must work with the records already on disk and with the next change from a device that has not updated yet. Run the commands on this page from the repository root.

## From a report to a change

1. Record the build, the steps and what the member expected. Read the [diagnostics](#reading-diagnostics), the relevant Git history and any conflict record without changing the vault. Never put a member's text, settings or credentials in a test or a commit.
2. Reproduce the failure with synthetic data. Write a test that fails for the same reason before the fix. For a race, control the order of the reads and writes. Check the final text on each device, not just the return value.
3. Agree on the record format, public interface and owner of each file before working in parallel. Fix a shared rule once, next to its data. A rule used by both editions belongs in `orbit-core`; one used only by Team plugins can live in `orbit-collab-core`.
4. Start a topic branch from `next` for the unified plugin, or from `orbit-collab` for a fix to the existing Team edition. Update the relevant specifications, guides and package READMEs together in English and Simplified Chinese. Record a change members will see once under Unreleased in the [changelog](../CHANGELOG.md) in both languages.
5. Run [the checks](#build-and-check) and report the commit, results, skips and failures. Commit each complete change with explicit pathspecs, `<type>(orbit-collab): <summary>` and the trailer `Assisted-by: <agent>:<model>`. Keep merge commits and never rewrite published history.

## Reading diagnostics

On a running device, ask Identity through the agent bridge. This request returns the last 20 errors from Orbit Sync that are still in memory, in the order they arrived:

```json
{"operation":"diagnostics.recent","plugin":"orbit-sync","level":"error","limit":20}
```

- `diagnostics.recent` also accepts an event prefix (`event`) and a start time (`since`, ISO). The default `limit` is 100; the range is 1 to 500.
- `diagnostics.stats` gives counts, including `pending` and `dropped`, and the current month's shared `file`, or `null` if not configured. To compare devices, read the JSON Lines files by month, login and device under `place("diagnostics")`. Match timestamps and builds. Performance records normally stay local.
- `diagnostics.flush` asks the writer to save pending records and returns `written`. It can write to the vault. Do not call it during a read-only investigation.

For a new background operation, log failures and slow work with `createLogger()`. Log paths, counts and durations, never note text or secrets. Call `dispose()` on the logger at unload. See `orbit-identity/src/request-router.js` and `orbit-core/runtime/diagnostics.js`.

## Compatibility

- Test both directions: the new reader accepts the previous records, and the old reader can ignore new data without error. If it would misread the data, keep the new writer off until the maintainer has checked the builds in `place("devices")`. Check each device, not just each member. An exception needs the maintainer's approval and instructions first under Major changes in the changelog.
- Give each device its own file for records it updates, even when 2 devices use the same account. For example, Identity's `recordDevice()` writes `<login>--<device>.json`. Keep caches local. Use `store-layout.js` and `vault-paths.js` for paths: a team may rename folders.
- Keep view choices such as sort and filters on the device, keyed by account. See `saveLocalStorage` in `orbit-board/src/view-options.js`. A team default is a separate, explicit action. If Orbit Sync updates a plugin's `data.json`, implement `onExternalSettingsChange()` to apply the change without reloading.
- Do not use `dirty`, `isDirty` or `semaphores.dirty` on a plugin view to mean “draw again”. Orbit Sync's `pluginBusy()` treats them as unsaved work and can postpone the update.

<a id="代码结构"></a>

## Structure of the code

Code depends in one direction. A module imports from its own folder and from the folders of the steps before it. Folders
of one step never import each other.

| Step | Folder | What it holds |
| --- | --- | --- |
| 1 | `orbit-core/locales`, `styles` | Words and style sheets; they import from no other folder |
| 2 | `orbit-core/runtime` | Start, timing, change bus, capabilities, diagnostics, language |
| 3 | `orbit-core/storage`, `node`, `tasks` | Paths and files, Git, the task graph |
| 4 | `orbit-core/markdown` | The text of a note |
| 5 | `orbit-core/ui` | The UI kit |
| 6 | `orbit-core/stats`, `collab` | Statistics; the team's records and what is drawn from them |
| 7 | `orbit-core/comments`, `projects`, `split-explorer` | Large surfaces that both editions show |
| 8 | `orbit-collab-core` | The services of the Team edition |
| 9 | The 10 plugins | Commands, views and settings; no plugin imports another |

`orbit-core/build` holds tools and stands outside this order. The order is written once, as `CORE_LAYERS` in
`test/helpers/import-graph.mjs`; a new folder of `orbit-core` gets its place there.

These tests in `orbit-collab-core/test` refuse new code that breaks the structure:

| Test | It fails on | Do this instead |
| --- | --- | --- |
| `rule-core-boundaries` | An import from a later step or from another folder of the same step | Move what both need to an earlier step, or let the caller hand it in |
| `rule-import-cycles` | An import that leads back to the module, also with `require` inside a function | Move what both need into a third module |
| `rule-foreign-methods` | Methods of another file that are copied onto a class or called with its `this` | Make an object with its own state that gets what it needs by name, as `HeldConfig` in `orbit-sync/src/held-config.js` does, and call it |
| `rule-repeated-methods` | Two methods of one name in a class, or in it and the parts mixed into it: the later one silently replaces the earlier one | Give one of them its own name; a wrapper reads the class's own method first and calls it |
| `rule-plugin-interfaces` | A private field of another Orbit plugin | Add a function to the owner's `api` |
| `rule-plugin-interfaces` | A plugin ID in `orbit-core` | The plugin or the edition hands in the `api`, or registers it with `runtime/capabilities.js` |
| `rule-registry-keys` | A `Symbol.for(…)` name that a second module writes out | Get the key, or what stands under it, from the module that owns it |
| `rule-event-senders` | Code that waits for an `orbit-…:…` event that nothing sends | Use the name that the sender uses |
| `rule-module-reach` | A module that no plugin loads, except a Personal translation catalog | Add it in the change that uses it |
| `rule-module-reach` | A module that only hands on another one | Require the module that holds the code |
| `rule-module-size` | A module of more than 1,000 lines, except a word catalog | Give what has its own state or its own rule a module, with a test that loads it without its host |
| `rule-unbound-names` | A name that is not declared, imported or known from the host | Import it; a host name that no module used before joins `HOST_NAMES` in the test |

Calls that go on to another object are fine: `this.suite.propertyOrder()` in Split View runs on the suite's own `this`.

Existing exceptions are listed in `test/allowlists/<package>.json`. Do not add exceptions for new code. Remove a resolved exception in the same change: `ORBIT_RATCHET=lower node --test <file>` removes it. When code moves to
another file, move its lines by hand.

## Rules and budgets

Write the rule as a test title, a static check or a runtime guard, not a code comment. In `Obsidian/orbit-collab-core/test/`, the `rule-*.test.mjs` files show what to check. For a new check, plant a small example that must fail and one that must pass.

| When changing | Rule to check | Test |
| --- | --- | --- |
| Startup | Register views, commands and ribbon items before the first `await`. Paint a view before loading its data. | `rule-startup` |
| Controls | Use the UI kit for controls and busy states. Schedule frames through `frame.js`. | `rule-kit-controls`, `rule-busy-markup`, `rule-frame-timing` |
| Interface text | Supply a Chinese translation for each English key and keep the same placeholders. | `rule-catalogs` |
| Bridge requests | Keep the router, operation names and reference in step. | `rule-agent-operations`, `rule-bridge-reference` |
| Source files | Keep only an initial interpreter line or a `/*!` license block with `SPDX-License-Identifier:` where allowed. | `comment-policy` |

`node Obsidian/orbit-core/build/comments.mjs --check <path>` lists comments. Replace `--check` with `--fix` to strip them. The tool checks each result before writing; inspect any file it refuses.

A budget is a ceiling measured on the test host, not a speed promise for a member's device. `startup-budget` checks bundle and stylesheet bytes, modules evaluated at load and work awaited by `onload`. `resource-budget` counts intervals and what remains after unload. `render-budget` counts work such as elements created and layout reads. `bundle-architecture` checks which modules, styles and translations ship together. See `test/budgets/` and `test/helpers/measure-budgets.mjs`.

```sh
node Obsidian/orbit-collab-core/test/helpers/measure-budgets.mjs orbit-board
node Obsidian/orbit-collab-core/test/run-suites.mjs --lower-ratchets
```

The first command reports measurements, ceilings and targets without changing them. The tests enforce the ceilings, not the targets. Run the second after a merge or clean-up, after rebuilding, on an idle machine. It runs the suites and lowers limits and exception lists where the tests find an improvement. Review the diff. If a budget must grow, explain why in a separate commit and measure just that package with `node Obsidian/orbit-collab-core/test/helpers/measure-budgets.mjs --rebase orbit-board`.

## Build and check

Use Node.js 22.19 or newer. Before distributing a build, set a distinct `BUILD` in `Obsidian/orbit-identity/src/plugin.js`: `YYYY.MM.DD` or `YYYY.MM.DD-dev.N`. The bundles and the UI kit stylesheet use `<suite version>+<BUILD>`, not the Git commit. Record both.

```sh
node Obsidian/orbit-collab-core/build.mjs
node Obsidian/orbit-collab-core/build.mjs --check
node Obsidian/orbit-collab-core/test/run-suites.mjs
node --test scripts/release-policy.test.mjs
git diff --check
```

`build.mjs` builds the 10 plugins in `plugins.mjs` from their `src/plugin.js` files. Edit the sources, never `main.js` or an installed copy. `--check` rejects stale generated output. For an intentional change to plugin versions, `--sync-suite` copies the manifest versions into `suite.json` and builds again. The suite version must match Identity's. See the [version rules](../../../docs/releases.md#orbit-collab-versions) before changing either.

Run the [isolated scenarios](testing.md) on the integrated build. Use the previous build's commit for `upgrade`; other upgrade scenarios may need an earlier commit. Report only the platforms and cases you exercised. Never test in a shared or personal vault.

## Installing a build

Install only with permission, from the checked commit. Close the target vault first. The vault and its configuration folder must already exist and must not be symbolic links.

```sh
node Obsidian/orbit-collab-core/install.mjs "/path/to/vault" --enable
```

By default `install.mjs` takes all 10 builds from the checkout. `--enable` adds their IDs to `community-plugins.json`. Without it the enabled list stays as it was. Add `--replace` to update existing plugin folders. The installer replaces only `main.js`, `manifest.json` and `styles.css` there, leaving settings alone. It refuses a vault that runs the Personal edition.

- For a separate output directory, build with `--out <dir>` after the normal build and install with `--from <dir>`. Use `--config <name>` for a configuration folder other than `.obsidian`. Repeat `--plugin <id-or-folder>` to select plugins.
- `orbit-core/build/install-lib.mjs` stages and verifies the files before replacement. On failure, read the result before retrying. If the installer could not restore every file, keep the vault closed and recover the originals from the folder it names.
- After reopening, check the enabled plugins and their versions, Identity's device record for the build stamp, and recent errors. A file copied to disk does not show which build is running.
