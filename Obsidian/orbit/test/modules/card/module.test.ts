import { cards } from "./fixtures.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cacheLimit,
  cardCache,
  cardDiagnostics,
  cardModule,
  listCards,
  loadCard,
  deleteCache,
  fetchCard,
  fetchOnline,
  getCard,
  githubSources,
  namedLinks,
  pathExclusions,
  setCache,
  showInArchive,
  statusCard,
  type CardDiagnostic,
  type GitHubCardData,
  type GitHubSource,
  type WebCardData,
} from "../../../src/contracts/card.ts";
import { net as netService, surroundingsChanged, web as webService, type Surroundings } from "../../../src/contracts/services.ts";
import { contract, give, implement, offer, Orbit, Refusal, updateSettings } from "../../../src/kernel/index.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { convertLegacyCache } from "../../../src/modules/card/legacy.ts";
import { createWeb } from "../../../src/platform/net/channel.ts";
import { createSignalBridge } from "../../../src/platform/services/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import * as fixtures from "./fixtures.ts";

const enc = (s: string) => new TextEncoder().encode(s);

test("web service is required for online fetches; absent web or generic net keeps online off, serves kept cards and refuses fetchCard", { tags: ["card.safe-fetch", "card.offline", "card.cache"] }, async t => {
  const life = new AbortController();
  t.after(() => life.abort());
  const fakeNet = createFakeNet({
    signal: life.signal,
    handler: async () => ({ status: 200, headers: { "content-type": "text/html" }, body: enc("<title>From net</title>") }),
  });
  const world = new World();
  const device = new Device(world, cards, "ada");
  const orbit = await world.finish(Orbit.open(device.host(), cards, {
    language: "en",
    workspace: { kind: "solo", name: "" },
    person: "ada",
    services: [offer(netService, fakeNet.service)],
  }));
  await world.finish(orbit.caughtUp());
  t.after(async () => { await world.finish(orbit.close()); });

  const status = await world.finish(orbit.me.call(statusCard, {}));
  assert.equal(status.out.online, false);
  assert.ok(status.out.message && status.out.message.length > 0);

  const missed = await world.finish(orbit.me.call(getCard, { url: "https://example.com/miss", titled: true }));
  assert.equal(missed.out.state, "offline");
  assert.equal(missed.out.message, status.out.message);
  assert.equal(fakeNet.requests.length, 0);

  await assert.rejects(
    () => world.finish(orbit.me.call(fetchCard, { url: "https://example.com/miss", titled: true })),
    err => err instanceof Refusal && err.code === "off",
  );

  const fakeWeb = fixtures.createFakeWeb({
    needsPress: true,
    handler: async req => ({
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: enc(`<head><title>Web ${new URL(req.url).pathname}</title></head>`),
    }),
  });
  const device2 = new Device(world, cards, "ada");
  const orbit2 = await world.finish(Orbit.open(device2.host(), cards, {
    language: "en",
    workspace: { kind: "solo", name: "" },
    person: "ada",
    services: [offer(webService, fakeWeb.service)],
  }));
  await world.finish(orbit2.caughtUp());
  t.after(async () => { await world.finish(orbit2.close()); });

  assert.equal((await world.finish(orbit2.me.call(statusCard, {}))).out.online, false);
  await world.finish(orbit2.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: true } }));
  const autoBlocked = await world.finish(orbit2.me.call(getCard, { url: "https://example.com/phone", titled: true }));
  assert.equal(autoBlocked.out.state, "press");
  assert.equal(fakeWeb.requests.length, 0);

  const unpressed = await world.finish(orbit2.me.call(fetchCard, { url: "https://example.com/phone", titled: true }));
  assert.equal(unpressed.out.state, "press");
  const explicit = await world.finish(orbit2.me.call(loadCard, { url: "https://example.com/phone", titled: true }, { press: orbit2.press() }));
  assert.equal(explicit.out.state, "ok");
  assert.equal(fakeWeb.requests.length, 1);

  const keptAfterPress = await world.finish(orbit2.me.call(getCard, { url: "https://example.com/phone", titled: true }));
  assert.equal(keptAfterPress.out.state, "ok");
  assert.equal(fakeWeb.requests.length, 1);
});

