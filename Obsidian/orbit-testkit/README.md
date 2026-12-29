---
added: 2026-12-22
updated: 2026-12-23
---

# Orbit Test Kit

English | [简体中文](README.zh-CN.md)

> Archived — Superseded by [`Obsidian/orbit/`](../orbit/README.md) (0.1.0-dev.24).
> This retired multi-plugin package is kept for historical reference only. Active documentation: [Obsidian/orbit/README.md](../orbit/README.md), the documentation wiki `docs/wiki/`, and the [documentation index](../../docs/README.md).

Test parts for Orbit in Obsidian Team. Each part works alone; together they build a program, a computer or a whole team of devices. The package is private, is never bundled, has no dependencies and needs Node 22.19 or newer.

```sh
node Obsidian/orbit-collab-core/test/run-suites.mjs orbit-testkit
```

The runner uses `impact.mjs` and `record-inputs.mjs` to [select affected tests and time each file](../orbit-collab-core/docs/testing.md#offline-suites). Tests need not import them.

A test imports what it needs by path. The examples below are complete files for a package's `test/` folder; a test of this package runs every one of them.

| File | What it gives |
| --- | --- |
| `loader.cjs` | Loads product modules, each sandbox with its own instances and, if wanted, its own globals and built-in modules |
| `random.mjs` | Random values from a seed, `forAll`, `runStateMachine`; `ORBIT_SEED` repeats a run |
| `clock.mjs` | Timers, frames, idle callbacks, wall and monotonic time, a sleeping computer, a hidden window |
| `disk.mjs` | One `fs` over memory or a temporary folder, with faults and changes from outside |
| `adapter.mjs` | `app.vault.adapter` over any disk |
| `vault.mjs` | Obsidian's vault over any disk: files, folders, events, cache and settings |
| `obsidian.mjs`, `obsidian/` | App, plugins, metadata, links, Markdown editors, views, panes, the file explorer and controls |
| `network.mjs`, `github.mjs` | Offline HTTP routes and GitHub branch state |
| `contracts/`, `fakes/` | The same cases against providers and consumer fakes |
| `index.mjs`, `compose.mjs` | One import and a host with checked teardown |
| `program.mjs` | Clock, disk and loader as one program that can end and start again |
| `schedule.mjs` | `explore()`: the orders in which pending operations can finish |
| `crash.mjs` | `everyCrash()`: the end of a program at every write |
| `git.mjs`, `devices.mjs` | Real Git with a remote and clones; devices with the real Orbit Sync engine |
| `dom.mjs` | Windows and documents as strict as a browser, a person who clicks, types and drags, and Obsidian's DOM helpers |
| `comparisons.mjs`, `print.mjs`, `process-guard.mjs` | Short failures, a limit on memory, and an end for a test process that stands still |
| `old-stores/` | Real stores from older Team and Personal builds, damage fixtures, and plain-JSON expectations ([README](old-stores/README.md)) |

## Loader and clock

`source(path)` loads a module below `Obsidian/`. With `globals`, the modules get their own `Date`, timers and `globalThis`, and the test process stays as it is.

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import loader from "../../orbit-testkit/loader.cjs";

test("diagnostics carry the device's own time", async () => {
  const clock = createClock({ now: "2026-12-01T08:00:00Z" });
  const sandbox = loader.createSandbox({}, { globals: clock.globals({ offsetMs: 90_000 }) });
  const { stampAfter } = sandbox.source("orbit-core/collab/core-constants.js");
  assert.equal(stampAfter(), "2026-12-01T08:01:30.000Z");
  await clock.advance(1000);
  assert.equal(stampAfter(), "2026-12-01T08:01:31.000Z");
});
```

`advance(ms)` runs what is due and waits for promises and files in between, real files included; `until(promise)` moves the time as far as the promise needs and fails when nothing can wake it any more. A real child process does not hold a step back: pass its promise to `clock.track()`. `sleepComputer(ms)`, `setWallClock(time)` and `hide()` do what a laptop, a corrected clock and a minimized window do. For code that cannot be loaded through a sandbox, `clock.install(t)` replaces the globals of the process until the test ends or you call the restore function it returns. With nested installations the most recent active clock wins, regardless of cleanup order. `queueMicrotask` still shares the native microtask queue with promise callbacks and needs no clock advance.

## Disk and faults

`createMemoryDisk(files, { platform })` behaves as the disk of a Mac (default), of Windows or of Linux: letter case, composed and decomposed names, separators, error codes. A test compares the Mac's answers with a real disk; those of Windows and Linux have not been checked on such a computer. `createFolderDisk(t, files)` offers the same over a real temporary folder.

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";

const save = async (disk, text) => {
  await disk.fs.promises.writeFile(disk.at("state.json.tmp"), text);
  await disk.fs.promises.rename(disk.at("state.json.tmp"), disk.at("state.json"));
};

test("a full disk leaves the last saved state readable", async () => {
  const disk = createMemoryDisk({ "state.json": "{\"n\":1}" });
  disk.faults.tear("writeFile", { path: "state.json.tmp", keep: 0.5, code: "ENOSPC" });
  await assert.rejects(save(disk, "{\"n\":2}"), { code: "ENOSPC" });
  assert.equal(disk.text("state.json"), "{\"n\":1}");
  disk.faults.assertUsed();
});
```

`faults` has `fail`, `tear`, `delay`, `hold`, `before` and `after`. A filter takes `path` (text or pattern), `nth` and `times`; the operation is a name such as `"rename"`, or `"writes"`. `disk.outside` changes files as another program does, also with `{ eol: "\r\n", bom: true }`.

`createVault(disk, { clock })` is `app.vault` over that disk; `await vault.load()` lists the files. A test holds its answers, events and errors to those of Obsidian 1.15.1's own classes. As there, what another program writes is seen a moment later, a rename fires one event for each file, and `vault.read()` drops a byte order mark that `adapter.read()` keeps. A rejected `adapter.read()` does not trigger a `raw` event, so a plugin must arrange its own retry. A rejected `adapter.readBinary()` queues a file check that emits `raw`. A plugin can wrap `adapter.reconcileDeletion` to keep hidden items in the list.

## Orders of operations

`explore(scenario)` runs a scenario again and again. Each file operation, Git command, timer and `step()` is a point at which another activity may go first. It tries every order with up to `swaps` overtakings (2), at most `runs` of them (400); `{ orders: "random", seed }` picks at random.

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { explore } from "../../orbit-testkit/schedule.mjs";

const TASK = { title: "", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false };
const ID = number => `0000000${number}-0000-4000-8000-000000000000`;

test("a write and a refresh at the same time show both what was written and what was there", async () => {
  await explore(async ({ program, run }) => {
    const app = program({ files: { "Collaboration/store.json": "{\"layout\":2}\n" } });
    const layout = app.source("orbit-core/collab/store-layout.js");
    layout.setStoreRoot("Collaboration");
    layout.setLayout(2);
    const { Journal } = app.source("orbit-core/collab/journal.js");
    const journal = new Journal({ adapter: createAdapter(app.disk, { clock: app.time }), actor: () => "alice", checkIgnore: async () => false });
    await journal.mutate("task", ID(1), { ...TASK, title: "First" });
    await Promise.all([
      run("write", () => journal.mutate("task", ID(2), { ...TASK, title: "Second" })),
      run("refresh", () => journal.refresh()),
    ]);
    assert.deepEqual(journal.list("task").map(record => record.values.title).sort(), ["First", "Second"]);
  }, { runs: 60 });
});
```

For slow scenarios, register `for (const [name, run] of oneSwapCases(scenario, { runs: 8, seed: 17 })) test(name, run);`. Each case has its own timeout. The same seed selects the same orders as `explore` with `swaps: 1`: two initial orders, then six swaps. A swap run alone first records the baseline. The cases share only the plan, so create the test devices inside the scenario. If there are too few swaps, the missing cases fail.

A failure prints the order and a `replay: [...]` option. Paste it into the options of `explore()` and the test runs exactly this order: a regression test. If the repaired code can no longer reach the order, the replay passes and its result says `followed: false`, so keep the exploration beside it.

A scenario must do the same in every run: take time, random values and files from what it is given.

## Crash and restart

`everyCrash({ files, run, check })` ends the program before the first write, inside and after each one, starts a new program over the same disk and calls `check`.

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { everyCrash } from "../../orbit-testkit/crash.mjs";

test("a crash at any write leaves the old state or the new one", async () => {
  await everyCrash({
    files: { "state.json": "old" },
    run: async ({ fs, disk }) => {
      await fs.promises.writeFile(disk.at("state.json.tmp"), "new");
      await fs.promises.rename(disk.at("state.json.tmp"), disk.at("state.json"));
    },
    check: ({ disk }) => assert.ok(["old", "new"].includes(disk.text("state.json"))),
  });
});
```

A failure prints `replay: "inside writeFile state.json"`; as an option it repeats this one point. `run` and `check` get a program: `fs`, `disk`, `clock`, `source()`, `restart()`. The kit ends a program, it does not cut the power: a write that has finished stays on the disk.

## Git and devices

`createGitLab(t)` works in a home of its own and never reads your Git configuration. A test that runs Git itself passes `env: gitEnvironment()` of `quiet-git.cjs`: a home of its own, no background maintenance, and none of the `GIT_*` variables that a Git hook, `git rebase --exec` or `git bisect run` hands on, so Git never works in the repository that started the tests. `environmentWithoutGit()` is your own environment without those variables, for a tool or an app that a test starts. `rule-git-environment.test.mjs` refuses any other environment.

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGitLab } from "../../orbit-testkit/git.mjs";

