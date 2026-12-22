# Orbit in Obsidian Team edition: development conventions

How the suite is developed, debugged, fixed and upgraded. These rules apply to every agent and person who changes the
shared core (`Obsidian/orbit-collab-core`) or one of the ten suite plugins: Orbit Identity, Board, Decisions, Comments,
Notify, Sync, from suite 0.0.3 Orbit Split View (`Obsidian/split-explorer`, called Split Explorer before 0.1.0), from
suite 0.0.5 Diagrams (`Obsidian/diagrams`), from suite 0.0.6 Orbit Cards (`Obsidian/tweet-card`, plugin ID
`orbit-tweet-card`, called Tweet Card up to 0.0.5) and, from the 0.1.0 development builds, Orbit Projects
(`Obsidian/orbit-projects`). `build.mjs` bundles all ten plugins from their `src/plugin.js`; no plugin keeps a hand-written `main.js`, and
`node Obsidian/orbit-collab-core/build.mjs --check` fails when a committed bundle differs from what the sources build. The [testing guide](testing.md) covers the isolated end-to-end harness; the
[release workflow](../../../docs/releases.md) covers versions and publication.

## Why these rules exist

The Orbit Labs team vault (TeamHub) runs every suite build on every member's desktop. Orbit Sync distributes plugin builds
through Git and reloads a plugin when its build changes, so an installed build reaches all members within minutes, on
macOS and Windows, while each member keeps editing. A defect is therefore a team-wide defect, and a test run inside the
team vault is a write to everyone's vault.

## A round, from request to release

Each request from `yhyfhgs` is one round: **Bug Fix N** for fixes, **Feature N** for new functions.

TeamHub's guide `Guides/10-orbit-suite.md` describes the TeamHub side of each step: the procedure, the changelog
page and the round summary. It and `Guides/05-files.md` are the authority for where a TeamHub page lives and what
shape it has.

1. **Intake.** The team writes feedback in TeamHub `产品与研发/Orbit Tools/Orbit Collab/Orbit Collab 使用反馈.md`. A
   task **Bug Fix N** (or Feature N) is created with Board's `task.create` as a subtask of the task "Obsidian协作框架",
   with the round's items in the requester's own words, linked to the feedback page. The maintainer's agent sorts each
   item into one category: 重大更新 (major update: a new plugin, subsystem or data model), 新功能 (feature), 问题修复
   (bug fix) or 流程与规范 (process). Resolved items leave the feedback page for the changelog page for people,
   `Orbit Collab 更新日志.md` in the same folder, which replaced the page's 已经解决 section on 2026-11-09.
