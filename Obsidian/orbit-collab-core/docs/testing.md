# Testing the Orbit collaboration suite

The suite has two kinds of checks: the offline Node suites (fast, no Obsidian) and the isolated end-to-end harness in
`e2e/`, which runs the real plugins in real Obsidian instances that sync through Git. This page covers the harness.

The harness never touches a real vault. It never opens `obsidian://` URLs and never starts or drives the user's own
Obsidian. Every run builds its own environment in the system temp folder and removes it afterwards.

## Requirements

- macOS with the Obsidian desktop app at `/Applications/Obsidian.app` (`ORBIT_E2E_OBSIDIAN_APP` overrides the path). The
  harness does not check the Obsidian version; it has run on 1.14.4 and on 1.15.0. Other platforms need
  `ORBIT_E2E_OBSIDIAN_BIN` and are untested.
- Node 22.19 or newer (global `WebSocket` and `fetch`), and Git 2.38 or newer on `PATH`, which Orbit Sync needs.
- Debug ports 9350–9359 must be free. Device *i* uses port 9350 + *i*, and the harness refuses to start on a busy port.
  `ORBIT_E2E_PORT_BASE=<port>` moves the block of ten ports, so two runs in separate environments can work at the same time.

## Running

```sh
cd Obsidian/orbit-collab-core
node e2e/run.mjs --list              # scenarios
node e2e/run.mjs smoke               # infrastructure check, about 30 s
node e2e/run.mjs                     # every scenario except smoke, about 3 min (editing-hold waits 1 min)
node e2e/run.mjs release team-config # selected scenarios
pnpm test:e2e                        # same as node e2e/run.mjs
```

Options:

- `--keep` keeps the environment folder for inspection. Its path is printed. Remove it with
  `node e2e/env.mjs destroy <root>`.
- `--sync-json <file>` uses a copy of another `sync.json`, for example the policies planned for TeamHub. The
  `maintainers` list is replaced with `maint`. Only the copy is used; the source file is never written.
- `ORBIT_E2E_TMP=<dir>` puts environments and results somewhere other than `os.tmpdir()`. It must not be inside a Git
  repository.

Every scenario prints `PASS`, `FAIL` or `BLOCKED`, with one line of evidence for each check. `BLOCKED` means that the
build lacks a feature the scenario needs, such as a missing API, and that no check failed before that point. Results go
to `<tmp>/orbit-e2e-results/<timestamp>/` and stay there after the run:

- `results.json`: every check with its evidence, screenshot paths and the teardown report.
- `run.log`: the console output.
- `shots/*.png`: screenshots. Each scenario takes its own, and a failed scenario adds an `end` screenshot of every
  device it used.
- `<device>-obsidian.log`: Obsidian's output.
- `<device>-console-errors.txt`: console errors, when there were any.

The exit code is 0 when every scenario passed, 1 when one failed or teardown could not be verified, and 2 when the only
problems are blocked scenarios.

## What the environment contains

`e2e/env.mjs` creates `<tmp>/orbit-e2e-XXXXXX/`. It refuses any folder inside a Git work tree or the Orbit Labs
workspace. The folder holds:

- `remote.git`: a bare repository on branch `collab`.
- `devices/<name>/vault-<name>`: one clone per device on `collab`, tracking `origin/collab`. Each clone has the Git
  identity `<login>@users.noreply.github.com` in its local configuration. Each device also has its own `home/`, which
  is the HOME of its Git and Obsidian processes, and its own `userdata/`, the Obsidian profile. Git never reads the
  user's configuration: `GIT_CONFIG_GLOBAL` points into the environment and `GIT_CONFIG_NOSYSTEM=1` is set.
- The default devices: `maint` (login `maint`, the maintainer), and `bob1` and `bob2`, two devices of the member `bob`.
- `build/`: the six bundled plugins from `build.mjs --out`, plus the `main.js`, `manifest.json` and `styles.css` of
  Split Explorer, Diagrams and Tweet Card from their source. The repository bundles are never rewritten. The builds are
  committed into the fixture, as TeamHub shares them, and `community-plugins.json` lists all nine plugins.

The fixture vault is synthetic. It follows the layout that TeamHub had when the harness was written (2026-10-23).
TeamHub has since moved the collaboration store to layout 2 (2026-10-29) and renamed its folders (2026-11-09), so the
paths on this page are the fixture's, not TeamHub's current ones:

- Chinese and English notes in `项目/`, `团队/成员与分工/`, `知识库/`, `指南/` and `Archive/`.
- A hidden `.agents/` folder and `.split-explorer` rules.
- `Agent/collaboration/settings.json`.
- `tools/obsidian/sync.json`, with `maint` as maintainer and the round-5 policies: every plugin `shared` except
  `orbit-sync`, Notify with `local: ["schema", "actors"]`, Split Explorer with `local: ["author", "history"]`, and
  Tweet Card with `local: ["cache", "settings.cacheSize", "settings.refreshHours"]` (its post cache, the cache size and
  the refresh interval stay on each device).
- A `.gitignore` that shares the team's Obsidian configuration files and the plugin build files and keeps the rest of
  `.obsidian/` on the device, and `.gitattributes`.

Orbit Sync trusts a vault's first `sync.json` only when one of its built-in default maintainers committed it. The
fixture therefore adds `sync.json` in a bootstrap commit under that login (read from `orbit-sync/src/config-policy.js`),
and the file hands the team settings to `maint`. That identity exists only in the temporary repository.

## How the hosts are isolated

`e2e/host.mjs` starts one Obsidian per device with `open -n -g`, so the window stays in the background and does not
take focus. Each instance gets:

- the device's HOME, which keeps it off `~/.obsidian-cli.sock` and the user's settings;
- `--user-data-dir=<device>/userdata`, `--use-mock-keychain` (no keychain prompt) and its own
  `--remote-debugging-port`.

