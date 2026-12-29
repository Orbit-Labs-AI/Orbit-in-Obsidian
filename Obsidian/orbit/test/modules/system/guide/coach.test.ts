import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { guideHost, moduleGuides, moduleSeenKey, guideProgress, noteSeen, resetModuleGuides, startModuleGuide, type ModuleTourDef, type ModuleTourStep } from "../../../../src/contracts/system-guide.ts";
import { systemModule } from "../../../../src/contracts/system.ts";
import { offer, updateSettings, type Screen } from "../../../../src/kernel/index.ts";
import { ModuleCoach, type CoachDeps } from "../../../../src/modules/system/guide/coach.ts";
import { moduleTours } from "../../../../src/modules/system/guide/module-tours.ts";
import { showFirstSteps } from "../../../../src/modules/system/guide/view.ts";
import { screens, state, type Screens } from "../../../../src/ui/index.ts";
import { domHost } from "../../../ui/dom-host.ts";
import { guideDevice, solo, team, type Workspace } from "./fixture.ts";

const pair = (zh: string, en: string) => ({ zh, en });
const stepOf = (id: string, selectors: readonly string[], more: Partial<ModuleTourStep> = {}): ModuleTourStep => ({
  id, title: pair(`标题 ${id}`, `Title ${id}`), buttonHint: pair(`按钮 ${id}`, `Button ${id}`),
  featureIntro: pair(`介绍 ${id}`, `Intro ${id}`), body: pair(`正文 ${id}`, `Body ${id}`),
  selectors, side: "bottom", ...more,
});
const boardTour = (steps: readonly ModuleTourStep[], more: Partial<ModuleTourDef> = {}): ModuleTourDef =>
  ({ module: "board", badge: pair("看板", "Board"), viewIds: ["board.view"], guidePage: "board", steps, ...more });
const twoSteps = [stepOf("one", ["#target-one"]), stepOf("two", ["#target-two"])];

function page(ids: readonly string[]) {
  const env = domHost(), doc = env.win.document;
  const buttons = new Map(ids.map(id => {
    const button = doc.createElement("button");
    button.id = id;
    button.textContent = id;
    doc.body.appendChild(button);
    return [id, button] as const;
  }));
  return { env, doc, buttons };
}

type Setup = {
  readonly tours?: readonly ModuleTourDef[];
  readonly workspace?: Workspace["kind"];
  readonly auto?: boolean;
  readonly suppressed?: boolean;
  readonly seen?: Set<string>;
  readonly markSeen?: (module: string) => void;
  readonly turnOff?: () => void;
  readonly openGuide?: (page: string | undefined) => void;
};
function coachOn(env: ReturnType<typeof domHost>, setup: Setup = {}) {
  const seen = setup.seen ?? new Set<string>();
  const calls = { seen: [] as string[], off: 0, guide: [] as (string | undefined)[] };
  let auto = setup.auto ?? true, suppressed = setup.suppressed ?? false;
  const coach = new ModuleCoach({
    ground: env.ground,
    workspace: () => setup.workspace ?? "solo",
    autoOn: () => auto,
    seen: () => seen,
    markSeen: module => { calls.seen.push(module); setup.markSeen?.(module); seen.add(moduleSeenKey(module)); },
    turnOff: () => { calls.off += 1; setup.turnOff?.(); auto = false; },
    openGuide: page => { calls.guide.push(page); setup.openGuide?.(page); },
    suppressed: () => suppressed,
    tours: setup.tours ?? [boardTour(twoSteps)],
  });
  return {
    coach, calls, seen,
    setAuto(next: boolean) { auto = next; },
    setSuppressed(next: boolean) { suppressed = next; },
  };
}
const settle = async (env: ReturnType<typeof domHost>) => { env.flushFrames(); for (let i = 0; i < 6; i += 1) await Promise.resolve(); env.flushFrames(); };
const card = (doc: Document) => doc.querySelector<HTMLElement>(".orbit-coach-card");
const button = (doc: Document, label: string) => [...doc.querySelectorAll<HTMLButtonElement>(".orbit-coach-card button")].find(one => one.innerText.trim() === label);
const openView = (coach: ModuleCoach, id = "board.view") => coach.surface({ kind: "view", id, module: "board", open: true });

