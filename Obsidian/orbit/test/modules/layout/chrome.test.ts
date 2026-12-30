import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  layoutHost,
  layoutModule,
  setRibbonPrefs,
  status as layoutStatus,
  type LayoutHost,
} from "../../../src/contracts/layout.ts";
import {
  contract,
  implement,
  list,
  offer,
  operation,
  Orbit,
  Refusal,
  shape,
  text,
  way,
  ways,
  type Json,
  type Module,
} from "../../../src/kernel/index.ts";
import layoutImpl from "../../../src/modules/layout/index.ts";
import { arrange } from "../../../src/ui/parts/menu/lines.ts";
import { goes, intoMenu, linesOf, type Offers } from "../../../src/ui/shell/ways.ts";
import { state } from "../../../src/ui/component.ts";
import { archiveDialog, deleteDialog, restoreDialog } from "../../../src/contracts/lifecycle.ts";
import { home } from "../access/home.ts";
import { orderRibbonEntries, type DeclaredWay } from "../../../src/modules/layout/chrome.ts";
import { assertSteps, countSteps } from "../../kit/count-steps.ts";
import { Device, World } from "../../kit/world/world.ts";

describe("context menus", { tags: ["layout.context-menus"] }, () => {
  it("a folder menu keeps protection in front, one preview per action, and the selection of each event", async t => {
    const device = await home({ "Diary/a.md": "one", "Diary/b.md": "two" }, { only: ["access", "document", "docmodel", "guard", "lifecycle"] });
    t.after(() => device.close());
    const { orbit, world } = device;
    let entries: readonly DeclaredWay[] = [];
    orbit.me.items(ways, items => { entries = items; });
    const opened: unknown[] = [];
    const offers: Offers = {
      orbit,
      dialogs: [archiveDialog, deleteDialog, restoreDialog].map(what => ({ module: "lifecycle", what })),
      open: async ({ what }, input) => { opened.push([what.id, input]); },
    };
    const lines = (place: string, about: Json) => linesOf(offers, entries, place, about, async (way, input) => {
      const go = goes(offers, way, input);
      assert.ok(!(go instanceof Refusal));
      await go(undefined);
    });
    const shown: { label: string; click(): void }[] = [], hide: (() => void)[] = [];
    const makeMenu = (sink: typeof shown): object => ({
      sections: ["open", "change", "danger"],
      addSections() { return this; },
      addItem(draw: (item: unknown) => void) {
        const childSink: typeof shown = [];
        const item = {
          label: "", click: () => {}, setSection() { return this; }, setTitle(label: string) { this.label = label; },
          setWarning() { return this; }, setIcon() { return this; }, onClick(click: () => void) { this.click = click; return this; },
          setSubmenu() { return makeMenu(childSink); },
        };
        draw(item);
        sink.push(item);
        return this;
      },
      onHide(stop: () => void) { hide.push(stop); },
    });
    const menu = makeMenu(shown);
    let pressed: unknown;
    const add = (parts: ReturnType<typeof arrange>, paths: string[]) => intoMenu(menu as never, parts, state<"en">("en"), line => {
      pressed = line.onPress({ event: new Event("click") } as never);
    }, paths);
    const path = "Diary", paths = ["Diary/a.md", "Diary/b.md"];
    add(arrange([...lines("folder", { path }), ...lines("file", { path })]), [path]);
    add(arrange(lines("files-multi", { paths: [path] })), [path]);
    const names = shown.map(item => item.label);
    assert.deepEqual(names.slice(0, 2), ["Lock", "Keep agents out"]);
    for (const label of ["Archive", "Delete with its tasks…"]) assert.equal(names.filter(name => name === label).length, 1, label);
    assert.equal(names.filter(name => name === "Restore").length, 0, "Restore is not offered on a folder outside the archive with no move to undo");
    const first = shown.find(item => item.label === "Delete with its tasks…")!;
    first.click();
    await world.finish(Promise.resolve(pressed));
    add(arrange(lines("files-multi", { paths })), paths);
    shown.filter(item => item.label === "Delete with its tasks…").at(-1)!.click();
    await world.finish(Promise.resolve(pressed));
    assert.deepEqual(opened, [[deleteDialog.id, { path }], [deleteDialog.id, { paths }]]);
    for (const stop of hide) stop();
  });

  it("the shell arranges each way once, checks permission and passes the selected files to the same operation", async t => {
    const words = { zh: "文件", en: "Files" }, spec = { name: words, what: words, does: "read", agent: "may", feature: "files.menu", output: shape({}) } as const;
    const create = operation({ ...spec, id: "files.create", input: shape({ path: text(200), kind: text(40) }) });
    const open = operation({ ...spec, id: "files.open", input: shape({ path: text(200) }) });
    const many = operation({ ...spec, id: "files.many", input: shape({ paths: list(text(200), 40) }) });
    const remove = operation({ ...spec, id: "files.remove", when: { workspace: "team" }, input: shape({ path: text(200) }) });
    const of = contract({ id: "files", name: words, operations: { create, open, many, remove }, gives: [
      way("menu", remove, { id: "files.delete", at: "file", group: "danger" }),
      way("menu", create, { id: "files.new-folder", at: "file", group: "change", order: 20, input: { kind: "folder" } }),
      way("menu", create, { id: "files.new-note", at: "file", group: "change", order: 10, input: { kind: "note" } }),
      way("menu", open, { id: "files.copy", at: "file", group: "copy" }),
      way("menu", open, { id: "files.beside", at: "file", group: "open" }),
      way("menu", many, { id: "files.multi", at: "files", group: "open" }),
      ...Array.from({ length: 40 }, (_, i) => way("menu", open, { id: "files.item-" + i, at: "editor", group: "open", order: i })),
    ] });
    const invoked: unknown[] = [];
    const guest: Module = { of, load: async () => ({ default: implement(of, () => ({ operations: {
      create: input => { invoked.push(input); return {}; }, open: () => ({}), many: input => { invoked.push(input); return {}; }, remove: () => ({}),
    } })) }) };
    const world = new World(10), mac = new Device(world, [guest]);
    const orbit = await world.finish(Orbit.open(mac.host(), [guest], mac.setup()));
    const offers = { orbit, dialogs: [], open: async () => {} };
    let entries: readonly DeclaredWay[] = [];
    orbit.me.items(ways, items => { entries = items; });
    const menu = (at: string, about: Json) => arrange(linesOf(offers, entries, at, about, async (way, input) => {
      const go = goes(offers, way, input);
      assert.ok(!(go instanceof Refusal));
      await go(undefined);
    })).flat();
    const single = menu("file", { path: "Notes" });
    assert.deepEqual(single.map(line => [line.id, line.section]), [
      ["files.beside", "open"], ["files.new-note", "change"], ["files.new-folder", "change"], ["files.copy", "share"],
    ]);
    const paths = ["Notes/a.md", "Notes/b.md"], multi = menu("files", { paths });
    assert.deepEqual(multi.map(line => line.id), ["files.multi"]);
    for (const line of [single[1]!, single[2]!, multi[0]!]) await world.finish(Promise.resolve(line.onPress({ event: {} } as never)));
    assert.deepEqual(invoked, [{ path: "Notes", kind: "note" }, { path: "Notes", kind: "folder" }, { paths }]);
    const steps = countSteps();
    assert.equal(menu("editor", { path: paths[0]! }).length, 40);
    assertSteps(t, steps(), 1_500, "collecting a menu of 40 entries");
    await world.finish(orbit.close());
  });
});