test("a clone sees what another member pushed", t => {
  const lab = createGitLab(t, { files: { "notes/a.md": "one\n" } });
  const bob = lab.clone("bob");
  lab.push("carol", { "notes/a.md": "two\n" });
  lab.git(bob, "pull", "-q", "--ff-only");
  assert.equal(lab.git(bob, "show", "HEAD:notes/a.md"), "two\n");
  assert.deepEqual(lab.locks(), []);
});
```

`createTeam(t)` gives each device a clone, a login, a clock offset and the real engine.

```js
import { test } from "node:test";
import { createTeam } from "../../orbit-testkit/devices.mjs";

test("two members who change different lines of a note keep both changes", async t => {
  const team = await createTeam(t, { devices: ["maint", { name: "phone", login: "bob", offsetMs: 90_000 }], files: { "notes/a.md": "one\ntwo\nthree\n" } });
  team.device("maint").edit("notes/a.md", text => text.replace("one", "one by maint"));
  team.device("phone").edit("notes/a.md", text => text.replace("three", "three by bob"));
  await team.converged();
  team.nothingLost();
  team.noLocks();
});
```

`team.random({ seed, steps })` lets the devices edit and sync at random and prints the story when a check fails. `device.faults.fail("git push", { code: GIT_FAILURES.offline })` breaks a command, `device.restart()` quits and starts, `team.unchanged(path, text)` checks what a member may not change. `createTeam(t, { land: (device, work) => adapterOf(device).queue(work) })` lets the Git commands that change a device's files take their turn in its file queue, as Orbit Sync does in Obsidian. `nothingLost()` looks for lines written through `write` and `edit` in notes, conflict records and kept copies. The devices run the engine only, without Orbit Sync's shell, an editor or the edit rules.

## DOM

`createDom({ clock })` gives a window and its document, and `globals()` hands them to a sandbox. Nothing global is touched, so two devices can each have their own.

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDom } from "../../orbit-testkit/dom.mjs";

test("the Enter that ends a composition does not send the reply", () => {
  const dom = createDom();
  const sent = [];
  const reply = dom.document.body.createEl("textarea");
  reply.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) sent.push(reply.value);
  });
  dom.click(reply);
  dom.compose(["n", "ni"], "你", { key: "Enter" });
  assert.deepEqual(sent, []);
  dom.press("Enter");
  assert.deepEqual(sent, ["你"]);
});
```