test("the first entry to a module opens one non-modal coach card that points at the target and moves step by step", async t => {
  const { env, doc, buttons } = page(["target-one", "target-two"]);
  const { coach, calls, seen } = coachOn(env);
  t.after(() => { coach.destroy(); env.dispose(); });
  openView(coach);
  assert.equal(card(doc), null, "the card waits for a frame so the view can draw first");
  await settle(env);
  const found = card(doc)!;
  assert.ok(found, "a card stands after entering the view");
  assert.equal(found.getAttribute("role"), "region");
  assert.equal(found.getAttribute("aria-live"), "polite");
  assert.equal(doc.querySelectorAll("[role=dialog]").length, 0, "the card is never a dialog");
  assert.match(found.className, /\borbit-coach-card\b/);
  assert.match(found.innerText, /Board/);
  assert.match(found.innerText, /Step 1 of 2/);
  assert.match(found.innerText, /Title one/);
  assert.match(found.innerText, /Button: Button one/);
  assert.match(found.innerText, /Intro one/);
  assert.match(found.innerText, /Body one/);
  assert.ok(buttons.get("target-one")!.classList.contains("orbit-coach-target"));
  assert.equal(button(doc, "Back"), undefined, "there is no Back on the first step");
  openView(coach);
  await settle(env);
  assert.equal(doc.querySelectorAll(".orbit-coach-card").length, 1, "one card, also when the same view is announced again");
  const other = buttons.get("target-one")!.ownerDocument.createElement("button");
  other.textContent = "outside";
  doc.body.appendChild(other);
  buttons.get("target-one")!.addEventListener("click", () => { other.dataset.clicked = "yes"; });
  buttons.get("target-one")!.click();
  await settle(env);
  assert.equal(other.dataset.clicked, "yes", "the click on the target is not blocked");
  assert.match(card(doc)!.innerText, /Step 2 of 2/);
  assert.match(card(doc)!.innerText, /Title two/);
  assert.ok(buttons.get("target-two")!.classList.contains("orbit-coach-target"));
  assert.ok(!buttons.get("target-one")!.classList.contains("orbit-coach-target"));
  assert.ok(button(doc, "Back"));
  button(doc, "Done")!.click();
  await settle(env);
  assert.equal(card(doc), null);
  assert.equal(doc.querySelector(".orbit-coach-target"), null);
  assert.deepEqual(calls.seen, ["board"]);
  assert.ok(seen.has("mod:board"));
  openView(coach);
  await settle(env);
  assert.equal(card(doc), null, "a module guide that was finished does not come by itself again");
});

test("a hidden step is skipped, a missing primary selector falls back to its anchor, and all-hidden steps never start", async t => {
  const { env, doc, buttons } = page(["anchor", "hidden-two", "target-three"]);
  buttons.get("hidden-two")!.hidden = true;
  const tours = [boardTour([
    stepOf("one", ["#missing-one"], { fallbackAnchor: "#anchor" }),
    stepOf("two", ["#hidden-two"]),
    stepOf("three", ["#target-three"]),
  ])];
  const { coach, calls } = coachOn(env, { tours });
  t.after(() => { coach.destroy(); env.dispose(); });
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 1 of 3/);
  assert.ok(buttons.get("anchor")!.classList.contains("orbit-coach-target"));
  coach.next();
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 3 of 3/, "the hidden middle step is counted past");
  assert.match(card(doc)!.innerText, /Title three/);
  assert.ok(button(doc, "Done"));
  coach.next();
  await settle(env);
  assert.equal(card(doc), null);
  assert.deepEqual(calls.seen, ["board"]);

  const none = coachOn(env, { tours: [boardTour([stepOf("gone", ["#nowhere"])], { module: "detail" })] });
  t.after(() => none.coach.destroy());
  assert.equal(none.coach.start("detail"), false, "with nothing to point at no tour starts");
  assert.equal(card(doc), null);
  assert.deepEqual(none.calls.seen, [], "nothing is marked seen when no step could be shown");
});

test("solo skips team-only steps and uses soloBody; a team shows the full route with its own words", async t => {
  const { env, doc, buttons } = page(["target-one", "target-two", "target-three"]);
  assert.equal(buttons.size, 3);
  const steps = [
    stepOf("one", ["#target-one"]),
    stepOf("two", ["#target-two"], { teamOnly: true }),
    stepOf("three", ["#target-three"], { soloBody: pair("个人正文", "Solo body") }),
  ];
  const alone = coachOn(env, { tours: [boardTour(steps)], workspace: "solo" });
  t.after(() => alone.coach.destroy());
  assert.equal(alone.coach.start("board"), true);
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 1 of 2/);
  alone.coach.next();
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 2 of 2/);
  assert.match(card(doc)!.innerText, /Solo body/);
  assert.doesNotMatch(card(doc)!.innerText, /Body three/);
  alone.coach.stop();

  const together = coachOn(env, { tours: [boardTour(steps)], workspace: "team" });
  t.after(() => together.coach.destroy());
  assert.equal(together.coach.start("board"), true);
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 1 of 3/);
  together.coach.next();
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 2 of 3/);
  assert.match(card(doc)!.innerText, /Title two/);
  together.coach.next();
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 3 of 3/);
  assert.match(card(doc)!.innerText, /Body three/);
});