The harness opens the vault from the starter window with `ipcRenderer.sendSync('vault-open', …)` and answers the "Do
you trust the author of this vault?" dialog. It then enables the plugins and drives the vault window through CDP:
`Runtime.evaluate` with `awaitPromise`, `Input.insertText` for typing, and `Page.captureScreenshot`. Focus emulation
keeps editors working while the window is in the background.

Before any plugin loads, and again after every reload, `window.Notification` is replaced with a recorder
(`window.__e2eBanners`), so no banner reaches the user's screen. The clipboard APIs (`navigator.clipboard` and Electron's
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

| Scenario | Devices | What it proves |
| --- | --- | --- |
| `smoke` | maint, bob1 | Two isolated hosts start and load all nine plugins. Identity resolves `maint` and `bob` from Git. One Orbit Sync cycle on maint pushes a note, and bob1's cycle pulls it with maint's noreply identity and the `docs(sync):` title. Banners are stubbed. |
| `concurrent-edit` | maint, bob1 | Both devices pause and edit the same note: different paragraphs, and one paragraph both changed. After the cycles, both have the same text, the different paragraphs are merged, and there are no conflict markers. Exactly one conflict is recorded, and the receiving side keeps its own words. Notify lists the conflict as a to-do. `api.renderConflict` renders the full and the compact card in Chinese (title `同步冲突`, `@maint`, the three actions) without JSON, hashes or store paths. Resolving with `both` keeps both versions on every device. |
| `same-account` | maint, bob1, bob2 | maint mentions `@bob` and writes a page for bob's review. It commits them through Git while Orbit Sync is paused, dated older than `STALE_MS`, so they are a finished change on arrival and need no `GROUP_GAP_MS` hold. Both of bob's devices show the same activity row IDs and the review to-do. Reading the row and archiving the to-do on bob1 (`api.markRead`, `api.archive`) writes `Agent/collaboration/accounts/bob/notify--<device>.json`. After one sync, bob2 shows the same read and archive state, and the whole activity list (IDs and read flags) is identical on both devices. |
| `editing-hold` | maint, bob1 | maint types in one section over four sync cycles, including a mention that it deletes again. Every cycle reaches bob1, but bob1 shows no row and no banner while the session is open. maint's commits carry one `Orbit-Editing:` session for the note. After the session ends and `HOLD_MS` passes, bob1's inbox shows exactly one entry (rows are folded into clusters as the inbox shows them, so an edit and a mention of one change count once) and exactly one banner, sent after the session. The deleted mention never notifies. |
| `split-drag` | maint | A note dropped from the Human section onto a folder row in the Agent section moves into that folder on disk, the target folder is highlighted, and the note is then listed only in Agent. A note dropped on `Archive` moves to `Archive/<its path>`: `Archive/项目` is reused, only the missing folders are created, and no folder is duplicated. Two undos reverse both drops exactly: the files go back, the created folder is removed, and no `workspace` property is left. |
| `team-config` | maint, bob1 | maint turns Split Explorer's Show hidden items off and opens the local graph in the right sidebar. maint's sync writes `tools/obsidian/plugins/orbit-split-explorer.json` (`showHidden: false`) and `tools/obsidian/layout.json` (with no search queries in it). After one sync, bob1 applies the setting live in the same plugin instance, so `.agents` disappears. The team layout applies only at startup: bob1's sidebars stay as they are, `api.status().teamLayoutPending` is true (the status panel shows `团队布局已更新 · 下次启动时生效`), and the `orbit-sync:apply-team-layout` command then adds the local graph and clears it. bob1's own `author` stays. |
| `release` | maint, bob1 | maint commits a release record (§2.3) with its fix record and update guide. bob1's Notify shows one release activity row, `maint 发布了 Orbit 协作套件 0.0.3`, at most one banner, and, in the To-do tab, the to-do `更新到 Orbit 协作套件 0.0.3` with the buttons 查看更新说明 and 复制更新提示词, and `restart` (重启 Obsidian) among `api.actions(id)`. The record carries the optional `prompt` field, with the same text as the guide's ```` ```text ```` block, and copying yields exactly that text. A record that bob commits, even one with `"by": "maint"`, produces nothing on maint. |

Scenarios share one environment and run in order, so later ones see the earlier ones' commits. Each scenario uses its
own notes.

## Limits

- **Drag and drop.** The harness drags with synthetic HTML5 `DragEvent`s on the real explorer rows. These reach the same
  listeners as a mouse drag, but not the operating system's drag session or a drag between windows.
- **Banners.** Banners are recorded, never shown, so macOS permission problems (see the `usernoted` check in
  `docs/orbit-upgrade-verification.md`) are out of scope.
- **Background hosts.** Modals and menus do not render in background hosts. Scenarios therefore read the state that
  they show: Orbit Sync's `api.status().teamLayoutPending`, and Notify's `api.actions(id)` for a to-do's overflow
  actions. Notify's public `api.markRead` and `api.archive` replace the UI clicks.
- **Checks that pass without the feature.** A few negative checks pass on a build that lacks the feature: "no duplicate
  folders", "a forged release record produces nothing" and "at most one banner". Read them together with the positive
  checks of the same scenario.
- **Platforms.** The harness has run only on macOS, with Obsidian 1.14.4 and 1.15.0. Windows paths are only covered as
  far as the plugins themselves handle them.
- **Startup state.** Each run starts from first launch. Upgrades of existing devices (migrations from `data.json` or
  local storage) are not covered; seed those by hand in a `--keep` environment.
- **Timing.** `editing-hold` waits `HOLD_MS` (1 minute) and polls every 15 s. The other scenarios poll for up to about
  60 s before they fail.
