import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContractLike, Declaration, Feature, FeatureId, MergeRow, Module, OldKey, RegistryInput, Term, TestState } from "../../scripts/registry/types.ts";
import { command } from "../../scripts/registry/types.ts";
import { check, fixedPartOf, formatFeature, hasDeclaredSymbol, orbitKey, parseOldKey, projectContract, projectOrbitContract, readTests, splitMerge, validateMergeRows } from "../../scripts/registry/check.ts";

function shelfFixture() {
  const features: Feature<"shelf">[] = [
    {
      id: "shelf.pin",
      zh: "置顶书架上的笔记",
      en: "Pin a note on the shelf",
      what: "Keep a note at the top of the shelf until unpinned.",
      platforms: "all",
    },
  ];
  const pin = {
    kind: "operation",
    id: "shelf.pin",
    feature: "shelf.pin",
    name: { zh: "置顶书架上的笔记", en: "Pin a note on the shelf" },
  } as const;
  const pins = {
    kind: "record",
    id: "shelf.pins",
    feature: "shelf.pin",
    name: { zh: "书架顺序", en: "Shelf order" },
  } as const;
  const shelfContract = {
    id: "shelf",
    name: { zh: "书架", en: "Shelf" },
    collections: [pins],
    operations: { pinNote: pin },
    events: [{ kind: "event", id: "shelf.pinned", feature: "shelf.pin", name: { zh: "笔记已置顶", en: "Note pinned" }, of: pins }],
    settings: [{ kind: "setting", id: "shelf.limit", feature: "shelf.pin", name: { zh: "置顶上限", en: "Pin limit" } }],
    gives: [command(pin, "team/demo/command/pin-note", "personal/demo/command/pin")],
  } as const satisfies ContractLike;

  const { module: shelf, errors } = projectContract(shelfContract, features, {
    contractFile: "src/contracts/shelf.ts",
    implFile: "src/modules/shelf/index.ts",
  });
  assert.deepEqual(errors, []);
  const { tests } = readTests([
    { testFile: "test/modules/shelf/pin.test.ts", source: 'test("pin", { tags: ["shelf.pin"] }, () => {})' },
  ]);
  const words: Term[] = [
    { id: "shelf", zh: "书架", en: "Shelf", not: ["书柜", "bookcase"], forms: ["shelves"] },
    { id: "approve", zh: "通过", en: "Approve", not: [], plain: ["通过"], teamOnly: true },
    { id: "review", zh: "审阅", en: "Review", not: [], plain: ["Review", "审阅 Agent 的修改", "Review an agent's changes"], teamOnly: true },
    { id: "maintainer", zh: "维护者", en: "Maintainer", not: ["管理员", "Admin"], teamOnly: true },
    { id: "team", zh: "团队", en: "Team", not: [], teamOnly: true },
    { id: "member", zh: "成员", en: "Member", not: [], teamOnly: true },
  ];
  const registry: RegistryInput = {
    modules: [shelf],
    words,
    released: new Set<OldKey>(["team/demo/command/pin-note"]),
    awaited: new Set<OldKey>(["personal/demo/command/pin"]),
    live: new Set<OldKey>(),
    rows: new Set(["work/shelf.pin", "content/shelf.keep-first"]),
    old: [
      { old: "work/shelf.pin", to: "shelf.pin" },
      { old: "content/shelf.keep-first", to: "shelf.pin", why: "Both controls change the same pin." },
    ],
    tests,
  };
  return registry;
}

type MutableModule = {
  id: string;
  zh: string;
  en: string;
  shown?: boolean;
  needs: string[];
  features: Record<string, unknown>[];
  things: Record<string, unknown>[];
  refs?: { at: string; target: string }[];
  labels?: { zh: string; en: string; at?: string; feature?: FeatureId }[];
  contractFile?: string;
  implFile?: string;
};

type SampleContext = {
  input: {
    modules: MutableModule[];
    words: Term[];
    released: Set<OldKey>;
    awaited: Set<OldKey>;
    live: Set<OldKey>;
    rows: Set<string>;
    old: Record<string, unknown>[];
    tests: Map<FeatureId, TestState>;
    partial?: boolean;
  };
  shelf: MutableModule;
  by: (kind: string, id: string) => Record<string, unknown>;
  drop: (kind: string, id: string) => void;
};

function sample(): SampleContext {
  const base = shelfFixture();
  const m = base.modules[0]!;
  const shelf: MutableModule = {
    id: m.id,
    zh: m.zh,
    en: m.en,
    needs: [...m.needs],
    features: [
      ...structuredClone(m.features) as unknown as Record<string, unknown>[],
      { id: "shelf.unpin", zh: "取消置顶书架上的笔记", en: "Unpin a shelf note", what: "Remove a note from the pinned list.", platforms: "all" },
    ],
    things: [
      ...m.things.map(t => ({ ...t, ...(t.replaces ? { replaces: [...t.replaces] } : {}), ...(t.refs ? { refs: [...t.refs] } : {}) })) as Record<string, unknown>[],
      { kind: "operation", id: "shelf.unpin", feature: "shelf.unpin", at: "src/contracts/shelf.ts#operation:shelf.unpin", handler: "src/modules/shelf/index.ts#operations.unpin" },
      { kind: "command", id: "shelf.unpin", feature: "shelf.unpin", at: "src/contracts/shelf.ts#command:shelf.unpin" },
    ],
    ...(m.contractFile ? { contractFile: m.contractFile } : {}),
    ...(m.implFile ? { implFile: m.implFile } : {}),
  };
  const released = new Set<OldKey>([
    "team/demo/command/pin-note",
    ...shelf.features.map(f => orbitKey("feature", f["id"] as string)),
    ...shelf.things.map(t => orbitKey(t["kind"] as Declaration["kind"], t["id"] as string)),
  ]);
  const input = {
    modules: [shelf],
    words: structuredClone(base.words) as Term[],
    released,
    awaited: new Set<OldKey>(["personal/demo/command/pin"]),
    live: new Set<OldKey>(),
    rows: new Set(["work/shelf.pin", "content/shelf.keep-first"]),
    old: [
      { old: "work/shelf.pin", to: "shelf.pin" },
      { old: "content/shelf.keep-first", to: "shelf.pin", why: "Both controls change the same pin." },
    ],
    tests: new Map<FeatureId, TestState>([["shelf.pin", "passed"], ["shelf.unpin", "passed"]]),
  };
  const by = (kind: string, id: string) => shelf.things.find(t => t["kind"] === kind && t["id"] === id)!;
  const drop = (kind: string, id: string) => {
    shelf.things = shelf.things.filter(t => t["kind"] !== kind || t["id"] !== id);
  };
  return { input, shelf, by, drop };
}

function rejects(input: unknown, message: RegExp, release = true) {
  const { errors } = check(input as RegistryInput, release);
  assert.match(errors.join("\n"), message);
}