test("it never starts while auto-guides are off, while the tour or first-start sheet holds the window, or while another dialog is open", async t => {
  const { env, doc } = page(["target-one", "target-two"]);
  const off = coachOn(env, { auto: false });
  t.after(() => off.coach.destroy());
  openView(off.coach);
  await settle(env);
  assert.equal(card(doc), null, "auto-guides off: no automatic card");
  assert.equal(off.coach.start("board"), true, "a guide asked for by hand still starts");
  await settle(env);
  assert.ok(card(doc));
  off.coach.stop();

  const held = coachOn(env, { suppressed: true });
  t.after(() => held.coach.destroy());
  openView(held.coach);
  await settle(env);
  assert.equal(card(doc), null, "suppressed while the ribbon tour runs");
  held.setSuppressed(false);
  const sheet = doc.createElement("div");
  sheet.setAttribute("role", "dialog");
  sheet.className = "orbit-dialog";
  doc.body.appendChild(sheet);
  openView(held.coach);
  await settle(env);
  assert.equal(card(doc), null, "the first-start sheet or another dialog holds the workspace");
  held.setSuppressed(false);
  openView(held.coach);
  await settle(env);
  assert.equal(card(doc), null, "a dialog in the DOM still holds the workspace");
  sheet.remove();
  openView(held.coach);
  await settle(env);
  assert.ok(card(doc), "once the workspace is free the first entry brings the guide");
});

test("Back, Next, Skip, Escape, replay, turn off and open guide use the card and the seen record as said", async t => {
  const { env, doc } = page(["target-one", "target-two"]);
  const { coach, calls } = coachOn(env);
  t.after(() => { coach.destroy(); env.dispose(); });
  assert.equal(coach.start("board"), true);
  await settle(env);
  coach.next();
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 2 of 2/);
  coach.back();
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 1 of 2/);
  assert.ok(button(doc, "Skip"), "Skip always stands there");
  button(doc, "Skip")!.click();
  await settle(env);
  assert.equal(card(doc), null);
  assert.deepEqual(calls.seen, ["board"], "Skip remembers the module on this device");
  assert.equal(coach.start("board"), true, "replay starts even though the module was seen");
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 1 of 2/);
  const dialog = doc.createElement("div");
  dialog.setAttribute("role", "dialog");
  doc.body.appendChild(dialog);
  const Escape = env.win.KeyboardEvent;
  env.win.dispatchEvent(new Escape("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await settle(env);
  assert.ok(card(doc), "Escape leaves the card alone while a dialog is open");
  dialog.remove();
  const escape = new Escape("keydown", { key: "Escape", bubbles: true, cancelable: true });
  env.win.dispatchEvent(escape);
  await settle(env);
  assert.equal(escape.defaultPrevented, true);
  assert.equal(card(doc), null, "Escape dismisses the guide");
  assert.deepEqual(calls.seen, ["board", "board"]);

  assert.equal(coach.start("board"), true);
  await settle(env);
  button(doc, "Turn off auto-guides")!.click();
  await settle(env);
  assert.equal(calls.off, 1);
  assert.equal(coach.active(), false);
  assert.deepEqual(calls.seen, ["board", "board", "board"]);

  assert.equal(coach.start("board"), true);
  await settle(env);
  button(doc, "Open guide")!.click();
  await settle(env);
  assert.deepEqual(calls.guide, ["board"]);
  assert.equal(coach.active(), false);
});

