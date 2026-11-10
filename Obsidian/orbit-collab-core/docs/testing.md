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
node e2e/run.mjs --list                                # scenarios, with the fixture each one needs
node e2e/run.mjs smoke                                 # infrastructure check, about 30 s
node e2e/run.mjs                                       # every classic scenario except smoke, about 3 min (editing-hold waits 1 min)
node e2e/run.mjs release team-config                   # selected scenarios
node e2e/run.mjs --fixture teamhub                     # every scenario of the TeamHub-shaped fixture
node e2e/run.mjs --fixture teamhub board notify        # selected scenarios of that fixture
node e2e/run.mjs --fixture teamhub --from <ref> upgrade  # the upgrade from an older commit's build to this checkout's
pnpm test:e2e                                          # same as node e2e/run.mjs
```

Options:

- `--fixture classic|teamhub` chooses the fixture vault ([below](#what-the-environment-contains)); `classic` is the
  default. A scenario names the fixture it was written for, and a run takes only the scenarios of its fixture: naming a
  scenario of another fixture stops the run with exit code 2 instead of skipping it.
- `--from <git ref>` starts the vault on the build of an older commit and runs the scenarios marked as upgrade
  scenarios, which install this checkout's build into it the way a maintainer does. Without `--from`, upgrade scenarios
  are not chosen.
- `--keep` keeps the environment folder for inspection. Its path is printed. Remove it with
  `node e2e/env.mjs destroy <root>`.
- `--sync-json <file>` uses a copy of another `sync.json`, for example the policies planned for TeamHub. The
  `maintainers` list is replaced with `maint`. Only the copy is used; the source file is never written.
- `ORBIT_E2E_TMP=<dir>` puts environments and results somewhere other than `os.tmpdir()`. It must not be inside a Git
  repository.

Every scenario prints `PASS`, `FAIL` or `BLOCKED`, with one line of evidence for each check. `BLOCKED` means that the
build lacks a feature the scenario needs, such as a missing API or an internal method that a scenario drives because a
background host shows no dialog, and that no check failed before that point. Results go to
`<tmp>/orbit-e2e-results/<timestamp>/` and stay there after the run:

- `results.json`: every check with its evidence, screenshot paths and the teardown report.
- `run.log`: the console output.
- `shots/*.png`: screenshots. Each scenario takes its own, and a failed scenario adds an `end` screenshot of every
  device it used.
- `<device>-obsidian.log`: Obsidian's output.
- `<device>-console-errors.txt`: console errors, when there were any.

The exit code is 0 when every scenario passed, 1 when one failed or teardown could not be verified, and 2 when the only
problems are blocked scenarios, or when no scenario fits the chosen environment.

## What the environment contains

`e2e/env.mjs` creates `<tmp>/orbit-e2e-XXXXXX/`. It refuses any folder inside a Git work tree or the Orbit Labs
workspace. The folder holds:

- `remote.git`: a bare repository on branch `collab`.
- `devices/<name>/vault-<name>`: one clone per device on `collab`, tracking `origin/collab`. Each clone has the Git
  identity `<login>@users.noreply.github.com` in its local configuration. Each device also has its own `home/`, which
  is the HOME of its Git and Obsidian processes, and its own `userdata/`, the Obsidian profile. Git never reads the
  user's configuration: `GIT_CONFIG_GLOBAL` points into the environment and `GIT_CONFIG_NOSYSTEM=1` is set.
- The default devices: `maint` (login `maint`, the maintainer), and `bob1` and `bob2`, two devices of the member `bob`.
- `build/`: the plugins built from this checkout. `build.mjs --out` bundles every plugin with a `src/plugin.js` (Orbit
  Identity, Board, Decisions, Comments, Notify, Sync, Projects and Cards) into a folder named after the plugin's id
  (Orbit Cards: `orbit-tweet-card`); the `main.js`, `manifest.json` and `styles.css` of Orbit Split View and Diagrams,
  whose `main.js` is their source, are copied as they are. That makes ten plugins. The repository bundles are never
  rewritten. The builds are committed into the fixture, as TeamHub shares them, and `community-plugins.json` lists every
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

## The local stand-in for GitHub

`e2e/mock-github.mjs` answers the GitHub REST endpoints that Orbit Projects calls, for the `projects` scenario. It
listens on `127.0.0.1` only, on a free port, and holds one synthetic repository (`acme/widgets`: issues, pull requests,
comments, reviews, changed files and checks); `startMockGitHub({state, token})` returns its URL and the list of every
request it received. It supports ETags (304), and the token a plugin sends is only compared with the one the scenario
set. Nothing leaves the machine, and no real repository, user or token is involved. The `cards` scenario needs no
server: it replaces Orbit Projects' API with a stub that answers from "its cache".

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

| Scenario | Fixture | Devices | What it proves |
| --- | --- | --- | --- |
| `smoke` | classic | maint, bob1 | Two isolated hosts start and load every plugin of the build (ten). Identity resolves `maint` and `bob` from Git. One Orbit Sync cycle on maint pushes a note, and bob1's cycle pulls it with maint's noreply identity and the `docs(sync):` title. Banners are stubbed. |
| `concurrent-edit` | classic | maint, bob1 | Both devices pause and edit the same note: different paragraphs, and one paragraph both changed. After the cycles, both have the same text, the different paragraphs are merged, and there are no conflict markers. Exactly one conflict is recorded, and the receiving side keeps its own words. Notify lists the conflict as a to-do. `api.renderConflict` renders the full and the compact card in Chinese (title `同步冲突`, `@maint`, the three actions) without JSON, hashes or store paths. Resolving with `both` keeps both versions on every device. |
| `same-account` | classic | maint, bob1, bob2 | maint mentions `@bob` and writes a page for bob's review. It commits them through Git while Orbit Sync is paused, dated older than `STALE_MS`, so they are a finished change on arrival and need no `GROUP_GAP_MS` hold. Both of bob's devices show the same activity row IDs and the review to-do. Reading the row and archiving the to-do on bob1 (`api.markRead`, `api.archive`) writes `Agent/collaboration/accounts/bob/notify--<device>.json`. After one sync, bob2 shows the same read and archive state, and the whole activity list (IDs and read flags) is identical on both devices. |
| `editing-hold` | classic | maint, bob1 | maint types in one section over four sync cycles, including a mention that it deletes again. Every cycle reaches bob1, but bob1 shows no row and no banner while the session is open. maint's commits carry one `Orbit-Editing:` session for the note. After the session ends and `HOLD_MS` passes, bob1's inbox shows exactly one entry (rows are folded into clusters as the inbox shows them, so an edit and a mention of one change count once) and exactly one banner, sent after the session. The deleted mention never notifies. |
| `split-drag` | classic | maint | With the Agent pane unfolded first (it starts folded since 0.1.0-dev.5), a note dropped from the Human section onto a folder row in the Agent section moves into that folder on disk, the target folder is highlighted, and the note is then listed only in Agent. A note dropped on `Archive` moves to `Archive/<its path>`: `Archive/项目` is reused, only the missing folders are created, and no folder is duplicated. Two undos reverse both drops exactly: the files go back, the created folder is removed, and no `workspace` property is left. |
| `team-config` | classic | maint, bob1 | With the Agent pane unfolded on both devices, maint turns Split Explorer's Show hidden items off and opens the local graph in the right sidebar. maint's sync writes `tools/obsidian/plugins/orbit-split-explorer.json` (`showHidden: false`) and `tools/obsidian/layout.json` (with no search queries in it). After one sync, bob1 applies the setting live in the same plugin instance, so `.agents` disappears. The team layout applies only at startup: bob1's sidebars stay as they are, `api.status().teamLayoutPending` is true (the status panel shows `团队布局已更新 · 下次启动时生效`), and the `orbit-sync:apply-team-layout` command then adds the local graph and clears it. bob1's own `author` stays. |
| `release` | classic | maint, bob1 | maint commits a release record (§2.3) with its fix record and update guide. bob1's Notify shows one release activity row, `maint 发布了 Orbit 协作套件 0.0.3`, at most one banner, and, in the To-do tab, the to-do `更新到 Orbit 协作套件 0.0.3` with the buttons 查看更新说明 and 复制更新提示词, and `restart` (重启 Obsidian) among `api.actions(id)`. The record carries the optional `prompt` field, with the same text as the guide's ```` ```text ```` block, and copying yields exactly that text. A record that bob commits, even one with `"by": "maint"`, produces nothing on maint. |
| `projects` | teamhub | maint, bob1 | maint binds `产品与研发/示例项目` to `acme/widgets` of the local stand-in through `projects.set`; the binding file is written under `Tools/obsidian/`, reaches bob1 with one sync together with the team setting `apiBase`, and bob may not change it. Nothing is requested from GitHub before bob1 connects; a token whose account is someone else's is refused, naming both accounts and not quoting the token; bob1 then connects with a pasted test token as `@bob`. bob1 lists pull request #3 with "review requested", and a second refresh sends `If-None-Match`. The body shows from GitHub's HTML with the `<script>` gone, the `<img>` as a link with its alt text, `![[x]]` as text and no attribute from GitHub kept. Approve posts one review with the token; afterwards the row stays under "Related to me" and reads approved, also after a refresh. Publishing creates the branch `docs/<slug>-<date>`, puts the file without the suite's properties, opens the pull request and gives the page `orbit_published`. Nothing read from GitHub reaches the vault, the GitHub cache is ignored by Git, and every request went to the stand-in with the token. |
| `cards` | teamhub | maint | A link titled "card" to a GitHub issue renders a card from a stubbed Orbit Projects API, with the title, the issue number and the state, while a link inside a sentence stays a link. The card menu's "show as link" removes the title, and Reading view shows no card any more. A GitHub URL pasted on an empty line becomes the short card link, pasted inside a line a short link without "card"; only the line that holds the link alone shows a card in Live Preview, and one undo removes the whole pasted link. The request policy refuses `http://127.0.0.1`, `https://10.0.0.5/x` and `file:///etc/hosts`. |
| `split-view` | teamhub | maint, bob1 | New note from the middle pane lands in the folder clicked there, not next to the note opened in the upper pane, and New folder from a pane's empty area lands in the pane's folder, not at the vault root. bob may not create at the vault root or inside the protected `Guides/`, and nothing is created there. The 待审阅 switch on bob1 counts the two pages that wait for bob, lists the iteration record and the agent research but not the ADR page, shows the count, and folds the waiting log away again when turned off. A saved split is written to `Collaboration/log/explorer/`, no `.split-explorer-history/` folder is written, and no list shows the history file. |
| `board` | teamhub | maint, bob1 | On bob1, Related to me lists the mention of bob and not the `@all` paragraph until **Include @all** is on, and leaves out an inline to-do assigned to maint in a note bob owns. A mention that bob1 converts is listed once, as the task. The To do lane draws 30 cards and more when the end marker comes into view. `task.create` accepts `parentId`, `related` and `children`, and bob1 shows the same relations after one sync. A whiteboard move is saved through `board.layout.set` into maint's own file under `state/boards/default` and reaches bob1. Connecting two cards as subtask sets the parent; an edge that would close a cycle is refused with a message, writes nothing and keeps the refusal on the card. |
| `notify` | teamhub | maint, bob1, bob2 | The Read pane draws 30 of 80 rows and more once its end comes into view. A click on an edit row whose note was renamed afterwards opens the renamed note and marks the row read, and with `openIn` set to `tab` a row click opens a second tab. The team activity board on bob1 lists the page maint created and the page maint edited (a body change) under maint, leaves out bob's own edit and shows both page names; 全部标为已看 writes the visit marks, the board writes no file other than bob1's Notify account-state file, and after one sync bob2's board shows nothing new because it reads bob1's marks. |
| `identity` | teamhub | maint, bob1 | The getting started guide opens by itself on bob1 (bob joined in this run) and not on maint. 规范全部文档属性: the dry run reports a non-canonical note and changes no file, bob may not apply, maint's apply changes only the front matter bytes in one commit, and a second dry run reports no change. 重建缓存并清理: `maintenance.status` lists an installer backup older than seven days, and `maintenance.clean` removes it and nothing else, changing no tracked file. Owners and permissions: a rule maint writes reaches bob1 with one sync (`access.check` names maint as owner) and bob cannot change the rules; with `enforce` off bob1 shows the bar and bob can type, with `enforce` on the note is read-only on bob1 and writable on maint; the folder's history lists maint's and bob's editing sessions and the rule change as a permission change. |
| `workspace` | teamhub | maint, bob1 | A note with an invalid `orbit_due` is quarantined on both devices without a whole-index diagnostic, the Board stays writable and tasks can be created meanwhile, and fixing the note lifts the quarantine. An idle minute of sync cycles and scans raises `workspace.revision` on neither device and draws no Board list. `history.compact`: the dry run reports and writes nothing, a member cannot compact, maint's pass runs with Orbit Sync paused and lands the packs, the `history-compacted` record and every removal in one commit, the history takes less room, and bob1 reads the same changes from fewer records with no workspace diagnostic. bob1's task file, padded above 256 KiB, rolls its closed tasks into one period page in one commit, the rolled IDs resolve on both devices, and a reopened task returns to the task file and stands in exactly one of the two files. |
| `upgrade` | teamhub, `--from` | maint, bob1 | Both devices start on the previous build, which has no Orbit Projects and creates a task for bob. maint installs this checkout's build in one commit; this build reads the old task with the same ID and creates a task related to it. bob1 loads this build by itself through Orbit Sync, lists both tasks with their relation, and both devices end synced, running every plugin of this build (the new one included), with device records that name this build, no console error on either device and no error-level diagnostics on maint. |

Scenarios of one run share one environment and run in order, so later ones see the earlier ones' commits. Each scenario
uses its own notes.

## Limits

- **Drag and drop.** The harness drags with synthetic HTML5 `DragEvent`s on the real explorer rows. These reach the same
  listeners as a mouse drag, but not the operating system's drag session or a drag between windows.
- **Banners.** Banners are recorded, never shown, so macOS permission problems (see the `usernoted` check in
  `docs/orbit-upgrade-verification.md`) are out of scope.
- **Background hosts.** Modals and menus do not render in background hosts. Scenarios therefore read the state that
  they show, such as Orbit Sync's `api.status().teamLayoutPending` and Notify's `api.actions(id)` for a to-do's
  overflow actions, and call the functions behind dialogs and menus with the values a person would confirm: Notify's
  `api.markRead` and `api.archive`, Identity's requests, and internal methods of Orbit Split View, Board, Orbit Cards,
  Orbit Projects and Identity's workspace. A scenario feature-detects an internal method and reports `BLOCKED` when it
  is missing, never a false pass.
- **GitHub.** The `projects` scenario talks only to the local stand-in, so it proves what the plugin sends and how it
  reads the answers, not GitHub's own behavior. The `cards` scenario stubs Orbit Projects' API and makes no request.
- **Checks that pass without the feature.** A few negative checks pass on a build that lacks the feature: "no duplicate
  folders", "a forged release record produces nothing" and "at most one banner". Read them together with the positive
  checks of the same scenario.
- **Platforms.** The harness has run only on macOS, with Obsidian 1.14.4 and 1.15.0. Windows paths are only covered as
  far as the plugins themselves handle them.
- **Startup state.** Each run starts from first launch. The `upgrade` scenario covers one build replacing another on
  devices that ran the older build; other migrations of existing devices (from `data.json` or local storage) are not
  covered; seed those by hand in a `--keep` environment.
- **Timing.** `editing-hold` waits `HOLD_MS` (1 minute) and polls every 15 s. The other scenarios poll for up to about
  60 s before they fail. The scenarios of the `teamhub` fixture have their own time limits, up to 15 minutes each.
