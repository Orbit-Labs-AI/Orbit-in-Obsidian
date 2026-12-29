import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cardCache,
  cardModule,
  fetchOnline,
  getCard,
  setCache,
  statusCard,
  type GitHubCardData,
  type WebCardData,
  type XCardData,
} from "../../../src/contracts/card.ts";
import { oldDevice } from "../../../src/contracts/transfer.ts";
import { Orbit, offer, updateSettings } from "../../../src/kernel/index.ts";
import { convertLegacyCache, convertLegacyCaches } from "../../../src/modules/card/legacy.ts";
import { resolveCard } from "../../../src/modules/card/sources.ts";
import { Device, World } from "../../kit/world/world.ts";
import * as fixtures from "./fixtures.ts";

const cardDef = { of: cardModule, load: () => import("../../../src/modules/card/index.ts") };

test("a cache receipt covers one durable device collection and cannot be reused for another change", { tags: ["card.cache"] }, async t => {
  const world = new World();
  const device = new Device(world, [cardDef], "ada");
  const open = () => world.finish(Orbit.open(device.host(), [cardDef], { workspace: { kind: "solo", name: "" }, person: "ada" }));
  const orbit = await open();
  const entry = convertLegacyCache(fixtures.legacyTeamCache).entries[0]!;
  const put = entry as never;
  const fail = { refId: entry.refId, state: "gone" as const, at: 10, count: 1 };
  const call = (input: { put?: never; fail?: typeof fail }, key: string) =>
    world.finish(orbit.me.call(setCache, input, { press: orbit.press(), key }));
  await assert.rejects(call({ put, fail }, "mixed"), { code: "invalid" });
  assert.equal([...orbit.me.all(cardCache)].length, 0);
  await call({ put }, "once");
  await assert.rejects(call({ fail }, "once"));
  await world.finish(orbit.close());
  const reopened = await open();
  t.after(async () => { await world.finish(reopened.close()); });
  await world.finish(reopened.me.call(statusCard, {}));
  assert.equal([...reopened.me.all(cardCache)][0]?.refId, entry.refId);
});

for (const edition of ["team", "personal"] as const) test(`card.take-over reads the ${edition} cache once, never overwrites a newer card, and imports no private repository`, { tags: ["card.cache", "card.offline"] }, async t => {
  const world = new World();
  const device = new Device(world, [cardDef], "ada");
  const saved = edition === "team" ? fixtures.legacyTeamCache : fixtures.legacyPersonalCache;
  const orbit = await world.finish(Orbit.open(device.host(), [cardDef], {
    workspace: { kind: "solo", name: "" }, person: "ada",
    services: [offer(oldDevice, {
      edition, login: null, ids: [], entries: () => ({}), list: async () => [],
      async file(plugin, path) {
        assert.equal(plugin + "/" + path, "orbit-tweet-card/cache.json");
        return JSON.stringify(saved);
      },
    })],
  }));
  t.after(async () => { await world.finish(orbit.close()); });
  const take = () => world.finish(orbit.me.call(cardModule.operations.takeOver, {}, { press: orbit.press() }));
  assert.equal((await take()).out.taken, convertLegacyCache(saved).entries.length);
  assert.equal((await take()).out.taken, 0);
  const kept = [...orbit.me.all(cardCache)];
  assert.ok(!kept.some(row => row.url.toLowerCase().includes("secret/private")));
  const web = kept.find(row => row.url === "https://example.com/doc")!;
  assert.ok(web);
  if (edition === "team") assert.equal((web.heights as Record<string, number>)["480"], 180);
  const doc = await world.finish(orbit.me.call(getCard, { url: web.url, titled: true }));
  assert.equal(doc.out.state, "ok");
});

test("Team v3 legacy cache converts web, X, public GitHub entries and heights while dropping unverified GitHub entries", { tags: ["card.cache", "card.github", "card.web", "card.x-post"] }, () => {
  const res = convertLegacyCache(fixtures.legacyTeamCache);
  const byId = new Map(res.entries.map(e => [e.refId, e]));
  const docRef = resolveCard("https://example.com/doc", true)!;

  assert.equal(res.entries.length, 4);
  assert.equal(byId.has("github:issue:secret/private#9"), false);

  const web = byId.get(docRef.id);
  assert.ok(web);
  assert.equal(web.url, "https://example.com/doc");
  assert.equal(web.fetched, 1707800000000);
  assert.equal(web.used, 1707800001000);
  assert.equal((web.data as WebCardData).kind, "web");
  assert.equal((web.data as WebCardData).title, "旧资料");
  assert.equal((web.data as WebCardData).description, "Keep me");

  const x = byId.get("x:12345");
  assert.ok(x);
  const xd = x.data as XCardData;
  assert.equal(xd.kind, "x");
  assert.equal(xd.site, "X");
  assert.equal(xd.title, "Ada A");
  assert.equal(xd.description, "post text");
  assert.equal(xd.picture, "https://pbs.twimg.com/1.jpg");
  assert.equal(xd.author, "@Ada");
  assert.equal(xd.date, "2024-02-12");
  assert.equal(xd.replies, 7);
  assert.equal(xd.likes, 14);
  assert.ok(xd.quote && "kind" in xd.quote);
  assert.equal(xd.quote.author, "@Sam");

  const issue = byId.get("github:issue:book/test#7");
  assert.ok(issue);
  assert.equal(issue.publicOnly, true);
  const idata = issue.data as GitHubCardData;
  assert.equal(idata.kind, "github");
  assert.equal(idata.itemKind, "issue");
  assert.equal(idata.repo, "Book/Test");
  assert.equal(idata.number, 7);
  assert.equal(idata.title, "Late");
  assert.equal(idata.date, "2024-02-13");

  const repo = byId.get("github:repo:book/test");
  assert.ok(repo);
  const rdata = repo.data as GitHubCardData;
  assert.equal(rdata.kind, "github");
  assert.equal(rdata.itemKind, "repo");
  assert.equal(rdata.description, "A project");
  assert.equal(rdata.stars, 21);
  assert.equal(rdata.language, "Java");

  assert.equal(res.heights.get("x:12345:480"), 244);
  assert.equal(res.heights.get(`${docRef.id}:480`), 180);
});