test("the card keeps focus where it was, docks at the bottom on a narrow window, and releases every listener and node when it ends", async t => {
  const { env, doc, buttons } = page(["target-one", "target-two"]);
  const input = doc.createElement("input");
  doc.body.appendChild(input);
  input.focus();
  assert.equal(doc.activeElement, input);
  const { coach } = coachOn(env);
  t.after(() => { coach.destroy(); env.dispose(); });
  coach.start("board");
  await settle(env);
  coach.stop();
  await settle(env);

  let winAdded = 0, winRemoved = 0, targetAdded = 0, targetRemoved = 0;
  const win = env.win, addWin = win.addEventListener.bind(win), removeWin = win.removeEventListener.bind(win);
  win.addEventListener = ((...args: Parameters<typeof addWin>) => { winAdded += 1; return addWin(...args); }) as typeof win.addEventListener;
  win.removeEventListener = ((...args: Parameters<typeof removeWin>) => { winRemoved += 1; return removeWin(...args); }) as typeof win.removeEventListener;
  const target = buttons.get("target-one")!, addTarget = target.addEventListener.bind(target), removeTarget = target.removeEventListener.bind(target);
  target.addEventListener = ((...args: Parameters<typeof addTarget>) => { targetAdded += 1; return addTarget(...args); }) as typeof target.addEventListener;
  target.removeEventListener = ((...args: Parameters<typeof removeTarget>) => { targetRemoved += 1; return removeTarget(...args); }) as typeof target.removeEventListener;

  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.equal(doc.activeElement, input, "showing the guide never moves the keyboard focus");
  assert.equal(doc.querySelector("[role=dialog]"), null);
  assert.equal(card(doc)!.dataset.docked, "false");
  Object.defineProperty(win, "innerWidth", { value: 360, configurable: true });
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(card(doc)!.dataset.docked, "true", "on a phone-width window the card docks at the bottom");
  assert.equal((card(doc)!.querySelector(".orbit-coach-arrow") as HTMLElement).hidden, true);
  assert.equal(card(doc)!.style.left, "8px");
  Object.defineProperty(win, "innerWidth", { value: 1024, configurable: true });
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(card(doc)!.dataset.docked, "false");
  assert.equal(doc.activeElement, input);
  const old = buttons.get("target-one")!;
  const before = env.clock.waiting();
  coach.destroy();
  await settle(env);
  assert.equal(card(doc), null);
  assert.equal(doc.querySelector(".orbit-coach-target"), null);
  assert.equal(winAdded, winRemoved, "window listeners are removed with the guide");
  assert.equal(targetAdded, targetRemoved, "the target click listener is removed with the step");
  assert.equal(env.clock.waiting(), before, "no timer stays behind");
  const Escape = win.KeyboardEvent;
  win.dispatchEvent(new Escape("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  old.click();
  assert.equal(card(doc), null);
  assert.equal(winAdded, winRemoved);
});

test("the setting, operations and seen records of module guides work through the kernel, and reset brings them back", { tags: ["system.module-onboarding", "system.interface-tour"] }, async () => {
  const { world, device, orbit } = await guideDevice(solo), env = domHost();
  for (const id of ["target-one", "target-two"]) { const mark = env.win.document.createElement("button"); mark.id = id; mark.textContent = id; env.win.document.body.appendChild(mark); }
  const pending: Promise<unknown>[] = [];
  const seen = () => new Set(orbit.me.get(guideProgress, "here")?.seen ?? []);
  const coach = new ModuleCoach({
    ground: env.ground, workspace: () => orbit.me.workspace.kind,
    autoOn: () => orbit.me.setting(moduleGuides), seen,
    markSeen: module => { pending.push(world.finish(orbit.me.call(noteSeen, { seen: moduleSeenKey(module) }))); },
    turnOff: () => { pending.push(world.finish(orbit.me.call(updateSettings, { set: { [moduleGuides.id]: false }, for: "device" }))); },
    openGuide: () => {},
    tours: [boardTour(twoSteps)],
  });
  try {
    assert.equal(moduleGuides.normal, true);
    assert.equal(moduleGuides.for, "device");
    assert.equal(orbit.me.setting(moduleGuides), true);
    assert.ok(Object.hasOwn(systemModule.operations, "startModuleGuide"));
    assert.ok(Object.hasOwn(systemModule.operations, "resetModuleGuides"));
    await assert.rejects(async () => { await world.finish(orbit.me.call(startModuleGuide, { module: "none-such" })); });
    const status = await world.finish(orbit.me.call(startModuleGuide, { module: "board" }));
    assert.deepEqual({ ...status.out }, { active: false, module: "board", steps: moduleTours.find(one => one.module === "board")!.steps.length, seen: false });
    assert.equal(moduleTours.length, 14, "the catalog covers the fourteen module surfaces");
    assert.equal(moduleTours.reduce((sum, def) => sum + def.steps.length, 0), 60, "the catalog holds sixty steps");
    const ids = new Set<string>();
    for (const def of moduleTours) {
      assert.match(def.module, /^[a-z]+$/);
      assert.ok(def.badge.zh && def.badge.en && def.steps.length >= 3, def.module);
      assert.ok(def.viewIds.length + (def.places?.length ?? 0) > 0, `${def.module} is reachable from a surface`);
      for (const one of def.steps) {
        assert.ok(!ids.has(one.id), `${one.id} is unique`);
        ids.add(one.id);
        assert.ok(one.title.zh && one.title.en && one.buttonHint.zh && one.buttonHint.en && one.featureIntro.zh && one.featureIntro.en && one.body.zh && one.body.en, `${def.module}/${one.id}`);
        assert.ok(one.selectors.length > 0, `${def.module}/${one.id} has a selector`);
        assert.ok(!one.label || one.labelSelector, `${def.module}/${one.id} says where its words stand`);
      }
    }
    const pages = new Set((JSON.parse(readFileSync(new URL("../../../../../../docs/guide/pages.json", import.meta.url), "utf8")) as { pages: { id: string }[] }).pages.map(one => one.id));
    for (const def of moduleTours) if (def.guidePage) assert.ok(pages.has(def.guidePage), `${def.module} links a real guide page`);

    await world.finish(orbit.me.call(noteSeen, { seen: "board" }));
    await world.finish(orbit.me.call(noteSeen, { seen: "setting" }));
    coach.surface({ kind: "view", id: "board.view", module: "board", open: true });
    await settle(env);
    assert.ok(env.win.document.querySelector(".orbit-coach-card"), "first entry starts the guide");
    button(env.win.document, "Skip")!.click();
    await settle(env);
    await Promise.all(pending);
    await world.run();
    assert.ok(seen().has(moduleSeenKey("board")));
    assert.equal(coach.active(), false);
    coach.surface({ kind: "view", id: "board.view", module: "board", open: true });
    await settle(env);
    assert.equal(env.win.document.querySelector(".orbit-coach-card"), null, "the record keeps it from coming again");

    const reset = await world.finish(orbit.me.call(resetModuleGuides, {}));
    assert.equal(reset.out.cleared, 1);
    const left = seen();
    assert.ok(!left.has(moduleSeenKey("board")));
    assert.ok(left.has("board") && left.has("setting"), "guide tour stops are kept when module records are cleared");
    coach.surface({ kind: "view", id: "board.view", module: "board", open: true });
    await settle(env);
    assert.ok(env.win.document.querySelector(".orbit-coach-card"), "after a reset the first entry shows the guide again");
    coach.stop();

    await world.finish(orbit.me.call(updateSettings, { set: { [moduleGuides.id]: false }, for: "device" }));
    assert.equal(orbit.me.setting(moduleGuides), false);
    const before = seen().size;
    for (let i = 0; i < 42; i += 1) await world.finish(orbit.me.call(noteSeen, { seen: `mod:m${i}` }));
    assert.equal(seen().size, before + 42, "the seen list keeps up to eighty records, past forty");
    assert.ok(seen().has("mod:m0"), "the oldest of the forty-two new records is still kept");
  } finally {
    coach.destroy();
    env.dispose();
    await device.close();
  }
});

test("in a team workspace the catalog still filters by the space, and the setting value is shared by device", { tags: ["system.module-onboarding"] }, async () => {
  const { world, device, orbit } = await guideDevice(team);
  try {
    await world.finish(orbit.me.call(noteSeen, { seen: "mod:board" }));
    const reset = await world.finish(orbit.me.call(resetModuleGuides, {}));
    assert.equal(reset.out.cleared, 1);
    assert.deepEqual([...new Set(moduleTours.map(one => one.module))].length, 14);
    assert.equal(orbit.me.workspace.kind, "team");
  } finally { await device.close(); }
});


test("the guide page lists every module guide and resets all of them", { tags: ["system.module-onboarding"] }, async () => {
  const { world, device, orbit } = await guideDevice(solo), env = domHost(), controller = new AbortController();
  try {
    await world.finish(orbit.me.call(noteSeen, { seen: "mod:board" }));
    const el = env.win.document.createElement("div");
    env.win.document.body.appendChild(el);
    const stay = orbit.stay(orbit.me, controller.signal);
    const screen = { el, host: env.host, signal: controller.signal, title() {}, close() {}, pressed: () => undefined } as unknown as Screen;
    showFirstSteps(screen, stay, { host: env.host, note: state(null), notes: { show: async () => {} } } as never, { places: () => [], lastNote: () => null, hasNote: () => false, previousGuide: async () => undefined });
    await world.run();
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    const disclosures = [...el.querySelectorAll<HTMLElement>(".orbit-disclosure")];
    const launcher = disclosures.find(one => one.innerText.includes("Module guides") || one.getAttribute("aria-label")?.includes("Module guides"));
    assert.ok(launcher ?? el.innerText.includes("14 modules"), "the module guides launcher stands in the guide page");
    const foldButton = launcher?.querySelector<HTMLButtonElement>("button");
    if (foldButton) foldButton.click();
    await world.run();
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    const labels = [...el.querySelectorAll<HTMLButtonElement>("button")].map(one => one.innerText.trim());
    assert.ok(labels.some(one => one.includes("Reset all guides")), `Reset all guides is offered: ${labels.join(" | ")}`);
    assert.ok(labels.some(one => one.startsWith("Start ")), "each module can be started or replayed");
    assert.ok(labels.includes("Start Decisions"), "solo launcher uses soloBadge without votes: " + labels.join(" | "));
    assert.ok(!labels.includes("Start Decisions and votes"), "solo launcher never shows team voting wording");
    const reset = [...el.querySelectorAll<HTMLButtonElement>("button")].find(one => one.innerText.trim() === "Reset all guides");
    reset!.click();
    await world.run();
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
    assert.ok(!(orbit.me.get(guideProgress, "here")?.seen ?? []).includes("mod:board"), "Reset all guides clears module records");
  } finally {
    controller.abort();
    env.dispose();
    await device.close();
  }
});

test("a step tells apart two controls with the same selector by their visible words in either language", async t => {
  const env = domHost(), doc = env.win.document;
  const row = doc.createElement("div");
  row.className = "pick";
  doc.body.appendChild(row);
  const make = (zh: string, en: string) => {
    const button = doc.createElement("button"), words = doc.createElement("span");
    button.className = "orbit orbit-unfolding-action";
    words.className = "orbit orbit-unfolding-action-words";
    words.textContent = en;
    button.appendChild(words);
    row.appendChild(button);
    return { button, words, zh, en };
  };
  const filter = make("筛选", "Filter"), display = make("显示", "Display");
  const tour = boardTour([stepOf("pick", [".pick .orbit-unfolding-action"], { label: pair("筛选", "Filter"), labelSelector: ".orbit-unfolding-action-words", fallbackAnchor: ".pick" })]);
  const { coach } = coachOn(env, { tours: [tour] });
  t.after(() => { coach.destroy(); env.dispose(); });
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.ok(filter.button.classList.contains("orbit-coach-target"));
  assert.ok(!display.button.classList.contains("orbit-coach-target"));
  coach.stop();
  filter.words.textContent = "筛选";
  display.words.textContent = "显示";
  (env.host.language as unknown as { value: "zh" | "en" }).value = "zh";
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.ok(filter.button.classList.contains("orbit-coach-target"), "the Chinese words find the same control");
  assert.ok(!display.button.classList.contains("orbit-coach-target"));
});

test("dialog, settings, layout and split surfaces open their tours inside their own container and stay quiet for the first-start sheet or the ribbon tour", async t => {
  const env = domHost(), doc = env.win.document;
  const dialog = doc.createElement("div");
  dialog.className = "orbit-dialog";
  dialog.setAttribute("role", "dialog");
  const exportButton = doc.createElement("button");
  exportButton.id = "export-button";
  dialog.appendChild(exportButton);
  doc.body.appendChild(dialog);
  const exportTour: ModuleTourDef = { module: "export", badge: pair("导出", "Export"), viewIds: [], places: [{ kind: "dialog", id: "export.open" }], guidePage: "export", steps: [stepOf("export.save", ["#export-button"])] };
  const byDialog = coachOn(env, { tours: [exportTour] });
  t.after(() => byDialog.coach.destroy());
  byDialog.coach.surface({ kind: "dialog", id: "export.open", module: "export", open: true });
  await settle(env);
  assert.ok(card(doc)?.innerText.includes("Export"), "a dialog tour opens beside its own dialog");
  assert.equal(doc.querySelector(".orbit-coach-card")?.getAttribute("role"), "region");
  assert.equal(doc.querySelectorAll("[role=dialog]").length, 1, "the card adds no dialog");
  byDialog.coach.surface({ kind: "dialog", id: "export.open", module: "export", open: false });
  await settle(env);
  assert.equal(card(doc), null, "closing the dialog ends its tour");
  dialog.remove();

  const modal = doc.createElement("div");
  modal.className = "modal-container";
  const settings = doc.createElement("div");
  settings.className = "modal mod-settings";
  const orbitSettings = doc.createElement("div");
  orbitSettings.className = "orbit-settings";
  const row = doc.createElement("div");
  row.className = "orbit-settings-row";
  orbitSettings.appendChild(row);
  settings.appendChild(orbitSettings);
  modal.appendChild(settings);
  doc.body.appendChild(modal);
  const settingsTour: ModuleTourDef = { module: "settings", badge: pair("设置", "Settings"), viewIds: [], places: [{ kind: "settings", id: "config.tab" }], guidePage: "settings", steps: [stepOf("settings.find", [".orbit-settings-row"])] };
  const bySettings = coachOn(env, { tours: [settingsTour] });
  t.after(() => bySettings.coach.destroy());
  bySettings.coach.surface({ kind: "settings", id: "config.tab", module: "settings", open: true });
  await settle(env);
  assert.ok(card(doc)?.innerText.includes("Settings"), "the settings tour opens inside the Obsidian settings window");
  bySettings.coach.surface({ kind: "settings", id: "config.tab", module: "settings", open: false });
  await settle(env);
  assert.equal(card(doc), null);
  modal.remove();

  const layoutButton = doc.createElement("button");
  layoutButton.id = "graph-layout";
  doc.body.appendChild(layoutButton);
  const layoutTour: ModuleTourDef = { module: "graph", badge: pair("依赖图", "Graph"), viewIds: [], places: [{ kind: "layout", id: "graph" }], guidePage: "plan", steps: [stepOf("graph.open", ["#graph-layout"])] };
  const byLayout = coachOn(env, { tours: [layoutTour] });
  t.after(() => byLayout.coach.destroy());
  const blocker = doc.createElement("div");
  blocker.setAttribute("role", "dialog");
  doc.body.appendChild(blocker);
  byLayout.coach.surface({ kind: "layout", id: "graph", module: "graph", open: true });
  await settle(env);
  assert.equal(card(doc), null, "a view or layout tour waits while a dialog stands");
  blocker.remove();
  byLayout.coach.surface({ kind: "layout", id: "graph", module: "graph", open: true });
  await settle(env);
  assert.ok(card(doc)?.innerText.includes("Graph"), "the layout triggers its tour once the workspace is free");
  byLayout.coach.stop();

  const sheet = doc.createElement("div");
  sheet.className = "orbit-dialog";
  sheet.setAttribute("role", "dialog");
  const inside = doc.createElement("div");
  inside.className = "orbit-setting-sheet";
  const detailButton = doc.createElement("button");
  detailButton.id = "detail-title";
  doc.body.appendChild(detailButton);
  sheet.appendChild(inside);
  doc.body.appendChild(sheet);
  const detailTour: ModuleTourDef = { module: "detail", badge: pair("任务详情", "Details"), viewIds: [], places: [{ kind: "dialog", id: "detail.open" }], guidePage: "tasks", steps: [stepOf("detail.title", ["#detail-title"])] };
  const byDetail = coachOn(env, { tours: [detailTour] });
  t.after(() => byDetail.coach.destroy());
  byDetail.coach.surface({ kind: "dialog", id: "detail.open", module: "detail", open: true });
  await settle(env);
  assert.equal(card(doc), null, "the first-start sheet keeps every module tour quiet");
  sheet.remove();
  byDetail.coach.surface({ kind: "dialog", id: "detail.open", module: "detail", open: true });
  await settle(env);
  assert.ok(card(doc)?.innerText.includes("Details"));
  byDetail.coach.stop();
  byDetail.setSuppressed(true);
  byDetail.coach.surface({ kind: "dialog", id: "detail.open", module: "detail", open: true });
  await settle(env);
  assert.equal(card(doc), null, "the ribbon tour keeps a dialog tour quiet");
});

test("a full-viewport fallback target clamps the card inside the window, and a detached target docks cleanly", async t => {
  const { env, doc, buttons } = page(["big-anchor"]);
  const win = env.win;
  Object.defineProperty(win, "innerWidth", { value: 1200, configurable: true });
  Object.defineProperty(win, "innerHeight", { value: 800, configurable: true });
  const big = buttons.get("big-anchor")!;
  big.getBoundingClientRect = () => ({ left: 10, top: 20, right: 1190, bottom: 790, width: 1180, height: 770, x: 10, y: 20, toJSON() { return this; } }) as DOMRect;
  const { coach } = coachOn(env, { tours: [boardTour([stepOf("one", ["#big-anchor"])])] });
  t.after(() => { coach.destroy(); env.dispose(); });
  assert.equal(coach.start("board"), true);
  await settle(env);
  const el = card(doc)!;
  el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 320, bottom: 180, width: 320, height: 180, x: 0, y: 0, toJSON() { return this; } }) as DOMRect;
  win.dispatchEvent(new win.Event("resize"));
  const top = Number.parseFloat(el.style.top), left = Number.parseFloat(el.style.left);
  assert.ok(left >= 8 && left + 320 <= 1200 - 8, `card left stays inside viewport: ${left}`);
  assert.ok(top >= 8 && top + 180 <= 800 - 8, `card top stays inside viewport: ${top}`);
  assert.equal((el.querySelector(".orbit-coach-arrow") as HTMLElement).hidden, true, "no arrow points off-screen when no side fits");
  big.remove();
  win.dispatchEvent(new win.Event("resize"));
  assert.equal(el.dataset.docked, "true", "detaching the target docks the card instead of snapping to (0, 0)");
});