test("a tested feature still needs a real source declaration, not a tag, path, comment or type", () => {
  const base = shelfFixture(), shelf = base.modules[0]!, feature = shelf.features[0]!;
  const at = "src/modules/shelf/order.ts#pin" as const;
  const source = 'const label = "function pin() {}"; // function pin() {}\ninterface pin {}';
  const read = (body: string, code?: typeof at) => check({
    ...base, modules: [{ ...shelf, things: [], features: [{ ...feature, ...(code && { code }) }] }],
    released: new Set(), awaited: new Set(), readFile: file => file === "Obsidian/orbit/src/modules/shelf/order.ts" ? body : null,
  });
  assert.match(read(source).errors.join("\n"), /shelf\.pin.*code/);
  assert.match(read(source, at).errors.join("\n"), /order\.ts#pin/);
  const result = read("export function pin() {}", at);
  assert.deepEqual(result.errors, []);
  assert.equal(result.rows[0]!.items[0]?.at, at);
  assert.match(formatFeature(result.rows[0]!), /order\.ts#pin/);
});

test("a label in a contract cannot own a behavior and a reference must resolve to a declaration", () => {
  const fixture = shelfFixture(), shelf = fixture.modules[0]!;
  const checkOwner = (owner: Partial<Feature>) => check({
    ...fixture, modules: [{ ...shelf, features: [{ ...shelf.features[0]!, ...owner }] }],
    readFile: () => 'const label = said("置顶", "Pin")',
  });
  assert.match(checkOwner({ code: "src/contracts/shelf.ts#label" }).errors.join("\n"), /no implementation/);
  assert.match(checkOwner({ refs: ["command:shelf.missing"] }).errors.join("\n"), /command:shelf\.missing/);
});

test("the registry projects non-operation owners from the contract and tools before asking for code", () => {
  const base = shelfFixture(), shelf = base.modules[0]!, feature = "shelf.pin";
  const { module } = projectContract({
    id: "shelf", name: shelf, points: [{ id: "shelf.rows", feature }],
    gives: [{ id: "shelf.card", feature, to: { id: "cards" } }], follows: { refresh: { feature } },
  }, shelf.features);
  const checked = check({ ...base, modules: [module], released: new Set(), awaited: new Set(), tools: [
    { id: "shelf.inspect", feature, at: "scripts/shelf.ts", zh: "检查书架", en: "Inspect shelf" },
  ] });
  assert.deepEqual(checked.errors, []);
  assert.deepEqual(checked.rows[0]!.items.map(item => item.at).sort(), [
    "scripts/shelf.ts", "src/contracts/shelf.ts#follows.refresh", "src/contracts/shelf.ts#give:shelf.card", "src/contracts/shelf.ts#point:shelf.rows",
  ]);
});

test("example contract projects all five items with file and handler, stays tested until validated proof exists", () => {
  const registry = shelfFixture();
  const { errors, rows, takeover } = check(registry, false);
  assert.deepEqual(errors, []);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.state, "tested");
  assert.equal(rows[0]!.items.length, 5);
  const op = rows[0]!.items.find(i => i.kind === "operation")!;
  const cmd = rows[0]!.items.find(i => i.kind === "command")!;
  const setting = rows[0]!.items.find(i => i.kind === "setting")!;
  assert.equal(op.at, "src/contracts/shelf.ts#operation:shelf.pin");
  assert.equal(op.handler, "src/modules/shelf/index.ts#operations.pinNote");
  assert.equal(cmd.name.en, op.name.en);
  assert.equal(cmd.handler, "src/modules/shelf/index.ts#operations.pinNote");
  assert.equal(setting.at, "src/contracts/shelf.ts#setting:shelf.limit");
  assert.deepEqual(takeover, [
    { from: "personal/demo/command/pin", to: "command:shelf.pin" },
    { from: "team/demo/command/pin-note", to: "command:shelf.pin" },
  ]);
  assert.match(formatFeature(rows[0]!), /fn src\/modules\/shelf\/index\.ts#operations\.pinNote/);
  assert.match(check(registry, true).errors.join("\n"), /shelf\.pin: tested; no passing test proves it/);
});

test("readTests never marks a feature proven without a validated proof reader", () => {
  const files = [{ testFile: "test/modules/shelf/a.test.ts", source: 'test("x", { tags: ["shelf.pin"] }, () => {})' }];
  const res = readTests(files);
  assert.deepEqual(res.errors, []);
  assert.equal(res.tests.get("shelf.pin"), "named");
  assert.equal(readTests(files, () => false).tests.get("shelf.pin"), "named");
  assert.equal(readTests(files, (id, list) => id === "shelf.pin" && list.includes("test/modules/shelf/a.test.ts")).tests.get("shelf.pin"), "passed");
});

test("readTests collects unreadable test tags as errors and keeps reading later files", () => {
  const res = readTests([
    { testFile: "test/modules/shelf/bad1.test.ts", source: 'const tags = ["shelf.pin"]; test("a", { tags }, () => {})' },
    { testFile: "test/modules/shelf/good.test.ts", source: 'test("ok", { tags: ["shelf.pin"] }, () => {})' },
    { testFile: "test/modules/shelf/bad2.test.ts", source: 'test("b", { tags: ["bad tag"] }, () => {})' },
  ]);
  assert.equal(res.tests.get("shelf.pin"), "named");
  assert.equal(res.errors.length, 2);
  assert.match(res.errors[0]!, /test\/modules\/shelf\/bad1\.test\.ts: line 1: write tags as an array of plain strings/);
  assert.match(res.errors[1]!, /test\/modules\/shelf\/bad2\.test\.ts: line 1: invalid test tag/);
});

test("projectContract reads Core Contract kinds, handlers, refs, labels, Collection.label, Setting replaces objects, and checks section order", () => {
  const opA = { kind: "operation", id: "desk.add", feature: "desk.add", name: { zh: "添加", en: "Add" }, with: [{ id: "shelf.pin" }] } as const;
  const opB = { kind: "operation", id: "desk.clear", feature: "desk.add", name: { zh: "清空", en: "Clear" } } as const;
  const col = { kind: "record", id: "desk.items", name: "desk.items", label: { zh: "书桌条目", en: "Desk items" }, feature: "desk.add" } as const;
  const ev = { kind: "event", id: "desk.added", feature: "desk.add", of: col } as const;
  const contract: ContractLike = {
    id: "desk",
    name: { zh: "书桌", en: "Desk" },
    needs: [{ id: "shelf" }],
    collections: [col],
    operations: { clear: opB, add: opA },
    events: [ev],
    settings: [{
      kind: "setting",
      id: "desk.max",
      feature: "desk.add",
      name: { zh: "上限", en: "Max" },
      replaces: [{ key: "team/demo/setting/desk-max" }],
      fromOld: (x: unknown) => x,
    }],
    signals: [{ kind: "signal", id: "desk.focused", feature: "desk.add", name: { zh: "焦点切换", en: "Focus changed" }, replaces: ["team/demo/event/desk-focused"] }],
    properties: [{ kind: "property", id: "orbit_desk", feature: "desk.add", name: { zh: "书桌状态", en: "Desk status" }, replaces: ["team/demo/property/orbit_desk"] }],
    follows: { onPin: { event: { id: "shelf.pinned" }, feature: "desk.add" } },
    gives: [
      { kind: "fence", id: "desk.block", feature: "desk.add", name: { zh: "书桌块", en: "Desk block" }, fence: "orbit-desk", replaces: ["team/demo/fence/orbit-desk"], data: { fence: "orbit-desk" } },
      { kind: "dialog", id: "desk.dialog", feature: "desk.add", name: { zh: "整理弹窗", en: "Sort dialog" }, data: { feature: "desk.add", name: { zh: "整理弹窗", en: "Sort dialog" } } },
      { kind: "menu", id: "desk.menu", feature: "desk.add", name: { zh: "书桌菜单", en: "Desk menu" }, data: { kind: "menu", invokes: { id: "shelf.pin" }, name: { zh: "书桌菜单", en: "Desk menu" } } },
      { kind: "link", id: "desk.open", feature: "desk.add", data: { kind: "link", invokes: opA } },
      { kind: "view", id: "desk.view", feature: "desk.add", name: { zh: "书桌视图", en: "Desk view" } },
    ],
    labels: {
      empty: { zh: "空的", en: "Empty" },
      teamNote: { zh: "团队备注", en: "Team note", feature: "desk.add" },
    },
  };
  const { module, errors } = projectContract(contract, [{ id: "desk.add", zh: "放到书桌上", en: "Put on desk", what: "Place an item." }]);
  assert.match(errors.join("\n"), /desk\/operations: keep declarations in the order of their IDs/);
  assert.equal(module.zh, "书桌");
  assert.equal(module.things.find(t => t.kind === "record")?.name?.en, "Desk items");
  assert.equal(module.things.find(t => t.kind === "operation" && t.id === "desk.add")?.handler, "src/modules/desk/index.ts#operations.add");
  assert.equal(module.things.find(t => t.kind === "event" && t.id === "desk.focused")?.at, "src/contracts/desk.ts#signal:desk.focused");
  assert.deepEqual(module.things.find(t => t.kind === "event" && t.id === "desk.focused")?.replaces, ["team/demo/event/desk-focused"]);
  assert.equal(module.things.find(t => t.kind === "property" && t.id === "orbit_desk")?.name?.en, "Desk status");
  assert.deepEqual(module.things.find(t => t.kind === "property" && t.id === "orbit_desk")?.replaces, ["team/demo/property/orbit_desk"]);
  assert.equal(module.things.find(t => t.kind === "view")?.handler, 'src/modules/desk/index.ts#gives["desk.view"]');
  assert.equal(module.things.find(t => t.kind === "fence")?.id, "orbit-desk");
  assert.equal(module.things.find(t => t.kind === "fence")?.handler, 'src/modules/desk/index.ts#gives["desk.block"]');
  assert.deepEqual(module.things.find(t => t.kind === "fence")?.replaces, ["team/demo/fence/orbit-desk"]);
  assert.deepEqual(module.things.find(t => t.kind === "setting")?.replaces, ["team/demo/setting/desk-max"]);
  assert.equal(module.things.find(t => t.kind === "setting")?.handler, "src/contracts/desk.ts#setting:desk.max.fromOld");
  assert.equal(module.refs?.length, 2);
  assert.equal(module.labels?.length, 4);
  assert.equal(module.labels?.find(l => l.en === "Sort dialog")?.feature, "desk.add");
  assert.equal(module.labels?.find(l => l.en === "Team note")?.feature, "desk.add");
});

test("projectContract reads core property() and fence() shapes cleanly through check()", () => {
  const contract: ContractLike = {
    id: "shelf",
    name: { zh: "书架", en: "Shelf" },
    properties: [
      { kind: "property", id: "orbit_shelf", feature: "shelf.pin", name: { zh: "书架标记", en: "Shelf marker" }, replaces: ["team/demo/property/orbit_shelf"] },
    ],
    gives: [
      { kind: "fence", id: "shelf.block", feature: "shelf.pin", name: { zh: "书架代码块", en: "Shelf fence" }, fence: "orbit-shelf", replaces: ["team/demo/fence/orbit-shelf"], data: {} },
    ],
  };
  const { module, errors } = projectContract(contract, [{ id: "shelf.pin", zh: "置顶书架上的笔记", en: "Pin a note on the shelf", what: "Pin a note.", platforms: "all" }]);
  assert.deepEqual(errors, []);
  const res = check({
    modules: [module],
    words: [],
    released: new Set<OldKey>(["team/demo/property/orbit_shelf", "team/demo/fence/orbit-shelf"]),
    awaited: new Set(),
    live: new Set(),
    rows: new Set(),
    old: [],
    tests: new Map([["shelf.pin", "passed"]]),
  }, true);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.takeover, [
    { from: "team/demo/fence/orbit-shelf", to: "fence:orbit-shelf" },
    { from: "team/demo/property/orbit_shelf", to: "property:orbit_shelf" },
  ]);
});

test("projectOrbitContract routes src/kernel/own.ts declarations to ID-prefix modules and allows cross-module features, refusing any other ID", () => {
  const valid = new Set(["ops", "config", "runtime", "sync"]);
  const own: ContractLike = {
    id: "orbit",
    fixed: true,
    words: { zh: "Orbit", en: "Orbit" },
    collections: [{ kind: "record", id: "config.settings", feature: "runtime.shared-engines" }],
    operations: {
      undo: { kind: "operation", id: "ops.undo", feature: "ops.dispatch", name: { zh: "撤销", en: "Undo" } },
      resolveConflict: { kind: "operation", id: "ops.resolve-conflict", feature: "sync.conflict-card", name: { zh: "解决冲突", en: "Resolve conflict" } },
      updateSettings: { kind: "operation", id: "config.update", feature: "runtime.shared-engines", name: { zh: "更改设置", en: "Change settings" } },
    },
  };
  const projected = projectOrbitContract(own, valid);
  assert.deepEqual(projected.errors, []);
  assert.deepEqual([...projected.byModule.keys()].sort(), ["config", "ops"]);
  assert.equal(projected.byModule.get("ops")!.things.every(t => t.anyFeatureModule === true), true);

  const modules: Module[] = [
    {
      id: "runtime", zh: "运行时", en: "Runtime", shown: false, needs: [],
      features: [{ id: "runtime.shared-engines", zh: "共用核心引擎", en: "Share core engines", what: "Share engines." }],
      things: [],
    },
    {
      id: "ops", zh: "操作", en: "Operations", shown: false, needs: ["runtime"],
      features: [{ id: "ops.dispatch", zh: "统一分发", en: "Unified dispatch", what: "Dispatch ops." }],
      things: projected.byModule.get("ops")!.things,
    },
    {
      id: "config", zh: "设置", en: "Settings", needs: ["runtime"],
      features: [],
      things: projected.byModule.get("config")!.things,
    },
    {
      id: "sync", zh: "同步", en: "Sync", needs: ["runtime"],
      features: [{ id: "sync.conflict-card", zh: "冲突卡片", en: "Conflict card", what: "Show conflicts." }],
      things: [],
    },
  ];
  const checked = check({
    modules, words: [], released: new Set(), awaited: new Set(), live: new Set(), rows: new Set(), old: [], tests: new Map(), partial: true,
  }, false);
  assert.deepEqual(checked.errors, []);

  const wrongId = projectOrbitContract({ ...own, id: "other" }, valid);
  assert.match(wrongId.errors.join("\n"), /only the single kernel contract with id "orbit" may span modules/);

  const unknownPrefix = projectOrbitContract({
    id: "orbit",
    words: { zh: "Orbit", en: "Orbit" },
    operations: { bad: { kind: "operation", id: "phantom.run", feature: "ops.dispatch", name: { zh: "坏", en: "Bad" } } },
  }, valid);
  assert.match(unknownPrefix.errors.join("\n"), /route each orbit declaration to a registered module/);
});

test("parseOldKey keeps the last segment unencoded and rejects malformed keys", () => {
  assert.deepEqual(parseOldKey("team/orbit-identity/event/orbit-identity:changed"), { product: "team", plugin: "orbit-identity", kind: "event", id: "orbit-identity:changed" });
  assert.deepEqual(parseOldKey("team/orbit-identity/record/Collaboration/team/members.json"), { product: "team", plugin: "orbit-identity", kind: "record", id: "Collaboration/team/members.json" });
  assert.deepEqual(parseOldKey("orbit/orbit/setting/shelf.limit"), { product: "orbit", plugin: "orbit", kind: "setting", id: "shelf.limit" });
  assert.equal(parseOldKey("bad/key"), null);
});

test("lifecycle after dev.24 release: rename setting, rename feature, retire feature, move module with 0 ID renames", () => {
  const a = sample();
  Object.assign(a.by("setting", "shelf.limit"), { id: "shelf.maximum", replaces: [orbitKey("setting", "shelf.limit")] });
  a.shelf.things.sort((x, y) => String(x["id"]) < String(y["id"]) ? -1 : String(x["id"]) > String(y["id"]) ? 1 : 0);
  assert.deepEqual(check(a.input as unknown as RegistryInput, true).errors, []);

  const b = sample();
  b.shelf.features[1]!["id"] = "shelf.release";
  for (const t of b.shelf.things) if (t["feature"] === "shelf.unpin") t["feature"] = "shelf.release";
  b.input.tests.delete("shelf.unpin");
  b.input.tests.set("shelf.release", "passed");
  b.input.old.push({ old: orbitKey("feature", "shelf.unpin"), to: "shelf.release" });
  assert.deepEqual(check(b.input as unknown as RegistryInput, true).errors, []);

  const c = sample();
  c.shelf.features.pop();
  c.drop("operation", "shelf.unpin");
  c.drop("command", "shelf.unpin");
  c.input.tests.delete("shelf.unpin");
  c.input.old.push(
    { old: orbitKey("feature", "shelf.unpin"), why: "Nobody used it." },
    { old: orbitKey("operation", "shelf.unpin"), why: "Nobody used it." },
    { old: orbitKey("command", "shelf.unpin"), why: "Nobody used it." },
  );
  assert.deepEqual(check(c.input as unknown as RegistryInput, true).errors, []);

  const d = sample();
  const desk: MutableModule = {
    id: "desk",
    zh: "书桌",
    en: "Desk",
    needs: [],
    features: [d.shelf.features.shift()!],
    things: d.shelf.things.filter(t => t["feature"] === "shelf.pin"),
  };
  d.shelf.things = d.shelf.things.filter(t => t["feature"] !== "shelf.pin");
  d.input.modules.push(desk);
  assert.deepEqual(check(d.input as unknown as RegistryInput, true).errors, []);

  const e = sample();
  e.input.old[0]!["to"] = ["shelf.pin", "shelf.unpin"];
  assert.deepEqual(check(e.input as unknown as RegistryInput, true).errors, []);
});

test("a released command removed or renamed against the unchanged baseline is reported gone while unrelated records stay", () => {
  const gone = "released and gone; add it to replaces on its successor or retire it with why in old.jsonl";
  const itemsOf = (res: ReturnType<typeof check>) => res.rows.flatMap(row => row.items.map(item => `${row.id}:${item.kind}:${item.id}`));
  const keptTakeover = (res: ReturnType<typeof check>) => res.takeover.filter(entry => entry.from !== "personal/demo/command/pin" && entry.from !== "team/demo/command/pin-note");
  for (const release of [false, true]) {
    const clean = sample();
    const before = check(clean.input as unknown as RegistryInput, release);
    assert.deepEqual(before.errors, []);

    const removed = sample();
    removed.drop("command", "shelf.pin");
    const afterRemove = check(removed.input as unknown as RegistryInput, release);
    assert.deepEqual([...afterRemove.errors].sort(), [
      `orbit/orbit/command/shelf.pin: ${gone}`,
      `team/demo/command/pin-note: ${gone}`,
      ...(release ? [`personal/demo/command/pin: ${gone}`] : []),
    ].sort());
    assert.deepEqual([...removed.input.released], [...clean.input.released]);
    assert.deepEqual(afterRemove.rows.map(row => [row.id, row.state]), before.rows.map(row => [row.id, row.state]));
    assert.deepEqual(itemsOf(afterRemove), itemsOf(before).filter(key => key !== "shelf.pin:command:shelf.pin"));
    assert.deepEqual(keptTakeover(afterRemove), keptTakeover(before));

    const renamed = sample();
    Object.assign(renamed.by("command", "shelf.unpin"), {
      id: "shelf.zap",
      name: { zh: "收起书架上的笔记", en: "Tuck the shelf note away" },
      refs: ["operation:shelf.unpin"],
    });
    const afterRename = check(renamed.input as unknown as RegistryInput, release);
    assert.deepEqual(afterRename.errors, [`orbit/orbit/command/shelf.unpin: ${gone}`]);
    assert.deepEqual([...renamed.input.released], [...clean.input.released]);
    assert.deepEqual(
      itemsOf(afterRename).filter(key => key !== "shelf.unpin:command:shelf.zap"),
      itemsOf(before).filter(key => key !== "shelf.unpin:command:shelf.unpin"),
    );
    assert.deepEqual(afterRename.takeover, before.takeover);
    assert.deepEqual(afterRename.claims, before.claims);
  }
});

test("properties, records and events may share names across modules; operations, settings and views must stay unique", () => {
  const { input } = sample();
  input.modules.push({
    id: "desk",
    zh: "书桌",
    en: "Desk",
    needs: [],
    features: [{ id: "desk.sort", zh: "整理书桌", en: "Sort the desk", what: "Keep desk items sorted.", platforms: "all" }],
    things: [
      { kind: "property", id: "desk.archived", feature: "desk.sort", name: { zh: "已归档", en: "Archived" } },
      { kind: "event", id: "desk.pinned", feature: "desk.sort", name: { zh: "笔记已置顶", en: "Note pinned" } },
      { kind: "record", id: "desk.pins", feature: "desk.sort", name: { zh: "书架顺序", en: "Shelf order" } },
    ],
  });
  input.modules[0]!.things.unshift({ kind: "property", id: "shelf.archived", feature: "shelf.pin", name: { zh: "已归档", en: "Archived" } });
  input.tests.set("desk.sort", "passed");
  assert.deepEqual(check(input as unknown as RegistryInput, true).errors, []);
});

test("a command with a preset input keeps its own name and the function of its operation", () => {
  const ctx = sample();
  ctx.shelf.things.push({
    kind: "command",
    id: "shelf.unpin-all",
    feature: "shelf.unpin",
    refs: ["operation:shelf.unpin"],
    name: { zh: "全部取消置顶", en: "Unpin all" },
  });
  const { errors, rows } = check(ctx.input as unknown as RegistryInput);
  assert.deepEqual(errors, []);
  const item = rows.flatMap(r => r.items).find(i => i.id === "shelf.unpin-all");
  assert.equal(item?.name.en, "Unpin all");
  assert.equal(item?.handler, "src/modules/shelf/index.ts#operations.unpin");
});

test("plain-language 通过, English review and hidden solo rows (and their labels) pass teamOnly solo check", () => {
  const ctx = sample();
  ctx.shelf.features.push(
    { id: "shelf.via-picker", zh: "通过选择器置顶笔记", en: "Pin a note via picker", what: "Open picker.", platforms: "all" },
    { id: "shelf.via-op", zh: "通过操作查询书架", en: "Query shelf via operation", what: "Expose op.", platforms: "all" },
    { id: "shelf.wait-check", zh: "拦截异常书架等待决定", en: "Hold broken shelf for review", what: "Hold for check.", platforms: "all" },
    { id: "shelf.team-only-hidden", zh: "由维护者审阅书架", en: "Maintainer review of shelf", what: "Team only.", solo: "hidden", platforms: "all" },
  );
  ctx.shelf.labels = [
    { zh: "由成员管理", en: "Managed by member", at: "src/contracts/shelf.ts#labels.team", feature: "shelf.team-only-hidden" },
  ];
  ctx.shelf.features.sort((a, b) => String(a["id"]).localeCompare(String(b["id"])));
  for (const f of ctx.shelf.features) {
    const id = f["id"] as FeatureId;
    ctx.input.tests.set(id, "passed");
    if (!ctx.shelf.things.some(t => t["feature"] === id)) ctx.shelf.things.push({ kind: "event", id, feature: id });
  }
  ctx.shelf.things.sort((a, b) => String(a["id"]).localeCompare(String(b["id"])));
  assert.deepEqual(check(ctx.input as unknown as RegistryInput, false).errors, []);
});

for (const [title, change, message, release = true] of [
  ["missing zh or en name", ({ shelf }: SampleContext) => { shelf.features[0]!["zh"] = " "; }, /give both a Chinese and an English name/],
  ["duplicate feature name (case/width folded)", ({ shelf }: SampleContext) => { shelf.features[1]!["en"] = "ＰＩＮ  a NOTE on the shelf"; }, /is already called/],
  ["bad module ID", ({ shelf }: SampleContext) => { shelf.id = "Bad_Id"; }, /use a unique lowercase module ID/],
  ["duplicate module ID", ({ input }: SampleContext) => { input.modules.push({ id: "shelf", zh: "书架二", en: "Shelf two", needs: [], features: [], things: [] }); }, /use a unique lowercase module ID/],
  ["module needs unknown module", ({ shelf }: SampleContext) => { shelf.needs.push("hsitory"); }, /module:shelf: needs unknown module "hsitory"/],
  ["modules need each other in a circle", ({ input, shelf }: SampleContext) => { shelf.needs.push("desk"); input.modules.push({ id: "desk", zh: "书桌", en: "Desk", needs: ["shelf"], features: [], things: [] }); }, /modules: need each other in a circle/],
  ["unsorted features array", ({ shelf }: SampleContext) => { shelf.features.reverse(); }, /keep features in the order of their IDs/],
  ["handwritten derived field on product feature", ({ shelf }: SampleContext) => { shelf.features[0]!["status"] = "proven"; }, /keep only id, zh, en, what/],
  ["new ID with wrong module prefix", ({ shelf }: SampleContext) => { shelf.things.unshift({ kind: "setting", id: "desk.colour", feature: "shelf.pin", name: { zh: "颜色", en: "Colour" } }); }, /a new ID is shelf\.<short-name>/],
  ["duplicate feature ID across modules", ({ input, shelf }: SampleContext) => { input.modules.push({ id: "desk", zh: "书桌", en: "Desk", needs: [], features: [{ ...shelf.features[0]! }], things: [] }); }, /in shelf and in desk; keep one/],
  ["unsorted things array", ({ shelf }: SampleContext) => { shelf.things.reverse(); }, /keep declarations in the order of their IDs/],
  ["unsupported kind outside the nine", ({ shelf }: SampleContext) => { shelf.things.push({ kind: "api", id: "shelf.z", feature: "shelf.pin" }); }, /api is not one of the nine declared kinds/],
  ["free kind with host prefix", ({ shelf }: SampleContext) => { shelf.things.unshift({ kind: "fence", id: "orbit:bad", feature: "shelf.pin" }); }, /without whitespace or host prefix/],
  ["duplicate declaration key", ({ shelf, by }: SampleContext) => { shelf.things.push({ ...by("record", "shelf.pins") }); }, /declared by shelf and by shelf; keep one/],
  ["thing without an existing feature", ({ by }: SampleContext) => { delete by("command", "shelf.pin")["feature"]; }, /name an existing feature/],
  ["thing serves another module's feature without needs", ({ input }: SampleContext) => { input.modules.push({ id: "desk", zh: "书桌", en: "Desk", needs: [], features: [{ id: "desk.lay", zh: "放到书桌上", en: "Lay on the desk", what: "Lay." }], things: [{ kind: "setting", id: "desk.sort", feature: "shelf.pin", name: { zh: "排序", en: "Sort" } }] }); input.tests.set("desk.lay", "passed"); }, /serves shelf\.pin in shelf, which desk does not need/],
  ["command with its own name", ({ by }: SampleContext) => { by("command", "shelf.pin")["name"] = { zh: "放到最前", en: "Keep on top" }; }, /remove name; a command has the name of its operation/],
  ["preset command without a name", ({ shelf }: SampleContext) => { shelf.things.push({ kind: "command", id: "shelf.unpin-all", feature: "shelf.unpin", refs: ["operation:shelf.unpin"] }); }, /give it a name; only a command with the ID of its operation/],
  ["preset command named like an operation", ({ shelf, by }: SampleContext) => { shelf.things.push({ kind: "command", id: "shelf.unpin-all", feature: "shelf.unpin", refs: ["operation:shelf.unpin"], name: { zh: "另一个名称", en: (by("operation", "shelf.pin")["name"] as { en: string }).en } }); }, /is already called/],
  ["preset command of a missing operation", ({ shelf }: SampleContext) => { shelf.things.push({ kind: "command", id: "shelf.unpin-all", feature: "shelf.unpin", refs: ["operation:shelf.gone"], name: { zh: "全部取消置顶", en: "Unpin all" } }); }, /declare operation:shelf\.gone or fix the reference/],
  ["preset command with teamOnly name on solo feature", ({ shelf }: SampleContext) => { shelf.things.push({ kind: "command", id: "shelf.unpin-all", feature: "shelf.unpin", refs: ["operation:shelf.unpin"], name: { zh: "按成员取消置顶", en: "Unpin by member" } }); }, /is team-only; hide this feature in solo/],
  ["command without its operation", ({ drop }: SampleContext) => { drop("operation", "shelf.unpin"); }, /declare operation:shelf\.unpin or fix the reference/],
  ["cross-module reference without needs", ({ input }: SampleContext) => { input.modules.push({ id: "desk", zh: "书桌", en: "Desk", needs: [], features: [{ id: "desk.lay", zh: "放到书桌上", en: "Lay on the desk", what: "Lay." }], things: [{ kind: "operation", id: "desk.lay", feature: "desk.lay" }], refs: [{ at: "desk#button:desk.btn", target: "operation:shelf.pin" }] }); input.tests.set("desk.lay", "passed"); }, /uses operation:shelf\.pin in shelf, which desk does not need/],
  ["replaces unknown released key", ({ by }: SampleContext) => { by("command", "shelf.pin")["replaces"] = ["team/demo/command/typo"]; }, /no released version has team\/demo\/command\/typo/],
  ["replaces key of wrong kind", ({ input, by }: SampleContext) => { input.released.add("team/demo/setting/pin-note"); by("command", "shelf.pin")["replaces"] = ["team/demo/setting/pin-note"]; }, /has kind setting, not command/],
  ["released key claimed twice", ({ by }: SampleContext) => { by("command", "shelf.unpin")["replaces"] = ["team/demo/command/pin-note"]; }, /claimed by command:shelf\.pin and by command:shelf\.unpin; choose one/],
  ["duplicate line in old.jsonl", ({ input }: SampleContext) => { input.old.push({ old: "work/shelf.pin", to: "shelf.unpin" }); }, /appears twice in old\.jsonl; keep one/],
  ["old.jsonl line with neither valid feature nor why", ({ input }: SampleContext) => { input.old[0] = { old: "work/shelf.pin" }; }, /point it at an existing feature or say why it goes/],
  ["non-feature released key redirected in old.jsonl instead of replaces", ({ input }: SampleContext) => { input.old.push({ old: "team/demo/command/pin-note", to: "shelf.pin" }); }, /put team\/demo\/command\/pin-note in replaces on its successor/],
  ["claimed key is still declared", ({ by }: SampleContext) => { by("setting", "shelf.limit")["replaces"] = [orbitKey("setting", "shelf.limit")]; }, /still declared, so setting:shelf\.limit cannot replace or retire it/],
  ["missing old survey row", ({ input }: SampleContext) => { input.old.pop(); }, /content\/shelf\.keep-first: map this old row/],
  ["old registration still live beside claim", ({ input }: SampleContext) => { input.live.add("team/demo/command/pin-note"); }, /remove the old registration in the change that claims it/],
  ["released setting renamed without replaces", ({ by }: SampleContext) => { by("setting", "shelf.limit")["id"] = "shelf.maximum"; }, /orbit\/orbit\/setting\/shelf\.limit: released and gone/],
  ["not-word in shown name", ({ by }: SampleContext) => { by("setting", "shelf.limit")["name"] = { zh: "书柜上限", en: "Shelf limit" }; }, /say 书架 \/ Shelf, not "书柜"/],
  ["mixed pair mismatch in label", ({ input, shelf }: SampleContext) => { input.words.push({ id: "archive", zh: "旧书柜", en: "Archive", not: [], mixed: [{ name: "书架", is: "shelf" }] }); shelf.labels = [{ zh: "书架", en: "Archive" }]; }, /say 旧书柜 \/ Archive, not "书架"/],
  ["teamOnly bilingual approve leak in solo-same feature", ({ shelf }: SampleContext) => { shelf.features[0]!["zh"] = "通过书架置顶"; shelf.features[0]!["en"] = "Approve shelf pin"; }, /is team-only; hide this feature in solo/],
  ["teamOnly unambiguous maintainer leak in solo-same setting", ({ by }: SampleContext) => { by("setting", "shelf.limit")["name"] = { zh: "维护者上限", en: "Pin limit" }; }, /"维护者" \(维护者 \/ Maintainer\) is team-only/],
  ["teamOnly module name on shown module with solo-same feature", ({ shelf }: SampleContext) => { shelf.zh = "团队书架"; shelf.en = "Team shelf"; }, /module:shelf: "团队" \(团队 \/ Team\) is team-only/],
  ["teamOnly leak in changed solo feature name", ({ shelf }: SampleContext) => { shelf.features[0]!["solo"] = "changed: hide member filter"; shelf.features[0]!["zh"] = "按成员置顶书架"; shelf.features[0]!["en"] = "Pin shelf by member"; }, /is team-only; hide this feature in solo/],
  ["teamOnly leak in operation of changed solo feature", ({ shelf, by }: SampleContext) => { shelf.features[0]!["solo"] = "changed: hide member filter"; by("operation", "shelf.pin")["name"] = { zh: "按成员置顶", en: "Pin by member" }; }, /is team-only; hide this feature in solo/],
  ["teamOnly leak in dialog/button label of solo feature", ({ shelf }: SampleContext) => { shelf.labels = [{ zh: "请成员审阅", en: "Ask a member to review", at: "src/contracts/shelf.ts#button:shelf.btn", feature: "shelf.pin" }]; }, /is team-only; hide this feature in solo/],
  ["teamOnly leak in contract label without feature", ({ shelf }: SampleContext) => { shelf.labels = [{ zh: "团队设置", en: "Team settings", at: "src/contracts/shelf.ts#labels.team" }]; }, /is team-only; hide this feature in solo/],
  ["not-word in dialog name from gives", ({ shelf }: SampleContext) => { shelf.labels = [{ zh: "管理员记录", en: "Admin log", at: "src/contracts/shelf.ts#dialog:shelf.d", feature: "shelf.pin" }]; }, /say 维护者 \/ Maintainer, not "管理员"/],
  ["test names nonexistent feature", ({ input }: SampleContext) => { input.tests.set("shelf.ghost", "passed"); }, /tests: shelf\.ghost is not a feature/],
  ["unproven feature blocks release", ({ input }: SampleContext) => { input.tests.set("shelf.unpin", "named"); }, /shelf\.unpin: tested; no passing test proves it/],
  ["open feature blocks release", ({ input }: SampleContext) => { input.tests.delete("shelf.unpin"); }, /shelf\.unpin: open; no passing test proves it/],
  ["platforms with wrong platform key", ({ shelf }: SampleContext) => { shelf.features[0]!["platforms"] = { ipad: "no: no ipad" }; }, /unknown platform "ipad"/, false],
  ["platforms with empty reason after no", ({ shelf }: SampleContext) => { shelf.features[0]!["platforms"] = { phone: "no:   " }; }, /platforms\.phone must begin with "another way: " or "no: " followed by a reason/, false],
  ["platforms with empty reason after another way", ({ shelf }: SampleContext) => { shelf.features[0]!["platforms"] = { mobile: "another way: " }; }, /platforms\.mobile must begin with "another way: " or "no: " followed by a reason/, false],
  ["platforms with wrong value prefix", ({ shelf }: SampleContext) => { shelf.features[0]!["platforms"] = { phone: "desktop only" }; }, /platforms\.phone must begin with "another way: " or "no: " followed by a reason/, false],
  ["platforms with string other than all", ({ shelf }: SampleContext) => { shelf.features[0]!["platforms"] = "desktop"; }, /platforms must be "all" or an object of platform exceptions/, false],
  ["platforms with empty exceptions object", ({ shelf }: SampleContext) => { shelf.features[0]!["platforms"] = {}; }, /platforms cannot be empty; use "all"/, false],
  ["platforms with mobile beside phone", ({ shelf }: SampleContext) => { shelf.features[0]!["platforms"] = { mobile: "no: no shell", phone: "no: no shell" }; }, /platforms cannot name mobile beside tablet or phone/, false],
  ["platforms with mobile beside tablet", ({ shelf }: SampleContext) => { shelf.features[0]!["platforms"] = { mobile: "another way: opens in browser", tablet: "another way: sheet" }; }, /platforms cannot name mobile beside tablet or phone/, false],
  ["platforms marking all five platforms as no", ({ shelf }: SampleContext) => { shelf.features[0]!["platforms"] = { mac: "no: a", windows: "no: b", linux: "no: c", tablet: "no: d", phone: "no: e" }; }, /platforms cannot mark all five platforms as "no"/, false],
  ["platforms marking all five platforms as no via mobile", ({ shelf }: SampleContext) => { shelf.features[0]!["platforms"] = { mac: "no: a", windows: "no: b", linux: "no: c", mobile: "no: d" }; }, /platforms cannot mark all five platforms as "no"/, false],
  ["missing platforms when another row in the same module has it", ({ shelf }: SampleContext) => { delete shelf.features[1]!["platforms"]; }, /shelf\/features#shelf\.unpin: give platforms; shelf already names platforms/, false],
  ["missing platforms across a whole module blocks release", ({ shelf }: SampleContext) => { for (const f of shelf.features) delete f["platforms"]; }, /shelf\/features#shelf\.pin: give platforms.*before release/, true],
] as const) {
  test(title, () => {
    const ctx = sample();
    change(ctx);
    rejects(ctx.input, message, release);
  });
}

test("validateMergeRows catches every staging merge defect and splitMerge converts mechanically", () => {
  const row = (id: FeatureId, more: Record<string, unknown> = {}): MergeRow => ({
    id,
    zh: "甲 " + id,
    en: "Row " + id,
    what: "One outcome.",
    solo: "same",
    level: "main",
    from: ["work/" + id],
    fate: "keep",
    ...more,
  } as unknown as MergeRow);
  const ok = [
    row("shelf.a", { solo: "same: detail", platforms: "all" }),
    row("shelf.b", { solo: "hidden: no team", level: "advanced", fate: "merge", why: "Combined.", platforms: { mobile: "another way: opens in the browser" } }),
    row("shelf.c", { solo: "changed: local only", from: [], fate: "new", platforms: { mobile: "no: a phone starts no other programs; a computer of the same person does it", linux: "another way: uses xdg-open" } }),
    row("shelf.d", { fate: "drop", why: "Retired." }),
  ];
  const okErrs: string[] = [];
  const split = validateMergeRows("shelf", ok, okErrs);
  assert.deepEqual(okErrs, []);
  assert.deepEqual(split.features.map(f => [f.id, f.solo, f.level, f.platforms]), [
    ["shelf.a", undefined, undefined, "all"],
    ["shelf.b", "hidden", "advanced", { mobile: "another way: opens in the browser" }],
    ["shelf.c", "changed: local only", undefined, { mobile: "no: a phone starts no other programs; a computer of the same person does it", linux: "another way: uses xdg-open" }],
  ]);
  assert.equal(split.old.length, 3);
  assert.deepEqual(split.old[2], { old: "work/shelf.d", why: "Retired." });
  assert.equal(splitMerge(ok).features.length, 3);

  const checkErr = (rows: MergeRow[], pattern: RegExp) => {
    const errs: string[] = [];
    validateMergeRows("shelf", rows, errs);
    assert.match(errs.join("\n"), pattern);
  };
  checkErr([row("shelf.b"), row("shelf.a")], /keep rows in the order of their IDs/);
  checkErr([row("shelf.a"), row("shelf.a")], /duplicate row in shelf\.jsonl/);
  checkErr([row("shelf.a", { status: "done" })], /remove derived or unknown fields: status/);
  checkErr([row("other.a")], /use shelf\.<short-name>/);
  checkErr([row("shelf.a", { solo: "sometimes" })], /give what, solo/);
  checkErr([row("shelf.a", { fate: "drop" })], /set fate and give why/);
  checkErr([row("shelf.a", { fate: "new", from: ["work/shelf.a"] })], /list survey\/id keys in from; only new uses \[\]/);
  checkErr([row("shelf.a", { platforms: { mobile: "no: desktop only", phone: "no: desktop only" } })], /cannot name mobile beside tablet or phone/);
  checkErr([row("shelf.a", { platforms: "all" }), row("shelf.b")], /shelf\/features#shelf\.b: give platforms; shelf already names platforms/);
});

test("platforms accepts valid forms, formats them in show output, and allows whole unfilled modules before release", () => {
  const ctx = sample();
  ctx.shelf.features[0]!["platforms"] = { mobile: "another way: the page opens in the browser" };
  ctx.shelf.features[1]!["platforms"] = {
    mobile: "no: a phone starts no other programs; a computer of the same person does it",
    linux: "another way: opens through xdg-open",
  };
  const ok = check(ctx.input as unknown as RegistryInput, true);
  assert.deepEqual(ok.errors, []);
  assert.match(formatFeature(ok.rows[0]!), /platforms: mobile: another way: the page opens in the browser/);

  const unfilled = sample();
  for (const f of unfilled.shelf.features) delete f["platforms"];
  assert.deepEqual(check(unfilled.input as unknown as RegistryInput, false).errors, []);
  assert.match(check(unfilled.input as unknown as RegistryInput, true).errors.join("\n"), /give platforms.*before release/);
});

test("operation.with allows an optional cross-module operation without needs, while still refusing undeclared targets", () => {
  const { input } = sample();
  const deskContract: ContractLike = {
    id: "desk",
    name: { zh: "书桌", en: "Desk" },
    operations: {
      add: { kind: "operation", id: "desk.add", feature: "desk.add", name: { zh: "放到书桌", en: "Add to desk" }, with: [{ id: "shelf.pin" }] },
    },
  };
  const desk = projectContract(deskContract, [{ id: "desk.add", zh: "放到书桌", en: "Add to desk", what: "Place an item on desk." }]);
  assert.deepEqual(desk.errors, []);
  const ok = check({ ...input, modules: [...input.modules, desk.module] } as unknown as RegistryInput);
  assert.deepEqual(ok.errors, []);

  const brokenContract: ContractLike = {
    id: "desk",
    name: { zh: "书桌", en: "Desk" },
    operations: {
      add: { kind: "operation", id: "desk.add", feature: "desk.add", name: { zh: "放到书桌", en: "Add to desk" }, with: [{ id: "shelf.ghost" }] },
    },
  };
  const broken = projectContract(brokenContract, [{ id: "desk.add", zh: "放到书桌", en: "Add to desk", what: "Place an item on desk." }]);
  const bad = check({ ...input, modules: [...input.modules, broken.module] } as unknown as RegistryInput);
  assert.match(bad.errors.join("\n"), /operation:desk\.add: declare operation:shelf\.ghost or fix the reference/);
});

test("lives-on rows verify reader files, declared symbols, test probes, fixed-part literals or successors, and refuse bare released retirements", () => {
  const files = new Map<string, string>([
    ["Obsidian/orbit/src/modules/shelf/old.ts", 'export const DEFAULT_PINS = { avoidBreaks: true };\nexport function readOldPin() { return "oldPin"; }\n// const ghostInComment = 1;\n'],
    ["Obsidian/orbit/src/modules/shelf/renamed.ts", "export function newPinOp() { return 1; }\n"],
    ["Obsidian/orbit/test/modules/shelf/old.test.ts", 'import { test } from "node:test";\ntest("reads avoidBreaks from legacy settings", () => { const k = "avoidBreaks"; });\n'],
    ["Obsidian/orbit/test/modules/shelf/renamed.test.ts", 'import { test } from "node:test";\ntest("runs replacement pin op", () => {});\n'],
    ["Obsidian/orbit/test/modules/shelf/empty.test.ts", "export const helper = 1;\n"],
  ]);
  const readFile = (p: string) => files.get(p) ?? null;

  assert.equal(hasDeclaredSymbol(files.get("Obsidian/orbit/src/modules/shelf/old.ts")!, "DEFAULT_PINS.avoidBreaks"), true);
  assert.equal(hasDeclaredSymbol(files.get("Obsidian/orbit/src/modules/shelf/old.ts")!, "ghostInComment"), false);
  assert.equal(hasDeclaredSymbol("export function *readGen() { yield 1; }\n", "readGen"), true);
  assert.equal(fixedPartOf("team/orbit-identity/record/Collaboration/log/admin/<event-id>.json"), "Collaboration/log/admin");
  assert.equal(fixedPartOf("personal/orbit-pdf/setting/avoidBreaks"), "avoidBreaks");

  const valid = sample();
  valid.input.released.add("team/demo/setting/avoidBreaks");
  valid.input.released.add("team/demo/operation/legacy.pin");
  valid.input.released.add("team/demo/record/Collaboration/records/tasks.base");
  valid.input.old.push(
    {
      old: "team/demo/setting/avoidBreaks",
      reader: "Obsidian/orbit/src/modules/shelf/old.ts#DEFAULT_PINS.avoidBreaks",
      test: "Obsidian/orbit/test/modules/shelf/old.test.ts#reads avoidBreaks from legacy settings",
    },
    {
      old: "team/demo/operation/legacy.pin",
      reader: "Obsidian/orbit/src/modules/shelf/renamed.ts#newPinOp",
      test: "Obsidian/orbit/test/modules/shelf/renamed.test.ts#runs replacement pin op",
      successor: "operation:shelf.pin",
    },
    {
      old: "team/demo/record/Collaboration/records/tasks.base",
      why: "Retired by owner decision.",
      source: "owner:bc4740f21#work/board.bases-view",
    },
  );
  const okRes = check({ ...valid.input, readFile } as unknown as RegistryInput, true);
  assert.deepEqual(okRes.errors, []);
  assert.deepEqual(okRes.renamedLivesOn, [
    {
      old: "team/demo/operation/legacy.pin",
      successor: "operation:shelf.pin",
      reader: "Obsidian/orbit/src/modules/shelf/renamed.ts#newPinOp",
      test: "Obsidian/orbit/test/modules/shelf/renamed.test.ts#runs replacement pin op",
    },
  ]);

  const cases: readonly [string, Record<string, unknown>, RegExp][] = [
    ["missing reader file", { old: "team/demo/setting/avoidBreaks", reader: "Obsidian/orbit/src/modules/shelf/missing.ts#x", test: "Obsidian/orbit/test/modules/shelf/old.test.ts#reads avoidBreaks" }, /reader file .* does not exist/],
    ["missing reader symbol (or only in comment)", { old: "team/demo/setting/avoidBreaks", reader: "Obsidian/orbit/src/modules/shelf/old.ts#ghostInComment", test: "Obsidian/orbit/test/modules/shelf/old.test.ts#reads avoidBreaks" }, /reader symbol "ghostInComment" is not declared/],
    ["missing test file", { old: "team/demo/setting/avoidBreaks", reader: "Obsidian/orbit/src/modules/shelf/old.ts#DEFAULT_PINS", test: "Obsidian/orbit/test/modules/shelf/missing.test.ts#probe" }, /test file .* does not exist/],
    ["test file with no test() calls", { old: "team/demo/setting/avoidBreaks", reader: "Obsidian/orbit/src/modules/shelf/old.ts#DEFAULT_PINS", test: "Obsidian/orbit/test/modules/shelf/empty.test.ts#helper" }, /defines no test\(\) or it\(\) cases/],
    ["missing test probe", { old: "team/demo/setting/avoidBreaks", reader: "Obsidian/orbit/src/modules/shelf/old.ts#DEFAULT_PINS", test: "Obsidian/orbit/test/modules/shelf/old.test.ts#nonexistent case" }, /test probe "nonexistent case" not found/],
    ["missing fixed part without successor", { old: "team/demo/operation/legacy.pin", reader: "Obsidian/orbit/src/modules/shelf/renamed.ts#newPinOp", test: "Obsidian/orbit/test/modules/shelf/renamed.test.ts#runs replacement pin op" }, /fixed part "legacy\.pin" does not appear in reader or test; name a registered successor/],
    ["unregistered successor", { old: "team/demo/operation/legacy.pin", reader: "Obsidian/orbit/src/modules/shelf/renamed.ts#newPinOp", test: "Obsidian/orbit/test/modules/shelf/renamed.test.ts#runs replacement pin op", successor: "operation:shelf.ghost" }, /successor "operation:shelf\.ghost" is not a declared item or feature/],
    ["bare free-text retirement of released team key without source", { old: "team/demo/record/Collaboration/records/tasks.base", why: "Not needed." }, /retiring a released key in old\.jsonl requires a verifiable source/],
  ];
  for (const [label, row, expected] of cases) {
    const ctx = sample();
    ctx.input.released.add(row["old"] as OldKey);
    ctx.input.old.push(row);
    const res = check({ ...ctx.input, readFile } as unknown as RegistryInput, true);
    assert.match(res.errors.join("\n"), expected, label);
  }
});

test("lives-on checker refuses dropped-item lists (DROPPED_SETTINGS and places.ts left) and accepts list successors", () => {
  const files = new Map<string, string>([
    ["Obsidian/orbit/src/shared/old-settings.ts", [
      'export const DROPPED_SETTINGS = [{ plugin: "orbit-notify", key: "bulletinOnStart", reason: "remembered-instead" }, { plugin: "orbit-projects", key: "openIn", reason: "remembered-instead" }] as const;',
      'export function readLegacyProjectRoot(value: unknown) { return typeof value === "string" ? value : "projectRoot"; }',
    ].join("\n")],
    ["Obsidian/orbit/src/shared/old-settings-workspace.ts", [
      'export const DROPPED_WORKSPACE_SETTINGS = [{ plugin: "orbit-sync", key: "signersPin", reason: "record-not-setting" }] as const;',
    ].join("\n")],
    ["Obsidian/orbit/src/modules/transfer/places.ts", [
      'const read = (id: string, at: RegExp, by: string) => ({ id, at, by });',
      'const left = (id: string, at: RegExp) => ({ id, at });',
      'export const oldPlaces = [',
      '  read("team-settings", /^Collaboration\\/team\\/scope\\.json$/, "transfer.retry"),',
      '  read("told", /^orbit-notify\\/delivery\\//, "inbox.take-over"),',
      '  left("caches", /^orbit-notify\\/delivery\\/.+cursors\\.json$/),',
      '  left("canvases", /^Collaboration\\/records\\/canvases\\//),',
      '];',
    ].join("\n")],
    ["Obsidian/orbit/src/modules/shelf/split-op.ts", "export function splitPinOps() { return true; }\n"],
    ["Obsidian/orbit/test/modules/shelf/dropped.test.ts", [
      'import { test } from "node:test";',
      'test("legacy settings and places", () => {',
      '  const samples = ["bulletinOnStart", "signersPin", "projectRoot", "Collaboration/team/scope.json", "cursors.json", "Collaboration/records/canvases"];',
      '  return samples.length;',
      '});',
    ].join("\n")],
    ["Obsidian/orbit/test/modules/shelf/split-op.test.ts", [
      'import { test } from "node:test";',
      'test("covers split successor operations", () => {});',
    ].join("\n")],
  ]);
  const readFile = (p: string) => files.get(p) ?? null;

  const rejected: readonly [string, Record<string, unknown>, RegExp][] = [
    [
      "DROPPED_SETTINGS cited directly",
      {
        old: "team/orbit-notify/setting/bulletinOnStart",
        reader: "Obsidian/orbit/src/shared/old-settings.ts#DROPPED_SETTINGS",
        test: "Obsidian/orbit/test/modules/shelf/dropped.test.ts#legacy settings and places",
      },
      /dropped-item list/,
    ],
    [
      "DROPPED_WORKSPACE_SETTINGS cited directly",
      {
        old: "team/orbit-sync/setting/signersPin",
        reader: "Obsidian/orbit/src/shared/old-settings-workspace.ts#DROPPED_WORKSPACE_SETTINGS",
        test: "Obsidian/orbit/test/modules/shelf/dropped.test.ts#legacy settings and places",
      },
      /dropped-item list/,
    ],
    [
      "real function in old-settings.ts cited for key that only stands in DROPPED_SETTINGS",
      {
        old: "team/orbit-notify/setting/bulletinOnStart",
        reader: "Obsidian/orbit/src/shared/old-settings.ts#readLegacyProjectRoot",
        test: "Obsidian/orbit/test/modules/shelf/dropped.test.ts#legacy settings and places",
        successor: "operation:shelf.pin",
      },
      /only lists "bulletinOnStart" as dropped\/left/,
    ],
    [
      "places.ts left helper cited directly",
      {
        old: "team/orbit-notify/record/<config>/plugins/orbit-notify/delivery/<device>/cursors.json",
        reader: "Obsidian/orbit/src/modules/transfer/places.ts#left",
        test: "Obsidian/orbit/test/modules/shelf/dropped.test.ts#legacy settings and places",
      },
      /dropped-item list/,
    ],
    [
      "places.ts oldPlaces cited for record that only stands in left(...)",
      {
        old: "team/orbit-notify/record/<config>/plugins/orbit-notify/delivery/<device>/cursors.json",
        reader: "Obsidian/orbit/src/modules/transfer/places.ts#oldPlaces",
        test: "Obsidian/orbit/test/modules/shelf/dropped.test.ts#legacy settings and places",
      },
      /only lists "cursors\.json" as dropped\/left/,
    ],
    [
      "places.ts oldPlaces cited for canvases record that only stands in left(...) even with successor",
      {
        old: "team/orbit-board/record/Collaboration/records/canvases/<uuid>.canvas",
        reader: "Obsidian/orbit/src/modules/transfer/places.ts#oldPlaces",
        test: "Obsidian/orbit/test/modules/shelf/dropped.test.ts#legacy settings and places",
        successor: "feature:shelf.pin",
      },
      /only lists "Collaboration\/records\/canvases" as dropped\/left/,
    ],
    [
      "empty successor list",
      {
        old: "team/demo/operation/legacy.split",
        reader: "Obsidian/orbit/src/modules/shelf/split-op.ts#splitPinOps",
        test: "Obsidian/orbit/test/modules/shelf/split-op.test.ts#covers split successor operations",
        successor: [],
      },
      /successor list cannot be empty/,
    ],
    [
      "successor list with unregistered member",
      {
        old: "team/demo/operation/legacy.split",
        reader: "Obsidian/orbit/src/modules/shelf/split-op.ts#splitPinOps",
        test: "Obsidian/orbit/test/modules/shelf/split-op.test.ts#covers split successor operations",
        successor: ["operation:shelf.pin", "operation:shelf.ghost"],
      },
      /successor "operation:shelf\.ghost" is not a declared item or feature/,
    ],
    [
      "duplicate successor in list",
      {
        old: "team/demo/operation/legacy.split",
        reader: "Obsidian/orbit/src/modules/shelf/split-op.ts#splitPinOps",
        test: "Obsidian/orbit/test/modules/shelf/split-op.test.ts#covers split successor operations",
        successor: ["operation:shelf.pin", "operation:shelf.pin"],
      },
      /duplicate successor "operation:shelf\.pin"/,
    ],
  ];

  for (const [label, row, expected] of rejected) {
    const ctx = sample();
    ctx.input.released.add(row["old"] as OldKey);
    ctx.input.old.push(row);
    const res = check({ ...ctx.input, readFile } as unknown as RegistryInput, true);
    assert.match(res.errors.join("\n"), expected, label);
  }

  const accepted = sample();
  accepted.input.released.add("team/orbit-board/setting/projectRoot");
  accepted.input.released.add("team/orbit-board/record/Collaboration/team/scope.json");
  accepted.input.released.add("team/demo/operation/legacy.split");
  accepted.input.old.push(
    {
      old: "team/orbit-board/setting/projectRoot",
      reader: "Obsidian/orbit/src/shared/old-settings.ts#readLegacyProjectRoot",
      test: "Obsidian/orbit/test/modules/shelf/dropped.test.ts#legacy settings and places",
    },
    {
      old: "team/orbit-board/record/Collaboration/team/scope.json",
      reader: "Obsidian/orbit/src/modules/transfer/places.ts#oldPlaces",
      test: "Obsidian/orbit/test/modules/shelf/dropped.test.ts#legacy settings and places",
    },
    {
      old: "team/demo/operation/legacy.split",
      reader: "Obsidian/orbit/src/modules/shelf/split-op.ts#splitPinOps",
      test: "Obsidian/orbit/test/modules/shelf/split-op.test.ts#covers split successor operations",
      successor: ["operation:shelf.pin", "operation:shelf.unpin"],
    },
  );
  const okRes = check({ ...accepted.input, readFile } as unknown as RegistryInput, true);
  assert.deepEqual(okRes.errors, []);
  assert.deepEqual(okRes.renamedLivesOn, [
    {
      old: "team/demo/operation/legacy.split",
      successor: ["operation:shelf.pin", "operation:shelf.unpin"],
      reader: "Obsidian/orbit/src/modules/shelf/split-op.ts#splitPinOps",
      test: "Obsidian/orbit/test/modules/shelf/split-op.test.ts#covers split successor operations",
    },
  ]);
});
