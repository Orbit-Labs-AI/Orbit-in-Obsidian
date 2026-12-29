import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { signal } from "@preact/signals";
import { fromAccount, pictureLimits, uiWords, type LastPicture, type LastPictures } from "../../../src/contracts/ui.ts";
import { contract, implement, view, type Module, type Orbit, type Screen } from "../../../src/kernel/index.ts";
import { giftKey, stage, type Kernel, type Seat } from "../../../src/ui/shell/stage.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../dom-host.ts";

const under = { build: "dev.24", workspace: "Notes", language: "en" } as const;
const ofTab = "sample.today:leaf-3", width = 640;
const old = (markup: string, changes: Partial<LastPicture> = {}): LastPicture => ({
  of: ofTab, under, width, at: Date.UTC(2026, 11, 29), markup, ...changes,
});

function page(t: TestContext) {
  const env = domHost(), place = env.dom.document.createElement("div");
  place.style.width = width + "px";
  place.style.height = "320px";
  env.dom.document.body.appendChild(place);
  const world = new World(6673);
  const controllers: AbortController[] = [];
  t.after(() => { for (const one of controllers) one.abort(); env.dispose(); });
  const paint = async (ms = 0) => {
    env.clock.pass(ms);
    await world.finish(Promise.resolve());
    env.flushFrames();
    await world.finish(Promise.resolve());
  };
  const show = (options: {
    optedIn?: boolean; previous?: LastPicture; load?: Promise<LastPicture | null>; storing?: Promise<void>;
    draw?: (el: HTMLElement) => void | Promise<void>; person?: string;
  } = {}) => {
    const what = view({
      id: "sample.today", name: { en: "Today", zh: "今天" }, feature: "ui.initial-view", place: "main", icon: "list",
      ...options.optedIn === false ? {} : { picture: true as const },
    });
    const sample = contract({ id: "sample", gives: [what] });
    const module: Module = { of: sample, load: async () => ({ default: implement(sample, () => ({
      gives: { "sample.today": (screen: Screen) => {
        if (options.draw) return options.draw(screen.el);
        screen.el.textContent = "Live tasks";
      } },
    })) }) };
    const device = new Device(world, [module], options.person ?? "alice");
    const orbit = signal<Orbit | null>(null), given = signal<ReadonlySet<string> | null>(null);
    const turn = signal(0), allowed = signal(true);
    const kernel: Kernel = {
      orbit, given, turn, broken: signal(new Set<string>()), belongs: () => allowed.value, front: () => undefined, async go() {},
    };
    const rows = new Map<string, LastPicture>(), sent: LastPicture[] = [];
    if (options.previous) rows.set(ofTab, options.previous);
    const storage: LastPictures = {
      read: async id => options.load ?? rows.get(id) ?? null,
      async write(picture) {
        sent.push(picture);
        await options.storing;
        rows.set(picture.of, picture);
      },
      async forget(id) { rows.delete(id); },
      async keepOnly(ids) { for (const id of rows.keys()) if (!ids.includes(id)) rows.delete(id); },
    };
    const controller = new AbortController();
    controllers.push(controller);
    const seat: Seat & { picture: { of: string; under: LastPicture["under"]; storage: LastPictures } } = {
      input: undefined, signal: controller.signal, density: "page", title() {}, close: () => controller.abort(),
      picture: { of: ofTab, under, storage },
      draw: (code, screen, stay) => code(screen, stay),
    };
    stage(env.host, kernel, () => undefined, place, { module: sample.id, what }, seat);
    return {
      sent, rows, close: seat.close, device,
      async load() {
        const live = await device.open();
        t.after(() => device.close());
        given.value = new Set([giftKey(what)]);
        orbit.value = live;
        await world.finish(live.still());
        await paint();
      },
      revoke() { allowed.value = false; turn.value++; },
    };
  };
  return { show, paint, place, env };
}