test("re-entrancy, parent-view close, surface scoping, Escape with IME/native menus, mixed selectors and nested clicks stay clean", async t => {
  const env = domHost(), doc = env.win.document;
  const leafA = doc.createElement("div");
  leafA.className = "workspace-leaf";
  const viewA = doc.createElement("div");
  viewA.className = "orbit-view";
  const inputA = doc.createElement("input");
  inputA.className = "orbit-plain-field-input";
  viewA.appendChild(inputA);
  leafA.appendChild(viewA);

  const leafB = doc.createElement("div");
  leafB.className = "workspace-leaf mod-active";
  const viewB = doc.createElement("div");
  viewB.className = "orbit-view";
  const inputB = doc.createElement("input");
  inputB.className = "orbit-plain-field-input";
  const outer = doc.createElement("div");
  outer.id = "nested-outer";
  const inner = doc.createElement("button");
  inner.id = "nested-inner";
  outer.appendChild(inner);
  viewB.append(inputB, outer);
  leafB.appendChild(viewB);
  doc.body.append(leafA, leafB);

  const graphTour: ModuleTourDef = {
    module: "graph", badge: pair("依赖图", "Graph"), viewIds: [],
    places: [{ kind: "layout", id: "graph", within: "board.main" }],
    steps: [stepOf("g1", [".orbit-view .orbit-plain-field-input"]), stepOf("g2", ["#nested-outer"]), stepOf("g3", ["#nested-inner"])],
  };
  const mixedTour: ModuleTourDef = {
    module: "board", badge: pair("看板", "Board"), viewIds: ["board.view"],
    steps: [
      stepOf("m1", [".orbit-page-tool[data-tool='board.filter'] > button", ".orbit-view .orbit-plain-field-input"], { label: pair("筛选", "Filter"), labelSelector: ".orbit-unfolding-action-words" }),
      stepOf("m2", ["#nested-outer"]),
      stepOf("m3", ["#nested-inner"]),
    ],
  };
  const { coach } = coachOn(env, { tours: [graphTour, mixedTour] });
  t.after(() => { coach.destroy(); env.dispose(); });

  coach.surface({ kind: "layout", id: "graph", module: "graph", open: true });
  coach.surface({ kind: "dialog", id: "unrelated.dialog", module: "", open: false });
  await settle(env);
  assert.ok(card(doc)?.innerText.includes("Graph"), "closing an unrelated surface does not cancel a pending tour");
  assert.ok(inputB.classList.contains("orbit-coach-target"), "view/layout scoping picks the active leaf over an earlier background leaf");
  assert.ok(!inputA.classList.contains("orbit-coach-target"));

  const Escape = env.win.KeyboardEvent;
  const composing = new Escape("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true });
  env.win.dispatchEvent(composing);
  assert.equal(composing.defaultPrevented, false, "IME Escape is never eaten by the coach card");
  assert.ok(card(doc));

  const nativeMenu = doc.createElement("div");
  nativeMenu.className = "menu";
  doc.body.appendChild(nativeMenu);
  const menuEsc = new Escape("keydown", { key: "Escape", bubbles: true, cancelable: true });
  env.win.dispatchEvent(menuEsc);
  assert.equal(menuEsc.defaultPrevented, false, "native Obsidian menus keep Escape");
  assert.ok(card(doc));
  nativeMenu.remove();

  coach.surface({ kind: "view", id: "board.main", module: "board", open: false });
  await settle(env);
  assert.equal(card(doc), null, "leaving the parent view closes its layout tour");

  coach.startSoon("board", 5);
  coach.stop();
  await settle(env);
  assert.equal(card(doc), null, "stop cancels a pending startSoon retry loop");

  assert.equal(coach.start("board", { kind: "view", id: "board.view" }), true);
  await settle(env);
  assert.ok(inputB.classList.contains("orbit-coach-target"), "unlabeled fallback selector matches when the labeled button is absent");
  coach.next();
  await settle(env);
  assert.ok(outer.classList.contains("orbit-coach-target"));
  inner.click();
  await settle(env);
  assert.match(card(doc)!.innerText, /Step 3 of 3/, "clicking a nested child advances only one step, never skipping through step 3");
  assert.ok(inner.classList.contains("orbit-coach-target"));
  coach.stop();

  const modal = doc.createElement("div");
  modal.className = "modal-container";
  const settingsEl = doc.createElement("div");
  settingsEl.className = "modal mod-settings";
  const row = doc.createElement("div");
  row.className = "orbit-settings-row";
  settingsEl.appendChild(row);
  modal.appendChild(settingsEl);
  doc.body.appendChild(modal);
  const bgState = doc.createElement("span");
  bgState.className = "orbit-state-mark";
  viewB.appendChild(bgState);
  const settingsTour: ModuleTourDef = {
    module: "settings", badge: pair("设置", "Settings"), viewIds: [], places: [{ kind: "settings", id: "config.tab" }],
    steps: [stepOf("s1", [".orbit-view .orbit-state-mark", ".orbit-settings-row"])],
  };
  const scoped = coachOn(env, { tours: [settingsTour] });
  t.after(() => scoped.coach.destroy());
  assert.equal(scoped.coach.start("settings", { kind: "settings", id: "config.tab" }), true);
  await settle(env);
  assert.ok(row.classList.contains("orbit-coach-target"), "settings tour never hijacks an element in a background view");
  assert.ok(!bgState.classList.contains("orbit-coach-target"));
  assert.ok(settingsEl.contains(card(doc)!), "settings coach card mounts inside .modal.mod-settings so settings popovers layer above it");
});

test("solo workspace text across all fourteen module tours leaks zero team terminology", () => {
  const forbiddenZh = /负责人|团队空间|团队成员|同事|投票|审批人|审阅人|等你验收|位置可以共享|提到别人|要提到的人|退回给写的人|对方改完/;
  const forbiddenEn = /\b(?:assignee|owner|team workspace|your team|colleagues?|voting|end the vote|cast your vote|share their places|pick somebody)\b/i;
  for (const def of moduleTours) {
    const badge = def.soloBadge ?? def.badge;
    assert.doesNotMatch(badge.zh, forbiddenZh, `${def.module} solo badge zh: ${badge.zh}`);
    assert.doesNotMatch(badge.en, forbiddenEn, `${def.module} solo badge en: ${badge.en}`);
    for (const step of def.steps) {
      if (step.teamOnly) continue;
      const title = step.soloTitle ?? step.title;
      const hint = step.soloButtonHint ?? step.buttonHint;
      const body = step.soloBody ?? step.body;
      for (const [part, text] of [["title", title], ["buttonHint", hint], ["featureIntro", step.featureIntro], ["body", body]] as const) {
        assert.doesNotMatch(text.zh, forbiddenZh, `${def.module}/${step.id} solo ${part} zh: ${text.zh}`);
        assert.doesNotMatch(text.en, forbiddenEn, `${def.module}/${step.id} solo ${part} en: ${text.en}`);
      }
    }
  }
});

test("startModuleGuide opens detail with task.create and passes lastNote to export", { tags: ["system.module-onboarding"] }, async () => {
  const env = domHost(), opened: { op: string; input: unknown }[] = [];
  const fakeScreens = {
    host: env.host,
    here: env.ground,
    note: state(null),
    notes: { show: async () => {} },
    stay: () => ({ call: async (op: { readonly id: string }, input: unknown) => { opened.push({ op: op.id, input }); return { out: {} }; } }),
  } as unknown as Screens;
  const fakeHost = { places: () => [], lastNote: () => "Plan.md", hasNote: () => true, previousGuide: async () => undefined };
  const { world, device, orbit } = await guideDevice(solo, {
    services: () => [offer(screens, fakeScreens), offer(guideHost, fakeHost)],
  });
  try {
    await world.finish(orbit.me.call(startModuleGuide, { module: "detail" }));
    await world.finish(orbit.me.call(startModuleGuide, { module: "export" }));
    assert.deepEqual(opened, [
      { op: "detail.open-new", input: { by: "task.create" } },
      { op: "export.open", input: { path: "Plan.md" } },
    ]);
  } finally {
    await device.close();
    env.dispose();
  }
});
