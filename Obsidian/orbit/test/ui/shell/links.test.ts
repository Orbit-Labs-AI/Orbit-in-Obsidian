import assert from "node:assert/strict";
import { test } from "node:test";
import { boardLink } from "../../../src/contracts/board.ts";
import { itemLink } from "../../../src/contracts/detail.ts";
import { contract, flag, implement, json, maybe, operation, Orbit, shape, switchModule, text, way, type Module } from "../../../src/kernel/index.ts";
import { linkAddress, readLink, registerLinks } from "../../../src/ui/shell/links.ts";
import { Device, World } from "../../kit/world/world.ts";

const name = { zh: "打开", en: "Open" };
const spec = { id: "sample.open", feature: "sample.open", name, what: name, agent: "never", says: () => "Act" } as const;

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
  assert.deepEqual(read({ review: "Notes/A.md" }, "team"), { note: "Notes/A.md" });
  assert.deepEqual(read({ panel: "tasks", member: "amy" }, "team"), { open: "board", view: JSON.stringify({ filters: { concerns: ["amy"] } }) });
  assert.deepEqual(read({ tab: "tasks" }, "solo"), { open: "board" });
  assert.deepEqual(read({}, "solo"), { open: "board" });
  assert.deepEqual(read({ member: "amy" }, "solo"), { open: "board" });
  assert.deepEqual(read({ panel: "mentions" }, "team"), { open: "inbox" });
  assert.equal(read({ panel: "unknown" }, "team"), null);
  assert.equal(read({ task: "a", choice: "b" }, "solo"), null);
});

const book = "My vault & 书";

test("the board and an item use the same shell address, with different checked inputs", () => {
  const board = { start: "all", view: { layout: "columns" } } as const, item = { item: "task:abc", at: "comments" } as const;
  const address = linkAddress(boardLink, board, book);
  assert.equal(new URL(address).searchParams.get("open"), "board");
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
  assert.equal(new URL(address).searchParams.get("vault"), book);
  assert.deepEqual(readLink(link, address), input);
  const search = "a".repeat(8000 - JSON.stringify({ search: "" }).length);
  assert.equal(readLink(link, linkAddress(link, { view: { search } }, book))?.view?.search.length, search.length);
  assert.throws(() => linkAddress(link, { view: { search: search + "b" } }, book));
  assert.throws(() => linkAddress(link, { item: "../outside.md" }, book));
  assert.throws(() => linkAddress(link, {}, ""));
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

test("one handler waits for startup, checks the live module, accepts its old address, and says just one neutral sentence", async () => {
  const opened: unknown[] = [], told: unknown[] = [];
  const of: Module = { of: sample, load: async () => ({ default: implement(sample, () => ({ operations: { open(input) { opened.push(input); }, guarded() { opened.push("needs a press"); } } })) }) };
  const world = new World(2), device = new Device(world, [of]);
  const orbit = await world.finish(Orbit.open(device.host(), [of], { ...device.setup(), workspace: { kind: "solo", name: book } }));
  await world.finish(orbit.still());
  const handlers = new Map<string, (params: Record<string, string>) => Promise<void>>();
  const ready = Promise.withResolvers<void>();
  const app = {
    vault: { getFileByPath(path: string) { return path === "Notes/A.md" ? { extension: "md", path } : null; } },
    workspace: { getLeaf: () => ({ openFile(file: { path: string }) { opened.push(file.path); } }) },
  };
  registerLinks({ ready: ready.promise, app: app as never, registerObsidianProtocolHandler(action, handler) {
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
  await world.finish(call({ review: "Notes/A.md" }, "orbit-board"));
  assert.deepEqual(opened, [{ start: "A" }, { item: "task:9" }, { item: "task:old" }, "Notes/A.md"]);
  assert.equal(told.length, 0);
  for (const review of ["Notes/missing.md", "../outside.md"]) await world.finish(call({ review }, "orbit-board"));
  for (const params of [{ open: "guarded" }, { open: "crew" }, { open: "not-a-way" }, { open: "sample", vault: "elsewhere" }, { open: "sample", view: "broken" }, { open: "sample", item: "../outside" }]) await world.finish(call(params));
  await world.finish(orbit.me.call(switchModule, { module: "sample", on: false, for: "device" }, { press: orbit.press() }));
  await world.finish(call({ open: "sample" }));
  await world.finish(call({}, "sample-old"));
  assert.equal(opened.length, 4);
  assert.equal(told.length, 10);
  assert.equal(new Set(told.map(it => JSON.stringify(it))).size, 1);
});
