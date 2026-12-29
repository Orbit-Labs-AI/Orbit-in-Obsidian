import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cacheLimit,
  cardCache,
  cardDiagnostics,
  cardModule,
  checkLinks,
  deleteCache,
  fetchOnline,
  getCard,
  githubSources,
  namedLinks,
  showInArchive,
  statusCard,
  type CardDiagnostic,
  type GitHubSource,
} from "../../../src/contracts/card.ts";
import { net as netService } from "../../../src/contracts/services.ts";
import { contract, give, implement, offer, Orbit, updateSettings } from "../../../src/kernel/index.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { Device, World } from "../../kit/world/world.ts";

const cardDef = { of: cardModule, load: () => import("../../../src/modules/card/index.ts") };
const enc = (s: string) => new TextEncoder().encode(s);

test("card kernel module checks links, loads and persists public cards, respects offline/archive settings, and never caches private GitHub repos", { tags: ["card.link-rule", "card.cache", "card.offline", "card.skip-archive", "card.github-private", "card.diagnostics", "card.web"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());

  const diags: CardDiagnostic[] = [];
  const privSource: GitHubSource = {
    connected: () => true,
    lookup: () => null,
    fetchCard: async () => ({ repo: "acme/private", kind: "issue", number: 5, title: "Internal issue", state: "open", author: "ada" }),
  };

  const helperContract = contract({
    id: "card-test-helper",
    name: { zh: "测试辅助", en: "Test helper" },
    what: { zh: "提供测试用私有源和诊断接收器。", en: "Provides test private GitHub source and diagnostic sink." },
    needs: [cardModule],
    gives: [
      give(githubSources, { id: "card-test-helper.gh", feature: "card.github-private", data: {} }),
      give(cardDiagnostics, { id: "card-test-helper.diag", feature: "card.diagnostics", data: {} }),
    ],
  });
  const helperMod = {
    of: helperContract,
    load: async () => ({
      default: implement(helperContract, () => ({
        gives: {
          "card-test-helper.gh": privSource,
          "card-test-helper.diag": (entry: CardDiagnostic) => { diags.push(entry); },
        },
      })),
    }),
  };

  const fake = createFakeNet({
    signal: life.signal,
    streams: true,
    handler: async req => {
      if (req.url === "https://example.com/guide") {
        return {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
          body: enc('<head><title>Guide</title><meta property="og:description" content="Helpful"><meta property="og:image" content="/pic.png"><link rel="icon" href="/ico.png"></head><body>body</body>'),
        };
      }
      return { status: 404, headers: {}, body: enc("missing") };
    },
  });

  const world = new World();
  const device = new Device(world, [cardDef, helperMod], "ada");
  const orbit = await world.finish(Orbit.open(device.host(), [cardDef, helperMod], {
    workspace: { kind: "solo", name: "" },
    person: "ada",
    services: [offer(netService, fake.service)],
  }));
  await world.finish(orbit.caughtUp());
  t.after(async () => { await world.finish(orbit.close()); });

  const fenced = ["\`\`\`", "https://x.com/a/status/1", "\`\`\`", "[Named](https://x.com/a/status/2)", "https://x.com/a/status/3"].join("\n");
  const checked = await world.finish(orbit.me.call(checkLinks, { text: fenced, path: "Notes/today.md" }));
  assert.equal(checked.out.skipped, false);
  assert.deepEqual(checked.out.links.map(l => l.url), ["https://x.com/a/status/3"]);

  await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [namedLinks.id]: true } }));
  const withNamed = await world.finish(orbit.me.call(checkLinks, {
    text: "[Named](https://x.com/a/status/2)",
    path: "Notes/today.md",
  }));
  assert.equal(withNamed.out.links.length, 1);

  const skippedArchive = await world.finish(orbit.me.call(checkLinks, {
    text: "https://x.com/a/status/3",
    path: "Archive/2025.md",
  }));
  assert.equal(skippedArchive.out.skipped, true);
  assert.equal(skippedArchive.out.links.length, 0);

  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [showInArchive.id]: true } }));
  const archiveShown = await world.finish(orbit.me.call(checkLinks, {
    text: "https://x.com/a/status/3",
    path: "Archive/2025.md",
  }));
  assert.equal(archiveShown.out.skipped, false);
  assert.equal(archiveShown.out.links.length, 1);

  const loaded = await world.finish(orbit.me.call(getCard, { url: "https://example.com/guide", titled: true }));
  assert.equal(loaded.out.state, "ok");
  assert.equal(fake.requests.length, 1);
  assert.equal([...orbit.me.all(cardCache)].length, 1, "public web card persisted to device cache");

  const status1 = await world.finish(orbit.me.call(statusCard, {}));
  assert.equal(status1.out.cached, 1);
  assert.equal(status1.out.online, true);

  const priv = await world.finish(orbit.me.call(getCard, { url: "https://github.com/acme/private/issues/5", titled: true }));
  assert.equal(priv.out.state, "ok");
  assert.equal([...orbit.me.all(cardCache)].length, 1, "private GitHub repo is never stored in device cache");

  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: false } }));
  const cachedOffline = await world.finish(orbit.me.call(getCard, { url: "https://example.com/guide", titled: true }));
  assert.equal(cachedOffline.out.state, "ok");
  assert.equal(fake.requests.length, 1, "served from device cache while offline");

  const uncachedOffline = await world.finish(orbit.me.call(getCard, { url: "https://example.com/other", titled: true }));
  assert.equal(uncachedOffline.out.state, "offline");
  assert.equal(fake.requests.length, 1);

  const kept = [...orbit.me.all(cardCache)][0]!;
  const cleared = await world.finish(orbit.me.call(deleteCache, {}, { expect: kept.$.revision }));
  assert.equal(cleared.out.removed, 1);
  assert.equal([...orbit.me.all(cardCache)].length, 0);
  assert.ok(diags.length >= 2);
});