test("archive at any depth and vault exclusions block both listCards and getCard, and exclusions hold even when showInArchive is on", { tags: ["card.skip-archive", "card.link-rule", "card.github-private", "card.diagnostics"] }, async t => {
  const diags: CardDiagnostic[] = [];
  const privSource: GitHubSource = {
    connected: () => true,
    lookup: () => null,
    fetchCard: async () => ({ repo: "acme/private", kind: "issue", number: 5, title: "Internal issue", body: "secret body", state: "open", author: "ada" }),
  };

  const helperContract = contract({
    id: "card-test-helper",
    name: { zh: "测试辅助", en: "Test helper" },
    what: { zh: "提供测试用私有源、排除路径与诊断接收器。", en: "Provides test private GitHub source, path exclusion and diagnostic sink." },
    needs: [cardModule],
    gives: [
      give(githubSources, { id: "card-test-helper.gh", feature: "card.github-private", data: {} }),
      give(cardDiagnostics, { id: "card-test-helper.diag", feature: "card.diagnostics", data: {} }),
      give(pathExclusions, { id: "card-test-helper.ignore", feature: "card.skip-archive", data: {} }),
    ],
  });
  const helperMod = {
    of: helperContract,
    load: async () => ({
      default: implement(helperContract, () => ({
        gives: {
          "card-test-helper.gh": privSource,
          "card-test-helper.diag": (entry: CardDiagnostic) => { diags.push(entry); },
          "card-test-helper.ignore": (path: string) => path.startsWith("Ignored/"),
        },
      })),
    }),
  };

  const fakeWeb = fixtures.createFakeWeb({
    handler: async req => {
      if (req.url === "https://example.com/guide") {
        return {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
          body: enc('<head><title>Guide</title><meta property="og:description" content="Helpful"><meta property="og:image" content="/pic.png"></head>'),
        };
      }
      return { status: 404, headers: {}, body: enc("missing") };
    },
  });

  const world = new World();
  const device = new Device(world, [...cards, helperMod], "ada");
  const orbit = await world.finish(Orbit.open(device.host(), [...cards, helperMod], {
    workspace: { kind: "solo", name: "" },
    person: "ada",
    services: [offer(webService, fakeWeb.service)],
  }));
  t.after(async () => { await world.finish(orbit.close()); });
  const firstIgnored = await world.finish(orbit.me.call(getCard, { path: "Ignored/first.md", url: "https://first.example/only", titled: true }));
  assert.equal(firstIgnored.out.state, "refused");
  assert.equal(fakeWeb.requests.length, 0);
  await world.finish(orbit.caughtUp());
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: true } }));

  for (const path of ["Archive/2025.md", "Project/Archive/report.md", "团队/归档/log.md", "Ignored/report.md", "Private/Notes.md"]) {
    const checked = await world.finish(orbit.me.call(listCards, { text: '[Guide](https://example.com/guide "card")', path }));
    assert.equal(checked.out.skipped, true, path);
    assert.equal(checked.out.links.length, 0, path);
    const loaded = await world.finish(orbit.me.call(getCard, { url: "https://example.com/guide", titled: true, path }));
    assert.equal(loaded.out.state, "refused", path);
    assert.equal(loaded.out.reason, "excluded-note", path);
  }
  assert.equal(fakeWeb.requests.length, 0);

  await world.finish(orbit.me.call(updateSettings, { for: "team", set: { [showInArchive.id]: true } }));
  const archiveShown = await world.finish(orbit.me.call(listCards, { text: '[Guide](https://example.com/guide "card")', path: "Project/Archive/report.md" }));
  assert.equal(archiveShown.out.skipped, false);
  assert.equal(archiveShown.out.links.length, 1);

  const stillIgnoredCheck = await world.finish(orbit.me.call(listCards, { text: '[Guide](https://example.com/guide "card")', path: "Ignored/report.md" }));
  assert.equal(stillIgnoredCheck.out.skipped, true);
  const stillIgnoredGet = await world.finish(orbit.me.call(getCard, { url: "https://example.com/guide", titled: true, path: "Ignored/report.md" }));
  assert.equal(stillIgnoredGet.out.state, "refused");
  assert.equal(stillIgnoredGet.out.reason, "excluded-note");
  assert.equal(fakeWeb.requests.length, 0);

  const first = await world.finish(orbit.me.call(getCard, { url: "https://example.com/guide", titled: true, path: "Notes/today.md" }));
  assert.equal(first.out.state, "ok");
  assert.equal(fakeWeb.requests.length, 1);

  const second = await world.finish(orbit.me.call(getCard, { url: "https://example.com/guide", titled: true, path: "Notes/today.md" }));
  assert.equal(second.out.state, "ok");
  assert.equal(fakeWeb.requests.length, 1);

  const priv = await world.finish(orbit.me.call(getCard, { url: "https://github.com/acme/private/issues/5", titled: true }));
  assert.equal(priv.out.state, "ok");
  assert.equal((priv.out.card as unknown as GitHubCardData).description, "secret body");
  assert.equal([...orbit.me.all(cardCache)].length, 1);
  assert.ok(diags.length >= 2);

  await world.finish(orbit.me.call(updateSettings, { for: "person", set: { [namedLinks.id]: true } }));
  const withNamed = await world.finish(orbit.me.call(listCards, { text: "[Named](https://x.com/a/status/2)", path: "Notes/today.md" }));
  assert.equal(withNamed.out.links.length, 1);
});

