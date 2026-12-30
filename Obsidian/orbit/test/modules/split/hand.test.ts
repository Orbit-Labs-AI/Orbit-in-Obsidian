import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import type { App, TAbstractFile } from "obsidian";
import { documentModule } from "../../../src/contracts/document.ts";
import { lifecycleModule, openPreview } from "../../../src/contracts/lifecycle.ts";
import {
  dialogMoveTo, inspectPath, openFolderPicker, openReason, splitChangedSignal, splitHost, splitModule, updatePane, updateRules,
  type ExplorerItem, type ListHears, type ListPlace, type PaneId,
} from "../../../src/contracts/split.ts";
import {
  continueMove, copyFiles, linkHost, moveFiles, moveHost, moves,
  type MoveHost,
} from "../../../src/contracts/split-moves.ts";
import {
  contract, files, implement, offer, Orbit, updateSettings, ways, type Context, type Json, type Module, type Screen,
} from "../../../src/kernel/index.ts";
import { dragHandlers } from "../../../src/modules/split/drag.ts";
import { mountSidebar } from "../../../src/modules/split/sidebar.ts";
import { SplitEngine } from "../../../src/modules/split/engine.ts";
import { drawMoveToDialog, folderChoices } from "../../../src/modules/split/move-to.ts";
import { foldersOf } from "../../../src/modules/split/strip.ts";
import { drawPaneManagerDialog } from "../../../src/modules/split/view.ts";
import { stoppedMoveBanner, WaitingMoves } from "../../../src/modules/split/waiting.ts";
import { dragPart } from "../../../src/platform/services/explorer-drag.ts";
import type { OpenPane } from "../../../src/platform/services/explorer-parts.ts";
import { createLinkHost } from "../../../src/platform/services/split-moves.ts";
import { h, mount, screens, type Screens } from "../../../src/ui/index.ts";
import { goes, linesOf, type Offers } from "../../../src/ui/shell/ways.ts";
import { createSurface } from "../../../src/ui/surface.ts";
import { MemoryFiles } from "../../kit/services/files.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { makeHost, splitMod } from "./kit.ts";