describe("ribbon ordering and hiding", { tags: ["layout.ribbon"] }, () => {
  it("orders and hides shell-provided ribbon signs without adding icons or forcing showRibbon", async () => {
    const openBoard = operation({
      id: "board.open",
      feature: "board.open",
      does: "read",
      agent: "may",
      name: { zh: "打开看板", en: "Open board" },
      what: { zh: "看板", en: "Board" },
      input: shape({}),
      output: shape({}),
    });
    const openInbox = operation({
      id: "inbox.open",
      feature: "inbox.open",
      does: "read",
      agent: "may",
      name: { zh: "打开收件箱", en: "Open inbox" },
      what: { zh: "收件箱", en: "Inbox" },
      input: shape({}),
      output: shape({}),
    });
    const guestContract = contract({
      id: "sample",
      name: { zh: "示例", en: "Sample" },
      what: { zh: "示例", en: "Sample" },
      operations: { openBoard, openInbox },
      gives: [
        way("ribbon", openBoard, { id: "sample.board", order: 10, icon: "square-kanban" }),
        way("ribbon", openInbox, { id: "sample.inbox", order: 20, icon: "inbox" }),
      ],
    });
    const guestMod: Module = {
      of: guestContract,
      load: async () => ({ default: implement(guestContract, () => ({ operations: { openBoard: () => ({}), openInbox: () => ({}) } })) }),
    };

    const applied: { order: readonly string[]; hidden: Readonly<Record<string, boolean>> }[] = [];
    const host: LayoutHost = {
      desktop: true,
      statusBarCapacity: () => 4,
      renderStatusBar() {},
      clearStatusBar() {},
      hasStoredWorkspace: async () => true,
      applyRibbonPrefs(order, hidden) { applied.push({ order, hidden }); },
    };

    const world = new World(25);
    const modules: readonly Module[] = [
      { of: layoutModule, load: async () => ({ default: layoutImpl }) },
      guestMod,
    ];
    const mac = new Device(world, modules);
    const base = mac.setup();
    const orbit = await world.finish(Orbit.open(mac.host(), modules, {
      ...base,
      environment: { device: "computer" },
      services: [...(base.services ?? []), offer(layoutHost, host)],
    }));
    await world.finish(orbit.part("layout").start());
    await world.finish(orbit.still());

    assert.equal((await world.finish(orbit.me.call(layoutStatus, {}))).out.ribbonCount, 2);

    const res = (await world.finish(orbit.me.call(setRibbonPrefs, {
      order: ["sample.inbox", "sample.board"],
      hidden: { "sample.board": true },
    }))).out;
    assert.equal(res.visibleCount, 1);
    assert.deepEqual(applied.at(-1), { order: ["sample.inbox", "sample.board"], hidden: { "sample.board": true } });
    assert.equal((await world.finish(orbit.me.call(layoutStatus, {}))).out.ribbonCount, 1);

    const ordered = orderRibbonEntries([
      { module: "sample", id: "sample.board", data: { kind: "ribbon", invokes: openBoard, order: 10 }, order: 10, code: undefined as never, load: async () => undefined as never },
      { module: "sample", id: "sample.inbox", data: { kind: "ribbon", invokes: openInbox, order: 20 }, order: 20, code: undefined as never, load: async () => undefined as never },
    ], ["sample.inbox", "sample.board"], {});
    assert.deepEqual(ordered.map(w => w.id), ["sample.inbox", "sample.board"]);

    await world.finish(orbit.close());
  });
});
