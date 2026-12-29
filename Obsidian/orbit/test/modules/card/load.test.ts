import assert from "node:assert/strict";
import { test } from "node:test";
import { getCard, loadCard, fetchCard, setCache, setOnline, refreshCards } from "../../../src/contracts/card.ts";
import { noteMoments, type NoteMoments } from "../../../src/contracts/docmodel.ts";
import { web } from "../../../src/contracts/services.ts";
import { agentEntry, contract, give, implement, offer, Refusal, type Context } from "../../../src/kernel/index.ts";
import { cardModule } from "../../../src/contracts/card.ts";
import { createWeb } from "../../../src/platform/net/channel.ts";
import { Device, World } from "../../kit/world/world.ts";
import { createFakeWeb } from "./fixtures.ts";

const card = { of: cardModule, load: () => import("../../../src/modules/card/index.ts") };
const enc = (s: string) => new TextEncoder().encode(s);
const guide = { url: "https://manual.example/guide", titled: true, path: "Guide.md" };

test("card.get shows saved words while a stale card renews and after refusal or losing the network", { tags: ["card.refresh", "card.offline"] }, async t => {
  const world = new World(), device = new Device(world, [card], "ada");
  const fake = createFakeWeb({ handler: async () => ({ status: 200, headers: { "content-type": "text/html" }, body: enc("<title>Saved</title>") }) });
  device.setup = () => ({ workspace: { kind: "solo", name: "" }, services: [offer(web, fake.service)] });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.me.call(getCard, guide));
  world.now += 8 * 86_400_000;
  const slow = Promise.withResolvers<never>();
  fake.setHandler(() => slow.promise);
  let shown = "";
  const pending = orbit.me.call(getCard, guide).then(({ out }) => { shown = (out.card as { title: string }).title; });
  await world.run(world.now + 50);
  assert.equal(fake.requests.length, 2);
  assert.equal(shown, "Saved");
  slow.reject(new Refusal("blocked-address", "Refused"));
  await world.finish(pending);
  for (const online of [true, false]) {
    fake.setOnline(online);
    const { out } = await world.finish(orbit.me.call(fetchCard, guide));
    assert.equal(out.state, "ok");
    assert.equal((out.card as { title: string }).title, "Saved");
  }
});

test("the phone web door receives one fresh press for one card, X fallback or numbered picture and none otherwise", { tags: ["card.safe-fetch", "card.load-policy", "card.x-fetch", "card.offline"] }, async t => {
  const world = new World(), device = new Device(world, [card], "ada");
  const requests: string[] = [];
  let online = true;
  const channel = createWeb({
    signal: new AbortController().signal, online: () => online, later: world.later.bind(world),
    ports: { async requestUrl({ url }) {
      requests.push(url);
      const host = new URL(url).hostname;
      const reply = host === "publish.x.com" ? JSON.stringify({ html: "<p>Words</p>", author_name: "Tao" })
        : host === "cdn.syndication.twimg.com" ? "{}"
        : '<title>Guide</title><meta property="og:image" content="/cover.png">';
      return { status: 200, headers: { "content-type": url.endsWith(".png") ? "image/png" : host === "manual.example" ? "text/html" : "application/json" }, arrayBuffer: enc(reply).buffer };
    } },
  });
  device.setup = () => ({ workspace: { kind: "solo", name: "" }, services: [offer(web, channel)] });
  const orbit = await device.open();
  t.after(() => device.close());
  const tap = (input: { url: string; path: string; titled: boolean; picture?: number }) =>
    world.finish(orbit.me.call(loadCard, input, { press: orbit.press() }));
  await assert.rejects(world.finish(orbit.me.call(loadCard, guide)), { code: "person-only" });
  assert.equal((await world.finish(orbit.me.call(getCard, guide))).out.state, "press");
  assert.equal(requests.length, 0);
  assert.equal((await tap(guide)).out.state, "ok");
  assert.deepEqual(requests, [guide.url]);
  await assert.rejects(tap({ ...guide, picture: 9 }), { code: "no-picture" });
  await tap({ ...guide, picture: 0 });
  assert.deepEqual(requests, [guide.url, "https://manual.example/cover.png"]);
  const x = { ...guide, url: "https://x.com/tao/status/111" };
  assert.equal((await tap(x)).out.state, "press");
  assert.equal(requests.length, 3);
  assert.equal((await tap(x)).out.state, "ok");
  assert.deepEqual(requests.slice(2).map(url => new URL(url).hostname), ["cdn.syndication.twimg.com", "publish.x.com"]);
  online = false;
  assert.equal((await tap({ ...guide, url: "https://manual.example/other" })).out.state, "offline");
  assert.equal((await tap(guide)).out.state, "ok");
  assert.equal(requests.length, 4);
});

test("only a checked note link may leave through an agent, and private notes, missing links and cache injection stay closed", { tags: ["card.agent", "card.safe-fetch", "card.cache", "card.skip-archive"] }, async t => {
  const world = new World();
  const helper = contract({ id: "agent", name: { en: "Agent", zh: "助手" }, uses: [agentEntry],
    gives: [give(noteMoments, { id: "agent.notes", feature: "card.agent", data: {} })] });
  let context!: Context;
  let note = `[Guide](${guide.url} "card")`;
  const notes: NoteMoments = {
    of: () => note,
    async read({ file }) {
      if (file !== guide.path) throw new Refusal("no-note", "No note");
      return { path: file, text: note, version: "one", headings: [] };
    },
  };
  const host = { of: helper, load: async () => ({ default: implement(helper, c => { context = c; return { gives: { "agent.notes": notes } }; }) }) };
  const fake = createFakeWeb({ handler: async () => ({ status: 200, headers: { "content-type": "text/html" }, body: enc("<title>Guide</title>") }) });
  const device = new Device(world, [card, host], "ada");
  device.setup = () => ({ workspace: { kind: "solo", name: "" }, services: [offer(web, fake.service)] });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("agent").start());
  const run = context.use(agentEntry).open({ from: orbit.me, agent: { id: "robot", session: "first", model: "local" }, bounds: () => ({ yes: true }), signal: context.signal });
  await assert.rejects(world.finish(run.call(setCache, {})), { code: "person-only" });
  await assert.rejects(world.finish(run.call(loadCard, guide)), { code: "person-only" });
  for (const op of [getCard, fetchCard]) {
    for (const input of [{ ...guide, url: guide.url + "?words" }, { url: guide.url, titled: true }, { ...guide, path: "Private/Guide.md" }]) {
      await assert.rejects(world.finish(run.call(op, input)), { code: "not-in-note" });
    }
  }
  assert.equal(fake.requests.length, 0);
  assert.equal((await world.finish(run.call(getCard, guide))).out.state, "ok");
  assert.equal(fake.requests.length, 1);
  note = Array.from({ length: 100 }, (_, i) => `[Guide](${guide.url}/${i} "card")`).join("\n\n");
  const refreshed = await world.finish(orbit.me.call(refreshCards, { path: guide.path }));
  assert.deepEqual(refreshed.out, { cards: 100, renewed: 100, kept: 0, waiting: 0 });
  assert.equal(fake.requests.length, 101);
  await world.finish(orbit.me.call(setOnline, { online: false }));
  assert.equal((await world.finish(orbit.me.call(getCard, { ...guide, url: guide.url + "/new" }))).out.state, "press");
  assert.equal(fake.requests.length, 101);
});
