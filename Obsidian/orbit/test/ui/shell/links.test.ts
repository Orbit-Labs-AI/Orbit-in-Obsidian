import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { boardLink, boardMain, listBoard } from "../../../src/contracts/board.ts";
import { itemLink } from "../../../src/contracts/detail.ts";
import { assignTask, createTask } from "../../../src/contracts/task.ts";
import { contract, files, flag, give, implement, json, maybe, offer, operation, Orbit, shape, switchModule, text, way, type Json, type Module } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { VaultFiles } from "../../modules/document/harness.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { outside, type Outside } from "../../../src/contracts/tool.ts";
import { linkAddress, readLink, registerLinks } from "../../../src/ui/shell/links.ts";
import { Device, World } from "../../kit/world/world.ts";

const name = { zh: "打开", en: "Open" };
const spec = { id: "sample.open", feature: "sample.open", name, what: name, agent: "never", says: () => "Act" } as const;

function parseLikeObsidian(url: string): { action: string; queryData: Record<string, string> } {
  const after = url.slice("obsidian://".length);
  const q = after.indexOf("?");
  const action = (q >= 0 ? after.slice(0, q) : after).replace(/\/+$/g, "");
  const raw = q >= 0 ? after.slice(q + 1) : "";
  const queryData: Record<string, string> = {};
  for (const part of raw.split("&")) {
    const eq = part.indexOf("=");
    const key = eq === -1 ? part : part.slice(0, eq);
    if (!key) continue;
    queryData[decodeURIComponent(key)] = eq === -1 ? "true" : decodeURIComponent(part.slice(eq + 1));
  }
  return { action, queryData };
}

function readObsidianParser(): ((url: string) => { action: string; queryData: Record<string, string> }) | null {
  const asar = "/Applications/Obsidian.app/Contents/Resources/obsidian.asar";
  if (!existsSync(asar)) return null;
  const buf = readFileSync(asar);
  const dataOffset = 8 + buf.readUInt32LE(4);
  const header = JSON.parse(buf.subarray(16, 16 + buf.readUInt32LE(12)).toString("utf8")) as { files: Record<string, { offset?: string; size?: number }> };
  const entry = header.files["app.js"];
  if (!entry?.offset || !entry.size) return null;
  const appJs = buf.subarray(dataOffset + Number(entry.offset), dataOffset + Number(entry.offset) + entry.size).toString("utf8");
  const bieAt = appJs.indexOf("function Bie(");
  const ceeAt = appJs.indexOf("function cee(");
  if (bieAt < 0 || ceeAt < 0) return null;
  const extract = (src: string, at: number) => {
    let depth = 0, begun = false;
    for (let i = at; i < src.length; i++) {
      if (src[i] === "{") { depth++; begun = true; }
      else if (src[i] === "}" && begun && --depth === 0) return src.slice(at, i + 1);
    }
    throw new Error("unterminated function");
  };
  const fn = new Function(extract(appJs, ceeAt) + "\n" + extract(appJs, bieAt) + "\nreturn Bie;")() as (raw: string) => { action: string; queryData: Record<string, string> };
  return (url: string) => fn(url.slice("obsidian://".length));
}

test("a write or a reach cannot be declared as a link, even where the person can run it", () => {
  for (const op of [
    operation({ ...spec, input: shape({}), does: "write", writes: [] }),
    operation({ ...spec, input: shape({}), does: "reach" }),
  ]) assert.throws(() => contract({ id: "sample", operations: { op }, gives: [way("link", op)] }), /link.*read/i);
});

