---
added: 2026-10-23
updated: 2026-12-23
---

# Testing Orbit in Obsidian Team

English | [简体中文](testing.zh-CN.md)

Start with an offline test that can repeat the failure. Use the isolated end-to-end harness for behavior that depends on Obsidian or on several devices running the plugins together. Use only synthetic data. Never drive a member's Obsidian, use its CLI socket or open a shared or personal vault for a test.

## Offline suites

From the repository root, run the [build and checks](development.md#build-and-check). For a release, run the full suites without filters. `pnpm --dir Obsidian/orbit-collab-core test` runs the build check and then `test/run-suites.mjs`. It does not rebuild.

The runner looks for `*.test.js`, `*.test.cjs` and `*.test.mjs` files under `test/` in `orbit-testkit`, `orbit-core`, `orbit-collab-core` and the 10 Team plugins. Each file runs in its own Node process. Each test has 60 seconds. The leak guard checks timers and other handles left after the last test against `test/budgets/lingering-handles.json`. A direct `node --test` does not load that guard.

```sh
node Obsidian/orbit-collab-core/test/run-suites.mjs --changed --list
node Obsidian/orbit-collab-core/test/run-suites.mjs --changed HEAD~1
node Obsidian/orbit-collab-core/test/run-suites.mjs --module Obsidian/orbit-core/storage
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-board --alone --shuffle 42 --slowest 5
```

- `--changed [ref]` compares the working tree with a commit (default `HEAD`), including staged, unstaged and untracked files. `--module <path>` takes a file or folder in the repository, absolute or relative to the current directory. The runner takes the union of the selections. Package names limit the search. Add `--list` to see the files without running them.
- The first run can select everything. After a successful run of complete files, the runner saves the imports, file reads and directory listings it observed, including those of Node children, in `.orbit-test-impact/`. A missing, damaged or stale record selects the test again. A failed or name-filtered run does not replace the records. Changes to plugin sources also select tests that read bundles. Rebuild first. Use selection only during development: the records do not cover paths the tests never took.
- `--alone` gives each file an empty folder for both its working directory and temporary files, then removes it. `--shuffle [seed]` shuffles files and tests within them. To replay, pass the printed seed on the same Node version. This option needs Node with `--test-random-seed`. `--slowest [n]` reports the longest file times in milliseconds (default 10 files).

## Writing an offline test

Use the smallest part of the [test kit](../../orbit-testkit/README.md) that reproduces the problem. Its examples run as tests. Put yours under the package's `test/` folder and name it after the behavior it proves.

| Question | Use |
| --- | --- |
| Does a module return the right value? | `createSandbox()` from `test/load.cjs` and `source(path)` with a path relative to `Obsidian/`. Use exports; never append code to reach a private name. |
| Does a delayed write overwrite a later edit? | Control time with `createClock()`, inject disk faults with `createMemoryDisk()` or vary the order with `explore()`. Keep a failing replay and the exploration. |
| What survives interruption? | `everyCrash()` restarts over the same disk at different points in the write sequence. Check what a fresh reader sees. |
| Do the devices converge? | `createTeam(t)` runs the sync engine against local Git clones. Check the text on both sides. |
| Does the plugin unload cleanly? | `await compose({ files, plugins })` builds a host. Register `t.after(() => host.dispose())` immediately. Disposal checks for leftover listeners, requests, open files and timers. |

Compare small values such as a path, ID or text. For object identity use `assert.ok(actual === expected, "same view")`. Avoid comparisons that ask Node to print entire views, apps, documents or hosts.

Never judge an offline test by elapsed wall time: count operations, compare CPU use with `process.cpuUsage()` at two input sizes, or advance a test clock to check a delay.

## Isolated end-to-end harness

The remaining commands run from `Obsidian/orbit-collab-core/`. Use Node.js 22.19 or newer, Git 2.38 or newer on `PATH`, and Obsidian Desktop. On macOS the default is `/Applications/Obsidian.app`; override it with `ORBIT_E2E_OBSIDIAN_APP`. Other platforms use `ORBIT_E2E_OBSIDIAN_BIN` or `obsidian`. The host checks processes with `ps`. Do not assume that setting a binary path makes this a Windows test.

```sh
node e2e/run.mjs --list
node e2e/run.mjs smoke
node e2e/run.mjs
node e2e/run.mjs --fixture teamhub
node e2e/run.mjs --fixture teamhub --from "<ref>" upgrade
node e2e/run.mjs --compare "<ref>"
```

Replace `<ref>` with a trusted local commit or tag. `--list` loads the scenario modules and prints each name, environment and title without starting Obsidian. `--help` shows the options. Run `smoke` first to check that a note travels between 2 devices.

| Selection | What runs |
| --- | --- |
| No names | The ordinary scenarios for the selected fixture, excluding `smoke`, upgrades and performance tests. The default `classic` uses store layout 1. `--fixture teamhub` uses layout 2. Both are synthetic. |
| Names after the options | Only those scenarios, in discovery order. A name in the wrong environment is an error, not a skip. |
| `--from <ref>` | Upgrade scenarios, each in a fresh environment starting on the selected build. `upgrade` checks the previous build. For a historical transition, choose a starting build that lacks the feature named in the title. The same commit may not suit every upgrade test. |
| `--fixture teamhub startup` | Measure the checkout alone. This scenario cannot share a run with others. |
| `--compare <ref>` | Performance scenarios on the chosen commit, then on this checkout, in separate environments. Defaults to `teamhub`. Do not combine with `--from`. |

### What is isolated

`e2e/env.mjs` creates a temporary bare Git remote and a clone for each requested device. `maint` is the maintainer. `bob1` and `bob2` use the same login, `bob`. Each device gets its own home, Git configuration, profile and debug port. The harness builds into the temporary environment. For an older build it extracts sources with `git archive` without switching branches.

- Use the system temporary directory or set `ORBIT_E2E_TMP` to an existing folder outside vaults, Git work trees and the Orbit Labs workspace. Use `--sync-json <file>` only with synthetic settings. The harness changes the maintainer list in its copy.
- Reserve ports 9350 to 9359 or set `ORBIT_E2E_PORT_BASE` to an integer from 1024 to 65520 for another block of 10. A host refuses a busy port.
- `e2e/host.mjs` launches a separate app with `--user-data-dir` and `--use-mock-keychain` and drives it through the Chrome DevTools Protocol. Windows are hidden by default. Set `ORBIT_E2E_VISIBLE=1` to watch. The host records banners and clipboard writes and redirects system trash into its profile.
- For GitHub use `startMockGitHub()` in `e2e/mock-github.mjs`. It serves a synthetic repository on loopback, records requests and can simulate errors or rate limits. Never supply a real token, account or remote.

## Writing a scenario

Add an `.mjs` file to `e2e/scenarios/`. Give it a unique lowercase `name` with letters, digits and internal hyphens, a short `title` stating the expected result, a `fixture` and only the `devices` it needs. For example:

```js
export default {
  name: "same-login-at-start",
  title: "Both devices recognize the same member at startup",
  fixture: "teamhub",
  devices: ["bob1", "bob2"],
  async run(ctx) {
    const actors = [ctx.setup.bob1.actor, ctx.setup.bob2.actor];
    ctx.check("both devices identify bob", actors.every(login => login === "bob"), actors);
  },
};
```

`ctx.setup` records what happened at launch. Use `ctx.hosts.bob1` for the running app and `ctx.device("bob1")` for its clone and profile. `e2e/lib.mjs` supplies helpers such as `writeNote()`, `syncNow()` and `readDisk()`. After a pull, wait for the file to appear in Obsidian's index. Compare the text the member sees with the file on disk, as in `00-smoke.mjs`.

1. Check that a feature is present before checking that it caused no errors. Use `ctx.require(ok, reason)` only for an unavailable prerequisite. It stops the scenario as `BLOCKED` unless a check already failed. A broken feature is a failure, not a missing prerequisite.
2. Record the result with `ctx.check(label, ok, evidence)`. A false check fails the scenario but does not stop it. Returning normally without a check also fails. Use `ctx.step(title, fn)` for timing, `ctx.note(text)` for context, `ctx.consoleErrors(host, pattern)` for new console errors and `ctx.shot(host, name)` for a screenshot.
3. Ordinary scenarios share a launch and see earlier commits. Register `ctx.defer(cleanup)` when changing settings or pausing sync. Cleanup runs in reverse order, with 30 seconds per function. The host tries to close dialogs and restore the viewport, theme, sidebars and enabled plugins. It does not undo commits or resume sync.
4. Set `timeout` in milliseconds only if the default 600000 is unsuitable. Use `ctx.sleep` and observe `ctx.signal`. On timeout, calls from that scenario stop working. If the scenario settles within another 30 seconds, deferred cleanup can still run in a fresh scope. Otherwise the run stops. Do not rely on cleanup after an interrupt.

Use `alone: true` for a scenario that must run separately, `upgrade: true` for one that installs the next build, and `perf: true` for a measurement. In an upgrade, close dialogs and let the member's device go idle before expecting a reload. Selection, deadlines and cleanup are in `e2e/runner.mjs`.

## Reading the results

Open the printed `orbit-e2e-results/<timestamp>/` folder under the temporary directory. Read `results.json` alongside `run.log`. Check `setup`, the checks and evidence for each scenario, `cleanups`, `reset`, `notRun` and `broken`. A cleanup error can be recorded without changing a passing status. Check `teardown` for every device: both `gone` and `portClosed` must be true. Look at the screenshots, device logs and any console error files.

| Exit code | Meaning |
| --- | --- |
| 0 | The selected run passed. |
| 1 | A check or the harness failed, or teardown was not verified. |
| 2 | Blocked without a failure, invalid arguments or no matching scenario. |
| 128 plus the signal number | The run was interrupted. |

The environment is normally removed, not the results. `--keep` leaves the environment for inspection. Remove it afterwards with `node e2e/env.mjs destroy <root>` using the printed root and the same temporary directory. `--keep-results <n>` prunes older result folders under that temporary directory. Use it only on your own runs.

For measurements, read the samples and caveats in `perf.json`. `e2e/perf-budget.json` supplies limits. `ORBIT_E2E_PERF_REPEAT` sets the sample repeat count (default 3). For `startup`, `ORBIT_E2E_STARTUP_PARTS` takes a comma-separated subset of `starts`, `launches`, `interactions`, `propagation` and `idle`. `ORBIT_E2E_PROPAGATION_TRIALS` sets the trial count (default 3). Report any restriction.

## Guide screenshots

`e2e/guide.mjs` uses the same isolated hosts, the `teamhub` fixture, Chinese interface text and a fictional team on `maint` and `bob1`. Choose a private output folder outside any vault. Keep light and dark shots in separate folders: they use the same filenames.

```sh
node e2e/guide.mjs --list
node e2e/guide.mjs --out "<dir>" --only guide-dialog,display-name
node e2e/guide.mjs --out "<other-dir>" --theme dark
node e2e/guide.mjs --markdown --out "<dir>"
```

1. Use `--list` for IDs, area, device and title. Replace `<dir>` and `<other-dir>` with your output paths. Omit `--only` to take all shots. When a feature changes, retake its area. A partial run keeps other current entries in `guide.json`, so check which shots actually succeeded in this run.
2. To add a shot, follow `e2e/guide/shots/start.mjs`. Register a new area in `shots/index.mjs`. Give the shot a unique `id`, a `title` and a `prepare(ctx)` function. Choose `device` (default `bob1`) and supply 2 to 6 `steps`, each with a `target` and Chinese `text`. Prefer a stable selector or an exact control label. Use `clip` to frame the scene, `pointer` for a hover action and `cleanup` to undo changes.
3. `guide/annotate.mjs` measures the targets, draws numbered badges and checks the positions again after capture. Inspect every PNG for cropping, overlap, missing text and badge order. A failed shot can leave a picture under `.failed/`. Fix the selector or the preparation and retake the shot.
4. `--markdown` prints image links and numbered steps from the manifest without launching the app. Check links against the destination page. It does not edit the page.

For repeated adjustments, `--watch` keeps the hosts open. Put a JSON file such as `{"shots":["guide-dialog"]}` in `<dir>/.requests/` and read the matching `.answer.json`. Send `{"quit":true}` the same way and check both teardown lines. Restart after changing the host helpers or seed data.

## Limits

A simulated DOM is not a browser, and an API call does not prove that a menu works. The harness records notification requests, not OS delivery. Its local Git remote measures scheduling rather than network delay. A loopback service cannot prove GitHub behavior. Focus emulation and disabled background throttling do not reproduce a sleeping device. Report actual host versions, platforms and cases, including what was blocked or not run.
