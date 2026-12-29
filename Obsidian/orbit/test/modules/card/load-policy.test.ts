import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  cardModule, fetchCard, fetchOnline, getCard, githubSources, loadCard, pathExclusions, refreshCards, setOnline,
  type GitHubSource, type PathExclusion,
} from "../../../src/contracts/card.ts";
import { web } from "../../../src/contracts/services.ts";
import { contract, give, offer, updateSettings, type Module } from "../../../src/kernel/index.ts";
import type { CardDesk } from "../../../src/modules/card/parts.ts";
import { createWeb } from "../../../src/platform/net/channel.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";

const path = "Reading/Tides.md";
const url = "https://tides.example.org/field-notes";
const picture = "https://images.example.org/marsh.png";
const line = (address: string) => `[Tides](${address} "card")\n`;
const link = { path, url, titled: true };

function exclusions(id: string, check: PathExclusion, pause?: () => Promise<void>): Module {
  const point = id + ".paths";
  const of = contract({ id, gives: [give(pathExclusions, { id: point, feature: "card.skip-archive", data: {} })] });
  return { of, load: async () => ({ default: async () => {
    await pause?.();
    return { gives: { [point]: check } };
  } }) };
}

async function reading(t: TestContext, options: {
  phone?: boolean;
  more?: (world: World) => Module[];
  head?: string;
} = {}) {
  const world = new World(72194);
  const sent: string[] = [];
  const reply = (address: string) => {
    sent.push(address);
    const image = address === picture;
    const headers = { "content-type": image ? "image/png" : "text/html" };
    const meta = options.phone ? `<meta property="og:image" content="${picture}">` : "";
    const body = image ? Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10) :
      new TextEncoder().encode(`<head>${options.head ?? ""}<title>Salt marsh</title>${meta}</head>`);
    return { status: 200, headers, arrayBuffer: body.buffer, out: (async function* () { yield body; })() };
  };
  const stop = new AbortController();
  const channel = createWeb({
    signal: stop.signal, online: () => true, later: world.later.bind(world),
    ports: options.phone ? { requestUrl: async input => reply(input.url) } : {
      proxy: async () => "DIRECT", lookup: async () => ["93.184.216.34"], verify: async () => ({ kind: "public", addresses: ["93.184.216.34"] }),
      send: async hop => reply(hop.url.href),
    },
  });
  const cards = { of: cardModule, load: () => import("../../../src/modules/card/index.ts") };
  const device = new Desk(world, undefined, true, [cards, ...(options.more?.(world) ?? [])]);
  device.pages.files.set(path, line(url));
  const setup = device.setup();
  device.setup = () => ({ ...setup, services: [...setup.services!, offer(web, channel)] });
  const orbit = await device.open();
  t.after(async () => { stop.abort(); await device.close(); });
  await world.finish(orbit.me.call(setOnline, { online: true }));
  return { device, world, orbit, sent };
}

test("the first card waits for all exclusions, including a slower second contribution", { tags: ["card.load-policy", "card.skip-archive"] }, async t => {
  const { orbit, world, sent } = await reading(t, { more: clock => [
    exclusions("quick", () => false),
    exclusions("indexing", name => name === path, () => clock.pause(500)),
  ] });
  const first = (await world.finish(orbit.me.call(getCard, link))).out;
  assert.deepEqual(sent, []);
  assert.equal(first.state, "refused");
  const other = (await world.finish(orbit.me.call(getCard, { ...link, path: "Reading/Public.md" }))).out;
  assert.equal(other.state, "ok");
  assert.deepEqual(sent, [url]);
});

test("a connected repository's first issue comes from its delayed source without a public lookup", { tags: ["card.github-private"] }, async t => {
  const issue = "https://github.com/rivers/soundings/issues/49";
  const of = contract({ id: "projects", gives: [give(githubSources, { id: "projects.repo", feature: "card.github-private", data: {} })] });
  const { orbit, world, sent } = await reading(t, { more: clock => [{ of, load: async () => ({ default: async () => {
    await clock.pause(450);
    const hit = { kind: "issue", repo: "rivers/soundings", number: 49, state: "open", title: "Unpublished survey", fetchedAt: clock.now };
    const source: GitHubSource = { connected: () => true, lookup: () => hit, fetchCard: async () => hit };
    return { gives: { "projects.repo": source } };
  } }) }] });
  const first = (await world.finish(orbit.me.call(getCard, { ...link, url: issue }))).out;
  assert.deepEqual(sent, []);
  assert.equal(first.state, "ok");
  assert.match(JSON.stringify(first.card), /Unpublished survey/);
});