67 small programs ran in Chrome with real clicks, keys, compositions and drags; a test holds this DOM to the recorded answers (`test/helpers/record-dom-answers.mjs` records them again). So `children` is live and no array, `style.width = 10` changes nothing, a removed element loses the focus with a `blur`, and `focus()` ignores what is hidden, disabled or inert.

- Acting as a person: `click`, `rightClick`, `hover`, `type`, `press("Enter", { mod: true })`, `compose`, `paste`, `choose`, `drag`, `dropFiles`, `scroll`, `leaveWindow` and `comeBack`. They reach only what is shown and say why not. If a listener throws, the action throws; any other error fails the next step of the clock. `element.click()` stays what code does.
- Size and style: `<style>` elements and `dom.css(".row", { height: "28px" })` count, with weight, nesting, variables and media questions. The layout is simple: blocks stand below each other, a flex row stands side by side, and a character is 8 by 20 pixels. `dom.place(element, { left, top, width, height })` sets a box by hand. Do not test looks here.
- Windows: `openWindow()` opens a second one with classes of its own, as a pop-out has; `resize`, `setMedia({ dark: true })`, `hide` and `setOnline` change the surroundings.
- Leftovers: `const before = dom.snapshot()` and later `dom.leftovers(before)` name every listener, observer, element and class that stayed.