2. **Evidence.** Investigate production problems read-only: `git log` and diffs of TeamHub, conflict records in
   `collaboration/state/conflicts/` (also deleted ones in history, under `Agent/collaboration/conflicts/` before the store
   moved to [layout 2](../CONTRACT.md#store-layouts) on 2026-10-29), device records in `collaboration/state/devices/`,
   [diagnostics](../CONTRACT.md#diagnostics) in `collaboration/log/diagnostics/<YYYY-MM>/` (from 0.1.0-dev.4), the
   [store catalog](../CONTRACT.md#store-catalog) `collaboration/catalog.json`, and the shared settings in
   `Tools/obsidian/` (`tools/obsidian/` before TeamHub's 2026-11-09 restructure). From 0.1.0-dev.5 Orbit Split View's
   change history is in `collaboration/log/explorer/<YYYY-MM>/` (`.split-explorer-history/` before), whiteboard
   positions are in `collaboration/state/boards/`, and the folder owners and project bindings are in
   `Tools/obsidian/access.json` and `Tools/obsidian/projects.json`; the shared index snapshots in
   `collaboration/state/index/` are no longer read. After stage 2 of that restructure the store root is
   `Collaboration/`; code accepts either spelling. Never write to TeamHub to reproduce a problem; reproduce
   it in the e2e environment.
3. **Contracts first.** Before parallel work, the planner fixes the shared contracts in code (core modules, record
   formats, API names) and writes one brief. Workers own disjoint files; nobody edits another worker's files.
4. **Implementation.** Work on the `orbit-collab` branch (topic branches start from it and merge back into it). Commit
   every complete, focused improvement at once with pathspecs, `<type>(orbit-collab): <summary>` and the trailer
   `Assisted-by: <agent>:<model>`. Push `orbit-collab` to `origin` at the end of each working session. Never commit to
   `main`, never rebase, reset, force-push or amend a pushed commit.
5. **Verification.** Run the offline suites, build with `node build.mjs`, run `build.mjs --check`, then run the e2e
   scenarios once against the integrated build ([testing.md](testing.md)). Ask an independent reviewer for changes to
   Orbit Sync's engine, data formats and migrations. Report real results, including skips and failures.
6. **Install.** Install into TeamHub only after verification, on the maintainer's device, as described under
   [Installing into TeamHub](#installing-into-teamhub).
7. **Distribution notice.** Tell every member that an update arrived and how to take it safely
   ([below](#distribution-notice)).
8. **Records.** TeamHub keeps no page per round (since 2026-12-01): add the round's row to the round summary
   `产品与研发/Orbit Tools/Orbit Collab/迭代记录/Orbit Collab 迭代摘要.md`, and when the round changes the plan or the
   open choices of the current line, update its condensed page in `Agent 调研/`. Link the changelog entry from the
   round's task and request the review of the pages that changed. For a release, also create the release decision for
   the maintainer and update this repository's changelogs. A development build needs nothing more: its changelog
   entry, its row in the round summary and the update guide of the [distribution notice](#distribution-notice). When `yhyfhgs` asks for it, a development build is also
   published on GitHub as a pre-release, tagged on the installed commit
   ([docs/releases.md](../../../docs/releases.md#development-builds-as-pre-releases)). Keep the record current: when a task changes status, a
   decision ends, the release merges or a later round finds a regression, update the record without being asked.
9. **Release.** Set the versions by [the suite's version rules](../../../docs/releases.md#orbit-collab-versions): one
   suite version in `suite.json`, a patch for each plugin whose shipped files changed. Open a version-release pull request
   from `orbit-collab` to `main` with the release checks. Merge, tag and publish only with the maintainer's approval for
   that release ([release workflow](../../../docs/releases.md)).

## Compatibility: members update at different times

- Every build reads the records of the previous build. A new record format or folder is ignored by old builds without
  errors. A format that old builds would misread goes behind a team switch (like decision format 2 in `team.json`) that
  the maintainer turns on after every device record (`collaboration/state/devices/` in store layout 2,
  `Agent/collaboration/devices/` in layout 1) shows the new build.
- An exception needs the maintainer's decision and comes first under Major changes in the changelog, with what members
  must do. By his decision of 2026-12-03, 0.1.0-dev.18 writes every comment, reply and state change with its authors and
  without a team switch, so a device on an earlier build stops reading the journal at the first such record until it is
  updated.
- Migrations run once per device and account, keep the old data in place and never notify about old items.
- Shared state that several devices of one account write lives in per-device files (`accounts/`, `anchors/`, `devices/`,
  `log/diagnostics/` and, from 0.1.0-dev.5, `state/boards/` and `log/explorer/`), never in one file that two devices
  rewrite. Derived files must never raise conflict to-dos. State that only one device needs stays on that device
  (Identity's index snapshot and history cache from 0.1.0, the journal cache from 0.1.0-dev.5, Orbit Cards' and Orbit
  Projects' caches, and from 0.1.0-dev.6 Orbit Sync's `.git/orbit-sync/held-merges.json`, `held-aside/`,
  `held-conflicts/`, `access-last.json` and `access-audit.json`, and from 0.1.0-dev.23 its `held-config.json`), never in
  Git.
- View choices belong to the device and the account, never to the team: a view's layout, grouping, sort, fields,
  density, filters and folded groups go to Obsidian's local storage under a key per account (`app.saveLocalStorage`,
  per vault; Board's `orbit-board-view:<login>`, Notify's `bulletin` in `orbit-notify-device`, the changes view's
  `orbit-changes-display`), never into the shared `data.json`, which Orbit Sync makes a team setting and would carry
  from one member's device to everyone's. A team default lives in `data.json` and is written only by an explicit
  maintainer action (Board's **Save as team default**); a device's choice falls back to it, then to the built-in value.
- A view of an Orbit plugin never has a property `dirty`, a method `isDirty` or `semaphores.dirty` unless it holds
  unsaved work: Orbit Sync reads these before it reloads a plugin after an update (`config-apply.js` `pluginBusy`) and
  waits while one of them says so, and Orbit Sync reloads itself last, so a wrong flag keeps both on the previous build
  until Obsidian restarts. Name a "draw again when shown" mark otherwise (Notify's inbox uses `redrawWhenShown`).
- Notes that a member may not edit: while the team enforces the folder owners' rules, Orbit Sync holds a member's
  change that the rules refuse, whole, at commit time ([edit rules at commit time](../CONTRACT.md#edit-rules-at-commit-time)).
  A plugin that writes into notes for the member therefore asks Identity's `api.access.can("edit", path)` first and
  refuses with the people in charge when the answer is `ok: false` with `enforced: true` and a reason other than
  `unknown` (as Orbit Cards, Orbit Projects' publishing and Notify's re-send do), or keeps its data in the store, which
  is never judged. A new writer whose bytes must go out from notes the member may not edit (like a vote's block or a
  review step) is recognized in `orbit-sync/src/access-guard.js`, with a case in `orbit-sync/test/access.test.cjs`, in
  the same build; anything else it writes is held with the rest of that note's change.
- Paths that people may rename take any spelling: agent folders through `vault-paths.js`, the store root through
  `store-layout.js` ([agent folder names](../CONTRACT.md#agent-folder-names)). Never compare such a path's first segment
  exactly, and never rename a team folder from code.
- Settings: everything is a team setting except identity and device bindings (Git path, credentials, caches, per-device
  receipts). A plugin whose `data.json` Orbit Sync rewrites implements `onExternalSettingsChange()`.
- Never require a manual step on members' devices. If one is unavoidable, the distribution notice says so.

## Debugging and fixes

- Start from the member's report and the evidence above; write down the root cause before the fix.
- Read the diagnostics first. On a running device the bridge request `diagnostics.recent` (filters `level`, `plugin`,
  `event`, `since`) returns the newest records in memory, `diagnostics.stats` the counts and this device's file, and
  `diagnostics.flush` writes what waits. Across devices, read the JSONL files in the store, for example with TeamHub's
  `python3 Tools/teamhub.py store export --kind diagnostics`. Records hold paths, counts, timings and error messages,
  never note text.
- A new code path that can fail in the background or take long reports to diagnostics (`createLogger`, or a push to
  `app.orbitDiagnostics` in plugins without core modules), with paths and counts only. A plugin disposes its logger at
  unload: `logger.dispose()` stops its sleep guard and detaches it from the sink.
- Reproduce in an e2e environment with synthetic content. Never copy TeamHub notes, member data or chat text into a
  fixture, a test or a commit.
- Fix the cause in the shared core when several plugins share the symptom; keep the fix in the plugin otherwise.
- Never patch an installed bundle in TeamHub. Change the source here, build and install again.
- A fix that changes behavior adds an `Unreleased` changelog entry in both languages and, for protocol changes, updates
  [CONTRACT.md](../CONTRACT.md).

## Feature upgrades

- Follow the shared design: one object anatomy (state chip, title, one meta line, people, actions), the Orbit UI kit,
  theme variables, and Simplified Chinese by default: English keys with their Chinese text in the catalogs of
  `Obsidian/orbit-core/locales/` (`shared/`, `collab/`, `personal/`). A plugin registers its catalogs as functions
  (`registerCatalogs([() => require("../../orbit-core/locales/collab/board")])`), so a catalog is read only when a
  Chinese text is first looked up in it, and every translation keeps its key's `{placeholders}`
  (`test/rule-catalogs.test.mjs`).
- The UI kit is the one source of controls. Build buttons, icon buttons, segmented controls, toolbars, searches, chips,
  popovers, rows, groups and switches with `ui-kit.js` (its helpers write the kit's markup and behaviour; see
  [shared UI modules](../CONTRACT.md#shared-ui-modules)), and write no private button, chip, toolbar, popover or row
  styles: a plugin's stylesheet only lays out its own surface around kit controls. The kit's CSS is one stylesheet per
  document that `orbit-core/ui/kit-styles.js` injects from `orbit-core/styles/`; every bundle that draws with the kit
  carries it, so a plugin that runs without Identity still has the kit, and a plugin's `styles.css` holds its own rules
  only. A plugin that does not draw with the kit (Diagrams) reads the kit's tokens with the same values as fallbacks.
  When a surface needs something the kit lacks, add it to the kit (helper, classes and a section in the `kit`
  scenario's gallery) instead of drawing it privately. Give controls stable hooks (`data-action`, `data-field`,
  `data-tab`) for tests and the guide's screenshots.
- A feature that writes shared records documents the record in CONTRACT.md, its retention and its privacy limits.
- Keep the agent bridge (`agent.mjs`) in step: each new user action that an agent may need gets a request operation.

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
| 9 | The ten plugins | Commands, views and settings; no plugin imports another |

`orbit-core/build` holds tools and stands outside this order. The order is written once, as `CORE_LAYERS` in
`test/helpers/import-graph.mjs`; a new folder of `orbit-core` gets its place there.

These tests in `orbit-collab-core/test` refuse new code that breaks the structure:

| Test | It fails on | Do this instead |
| --- | --- | --- |
| `rule-core-boundaries` | An import from a later step or from another folder of the same step | Move what both need to an earlier step, or let the caller hand it in |
| `rule-import-cycles` | An import that leads back to the module, also with `require` inside a function | Move what both need into a third module |
| `rule-foreign-methods` | Methods of another file that are copied onto a class or called with its `this` | Make an object with its own state that gets what it needs by name, as `HeldConfig` in `orbit-sync/src/held-config.js` does, and call it |
| `rule-plugin-interfaces` | A field of another Orbit plugin that is not its `api` | Add a function to the owner's `api` |
| `rule-plugin-interfaces` | A plugin ID in `orbit-core` | The plugin or the edition hands in the `api`, or registers it with `runtime/capabilities.js` |
| `rule-registry-keys` | A `Symbol.for(…)` name that a second module writes out | Get the key, or what stands under it, from the module that owns it |
| `rule-event-senders` | Code that waits for an `orbit-…:…` event that nothing sends | Use the name that the sender uses |
| `rule-module-reach` | A module that no plugin loads | Add it in the change that uses it |
| `rule-module-reach` | A module that only hands on another one | Require the module that holds the code |
| `rule-module-size` | A module of more than 1,000 lines | Give what has its own state or its own rule a module, with a test that loads it without its host |
| `rule-unbound-names` | A name that is not declared, imported or known from the host | Import it; a host name that no module used before joins `HOST_NAMES` in the test |

Calls that go on to another object are fine: `this.suite.name(…)` in Split View runs on the suite's own `this`.

The sites from before these tests stand in `test/allowlists/<package>.json`, one line for each. New code gets no line. When
a site goes, its line goes in the same change: `ORBIT_RATCHET=lower node --test <test file>` removes it. When code moves to
another file, move its lines by hand.

## 代码结构

依赖只朝一个方向：模块只能引用自己的文件夹，以及排在前面各层的文件夹。同一层的文件夹互不引用。

| 层 | 文件夹 | 内容 |
| --- | --- | --- |
| 1 | `orbit-core/locales`、`styles` | 词条和样式表，不引用其他文件夹 |
| 2 | `orbit-core/runtime` | 启动、调度、变更总线、能力注册、诊断、语言 |
| 3 | `orbit-core/storage`、`node`、`tasks` | 路径与文件、Git、任务图 |
| 4 | `orbit-core/markdown` | 笔记正文 |
| 5 | `orbit-core/ui` | 界面组件 |
| 6 | `orbit-core/stats`、`collab` | 统计；团队记录及其显示 |
| 7 | `orbit-core/comments`、`projects`、`split-explorer` | 两个版本都有的大块界面 |
| 8 | `orbit-collab-core` | 团队版的服务 |
| 9 | 十个插件 | 命令、视图和设置；插件之间不互相引用 |

`orbit-core/build` 里是工具，不在这个顺序里。顺序只写在一处：`test/helpers/import-graph.mjs` 的 `CORE_LAYERS`。`orbit-core` 新增文件夹时，在那里给它定好位置。

`orbit-collab-core/test` 里的下列测试会拦住破坏结构的新代码：

| 测试 | 什么会失败 | 应该怎么做 |
| --- | --- | --- |
| `rule-core-boundaries` | 引用后面的层，或同一层的另一个文件夹 | 把两边都要用的部分移到更前面的层，或由调用方传入 |
| `rule-import-cycles` | 引用绕一圈又回到自己，写在函数里的 `require` 也算 | 把两边都要用的部分放进第三个模块 |
| `rule-foreign-methods` | 把别的文件的方法抄到一个类上，或用这个类的 `this` 去调用 | 写成自带状态的对象，需要什么就按名字传入，像 `orbit-sync/src/held-config.js` 的 `HeldConfig` 那样，再去调用它 |
| `rule-plugin-interfaces` | 读取另一个 Orbit 插件除 `api` 以外的字段 | 在对方的 `api` 里加一个函数 |
| `rule-plugin-interfaces` | 在 `orbit-core` 里写插件 ID | 由插件或版本传入 `api`，或用 `runtime/capabilities.js` 注册 |
| `rule-registry-keys` | 第二个模块又写了一遍同一个 `Symbol.for(…)` 名称 | 向拥有它的模块要这个键，或直接要键下的内容 |
| `rule-event-senders` | 等待一个没有任何代码发出的 `orbit-…:…` 事件 | 改用发送方实际使用的名称 |
| `rule-module-reach` | 没有插件加载的模块 | 和用到它的改动一起加入 |
| `rule-module-reach` | 只把别的模块转出去的模块 | 直接引用真正写着代码的模块 |
| `rule-module-size` | 超过 1,000 行的模块 | 有自己的状态或规则的部分独立成模块，并写一条不需要宿主就能加载它的测试 |
| `rule-unbound-names` | 没有声明、没有从别的模块引入、也不是宿主提供的名称 | 补上引入；第一次用到的宿主名称，加进测试里的 `HOST_NAMES` |

把调用转给另一个对象没有问题：Split View 里的 `this.suite.name(…)` 用的是 suite 自己的 `this`。

这些测试加入之前就有的位置，列在 `test/allowlists/<包名>.json` 里，一处一行。新代码不能加行。位置消失时，在同一次改动里删掉它的那一行：运行 `ORBIT_RATCHET=lower node --test <测试文件>` 即可。代码搬到别的文件时，手工把对应的行一起搬过去。

## Testing rules

- Code holds no comments. Names say what a thing is, and a rule that used to be a comment is a test whose title is the
  rule's sentence, a static check, or a runtime guard that reports to diagnostics; rationale that no test can express
  goes to the commit message or to `docs/agent/`. Allowed: a hashbang on line 1 and a `/*!` license notice of vendored
  code (the shell installers keep their shebang). `node Obsidian/orbit-core/build/comments.mjs --check <files or
  folders>` lists the comments of a file; `--fix <files or folders>` strips them and writes a file only after its proof
  passes (it prints `fixed` or `refused` per file). The build strips every bundled module, so a built `main.js` holds
  its banner and the MIT block only. `test/comment-policy.test.mjs` enforces the rule; its `PENDING_ROOTS` lists the
  files that held comments before the rule and only shrinks (it is empty).
- Offline suites: `pnpm --dir Obsidian/orbit-collab-core test` runs `build.mjs --check` and then
  `test/run-suites.mjs`, which runs every test file of the suite folders (`orbit-testkit`, `orbit-core`, `orbit-collab-core` and
  the ten plugins; never `orbit-personal`) in one `node --test` with a 60 s limit per test and a leak guard that fails
  a file which leaves a timer armed after its last test. `node Obsidian/orbit-collab-core/test/run-suites.mjs
  orbit-board orbit-sync` runs some folders and `--list` prints the files it would run. Use the [offline suite options](testing.md#offline-suites)
  for local selection, isolation, shuffling and timing, never to narrow a release run. Each plugin's `npm test` runs
  its own folder (Orbit Comments' runs the collab-core, Identity and Comments folders), and `node --test
  scripts/release-policy.test.mjs` checks the release policy. Add tests only on the maintainer's request; update
  existing tests when behavior changes on purpose.
- Rules and budgets are tests. A rule that used to be a comment or a review habit is a test whose title is the rule's
  sentence (`test/rule-*.test.mjs`, for example the busy markup, kit controls, frame timing, startup, store paths,
  catalogs, agent operations, test loaders and [the structure of the code](#structure-of-the-code)), and the cost of each plugin is a budget (`startup-budget`,
  `resource-budget`, `render-budget`, `bundle-architecture`): bytes, modules evaluated at load, reads awaited in
  `onload` and what is left after unload. The sites that already broke a rule are listed in
  `test/allowlists/<plugin>.json`, the budgets in `test/budgets/<plugin>.json`; both may only shrink, so a new site or
  a higher number fails. After a merge or a clean-up, `node Obsidian/orbit-collab-core/test/run-suites.mjs
  --lower-ratchets` (after `build.mjs`, on an idle machine) lowers every list and budget to the tree. A number that
  must grow is raised with `node Obsidian/orbit-collab-core/test/helpers/measure-budgets.mjs --rebase <plugin>` in a
  commit of its own that gives the reason; without `--rebase` the tool only reports. The
  [build and verification boundary](../CONTRACT.md#build-and-verification-boundary) lists the rules.
- A test reaches a module through `createSandbox` of `test/load.cjs` and the module's exports, never by appending code
  to it (`test/rule-test-loader.test.mjs`), and disposes what it creates in `t.after()`.
- End-to-end checks run only in the isolated harness: its own temporary Git remote, device clones, Obsidian HOME,
  `--user-data-dir`, `--use-mock-keychain` and debug port, and for Orbit Projects a local stand-in for the GitHub API on
  `127.0.0.1`; never a real GitHub repository, account or token. Each scenario runs in the fixture it was written for
  (`--fixture classic` or `--fixture teamhub`, the vault in TeamHub's current shape), and the `upgrade` scenario with
  `--from <the previous build's commit>`. Run each scenario once per round, after integration; do not repeat a full
  pass after small changes.
- Never open `obsidian://` URLs for unknown folders, never use the user's running Obsidian or its CLI socket for tests,
  and confirm after every run that the test instances exited.
- In a test host, Obsidian 1.15 opens its Settings in a separate window when community plugins are turned on, and
  dialogs and menus open there while it is open; the harness closes it after enabling the plugins
  ([testing guide](testing.md#how-the-hosts-are-isolated)). Orbit Sync loads an updated build on a member's device only
  while the device is idle, and an open dialog (such as the getting started guide of a member who just joined) makes it
  wait: a scenario that expects an update closes the dialogs first.
- The pictures of the members' guide come from the same harness (`e2e/guide.mjs`, [its page](../e2e/guide/README.md));
  a build that changes a feature regenerates the shots of that feature's area.

## Installing into TeamHub

On the maintainer's device, with the TeamHub rules (`Guides/03-git-sync.md`, the `obsidian-cli` skill) in force:

1. Set `BUILD` in `orbit-identity/src/plugin.js` to the build's label (`YYYY.MM.DD`, or `YYYY.MM.DD-dev.N` for a
   development build): every bundle and the kit stylesheet carry `<suite version>+<BUILD>` as their stamp, and two
   builds with one label share it. Build from a committed state of `orbit-collab`, run the checks and record the
   commit.
2. Pause Orbit Sync (`sync.pause`), wait until it reports `paused`, and check that no `.git/index.lock` exists.
3. Copy each plugin's `main.js`, `manifest.json` and `styles.css` into `.obsidian/plugins/<id>/` (Orbit Cards:
   `orbit-tweet-card/`); update `Tools/obsidian/collaboration-plugins.json` (its `suite` entry from the release policy's
   `suite` object, the source commit and the hashes) and shared settings in `Tools/obsidian/` (`tools/obsidian/` before
   TeamHub's restructure). A plugin that the vault did not run before (Orbit Projects from the 0.1.0 development builds)
   also joins `community-plugins.json`, and its policy joins `sync.json` (Orbit Projects: `policy: shared` with
   `local: ["source", "openIn", "lastProject"]`, [CONTRACT](../CONTRACT.md#orbit-projects-in-the-suite)).
4. Commit once with a maintainer as author (`feat(obsidian): install Orbit in Obsidian Team <suite version>`), resume the sync
   and let it push.
5. Reload the plugins on this device, then read back: plugin versions, the device record (it must name the suite build
   `<suite version>+<YYYY.MM.DD>`, or `<suite version>+<YYYY.MM.DD>-dev.N` for a development build), Identity's journal
   diagnostics, `sync.status` and `diagnostics.recent` with `level: "error"`.

## Distribution notice

After the install is read back:

1. Write the release record `orbit-collab-v<suite version>.json` in the store's release folder,
   `collaboration/records/releases/` in TeamHub's store layout 2 (`Agent/collaboration/releases/` in layout 1; fields in
   [CONTRACT.md](../CONTRACT.md)): `version`, `build` and `plugins` from `suite.json`, title `Orbit in Obsidian Team <suite version>`.
   Orbit Notify shows every member a release row, a banner and an update to-do with **复制更新提示词**, which completes
   when that device runs the record's plugin versions. A development build keeps the release's plugin versions, so its
   record takes the next patch version as a pseudo-version and its `build` names the development build (0.1.0-dev.4:
   `orbit-collab-v0.0.10.json`, `build: "0.0.9+2026.11.09-dev.4"`); the to-do completes when that device runs that build
   ([release records](../CONTRACT.md#release-records)).
2. Update the TeamHub guide page `产品与研发/Orbit Tools/Orbit Collab/Orbit 协作套件更新指南.md`: what changed, how to
   update safely, and one ```text block with the agent prompt; it mentions `@all`, so devices on older builds get a
   mention. In the same change, add the build's entry to the changelog page `Orbit Collab 更新日志.md` in that folder
   (TeamHub's `Guides/10-orbit-suite.md`, section Changelog).
3. Read the device records the next day and follow up with members whose devices still run an older suite build.