async function setupHand(t: TestContext, options: {
  notes?: Record<string, string>;
  folders?: readonly string[];
  denyInto?: (into: string) => boolean;
  withLifecycle?: boolean;
} = {}) {
  const world = new World(920);
  let rightsCalls = 0;
  let context!: Context;
  const opened: { id: string; input: unknown }[] = [];
  const dom = domHost();
  t.after(() => dom.dispose());

  const rights = contract({ id: "test-hand-rights", guards: true });
  const rightsMod: Module = {
    of: rights,
    load: async () => ({
      default: implement(rights, owner => {
        context = owner;
        return {
          guard: {
            may({ operation, input }) {
              if (operation === moveFiles || operation === copyFiles) {
                rightsCalls += 1;
                const into = (input as { into?: string })?.into ?? "";
                if (options.denyInto?.(into)) {
                  return { yes: false, code: "not-allowed-here", says: { zh: "维护者禁止移入此文件夹。", en: "Maintainers restrict this folder." } };
                }
              }
              return { yes: true };
            },
            sees: () => true,
          },
        };
      }),
    }),
  };

  const fakeLifecycleMod: Module | null = options.withLifecycle ? {
    of: lifecycleModule,
    load: async () => ({
      default: implement(lifecycleModule, (() => ({
        alarms() {},
        operations: {
          ...Object.fromEntries(Object.keys(lifecycleModule.operations).map(name => [name, () => ({})])),
          openPreview: (input: unknown) => {
            opened.push({ id: openPreview.id, input });
            return { shown: "here" as const };
          },
        },
        follows: Object.fromEntries(Object.keys(lifecycleModule.follows ?? {}).map(name => [name, () => {}])),
        gives: Object.fromEntries((lifecycleModule.gives ?? []).map(g => [g.id, () => {}])),
      })) as never),
    }),
  } : null;

  const fakeDocMod: Module | null = options.withLifecycle ? {
    of: documentModule,
    load: async () => ({
      default: implement(documentModule, () => ({
        guard: { may: () => ({ yes: true }), sees: () => true },
        operations: Object.fromEntries(Object.keys(documentModule.operations).map(name => [name, () => ({})])),
        gives: Object.fromEntries((documentModule.gives ?? []).map(g => [g.id, () => ({})])),
      }) as never),
    }),
  } : null;
  const mods = [rightsMod, splitMod, ...(fakeDocMod ? [fakeDocMod] : []), ...(fakeLifecycleMod ? [fakeLifecycleMod] : [])];
  const device = new Device(world, mods, "alice");
  const life = new AbortController();
  t.after(() => life.abort());
  const vault = new MemoryFiles({ clock: device.clock, signal: life.signal, emit: (sig, change) => context.emit(sig, change) });
  for (const folder of options.folders ?? ["Desk", "Harbour", "Locked", "Archive"]) vault.seed(folder);
  for (const [path, text] of Object.entries(options.notes ?? { "Desk/plan.md": "# Plan", "Desk/two.md": "# Two" })) {
    vault.seed(path, text);
  }
  const fs = vault.service;
  const disk: MoveHost = {
    async save() {},
    make: async path => { if (fs.get(path)) return false; vault.putFolder(path); return true; },
    clear: async path => {
      if ([...fs.all()].some(file => file.path.startsWith(path + "/"))) return false;
      vault.remove(path);
      return true;
    },
    copy: async (from, to) => {
      if (fs.get(to)) return false;
      vault.put(to, await fs.bytes(from));
      return true;
    },
  };
  const links = createLinkHost({
    vault: {
      getFiles: () => [...fs.all()].filter(f => !f.folder).map(f => ({ path: f.path, extension: f.path.split(".").at(-1) })),
      getAbstractFileByPath: (path: string) => fs.get(path) ? { path } : null,
      read: ({ path }: { path: string }) => fs.read(path),
      modify: async ({ path }: { path: string }, text: string) => { await fs.write(path, null, text); },
    },
    metadataCache: { resolvedLinks: {}, getFileCache: () => null, getFirstLinkpathDest: () => null },
  } as unknown as App);

  let orbit!: Orbit;
  const ui: Screens = {
    host: dom.host,
    stay: signal => orbit.stay(orbit.me, signal),
    pressed: () => undefined,
    here: dom.ground,
    note: { value: null, peek: () => null, subscribe: () => () => {} } as unknown as Screens["note"],
    notes: {
      cursor: () => null,
      picked: () => null,
      text: async () => null,
      show: async () => {},
    },
    again() {},
    async open(what, input) {
      opened.push({ id: what.id, input });
    },
    lines: () => [],
  };

  orbit = await world.finish(Orbit.open(device.host(), mods, {
    ...device.setup(),
    language: () => dom.host.language.value,
    services: [
      offer(files, fs),
      offer(splitHost, makeHost()),
      offer(moveHost, disk),
      offer(linkHost, links),
      offer(screens, ui),
    ],
  }));
  t.after(async () => { await world.finish(orbit.close()); });
  await world.finish(orbit.part("split").start());
  if (fakeLifecycleMod) await world.finish(orbit.part("lifecycle").start());
  await world.finish(orbit.still());

  const engine = new SplitEngine(context, fs, makeHost());
  return {
    world, orbit, fs, vault, dom, ui, engine, opened,
    getRightsCalls: () => rightsCalls,
    resetRightsCalls: () => { rightsCalls = 0; },
  };
}