test("the old board address keeps the task, decision, review or member it named, and never guesses", () => {
  const read = boardLink.data.readOld!;
  assert.deepEqual(read({ task: "a" }, "solo"), { open: "item", item: "task:a" });
  assert.deepEqual(read({ choice: "b" }, "solo"), { open: "item", item: "decision:b" });
  assert.deepEqual(read({ decision: "c" }, "team"), { open: "item", item: "decision:c" });
  assert.deepEqual(read({ review: "Notes/A.md" }, "solo"), { open: "review", path: "Notes/A.md" });
  assert.deepEqual(read({ panel: "tasks", member: "amy" }, "team"), { open: "board", person: "gh-amy" });
  assert.deepEqual(read({ panel: "tasks", member: "@Alice" }, "team"), { open: "board", person: "gh-alice" });
  assert.deepEqual(read({ panel: "tasks", task: "abc" }, "team"), { open: "item", item: "task:abc" });
  assert.deepEqual(read({ task: "a", choice: "b" }, "solo"), { open: "item", item: "task:a" });
  assert.deepEqual(read({ panel: "tasks", review: "Notes/A.md" }, "solo"), { open: "review", path: "Notes/A.md" });
  assert.deepEqual(read({ tab: "tasks" }, "solo"), { open: "board" });
  assert.deepEqual(read({}, "solo"), { open: "board" });
  assert.deepEqual(read({ member: "amy" }, "solo"), { open: "board" });
  assert.deepEqual(read({ panel: "mentions" }, "team"), { open: "inbox" });
  assert.deepEqual(read({ panel: "discussions" }, "team"), { open: "inbox" });
  assert.equal(read({ panel: "unknown" }, "team"), null);
  assert.equal(read({ unknown: "x" }, "solo"), null);
  assert.equal(read({ member: "   ", panel: "tasks" }, "team"), null);
  assert.equal(read({ member: "\u202Ealice", panel: "tasks" }, "team"), null);
});

const book = "My vault & 书";

test("the board and an item use the same shell address, with different checked inputs", () => {
  const board = { start: "all", view: { layout: "columns" } } as const, item = { item: "task:abc", at: "comments" } as const;
  const address = linkAddress(boardLink, board, book);
  assert.equal(parseLikeObsidian(address).queryData.open, "board");
  assert.deepEqual(readLink(boardLink, address), board);
  assert.equal(readLink(itemLink, address), null);
  assert.deepEqual(readLink(itemLink, linkAddress(itemLink, item, book)), item);
});

const open = operation({ ...spec, agent: "may", does: "read", input: shape({ start: maybe(text(80)), item: maybe(text(80)), view: maybe(shape({ search: text(9000) })), pinned: maybe(flag()) }) });
const link = way("link", open, { id: "sample.link", replaces: ["team/sample/link/obsidian://sample-old", "personal/sample/link/obsidian://sample-old"] });
const guarded = operation({ ...spec, id: "sample.guarded", does: "read", input: shape({}) });
const sample = contract({ id: "sample", operations: { open, guarded }, gives: [
  link, boardLink, way("link", open, { id: "item.link" }), way("link", guarded, { id: "guarded.link" }),
  way("link", open, { id: "crew.link", when: { workspace: "team" } }),
] });

test("the short way name, vault, words and structured input round trip without turning strings into numbers", () => {
  const input = { start: "004", item: "task:a&b +#%", view: { search: "地图 & 🐦" }, pinned: false };
  const address = linkAddress(link, input, book);
  assert.equal(address.startsWith("obsidian://orbit?open=sample&"), true);
  assert.equal(parseLikeObsidian(address).queryData.vault, book);
  assert.deepEqual(readLink(link, address), input);
  const search = "a".repeat(8000 - JSON.stringify({ search: "" }).length);
  assert.equal(readLink(link, linkAddress(link, { view: { search } }, book))?.view?.search.length, search.length);
  assert.throws(() => linkAddress(link, { view: { search: search + "b" } }, book));
  assert.throws(() => linkAddress(link, { item: "../outside.md" }, book));
  assert.throws(() => linkAddress(link, {}, ""));
});

