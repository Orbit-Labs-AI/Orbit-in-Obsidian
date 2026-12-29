import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { fetchCard, getCard, loadCard, namedLinks, updateCard } from "../../../src/contracts/card.ts";
import { getBlocks, patchNote } from "../../../src/contracts/docmodel.ts";
import { web } from "../../../src/contracts/services.ts";
import { offer, updateSettings, type Of } from "../../../src/kernel/index.ts";
import { createWeb } from "../../../src/platform/net/channel.ts";
import { World } from "../../kit/world/world.ts";
import { Desk, deskWithRuns, onEngine, registered } from "../docmodel/desk.ts";
import { cards } from "./fixtures.ts";

const path = "Reading/Port.md";
const url = "https://harbour.example.org/sailing?trip=31";
const line = '[路线 🚢|360](' + url + ' "card")';
const card = cards.find(mod => mod.of.id === "card")!;
type Input = Of<typeof updateCard.input>;

async function reading(t: TestContext, raw: string) {
  const { one, bounded } = await deskWithRuns({ [path]: raw }, [card]);
  const engine = onEngine(one);
  t.after(async () => { await one.close(); engine.host.dispose(); });
  await one.world.finish(one.orbit.part("card").start());
  const change = (input: Input) => one.finish(one.agent.call(updateCard, input));
  return { one, bounded, change, ...engine };
}

test("Widening the second copy preserves the other copy, a draft, quote marks, spaces and mixed endings through editor undo", { tags: ["card.agent", "card.width"] }, async t => {
  const quoted = "> - " + line + "  ";
  const raw = "\uFEFF# 轮渡\r\n\r\n" + line + "\n\n> [!note]\r\n" + quoted + "\r\n\r\nEnd";
  const { change, host, open, one } = await reading(t, raw);
  const pane = open(path, "editor");
  pane.type(" draft", pane.text.length);
  const out = await change({ path, line: 6, url, width: 610 });
  assert.equal(out.line, 6);
  const widened = raw.replace(quoted, quoted.replace("|360", "|610")) + " draft";
  assert.equal(host.readRaw(path), widened);
  assert.equal(pane.text, widened.slice(1).replaceAll("\r\n", "\n"));
  assert.ok(pane.undo());
  await one.world.finish(host.save(path));
  assert.equal(host.readRaw(path), raw + " draft");
});

test("Only the one live match counts after a move past a long page, a quotation with code and a comment", { tags: ["card.agent", "card.link-rule"] }, async t => {
  const before = "\uFEFF# Sailing\r\n\r\n" + "📘 entry ".repeat(16000) + "\n\n> ~~~md\n> " + line + "\n> ~~~\n\n%%\n" + line + "\n%%\n\n";
  const raw = before + line + "\r\n";
  const { change, host } = await reading(t, raw);
  const out = await change({ path, line: 2, url, width: 512 });
  assert.equal(out.line, before.split("\n").length);
  assert.equal(host.readRaw(path), before + line.replace("|360", "|512") + "\r\n");
});

test("A pull between choosing and writing that leaves two matches elsewhere can never select one by accident", { tags: ["card.agent", "card.respect-rules"] }, async t => {
  const raw = "Header\r\n\r\n" + line + "\r\n";
  const pulled = "Header\r\n\r\nMoved by Sam\r\n\r\n" + line + "\r\n\r\n" + line + "\r\n";
  const { change, host, beforeFile } = await reading(t, raw);
  beforeFile(() => host.files.set(path, pulled));
  await assert.rejects(change({ path, line: 3, url, as: "link" }));
  assert.equal(host.readRaw(path), pulled);
  await assert.rejects(change({ path, line: 3, url, as: "link" }), { code: "moved" });
  assert.equal(host.readRaw(path), pulled);
});

test("The title just typed in a second pane wins over a stale switch, and a resize keeps that title", { tags: ["card.agent", "card.width"] }, async t => {
  const address = "https://x.com/ships/status/120311";
  const original = line.replace(url, address);
  const { change, open, one, host } = await reading(t, original + "\r\n");
  await one.world.finish(one.orbit.me.call(updateSettings, { for: "person", set: { [namedLinks.id]: true } }));
  open(path, "first");
  const second = open(path, "second");
  const start = original.indexOf('"card"');
  const title = "'A writer’s note'";
  second.type(title, start, start + 6);
  await assert.rejects(change({ path, line: 1, url: address, as: "link" }), { code: "titled" });
  const titled = original.replace('"card"', title);
  assert.equal(second.text, titled + "\n");
  await change({ path, line: 1, url: address, width: 570 });
  assert.equal(host.readRaw(path), titled.replace("|360", "|570") + "\r\n");
});

