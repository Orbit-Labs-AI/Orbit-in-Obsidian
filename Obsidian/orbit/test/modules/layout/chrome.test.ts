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
  offer,
  operation,
  Orbit,
  shape,
  text,
  way,
  type Module,
} from "../../../src/kernel/index.ts";
import layoutImpl from "../../../src/modules/layout/index.ts";
import { collectMenuEntries, orderRibbonEntries, type DeclaredWay } from "../../../src/modules/layout/chrome.ts";
import { Device, World } from "../../kit/world/world.ts";

describe("context menus", { tags: ["layout.context-menus"] }, () => {
  it("groups entries in fixed order open -> change -> copy -> danger, gates synchronously with may(), and never deduplicates by operation ID", () => {
    const createHere = operation({
      id: "files.create-here",
      feature: "files.create",
      does: "read",
      agent: "may",
      name: { zh: "在此新建", en: "Create here" },
      what: { zh: "新建", en: "Create" },
      input: shape({ folder: text(200), kind: text(40) }),
      output: shape({}),
    });
    const openSide = operation({
      id: "files.open-side",
      feature: "files.open",
      does: "read",
      agent: "may",
      name: { zh: "在侧栏打开", en: "Open beside" },
      what: { zh: "打开", en: "Open" },
      input: shape({ path: text(200) }),
      output: shape({}),
    });
    const copyLink = operation({
      id: "files.copy-link",
      feature: "files.copy",
      does: "read",
      agent: "may",
      name: { zh: "复制链接", en: "Copy link" },
      what: { zh: "复制", en: "Copy" },
      input: shape({ path: text(200) }),
      output: shape({}),
    });
    const removeFile = operation({
      id: "files.remove",
      feature: "files.remove",
      does: "read",
      agent: "may",
      name: { zh: "删除", en: "Delete" },
      what: { zh: "删除", en: "Delete" },
      input: shape({ path: text(200) }),
      output: shape({}),
    });

    const mk = (module: string, w: ReturnType<typeof way>): DeclaredWay => ({
      module,
      id: w.id,
      data: w.data,
      ...(w.order !== undefined ? { order: w.order } : {}),
      code: undefined as never,
      load: async () => undefined as never,
    });

    const ways: DeclaredWay[] = [
      mk("m", way("menu", removeFile, { id: "m.delete", at: "folder", group: "danger", order: 10 })),
      mk("m", way("menu", createHere, { id: "m.new-folder", at: "folder", group: "change", order: 20, input: { kind: "folder" }, name: { zh: "在此新建文件夹", en: "New folder here" } })),
      mk("m", way("menu", createHere, { id: "m.new-note", at: "folder", group: "change", order: 10, input: { kind: "note" }, name: { zh: "在此新建笔记", en: "New note here" } })),
      mk("m", way("menu", copyLink, { id: "m.copy", at: "folder", group: "copy", order: 10 })),
      mk("m", way("menu", openSide, { id: "m.open", at: "folder", group: "open", order: 10 })),
    ];

    const invoked: unknown[] = [];
    const entries = collectMenuEntries({
      ways,
      target: "folder",
      about: { path: "Notes" },
      may: op => ({ yes: op.id !== "files.remove" }),
      invoke: (w, input) => invoked.push([w.id, input]),
    });

    assert.deepEqual(
      entries.map(e => [e.id, e.group]),
      [
        ["m.open", "open"],
        ["m.new-note", "change"],
        ["m.new-folder", "change"],
        ["m.copy", "copy"],
      ],
    );

    entries[1]!.onPress({} as Event);
    entries[2]!.onPress({} as Event);
    assert.deepEqual(invoked, [
      ["m.new-note", { folder: "Notes", kind: "note" }],
      ["m.new-folder", { folder: "Notes", kind: "folder" }],
    ]);

    const forty: DeclaredWay[] = Array.from({ length: 40 }, (_, i) =>
      mk("perf", way("menu", openSide, { id: `perf.item-${i}`, at: "file", group: "open", order: i })),
    );
    const start = performance.now();
    const multi = collectMenuEntries({
      ways: [mk("m", way("menu", openSide, { id: "m.multi", at: "files-multi", group: "open", order: 5 }))],
      target: "files-multi",
      about: { paths: ["Notes/a.md", "Notes/b.md"] },
      may: () => ({ yes: true }),
      invoke: () => {},
    });
    assert.deepEqual(multi.map(e => e.id), ["m.multi"]);

    const all = collectMenuEntries({ ways: forty, target: "file", about: { path: "Notes/a.md" }, may: () => ({ yes: true }), invoke: () => {} });
    const elapsed = performance.now() - start;
    assert.equal(all.length, 40);
    assert.ok(elapsed < 10, `expected fast menu collection, got ${elapsed.toFixed(2)} ms`);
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