test("spaces travel as %20, + stays literal, vault matches without case, and Obsidian's own parser decodes them", async () => {
  const vault = "My Vault + 书";
  const input = { view: { search: "hello world + 1" } };
  const address = linkAddress(boardLink, input, vault);
  assert.equal(address.includes("+"), false, address);
  assert.equal(address.includes("vault=My%20Vault%20%2B%20"), true, address);
  assert.deepEqual(readLink(boardLink, "obsidian://orbit?open=board&view=%7B%22search%22%3A%22a+b%22%7D"), { view: { search: "a+b" } });
  assert.equal(readLink(boardLink, "obsidian://orbit?open=board&bare"), null);

  const realParser = readObsidianParser();
  const parsers: ReadonlyArray<readonly [string, (url: string) => { action: string; queryData: Record<string, string> }]> = [
    ["mirror", parseLikeObsidian],
    ...(realParser ? [["obsidian.asar", realParser] as const] : []),
  ];
  for (const [label, parse] of parsers) {
    const parsed = parse(address);
    assert.equal(parsed.action, "orbit", label);
    assert.equal(parsed.queryData.vault, vault, label);
    assert.deepEqual(JSON.parse(parsed.queryData.view!), input.view, label);
    assert.deepEqual(readLink(boardLink, parsed.queryData), input, label);
  }

  const opened: unknown[] = [], told: unknown[] = [];
  const of: Module = { of: sample, load: async () => ({ default: implement(sample, () => ({ operations: { open(value) { opened.push(value); }, guarded() {} } })) }) };
  const world = new World(2), device = new Device(world, [of]);
  const orbit = await world.finish(Orbit.open(device.host(), [of], { ...device.setup(), workspace: { kind: "solo", name: vault } }));
  await world.finish(orbit.still());
  const handlers = new Map<string, (params: Record<string, string>) => Promise<void>>();
  registerLinks({ registerObsidianProtocolHandler(action, handler) { handlers.set(action, params => handler({ action, ...params })); } }, [sample], () => orbit, message => told.push(message));
  await world.finish(handlers.get("orbit")!({ open: "sample", vault: "MY VAULT + 书", start: "ok" }));
  await world.finish(handlers.get("orbit")!({ open: "sample", vault: "My+Vault+%2B+%E4%B9%A6", start: "bad" }));
  assert.deepEqual(opened, [{ start: "ok" }]);
  assert.equal(told.length, 1);
});

test("a view travels as JSON even if the input also allows text", () => {
  const loose = way("link", operation({ ...spec, does: "read", input: shape({ view: json(8000) }) }), { id: "loose.link" });
  assert.deepEqual(readLink(loose, linkAddress(loose, { view: { title: "here" } }, book)), { view: { title: "here" } });
  assert.deepEqual(readLink(loose, linkAddress(loose, { view: "text" }, book)), { view: "text" });
  assert.equal(readLink(loose, "obsidian://orbit?open=loose&view=not-json"), null);
});

test("foreign, ambiguous, malformed and unsafe addresses are not inputs", () => {
  for (const suffix of ["board=1", "open=unknown", "open=sample&open=sample", "open=sample&start=%GG", "open=sample&item=%FF",
    "open=sample&item=a#b", "open=sample&view=null", "open=sample&view=bad", "open=sample&extra=yes", "open=sample&constructor=X",
    "open=sample&item=%2Foutside", "open=sample&item=C%3A%5Coutside", "open=sample&start=..%2Fpath", "open=sample&item=%00a",
    "open=sample&view=" + encodeURIComponent(JSON.stringify({ search: "../bad" })), "open=sample&start=%3Cimg%20src=x%3E"]) {
    assert.equal(readLink(link, "obsidian://orbit?" + suffix), null, suffix);
  }
  assert.equal(readLink(link, "https://orbit?open=sample"), null);
});

test("directional and separator controls are rejected while multi-part emojis survive", () => {
  for (const bad of ["\u202E", "\u2067", "\u200E", "\u200F", "\u061C", "\u2028", "\u2029", "\uFEFF", "\u200B"]) {
    assert.equal(readLink(boardLink, { open: "board", view: JSON.stringify({ layout: bad + "gnp.exe" }) }), null, bad);
    assert.equal(readLink(boardLink, { open: "board", view: JSON.stringify({ search: bad + "spoof" }) }), null, bad);
    assert.equal(readLink(boardLink, { open: "board", view: JSON.stringify({ filters: { [bad + "k"]: ["v"] } }) }), null, bad);
    assert.equal(readLink(boardLink, { open: "board", view: JSON.stringify({ filters: { tags: [bad + "v"] } }) }), null, bad);
    assert.equal(readLink(itemLink, { open: "item", item: "task:" + bad + "a" }), null, bad);
    assert.throws(() => linkAddress(boardLink, { view: { search: bad + "x" } }, book));
  }
  const emoji = "团队 👨‍👩‍👧‍👦 👩‍💻 🏳️‍🌈 🏴󠁧󠁢󠁳󠁣󠁴󠁿 👍🏽";
  const emojiVault = "My Vault 🏳️‍🌈";
  const addr = linkAddress(boardLink, { view: { search: emoji } }, emojiVault);
  assert.deepEqual(readLink(boardLink, addr), { view: { search: emoji } });
  assert.equal(parseLikeObsidian(addr).queryData.vault, emojiVault);
});