test("single cache enforces MRU, limit changes including 0, atomic deleteCache, clear-while-loading and device isolation", { tags: ["card.cache", "card.offline", "card.load-policy"] }, async t => {
  const world = new World();
  let calls = 0;
  const fakeWeb = fixtures.createFakeWeb({
    handler: async req => {
      calls += 1;
      await world.pause(30);
      return {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: enc(`<head><title>Page ${new URL(req.url).pathname} #${calls}</title></head>`),
      };
    },
  });

  const makeDevice = () => {
    const d = new Device(world, cards, "ada");
    d.setup = () => ({ language: "en", workspace: { kind: "solo", name: "" }, services: [offer(webService, fakeWeb.service)] });
    return d;
  };

  const device = makeDevice();
  let orbit = await device.open();
  t.after(async () => { await device.close(); });
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: true } }));

  assert.equal((await world.finish(orbit.me.call(statusCard, {}))).out.cached, 0);
  const wBefore = device.local.count.write;
  const burst = await world.finish(Promise.all(Array.from({ length: 10 }, () => orbit.me.call(getCard, { url: "https://example.com/first", titled: true }))));
  assert.ok(burst.every(r => r.out.state === "ok"));
  assert.equal(calls, 1);
  assert.equal(device.local.count.write - wBefore, 1);

  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [cacheLimit.id]: 2 } }));
  await world.finish(orbit.still());
  const existing = [...orbit.me.all(cardCache)];
  await world.finish(orbit.me.call(deleteCache, {}, { expect: existing.map(r => r.$.revision) }));

  for (const slug of ["a", "b"]) {
    assert.equal((await world.finish(orbit.me.call(getCard, { url: `https://example.com/${slug}`, titled: true }))).out.state, "ok");
  }
  const writesBeforeHit = device.local.count.write;
  const hitA = await world.finish(orbit.me.call(getCard, { url: "https://example.com/a", titled: true }));
  assert.equal(hitA.out.state, "ok");
  assert.equal(device.local.count.write, writesBeforeHit);

  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://example.com/c", titled: true }))).out.state, "ok");
  assert.deepEqual([...orbit.me.all(cardCache)].map(r => r.url).sort(), ["https://example.com/a", "https://example.com/c"]);

  await assert.rejects(
    () => world.finish(orbit.me.call(deleteCache, {})),
    err => err instanceof Refusal && err.code === "unseen",
  );
  assert.equal([...orbit.me.all(cardCache)].length, 2);
  assert.equal((await world.finish(orbit.me.call(statusCard, {}))).out.cached, 2);

  const revs = [...orbit.me.all(cardCache)].map(r => r.$.revision);
  const delayed = orbit.me.call(getCard, { url: "https://example.com/delayed", titled: true });
  await world.run(world.now + 10);
  const clear = orbit.me.call(deleteCache, {}, { expect: revs });
  const [delayedRes, clearRes] = await world.finish(Promise.all([delayed, clear]));
  assert.equal(delayedRes.out.state, "ok");
  assert.equal(clearRes.out.removed, 2);
  assert.equal([...orbit.me.all(cardCache)].length, 0);

  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [cacheLimit.id]: 100 } }));
  await world.finish(orbit.still());
  for (let i = 0; i < 52; i++) {
    assert.equal((await world.finish(orbit.me.call(getCard, { url: `https://example.com/doc${i}`, titled: true }))).out.state, "ok");
  }
  assert.equal([...orbit.me.all(cardCache)].length, 52);

  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [cacheLimit.id]: 50 } }));
  await world.finish(orbit.still());
  assert.equal([...orbit.me.all(cardCache)].length, 50);

  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [cacheLimit.id]: 0 } }));
  await world.finish(orbit.still());
  assert.equal([...orbit.me.all(cardCache)].length, 0);

  await device.close();
  orbit = await device.open();
  assert.equal((await world.finish(orbit.me.call(statusCard, {}))).out.cached, 0);
  assert.equal([...orbit.me.all(cardCache)].length, 0);

  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [cacheLimit.id]: 10 } }));
  await world.finish(orbit.still());
  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://example.com/local-only", titled: true }))).out.state, "ok");

  const other = makeDevice();
  const hub = new Hub(world);
  await world.finish(hub.meet(device, "sync"));
  await world.finish(hub.meet(other, "sync"));
  const otherOrbit = await other.open();
  t.after(async () => { await other.close(); });
  assert.equal((await world.finish(otherOrbit.me.call(statusCard, {}))).out.cached, 0);
  assert.equal(device.disk.names().filter(p => device.disk.peek(p)?.includes("example.com")).length, 0);
});