test("a note in a nested private folder stays offline even when it is refreshed", { tags: ["card.load-policy", "card.refresh"] }, async t => {
  const { device, orbit, world, sent } = await reading(t);
  const hidden = "Research/私人/Diary.md";
  device.pages.files.set(hidden, line(url));
  const input = { ...link, path: hidden };
  await world.finish(orbit.me.call(getCard, input));
  await world.finish(orbit.me.call(fetchCard, { ...input, force: true }));
  await assert.rejects(world.finish(orbit.me.call(refreshCards, { path: hidden })), { code: "no-note" });
  assert.deepEqual(sent, []);
  await world.finish(orbit.me.call(getCard, link));
  assert.deepEqual(sent, [url]);
});

test("both agent operations require a complete link in the named note, not a prefix of its address", { tags: ["card.agent", "card.load-policy"] }, async t => {
  const { device, world, sent } = await reading(t);
  const address = url + "/spring?station=31";
  device.pages.files.set(path, line(address));
  for (const operation of [getCard, fetchCard]) {
    for (const input of [link, { ...link, url: address + "&station=33" }, { url: address, titled: true }]) {
      await assert.rejects(world.finish(device.agent.call(operation, input)), { code: "not-in-note" });
    }
  }
  assert.deepEqual(sent, []);
  const approved = await world.finish(device.agent.call(getCard, { ...link, url: address }));
  assert.equal(approved.out.state, "ok");
  assert.deepEqual(sent, [address]);
});

test("a link removed in the open editor is no longer available to the agent before saving", { tags: ["card.agent", "card.load-policy"] }, async t => {
  const { device, world, sent } = await reading(t);
  const pane = device.pages.open(path);
  const replacement = url + "-revised";
  pane.type({ from: 0, to: pane.text.length, insert: line(replacement) });
  assert.equal(device.pages.files.get(path), line(url));
  await assert.rejects(world.finish(device.agent.call(fetchCard, link)), { code: "not-in-note" });
  assert.deepEqual(sent, []);
  const current = await world.finish(device.agent.call(fetchCard, { ...link, url: replacement }));
  assert.equal(current.out.state, "ok");
  assert.deepEqual(sent, [replacement]);
});

test("the phone web channel counts a separate press for the preview and its first picture", { tags: ["card.safe-fetch", "card.load-policy"] }, async t => {
  const { orbit, world, sent } = await reading(t, { phone: true });
  const seen = (await world.finish(orbit.me.call(getCard, { ...link, force: true }))).out;
  assert.equal(seen.state, "press");
  await world.finish(orbit.me.call(refreshCards, { path }));
  assert.deepEqual(sent, []);
  const pressed = (await world.finish(orbit.me.call(loadCard, link, { press: orbit.press() }))).out;
  assert.equal(pressed.state, "ok");
  assert.deepEqual(sent, [url]);
  await world.finish(orbit.me.call(loadCard, { ...link, picture: 0 }, { press: orbit.press() }));
  assert.deepEqual(sent, [url, picture]);
});

test("separate short passes over the same card never add up to a rest", { tags: ["card.load-policy"] }, async t => {
  const { orbit, world, sent } = await reading(t);
  const { handlers } = await world.finish(orbit.part("card").start());
  const desk = (handlers as { desk: CardDesk }).desk;
  const ref = desk.ref(url, "card", false, path);
  assert.ok(ref);
  for (let turn = 0; turn < 3; turn++) {
    const leave = desk.rests(ref, path);
    await world.run(world.now + 240);
    leave();
    await world.run(world.now + 80);
  }
  assert.deepEqual(sent, []);
  const leave = desk.rests(ref, path);
  await world.run(world.now + 500);
  leave();
  assert.deepEqual(sent, [url]);
});

test("a long metadata attribute does not stall reading the rest of the page head", { tags: ["card.web", "card.safe-fetch"], timeout: 3000 }, async t => {
  const { orbit, world, sent } = await reading(t, { head: `<meta ${"a".repeat(64 * 1024)}>` });
  const result = (await world.finish(orbit.me.call(getCard, link))).out;
  assert.deepEqual(sent, [url]);
  assert.equal(result.state, "ok");
  assert.match(JSON.stringify(result.card), /Salt marsh/);
});

test("with Fetch link cards online off an uncached card on an opened note contacts no site until allowed", { tags: ["card.load-policy", "card.offline"] }, async t => {
  const { orbit, world, sent } = await reading(t);
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: false } }));
  const miss = (await world.finish(orbit.me.call(getCard, link))).out;
  assert.equal(miss.state, "press");
  assert.deepEqual(sent, [], "cache miss on note open stays local while card.fetch-online is off");
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: true } }));
  const allowed = (await world.finish(orbit.me.call(getCard, link))).out;
  assert.equal(allowed.state, "ok");
  assert.deepEqual(sent, [url]);
});