test("twenty concurrent identical links run once and a flood of different links is bounded", async () => {
  const opened: unknown[] = [], told: unknown[] = [];
  const world = new World(2);
  const of: Module = { of: sample, load: async () => ({ default: implement(sample, () => ({ operations: {
    async open(input) {
      await world.pause(5);
      opened.push(input);
    },
    guarded() {},
  } })) }) };
  const device = new Device(world, [of]);
  const orbit = await world.finish(Orbit.open(device.host(), [of], { ...device.setup(), workspace: { kind: "solo", name: book } }));
  await world.finish(orbit.still());
  const handlers = new Map<string, (params: Record<string, string>) => Promise<void>>();
  registerLinks({ registerObsidianProtocolHandler(action, handler) { handlers.set(action, params => handler({ action, ...params })); } }, [sample], () => orbit, message => told.push(message));
  const call = (params: Record<string, string>) => handlers.get("orbit")!(params);

  await world.finish(Promise.all(Array.from({ length: 20 }, () => call({ open: "sample", start: "same" }))));
  assert.deepEqual(opened, [{ start: "same" }]);

  await world.finish(call({ open: "sample", start: "same" }));
  assert.deepEqual(opened, [{ start: "same" }, { start: "same" }]);

  await world.finish(Promise.all(Array.from({ length: 20 }, (_, i) => call({ open: "sample", start: "diff-" + i }))));
  assert.equal(opened.length - 2, 3);
  assert.equal(told.length, 0);
});

test("cold-start links wait across a startup restart and tell once if Orbit never stands", async () => {
  const opened: unknown[] = [], told: unknown[] = [];
  const of: Module = { of: sample, load: async () => ({ default: implement(sample, () => ({ operations: { open(input) { opened.push(input); }, guarded() {} } })) }) };
  const world = new World(2), device = new Device(world, [of]);
  const orbit = await world.finish(Orbit.open(device.host(), [of], { ...device.setup(), workspace: { kind: "solo", name: book } }));
  await world.finish(orbit.still());

  const firstReady = Promise.withResolvers<void>(), secondReady = Promise.withResolvers<void>();
  let current: Orbit | null = null;
  const handlers = new Map<string, (params: Record<string, string>) => Promise<void>>();
  const plugin: { ready: Promise<void> | undefined; registerObsidianProtocolHandler: (a: string, h: (p: Record<string, string>) => Promise<void>) => void } = {
    ready: firstReady.promise,
    registerObsidianProtocolHandler(action, handler) { handlers.set(action, params => handler({ action, ...params })); },
  };
  registerLinks(plugin as never, [sample], () => current, message => told.push(message));
  const pending = handlers.get("orbit")!({ open: "sample", start: "after-restart" });
  plugin.ready = secondReady.promise;
  firstReady.resolve();
  await Promise.resolve();
  assert.equal(opened.length, 0);
  assert.equal(told.length, 0);
  current = orbit;
  secondReady.resolve();
  await world.finish(pending);
  assert.deepEqual(opened, [{ start: "after-restart" }]);
  assert.equal(told.length, 0);

  const neverTold: unknown[] = [];
  const deadReady = Promise.withResolvers<void>();
  const deadHandlers = new Map<string, (params: Record<string, string>) => Promise<void>>();
  registerLinks({ ready: deadReady.promise, registerObsidianProtocolHandler(action, handler) { deadHandlers.set(action, params => handler({ action, ...params })); } }, [sample], () => null, message => neverTold.push(message));
  const doomed = Promise.all([
    deadHandlers.get("orbit")!({ open: "sample", start: "a" }),
    deadHandlers.get("orbit")!({ open: "sample", start: "b" }),
    deadHandlers.get("orbit")!({ open: "sample", start: "c" }),
  ]);
  deadReady.resolve();
  await doomed;
  assert.equal(neverTold.length, 1);
});