test("failures and gone are remembered across restarts, failed renewals show kept card with true age, and long URLs use bounded keys", { tags: ["card.load-policy", "card.refresh", "card.web", "card.x-fetch"] }, async t => {
  const world = new World();
  let mode: 200 | 404 | 500 | "never" = 200;
  const seenUrls: string[] = [];
  const fakeWeb = fixtures.createFakeWeb({
    handler: async (req, signal) => {
      seenUrls.push(req.url);
      if (mode === "never") {
        return await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      }
      if (req.url.includes("cdn.syndication.twimg.com")) {
        return { status: 200, headers: { "content-type": "application/json" }, body: enc(JSON.stringify(fixtures.reply)) };
      }
      await world.pause(20);
      return { status: mode, headers: { "content-type": "text/html; charset=utf-8" }, body: enc(`<head><title>Title ${seenUrls.length}</title></head>`) };
    },
  });

  const device = new Device(world, cards, "ada");
  let language: "en" | "zh" = "en";
  device.setup = () => ({ language, workspace: { kind: "solo", name: "" }, services: [offer(webService, fakeWeb.service)] });
  let orbit = await device.open();
  t.after(async () => { await device.close(); });
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: true } }));

  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://example.com/keep", titled: true }))).out.state, "ok");
  world.now += 8 * 86_400_000;
  mode = 500;
  const beforeFail = seenUrls.length;
  const renewFail = await world.finish(orbit.me.call(getCard, { url: "https://example.com/keep", titled: true }));
  assert.equal(renewFail.out.state, "ok");
  assert.equal(renewFail.out.stale, true);
  assert.equal((renewFail.out.card as unknown as WebCardData).title, "Title 1");
  assert.equal(seenUrls.length - beforeFail, 1);

  const afterFail = await world.finish(orbit.me.call(getCard, { url: "https://example.com/keep", titled: true }));
  assert.equal(afterFail.out.state, "ok");
  assert.equal(afterFail.out.stale, true);
  assert.equal(seenUrls.length - beforeFail, 1);

  const errStart = seenUrls.length;
  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://example.com/bad", titled: true }))).out.state, "error");
  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://example.com/bad", titled: true }))).out.state, "error");
  assert.equal(seenUrls.length - errStart, 1);

  await device.close();
  orbit = await device.open();
  mode = 200;
  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://example.com/bad", titled: true }))).out.state, "error");
  assert.equal(seenUrls.length - errStart, 1);

  const forced = await world.finish(orbit.me.call(getCard, { url: "https://example.com/bad", titled: true, force: true }));
  assert.equal(forced.out.state, "ok");

  mode = 404;
  const goneStart = seenUrls.length;
  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://example.com/bad", titled: true, force: true }))).out.state, "gone");
  await device.close();
  orbit = await device.open();
  mode = 200;
  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://example.com/bad", titled: true }))).out.state, "gone");
  assert.equal(seenUrls.length - goneStart, 1);

  const long610 = `https://example.com/${"l".repeat(610)}`;
  const long3900 = `https://example.com/${"m".repeat(3_900)}`;
  const tooLong = `https://example.com/${"z".repeat(4_100)}`;
  const noteText = [
    '[ok](https://example.com/ok "card")',
    "",
    `[long610](${long610} "card")`,
    "",
    `[long3900](${long3900} "card")`,
    "",
    `[tooLong](${tooLong} "card")`,
  ].join("\n");
  const checked = await world.finish(orbit.me.call(listCards, { text: noteText }));
  assert.equal(checked.out.skipped, false);
  assert.deepEqual(checked.out.links.map(l => l.url), ["https://example.com/ok", long610, long3900]);
  assert.ok(checked.out.links.every(l => l.refId.length <= 300));

  const gotLong = await world.finish(orbit.me.call(getCard, { url: long3900, titled: true }));
  assert.equal(gotLong.out.state, "ok");
  assert.ok(gotLong.out.refId && gotLong.out.refId.length <= 300);
  const storedLong = [...orbit.me.all(cardCache)].find(r => r.refId === gotLong.out.refId);
  assert.equal(storedLong?.url, long3900);

  mode = "never";
  const t0 = world.now;
  const timedOut = await world.finish(orbit.me.call(getCard, { url: "https://example.com/never", titled: true }));
  assert.equal(timedOut.out.state, "error");
  assert.ok(world.now - t0 >= 20_000 && world.now - t0 < 21_000);
  assert.equal((await world.finish(orbit.me.call(statusCard, {}))).out.inFlight, 0);

  mode = 200;
  const xEn = await world.finish(orbit.me.call(getCard, { url: "https://x.com/sample/status/1002", titled: false }));
  assert.equal(xEn.out.state, "ok");
  assert.equal(new URL(seenUrls.at(-1)!).searchParams.get("lang"), "en");

  await device.close();
  language = "zh";
  orbit = await device.open();
  const xZh = await world.finish(orbit.me.call(getCard, { url: "https://x.com/sample/status/1002", titled: false, force: true }));
  assert.equal(xZh.out.state, "ok");
  assert.equal(new URL(seenUrls.at(-1)!).searchParams.get("lang"), "zh");

  const now = Math.floor(world.now);
  await world.finish(orbit.me.call(setCache, { put: { refId: "x:99", url: "https://x.com/a/status/99", kind: "x", data: xZh.out.card!, fetched: now, used: now, publicOnly: false, partial: false } }, { press: orbit.press() }));
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: false } }));
  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://x.com/a/status/99", titled: false }))).out.state, "ok");
  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://x.com/a/status/99", titled: false, force: true }))).out.state, "press");
});