What the DOM lacks fails loudly: shadow trees, pseudo-elements, `execCommand`, unknown media features and unknown style names.

## Metadata

Call `const cache = createMetadataCache(vault, { delay: 20 })` from `obsidian/metadata.mjs` after `await vault.load()`. `await cache.initialize()` installs the listeners and fires `finished`, not `changed`. A previous parse stays visible until `await vault.clock.advance(20)` or `await cache.flush()`. Link resolution follows parsing. If size and modification time both match the cached entry, the index can miss an edit. Renames move the entry without a `changed` event. Use `await cache.dispose()` at teardown.

## File manager

`createFileManager(vault, cache, { confirmLinks })` in `obsidian/file-manager.mjs` runs `processFrontMatter` inside `vault.process`. To rename, use `await vault.clock.until(manager.renameFile(file, path))`: the move waits for clean metadata, then the manager offers to rewrite links unless `alwaysUpdateLinks` is on. Supply `confirmLinks: changes => true` or return false to decline. An unanswered prompt throws after the move, not before it. `createNewFile(folder, name, extension, text)` takes a free name and makes the folders that the name contains.

## Editor

`createEditor({ text, livePreview: true, onChange })` from `obsidian/editor.mjs` exposes the editor and `editor.cm.dispatch(spec)`. Positions count UTF-16 units after line endings become LF. A Live Preview transaction that edits inside the hidden properties can disappear in full: check `editor.getValue()` afterwards. Use `filter: false` to bypass the filter. `editor.undo()` and `editor.redo()` take back and repeat one transaction at a time, as CodeMirror does once half a second has passed between two edits. A transaction with `annotations: [cm.Transaction.addToHistory.of(false)]` is no step: it stays, and the steps around it move along. What a view sets with `setViewData(text, false)` is a step; a new file starts without any. The kit does not run CodeMirror extensions.

## Markdown views

`await createMarkdownView(vault, file, { mode: "live" })` from `obsidian/views.mjs` opens Live Preview. Use `"source"` for Source mode and `"preview"` for Reading view. Typing calls `requestSave()`; advance the clock by 2,000 ms or use `await view.save()`. The view reads and saves through `view.app.vault`, where Orbit Sync steps in. Unlike typing, `setViewData(text, false)` does not request a save; it replaces only the lines that differ, so the cursor keeps its place. The view waits for a running save and restores its previous base on failure. For external writes, the default merger compares LF and CRLF text in editor coordinates and handles one disjoint edit per side. The view keeps the original line endings of the new disk text as its saved base only after a successful merge. Overlapping edits need a custom `merge(base, draft, outside)`; a failed merge leaves the previous base and the draft intact. As in Obsidian, nothing is merged when the last saved text is empty: the text from outside takes the place of what was typed. Call `view.unload()` when done.

## Workspace and leaves