test("Personal schema 1 legacy cache converts URL keys, image, poster, text and media arrays while omitting unknown-public GitHub entries", { tags: ["card.cache", "card.web", "card.x-post"] }, () => {
  const res = convertLegacyCache(fixtures.legacyPersonalCache);
  const byId = new Map(res.entries.map(e => [e.refId, e]));
  const docRef = resolveCard("https://example.com/doc", true)!;

  assert.equal(res.entries.length, 2);
  assert.equal(byId.has("github:repo:book/test"), false);
  assert.equal(byId.has("github:issue:book/test#7"), false);

  const web = byId.get(docRef.id);
  assert.ok(web);
  assert.equal(web.fetched, 1707800000000);
  const wd = web.data as WebCardData;
  assert.equal(wd.kind, "web");
  assert.equal(wd.title, "旧资料");
  assert.equal(wd.description, "Keep me");
  assert.equal(wd.picture, "https://example.com/p.png");

  const x = byId.get("x:12345");
  assert.ok(x);
  assert.equal(x.fetched, 1707800002000);
  const xd = x.data as XCardData & Record<string, unknown>;
  assert.equal(xd.kind, "x");
  assert.equal(xd.user.name, "Ada A");
  assert.equal(xd.user.handle, "Ada");
  assert.equal(xd.segments[0]?.text, "post text");
  assert.equal(xd.media[0]?.kind, "photo");
  assert.equal(xd.media[0]?.src, "https://pbs.twimg.com/1.jpg");
  assert.equal("poster" in xd, false);
  assert.equal("text" in xd, false);

  const withPublicGitHub = convertLegacyCache({
    schema: 1,
    entries: [[
      "https://github.com/Book/Test/issues/7",
      {
        public: true,
        fetched: 1707800003000,
        card: {
          kind: "github",
          repo: "Book/Test",
          itemKind: "issue",
          number: 7,
          url: "https://github.com/Book/Test/issues/7",
          title: "Late",
          description: "deadline",
          state: "open",
          handle: "Author",
          updatedAt: "2024-02-13",
        },
      },
    ]],
  });
  assert.equal(withPublicGitHub.entries.length, 1);
  const gd = withPublicGitHub.entries[0]!.data as GitHubCardData;
  assert.equal(gd.kind, "github");
  assert.equal(gd.itemKind, "issue");
  assert.equal(gd.description, "deadline");
  assert.equal(gd.author, "Author");
  assert.equal(gd.date, "2024-02-13");
});

test("merging Team and Personal legacy caches keeps newer or richer entries, ignores malformed input, and persists for offline reads after reopen", { tags: ["card.cache", "card.offline"] }, async t => {
  const merged = convertLegacyCaches([null, "bad", { v: 2 }, fixtures.legacyTeamCache, fixtures.legacyPersonalCache]);
  const docRef = resolveCard("https://example.com/doc", true)!;
  const byId = new Map(merged.entries.map(e => [e.refId, e]));

  assert.equal(merged.entries.length, 4);
  assert.equal((byId.get(docRef.id)!.data as WebCardData).picture, "https://example.com/p.png");
  assert.equal(byId.get("x:12345")!.fetched, 1707800002000);
  assert.equal(merged.heights.get(`${docRef.id}:480`), 180);

  const world = new World();
  const device = new Device(world, [cardDef], "ada");
  const open = () => world.finish(Orbit.open(device.host(), [cardDef], {
    workspace: { kind: "solo", name: "" },
    person: "ada",
    services: [],
  }));

  const o1 = await open();
  await world.finish(o1.caughtUp());
  for (const entry of merged.entries) {
    await world.finish(o1.me.call(setCache, { put: entry as never }, { press: o1.press() }));
  }
  assert.equal([...o1.me.all(cardCache)].length, 4);
  await world.finish(o1.close());

  const o2 = await open();
  await world.finish(o2.caughtUp());
  t.after(async () => { await world.finish(o2.close()); });
  await world.finish(o2.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: false } }));

  const doc = await world.finish(o2.me.call(getCard, { url: "https://example.com/doc", titled: true }));
  assert.equal(doc.out.state, "ok");
  assert.equal(doc.out.stale, true);
  assert.equal((doc.out.card as unknown as WebCardData).title, "旧资料");
  assert.equal((doc.out.card as unknown as WebCardData).picture, "https://example.com/p.png");

  const x = await world.finish(o2.me.call(getCard, { url: "https://x.com/Ada/status/12345", titled: false }));
  assert.equal(x.out.state, "ok");
  assert.equal(x.out.stale, true);
  assert.equal((x.out.card as unknown as XCardData).user.handle, "Ada");

  const gh = await world.finish(o2.me.call(getCard, { url: "https://github.com/Book/Test/issues/7", titled: true }));
  assert.equal(gh.out.state, "ok");
  assert.equal((gh.out.card as unknown as GitHubCardData).itemKind, "issue");

  const priv = await world.finish(o2.me.call(getCard, { url: "https://github.com/Secret/Private/issues/9", titled: true }));
  assert.equal(priv.out.state, "offline");
});