test("old review links go through module review guards without overwriting the active tab, and solo drops team-only board filters", async t => {
  const openedNotes: string[] = [], openedViews: Array<{ id: string; input: Json | undefined }> = [], told: unknown[] = [];
  const fakeScreens = offer(screens, {
    host: { report() {} } as never, here: {} as never, note: {} as never, stay: () => ({}) as never, pressed: () => undefined, lines: () => [],
    notes: { picked: () => null, text: async () => null, async show(path: string) { openedNotes.push(path); } },
    async open(what: { readonly id: string }, input?: Json) { openedViews.push({ id: what.id, input }); },
  } as unknown as Screens);

  const world = new World(2), vault = new VaultFiles(() => world.now, () => {});
  vault.seed("Notes/A.md", "# A\n", 1000);
  vault.seed("Private/Secret.md", "# Secret\n", 1000);
  vault.seed("Orbit/internal.md", "# Internal\n", 1000);
  vault.seed(".obsidian/app.json", "{}", 1000);
  const device = new Device(world, modules);
  const orbit = await world.finish(Orbit.open(device.host(), modules, { ...device.setup(), services: [...device.setup().services ?? [], offer(files, vault.service), fakeScreens], workspace: { kind: "solo", name: book } }));
  t.after(async () => { await world.finish(orbit.close()); });
  await world.finish(orbit.still());
  const handlers = new Map<string, (params: Record<string, string>) => Promise<void>>();
  registerLinks({ registerObsidianProtocolHandler(action, handler) { handlers.set(action, params => handler({ action, ...params })); } }, modules.map(m => m.of), () => orbit, message => told.push(message));
  const call = (params: Record<string, string>, action = "orbit") => handlers.get(action)!(params);

  await world.finish(call({ review: "Notes/A.md" }, "orbit-board"));
  assert.deepEqual(openedNotes, ["Notes/A.md"]);
  assert.equal(told.length, 0);

  for (const review of ["Private/Secret.md", "Orbit/internal.md", ".obsidian/app.json", "Notes/missing.md"]) {
    await world.finish(call({ review }, "orbit-board"));
  }
  assert.deepEqual(openedNotes, ["Notes/A.md"]);
  assert.equal(told.length, 4);

  await world.finish(orbit.me.call(switchModule, { module: "review", on: false, for: "device" }, { press: orbit.press() }));
  await world.finish(call({ review: "Notes/A.md" }, "orbit-board"));
  assert.deepEqual(openedNotes, ["Notes/A.md"]);
  assert.equal(told.length, 5);

  await world.finish(call({ open: "board", view: JSON.stringify({ filters: { concerns: ["gh-alice"], acceptor: ["gh-bob"], askedBy: ["gh-carol"], assignees: ["gh-alice", "me/codex"], priority: ["high"] } }) }));
  assert.deepEqual(openedViews.at(-1), { id: boardMain.id, input: { view: { filters: { assignees: ["me/codex"], priority: ["high"] } } } });
  await world.finish(call({ open: "board", view: JSON.stringify({ filters: { concerns: ["alice"] } }) }));
  assert.deepEqual(openedViews.at(-1), { id: boardMain.id, input: { view: {} } });

  const teamWorld = new World(2), teamVault = new VaultFiles(() => teamWorld.now, () => {}), teamDevice = new Device(teamWorld, modules);
  const teamOrbit = await teamWorld.finish(Orbit.open(teamDevice.host(), modules, { ...teamDevice.setup(), services: [...teamDevice.setup().services ?? [], offer(files, teamVault.service), fakeScreens], workspace: { kind: "team", name: book } }));
  t.after(async () => { await teamWorld.finish(teamOrbit.close()); });
  await teamWorld.finish(teamOrbit.still());
  const { out: { tasks: [createdTask] } } = await teamWorld.finish(teamOrbit.me.call(createTask, { title: "Alice work" }));
  await teamWorld.finish(teamOrbit.me.call(assignTask, { tasks: [createdTask!], add: [{ to: "person", person: "gh-alice" }] }));
  const teamOld = boardLink.data.readOld!({ member: "alice", panel: "tasks" }, "team")!;
  assert.deepEqual(teamOld, { open: "board", person: "gh-alice" });
  const { out: listed } = await teamWorld.finish(teamOrbit.me.call(listBoard, { view: { filters: { concerns: [teamOld.person!] } } }));
  assert.equal(listed.count, 1);
});

