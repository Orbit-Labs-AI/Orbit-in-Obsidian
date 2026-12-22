# Testing the Team edition of Orbit in Obsidian

The suite has two kinds of checks: the offline Node suites (fast, no Obsidian) and the isolated end-to-end harness in
`e2e/`, which runs the real plugins in real Obsidian instances that sync through Git.

## Offline suites

Run these commands from the repository root. **For a release, always run the full check**:
`pnpm --dir Obsidian/orbit-collab-core test` checks the build and runs every offline test. The runner without
arguments runs every suite folder, with a 60 s timeout per test and a leak guard ([development conventions](development.md#testing-rules)).

```sh
node Obsidian/orbit-collab-core/test/run-suites.mjs --changed --list
node Obsidian/orbit-collab-core/test/run-suites.mjs --changed HEAD~1
node Obsidian/orbit-collab-core/test/run-suites.mjs --module Obsidian/orbit-core/storage
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-board --alone --shuffle 42 --slowest 5
```

- `--changed [ref]` compares the working tree with a Git commit (default `HEAD`), including staged, unstaged and
  untracked files. `--module <file or folder>` takes a path relative to the current directory or an absolute path.
  Combine selectors to run their union. Folder names restrict the search; `--list` prints the selection without running it.
- The first run may select everything. After a successful run of complete files, the runner saves each file's imports,
  reads and directory listings, including those of Node children, in the ignored `.orbit-test-impact/` at the repository
  root. Missing, damaged or stale records select the test again. A failed or name-filtered run never replaces them.
  Changes to plugin sources also select tests of built bundles; rebuild first. These records describe observed reads,
  not every possible code path, so use selection during development only.
- `--alone` gives each file its own empty working and temporary directory in its own Node process. The runner removes
  the directories afterwards. `--shuffle [seed]` shuffles files and tests within them; rerun with the printed seed on
  the same Node version. Only this flag needs Node with `--test-random-seed`. `--slowest [n]` prints the longest
  file times in milliseconds (default 10 files).

Never judge an offline test by elapsed wall time: count operations, compare CPU use with `process.cpuUsage()` at two input sizes, or advance a test clock to check a delay.

## 离线测试

在仓库根目录运行上面的命令。**发布前必须跑全套**：`pnpm --dir Obsidian/orbit-collab-core test` 先检查构建，再跑全部离线测试。直接运行 `run-suites.mjs` 不带参数也会跑全部测试，每项限时 60 秒，并检查资源泄漏。

- `--changed [ref]` 比较工作区与指定提交（默认 `HEAD`），包括已暂存、未暂存和未跟踪的文件。`--module <文件或目录>` 接受相对于当前目录的路径或绝对路径。多个条件取并集，包名限定查找范围；加 `--list` 只列出文件，不执行。
- 第一次可能会选中所有测试。测试文件完整运行并通过后，运行器把各文件及其 Node 子进程加载的模块、读取的文件和列过的目录记在仓库根目录的 `.orbit-test-impact/`，Git 会忽略它。记录缺失、损坏或过期时，运行器会重跑相应测试。失败或按名称筛选的运行不会覆盖记录。改了插件源码也会选中检查构建产物的测试，请先重新构建。记录只反映实际读过的内容，不能涵盖所有代码路径，因此只在开发时筛选。
- `--alone` 让每个文件在独立的 Node 进程和空目录里运行，临时文件也放在那里，跑完自动清理。`--shuffle [种子]` 打乱文件顺序和文件内的测试顺序；用同一版本的 Node 和输出的种子可以重放。只有这个选项要求 Node 支持 `--test-random-seed`。`--slowest [数量]` 列出耗时最长的测试文件及毫秒数，默认列出 10 个。

离线测试不用实际耗时判定成败：统计操作次数，用 `process.cpuUsage()` 比较两种输入规模下的 CPU 用量，或推进测试时钟来检查延时。

## Isolated end-to-end harness

The harness never touches a real vault. It never opens `obsidian://` URLs and never starts or drives the user's own
Obsidian. Every run builds its own environment in the system temp folder and removes it afterwards.

## Requirements

- macOS with the Obsidian desktop app at `/Applications/Obsidian.app` (`ORBIT_E2E_OBSIDIAN_APP` overrides the path). The
  harness does not check the Obsidian version; it has run on 1.14.4 and on 1.15.0. Other platforms need
  `ORBIT_E2E_OBSIDIAN_BIN` and are untested.
- Node 22.19 or newer (global `WebSocket` and `fetch`), and Git 2.38 or newer on `PATH`, which Orbit Sync needs.
- Debug ports 9350–9359 must be free. Device *i* uses port 9350 + *i*, and the harness refuses to start on a busy port.
  `ORBIT_E2E_PORT_BASE=<port>` (1024 to 65520) moves the block of ten ports, so two runs in separate environments, or a
  run and the [guide's screenshots](#screenshots-for-the-members-guide), can work at the same time.
- A run shows no window and takes no focus ([how the hosts are isolated](#how-the-hosts-are-isolated)).
  `ORBIT_E2E_VISIBLE=1` leaves the windows on screen for a person who wants to watch.

## Running

```sh
cd Obsidian/orbit-collab-core
node e2e/run.mjs --list                                # scenarios, with the fixture each one needs
node e2e/run.mjs smoke                                 # infrastructure check, about 30 s
node e2e/run.mjs                                       # every classic scenario except smoke, about 3 min (editing-hold waits 1 min)
node e2e/run.mjs release team-config                   # selected scenarios
node e2e/run.mjs --fixture teamhub                     # every scenario of the TeamHub-shaped fixture
node e2e/run.mjs --fixture teamhub board notify        # selected scenarios of that fixture
node e2e/run.mjs --fixture teamhub --from <ref> upgrade  # the upgrade from an older commit's build to this checkout's
node e2e/run.mjs --fixture teamhub --from <ref>        # every upgrade scenario, each in an environment of its own on that build
node e2e/run.mjs --fixture teamhub startup             # the startup scenario, measured on this build
node e2e/run.mjs --compare <ref>                       # the perf scenarios on that commit's build, then on this checkout
node e2e/run.mjs --help                                # the options and exit codes
pnpm test:e2e                                          # same as node e2e/run.mjs
```

Options:

- `--fixture classic|teamhub` chooses the fixture vault ([below](#what-the-environment-contains)); `classic` is the
  default. A scenario names the fixture it was written for, and a run takes only the scenarios of its fixture: naming a
  scenario of another fixture stops the run with exit code 2 instead of skipping it.
- `--from <git ref>` starts the vault on the build of an older commit and runs the scenarios marked as upgrade
  scenarios, which install this checkout's build into it the way a maintainer does. Each upgrade scenario gets an
  environment of its own that starts on that build, created after the previous scenario's environment is removed, so a
  scenario never starts on the build that an earlier one installed (from 0.1.0-dev.18; before, the scenarios of one
  launch shared an environment and only the first started on the older build). Without `--from`, upgrade scenarios
  are not chosen.
- `--compare <ref>` runs the perf scenarios (`startup`) twice, each side in an environment of its own: first on the
  build of that commit, then on this checkout, and compares the two ([the startup scenario](#the-startup-scenario)). It
  implies `--fixture teamhub` and cannot be combined with `--from`. A plain run leaves the perf scenarios out unless
  they are named.
- `--keep` keeps the environment folder for inspection. Its path is printed. Remove it with
  `node e2e/env.mjs destroy <root>`.
- `--keep-results <n>` removes all but the newest `n` result folders after the run.
- `--sync-json <file>` uses a copy of another `sync.json`, for example the policies planned for TeamHub. The
  `maintainers` list is replaced with `maint`. Only the copy is used; the source file is never written.
- `ORBIT_E2E_TMP=<dir>` puts environments and results somewhere other than `os.tmpdir()`. The harness refuses a folder
  inside a Git work tree, the Orbit Tools checkout, TeamHub, a vault (a folder with `.obsidian`) or the Orbit Labs
  workspace.
- `ORBIT_E2E_PERF_REPEAT=<n>` sets how often the perf scenarios repeat each measurement (default 3).
- `ORBIT_E2E_KIT_BASELINE=<results folder>` makes the `kit` scenario compare the computed styles of every kit control
  with those of an earlier run.
- `ORBIT_E2E_STARTUP_PARTS=<parts>` runs only some parts of the `startup` scenario: a comma list of `starts`,
  `launches`, `interactions`, `propagation` and `idle` (calibration and seeding always run; an unknown name stops the
  run). `ORBIT_E2E_PROPAGATION_TRIALS=<n>` sets its trials per kind of change and state of the receiving device
  (default 3).

Every scenario prints `PASS`, `FAIL` or `BLOCKED`, with one line of evidence for each check. `BLOCKED` means that the
build lacks a feature the scenario needs, such as a missing API or an internal method that a scenario drives because a
background host shows no dialog, and that no check failed before that point. Results go to
`<tmp>/orbit-e2e-results/<timestamp>/` and stay there after the run:

- `results.json`: the environment (`fixture`, `from`, `compare`), and per scenario its status, checks with evidence,
  notes, screenshot paths, timed `steps`, the result of each deferred clean-up (`cleanups`) and what the device reset
  changed (`reset`), with `side` in a `--compare` run; then the scenarios not run, modules that did not load, each
  device's start (`setup`) and the teardown report.
- `perf.json`: after a perf scenario, the machine, every sample per side, the compared rows and the caveats of the
  numbers.
- `kit-computed-<theme>.json`: after the `kit` scenario, the computed styles of the kit controls.
- `run.log`: the console output.
- `shots/*.png`: screenshots. Each scenario takes its own, and a failed scenario adds an `end` screenshot of every
  device it used.
- `<device>-obsidian.log`: Obsidian's output.
- `<device>-console-errors.txt`: console errors, when there were any.

The exit code is 0 when every scenario passed, 1 when one failed or teardown could not be verified, 2 when the only
problems are blocked scenarios, when no scenario fits the chosen environment or for a usage error, and 128 + n when
signal n stopped the run.

### Writing a scenario

A scenario is a module in `e2e/scenarios/` whose default export names its `name`, `title`, `devices`, `fixture` and,
when it needs more than the default, `timeout`; `perf: true` marks a perf scenario and `upgrade: true` one that needs
`--from`. Its `run(ctx)` gets:

- `ctx.check(label, ok, evidence)`, `ctx.note(text)`, `ctx.shot(host, name)` and `ctx.require(ok, reason)`, which ends
  the scenario as `BLOCKED` when the build lacks what it needs;
- `ctx.step(title, fn)`, which times a step into `results.json`;
- `ctx.defer(cleanup)`, for every restore that must outlive the scenario: deferred clean-ups run in reverse order
  after the scenario ends, also after a timeout, each in a scope of its own with its own deadline. A `finally` block
  does not do that: after a timeout the scenario's scope refuses every further host call;
- `ctx.consoleErrors(host, pattern)`, the console errors the host logged since the scenario started;
- `ctx.signal` and `ctx.sleep`, which end with the scenario;
- `ctx.setup`, `ctx.env`, `ctx.results`, `ctx.device(name)`, and for perf scenarios `ctx.side` (`before` or `after`)
  and `ctx.perf` (`record(name, value, unit)` and `sample(name, measure)`).

After each scenario the runner resets every device it used: it clears viewport emulation, closes dialogs, menus and kit
overlays, and restores the theme, the sidebars' state and widths and the plugins it found enabled at the start; what it
had to change is in `reset`. Probes that
several scenarios use are in `e2e/probes.mjs` and `e2e/probe.mjs`.

## What the environment contains

`e2e/env.mjs` creates `<tmp>/orbit-e2e-XXXXXX/`. It refuses any folder inside a Git work tree or the Orbit Labs
workspace. The folder holds:

- `remote.git`: a bare repository on branch `collab`.
- `devices/<name>/vault-<name>`: one clone per device on `collab`, tracking `origin/collab`. Each clone has the Git
  identity `<login>@users.noreply.github.com` in its local configuration. Each device also has its own `home/`, which
  is the HOME of its Git and Obsidian processes, and its own `userdata/`, the Obsidian profile. Git never reads the
  user's configuration: `GIT_CONFIG_GLOBAL` points into the environment and `GIT_CONFIG_NOSYSTEM=1` is set.
- The default devices: `maint` (login `maint`, the maintainer), and `bob1` and `bob2`, two devices of the member `bob`.
- `build/`: the plugins built from this checkout. `build.mjs --out` bundles all ten plugins from their `src/` into
  folders named after the plugin ids in `plugins.mjs` (Orbit Cards: `orbit-tweet-card`); for an older tree
  (`--from`, `--compare`) a plugin that build does not bundle has its `main.js`, `manifest.json` and `styles.css`
  copied as they are, and a plugin folder that tree lacks is skipped. The repository bundles are never rewritten. The builds are committed into the fixture, as TeamHub shares them, and `community-plugins.json` lists every
  plugin of the build, Identity first.
- With `--from <ref>`: `old-src/`, the `Obsidian/` sources of that commit (read with `git archive`, without a worktree
  or a checkout), whose build goes to `build/` and starts the vault, and `next-build/`, this checkout's build, which an
  upgrade scenario installs (`installNextBuild` in `e2e/lib.mjs`: Orbit Sync paused, the three build files of every
  plugin copied, the plugin list and the ignore rules extended for plugins the older build lacked, one commit by the
  device's login, then the sync resumed, which pushes it). The other devices receive the build through Orbit Sync.

Both fixture vaults are synthetic: Chinese and English notes with no real member content.

- **`classic`** follows the layout that TeamHub had when the harness was written (2026-10-23): the collaboration store in
  layout 1 under `Agent/collaboration/` (with `settings.json`), notes in `项目/`, `团队/成员与分工/`, `知识库/`,
  `指南/` and `Archive/`, a hidden `.agents/` folder, `.split-explorer` rules and the lowercase `tools/obsidian/`. The
  first seven scenarios use it.
- **`teamhub`** follows TeamHub's shape since its 2026-11-09 restructure: the store in layout 2 (`Collaboration/` with
  `store.json`, `team/scope.json` and `team/team.json`), agent folders with a capital first letter (`Guides/`,
  `Memory/`, `Tools/`, `Attachments/`, `Archive/`), the Human areas `公司/`, `团队/`, `知识与指南/`, `产品与研发/` and
  `市场与增长/`, `AGENTS.md`, a hidden `.agents/` folder, `Tools/obsidian/protection.json` with protected paths, Orbit
  Split View's shared settings and rules for its three panes, and logs and agent documents tagged `orbit/log` and
  `orbit/agent`, two of which wait for bob's review. The scenarios from 20 on use it.

Both fixtures have `sync.json` (`tools/obsidian/` in `classic`, `Tools/obsidian/` in `teamhub`) with `maint` as maintainer
and the same policies: every plugin `shared` except `orbit-sync` (`local`), Notify with `local: ["schema", "actors"]`,
Split View with `local: ["author", "history"]`, Orbit Cards with `local: ["cache", "settings.cacheSize",
"settings.refreshHours"]` (its post cache, the cache size and the refresh interval stay on each device) and Orbit Projects
with `local: ["source", "openIn", "lastProject"]` (the API base is the team's). Both have a `.gitignore` that shares the
team's Obsidian configuration files and the plugin build files and keeps the rest of `.obsidian/` on the device, and
`.gitattributes`.

Orbit Sync trusts a vault's first `sync.json` only when one of its built-in default maintainers committed it. The
fixture therefore adds `sync.json` in a bootstrap commit under that login (read from `orbit-sync/src/config-policy.js`),
and the file hands the team settings to `maint`. That identity exists only in the temporary repository.

## Screenshots for the members' guide

`e2e/guide.mjs` makes the annotated screenshots of the members' guide in TeamHub (numbered badges on the steps of each
feature) in the same isolated environment, fixture `teamhub`: it starts two instances (`maint` and the member `bob1`),
seeds an invented team through the plugins' own APIs, takes the chosen shots and writes them with a manifest,
`guide.json`, from which `--markdown` prints the page's blocks. It refuses an output folder inside a vault or inside
the TeamHub checkout, and like every run it needs a free block of ten debug ports (`ORBIT_E2E_PORT_BASE`). How to run
it, add a shot and update the pictures after a build is in [the guide runner's page](../e2e/guide/README.md).

## The local stand-in for GitHub

`e2e/mock-github.mjs` answers the GitHub REST endpoints and the GraphQL queries that Orbit Projects calls, for the
`projects` and `startup` scenarios. It listens on `127.0.0.1` only, on a free port, and holds one synthetic repository
(`acme/widgets`: issues, pull requests, comments, reviews, changed files, checks, branches and matching refs);
`startMockGitHub({state, token, rules})` returns its URL and the list of every request it received. It supports ETags
(304), keeps rate budgets per resource like GitHub's (`core`, `graphql`, `search`), and `rules` can delay, hold or
refuse requests (offline, SAML SSO) to test the loading and error states. The token a plugin sends is only compared
with the one the scenario set. The stand-in does not answer the GraphQL mutations of Orbit Projects' one-step actions, so no scenario drives them. Nothing leaves the machine, and no real repository, user or token is involved. The `cards` scenario needs no
server: it replaces Orbit Projects' API with a stub that answers from "its cache".

## How the hosts are isolated

`e2e/host.mjs` starts one Obsidian per device with `open -n -g -j`. Each instance gets:

- the device's HOME, which keeps it off `~/.obsidian-cli.sock` and the user's settings;
- `--user-data-dir=<device>/userdata`, `--use-mock-keychain` (no keychain prompt) and its own
  `--remote-debugging-port`.

The harness opens the vault from the starter window with `ipcRenderer.sendSync('vault-open', …)` and answers the "Do
you trust the author of this vault?" dialog. It then enables the plugins and drives the vault window through CDP:
`Runtime.evaluate` with `awaitPromise`, `Input.insertText` for typing, and `Page.captureScreenshot`. Focus emulation
keeps editors working while the window is in the background.

A test host shows no window and never becomes the active application. Launching in the background is not enough:
Obsidian shows each window itself, and showing a window activates the application, which took the keyboard focus from
the application the user was working in. So, before the first window is shown, the harness installs a small script in
the host's main process (through `@electron/remote` and `vm.runInThisContext`). The script sets the opacity of every
window to 0, makes the windows ignore the mouse, hides the application, makes `BrowserWindow.show()` show without
activating and `focus()` do nothing, and treats every window that the instance creates later (the vault window,
Settings, pop-out windows) the same way. It leaves the activation policy alone on purpose: macOS force-quits an
application that is neither regular nor allowed in the background after about 30 seconds (Background Task
Management), which ended the hosts of two earlier versions of this script. The page does not notice any of it:
`document.visibilityState` stays `visible`, `document.hasFocus()` stays true, frames run at the display's rate,
transitions and observers fire, timers are not throttled, and `Page.captureScreenshot` returns the full picture, so
the scenarios that take screenshots run hidden as well. With `ORBIT_E2E_VISIBLE=1` the windows stay on screen, and a
host takes the focus whenever one of its windows opens.

Every host starts with `-ApplePersistence NO -ApplePersistenceIgnoreState YES`, so that it neither saves nor reads
macOS's window restoration state. All instances of Obsidian share that state by the application's identifier. After a
host had been killed while it started, the next hosts found a restoration record, AppKit put its question about
reopening windows to an application that nobody could see, and each launch waited about 35 seconds for an answer:
longer than the harness waits for the first window ("no Obsidian window target").

A test host cannot put anything into the Trash of the person at the machine. The fixtures set Obsidian's deleted-files
option to the vault's own `.trash` folder, and in every host, visible or hidden, the harness replaces Electron's
`shell.trashItem` in the main process: a deletion "into the system trash" moves the file into
`e2e-system-trash/` in that host's user data folder, which is removed with the environment. Before this, a scenario
that deleted a page with the default option left its synthetic file in the real Trash.

Obsidian 1.15 opens its Settings in a separate window when community plugins are turned on. While that window is open
it is the active window, and every dialog and menu opens there instead of in the vault window, which is why dialogs
seemed not to render in test hosts. `enablePlugins` in `e2e/host.mjs` therefore closes it (`app.setting.close()`) after
enabling the plugins, so dialogs and menus render in the vault window.

Obsidian loads the plugins that `community-plugins.json` turns on by itself, at startup or after the trust dialog's
button, one after the other, and registers a plugin in `app.plugins.plugins` only once its script has loaded. So
`enablePlugins` enables only the plugins that are not in `enabledPlugins`. For the others it waits, at most 60 seconds,
until each is registered and loaded and Obsidian is loading no plugin (`loadingPluginId`), and it lists a plugin that
has not loaded by then as missing. It never starts a second load: in RC6 the harness enabled plugins that Obsidian was
still loading, the second instance replaced the first, its `onload` threw (`Attempting to register an existing view
type`), and bob1's Notify never cycled. The device reset between scenarios and `reloadPlugins` in `e2e/lib.mjs` also
wait until no plugin is loading before they enable or reload one.

Once every device has started (Orbit Sync synced, two settling sync rounds, Notify's first cycle, Identity's getting
started guide decided), the harness keeps each device's start in `results.json` (`setup.<device>.start`: the warnings
and errors it logged since its launch, the size of the diagnostics ring, and the guide's state: its value, whether this
session opened it and whether its dialog shows) and logs one `start —` line per device. Scenarios read it as
`ctx.setup`, so a claim about the start holds however late a scenario runs. Clicks that stand for a person's
(`clickElement` in `e2e/lib.mjs`, the `kit` scenario's) hold the button down for 100 ms, so frames run between press and
release as they do for a hand.

A launch fails when a device's console shows `Plugin failure` during its start, or when Notify, if the launch's
plugins include it, has not finished its first cycle 90 seconds after the start. The run log names the device, the
plugin and its message, `results.json` holds a failed `launch` entry, and no scenario of that launch runs. The harness
does not relaunch the device, because a relaunch would hide a defect that keeps Notify from cycling.

Before any plugin loads, and again after every reload, `window.Notification` is replaced with a recorder
(`window.__e2eBanners`), so no banner reaches the user's screen. After the plugins are enabled the harness checks that
the recorder was installed before any plugin loaded (a vault window that started first is reloaded); when it is not in
place, the run stops before any scenario. The `startup` scenario also sends Notify's test banner after each launch and
requires it to reach the recorder. The clipboard APIs (`navigator.clipboard` and Electron's
`clipboard`) write to `window.__e2eClipboard`, so the user's clipboard is never touched.

Teardown always runs, also on errors, Ctrl-C and SIGTERM:

1. The harness quits the instance through `require('@electron/remote').app.quit()`. Obsidian 1.14 has no `app:quit`
   command: `executeCommandById('app:quit')` returns false, which is why earlier test hosts were left running. The
   1.15.0 package does not contain that command either.
2. It waits until no process with that `--user-data-dir` remains and the port is closed.
3. If either check fails, it sends SIGTERM and then SIGKILL, but only to processes that carry the device's own
   profile path.

The teardown result of each device is in `results.json`.

## Scenarios

| Scenario | Fixture | Devices | What it proves |
| --- | --- | --- | --- |
| `smoke` | classic | maint, bob1 | Two isolated hosts start and load every plugin of the build (ten). Identity resolves `maint` and `bob` from Git. One Orbit Sync cycle on maint pushes a note, and bob1's cycle pulls it with maint's noreply identity and the `docs(sync):` title. Banners are stubbed. |
| `concurrent-edit` | classic | maint, bob1 | Both devices pause and edit the same note: different paragraphs, and one paragraph both changed. After the cycles, both have the same text, the different paragraphs are merged, and there are no conflict markers. Exactly one conflict is recorded, and the receiving side keeps its own words. Notify lists the conflict as a to-do. `api.renderConflict` renders the full and the compact card in Chinese (title `同步冲突`, `@maint`, the three actions) without JSON, hashes or store paths. Resolving with `both` keeps both versions on every device. |
| `same-account` | classic | maint, bob1, bob2 | maint mentions `@bob` and writes a page for bob's review. It commits them through Git while Orbit Sync is paused, dated older than `STALE_MS`, so they are a finished change on arrival and need no `GROUP_GAP_MS` hold. Both of bob's devices show the same activity row IDs and the review to-do. Reading the row and archiving the to-do on bob1 (`api.markRead`, `api.archive`) writes `Agent/collaboration/accounts/bob/notify--<device>.json`. After one sync, bob2 shows the same read and archive state, and the whole activity list (IDs and read flags) is identical on both devices. |
| `editing-hold` | classic | maint, bob1 | maint types in one section over four sync cycles, including a mention that it deletes again. Every cycle reaches bob1, but bob1 shows no row and no banner while the session is open. maint's commits carry one `Orbit-Editing:` session for the note. After the session ends and `HOLD_MS` passes, bob1's inbox shows exactly one entry (rows are folded into clusters as the inbox shows them, so an edit and a mention of one change count once) and exactly one banner, sent after the session. The deleted mention never notifies. |
| `split-drag` | classic | maint | With the Agent pane unfolded first (it starts folded since 0.1.0-dev.5), a note dropped from the Human section onto a folder row in the Agent section moves into that folder on disk, the target folder is highlighted, and the note is then listed only in Agent. A note dropped on `Archive` moves to `Archive/<its path>`: `Archive/项目` is reused, only the missing folders are created, and no folder is duplicated. Two undos reverse both drops exactly: the files go back, the created folder is removed, and no `workspace` property is left. |
| `team-config` | classic | maint, bob1 | With the Agent pane unfolded on both devices, maint turns Split Explorer's Show hidden items off and opens the local graph in the right sidebar. maint's sync writes `tools/obsidian/plugins/orbit-split-explorer.json` (`showHidden: false`) and `tools/obsidian/layout.json` (with no search queries in it). After one sync, bob1 applies the setting live in the same plugin instance, so `.agents` disappears. The team layout applies only at startup: bob1's sidebars stay as they are, `api.status().teamLayoutPending` is true (the status panel shows `团队布局已更新 · 下次启动时生效`), and the `orbit-sync:apply-team-layout` command then adds the local graph and clears it. bob1's own `author` stays. |
| `release` | classic | maint, bob1 | maint commits a release record (§2.3) with its fix record and update guide. bob1's Notify shows one release activity row, `maint 发布了 Orbit 协作套件 0.0.3`, at most one banner, and, in the To-do tab, the to-do `更新到 Orbit 协作套件 0.0.3` with the buttons 查看更新说明 and 复制更新提示词, and `restart` (重启 Obsidian) among `api.actions(id)`. The record carries the optional `prompt` field, with the same text as the guide's ```` ```text ```` block, and copying yields exactly that text. A record that bob commits, even one with `"by": "maint"`, produces nothing on maint. |
| `projects` | teamhub | maint, bob1 | maint binds `产品与研发/示例项目` to `acme/widgets` of the local stand-in through `projects.set`; the binding file is written under `Tools/obsidian/` and reaches bob1 with one sync, and bob may not change it; the API address (`apiBase`) stays on the device that set it, so the scenario points each device at the stand-in. Nothing is requested from GitHub before bob1 connects; a token whose account is someone else's is refused, naming both accounts and not quoting the token; bob1 then connects with a pasted test token as `@bob`. bob1 lists pull request #3 with "review requested", and a second refresh sends `If-None-Match`. The body shows from GitHub's HTML with the `<script>` gone, the `<img>` as a link with its alt text, `![[x]]` as text and no attribute from GitHub kept. Approve posts one review with the token; afterwards the row stays under "Related to me" and reads approved, also after a refresh. Publishing creates the branch `docs/<slug>-<date>`, puts the file without the suite's properties, opens the pull request and records the publication in the store (`Collaboration/records/publications/<id>.json`, which reaches maint with the sync), while the page gets no `orbit_published`. Before bob1 connects, no card address is answered. A repository address, a commit address and a pull request's sub-page each cost one GET with the token and answer `kind: "repo"`, `"commit"` and `"pull"` with the fields Orbit Cards draws; a second call and a short commit SHA answer from the device cache with no request, and the cached commit has no `files`. With no `docs` in the binding the proposed path is `docs/human/zh-CN/项目说明.md` for the Chinese page and `docs/human/en-US/Overview.md` for an English page, which is published there with a card's width removed and an escaped pipe and an ordinary link kept. With a rule that keeps the folder to maint and `enforce` on, publishing the page from bob1 is refused naming `@maint`, through `publishPage` and through the command (its notice), and nothing reaches the stand-in; the rule and `enforce` are reset afterwards. Nothing read from GitHub reaches the vault, the GitHub cache is ignored by Git, and every request went to the stand-in with the token. |
| `cards` | teamhub | maint, bob1 | A link titled "card" to a GitHub issue renders a card from a stubbed Orbit Projects API, with the title, the issue number and the state, while a link inside a sentence stays a link. The card menu's "show as link" removes the title, and Reading view shows no card any more. A GitHub URL pasted on an empty line becomes the short card link, pasted inside a line a short link without "card"; only the line that holds the link alone shows a card in Live Preview, and one undo removes the whole pasted link. The request policy refuses `http://127.0.0.1`, `https://10.0.0.5/x`, the fake-IP range (`https://198.18.0.1/x`) and `file:///etc/hosts`, and a web card whose host resolves into the fake-IP range shows its refused state, decided by the address before any request. Resizing, with real mouse input through CDP and the cards' data seeded into the card cache or answered by the Projects stub (the device's switch for network requests is on meanwhile): every card kind (X posts with and without media, a GitHub issue, pull request, repository and commit, a web page) at its minimum width (X 280 px, link cards 240 px), at the default 550 px and as wide as the column, with nothing sticking out of a card, photographed in the light and the dark theme. In Live Preview cards start at the column's edge, only the hovered card shows its handle, a drag changes the width live while the card keeps its element, the release writes `\|<width>` into the link text with the cursor where it was, one undo restores the width, a plugin reload shows the saved width in both views, a double click on the handle removes it, and a bare X link becomes `[X @sample\|<width>](url "card")` in one undoable edit. In Reading view a drag writes through the vault, a write right after an edit above the card lands on the card's own line, and a centred card shows both handles, sits in the middle of the column and grows by twice the drag of its start edge. Edit rules (the scenario also uses `bob1`): while maint enforces the folder owners' rules on a folder of its own, bob1's card of a note there shows no handle in Live Preview or Reading view, the switch and the resize are refused with a notice that names `@maint`, the note stays as it was, and the handles come back once the rules are lifted. Agent requests on maint: `cards.switch` shows a link alone on its line as a card and as a link again, `cards.resize` writes 480 into the card's link text and `width: null` takes it out, `cards.refresh` answers how many cards of the note it asked again, and a line without a link alone on it is refused with `not-found`; the step takes the lines of the link and the heading from the note's text, because Identity adds properties above the text of a note created through `vault.create`. |
| `split-view` | teamhub | maint, bob1 | On both new devices the middle pane opens once Orbit Sync has applied the team's switcher, in the first session. New note from the middle pane lands in the folder clicked there, not next to the note opened in the upper pane, and New folder from a pane's empty area lands in the pane's folder, not at the vault root. bob may not create at the vault root or inside the protected `Guides/`, and nothing is created there. The Agent pane starts folded on both devices and its stored size stays as it was. A saved split is written to `Collaboration/log/explorer/`, no `.split-explorer-history/` folder is written, and no list shows the history file. A folder's tooltip names the owners of the folder above with 继承自 and the duty, a folder with a rule of its own names its owners first, and the tooltip is empty once the rules are gone. 待审阅 on bob1 counts every page that waits for bob, of any kind, in the upper pane (the vault root's page included) and the middle pane, and leaves out pages that wait for maint only, approved, archived and unreviewed ones; each count is the length of its list, the two add up to the Board's Reviews tab count less the page in the Agent section, which 待审阅 leaves out as the code behaves until the maintainer decides, and the lists hold exactly the Board's pages less that page; on maint the counts add up to the Board's too. On, the tree is hidden and the list draws 30 rows, then the rest when its end comes into view, in the tree's order, with 需修改 and 第 N 轮 chips, the button pressed with the count and 日志 and Agent 文档 disabled; ↓ moves through the list and not the hidden tree, Enter and a click open the page, and the open page is marked. An edit of a waiting page's text asks Identity nothing. Each change shows within 2 s: a request for changes, an approval, reviewers added and removed, a move between panes, a rename, a move into the archive, a deletion and a review requested on a new page; after a sync the page bob sent back waits for maint, and its revision returns to bob1 in round 2 within 3 s. With nothing waiting the list says so; off, the tree comes back with its scroll position, first row, open folders and switches. The command 显示待我审阅的页面 lists the upper pane's pages, and without Orbit Identity the switch is hidden and comes back with the same counts. A new request for review (`api.reviews.request`, bridge `review.request`): after maint approved a page, bob, who is not its reviewer but may edit it, asks again; the page reads pending in the next round with the banner 待 maint 审阅, on bob1's disk and, through one sync, byte for byte on maint's; maint's 待审阅 counts it, its review row waits for maint and Notify shows maint a new review to-do (a new ID). Asking again while it is pending, through the API and the bridge, changes no byte. On a page bob may not edit (owned by maint, open to its participants) the request is refused with the reviewers-only message and the file stays as it was. |
| `board` | teamhub | maint, bob1 | On bob1, Related to me lists the mention of bob and, since 0.1.0 with **Include @all** on by default, the `@all` paragraph, which disappears when **Include @all** is turned off (kept in the device's local storage, `data.json` unchanged), and leaves out an inline to-do assigned to maint in a note bob owns. A mention that bob1 converts is listed once, as the task. The To do column of the board layout draws 30 cards and more when its end marker comes into view; in a Board opened again, the list draws its To do group in pages of 30 (two pages when the group's end is already within reach) and the next page only once its end is in view. `task.create` accepts `parentId`, `related` and `children`, and bob1 shows the same relations after one sync. A whiteboard move is saved through `board.layout.set` into maint's own file under `state/boards/default` and reaches bob1; the whiteboard's controls sit in the header's second row. Connecting two cards as subtask sets the parent; an edge that would close a cycle is refused with a message, writes nothing and keeps the refusal on the card. On a seeded board (a roster of four members, 60 tasks over five statuses with priorities, labels, projects, due dates and subtasks, three votes, three discussions and three pages under review, of which the votes and discussions are only noted): the four layouts switch and persist in local storage, also after the Board is reopened, and never in `data.json`; priority, due date (date picker), assignees and status set in place write the task while the list and the other rows stay (the status change moves the row to its group); the table's headers sort by due date and priority both ways; Display groups by assignee; two filters show two chips and removing one keeps the other; the Project column hides and comes back; a folded group stays folded after the Board is reopened; at 600 px the header is one 36 px row with controls in More; Display shows its label while hovered; the header stays one row on every tab at 1,200 and 600 px in both themes; Display fits a 900 px window; New task, opened for real in a window 800 px tall, stays in the window and shows its footer, and every field scrolls into reach above the sticky footer, those behind 更多字段 once that disclosure is opened; Cancel, clicked by hand, closes it and creates no task; no console error comes from the Board. Screenshots of every layout and tab at both widths and themes, the edits, the popovers and the narrow header. |
| `notify` | teamhub | maint, bob1, bob2 | A normal start logs no `notify.failed` on any device (read from what each device logged up to its first Notify cycle). The Read pane draws 30 of 80 rows and more once its end comes into view; the inbox header is one 36 px kit toolbar row with the 动态 / 待办 switch and its rows carry `data-kind`. A click on an edit row whose note was renamed afterwards opens the renamed note and marks the row read, and with `openIn` set to `tab` a row click opens a second tab. Team activity on bob1 lists the page maint created and the page maint edited (a body change) under maint, leaves out bob's own edit and shows both page names; 全部标为已看 writes the visit marks and the view then shows its empty message, the board writes no file other than bob1's Notify account-state file (diagnostics files and Orbit Sync's saved tabs aside), and after one sync bob2's board shows nothing new because it reads bob1's marks. With three days of Git activity by alice, carol and maint (commits dated over three days, a move, an archive move, two deletions, three images) and maint's comment, vote, closed decision and completed task, once all of them reached bob1 (the scenario waits for the records and for the moves and deletions, which arrive in a later commit, and notes both times), the feed holds at least 40 rows, newest first across members; eight answer.md files in sibling folders are one row that unfolds to the eight files with their folders; a page named index shows its folder; the moved page shows where it lives now and the archived one is absent; two deletions and three images are one row each; the comment, the vote and the completed task say what happened and open the page, the decision and the task (Notify's `openDecision` and `openTask` recorded); every edited row offers 查看改动 and the range popover offers its four ranges; the view is photographed at 1,000 and 600 px in the light and the dark theme with one 36 px toolbar row, one time and one folder column edge, rows of at most two lines and no sideways overflow; the member filter and the type filter work and stay after the view is opened again, and a folded group stays folded. After a change of properties only, the page has no row and the start check agrees with the view. Part E: with 包括我自己的 on, bob's row of a page maint renamed after bob's edit says what bob added, a member folder's marker file is no one's attachment, and with alice chosen the switch adds bob's own rows and no one else's; a reload of Notify (disable and enable) after the board was in front for six seconds asks for no visit, leaves the visit marks as they were and logs no `notify.failed`, while closing the board after a real look records the visit; a page alice edited and maint deleted, and a page alice edited and deleted, are each listed once, as the deletion; at a start, a failure that passes (Identity not ready yet) waits quietly for the milestone `identity:reminders` and any other failure is logged at once; in the inbox at 280 px in a 1,300 px window, with a vote of three options waiting, no line of a row's meta line starts with its separator dot (Activity and To-do), and each open section that shows all its rows ends where they end (the next header 21 px below the last row's last line: row padding, pane padding and divider). |
| `identity` | teamhub | maint, bob1 | The getting started guide opens by itself as a dialog on a device of bob's (bob joined in this run; with bob2 in the run both may open it before either sees the other's record) and not on maint, as the start record shows; while it still shows on bob1 (in a full run split-view has reloaded Identity there, which closed it), its closing button closes it and records done or dismissed. 规范全部文档属性: the dry run reports a non-canonical note and changes no file, bob may not apply, maint's apply changes only the front matter bytes in one commit, and a second dry run reports no change. 重建缓存并清理: `maintenance.status` lists an installer backup older than seven days, and `maintenance.clean` removes it and nothing else (not the workspace's parse cache beside the index snapshots), changing no tracked file. Owners and permissions: a rule maint writes reaches bob1 with one sync (`access.check` names maint as owner) and bob cannot change the rules; with `enforce` off bob1 shows the bar and bob can type, with `enforce` on the note is read-only on bob1 and writable on maint; the folder's history lists maint's and bob's editing sessions and the rule change as a permission change. |
| `workspace` | teamhub | maint, bob1 | A note with an invalid `orbit_due` is quarantined on both devices without a whole-index diagnostic, the Board stays writable and tasks can be created meanwhile, and fixing the note lifts the quarantine. An idle minute of sync cycles and scans raises `workspace.revision` on neither device and draws no Board list. `history.compact`: the dry run reports and writes nothing, a member cannot compact, maint's pass runs with Orbit Sync paused and lands the packs, the `history-compacted` record and every removal in one commit, the history shrinks by more than three quarters of what the scenario's own old records took (the store also holds the history of the scenarios before it), and one sync later bob1 lists the same changes and actions for the task, from fewer records, with no workspace diagnostic. bob1's task file, padded above 256 KiB, rolls its closed tasks into one period page in one commit and keeps none of the padding, ending under 256 KiB and at most 4 KiB above its size before the padding, the rolled IDs resolve on both devices, and a reopened task returns to the task file and stands in exactly one of the two files. |
| `upgrade` | teamhub, `--from` | maint, bob1 | Both devices start on the previous build, running exactly the plugins of its tree, and the previous build creates a task for bob. maint installs this checkout's build in one commit and runs exactly the plugins of this tree; this build reads the old task with the same ID and creates a task related to it, which bob1, still on the previous build, lists. bob joined in this run, so the getting started guide shows on bob1 as a dialog: while it shows, bob1 keeps the previous build and Orbit Sync's updated plugins wait for an idle moment. Once bob closes the guide with its closing button, bob1 loads this build by itself within two minutes and runs exactly the plugins of this tree, with both tasks and their relation. Both devices end synced, with device records that name this build, no console error on either device and no error-level diagnostics on maint. |
| `access-sync` | teamhub | maint, bob1 | With `enforce` on: an edit of a ruled note written outside the editor is held on bob1 (listed with its owner, the status bar's 「1 处修改没有权限，未同步」, the note keeps bob's text and stays modified, maint never gets it); a vote with its block and ballot, a comment, a review step and the link update of a rename bob may make go out. A pull into a held note open in a tab, where maint rewrote the same paragraph and added to another: maint's addition is merged in, bob's paragraph stays, the open editor holds the merged text, and one conflict record stays in bob's `.git/orbit-sync/held-conflicts/` (counted in `sync.access`, no card in the store). A pull that deletes a held note open in a tab: bob's file stays at its path, untracked, without a conflict copy, held as a new file with the status note `orphan`; maint does not get it back. A grant publishes the held edit by itself; turning `enforce` off publishes the rest, and the held note goes out with its conflict record (maint gets the card). Discard keeps bob's version in `.git/orbit-sync/kept/`. A local `access.json` grants nothing and is put back; a commit made with Git by hand reaches maint's list of commits that crossed the rules and nothing is reverted. With a broken rules file the rules before stay in force: the held change stays held, the status names the file, and it goes out once maint has repaired the file and turned the rules off. |
| `changes` | teamhub | maint, bob1 | A scratch clone in the environment writes a note that maint, bob and carol changed twelve times (Git commits with their identities and dates, one of them only front matter, two overlaps in time) and pushes it; both devices pull it. On bob1, with the last look 30 minutes back: the comments margin's changes button opens the view in a tab of the main area, in front, named after the note in its tab and header, on 自上次查看 with the aggregate selected and the three newer changes; with 全部 the rail shows the twelve nodes with their editors newest first, and the two changes made while another member was working sit in a second lane with fork and join edges; a click shows one change, Shift-click a range of five as one net diff whose blocks name their members and headings; the member filter keeps only carol's hunks and dims the others' nodes, and a second click clears it; maint's front-matter change shows property chips and no line, and 含属性 shows its lines; a 74-line unchanged stretch unfolds 20 lines per click; the view is photographed at 1,200 and 700 px in the light and the dark theme with one 36 px toolbar row, side by side at 1,200 px, and with chips; 在笔记中高亮 opens the note and flashes the passage; team activity's changes action shows the same tab (the scenario calls the board's own handler when it finds no row action); with Orbit Notify off the view registers and opens from the margin, with Orbit Comments off it does from team activity; when the plugin that carries the registration unloads, the next owner takes it over. The case with no owner left (the type unregistered and the tab kept as a placeholder) is not reached: the other owners are loaded again by then. |
| `kit` | teamhub | maint | A gallery of every helper of `ui-kit.js`, built in a tab of the test host (the scenario evaluates the module and its relative requires in the page, with Obsidian's `Scope` and a stand-in `setIcon` that takes the icons from Obsidian), is photographed in the light and the dark theme with the tab 1,000 and 600 px wide, with an expanding button hovered, the Display popover open, a toolbar's More menu open and a group folded, plus five 2× close-ups. Buttons are 24, 28 and 32 px high, icon buttons 28 and 24 px, a segmented control 28 px and a toolbar 36 px; an expanding label is 0 px wide at rest, wider while hovered and folds back; the segmented thumb moves to the chosen option; the popover opens 8 px from its anchor with focus inside, Escape closes it and returns focus, and its document and window listeners are gone once it is closed; in Identity's member picker, a real dialog, Escape closes only the popover and gives the focus back to its anchor, and the next Escape closes the dialog; a 360 px toolbar folds into More and stays one 36 px row, and More, clicked by hand, lists what folded; six tabs in a 240 px toolbar scroll instead of being cut off, keep the chosen tab and the counts in view, its end step shows hidden tabs, and the arrow keys reach every tab, each scrolled into view; a folded group's body is 0 px high and hidden; the kit sweep's additions have a section of their own, with checks that a trailing chevron turns over while its button is expanded, a link wraps inside its sentence, value chips have only the parts they need, and the avatar filter toggles members by avatar and in its +n popover, dims the others and clears; meta lines have a section too (one line, the same line drawn by the separator rule before 0.1.0-dev.6, the line wrapped at 200 px, and a card's meta line with a plain item), measured in both themes at both widths: no item draws a separator before it, no wrapped line starts with "·", a separator stays on the last line of its item, and on one line every item and the line's end sit within 1 px of where the old rule put them, at the same height; from 0.1.0-dev.7 the scenario also loads `ui-widgets.js` and `ui-charts.js`, and the gallery's section of widgets and charts holds a home-screen grid with a tile of each size family, figures and every chart on synthetic numbers (with the statistics dashboard's additions: legend keys with icons and totals, rows that a table's `decorate` marks, small figures in a row of facts and a change shown as a multiple) and a second grid in edit mode: the grid packs its tiles in columns (an even count from five up) and every chart draws; from 0.1.0-dev.12 the gallery also holds the kit's loading parts, overlays, controls and structures, among others: no spinner shows outside a busy control or tile, a floating panel opens 8 px from its anchor and Escape closes its inner menu first, a toast carries its **Undo**, an action bar is invisible at rest and shows while its row is hovered (the row is scrolled to the middle of the view and hovered at its centre once that point hits it; the evidence names the point, what it hit and whether the row matched `:hover`), and dragging a list row by its grip shows one drop line and moves the row below the third (the press waits until the grip's position is stable over a frame and the point hits it; the evidence names what the press hit and the pointer events that arrived); no console error comes from the kit or its widgets and charts. |
| `undo` | teamhub | maint, bob1 | Text typed in Live Preview and undone 0.45 s later stays gone in the editor, the view's `data` and on disk for 6 s: after a wait, after Obsidian's own Reading-view toggle 60 ms later, after an Orbit Sync cycle between the undo and the editor's save, and after a pull of bob's change to the same note and to another note (bob's changes arrive; bob1 writes only once its vault lists the pulled notes, up to 15 s, and a cleanup resumes maint's sync, which the scenario pauses, also after a failure). Orbit Sync's merge of an open editor after a pull, with its race placed by a hook around Git's fast-forward (Obsidian's reload held until the hook ends): an undo right after Obsidian's save, which landed after Git's write, stays undone with bob's change (failed on 0.1.0-dev.5), typing whose save Git's write overwrote comes back with bob's change, and text typed right after the merge read the editor (placed by a wrapper on the session's read) survives in the editor and on disk with bob's change (lost on 0.1.0-dev.5). Every write to the test notes is recorded with its caller. `ORBIT_E2E_UNDO_PASSES=all,none,single,d1` runs the diagnosis instead: the sequences above apart from the typing race, plus a switch to Reading view inside Obsidian's 10 ms window, a key pressed while the main thread is busy and an undo after another tool's change, with all plugins, with every Orbit plugin disabled and with one plugin at a time (details in `undo-diagnostics.json`). |
| `sweep` | teamhub | maint | Every dialog and view that the kit sweep moved onto the UI kit opens in the vault window (`app.setting.close()` first) and is photographed in the light and the dark theme, some at 600 or 1,600 px and as 2× close-ups. Phase A: the decision card with its thread, Browse decisions, the decision dialog with its thread and the armed delete, the change history, New decision with More settings, the date picker, the member and task pickers, the quick vote, a Board task's thread, a note's margin thread and the same thread in the comment popover, the reminders dialog, the Orbit Board view of a Base, Orbit Projects' list, item, **Connect GitHub**, **Publish** and settings, and Diagrams. Phase B: the margin's header (forced to show), a new comment's draft, the folded chip, the selection action, a note in Reading view whose paragraphs precede a table, a code block and a card, Identity and members, the member card, a new note, a member's profile, a document's priority and permission, the owners dialog (both pages) and bar (drawn once with a stand-in verdict, since a maintainer may edit everything), the getting started guide, the two maintenance reports and the settings of Identity and Comments; and Orbit Sync's status panel, drawn once with two stand-in held changes and two held deletions (nothing is written), its discard confirmation (left through Cancel) and its settings. Every button carries a kit class or is a listed exception; one-line kit buttons are 24, 28 or 32 px high, in threads too (the Board's task thread is only noted); in Reading view the table, the code block and the card stand where they stand without the passage action, while the old float rule pushes at least one of them down; dialog footers keep the kit order (after the spacer only quiet or secondary buttons and the primary one last), Orbit Sync's too; the hooks are there (`data-action`, `data-option`, `data-field`, `data-source`, `data-tab`, `data-scope`, `data-step`, `data-topic-id`); 暂停 and 立即同步 carry `data-action` (`pause`, `sync-now`), Sync now is the panel's primary action, the held changes and deletions carry theirs, and the discard confirmation keeps the change on Cancel (`keep`) with the red confirmation on the right; the guide's closing button reads 关闭指南; the owners dialog's tabs sit on the page's divider with the kit's section gap and the page has one notice; the member card's 历史别名 (drawn once with a stand-in alias) keeps the section spacing and divider; Orbit Projects writes its times as the suite does; an item's checks and files are the kit's disclosures; Split View's button for a new note carries `data-action="new"`; no console error comes from these surfaces. |
| `startup` | teamhub, perf | maint, bob1 | Measures starts, view opening and switching, typing, propagation between devices in three states of the receiving device, and an idle minute on this build, or on both builds of `--compare`, and checks them against `e2e/perf-budget.json` ([below](#the-startup-scenario)). While no open note holds a `mermaid` or `orbit-folders` block, Obsidian has not loaded Pele. |
| `stats` | teamhub | maint | The statistics dashboard shows no tile spinner after Orbit Sync, Orbit Projects or Identity reload, reaches one end state after quick range clicks, ends a load that never answers with **Retry**, and keeps the heatmap's data through a resize. |
| `host-probes` | teamhub | maint | Observations for plugin owners, not claims about the suite: how Reading view renders a fence indented 6 spaces under a task item, and whether a detached `<img>` starts loading. |
| `qa-reported` | teamhub | maint, bob1 | The defects the maintainer reported in the 0.1.0 round, as checks that fail until their owners fix them (qa-1 to qa-4): with real mouse input through CDP, folding Split View's Agent section keeps the upper/middle boundary within 1 px, unfolding restores its length, a drag of the other boundary while it is folded keeps its length, and the team layout file carries no section dimensions; a requestAnimationFrame recorder finds no frame in which the Author row lacks its people control while the member picker adds a member, Add property suggests `Author`, and the focus stays in the Author row after adding it by keyboard; a note created with `createNewMarkdownFile` while the Agent pane was the last active explorer keeps exactly the seven properties; and a Human page, `AGENTS.md` and an Agent-area page show a history button and a comments button at rest in Live Preview and Reading view. |
| `qa-board-notify` | teamhub | maint, bob1 | Both devices close the newcomer guide (it opens over the window for a new member) before the interface is used. maint seeds a page mention (a commit ten minutes old), a task, a vote with its @ line and a comment that mentions bob, plus a page with only a mention; on bob1 the Board's tabs and Notify's lists classify and count them alike (the vote's @ line is not a second mention, a comment mention sits in one category, a held mention is on both or neither) and Notify's to-dos equal the Board's tasks, reviews and decisions. A frame recorder keyed by `data-key` follows one arrival (a comment and a task in one pull show as a new row or a row updated in place; no row with unchanged content re-created, none drawn twice, no jump over 40 px) and one archive by a real click aimed at the button that `elementFromPoint` finds there (the click lands on that row's 归档; the row fades, goes or changes section within 100 ms of the click event; no jump over 40 px). Notices (`notify.notice` with an agent) to everyone and to bob show the three agent tags in bob's open inbox; after maint withdraws one, it leaves the open inbox without reopening it and the Board's 留言板 count equals the notices Notify lists. |
| `qa-lifecycle` | teamhub | maint, bob1 | Pages with a task (`note`, `links`), a vote and a document comment: after a rename Obsidian's links, the task, the vote, the comment read model (`comment.threads`) and the Posts topic of `comment.query` follow, and within 10 s of the sync the rows the Board draws (`visibleTasks`, `visiblePosts`; not its stored records, which keep their history) and Notify name nothing under the old path; after a move into `Archive/` through the impact dialog the Board shows the task archived, `comment.threads` gives the thread the archived state, the vote records it and a link to the page shows its state chip; after a delete through the member's prompt (`fileManager.promptForDeletion` and the impact dialog) the vote records it, the Board draws no live row, `comment.threads` lists the thread with its page's state or the thread is gone, and `lifecycle.scan` finds no dangling pointer or orphan. A page with a parent task and two subtasks, an image and a comment checks the archive chain on the Board, the impact's link list, the attachment leaving with the page without a partial operation (`lifecycle.scan`) and the dialog's texts. Deleted test pages stay in the vault's `.trash` (`trashOption: local` for the scenario). |
| `qa-bridge` | teamhub | maint, bob1 | The agent CLI (`node agent.mjs --vault --path --input`) against the test instances. Each instance's own CLI switch is turned on (`ipcRenderer.sendSync('cli', true)`, restored afterwards), and the `obsidian` CLI run with the device's HOME must name the device's own vault, or the scenario is `BLOCKED`. Checks the reference's invocation and bare results, the documented parameters of four common operations, that every read operation of the reference refuses an unknown parameter and names it, and that each refusal (paths outside the vault, in `Archive/`, `私有/` and protected folders, maintainer-only operations for a member, ranges, lengths, an unknown operation) carries the stable code the reference documents. Needs the `obsidian` binary of `/Applications/Obsidian.app` on `PATH`. |
| `qa-accessibility` | teamhub | maint | Real key events through CDP, roles and names from `Accessibility.getPartialAXTree`: the New task dialog is a modal dialog with its title, and Tab from its title reaches Create without writing tab characters into the description; the keyboard reaches the Author row's choose button and opens the member picker, whose remove button is at least 24 px; the Board's More menu takes the focus and gives it back on Escape; every button of the Board, the inbox and team activity has a name; team activity's focusable rows have a role and a name; nothing moves under `prefers-reduced-motion`. |
| `qa-visual` | teamhub | maint | The Board's five tabs, team activity, Orbit Projects, the inbox's activity and to-do, Browse decisions, Orbit Sync's status and the owners dialog in the light and the dark theme at 640 and 1,240 px with both sidebars folded: 48 screenshots, and for each nothing sticking out sideways outside scroll containers, no two visible (hit-tested) controls overlapping and no interface text left in English. |
| `board-notify` | teamhub | maint, bob1, bob2 | maint assigns bob a task, opens a vote bob may answer, an agent of maint leaves bob a notice through `notify.notice` and maint posts an announcement from the message board. On bob1 every Board tab on Related to me shows the number of its Notify section (tasks, decisions, reviews, mentions, discussions, message board); the message board shows the announcement and the agent's message (by their audience, `data-audience`), the latter under its three tags, which wrap inside their row in a 260 px Board and a 220 px inbox; the notice's text shows in Notify; keyboard focus and the accessibility tree reach the tab and New notice; Archive on a row (it marks the notice read) reaches bob2; a task done elsewhere settles by itself and both numbers drop; a vote cast from the to-do's option button leaves the Decisions section on both surfaces; the settled task waits under Archived with its end state; a withdrawn notice leaves the board. Screenshots in light and dark. |
| `notify-motion` | teamhub | bob1 | 35 unread mention rows; a frame recorder reads every frame while a row is put away: the leave starts within 50 ms of the click, the row keeps its place while it fades over several frames, only then do the rows below glide up through positions in between, no frame takes longer than 50 ms (also when 34 rows go at once), a row arriving meanwhile is drawn once, and with reduced motion a row goes at once. |
| `notify-hidden` | teamhub | maint, bob1 | Notify with its window in the background. The harness launches Obsidian with `--disable-backgrounding-occluded-windows` and `--disable-renderer-backgrounding`, so hiding or minimizing the window leaves the page visible; the scenario first tries `hide()` and `minimize()` and otherwise makes the page hidden itself: `document.visibilityState` reports `hidden` and `requestAnimationFrame` never calls back (0 frames). While hidden, maint mentions bob in a comment and gives him a task: Notify runs a cycle, `notify.list` holds the mention and the to-do, and a banner is requested. Shown again, the open inbox draws the mention within a second. Then bob1 reloads with the page hidden from its first script on, and Notify finishes its first cycle without a frame. The window and the page are given back at the end. |
| `board-tabs` | teamhub | maint | The Board at 760 px shows its six tabs whole with their counts; at 240 px the tab strip scrolls inside the header (the main action and the other controls first fold into More): the end step brings every tab into view by pointer and a click opens the message board; Home, End and the arrows choose the first, the last and the previous tab, each scrolled into view; after a width change the chosen tab stays in view; the steps show their chevrons over an opaque face. Screenshots at both widths, with 2× and 6× close-ups. |
| `board-message-board` | teamhub | maint | An agent of maint leaves maint three notices (`notify.notice`), one long with a heading, bold, code and a list and naming a page. Board's tabs run 任务, 决策, 审阅, then 提及, 讨论, 留言板 with a wider gap before 提及, and Notify's To-do and Activity panes follow that order. On the message board the notices sit under 今天, Sent and Archived stay folded; a click opens a row in place with the whole text rendered as Markdown (not raw, not cut) and who sent it and to whom, marks it read in Notify and keeps it in place, without opening the page; a second click folds it; Enter and Space open and fold a focused row and keep the focus; the jump button is hidden (opacity 0) while the pointer is away and the row has no focus, shows on hover and when Tab reaches it from the row, has a name and opens the page on Enter; Archive moves a row under Archived with its day, Archive {count} read moves the rows read on the visit, Mark as unread brings one back; To me, To my agents and From me are three compact named toggles that cut no other label, and To my agents alone hides maint's own notices; at 300 px an opened row wraps inside the Board; in an open, hovered row and in a plain row at full width and at 300 px every chip lies whole inside what is painted (sample points on its edges hit the chip, no ancestor clips it); with Archive {count} read shown, no filter label shortens at 760, 512 or 380 px (the side panes folded) and the archive button gives way first, to icon and count with its full name as its name; at 380 px, after counts change while 留言板 is chosen, the strip's thumb sits on 留言板 and 留言板 stays whole in view; no error of Board or the kit. Screenshots of the tabs, the board, an open row and the jump button hidden, hovered and focused (2×), the archive, the toggles and the narrow Board. |
| `board-notify-keys` | teamhub | maint | In the New task dialog Tab walks from the title through every field (15 stops) to Create without staying in the description or typing into it (qa-12); the first Escape in the description moves the focus to the next field and keeps the dialog and what was typed, the next Escape closes it; in the inbox, the divider between two open sections is a focusable separator with its value, and the arrow keys resize the sections (qa-13). |
| `notify-edits` | teamhub | maint, bob1 | maint edits a page that bob owns twice in a row (commits carrying editing trailers, so the feed holds each for one minute): the first edit arrives as one row in bob1's Edits, the second joins that row, which then covers both, from before the first edit to after the second; opening the row by keyboard opens the page's edit history with both edits selected. |
| `notify-comments` | teamhub | maint, bob1, bob2 | An agent of maint comments on a passage through the bridge (`comment.post`, naming bob); bob2 shows the comment as a card without a refresh: the three agent tags, the text, the passage and its place (heading path and line); a click opens the note at the thread with the Comments sidebar; the card, now read, keeps Reply, and bob's reply from the card reaches maint in the same thread. |
| `notify-identities` | teamhub | maint, bob1 | An agent of maint with a long harness and model reports to maint in Chinese and in English; an agent of bob posts one notice to maint, two agents of maint and every agent of bob: the notice keeps the 0.1.0-dev.18 fields with `to` = member logins and an address record names the four identities; at right sidebar widths of 240, 280, 320, 360 and 420 px no text of a card overlaps another or leaves the card, and no chip carries a native tooltip (pictures `cards-<width>`); maint, maint's Claude Code/Opus 5.5 and maint's Codex/GPT-6 each see the notice unread, two of them acknowledge it and the third stays unread; every agent of bob sees it and bob the member does not; the board pages with a cursor and `notify.identities` lists the agents; a reply of bob's agent in maint's thread is on maint's board with its thread (`notify.get`), its card offers Resolve to maint, the resolve reaches bob1, and a click opens the note at the thread. |
| `comments-select` | teamhub | maint | Structure selection as stable as a text selection, in Live Preview, Source mode and Reading view: the frame sits in the note's own scroller (CodeMirror's scroller, the Reading view's scroller), keeps one rectangle over 12 frames at rest and under eight 1 px pointer moves, and keeps its offset to its block in the same frame as a scroll and after it. A click inside the selection keeps it, a click on another block selects that block, Shift-click joins blocks into one frame, a drag from a paragraph to a table cell takes every block between, a click picks a nested item and Left grows it to its item and then its list; each structure kind (section, paragraph, item, table, callout, code, formula) gets the frame and the comment button by a click. The comment button opens the composer while the frame stays; the composer quote renders the list, table and callout (no raw table syntax) and a long quote unfolds in place on click; the comment is one range from the paragraph to the end of the callout, and sending ends the selection. `openThread` with the sidebar closed and the note in another tab opens the note, the sidebar and the thread's card; the event `orbit-comments:open-thread` does the same; an unknown thread is refused. The sidebar head is one control row at 320 and 420 px. Select, comment and reopen 20 times in a row. Escape ends the selection; a saved structure comment's bar lies outside the text. Screenshots of each structure kind, the combined frame, the composer, the sidebar head at 240, 320 and 420 px. |
| `notify-senders` | teamhub | maint, bob1 | bob's Codex/GPT-6 posts a notice with bob as co-sender: the address record lists both, poster first; maint's card reads "A, B → X, Y" (senders group before the recipients group, both spoken); `notify.board` scope `sent` lists it for bob and his Codex/GPT-6, not for his Pi agent; Board's **New notice** offers everyone, members, known agents and every agent of each member as recipients and members and agents as co-senders, and posts to bob and bob's Codex/GPT-6 from maint with maint's Claude Code/Opus 5.5 (picture `new-notice-dialog`); two agents of bob reply in maint's thread: one card, led by the newest reply, with three participants and "+1", and each reply keeps its own unread row (`thread-card`); the thread card shows the comment and its quote before one line with the count of the others and the participants (one row, "+N", the full list as the group's label); at right sidebar widths of 240, 285 and 320 px no text of a card with senders or participants overlaps another or leaves the card, no card's content overflows its box, the last element of every card lies inside it, the first card of every open section is fully visible, no tag group carries a separator of its own and the participants keep one row (`groups-<width>`). A notice from Orbit to the only maintainer (`api.postSystemNotice`) reaches that maintainer, whose device posted it, as one inbox row, and a second post of its key is a no-op. |
| `board-related-groups` | teamhub | maint, bob1 | maint gives bob a task that waits for him, one that waits for someone else's acceptance and a done one, a vote, a mention and a comment that names him; bob starts a vote of his own and a discussion of his own, archives a review to-do and reads a mention in Notify. On every Board tab under 与我相关, 等待我处理 is the first group, its size is the number of Notify's matching section and the tab shows it (留言板: the tab shows Notify's Notices number); a picture of each tab with its groups (`related-<tab>`). In the Board layout of Tasks, the cards of the set carry the waiting mark, the marks plus the line above the columns equal the tab's number and Notify's, and archiving the to-do in Notify or finishing the task on the Board takes the mark off its card (`related-tasks-board`). |
| `decision-two-devices` | teamhub | maint, bob1, bob2 | maint opens a vote bob may answer; both of bob's devices list it as a to-do; maint votes and ends it; on both devices the to-do leaves by itself, the Decisions number drops by one, and the vote waits under Archived as ended, without Restore. |
| `qa-sync-case` | teamhub | maint | A scratch clone adds `ReadMe.md` beside `README.md` with `git update-index` and pushes: maint keeps `README.md`'s bytes, Orbit Sync stops with a status (and an accessible name) that names both spellings, the device syncs again by itself once the second spelling is removed upstream, and `README.md` ends with its original bytes. |

Scenarios of one run share one environment and run in order, so later ones see the earlier ones' commits. Each scenario
uses its own notes. The `qa-*` scenarios (files 80-86) document defects found in the 0.1.0 round: a failing check whose
label starts with `qa-<n>` names an open defect, not a broken harness, and passes once its owner's fix lands.

### The startup scenario

`startup` seeds 120 notes and 20 tasks into the `teamhub` fixture and measures, on this build or on each side of
`--compare`:

- starts: three reloads with each of three layouts in front (Board, inbox, team activity), and a cold and a warm
  launch: the time until the layout is interactive, long frames of Orbit code, changes made by Markdown
  post-processors, and the layout's load;
- opening and switching views (Board, inbox, the statistics dashboard, and Orbit Projects against the local stand-in,
  which answers after 400 ms): the first paint and the content;
- typing 40 keys into a note with five comment threads: the time per key, long tasks and margin renders;
- propagation from maint to bob1 with no `syncNow` during a trial. maint makes four kinds of change the way a member
  makes them: a comment record (`comment.add`, in a note of its own that is rescanned first), a task for bob
  (`task.create`), a note edit and typing in the open editor. bob1 runs in three states, each set on purpose and
  confirmed through its own Orbit Sync (`engine.isActive()`, `document.visibilityState`, `document.hasFocus()`)
  before every trial: `idle` (visible and focused, no input for more than 2 minutes), `using` (visible and focused,
  Shift pressed every 20 s) and `background` (the window hidden through Electron, focus emulation off). Each kind
  runs three trials per state, at 0, 1/3 and 2/3 of the state's poll period (10 s in use, 60 s otherwise) after the
  previous change arrived. A trial waits only for what its state can show: `received` (bob's vault reports a file
  with the marker), and while the window is visible `journal` for a record and `board` for a task; `pushed` is read
  from the test remote. The cap is 30 s in use and 150 s otherwise. The metrics are
  `sync.propagation.<state>.<kind>.<pushed|received|journal|board|banner>` and carry bob1's sync cycles. Mentions
  are not measured: Notify holds a note change until it is finished (a change without an editing trailer 5 minutes
  after its last commit arrived), so no mention reaches the inbox within a trial;
- an idle minute after 30 quiet seconds, which follow two `syncNow` rounds on each device: renderer and script time,
  layouts, style recalculations, Git and other processes, CPU, memory, DOM nodes and listeners.

Each measurement repeats three times (`ORBIT_E2E_PERF_REPEAT`), and the checks run only on this checkout's side. The
budgets of 8 s for propagation apply to a record and a task on a device in use
(`sync.propagation.using.record.journal`, `sync.propagation.using.task.board`). After
the run, the `perf-budgets` entry of `results.json` compares every metric with `e2e/perf-budget.json`: a metric fails
when its median (or the statistic its budget names) is above the budget's `max`, or, with `--compare`, when it grew by
more than 20 % and by more than its floor (50 ms, 1 s for sync times, 5 MB, 2 counts). `perf.json` keeps the numbers.
Read them with the caveats it lists: the remote is a local bare repository, so propagation measures scheduling, not the
network; the hosts run with background timer throttling off and focus emulated; and the fixture is small, so start
times are lower bounds for a vault of TeamHub's size.

## Limits

- **Drag and drop.** The harness drags with synthetic HTML5 `DragEvent`s on the real explorer rows. These reach the same
  listeners as a mouse drag, but not the operating system's drag session or a drag between windows.
- **Banners.** Banners are recorded, never shown, so macOS permission problems (see the `usernoted` check in
  `docs/orbit-upgrade-verification.md`) are out of scope.
- **Dialogs and menus.** Until the harness closed Obsidian's separate Settings window
  ([above](#how-the-hosts-are-isolated)), dialogs and menus seemed not to render in test hosts. Scenarios written before
  that read the state that they show, such as Orbit Sync's `api.status().teamLayoutPending` and Notify's
  `api.actions(id)` for a to-do's overflow actions, and call the functions behind dialogs and menus with the values a
  person would confirm: Notify's `api.markRead` and `api.archive`, Identity's requests, and internal methods of Orbit
  Split View, Board, Orbit Cards, Orbit Projects and Identity's workspace. A scenario feature-detects an internal method
  and reports `BLOCKED` when it is missing, never a false pass. `kit`, `board`, `identity` and `upgrade` now open real
  dialogs (Identity's member picker, Board's New task, the getting started guide), and `sweep` opens and measures most
  of them. A dialog that opens by itself stays open until a scenario closes it: bob's devices show the getting started
  guide from the start of a run. A host's `activeWindow` and `activeDocument` can be other than the vault window's own `window` and `document`
  (the `projects` scenario found an `about:blank` document there, which held Obsidian's notices): read notices from
  `activeDocument`, not `document` (`21-cards.mjs` reads `document` for notices as evidence only).
- **Updates wait for an idle device.** Orbit Sync loads an updated build on a member's device only while the device is
  idle (`config-sync.js` `idle()`): no key, pointer or wheel input for 5 s, no dialog, menu or suggestion open, the
  focus not in a form field or in editable text outside a note's editor, no unsaved draft outside a note, none of the
  plugin's views in front or reporting unsaved work (`pluginBusy`: `view.semaphores.dirty`, `view.dirty === true` or
  `view.isDirty()`), and no sync cycle running. An open dialog, for example the getting started guide of a member who
  just joined, therefore makes it wait: a scenario that expects an update closes the dialogs first.
- **GitHub.** The `projects` scenario talks only to the local stand-in, so it proves what the plugin sends and how it
  reads the answers, not GitHub's own behavior. The `cards` scenario stubs Orbit Projects' API and makes no request.
- **Checks that pass without the feature.** A few negative checks pass on a build that lacks the feature: "no duplicate
  folders", "a forged release record produces nothing" and "at most one banner". Read them together with the positive
  checks of the same scenario.
- **Platforms.** The harness has run only on macOS, with Obsidian 1.14.4 and 1.15.0. Windows paths are only covered as
  far as the plugins themselves handle them.
- **Files that a pull writes.** Obsidian's vault lists a file that Git wrote during `syncNow()` only when its file
  watcher reports it, a few tens of milliseconds after `syncNow()` resolves (52 to 54 ms measured in `undo`). A
  scenario waits for `getAbstractFileByPath` before it uses such a file.
- **A paused sync.** The reset between scenarios restores the theme, the sidebars, the plugins and the overlays, but
  not Orbit Sync's pause. A scenario that pauses Orbit Sync resumes it in a `ctx.defer` cleanup, so that its failure
  cannot leave the next scenarios waiting for a sync.
- **Lines of a new note.** An agent request's `line` counts the note's lines from 1, front matter included, and
  Identity adds `added`, `updated`, `Author` and `orbit_owner` to a new Human-area note created through
  `vault.create`. A scenario takes a line number from the note's text instead of assuming it.
- **An emptied main area.** After the main area's last leaf closes, Obsidian puts an empty tab back only in the next
  task. A scenario waits for a leaf before it opens a view there.
- **What covers a target.** Obsidian's status bar floats over the bottom right of the window and grows with Orbit
  Sync's status text, which in a full pass carries earlier scenarios' states (for example commits past the edit
  rules), and notices cover the top right. The `kit` scenario's hover of an action bar and its row drag therefore
  centre their target and check that the point hits it; its other pointer steps (`click()`, `center()`) scroll only
  to the nearest edge and can still be covered.
- **Hidden windows.** The hosts run with Chromium's background timer throttling off, so the `background`
  propagation numbers are lower bounds for a minimized Obsidian, whose timers Electron throttles by default.
- **Startup state.** Each run starts from first launch. The `upgrade` scenario covers one build replacing another on
  devices that ran the older build; other migrations of existing devices (from `data.json` or local storage) are not
  covered; seed those by hand in a `--keep` environment.
- **Timing.** `editing-hold` waits `HOLD_MS` (1 minute) and polls every 15 s. The other scenarios poll for up to about
  60 s before they fail. The scenarios of the `teamhub` fixture have their own time limits, up to 15 minutes each.