test("card requests follow live Orbit language changes via surroundingsChanged and ignore legacy language keys", { tags: ["card.language", "card.x-fetch"] }, async t => {
  const world = new World();
  const seenLangs: string[] = [];
  const fakeWeb = fixtures.createFakeWeb({
    handler: async req => {
      seenLangs.push(new URL(req.url).searchParams.get("lang") ?? "");
      return { status: 200, headers: { "content-type": "application/json" }, body: enc(JSON.stringify(fixtures.reply)) };
    },
  });

  const bridge = createSignalBridge();
  const device = new Device(world, [bridge.module, ...cards], "ada");
  device.setup = () => ({ language: "en", workspace: { kind: "solo", name: "" }, services: [offer(webService, fakeWeb.service)] });
  const orbit = await device.open();
  await world.finish(orbit.part(bridge.module.of.id).start());
  t.after(async () => { await device.close(); });
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: true } }));

  const snap = (language: "zh" | "en"): Surroundings => ({
    language, app: "1.16",
    platform: "mac",
    system: "mac",
    form: "computer",
    macKeys: true,
    dark: false,
    fontSize: 16,
    timeZone: "UTC",
    reducedMotion: false,
    online: true,
    carrier: null,
  });

  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://x.com/sample/status/1002", titled: false }))).out.state, "ok");
  assert.deepEqual(seenLangs, ["en"]);

  bridge.emit(surroundingsChanged, snap("zh"));
  await world.finish(orbit.still());
  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://x.com/sample/status/1002", titled: false, force: true }))).out.state, "ok");
  assert.deepEqual(seenLangs, ["en", "zh"]);

  bridge.emit(surroundingsChanged, snap("en"));
  await world.finish(orbit.still());
  assert.equal((await world.finish(orbit.me.call(getCard, { url: "https://x.com/sample/status/1002", titled: false, force: true }))).out.state, "ok");
  assert.deepEqual(seenLangs, ["en", "zh", "en"]);

  const converted = convertLegacyCache({ ...fixtures.legacyTeamCache, language: "en" });
  assert.equal(converted.entries.length, 4);
});