test("one handler waits for startup, checks the live module, accepts its old address, and says just one neutral sentence", async () => {
  const opened: unknown[] = [], told: unknown[] = [];
  const of: Module = { of: sample, load: async () => ({ default: implement(sample, () => ({ operations: { open(input) { opened.push(input); }, guarded() { opened.push("needs a press"); } } })) }) };
  const world = new World(2), device = new Device(world, [of]);
  const orbit = await world.finish(Orbit.open(device.host(), [of], { ...device.setup(), workspace: { kind: "solo", name: book } }));
  await world.finish(orbit.still());
  const handlers = new Map<string, (params: Record<string, string>) => Promise<void>>();
  const ready = Promise.withResolvers<void>();
  registerLinks({ ready: ready.promise, registerObsidianProtocolHandler(action, handler) {
    assert.equal(handlers.has(action), false);
    handlers.set(action, params => handler({ action, ...params }));
  } }, [sample], () => orbit, message => told.push(message));
  const call = (params: Record<string, string>, action = "orbit") => handlers.get(action)!(params);
  const first = call({ open: "sample", vault: book, start: "A" });
  await world.finish(orbit.still());
  assert.equal(opened.length, 0);
  ready.resolve();
  await world.finish(first);
  await world.finish(call({ item: "task:9" }, "sample-old"));
  await world.finish(call({ task: "old" }, "orbit-board"));
  assert.deepEqual(opened, [{ start: "A" }, { item: "task:9" }, { item: "task:old" }]);
  assert.equal(told.length, 0);
  for (const params of [{ open: "guarded" }, { open: "crew" }, { open: "not-a-way" }, { open: "sample", vault: "elsewhere" }, { open: "sample", view: "broken" }, { open: "sample", item: "../outside" }]) await world.finish(call(params));
  await world.finish(orbit.me.call(switchModule, { module: "sample", on: false, for: "device" }, { press: orbit.press() }));
  await world.finish(call({ open: "sample" }));
  await world.finish(call({}, "sample-old"));
  assert.equal(opened.length, 3);
  assert.equal(told.length, 8);
  assert.equal(new Set(told.map(it => JSON.stringify(it))).size, 1);
});

test("an external operation arrives only at the tool in the named vault, without an author or press supplied by the link", { tags: ["host.uri-open"] }, async () => {
  const seen: unknown[] = [], told: string[] = [];
  const door: Outside = { async open() { return assert.fail("A link cannot open the local agent socket"); }, async take(who, request) {
    seen.push([who.way, who.agent, request]);
    return { ok: true, result: null };
  } };
  const tool = contract({ id: "tool", name, points: [outside], gives: [give(outside, { id: "tool.outside-here", feature: "tool.programs", data: {} })] });
  const part: Module = { of: tool, load: async () => ({ default: implement(tool, () => ({ gives: { "tool.outside-here": door } })) }) };
  const world = new World(12), device = new Device(world, [part]);
  const orbit = await world.finish(Orbit.open(device.host(), [part], { ...device.setup(), workspace: { kind: "solo", name: "Book" } }));
  const handlers = new Map<string, (params: Record<string, string>) => Promise<void>>();
  registerLinks({ registerObsidianProtocolHandler(action, handler) { handlers.set(action, params => handler({ action, ...params })); } }, [], () => orbit, msg => told.push(msg[1]));
  const open = (params: Record<string, string>) => world.finish(handlers.get("orbit")!(params));
  const operation = "task.create", input = { title: "Book a room" }, link = { vault: "Book", operation, input: JSON.stringify(input) };
  try {
    for (const extra of [{ vault: "Other" }, { vault: "" }, { press: "true" }, { open: "board" }, { via: "window" }, { seal: "yes" }, { input: "bad" }]) {
      await open({ ...link, ...extra });
    }
    await open({ operation, input: link.input });
    assert.deepEqual(seen, []);
    await open(link);
    assert.deepEqual(seen, [["link", "orbit-link", { operation, input }]]);
    await world.finish(orbit.me.call(switchModule, { module: "tool", for: "person", on: false }, { press: orbit.press() }));
    await open(link);
    assert.equal(seen.length, 1);
    assert.match(told.at(-1)!, /tool/i);
  } finally { await world.finish(orbit.close()); }
});