`createWorkspace(vault, { dom })` from `obsidian/workspace.mjs` starts before layout. Register views on `workspace.app.viewRegistry`, call `await workspace.loadLayout()`, then `await vault.clock.advance(0)` to run the waiting callbacks. Open a file with `await workspace.getLeaf("tab").openFile(file)`; `"window"` creates a pop-out, and `workspace.moveLeafToPopout(leaf)` moves an open tab into one. As in Obsidian, the view goes along until its plugin calls `leaf.rebuildView()`; the new view then gets the ephemeral state of the old one, such as words not yet saved. Hidden restored tabs defer construction until `loadIfDeferred()` or `revealLeaf(leaf)`. Two panes of one note share what is typed after 10 ms, before it is saved. The pane of a deleted note becomes empty, and its tab closes when another one stands beside it. Obsidian first goes back to the note that the tab showed before; the kit keeps no tab history. `createLeafBySplit(leaf, direction, before)` divides a pane and its share of the space. Call `await workspace.dispose()` to close views and windows.

## Obsidian host

`createObsidian({ files })` from `obsidian.mjs` returns `app`, the `obsidian` module, `clock`, `dom`, `disk` and `sandbox()`. Use `await host.load("orbit-notify")` for one real plugin before layout, or `await host.start(["orbit-identity", "orbit-notify"])` for startup in that order. Each plugin gets its own module cache in one window. The host registers editor extensions but does not execute them or render Markdown. Menus, notices, modal controls and settings use the test DOM; `host.messages` keeps the text of every notice after it is gone. End with `await host.dispose()`.

To quit and start again, give the host the clock of a device: `createObsidian({ clock: time, disk })` with `const time = clock.device()`. `disk.end()` and `time.stop()` end the program in the middle of its work. After `disk.restart()`, a new device clock and a new host go on over the same files.

## Keys and scopes

`app.keymap` follows Obsidian 1.15.1. Each window has its own stack of scopes, and the top one sees a key before the field that has the focus. Its first match decides, and only the answer `false` keeps the key from the field. A key the scope does not know goes to its parent, never to the scope below it. A modal opens with a scope of its own and moves the focus to its first control. When it closes, it gives both back. In a test, press keys with `host.dom.press("Enter", { mod: true })` and do not call a handler. `host.openScopes()` lists the scopes that are open, and the teardown of `compose()` names those a test left behind.

## File explorer

`fileExplorer: true` adds Obsidian's file list and drag and drop. It sorts, filters and draws rows, creates and renames items, handles the clipboard, opens the menu of a row and takes files from the system. A plugin can patch it as it patches Obsidian's. The host stands for Obsidian 1.15.1; with `version: "1.16.2"` the list is in the view's `contentEl` and the toolbar beside it, as in that version. `sidebarWith(...panes)` makes a saved layout with these views below each other in the left sidebar; a pane is a view type or `[type, share]`. All rows of an open folder are drawn, not only those in sight.

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";
import { FILE_EXPLORER, sidebarWith } from "../../orbit-testkit/obsidian/file-explorer.mjs";

test("a note dragged onto a folder moves there", async t => {
  const layout = JSON.stringify(sidebarWith(FILE_EXPLORER));
  const host = createObsidian({ fileExplorer: true, files: { ".obsidian/workspace.json": layout, "plan.md": "text", "Work/old.md": "" } });
  t.after(() => host.clock.until(host.dispose()));
  await host.clock.until(host.start());
  await host.clock.advance(100);
  const { fileItems } = host.workspace.getLeavesOfType(FILE_EXPLORER)[0].view;
  host.dom.drag(fileItems["plan.md"].selfEl, fileItems.Work.selfEl);
  await host.clock.advance(100);
  assert.equal(host.disk.text("Work/plan.md"), "text");
});
```

## Canvas view

`canvas: true` adds Obsidian's canvas view, and `leaf.openFile(file)` opens a `.canvas` file in it. `view.canvas` draws: `createTextNode({ id, pos, text })`, `deleteNode(node)`, `undo()` and `redo()`. `nodes.get(id).startEditing()` gives the editor of a card. `dragNode(node)` and `drawEdge(id, node)` start with the pointer down and end with `drop()` or `cancel()`. The view does what it does in Obsidian 1.15.1 and 1.16.2:

- It saves two seconds after the first change. A text from outside takes the place of what is not saved yet, because the view does not call itself plain text.
- A letter typed in a card is in the view's text at once, a drag or an arrow only after the drop.
- Undo knows whole states: one 250 ms after a change, and one for every text from outside.
- An empty file is an empty canvas. Missing sides of an arrow are filled in, and a file that is no JSON does not open.

`canvasText(value)` from `obsidian/canvas-view.mjs` writes a canvas in Obsidian's rows. The kit draws no picture and knows neither zoom nor groups.

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

test("a card that is drawn is in the file two seconds later", async t => {
  const host = createObsidian({ canvas: true, files: { "Plan.canvas": "" } });
  t.after(() => host.dispose());
  await host.start();
  const leaf = host.workspace.getLeaf("tab");
  await leaf.openFile(host.vault.getFileByPath("Plan.canvas"));
  leaf.view.canvas.createTextNode({ id: "1", pos: { x: 0, y: 0 }, text: "first step" });
  await host.clock.advance(2000);
  assert.equal(JSON.parse(host.disk.text("Plan.canvas")).nodes[0].text, "first step");
});
```