it("Why this file section? reads the selected file or folder, names its active rule and leaves both in place", { tags: ["split.inspect-path"] }, async t => {
  const { orbit, dom, fs, world } = await setupHand(t);
  await world.finish(orbit.me.call(updateRules, { scope: "device", patterns: [
    { pattern: "/Desk/*.md", target: "agent", negated: false, foldersOnly: false },
  ] }));
  let allWays: Parameters<typeof linesOf>[1] = [];
  orbit.me.items(ways, items => { allWays = items; })();
  const offers: Offers = { orbit, note: "Desk/two.md", dialogs: [], open: async () => {} };
  const lines = (at: string, about: Json) => linesOf(offers, allWays, at, about, async (way, input) => {
    const go = goes(offers, way, input);
    assert.equal(way.data.invokes.id, openReason.id);
    assert.ok(typeof go === "function");
    await go(orbit.press());
  });
  const path = "Desk/plan.md", inspect = async () => (await world.finish(orbit.me.call(inspectPath, { path }))).out;
  const before = await inspect(), file = lines("file", { path }), folder = lines("folder", { path: "Desk" });
  const why = file.find(line => line.label[1] === "Why this file section?");
  assert.ok(why, "the file menu must explain the current section without switching it");
  assert.ok(!why.direct && folder.some(line => line.id === why.id && !line.direct));
  assert.ok(!lines("files-multi", { paths: [path, "Desk/two.md"] }).some(line => line.id === why.id));
  const doc = dom.win.document;
  assert.equal(!!doc.querySelector(".orbit-dialog"), false, "ordinary reads remain silent");
  const changes: string[] = [];
  orbit.me.on(splitChangedSignal, event => changes.push(event.reason));
  await world.finish(Promise.resolve(why.onPress({ ground: dom.ground, at: doc.body, life: dom.life, event: new dom.win.Event("click") })));
  dom.flushFrames();
  assert.deepEqual(dom.errors.map(String), []);
  const shown = doc.querySelector(".orbit-dialog")?.textContent ?? "";
  assert.ok(shown.includes(path) && shown.includes(before.summary), shown);
  assert.match(shown, /“Agent”/);
  assert.match(shown, /device/);
  assert.match(shown, /\/Desk\/\*\.md/);
  assert.doesNotMatch(shown, /two\.md/);
  assert.deepEqual(await inspect(), before);
  assert.equal(await world.finish(fs.read(path)), "# Plan");
  assert.deepEqual(changes, []);
});

