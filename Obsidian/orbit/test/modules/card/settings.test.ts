import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  align,
  cardCache,
  cardModule,
  cardWidth,
  colorScheme,
  dateFormat,
  deleteCache,
  density,
  fetchOnline,
  invertOffline,
  keptPart,
  lookDialog,
  mediaHeight,
  readShowIn,
  setCache,
  showIn,
  showInArchive,
  statusCard,
  xCommunityNotes,
  xCounts,
  xCoverSensitive,
  xMedia,
  xPlayHere,
  xPreviews,
  xQuotes,
  xReplyTo,
} from "../../../src/contracts/card.ts";
import { config, settingRows, settingsTab, type SettingsTab } from "../../../src/contracts/config.ts";
import {
  offer,
  Orbit,
  Refusal,
  settingsParts,
  updateSettings,
  type Line,
  type Module,
  type Press,
} from "../../../src/kernel/index.ts";
import { settingsStay } from "../../../src/modules/config/stay.ts";
import { cardLook, lookSettings } from "../../../src/modules/card/look.ts";
import { screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";

import { cards } from "./fixtures.ts";
const configDef: Module = { of: config, load: () => import("../../../src/modules/config/main.ts") };

const registerPath = path.resolve(import.meta.dirname, "../../../scripts/settings/register.jsonl");

test("T4 takeover converters invertOffline and readShowIn handle all legacy pairs and H6 fresh-vault default", { tags: ["card.offline", "card.show", "card.look"] }, () => {
  assert.equal(fetchOnline.normal, false);

  assert.equal(invertOffline(null), true);
  assert.equal(invertOffline(false), true);
  assert.equal(invertOffline("false"), true);
  assert.equal(invertOffline(true), false);
  assert.equal(invertOffline("true"), false);
  assert.equal(invertOffline("1"), false);
  assert.equal(invertOffline("0"), undefined);
  assert.equal(invertOffline(42), undefined);

  assert.equal(readShowIn(true, true), "both");
  assert.equal(readShowIn(false, true), "reading");
  assert.equal(readShowIn(true, false), "preview");
  assert.equal(readShowIn(false, false), "off");
  assert.equal(readShowIn(false, undefined), "reading");
  assert.equal(readShowIn(undefined, false), "preview");
  assert.equal(readShowIn(undefined, undefined), undefined);
  assert.equal(readShowIn(null, null), undefined);
});

test("all 21 declared card settings match scripts/settings/register.jsonl verbatim", { tags: ["card.look", "card.x-post", "card.x-article"] }, () => {
  const rows = fs.readFileSync(registerPath, "utf8")
    .trim().split(/\r?\n/).map(line => JSON.parse(line) as Record<string, any>)
    .filter(row => String(row.id).startsWith("card."));
  assert.equal(rows.length, 21);
  assert.equal(cardModule.settings!.length, 21);

  const byId = new Map(rows.map(row => [row.id, row]));
  for (const s of cardModule.settings!) {
    const row = byId.get(s.id);
    assert.ok(row, `missing register row for ${s.id}`);
    assert.equal(row.feature, s.feature, s.id);
    assert.equal(row.for, s.for, s.id);
    assert.equal(row.level, s.level, s.id);
    assert.equal(row.agent, s.agent, s.id);
    assert.deepEqual(row.normal, s.normal, s.id);
    assert.equal(`${row.page}/${row.group}`, s.at, s.id);
    assert.deepEqual(row.name, s.name, s.id);
    assert.deepEqual(row.what, s.what, s.id);
    assert.deepEqual(row.says, s.says, s.id);
  }
});

test("card.kept reports live count, clears with saw-time revisions, rejects stale clears, opens card.look, and carries privacy sentences", { tags: ["card.cache", "card.look"] }, async t => {
  const world = new World();
  const device = new Device(world, cards, "ada");
  device.setup = () => ({ language: "en", workspace: { kind: "solo", name: "" } });
  const orbit = await device.open();
  await world.finish(orbit.caughtUp());
  t.after(async () => { await device.close(); });

  const end = new AbortController();
  t.after(() => end.abort());
  const rawStay = orbit.stay(orbit.me, end.signal);
  const opened: string[] = [];
  const sStay = settingsStay(rawStay, {
    device: { form: "computer", carrier: null },
    pressed: () => orbit.press(),
    open: async what => { opened.push(what.id); },
    note: () => null,
  });

  let lines: readonly Line[] = [];
  let loadedPart: ((stay: typeof rawStay, show: (next: readonly Line[]) => void) => (() => void) | void) | undefined;
  rawStay.items(settingsParts, items => {
    if (end.signal.aborted || loadedPart) return;
    const part = items.find(item => item.id === keptPart.id);
    if (!part) return;
    void part.load().then(fn => {
      if (end.signal.aborted) return;
      loadedPart = fn;
      fn(rawStay, next => { lines = next; });
    }, () => {});
  });
  await world.finish(orbit.still());
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(loadedPart);

  const countLine = () => lines.find(l => l.id === "card.kept.count");
  const privacyLine = () => lines.find(l => l.id === "card.kept.privacy");

  assert.equal(countLine()?.kind, "item");
  assert.equal((countLine() as Extract<Line, { kind: "item" }>).beside?.en, "No cards kept");
  assert.equal((countLine() as Extract<Line, { kind: "item" }>).acts?.length, 1);

  const openAct = (countLine() as Extract<Line, { kind: "item" }>).acts![0]!;
  assert.ok("opens" in openAct && openAct.opens === lookDialog);
  await sStay.invoke!(openAct as unknown as Press);
  assert.deepEqual(opened, [lookDialog.id]);

  const privacy = privacyLine() as Extract<Line, { kind: "says" }>;
  assert.match(privacy.says.en, /Cloudflare/);
  assert.match(privacy.says.en, /AliDNS/);
  assert.match(privacy.says.zh, /Cloudflare/);
  assert.match(privacy.says.zh, /阿里公共 DNS/);

  const now = Math.floor(world.now);
  await world.finish(orbit.me.call(setCache, {
    put: { refId: "web:1", url: "https://example.com/1", kind: "web", data: { kind: "web", v: 1, url: "https://example.com/1", site: "Example", title: "One", description: "", picture: "", icon: "", author: "", date: "" }, fetched: now, used: now, publicOnly: true, partial: false },
  }, { press: orbit.press() }));
  await world.finish(orbit.me.call(setCache, {
    put: { refId: "web:2", url: "https://example.com/2", kind: "web", data: { kind: "web", v: 1, url: "https://example.com/2", site: "Example", title: "Two", description: "", picture: "", icon: "", author: "", date: "" }, fetched: now, used: now, publicOnly: true, partial: false },
  }, { press: orbit.press() }));
  await world.finish(orbit.still());

  assert.equal((countLine() as Extract<Line, { kind: "item" }>).beside?.en, "2 cards kept");
  assert.equal((countLine() as Extract<Line, { kind: "item" }>).beside?.zh, "已保存 2 张");
  const clearBeforeConcurrent = (countLine() as Extract<Line, { kind: "item" }>).acts!.find(a => "by" in a && a.by === deleteCache)!;
  assert.ok(clearBeforeConcurrent);

  await world.finish(orbit.me.call(setCache, {
    put: { refId: "web:3", url: "https://example.com/3", kind: "web", data: { kind: "web", v: 1, url: "https://example.com/3", site: "Example", title: "Three", description: "", picture: "", icon: "", author: "", date: "" }, fetched: now, used: now, publicOnly: true, partial: false },
  }, { press: orbit.press() }));
  await world.finish(orbit.still());

  await assert.rejects(
    () => world.finish(sStay.invoke!(clearBeforeConcurrent as unknown as Press)),
    err => err instanceof Refusal && err.code === "unseen",
  );
  assert.equal((await world.finish(orbit.me.call(statusCard, {}))).out.cached, 3);

  const freshClear = (countLine() as Extract<Line, { kind: "item" }>).acts!.find(a => "by" in a && a.by === deleteCache)!;
  await world.finish(sStay.invoke!(freshClear as unknown as Press));
  await world.finish(orbit.still());

  assert.equal((await world.finish(orbit.me.call(statusCard, {}))).out.cached, 0);
  assert.equal((countLine() as Extract<Line, { kind: "item" }>).beside?.en, "No cards kept");
  assert.equal((countLine() as Extract<Line, { kind: "item" }>).acts?.length, 1);
});

test("cardLook reflects all 14 look and X settings live, and config.setting-rows provides explain", { tags: ["card.look", "card.team-settings"] }, async t => {
  const world = new World();
  const fakeTab: SettingsTab = {
    device: { form: "computer", carrier: null },
    fill() {},
    refresh() {},
    settle() {},
    close() {},
    async open() {},
  };
  const device = new Device(world, [configDef, ...cards], "ada");
  const end = new AbortController();
  t.after(() => end.abort());
  const fakeScreens = {
    host: { language: { value: "en", peek: () => "en" }, report() {} },
    stay: (signal: AbortSignal) => device.orbit!.stay(device.orbit!.me, signal),
    pressed: () => device.orbit!.press(),
    open: async () => {},
    note: { peek: () => null },
    lines: () => [],
  };
  device.setup = () => ({
    language: "en",
    workspace: { kind: "solo", name: "" },
    services: [
      offer(settingsTab, fakeTab),
      offer(screens, fakeScreens as never),
    ],
  });
  const orbit = await device.open();
  await world.finish(orbit.caughtUp());
  t.after(async () => { await device.close(); });

  const stay = orbit.stay(orbit.me, end.signal);
  let updates = 0;
  stay.settings([showIn, ...lookSettings], () => { updates += 1; });

  assert.equal(cardLook(stay).density, "comfortable");
  assert.equal(cardLook(stay).width, 550);
  assert.equal(cardLook(stay).x.counts, true);

  await world.finish(orbit.me.call(updateSettings, {
    for: "person",
    set: {
      [density.id]: "compact",
      [align.id]: "center",
      [dateFormat.id]: "date",
      [xMedia.id]: false,
      [xPlayHere.id]: false,
      [xCoverSensitive.id]: false,
      [xQuotes.id]: false,
      [xPreviews.id]: false,
      [xCommunityNotes.id]: false,
      [xReplyTo.id]: false,
      [xCounts.id]: false,
    },
  }));
  await world.finish(orbit.me.call(updateSettings, {
    for: "device",
    set: {
      [cardWidth.id]: 640,
      [mediaHeight.id]: 320,
      [colorScheme.id]: "dark",
    },
  }));
  await world.finish(orbit.still());

  assert.ok(updates >= 2);
  assert.deepEqual(cardLook(stay), {
    density: "compact",
    width: 640,
    mediaHeight: 320,
    align: "center",
    colorScheme: "dark",
    dateFormat: "date",
    x: {
      media: false,
      playHere: false,
      coverSensitive: false,
      quotes: false,
      previews: false,
      communityNotes: false,
      replyTo: false,
      counts: false,
    },
  });

  let rowsProvider: import("../../../src/contracts/config.ts").SettingRows | undefined;
  stay.items(settingRows, items => {
    if (end.signal.aborted || rowsProvider) return;
    const one = items[0];
    if (one) void (one.code ? Promise.resolve(one.code) : one.load()).then(code => { if (!end.signal.aborted) rowsProvider = code; }, () => {});
  });
  await world.finish(orbit.still());
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(rowsProvider);
  assert.equal(rowsProvider.explain(cardWidth as never).value, 640);
  assert.equal(rowsProvider.explain(cardWidth as never).from, "device");
  assert.equal(rowsProvider.explain(density as never).from, "person");
  assert.equal(rowsProvider.explain(showInArchive as never).from, "normal");
  assert.equal(rowsProvider.explain(showInArchive as never).locked, false);
});
