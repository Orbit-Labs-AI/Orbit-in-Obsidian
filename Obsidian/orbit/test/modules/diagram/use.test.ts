import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";
import type { App } from "obsidian";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { diagramFullSizeButton, diagramHost, diagramModule, diagramOrbitTheme } from "../../../src/contracts/diagram.ts";
import { diagnostic, type Diagnostic } from "../../../src/contracts/system.ts";
import { offer, switchModule, updateSettings, type Module } from "../../../src/kernel/index.ts";
import type { PeleEngine } from "../../../src/shared/diagram/pele.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";

registerHooks({
  resolve: (specifier, context, next) => specifier === "obsidian" ? { url: "mock:obsidian-diagram-use", shortCircuit: true } : next(specifier, context),
  load: (url, context, next) => url !== "mock:obsidian-diagram-use" ? next(url, context) : { format: "module", shortCircuit: true, source: `
    export class Component { load() {} unload() {} }
    export class Notice { constructor(words) { (globalThis.__diagramNotices ??= []).push(words); } }
    export const MarkdownRenderer = {};
    export const setIcon = (el, icon) => el.setAttribute("data-icon", icon);
    export const debounce = run => Object.assign((...all) => run(...all), { cancel() {} });
  ` },
});
const { createObsidianDiagramAdapter } = await import("../../../src/platform/diagram-adapter.ts");

/** Orbit as main.ts starts it, with a note open that holds nothing but Mermaid. Pele is the only part that is played. */
async function start(t: TestContext, opts: { readonly drawBeforeConnect?: string; readonly slowMs?: number } = {}) {
  const env = domHost(), { document: doc } = env.win, world = new World(5), mounts: Record<string, unknown>[] = [];
  const triggers: string[] = [];
  const g = globalThis as Record<string, unknown>, parser = g["DOMParser"];
  g["DOMParser"] = env.win.DOMParser;
  let tick = 1000;
  const pele: PeleEngine = {
    mount(el, source, options = {}) {
      mounts.push(options);
      if (opts.slowMs) tick += opts.slowMs;
      const svg = '<svg class="pele" id="p" viewBox="0 0 120 80" width="120" height="80"><g id="node"></g></svg>', at = el as HTMLElement;
      at.innerHTML = svg;
      const result = { svg, width: 120, height: 80 };
      (options["onRender"] as ((drawn: unknown) => void) | undefined)?.(result);
      return {
        source,
        result,
        update(next, nextOpts) { if (nextOpts) mounts.push(nextOpts); (nextOpts?.["onRender"] as ((drawn: unknown) => void) | undefined)?.(result); },
        refresh() {},
        destroy() {},
      };
    },
    render: () => ({ svg: "<svg></svg>" }),
  };
  const window: Record<string, unknown> = { pele };
  const app = {
    workspace: {
      on: () => ({}),
      offref() {},
      onLayoutReady() {},
      trigger(ev: string) { triggers.push(ev); },
      iterateAllLeaves: (each: (leaf: unknown) => void) => each({ view: { containerEl: doc.body } }),
    },
  } as unknown as App;
  const runtime = createObsidianDiagramAdapter({
    app,
    language: () => env.host.language.peek(),
    globalObject: window,
    now: () => tick,
  });
  runtime.start();
  const draw = (source: string) => {
    const el = doc.createElement("div");
    el.className = "mermaid";
    doc.body.append(el);
    (window["pele"] as PeleEngine).mount(el, source, {});
    return el;
  };
  const earlyEl = opts.drawBeforeConnect ? draw(opts.drawBeforeConnect) : null;
  const modules: Module[] = [{ of: diagramModule, load: () => import("../../../src/modules/diagram/index.ts") }];
  const ui = { host: env.host, here: env.ground, pressed: () => undefined } as unknown as Screens;
  const device = new (class extends Device {
    override setup() { const base = super.setup(); return { ...base, services: [...base.services ?? [], offer(diagramHost, runtime.host), offer(screens, ui)] }; }
  })(world, modules), orbit = await device.open();
  const seenDiag: Diagnostic[] = [];
  orbit.me.on(diagnostic, entry => { seenDiag.push(entry); });
  orbit.me.items(startsWithOrbit, () => {});
  const stopConnect = runtime.connect(orbit);
  await world.run();
  t.after(async () => { stopConnect(); await device.close(); runtime.dispose(); env.dispose(); g["DOMParser"] = parser; });

  const pressSvg = (el: HTMLElement) => {
    const svg = el.querySelector("svg")!;
    const down = new env.win.Event("pointerdown", { bubbles: true });
    Object.assign(down, { clientX: 20, clientY: 20 });
    svg.dispatchEvent(down);
    const click = new env.win.MouseEvent("click", { bubbles: true, cancelable: true, button: 0, clientX: 20, clientY: 20 });
    svg.dispatchEvent(click);
  };
  const closeDialog = () => {
    env.pressKey("Escape");
    env.flushFrames();
  };
  return {
    env, world, orbit, pele, window, mounts, triggers, draw, earlyEl, doc, runtime, seenDiag, pressSvg, closeDialog,
    dialogCount: () => { env.flushFrames(); return doc.querySelectorAll(".orbit-dialog").length; },
    turn: (on: boolean) => world.finish(orbit.me.call(switchModule, { module: "diagram", on, for: "device" }, { press: orbit.press() })),
  };
}

