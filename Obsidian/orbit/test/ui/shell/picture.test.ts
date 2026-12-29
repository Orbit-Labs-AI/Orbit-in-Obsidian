import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { signal } from "@preact/signals";
import { boardMain } from "../../../src/contracts/board.ts";
import { decisionList } from "../../../src/contracts/decision.ts";
import { inboxView } from "../../../src/contracts/inbox.ts";
import { pictureLimits, uiWords, type LastPicture, type LastPictures } from "../../../src/contracts/ui.ts";
import { contract, implement, view, type Module, type Orbit, type Screen, type ViewData } from "../../../src/kernel/index.ts";
import { giftKey, stage, type Kernel, type Seat } from "../../../src/ui/shell/stage.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../dom-host.ts";

describe("ui-first-picture contract & stall recovery", { tags: ["ui.initial-view", "store.view-snapshots"] }, () => {
  it("opts in only the three vault-only views (Board, Decisions, Inbox)", () => {
    assert.equal((boardMain.data as ViewData).picture, true);
    assert.equal((decisionList.data as ViewData).picture, true);
    assert.equal((inboxView.data as ViewData).picture, true);
  });

  it("shows a one-line Retry above the last picture after 15 s without a kernel and replaces it when live data arrive", async t => {
    const env = domHost();
    t.after(() => env.dispose());
    const place = env.dom.document.createElement("div");
    place.style.width = "640px";
    place.style.height = "320px";
    env.dom.document.body.appendChild(place);

    const world = new World(99);
    const what = view({ id: "sample.board", name: { en: "Board", zh: "看板" }, feature: "ui.initial-view", place: "main", icon: "list", picture: true });
    const sample = contract({ id: "sample", gives: [what] });
    const mod: Module = { of: sample, load: async () => ({ default: implement(sample, () => ({ gives: { "sample.board": (screen: Screen) => { screen.el.textContent = "Fresh board"; } } })) }) };
    const device = new Device(world, [mod], "alice");

    const under = { build: "dev.24", workspace: "Notes", language: "en" } as const;
    const prev: LastPicture = { of: "sample.board:1", at: 1, under, width: 640, markup: "<p>Cached board</p>" };
    const rows = new Map<string, LastPicture>([["sample.board:1", prev]]);
    const storage: LastPictures = {
      read: async id => rows.get(id) ?? null,
      write: async pic => { rows.set(pic.of, pic); },
      forget: async id => { rows.delete(id); },
      keepOnly: async ids => { for (const k of rows.keys()) if (!ids.includes(k)) rows.delete(k); },
    };

    const orbit = signal<Orbit | null>(null), given = signal<ReadonlySet<string> | null>(null);
    let restarted = 0;
    const kernel: Kernel = {
      orbit, given, turn: signal(0), broken: signal(new Set<string>()), belongs: () => true, front: () => undefined,
      async go() {}, restart() { restarted += 1; },
    };
    const controller = new AbortController();
    t.after(() => controller.abort());
    let hasHeadingAndPlaces = false;
    const seat: Seat = {
      input: undefined, signal: controller.signal, density: "page", title() {}, close: () => controller.abort(),
      heading() {}, places: signal([]),
      picture: { of: "sample.board:1", under, storage },
      draw: (code, screen, stay) => {
        hasHeadingAndPlaces = screen.heading === seat.heading && "places" in screen && screen.places === seat.places;
        return code(screen, stay);
      },
    };

    stage(env.host, kernel, () => undefined, place, { module: "sample", what }, seat);
    await world.finish(Promise.resolve());
    env.flushFrames();
    assert.match(place.textContent ?? "", /Cached board/);
    assert.ok(place.textContent?.includes(uiWords.pictured.en));

    env.clock.pass(pictureLimits.stalledMs);
    await world.finish(Promise.resolve());
    env.flushFrames();
    assert.ok(place.textContent?.includes(uiWords.stalled.en));
    assert.match(place.textContent ?? "", /Cached board/);

    const retryBtn = place.querySelector<HTMLButtonElement>(".orbit-failed-state button");
    assert.ok(retryBtn);
    retryBtn.click();
    assert.equal(restarted, 1);

    const live = await device.open();
    t.after(() => device.close());
    given.value = new Set([giftKey(what)]);
    orbit.value = live;
    await world.finish(live.still());
    env.flushFrames();
    assert.ok(hasHeadingAndPlaces, "the live view receives both the heading and the places menu");
    assert.match(place.textContent ?? "", /Fresh board/);
    assert.doesNotMatch(place.textContent ?? "", /Cached board/);
  });

  it("refuses to capture when scrolled down before quietMs on visibilitychange", async t => {
    const env = domHost();
    t.after(() => env.dispose());
    const place = env.dom.document.createElement("div");
    place.style.width = "640px";
    place.style.height = "200px";
    place.style.overflowY = "auto";
    env.dom.document.body.appendChild(place);

    const world = new World(101);
    const what = view({ id: "sample.long", name: { en: "Long", zh: "长列表" }, feature: "ui.initial-view", place: "main", icon: "list", picture: true });
    const sample = contract({ id: "sample", gives: [what] });
    const mod: Module = { of: sample, load: async () => ({ default: implement(sample, () => ({ gives: { "sample.long": (screen: Screen) => {
      const tall = screen.el.ownerDocument.createElement("div");
      tall.style.height = "1200px";
      tall.textContent = "Tall list";
      screen.el.append(tall);
    } } })) }) };
    const device = new Device(world, [mod], "alice");

    const rows = new Map<string, LastPicture>();
    const storage: LastPictures = {
      read: async id => rows.get(id) ?? null,
      write: async pic => { rows.set(pic.of, pic); },
      forget: async id => { rows.delete(id); },
      keepOnly: async () => {},
    };
    const orbit = signal<Orbit | null>(null), given = signal<ReadonlySet<string> | null>(null);
    const kernel: Kernel = { orbit, given, turn: signal(0), broken: signal(new Set<string>()), belongs: () => true, front: () => undefined, async go() {} };
    const controller = new AbortController();
    t.after(() => controller.abort());
    const seat: Seat = {
      input: undefined, signal: controller.signal, density: "page", title() {}, close: () => controller.abort(),
      picture: { of: "sample.long:1", under: { build: "dev.24", workspace: "Notes", language: "en" }, storage },
      draw: (code, screen, stay) => code(screen, stay),
    };
    stage(env.host, kernel, () => undefined, place, { module: "sample", what }, seat);
    const live = await device.open();
    t.after(() => device.close());
    given.value = new Set([giftKey(what)]);
    orbit.value = live;
    await world.finish(live.still());
    env.flushFrames();

    place.scrollTop = 300;
    assert.ok(place.scrollTop > 2);
    Object.defineProperty(env.dom.document, "hidden", { configurable: true, value: true });
    env.dom.document.dispatchEvent(new env.win.Event("visibilitychange"));
    await world.finish(Promise.resolve());
    assert.equal(rows.size, 0);
  });
});