test("device cache survives Device close and reopen and enforces cacheLimit eviction", { tags: ["card.cache", "card.offline"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());
  const fake = createFakeNet({
    signal: life.signal,
    streams: true,
    handler: async req => ({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: enc(`<head><title>Page ${new URL(req.url).pathname}</title></head><body>ok</body>`),
    }),
  });

  const world = new World();
  const device = new Device(world, [cardDef], "ada");
  const open = () => world.finish(Orbit.open(device.host(), [cardDef], {
    workspace: { kind: "solo", name: "" },
    person: "ada",
    services: [offer(netService, fake.service)],
  }));

  const orbit1 = await open();
  await world.finish(orbit1.caughtUp());
  await world.finish(orbit1.me.call(updateSettings, { for: "device", set: { [cacheLimit.id]: 2 } }));

  for (const n of [1, 2, 3]) {
    await world.finish(world.pause(1_000));
    const res = await world.finish(orbit1.me.call(getCard, { url: `https://example.com/p${n}`, titled: true }));
    assert.equal(res.out.state, "ok");
  }
  assert.equal(fake.requests.length, 3);
  const keptBefore = [...orbit1.me.all(cardCache)].map(r => r.refId).sort();
  assert.deepEqual(keptBefore, ["web:https://example.com/p2", "web:https://example.com/p3"]);
  await world.finish(orbit1.close());

  const orbit2 = await open();
  await world.finish(orbit2.caughtUp());
  t.after(async () => { await world.finish(orbit2.close()); });
  await world.finish(orbit2.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: false } }));

  const p2 = await world.finish(orbit2.me.call(getCard, { url: "https://example.com/p2", titled: true }));
  const p3 = await world.finish(orbit2.me.call(getCard, { url: "https://example.com/p3", titled: true }));
  const p1 = await world.finish(orbit2.me.call(getCard, { url: "https://example.com/p1", titled: true }));
  assert.equal(p2.out.state, "ok");
  assert.equal(p3.out.state, "ok");
  assert.equal(p1.out.state, "offline", "oldest evicted entry is gone after reopen");
  assert.equal(fake.requests.length, 3, "reopened cached entries serve offline without network calls");
});