test("a vault without diagrams does not start the diagram module on boot", { tags: ["diagram.lazy", "diagram.pele"] }, async t => {
  const { orbit } = await start(t);
  assert.equal(orbit.part("diagram").living, undefined, "no diagram drawn means no startup cost");
});

test("in a note with nothing but Mermaid a press on the picture and its button show it large from the start", { tags: ["diagram.buttons", "diagram.full-view"] }, async t => {
  const { draw, dialogCount, mounts, orbit, world, pressSvg, closeDialog } = await start(t);
  assert.equal(orbit.part("diagram").living, undefined, "still idle before the first Mermaid");
  const el = draw("flowchart LR\n  A --> B");
  assert.equal(mounts[0]?.["zoom"], false, "Pele's own zoom gives way to Orbit's");
  el.querySelector<HTMLElement>('[data-action="full"]')!.click();
  await world.run();
  assert.equal(dialogCount(), 1, "the button shows the picture large even on the very first Mermaid");
  assert.ok(orbit.part("diagram").living, "the first Mermaid started the module");
  closeDialog();
  assert.equal(dialogCount(), 0, "dialog closes cleanly");

  pressSvg(el);
  assert.equal(dialogCount(), 1, "a press on the picture itself also shows it large");
  closeDialog();
});

test("a Mermaid drawn during startup before connect() still starts the module and opens at full size", { tags: ["diagram.buttons", "diagram.full-view", "diagram.lazy"] }, async t => {
  const { earlyEl, dialogCount, orbit, pressSvg, closeDialog } = await start(t, { drawBeforeConnect: "flowchart LR\n  Start --> Ready" });
  assert.ok(orbit.part("diagram").living, "connect() notices the earlier Mermaid and starts the module");
  pressSvg(earlyEl!);
  assert.equal(dialogCount(), 1, "pressing the startup Mermaid opens the large view");
  closeDialog();
});

test("slow first Mermaid render delivers its diagnostic once the lazy module attaches", { tags: ["diagram.diagnostics", "diagram.lazy"] }, async t => {
  const { draw, world, seenDiag } = await start(t, { slowMs: 150 });
  draw("flowchart LR\n  A --> B");
  await world.run();
  assert.deepEqual(seenDiag, [{ step: "diagram.render", level: "slow", ms: 150, count: 2 }]);
});