describe("split hand: drag-and-drop, Move to a folder, waiting banner, and explorer-drag", {
  tags: ["split.drag-drop", "split.move-to-folder", "split.batch-actions", "split.section-history"],
}, () => {
  it("a section drop names the same pane as its renamed heading", async t => {
    const { world, orbit, engine, ui } = await setupHand(t);
    await world.finish(orbit.me.call(updatePane, { action: "update", pane: "agent", name: { zh: "助手", en: "Assistants" } }));
    const handlers = dragHandlers(engine, ui, () => ui.stay(ui.host.life.signal));
    assert.deepEqual(handlers.over!("agent", { folder: null, at: "room" }, { from: "here", paths: ["Desk/plan.md"] })?.says,
      { zh: "移到“助手”", en: "Move to “Assistants”" });
  });

  it("checks rights once per hovered folder, moves on drop with Undo toast, refuses forbidden/self drops, and hands archive drops to lifecycle", async t => {
    const { world, orbit, fs, dom, ui, engine, opened, getRightsCalls, resetRightsCalls } = await setupHand(t, {
      denyInto: into => into === "Locked",
      withLifecycle: true,
    });
    const stayCtl = new AbortController();
    t.after(() => stayCtl.abort());
    const stay = orbit.stay(orbit.me, stayCtl.signal);
    const handlers = dragHandlers(engine, ui, () => stay);

    resetRightsCalls();
    const first = handlers.over!("middle", { folder: "Harbour", at: "row" }, { from: "here", paths: ["Desk/plan.md"] });
    const second = handlers.over!("middle", { folder: "Harbour", at: "row" }, { from: "here", paths: ["Desk/plan.md"] });
    assert.deepEqual(first, { takes: true, says: { zh: "移入“Harbour”", en: "Move into Harbour" } });
    assert.deepEqual(second, first);
    assert.equal(getRightsCalls(), 1, "hovering the same folder must ask rights only once");

    const forbidden = handlers.over!("middle", { folder: "Locked", at: "row" }, { from: "here", paths: ["Desk/plan.md"] });
    assert.equal(forbidden?.takes, false);
    assert.match(forbidden?.says.en ?? "", /Maintainers restrict/);

    const selfDrop = handlers.over!("middle", { folder: "Desk", at: "row" }, { from: "here", paths: ["Desk"] });
    assert.equal(selfDrop?.takes, false);

    const sameDrop = handlers.over!("middle", { folder: "Desk", at: "row" }, { from: "here", paths: ["Desk/plan.md"] });
    assert.equal(sameDrop?.takes, false);
    assert.equal(sameDrop?.says?.zh, "已经在这个文件夹中。");

    const extForbidden = handlers.over!("middle", { folder: "Locked", at: "row" }, { from: "outside", names: ["photo.png"] });
    assert.equal(extForbidden?.takes, false);

    const archiveHover = handlers.over!("middle", { folder: "Archive", at: "row" }, { from: "here", paths: ["Desk/plan.md"] });
    assert.deepEqual(archiveHover, { takes: true, says: { zh: "归档…", en: "Archive…" } });
    handlers.drop!("middle", { folder: "Archive", at: "row" }, { from: "here", paths: ["Desk/plan.md"] });
    await world.finish(orbit.still());
    assert.equal(opened.at(-1)?.id, openPreview.id);
    assert.deepEqual(opened.at(-1)?.input, { action: "archive", paths: ["Desk/plan.md"] });

    handlers.drop!("middle", { folder: "Harbour", at: "row" }, { from: "here", paths: ["Desk/plan.md"] });
    await world.finish(orbit.still());
    assert.equal(fs.get("Desk/plan.md"), undefined);
    assert.ok(fs.get("Harbour/plan.md"));
    dom.flushFrames();
    const toastText = dom.dom.window.document.body.textContent ?? "";
    assert.match(toastText, /1 file moved/);
    const undoBtn = [...dom.dom.window.document.querySelectorAll("button")].find(btn => btn.textContent?.includes("Undo"));
    assert.ok(undoBtn, "move toast must offer Undo");
    undoBtn.click();
    await world.finish(orbit.still());
    assert.ok(fs.get("Desk/plan.md"), "clicking Undo must move the file back");
    assert.equal(fs.get("Harbour/plan.md"), undefined);
  });

  it("offers split.menu-move-to across file/folder/files-multi, lists 450+ folders with refusal reasons, searches and moves", async t => {
    const manyFolders = ["Desk", "Harbour", "Locked", ...Array.from({ length: 450 }, (_, i) => `Area-${String(i).padStart(3, "0")}`)];
    const { world, orbit, fs, dom, ui, engine, opened } = await setupHand(t, {
      folders: manyFolders,
      denyInto: into => into === "Locked",
    });

    let allWays: Parameters<typeof linesOf>[1] = [];
    const stopWays = orbit.me.items(ways, items => { allWays = items; });
    stopWays();
    const offers: Offers = { orbit, note: "Desk/plan.md", dialogs: [], open: async () => {} };
    const noop = async () => {};
    assert.ok(linesOf(offers, allWays, "file", { path: "Desk/plan.md" }, noop).some(l => l.id === "split.menu-move-to"));
    assert.ok(linesOf(offers, allWays, "folder", { path: "Desk" }, noop).some(l => l.id === "split.menu-move-to"));
    assert.ok(linesOf(offers, allWays, "files-multi", { paths: ["Desk/plan.md", "Desk/two.md"] }, noop).some(l => l.id === "split.menu-move-to"));

    await world.finish(orbit.me.call(openFolderPicker, { paths: ["Desk/plan.md", "Desk/two.md"] }));
    assert.equal(opened.at(-1)?.id, dialogMoveTo.id);
    assert.deepEqual(opened.at(-1)?.input, { paths: ["Desk/plan.md", "Desk/two.md"] });

    const stayCtl = new AbortController();
    t.after(() => stayCtl.abort());
    const stay = orbit.stay(orbit.me, stayCtl.signal);
    const choices = folderChoices(engine, stay, ["Desk/plan.md"]);
    assert.equal(choices.length, manyFolders.length + 1, "must not cap folders at 400");
    assert.ok(choices.find(c => c.id === "Locked")?.refused, "forbidden folder must stay listed with its refusal reason");
    assert.ok(choices.find(c => c.id === "Desk")?.refused, "current parent folder must explain it is already there");
    assert.equal(choices.find(c => c.id === "Desk")?.refused?.[0], "已经在这个文件夹中。");
    assert.equal(choices.find(c => c.id === "Harbour")?.refused, undefined);

    const dialogAbort = new AbortController();
    let closed = false;
    const hostEl = dom.dom.window.document.createElement("div");
    dom.dom.window.document.body.append(hostEl);
    const screen: Screen = {
      el: hostEl,
      signal: dialogAbort.signal,
      input: { paths: ["Desk/plan.md"] } as Json,
      title() {},
      close() { closed = true; dialogAbort.abort(); },
      pressed: () => undefined,
      host: dom.host,
    };
    const dialogStay = orbit.stay(orbit.me, dialogAbort.signal);
    const surface = createSurface(screen, dialogStay, dom.ground, dom.life);
    const mounted = mount(dom.host, hostEl, () => drawMoveToDialog(surface, engine, ui));
    t.after(() => mounted.end());
    dom.flushFrames();

    const search = hostEl.querySelector<HTMLInputElement>("input[type='text']");
    assert.ok(search, "Move-to dialog must render search input");
    search.value = "ha";
    search.dispatchEvent(new dom.win.Event("input", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 0));
    dom.flushFrames();

    const harbourOpt = hostEl.querySelector<HTMLElement>("[data-opt='Harbour']");
    assert.ok(harbourOpt, "2-letter search 'ha' must surface Harbour; got: " + hostEl.innerHTML.slice(0, 1200));
    harbourOpt.click();
    await world.finish(orbit.still());
    assert.equal(closed, true);
    assert.ok(fs.get("Harbour/plan.md"));
    assert.equal(fs.get("Desk/plan.md"), undefined);

    dom.flushFrames();
    const undoBtn = [...dom.dom.window.document.querySelectorAll("button")].find(btn => btn.textContent?.includes("Undo"));
    assert.ok(undoBtn, "Undo toast after closing Move-to dialog must stay actionable");
    undoBtn.click();
    await world.finish(orbit.still());
    assert.ok(fs.get("Desk/plan.md"), "Undo after dialog close must still revert move");
  });

  it("Move-to archive handoff still reaches lifecycle.open after screen.close aborts surface.stay", async t => {
    const { world, orbit, dom, ui, engine, opened } = await setupHand(t, { withLifecycle: true });
    const dialogAbort = new AbortController();
    let closed = false;
    const hostEl = dom.dom.window.document.createElement("div");
    dom.dom.window.document.body.append(hostEl);
    const screen: Screen = {
      el: hostEl,
      signal: dialogAbort.signal,
      input: { paths: ["Desk/plan.md"] } as Json,
      title() {},
      close() { closed = true; dialogAbort.abort(); },
      pressed: () => undefined,
      host: dom.host,
    };
    const surface = createSurface(screen, orbit.stay(orbit.me, dialogAbort.signal), dom.ground, dom.life);
    const mounted = mount(dom.host, hostEl, () => drawMoveToDialog(surface, engine, ui));
    t.after(() => mounted.end());
    dom.flushFrames();
    const archiveOpt = hostEl.querySelector<HTMLElement>("[data-opt='Archive']");
    assert.ok(archiveOpt, "Archive folder must appear in Move-to picker");
    archiveOpt.click();
    await world.finish(orbit.still());
    assert.equal(closed, true);
    assert.deepEqual(opened, [{ id: openPreview.id, input: { action: "archive", paths: ["Desk/plan.md"] } }]);
  });

  it("the file list can mount before the window session without asking for the caller until an action", async t => {
    const { world, orbit, dom, ui, engine } = await setupHand(t, {});
    const doc = dom.dom.window.document;
    let attached = false, calls = 0;
    const sidebar = mountSidebar(engine, { ...ui, stay(signal) {
      calls++;
      if (!attached) throw new Error("window session not attached");
      return ui.stay(signal);
    } }, draw => draw({
      root: { path: "", children: [] }, find: () => null,
      attach: ids => ({
        panes: ids.map(() => {
          const head = doc.createElement("div"), body = doc.createElement("div");
          doc.body.append(head, body);
          return { head, body, order: "alphabetical", show() {}, async unfoldAll() { return 0; } };
        }),
        refresh() {}, close() {},
      }),
    }));
    await world.finish(sidebar.flush());
    dom.flushFrames();
    assert.equal(doc.querySelector(".orbit-split-waiting")?.textContent, "");
    assert.equal(calls, 0);
    attached = true;
    doc.querySelector<HTMLButtonElement>("#orbit-split-head-middle button")!.click();
    dom.flushFrames();
    await world.finish(orbit.still());
    assert.ok(calls > 0);
    assert.deepEqual(dom.errors, []);
  });

  it("shows the record folder when its switch is turned on without remounting the list", async t => {
    const { world, orbit, dom, ui, engine } = await setupHand(t, {
      notes: { "Desk/plan.md": "# Plan", "Orbit-Ob/log/a.jsonl": "{}", "Collaboration/log/b.jsonl": "{}" },
      folders: ["Desk", "Orbit-Ob", "Orbit-Ob/log", "Collaboration", "Collaboration/log", "Harbour", "Locked", "Archive"],
    });
    const doc = dom.dom.window.document;
    const root: ExplorerItem = { path: "", children: [
      { path: "Desk", children: [{ path: "Desk/plan.md" }] },
      { path: "Orbit-Ob", children: [{ path: "Orbit-Ob/log", children: [{ path: "Orbit-Ob/log/a.jsonl" }] }] },
      { path: "Collaboration", children: [{ path: "Collaboration/log", children: [{ path: "Collaboration/log/b.jsonl" }] }] },
    ] };
    const byPath = new Map<string, ExplorerItem>();
    const index = (item: ExplorerItem) => { byPath.set(item.path, item); for (const child of item.children ?? []) index(child); };
    index(root);
    let includes: ((id: PaneId, item: ExplorerItem) => boolean) | undefined;
    let attaches = 0;
    const sidebar = mountSidebar(engine, ui, draw => draw({
      root, find: path => byPath.get(path) ?? null,
      attach: (ids, _primary, fn) => {
        attaches++;
        includes = fn;
        return {
          panes: ids.map(() => {
            const head = doc.createElement("div"), body = doc.createElement("div");
            doc.body.append(head, body);
            return { head, body, order: "alphabetical", show() {}, async unfoldAll() { return 0; } };
          }),
          refresh() {}, close() {},
        };
      },
    }));
    await world.finish(sidebar.flush());
    dom.flushFrames();
    assert.equal(includes!("agent", byPath.get("Orbit-Ob")!), false);
    assert.equal(includes!("agent", byPath.get("Collaboration")!), false);
    assert.equal(includes!("middle", byPath.get("Desk/plan.md")!), true);
    const before = attaches;
    await world.finish(orbit.me.call(updateSettings, { for: "device", set: { "split.show-records": true } }));
    await world.finish(orbit.still());
    dom.flushFrames();
    assert.ok(attaches > before, "the list is rebuilt when the switch changes");
    assert.equal(includes!("agent", byPath.get("Orbit-Ob")!), true);
    assert.equal(includes!("agent", byPath.get("Collaboration")!), true);
  });

  it("shows WaitingMoves AlertBar for a stopped move with Move the rest and Move back, and clears when settled or on new move", async t => {
    const { world, orbit, fs, vault, dom, ui, engine } = await setupHand(t, {
      notes: { "Desk/a.md": "a", "Desk/b.md": "b", "Desk/c.md": "c" },
    });
    const origRename = vault.rename.bind(vault);
    let denySecond = false;
    let movedCount = 0;
    t.mock.method(vault, "rename", (from: string, to: string) => {
      if (denySecond && movedCount >= 1) return false;
      const ok = origRename(from, to);
      if (ok) movedCount += 1;
      return ok;
    });
    denySecond = true;
    const res = (await world.finish(orbit.me.call(moveFiles, { paths: ["Desk/a.md", "Desk/b.md"], into: "Harbour" }))).out;
    assert.equal(res.moved.length, 1);
    const stoppedRow = orbit.me.get(moves, res.move!)!;
    assert.equal(stoppedRow.state, "stopped");

    const summary = stoppedMoveBanner(stoppedRow);
    assert.equal(summary.done, 1);
    assert.equal(summary.total, 2);
    assert.deepEqual(summary.text, ["已移动 1 / 2 个文件。", "1 of 2 files were moved."]);

    const box = dom.dom.window.document.createElement("div");
    dom.dom.window.document.body.append(box);
    const stayCtl = new AbortController();
    t.after(() => stayCtl.abort());
    const stay = orbit.stay(orbit.me, stayCtl.signal);
    const mounted = mount(dom.host, box, () => h(WaitingMoves, { watch: stay, actor: () => stay, screens: ui }));
    t.after(() => mounted.end());
    await world.finish(orbit.still());
    await new Promise(resolve => setTimeout(resolve, 0));
    dom.flushFrames();

    assert.match(box.textContent ?? "", /1 of 2 files were moved\./);
    const buttons = [...box.querySelectorAll("button")].map(b => b.textContent ?? "");
    assert.ok(buttons.some(text => text.includes("Move the rest")));
    assert.ok(buttons.some(text => text.includes("Move back")));

    denySecond = false;
    const restBtn = [...box.querySelectorAll("button")].find(b => b.textContent?.includes("Move the rest"))!;
    restBtn.click();
    await world.finish(orbit.still());
    await new Promise(resolve => setTimeout(resolve, 0));
    dom.flushFrames();
    assert.ok(fs.get("Harbour/b.md"), "Move the rest must finish remaining file");
    assert.equal(box.textContent ?? "", "", "banner must vanish once settled");

    movedCount = 0;
    denySecond = true;
    const secondStop = (await world.finish(orbit.me.call(moveFiles, { paths: ["Harbour/a.md", "Harbour/b.md"], into: "Desk" }))).out;
    assert.equal(orbit.me.get(moves, secondStop.move!)?.state, "stopped");
    denySecond = false;
    await world.finish(orbit.me.call(moveFiles, { paths: ["Desk/c.md"], into: "Harbour" }));
    assert.equal(orbit.me.get(moves, secondStop.move!)?.state, "done", "starting a new move counts as leaving the stopped move");
  });

  it("wires explorer-drag with 600 ms hover auto-open, dragManager feedback, icon drops, room scope, and empty-pane reveal", async t => {
    const dom = domHost();
    t.after(() => dom.dispose());
    const doc = dom.dom.window.document;
    doc.documentElement.lang = "en";

    const actions: string[] = [];
    const hovers: (string | null)[] = [];
    const draggedFile = { path: "Desk/plan.md", name: "plan.md", parent: { path: "Desk" } } as unknown as TAbstractFile;
    const harbourFolder = { path: "Harbour", name: "Harbour", children: [] } as unknown as TAbstractFile;
    const app = {
      vault: {
        getAbstractFileByPath: (path: string) => path === "Harbour" ? harbourFolder : path === "Desk/plan.md" ? draggedFile : null,
      },
      dragManager: {
        draggable: { type: "file", file: draggedFile },
        setAction(text: string) { actions.push(text); },
        updateHover(el: HTMLElement | null, cls?: string) { hovers.push(el ? cls ?? "" : null); },
      },
    } as unknown as App;

    const head = doc.createElement("div");
    const iconBtn = doc.createElement("button");
    iconBtn.dataset.choice = "Harbour";
    head.append(iconBtn);

    const body = doc.createElement("div");
    const folderEl = doc.createElement("div");
    folderEl.className = "nav-folder-title";
    folderEl.dataset.path = "Harbour";
    body.append(folderEl);

    const emptyHead = doc.createElement("div");
    const emptyBody = doc.createElement("div");
    emptyHead.hidden = true;
    emptyBody.hidden = true;
    emptyBody.setAttribute("data-empty", "");

    doc.body.append(head, body, emptyHead, emptyBody);

    let expanded = false;
    const seenOver: { pane: PaneId; place: ListPlace }[] = [];
    const seenDrop: { pane: PaneId; place: ListPlace }[] = [];
    const hears: ListHears = {
      over(pane, place) {
        seenOver.push({ pane, place });
        return { takes: true, says: { zh: "移入", en: `Move into ${place.folder ?? "root"}` } };
      },
      drop(pane, place) {
        seenDrop.push({ pane, place });
      },
    };

    const mainPane: OpenPane = {
      id: "middle",
      view: {
        fileItems: {
          Harbour: {
            file: harbourFolder,
            collapsed: true,
            async setCollapsed(v: boolean) { expanded = !v; },
          },
        },
      } as unknown as OpenPane["view"],
      head, body, hears,
      scope: () => "Desk",
      lists: () => true,
      reveal() {},
    };
    const emptyPane: OpenPane = {
      id: "agent",
      view: { fileItems: {} } as unknown as OpenPane["view"],
      head: emptyHead, body: emptyBody, hears,
      scope: () => null,
      lists: () => false,
      reveal() {},
    };

    const openMap = new Map<PaneId, OpenPane>([["middle", mainPane], ["agent", emptyPane]]);
    const part = dragPart(app, openMap);
    const stopMain = part(mainPane);
    const stopEmpty = part(emptyPane);
    t.after(() => { stopMain(); stopEmpty(); });

    const dragEvent = (type: string) => Object.assign(new dom.win.Event(type, { bubbles: true, cancelable: true }), {
      dataTransfer: { types: [], files: [], dropEffect: "" },
    });

    folderEl.dispatchEvent(dragEvent("dragover"));
    assert.equal(emptyHead.hidden, false, "hidden empty pane head must reveal during drag");
    assert.equal(emptyBody.hidden, false, "hidden empty pane body must reveal during drag");
    assert.equal(actions.at(-1), "Move into Harbour");
    assert.equal(hovers.at(-1), "is-being-dragged-over");
    assert.equal(expanded, false, "folder must not expand before 600 ms");

    const domClock = (dom.dom as unknown as { clock: { advance(ms: number): Promise<void> } }).clock;
    await domClock.advance(599);
    assert.equal(expanded, false, "folder must not expand at 599 ms");
    await domClock.advance(1);
    assert.equal(expanded, true, "closed folder must auto-open after 600 ms hover");

    iconBtn.dispatchEvent(dragEvent("dragover"));
    assert.deepEqual(seenOver.at(-1), { pane: "middle", place: { folder: "Harbour", at: "icon" } });
    assert.equal(hovers.at(-1), "is-drop-target");

    body.dispatchEvent(dragEvent("drop"));
    assert.deepEqual(seenDrop.at(-1), { pane: "middle", place: { folder: "Desk", at: "room" } });
    assert.equal(emptyHead.hidden, true, "empty pane head must re-hide after drop");
    assert.equal(emptyBody.hidden, true, "empty pane body must re-hide after drop");

    await assert.doesNotReject(() => Promise.resolve(updatePane));
    assert.ok(splitModule.gives.some(g => g.id === "split.move-to"));
    assert.ok(splitModule.gives.some(g => g.id === "split.menu-move-to"));
    assert.equal(continueMove.id, "split.continue-move");
  });

  it("chooses a folder's own icon in Manage panes, saves it with the pane and the row of folders shows it", async t => {
    const { world, orbit, dom, engine } = await setupHand(t);
    await world.finish(orbit.me.call(updatePane, { action: "update", pane: "upper", folders: [{ path: "Desk", icon: "folder" }] }));

    const doc = dom.dom.window.document;
    doc.documentElement.lang = "en";
    const hostEl = doc.createElement("div");
    doc.body.append(hostEl);
    const dialogAbort = new AbortController();
    t.after(() => dialogAbort.abort());
    const screen: Screen = {
      el: hostEl,
      signal: dialogAbort.signal,
      input: {} as Json,
      title() {},
      close() { dialogAbort.abort(); },
      pressed: () => undefined,
      host: dom.host,
    };
    const surface = createSurface(screen, orbit.stay(orbit.me, dialogAbort.signal), dom.ground, dom.life);
    const mounted = mount(dom.host, hostEl, () => drawPaneManagerDialog(surface, engine));
    t.after(() => mounted.end());
    dom.flushFrames();

    assert.ok(doc.querySelector(".orbit-list-line .orbit-sentence-pattern .orbit-editable-word"), "the pane name stands in a sentence, so it begins where its description does");
    const button = (text: string) => [...doc.querySelectorAll("button")].find(btn =>
      [btn.textContent, btn.getAttribute("aria-label"), btn.title].some(value => value?.includes(text)));
    const labelled = (text: string) => [...doc.querySelectorAll("button")].find(btn =>
      (btn.getAttribute("aria-labelledby") ?? "").split(/\s+/).some(id => doc.getElementById(id)?.textContent?.includes(text)));

    const settle = async () => { await new Promise(resolve => setTimeout(resolve, 0)); dom.flushFrames(); };

    const edit = button("Folders and icons");
    assert.ok(edit, "Manage panes must offer Folders and icons for a pane: " + hostEl.innerHTML.slice(0, 900));
    edit.click();
    await settle();

    const trigger = labelled("Desk icon");
    assert.ok(trigger, "the pane form must offer an icon picker for the folder Desk: " + JSON.stringify(dom.errors.map(error => error instanceof Error ? error.stack : String(error))) + hostEl.innerHTML.slice(0, 600));
    trigger.click();
    await settle();
    const star = doc.querySelector<HTMLElement>("[data-opt='star']");
    assert.ok(star, "the icon picker must list the icons to choose from");
    star.click();
    await settle();

    const save = button("Save");
    assert.ok(save, "the pane form must have a Save button");
    save.click();
    await world.finish(orbit.still());

    const all = engine.resolve(engine.context).all;
    const upper = all.find(pane => pane.id === "upper")!;
    assert.deepEqual(upper.folders, [{ path: "Desk", icon: "star" }]);
    const root = { path: "", children: [{ path: "Desk", children: [] }, { path: "Harbour", children: [] }] };
    assert.deepEqual(foldersOf(upper, all, root, () => true).find(choice => choice.id === "Desk"), { id: "Desk", label: ["Desk", "Desk"], icon: "star" });
  });
});