## Offline HTTP

`createNetwork({ clock, latency, addresses })` from `network.mjs` serves `fetch`, Obsidian’s `requestUrl` and Node’s `http` and `https` (`network.builtins`). Use `network.route("GET", url, { json: { ok: true } })`, a function of the request, or `failNext`, `redirect` and `limit(method, url, ms)`. The newest matching route wins. No unmatched URL or name lookup reaches the network. Only the test clock advances latency and deadlines.

## GitHub

`createGitHub({ network, repo: "org/notes", files })` in `github.mjs` adds offline routes for the current user, repository, refs, commits, text files and open pulls. A successful PUT moves only the named branch. Reading by the old commit still returns the old text; a stale file version returns 409. IDs are deterministic placeholders, not Git object hashes. Use `github.dispose()` to remove the routes.

## Provider contracts

`contract(name, cases, { provider: startReal, fake: startFake })` in `contracts/index.mjs` runs every case with a fresh provider and passes the test context to its factory. The suites cover Identity during startup and comments registration, Sync without an engine, Notify subscriptions, capability ownership and journal member edits. The corresponding factories in `fakes/index.mjs` implement these slices only. For other behavior use the real plugin or add a case against both before extending a fake.

## Plugin and store lifecycles

`pluginCases` runs the same registration and unload checks for all ten Team plugins. `storeCases` writes a value, closes the writer, opens a fresh module cache over the same disk and reads the value twice. The adapters in `test/store-contracts.test.mjs` cover the journal, document policy, legacy document metadata, history, project snapshots, notification delivery, sync conflicts and card heights. A new adapter supplies `read`, `write` and, when applicable, `close`.

## Composition

Import individual parts or use `index.mjs` from ESM or CommonJS. `await compose({ files, plugins, clock, disk, vault, dom, network, git })` supplies the missing test parts and starts the chosen plugins before restoring layout. Git is opt-in: pass a Git lab instead of a disk to work in a fresh clone. Share one clock among supplied parts. Each app has its own window and module registry. `dispose()` closes the host and reports timers, listeners, observers, windows, pending requests, Git processes and locks, file handles and watchers left behind. The caller still owns parts it supplied.

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { compose } from "../../orbit-testkit/index.mjs";

test("typing in Live Preview changes the note on disk", async t => {
  const host = await compose({ files: { "note.md": "before" } });
  t.after(() => host.dispose());
  const leaf = host.workspace.getLeaf(false);
  const file = host.vault.getFileByPath("note.md");
  await leaf.openFile(file);
  leaf.view.editor.setValue("after");
  await host.clock.advance(2000);
  assert.equal(host.disk.text(file.path), "after");
});
```

## Short failures and memory

Node prints both values of a failing `assert.equal` in full. For two elements of one document that takes gigabytes. The kit compares large values itself and shows one line for each and the first difference. A stand-in of your own prints in one line with `printsAs(target, describe)`; a rule test asks for it.

The leak guard of the suite ends a test process that uses more than 1.5 GB (`ORBIT_TEST_MEMORY_MB`) or whose parent is gone, and names the running test. It is loaded by `run-suites.mjs`, not by a plain `node --test`.