test("switched off, Orbit gives Pele back and leaves no button in an open note; switched on, both are there again", { tags: ["diagram.pele", "diagram.no-trace", "diagram.buttons"] }, async t => {
  const { draw, window, pele, mounts, triggers, turn, doc, world, dialogCount, pressSvg, closeDialog } = await start(t);
  const el = draw("flowchart LR\n  A --> B");
  await world.run();
  assert.equal(window["pele"] === pele, false, "Orbit wraps Pele while it is on");
  el.querySelector<HTMLElement>('[data-action="full"]')!.click();
  assert.equal(dialogCount(), 1, "control: button opens the large view");
  closeDialog();

  triggers.length = 0;
  await turn(false);
  await world.run();
  assert.equal(window["pele"] === pele, true, "Pele is Obsidian's own again");
  assert.equal(el.querySelectorAll("button").length, 0, "no button is left that does nothing");
  assert.notEqual(mounts.at(-1)?.["zoom"], false, "Pele's own zoom is back on the open diagram");
  assert.equal(doc.body.className.includes("orbit-diagrams"), false, "no Orbit diagram body class stays");
  assert.ok(triggers.includes("post-processor-change"), "Obsidian is asked to refresh open views");
  pressSvg(el);
  assert.equal(dialogCount(), 0, "pressing the picture does nothing while the module is off");

  await turn(true);
  await world.run();
  assert.equal(window["pele"] === pele, false, "Orbit wraps Pele again once switched back on");
  assert.equal(doc.body.classList.contains("orbit-diagrams"), true, "body classes return");
  assert.equal(mounts.at(-1)?.["zoom"], false, "Orbit re-takes the open diagram with its own zoom");
  assert.equal(el.querySelectorAll("button").length, 2, "both corner buttons return on the open diagram");
  el.querySelector<HTMLElement>('[data-action="full"]')!.click();
  assert.equal(dialogCount(), 1, "Full size button works again");
  closeDialog();
  pressSvg(el);
  assert.equal(dialogCount(), 1, "pressing the picture works again");
  closeDialog();
});

test("when the diagram module is already off at boot, connect() unwraps Pele and leaves body clean", { tags: ["diagram.pele", "diagram.no-trace"] }, async t => {
  const { window, pele, doc, turn, orbit, world } = await start(t);
  await turn(false);
  await world.run();
  const second = createObsidianDiagramAdapter({
    app: { workspace: { on: () => ({}), offref() {}, onLayoutReady() {}, trigger() {}, iterateAllLeaves: (each: (leaf: unknown) => void) => each({ view: { containerEl: doc.body } }) } } as unknown as App,
    language: () => "en",
    globalObject: window,
  });
  second.start();
  assert.equal(window["pele"] === pele, false, "start() wrapped Pele before Orbit finished opening");
  const stopSecond = second.connect(orbit);
  await world.run();
  assert.equal(window["pele"] === pele, true, "connect() immediately unwraps Pele when module is off at boot");
  assert.equal(doc.body.className.includes("orbit-diagrams"), false, "no Orbit diagram body class stays");
  stopSecond();
  second.dispose();
});

test("Orbit unloaded leaves no button in an open note and gives Pele and its zoom back", { tags: ["diagram.no-trace", "diagram.pele"] }, async t => {
  const { draw, window, pele, mounts, doc, world, runtime } = await start(t);
  const el = draw("flowchart LR\n  A --> B");
  await world.run();
  runtime.dispose();
  assert.equal(window["pele"] === pele, true, "Pele is restored on unload");
  assert.equal(el.querySelectorAll("button").length, 0, "no button is left that does nothing");
  assert.notEqual(mounts.at(-1)?.["zoom"], false, "Pele's own zoom is back on unload");
  assert.equal(doc.body.className.includes("orbit-diagrams"), false, "body classes are removed on unload");
});