test("real public web channel reads short head of a 1 MiB page without rejecting and blocks private addresses", { tags: ["card.web", "card.safe-fetch"] }, async t => {
  const world = new World();
  const life = new AbortController();
  t.after(() => life.abort());

  let stoppedEarly = false;
  const head = '<head><title>Large Manual</title><meta property="og:description" content="Short head"></head>';
  const body = `<body>${"A".repeat(1024 * 1024)}</body>`;
  const realWeb = createWeb({
    signal: life.signal,
    online: () => true,
    later: world.later.bind(world),
    ports: {
      lookup: async host => host === "private.example" ? ["127.0.0.1"] : ["93.184.216.34"],
      verify: async () => ({ kind: "public", addresses: ["93.184.216.34"] }),
      proxy: async () => "DIRECT",
      send: async () => ({
        status: 200,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "content-length": String(head.length + body.length),
        },
        out: (async function* () {
          try {
            yield enc(head);
            yield enc(body);
          } finally {
            stoppedEarly = true;
          }
        })(),
      }),
    },
  });

  const device = new Device(world, cards, "ada");
  device.setup = () => ({ language: "en", workspace: { kind: "solo", name: "" }, services: [offer(webService, realWeb)] });
  const orbit = await device.open();
  t.after(async () => { await device.close(); });
  await world.finish(orbit.me.call(updateSettings, { for: "device", set: { [fetchOnline.id]: true } }));

  const ok = await world.finish(orbit.me.call(getCard, { url: "https://example.com/large", titled: true }));
  assert.equal(ok.out.state, "ok");
  assert.equal((ok.out.card as unknown as WebCardData).title, "Large Manual");
  assert.equal((ok.out.card as unknown as WebCardData).description, "Short head");
  assert.equal(stoppedEarly, true);

  const blocked = await world.finish(orbit.me.call(getCard, { url: "https://private.example/secret", titled: true }));
  assert.equal(blocked.out.state, "refused");
  assert.equal(blocked.out.reason, "blocked-address");
});