describe("a tab's last picture never outlives its source", { tags: ["ui.initial-view", "store.view-snapshots"] }, () => {
  it("a late read for the previous person cannot put their page in a reused tab", async t => {
    const { show, paint, place } = page(t), delayed = Promise.withResolvers<LastPicture>();
    const alice = show({ load: delayed.promise });
    alice.close();
    show({ person: "bob", previous: old("<p>Bob's list</p>") });
    await paint();
    delayed.resolve(old("<p>Alice's list</p>"));
    await paint();
    assert.match(place.textContent ?? "", /Bob's list/);
    assert.doesNotMatch(place.textContent ?? "", /Alice/);
  });

  it("a copied layout key cannot opt a web view in, or override the build, language, workspace or width", async t => {
    const { show, place, paint } = page(t);
    for (const previous of [
      old("<p>Previous</p>", { under: { ...under, build: "dev.23" } }),
      old("<p>Previous</p>", { under: { ...under, language: "zh" } }),
      old("<p>Previous</p>", { under: { ...under, workspace: "Team" } }),
      old("<p>Previous</p>", { width: width + pictureLimits.width + 1 }),
      old("<p>Previous</p>", { of: "sample.other:leaf-3" }),
    ]) {
      const tab = show({ previous });
      await paint();
      assert.doesNotMatch(place.textContent ?? "", /Previous/);
      tab.close();
    }
    const web = show({ optedIn: false, previous: old("<p>Account rows</p>") });
    await paint();
    assert.doesNotMatch(place.textContent ?? "", /Account rows/);
    await web.load();
    await paint(pictureLimits.quietMs);
    assert.equal(web.sent.length, 0);
  });

  it("a picture at the width boundary is scrubbed again when read and is never an interactive page", async t => {
    const { show, place, paint } = page(t);
    const stored = '<div id="old-row" style="background-image:url(about:blank)"><span>Old tasks</span>' +
      '<a href="about:blank">link</a><input value="unsaved"><button>Run</button>' +
      '<section data-account><p>Remote row</p></section><img src="about:blank"></div>';
    const tab = show({ previous: old(stored, { width: width - pictureLimits.width }) });
    await paint();
    const copy = [...place.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].find(el => el.textContent?.includes("Old tasks"));
    assert.ok(copy && (copy.inert || copy.hasAttribute("inert")));
    assert.doesNotMatch(copy.innerHTML, /old-row|Remote row|unsaved|about:blank|url\(/i);
    assert.equal(copy.querySelectorAll("a,input,button,img,[href],[src]").length, 0);
    assert.ok(place.textContent?.includes(uiWords.pictured.en));
    await tab.load();
    assert.match(place.textContent ?? "", /Live tasks/);
    assert.doesNotMatch(place.textContent ?? "", /Old tasks/);
  });

  it("capture keeps visible text but no account subtree, field contents, hidden row, element id or address", async t => {
    const { show, paint } = page(t);
    const tab = show({ draw(el) {
      el.innerHTML = '<p id="old-id">Visible row</p><section><b>Account row</b></section>' +
        '<p hidden>Hidden row</p><textarea>Draft words</textarea><img src="about:blank">';
      el.querySelector("section")!.setAttribute(fromAccount, "");
    } });
    await tab.load();
    await paint(pictureLimits.quietMs);
    const saved = tab.rows.get(ofTab);
    assert.ok(saved && saved.markup.includes("Visible row"));
    assert.doesNotMatch(saved.markup, /old-id|Account row|Hidden row|Draft words|about:blank/);
    assert.equal(tab.device.disk.names().some(path => tab.device.disk.peek(path)?.includes("Visible row")), false);
  });

  it("the limit cuts complete rows from the bottom and closing the tab forgets the result", async t => {
    const { show, paint } = page(t);
    const tab = show({ draw(el) {
      for (let i = 0; i < 100; i++) {
        const row = el.ownerDocument.createElement("p");
        row.textContent = "row-" + i + ":" + "界".repeat(800);
        el.appendChild(row);
      }
    } });
    await tab.load();
    await paint(pictureLimits.quietMs);
    const saved = tab.rows.get(ofTab);
    assert.ok(saved && saved.markup.length <= pictureLimits.letters);
    assert.match(saved.markup, /row-0:/);
    assert.doesNotMatch(saved.markup, /row-99:/);
    tab.close();
    await paint();
    assert.equal(tab.rows.size, 0);
  });

  it("revocation beats a write already on its way to the device, even for a page that reads only once", async t => {
    const { show, paint, place } = page(t), pending = Promise.withResolvers<void>();
    const tab = show({ storing: pending.promise });
    await tab.load();
    await paint(pictureLimits.quietMs);
    assert.ok(tab.sent.some(picture => picture.markup.includes("Live tasks")));
    tab.revoke();
    await paint();
    pending.resolve();
    await paint(pictureLimits.quietMs);
    assert.doesNotMatch(place.textContent ?? "", /Live tasks/);
    assert.equal(tab.rows.size, 0);
  });

  it("a late cold read cannot cover the live rows after their first frame", async t => {
    const { show, paint, place } = page(t), delayed = Promise.withResolvers<LastPicture>();
    const tab = show({ load: delayed.promise });
    await tab.load();
    assert.match(place.textContent ?? "", /Live tasks/);
    delayed.resolve(old("<p>Old tasks</p>"));
    await paint(pictureLimits.stalledMs);
    assert.match(place.textContent ?? "", /Live tasks/);
    assert.doesNotMatch(place.textContent ?? "", /Old tasks|Try again/);
  });

  it("a delayed cold read resolving during an asynchronous draw cannot displace live rows or linger", async t => {
    const { show, paint, place } = page(t);
    const delayed = Promise.withResolvers<LastPicture>();
    const started = Promise.withResolvers<void>();
    const drawing = Promise.withResolvers<void>();
    const tab = show({
      load: delayed.promise,
      draw: el => { el.textContent = "Live tasks"; started.resolve(); return drawing.promise; },
    });
    const loading = tab.load();
    await started.promise;
    assert.match(place.textContent ?? "", /Live tasks/);
    delayed.resolve(old("<p>Old tasks</p>"));
    await paint();
    assert.match(place.textContent ?? "", /Live tasks/);
    assert.doesNotMatch(place.textContent ?? "", /Old tasks/);
    drawing.resolve();
    await loading;
    await paint(pictureLimits.stalledMs);
    assert.match(place.textContent ?? "", /Live tasks/);
    assert.doesNotMatch(place.textContent ?? "", /Old tasks|Try again/);
  });

  it("hiding a window scrolled down does not replace its last picture of the top", async t => {
    const { show, paint, place, env } = page(t);
    const tab = show();
    await tab.load();
    await paint(pictureLimits.quietMs);
    assert.ok(tab.rows.get(ofTab)?.markup.includes("Live tasks"));
    place.scrollTop = 500;
    place.textContent = "Bottom row";
    Object.defineProperty(env.dom.document, "hidden", { configurable: true, value: true });
    env.dom.document.dispatchEvent(new env.win.Event("visibilitychange"));
    await paint(pictureLimits.quietMs);
    assert.ok(tab.rows.get(ofTab)?.markup.includes("Live tasks"));
    assert.ok(tab.sent.every(picture => !picture.markup.includes("Bottom row")));
  });
});