test("team diagram settings enforce maintainer locks and apply live updates to the member adapter", { tags: ["diagram.team-settings", "diagram.settings"] }, async t => {
  const env = domHost(), { document: doc } = env.win, world = new World(11), hub = new Hub(world);
  const g = globalThis as Record<string, unknown>, parser = g["DOMParser"];
  g["DOMParser"] = env.win.DOMParser;
  const mounts: Record<string, unknown>[] = [];
  const pele: PeleEngine = {
    mount(el, source, options = {}) {
      mounts.push(options);
      const svg = '<svg class="pele" id="team-p" viewBox="0 0 120 80" width="120" height="80"></svg>', at = el as HTMLElement;
      at.innerHTML = svg;
      const result = { svg, width: 120, height: 80 };
      (options["onRender"] as ((drawn: unknown) => void) | undefined)?.(result);
      return {
        source,
        result,
        update(_next, nextOpts) { if (nextOpts) mounts.push(nextOpts); (nextOpts?.["onRender"] as ((drawn: unknown) => void) | undefined)?.(result); },
        refresh() {},
        destroy() {},
      };
    },
    render: () => ({ svg: "<svg></svg>" }),
  };
  const winObj: Record<string, unknown> = { pele };
  const app = {
    workspace: {
      on: () => ({}),
      offref() {},
      onLayoutReady() {},
      trigger() {},
      iterateAllLeaves: (each: (leaf: unknown) => void) => each({ view: { containerEl: doc.body } }),
    },
  } as unknown as App;
  const runtime = createObsidianDiagramAdapter({ app, language: () => env.host.language.peek(), globalObject: winObj });
  runtime.start();

  const modules: Module[] = [{ of: diagramModule, load: () => import("../../../src/modules/diagram/index.ts") }];
  const ui = { host: env.host, here: env.ground, pressed: () => undefined } as unknown as Screens;
  const teamDevice = (person: string, role?: "maintainer", withHost = false) => new (class extends Device {
    override setup() {
      const base = super.setup();
      return {
        ...base,
        workspace: { kind: "team" as const, name: "Lab" },
        ...(role ? { environment: { ...base.environment, role } } : {}),
        ...(withHost ? { services: [...base.services ?? [], offer(diagramHost, runtime.host), offer(screens, ui)] } : {}),
      };
    }
  })(world, modules, person);

  const maintainer = teamDevice("alice", "maintainer");
  const member = teamDevice("bob", undefined, true);
  await maintainer.open();
  await member.open();
  const stopConnect = runtime.connect(member.orbit);
  await world.run();
  t.after(async () => { stopConnect(); await member.close(); await maintainer.close(); runtime.dispose(); env.dispose(); g["DOMParser"] = parser; });

  const el = doc.createElement("div");
  el.className = "mermaid";
  doc.body.append(el);
  (winObj["pele"] as PeleEngine).mount(el, "flowchart LR\n  Team --> Live", {});
  await world.run();
  assert.equal(doc.body.classList.contains("orbit-diagrams-theme"), true);
  assert.equal(doc.body.classList.contains("orbit-diagrams-full"), true);
  assert.ok(el.querySelector('[data-action="full"]'));

  const syncAll = async () => {
    for (const dev of [maintainer, member]) {
      await world.finish(hub.meet(dev, "sync"));
      await world.finish(dev.orbit.still());
    }
  };

  await world.finish(maintainer.orbit.me.call(updateSettings, {
    set: { [diagramOrbitTheme.id]: false, [diagramFullSizeButton.id]: false },
    for: "team",
    lock: true,
  }));
  await syncAll();

  const themeExplain = member.orbit.me.explain(diagramOrbitTheme);
  const fullExplain = member.orbit.me.explain(diagramFullSizeButton);
  assert.equal(themeExplain.locked, true, "member sees team-locked orbit theme");
  assert.equal(themeExplain.value, false);
  assert.equal(themeExplain.from, "team");
  assert.equal(fullExplain.locked, true, "member sees team-locked full-size button");
  assert.equal(fullExplain.value, false);

  await assert.rejects(
    world.finish(member.orbit.me.call(updateSettings, { set: { [diagramOrbitTheme.id]: true }, for: "person" })),
    { code: "not-allowed" },
    "personal override is refused while team-locked",
  );
  assert.equal(member.orbit.me.setting(diagramOrbitTheme), false, "locked team value stays in force");

  assert.equal(doc.body.classList.contains("orbit-diagrams-theme"), false, "live apply turned Orbit theme off");
  assert.equal(doc.body.classList.contains("orbit-diagrams-full"), false, "live apply turned full-size button off");
  assert.equal(el.querySelectorAll('[data-action="full"]').length, 0, "full-size corner button disappeared live");
  assert.equal(el.querySelectorAll('[data-action="copy"]').length, 1, "copy button stayed");
  assert.notEqual(mounts.at(-1)?.["zoom"], false, "Pele's own zoom returned when full-size button was locked off");

  await world.finish(maintainer.orbit.me.call(updateSettings, {
    set: { [diagramFullSizeButton.id]: true },
    for: "team",
    lock: false,
  }));
  await syncAll();

  assert.equal(member.orbit.me.explain(diagramFullSizeButton).locked, false, "unlock propagates");
  assert.equal(member.orbit.me.setting(diagramFullSizeButton), true);
  assert.equal(doc.body.classList.contains("orbit-diagrams-full"), true, "live apply re-enabled full-size button");
  assert.equal(el.querySelectorAll('[data-action="full"]').length, 1, "full-size corner button returned live");
  assert.equal(mounts.at(-1)?.["zoom"], false, "Orbit's full view took zoom back");
});