test("A shared agent loses the right to resize if the note becomes private while the disk write waits", { tags: ["card.agent", "card.respect-rules"] }, async t => {
  const { one, host, beforeFile, bounded } = await reading(t, line);
  const { file, hide } = await registered(one, path);
  const { speaker } = bounded("deck", () => true, { at: "comment:shared" });
  const resize = (note: string) => one.world.finish(speaker.call(updateCard, { path: note, line: 1, url, width: 540 }));
  let reached = false;
  beforeFile(() => { reached = true; hide(); });
  await assert.rejects(resize(path));
  assert.ok(reached);
  assert.equal(host.readRaw(path), line);
  await assert.rejects(resize(file), { code: "no-note" });
  assert.equal(host.readRaw(path), line);
});

test("A width-only grant permits exactly that change and cannot be reused to switch the link", { tags: ["card.agent", "card.respect-rules"] }, async t => {
  const { one, host, bounded } = await reading(t, line);
  const width = { path, line: 1, url, width: 415 };
  const toggle = { path, line: 1, url, as: "link" as const };
  const { speaker } = bounded("size", ({ operation, input }) => {
    if (operation === getBlocks || operation === patchNote) return (input as { file?: string } | undefined)?.file === path;
    const edit = input as Input | undefined;
    return operation === updateCard && edit?.path === path && edit.line === 1 && edit.url === url && edit.width === 415 && !edit.as;
  });
  assert.ok(speaker.may(updateCard, width).yes);
  assert.ok(!speaker.may(updateCard, toggle).yes);
  await assert.rejects(one.world.finish(speaker.call(updateCard, toggle)), { code: "not-allowed" });
  await one.world.finish(speaker.call(updateCard, width));
  assert.equal(host.readRaw(path), line.replace("|360", "|415"));
});

test("Clearing the width keeps a literal pipe and digits, the address in angle brackets and a hard break", { tags: ["card.width", "card.agent"] }, async t => {
  const address = "https://harbour.example.org/stop(2)";
  const raw = "\uFEFF[Log\\|2025|450](<" + address + "> 'card')  \r\nNext stop\n";
  const { change, host } = await reading(t, raw);
  const out = await change({ path, line: 1, url: address, width: null });
  assert.equal(out.width, null);
  assert.equal(host.readRaw(path), raw.replace("|450", ""));
  await change({ path, line: 1, url: address, width: 450 });
  assert.equal(host.readRaw(path), raw);
});

test("On a phone neither resizing nor an agent's different query loads a card; a tap loads the written address once", { tags: ["card.agent", "card.load-policy", "card.width"] }, async t => {
  const world = new World(34927);
  const one = new Desk(world, undefined, true, [card]);
  const stop = new AbortController();
  const sent: string[] = [];
  const channel = createWeb({
    signal: stop.signal, online: () => true, later: world.later.bind(world),
    ports: { requestUrl: async request => {
      sent.push(request.url);
      const body = new TextEncoder().encode("<title>Ferry times</title>");
      return { status: 200, headers: { "content-type": "text/html" }, arrayBuffer: body.buffer };
    } },
  });
  const base = one.setup();
  one.setup = () => ({ ...base, services: [...base.services!, offer(web, channel)] });
  one.pages.files.set(path, line);
  const orbit = await one.open();
  t.after(async () => { stop.abort(); await one.close(); });
  const seen = { path, url, titled: true };
  await world.finish(orbit.me.call(updateCard, { path, url, line: 1, width: 600 }));
  await assert.rejects(world.finish(one.agent.call(fetchCard, { ...seen, url: url + "1" })), { code: "not-in-note" });
  assert.equal((await world.finish(orbit.me.call(getCard, seen))).out.state, "press");
  assert.deepEqual(sent, []);
  await world.finish(orbit.me.call(loadCard, seen, { press: orbit.press() }));
  assert.deepEqual(sent, [url]);
});
