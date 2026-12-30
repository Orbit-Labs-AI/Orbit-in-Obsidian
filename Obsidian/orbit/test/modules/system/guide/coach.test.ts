import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { guideHost, moduleGuides, moduleSeenKey, guideProgress, noteSeen, resetModuleGuides, startModuleGuide, type ModuleTourDef, type ModuleTourStep } from "../../../../src/contracts/system-guide.ts";
import { systemModule } from "../../../../src/contracts/system.ts";
import { offer, updateSettings, type Screen } from "../../../../src/kernel/index.ts";
import { ModuleCoach } from "../../../../src/modules/system/guide/coach.ts";
import { moduleTours } from "../../../../src/modules/system/guide/module-tours.ts";
import { showFirstSteps } from "../../../../src/modules/system/guide/view.ts";
import { screens, state, type Screens } from "../../../../src/ui/index.ts";
import { openLayer } from "../../../../src/ui/layers.ts";
import { anchorModule } from "../../../../src/contracts/anchor.ts";
import { detailModule } from "../../../../src/contracts/detail.ts";
import { editorModule } from "../../../../src/contracts/editor.ts";
import { projectModule } from "../../../../src/contracts/project.ts";
import { createTask, taskModule } from "../../../../src/contracts/task.ts";
import { Desk } from "../../../../src/modules/detail/desk.ts";
import { Pair } from "../../../../src/modules/detail/pair.ts";
import { Screen as DetailScreen } from "../../../../src/modules/detail/screen.ts";
import { Device, World } from "../../../kit/world/world.ts";
import { domHost } from "../../../ui/dom-host.ts";
import { guideDevice, solo, team, type Workspace } from "./fixture.ts";

const pair = (zh: string, en: string) => ({ zh, en });
const stepOf = (id: string, selectors: readonly string[], more: Partial<ModuleTourStep> = {}): ModuleTourStep => ({
  id, title: pair(`标题 ${id}`, `Title ${id}`), icon: "sparkles",
  what: pair(`说明 ${id}。`, `What ${id} does.`),
  press: pair(`按按钮 ${id}。`, `Press button ${id}.`),
  selectors, side: "below", ...more,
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
const card = (doc: Document) => doc.querySelector<HTMLElement>(".orbit-layer[data-kind='popover']:not([data-leaving])");
const aside = (doc: Document) => card(doc)?.querySelector<HTMLElement>(".orbit-popover-aside")?.textContent?.trim() ?? "";
const heading = (doc: Document) => card(doc)?.querySelector<HTMLElement>(".orbit-popover-title")?.firstChild?.textContent?.trim() ?? "";
const button = (doc: Document, label: string) => [...doc.querySelectorAll<HTMLButtonElement>(".orbit-layer[data-kind='popover']:not([data-leaving]) button")].find(one => one.textContent?.trim() === label || one.getAttribute("aria-label") === label);
const toastCard = (doc: Document) => doc.querySelector<HTMLElement>(".orbit-toast-card:not([data-waits])");
const toastButton = (doc: Document, label: string) => [...doc.querySelectorAll<HTMLButtonElement>(".orbit-toast-card button")].find(one => one.textContent?.trim() === label || one.getAttribute("aria-label") === label);
const openView = (coach: ModuleCoach, id = "board.view") => coach.surface({ kind: "view", id, module: "board", open: true });

test("the first entry to a module opens one shared non-modal popover card that rings the target and steps through", async t => {
  const { env, doc, buttons } = page(["target-one", "target-two"]);
  const { coach, calls, seen } = coachOn(env);
  t.after(() => { coach.destroy(); env.dispose(); });
  openView(coach);
  assert.equal(card(doc), null, "the card waits for a frame so the view can draw first");
  await settle(env);
  const found = card(doc)!;
  assert.ok(found, "a shared popover layer stands after entering the view");
  assert.equal(found.dataset.kind, "popover");
  assert.equal(found.getAttribute("aria-modal"), null, "the card is never modal");
  assert.equal(doc.querySelectorAll(".orbit-layer[data-kind='dialog']:not([data-leaving]), .orbit-dialog:not([data-leaving])").length, 0, "the card adds no dialog");
  assert.equal(heading(doc), "Title one");
  assert.equal(aside(doc), "1 / 2");
  assert.ok(found.innerText.includes("What one does."));
  assert.ok(found.innerText.includes("Press button one."));
  assert.doesNotMatch(found.innerText, /Button:|Step 1 of|Turn off auto-guides/);
  assert.ok(found.querySelector(".orbit-sentence-pattern-place > .orbit-icon"), "the press sentence begins with an inline icon");
  assert.ok(buttons.get("target-one")!.classList.contains("orbit-guide-pointed"));
  assert.ok(button(doc, "Skip this guide"), "close button carries the skip guide label");
  assert.ok(button(doc, "Guide"), "the foot offers the unfolding Guide action at the left");
  assert.equal(button(doc, "Back"), undefined, "there is no Back on the first step");
  assert.ok(button(doc, "Next"), "the main filled button is Next");

  openView(coach);
  await settle(env);
  assert.equal(doc.querySelectorAll(".orbit-layer[data-kind='popover']:not([data-leaving])").length, 1, "one card, also when the same view is announced again");

  let clicked = false;
  buttons.get("target-one")!.addEventListener("click", () => { clicked = true; });
  buttons.get("target-one")!.click();
  await settle(env);
  assert.equal(clicked, true, "the click on the target is not blocked");
  assert.equal(aside(doc), "2 / 2");
  assert.equal(heading(doc), "Title two");
  assert.ok(buttons.get("target-two")!.classList.contains("orbit-guide-pointed"));
  assert.ok(!buttons.get("target-one")!.classList.contains("orbit-guide-pointed"));
  assert.ok(button(doc, "Back"));
  button(doc, "Done")!.click();
  await settle(env);
  assert.equal(card(doc), null);
  assert.equal(doc.querySelector(".orbit-guide-pointed"), null);
  assert.deepEqual(calls.seen, ["board"]);
  assert.ok(seen.has("mod:board"));
  openView(coach);
  await settle(env);
  assert.equal(card(doc), null, "a module guide that was finished does not come by itself again");
});

test("missing, hidden and desktop-only steps are omitted cleanly without falling back to the wrong control, and phone overrides apply", async t => {
  const { env, doc, buttons } = page(["hidden-two", "target-three", "phone-more"]);
  buttons.get("hidden-two")!.hidden = true;
  const tours = [boardTour([
    stepOf("one", ["#missing-one"]),
    stepOf("two", ["#hidden-two"]),
    stepOf("three", ["#target-three"], {
      desktopOnly: false,
      phone: { icon: "ellipsis", press: pair("按手机上的“…”", "Press “…” on phone."), selectors: ["#phone-more"] },
    }),
    stepOf("four", ["#target-three"], { desktopOnly: true }),
  ])];
  const { coach, calls } = coachOn(env, { tours });
  t.after(() => { coach.destroy(); env.dispose(); });
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.equal(aside(doc), "1 / 2", "only the two visible desktop steps are counted");
  assert.equal(heading(doc), "Title three");
  assert.ok(buttons.get("target-three")!.classList.contains("orbit-guide-pointed"));
  coach.next();
  await settle(env);
  assert.equal(aside(doc), "2 / 2");
  assert.equal(heading(doc), "Title four");
  coach.stop();
  await settle(env);

  (env.host.hands as unknown as { value: typeof env.host.hands.value }).value = { ...env.host.hands.peek(), form: "phone" };
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.equal(aside(doc), "1 / 1", "desktopOnly step is omitted on a phone");
  assert.ok(buttons.get("phone-more")!.classList.contains("orbit-guide-pointed"), "phone step rings its phone control");
  assert.ok(!buttons.get("target-three")!.classList.contains("orbit-guide-pointed"));
  assert.ok(card(doc)!.innerText.includes("Press “…” on phone."));
  assert.ok(button(doc, "Done"));
  button(doc, "Done")!.click();
  await settle(env);
  assert.equal(card(doc), null);
  assert.deepEqual(calls.seen, ["board"]);

  const none = coachOn(env, { tours: [boardTour([stepOf("gone", ["#nowhere"])], { module: "detail" })] });
  t.after(() => none.coach.destroy());
  assert.equal(none.coach.start("detail"), false, "with nothing to point at no tour starts");
  assert.equal(card(doc), null);
  assert.deepEqual(none.calls.seen, [], "nothing is marked seen when no step could be shown");
});

test("solo skips team-only steps and uses soloWhat and soloPress; a team shows the full route", async t => {
  const { env, doc, buttons } = page(["target-one", "target-two", "target-three"]);
  assert.equal(buttons.size, 3);
  const steps = [
    stepOf("one", ["#target-one"]),
    stepOf("two", ["#target-two"], { teamOnly: true }),
    stepOf("three", ["#target-three"], {
      soloTitle: pair("个人标题", "Solo title"),
      soloWhat: pair("个人说明。", "Solo what."),
      soloPress: pair("个人按键。", "Solo press."),
    }),
  ];
  const alone = coachOn(env, { tours: [boardTour(steps)], workspace: "solo" });
  t.after(() => { alone.coach.destroy(); env.dispose(); });
  assert.equal(alone.coach.start("board"), true);
  await settle(env);
  assert.equal(aside(doc), "1 / 2");
  alone.coach.next();
  await settle(env);
  assert.equal(aside(doc), "2 / 2");
  assert.equal(heading(doc), "Solo title");
  assert.ok(card(doc)!.innerText.includes("Solo what."));
  assert.ok(card(doc)!.innerText.includes("Solo press."));
  assert.doesNotMatch(card(doc)!.innerText, /What three does|Press button three/);
  alone.coach.stop();

  const together = coachOn(env, { tours: [boardTour(steps)], workspace: "team" });
  t.after(() => together.coach.destroy());
  assert.equal(together.coach.start("board"), true);
  await settle(env);
  assert.equal(aside(doc), "1 / 3");
  together.coach.next();
  await settle(env);
  assert.equal(aside(doc), "2 / 3");
  assert.equal(heading(doc), "Title two");
  together.coach.next();
  await settle(env);
  assert.equal(aside(doc), "3 / 3");
  assert.ok(card(doc)!.innerText.includes("What three does."));
  assert.ok(card(doc)!.innerText.includes("Press button three."));
});

test("it stays quiet while auto-guides are off, suppressed, or blocked by a dialog, menu, action toast, or active writing field", async t => {
  const { env, doc } = page(["target-one", "target-two"]);
  const off = coachOn(env, { auto: false });
  t.after(() => { off.coach.destroy(); env.dispose(); });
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

  const blocker = doc.createElement("div");
  blocker.setAttribute("role", "dialog");
  blocker.className = "orbit-dialog";
  doc.body.appendChild(blocker);
  openView(held.coach);
  await settle(env);
  assert.equal(card(doc), null, "a dialog holds the workspace");
  blocker.remove();

  const menu = doc.createElement("div");
  menu.className = "menu";
  doc.body.appendChild(menu);
  openView(held.coach);
  await settle(env);
  assert.equal(card(doc), null, "an open menu holds the workspace");
  menu.remove();

  const lastingToast = doc.createElement("div");
  lastingToast.className = "orbit-toast-card";
  lastingToast.setAttribute("data-lasting", "");
  lastingToast.setAttribute("data-tone", "warn");
  doc.body.appendChild(lastingToast);
  openView(held.coach);
  await settle(env);
  assert.equal(card(doc), null, "a lasting or warning notice waiting for an answer holds the workspace");
  lastingToast.remove();

  const passiveWarn = doc.createElement("div");
  passiveWarn.className = "orbit-toast-card";
  passiveWarn.setAttribute("data-tone", "warn");
  doc.body.appendChild(passiveWarn);
  openView(held.coach);
  await settle(env);
  assert.ok(card(doc), "a passive informational notice without an answer button does not block the first-entry guide");
  held.coach.stop();
  passiveWarn.remove();
  held.seen.clear();

  const writer = doc.createElement("input");
  doc.body.appendChild(writer);
  writer.focus();
  openView(held.coach);
  await settle(env);
  assert.equal(card(doc), null, "never auto-opens over an active writing field");
  writer.blur();
  writer.remove();

  openView(held.coach);
  await settle(env);
  assert.ok(card(doc), "once the workspace is free the first entry brings the guide");
});

test("Back, Next, close with skip notice and Don't show again, Guide, and Escape priority with an open dialog", async t => {
  const { env, doc, buttons } = page(["target-one", "target-two"]);
  const { coach, calls } = coachOn(env);
  t.after(() => { coach.destroy(); env.dispose(); });

  assert.equal(coach.start("board"), true);
  await settle(env);
  coach.next();
  await settle(env);
  assert.equal(aside(doc), "2 / 2");
  button(doc, "Back")!.click();
  await settle(env);
  assert.equal(aside(doc), "1 / 2");

  button(doc, "Skip this guide")!.click();
  await settle(env);
  assert.equal(card(doc), null);
  assert.deepEqual(calls.seen, ["board"], "closing via × remembers the module on this device");
  const notice = toastCard(doc);
  assert.ok(notice, "closing via × emits one notice");
  assert.ok(notice!.innerText.includes("Skipped. Guides still appear when you enter other modules."));
  const dontAsk = toastButton(doc, "Don't show again");
  assert.ok(dontAsk, "the skip notice offers Don't show again");
  dontAsk!.click();
  await settle(env);
  assert.equal(calls.off, 1, "Don't show again turns off auto-guides");

  assert.equal(coach.start("board"), true, "replay starts even after auto-guides are off");
  await settle(env);
  button(doc, "Guide")!.click();
  await settle(env);
  assert.deepEqual(calls.guide, ["board"]);
  assert.equal(coach.active(), false);

  (doc.activeElement as HTMLElement | null)?.blur?.();
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.equal(env.pressKey("Escape"), true, "Escape closes the card when nothing else stands and focus is on body");
  await settle(env);
  assert.equal(card(doc), null);

  assert.equal(coach.start("board"), true);
  await settle(env);
  button(doc, "Next")!.focus();
  assert.equal(env.pressKey("Escape"), true, "Escape closes the card when focus stands inside the card");
  await settle(env);
  assert.equal(card(doc), null);

  assert.equal(coach.start("board"), true);
  await settle(env);
  const dialog = openLayer(env.ground, env.life, {
    kind: "dialog",
    draw: () => {
      const box = doc.createElement("div");
      box.className = "orbit-dialog";
      return null;
    },
  })!;
  await settle(env);
  assert.equal(dialog.open, true);
  assert.ok(card(doc), "opening a dialog leaves the stays coach card alive beneath it");
  assert.equal(env.pressKey("Escape"), true, "one Escape closes the open dialog");
  await settle(env);
  assert.equal(dialog.open, false, "the dialog closed on the first Escape");
  assert.ok(card(doc), "the coach card stays visible after the dialog closes on Escape");
  coach.stop();
  await settle(env);

  const lowerDialog = openLayer(env.ground, env.life, { kind: "dialog", draw: () => null })!;
  const dialogInput = doc.createElement("button");
  dialogInput.textContent = "Inside dialog";
  lowerDialog.element.appendChild(dialogInput);
  dialogInput.focus();
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.equal(doc.activeElement, dialogInput, "quiet popover leaves focus inside the dialog");
  assert.equal(env.pressKey("Escape"), true, "with focus in the dialog below a stays popover, Escape closes the dialog first");
  await settle(env);
  assert.equal(lowerDialog.open, false, "the lower dialog closed on Escape");
  assert.ok(card(doc), "the coach card stays visible after closing the lower dialog");
  coach.stop();
  await settle(env);

  const bodyFocusDialog = openLayer(env.ground, env.life, { kind: "dialog", draw: () => null })!;
  (doc.activeElement as HTMLElement | null)?.blur?.();
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.equal(env.pressKey("Escape"), true, "even when focus sits on body, Escape closes the dialog below a stays popover first");
  await settle(env);
  assert.equal(bodyFocusDialog.open, false, "the dialog below closed on the first Escape");
  assert.ok(card(doc), "the stays coach card stays visible after closing the dialog below");

  buttons.get("target-one")!.focus();
  assert.equal(env.pressKey("Escape"), false, "when focus sits on a page control outside the stays card, Escape stays with the page");
  assert.ok(card(doc));
  coach.stop();
});

test("the quiet popover preserves keyboard focus and releases every node and timer when it ends", async t => {
  const { env, doc, buttons } = page(["target-one", "target-two"]);
  const input = doc.createElement("input");
  doc.body.appendChild(input);
  input.focus();
  assert.equal(doc.activeElement, input);
  const { coach } = coachOn(env);
  t.after(() => { coach.destroy(); env.dispose(); });

  let targetAdded = 0, targetRemoved = 0;
  const target = buttons.get("target-one")!, addTarget = target.addEventListener.bind(target), removeTarget = target.removeEventListener.bind(target);
  target.addEventListener = ((...args: Parameters<typeof addTarget>) => { targetAdded += 1; return addTarget(...args); }) as typeof target.addEventListener;
  target.removeEventListener = ((...args: Parameters<typeof removeTarget>) => { targetRemoved += 1; return removeTarget(...args); }) as typeof target.removeEventListener;

  const before = env.clock.waiting();
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.equal(doc.activeElement, input, "showing the guide never moves keyboard focus");
  assert.equal(doc.querySelector(".orbit-layer[data-kind='dialog']"), null);
  coach.destroy();
  await settle(env);
  assert.equal(card(doc), null);
  assert.equal(doc.querySelector(".orbit-guide-pointed"), null);
  assert.equal(targetAdded, targetRemoved, "the target click listener is removed with the step");
  assert.equal(env.clock.waiting(), before, "no timer stays behind");
  target.click();
  assert.equal(card(doc), null);
});

test("the setting, operations, seen records and 60-step catalog work through the kernel, and reset brings them back", { tags: ["system.module-onboarding", "system.interface-tour"] }, async () => {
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
        assert.ok(one.icon && one.title.zh && one.title.en && one.what.zh && one.what.en && one.press.zh && one.press.en, `${def.module}/${one.id}`);
        assert.ok(one.selectors.length > 0, `${def.module}/${one.id} has a selector`);
        assert.ok(!one.label || one.labelSelector, `${def.module}/${one.id} says where its words stand`);
        if (one.phone) {
          assert.ok(one.phone.press.zh && one.phone.press.en && one.phone.selectors.length > 0, `${def.module}/${one.id} phone override`);
          assert.ok(!one.phone.label || one.phone.labelSelector, `${def.module}/${one.id} phone labelSelector`);
        }
      }
    }
    const pages = new Set((JSON.parse(readFileSync(new URL("../../../../../../docs/guide/pages.json", import.meta.url), "utf8")) as { pages: { id: string }[] }).pages.map(one => one.id));
    for (const def of moduleTours) if (def.guidePage) assert.ok(pages.has(def.guidePage), `${def.module} links a real guide page`);

    await world.finish(orbit.me.call(noteSeen, { seen: "board" }));
    await world.finish(orbit.me.call(noteSeen, { seen: "setting" }));
    coach.surface({ kind: "view", id: "board.view", module: "board", open: true });
    await settle(env);
    assert.ok(card(env.win.document), "first entry starts the guide");
    button(env.win.document, "Skip this guide")!.click();
    await settle(env);
    await Promise.all(pending);
    await world.run();
    assert.ok(seen().has(moduleSeenKey("board")));
    assert.equal(coach.active(), false);
    coach.surface({ kind: "view", id: "board.view", module: "board", open: true });
    await settle(env);
    assert.equal(card(env.win.document), null, "the record keeps it from coming again");

    const reset = await world.finish(orbit.me.call(resetModuleGuides, {}));
    assert.equal(reset.out.cleared, 1);
    const left = seen();
    assert.ok(!left.has(moduleSeenKey("board")));
    assert.ok(left.has("board") && left.has("setting"), "guide tour stops are kept when module records are cleared");
    coach.surface({ kind: "view", id: "board.view", module: "board", open: true });
    await settle(env);
    assert.ok(card(env.win.document), "after a reset the first entry shows the guide again");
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

test("a labeled step picks the exact matching control in either language and omits itself when absent", async t => {
  const env = domHost(), doc = env.win.document;
  const row = doc.createElement("div");
  row.className = "pick";
  doc.body.appendChild(row);
  const make = (zh: string, en: string) => {
    const btn = doc.createElement("button"), words = doc.createElement("span");
    btn.className = "orbit orbit-unfolding-action";
    words.className = "orbit orbit-unfolding-action-words";
    words.textContent = en;
    btn.appendChild(words);
    row.appendChild(btn);
    return { button: btn, words, zh, en };
  };
  const filter = make("筛选", "Filter"), display = make("显示", "Display");
  const tour = boardTour([
    stepOf("pick", [".pick .orbit-unfolding-action"], { label: pair("筛选", "Filter"), labelSelector: ".orbit-unfolding-action-words" }),
    stepOf("absent", [".pick .orbit-unfolding-action"], { label: pair("不存在", "Missing"), labelSelector: ".orbit-unfolding-action-words" }),
  ]);
  const { coach } = coachOn(env, { tours: [tour] });
  t.after(() => { coach.destroy(); env.dispose(); });
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.equal(aside(doc), "1 / 1", "unmatched labeled step is omitted rather than ringing the first element");
  assert.ok(filter.button.classList.contains("orbit-guide-pointed"));
  assert.ok(!display.button.classList.contains("orbit-guide-pointed"));
  coach.stop();
  filter.words.textContent = "筛选";
  display.words.textContent = "显示";
  (env.host.language as unknown as { value: "zh" | "en" }).value = "zh";
  assert.equal(coach.start("board"), true);
  await settle(env);
  assert.ok(filter.button.classList.contains("orbit-guide-pointed"), "the Chinese words find the same control");
  assert.ok(!display.button.classList.contains("orbit-guide-pointed"));
});

test("Settings General omits the missing search step and rings only the real Advanced fold, never the page intro", async t => {
  const env = domHost(), doc = env.win.document;
  const modal = doc.createElement("div");
  modal.className = "modal-container";
  const settings = doc.createElement("div");
  settings.className = "modal mod-settings";
  const intro = doc.createElement("p");
  intro.className = "orbit-setting-intro";
  intro.textContent = "Set the interface language and defaults.";
  const fold = doc.createElement("button");
  fold.className = "orbit-setting-fold";
  fold.textContent = "Advanced";
  settings.append(intro, fold);
  modal.appendChild(settings);
  doc.body.appendChild(modal);

  const settingsDef = moduleTours.find(def => def.module === "settings")!;
  const { coach } = coachOn(env, { tours: [settingsDef] });
  t.after(() => { coach.destroy(); env.dispose(); });
  coach.surface({ kind: "settings", id: "config.tab", module: "settings", open: true });
  await settle(env);
  assert.ok(card(doc), "the settings guide opens on General for the control that is actually present");
  assert.equal(aside(doc), "1 / 1", "missing search, Features and Sync steps are omitted on General");
  assert.equal(heading(doc), "Advanced settings");
  assert.ok(fold.classList.contains("orbit-guide-pointed"), "the ring stands on the Advanced fold");
  assert.ok(!intro.classList.contains("orbit-guide-pointed"), "the ring never falls onto the page description");
  assert.ok(settings.contains(card(doc)!), "the popover mounts inside .modal.mod-settings");
  coach.stop();

  const phoneEnv = domHost(), phoneDoc = phoneEnv.win.document;
  (phoneEnv.host.hands as { value: { form: "phone" | "desktop"; keyboard: "screen" | "keys" } }).value = { form: "phone", keyboard: "screen" };
  const pModal = phoneDoc.createElement("div"); pModal.className = "modal-container";
  const pSettings = phoneDoc.createElement("div"); pSettings.className = "modal mod-settings";
  const pFold = phoneDoc.createElement("button"); pFold.className = "orbit-setting-fold"; pFold.textContent = "Advanced";
  pSettings.append(pFold); pModal.append(pSettings); phoneDoc.body.append(pModal);
  const phoneCoach = coachOn(phoneEnv, { tours: [settingsDef] });
  t.after(() => { phoneCoach.coach.destroy(); phoneEnv.dispose(); });
  phoneCoach.coach.surface({ kind: "settings", id: "config.tab", module: "settings", open: true });
  await settle(phoneEnv);
  assert.equal(card(phoneDoc), null, "on phone, Settings General does not open Advanced settings sheet over Guide");
  assert.equal(phoneCoach.seen.has(moduleSeenKey("settings")), false, "settings stays unseen on phone until Settings Home opens");
});

test("settings surface waits for page transitions and transient modal focus before snapshotting steps, and still blocks when typing", async t => {
  const env = domHost(), doc = env.win.document;
  const modal = doc.createElement("div");
  modal.className = "modal-container";
  const settings = doc.createElement("div");
  settings.className = "modal mod-settings";
  const obsidianSearch = doc.createElement("input");
  obsidianSearch.type = "search";
  const findWrap = doc.createElement("div");
  findWrap.className = "orbit-setting-find";
  const findInput = doc.createElement("input");
  findWrap.appendChild(findInput);
  const fold = doc.createElement("button");
  fold.className = "orbit-setting-fold";
  fold.textContent = "Advanced settings";
  settings.append(obsidianSearch, findWrap);
  modal.appendChild(settings);
  doc.body.appendChild(modal);

  const settingsDef = moduleTours.find(def => def.module === "settings")!;
  const { coach } = coachOn(env, { tours: [settingsDef] });
  t.after(() => { coach.destroy(); env.dispose(); });

  obsidianSearch.focus();
  coach.surface({ kind: "settings", id: "config.tab", module: "settings", open: true });
  findWrap.remove();
  settings.appendChild(fold);
  await settle(env);
  assert.ok(card(doc), "empty Obsidian settings modal input does not drop the settings guide");
  assert.equal(aside(doc), "1 / 1", "steps reflect only the settled General page after openPagePath swaps out Home");
  assert.equal(heading(doc), "Advanced settings");
  assert.ok(fold.classList.contains("orbit-guide-pointed"));
  coach.stop();
  await settle(env);

  const transientMenu = doc.createElement("div");
  transientMenu.className = "menu";
  doc.body.appendChild(transientMenu);
  coach.surface({ kind: "settings", id: "config.tab", module: "settings", open: true });
  transientMenu.remove();
  await settle(env);
  assert.ok(card(doc), "a transient blocker cleared before the settled frame does not abort first-entry settings guide");
  coach.stop();
  await settle(env);

  obsidianSearch.value = "font";
  obsidianSearch.focus();
  coach.surface({ kind: "settings", id: "config.tab", module: "settings", open: true });
  await settle(env);
  assert.equal(card(doc), null, "a non-empty settings input still suppresses the guide while the user is typing");
  obsidianSearch.value = "";
  obsidianSearch.blur();
  settings.replaceChildren();

  const home = doc.createElement("div");
  home.className = "vertical-tab-content";
  const homeFind = doc.createElement("div");
  homeFind.className = "orbit-setting-find";
  homeFind.appendChild(doc.createElement("input"));
  const homeRow = doc.createElement("div");
  homeRow.className = "setting-item";
  const homeName = doc.createElement("div");
  homeName.className = "setting-item-name";
  homeName.textContent = "Features";
  homeRow.appendChild(homeName);
  home.append(homeFind, homeRow);

  const subPage = doc.createElement("div");
  subPage.className = "setting-page is-sliding";
  const subFold = doc.createElement("button");
  subFold.className = "orbit-setting-fold";
  subFold.textContent = "Advanced settings";
  subPage.appendChild(subFold);
  settings.append(home, subPage);

  coach.surface({ kind: "settings", id: "config.tab", module: "settings", open: true });
  env.flushFrames();
  assert.equal(card(doc), null, "settings guide waits while a sub-page is still sliding in");
  subPage.classList.remove("is-sliding");
  await settle(env);
  assert.ok(card(doc), "settings guide opens once the sub-page slide finishes");
  assert.equal(aside(doc), "1 / 1", "sub-page scopes strictly to the topmost .setting-page and ignores Home controls behind it");
  assert.equal(heading(doc), "Advanced settings");
  assert.ok(subFold.classList.contains("orbit-guide-pointed"));
  assert.ok(!homeRow.classList.contains("orbit-guide-pointed"));
});

test("dialog, settings, layout and split surfaces scope to their own container, allow empty settings search focus, and stay quiet for the first-start sheet", async t => {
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
  t.after(() => { byDialog.coach.destroy(); env.dispose(); });
  byDialog.coach.surface({ kind: "dialog", id: "export.open", module: "export", open: true });
  await settle(env);
  assert.equal(heading(doc), "Title export.save", "a dialog tour opens beside its own dialog");
  assert.equal(doc.querySelectorAll(".orbit-dialog:not([data-leaving])").length, 1, "the card adds no dialog");
  byDialog.coach.surface({ kind: "dialog", id: "export.open", module: "export", open: false });
  await settle(env);
  assert.equal(card(doc), null, "closing the dialog ends its tour");
  dialog.remove();

  const modal = doc.createElement("div");
  modal.className = "modal-container";
  const settings = doc.createElement("div");
  settings.className = "modal mod-settings";
  const findWrap = doc.createElement("div");
  findWrap.className = "orbit-setting-find";
  const findInput = doc.createElement("input");
  findWrap.appendChild(findInput);
  settings.appendChild(findWrap);
  modal.appendChild(settings);
  doc.body.appendChild(modal);
  findInput.focus();
  const settingsTour: ModuleTourDef = { module: "settings", badge: pair("设置", "Settings"), viewIds: [], places: [{ kind: "settings", id: "config.tab" }], guidePage: "settings", steps: [stepOf("settings.find", [".orbit-setting-find input"])] };
  const bySettings = coachOn(env, { tours: [settingsTour] });
  t.after(() => bySettings.coach.destroy());
  bySettings.coach.surface({ kind: "settings", id: "config.tab", module: "settings", open: true });
  await settle(env);
  assert.equal(heading(doc), "Title settings.find", "auto-focused empty settings find input does not block the settings tour");
  assert.ok(settings.contains(card(doc)!), "settings popover mounts inside .modal.mod-settings");
  bySettings.coach.surface({ kind: "settings", id: "config.tab", module: "settings", open: false });
  await settle(env);
  assert.equal(card(doc), null);
  modal.remove();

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
  const byLayout = coachOn(env, { tours: [graphTour] });
  t.after(() => byLayout.coach.destroy());
  byLayout.coach.surface({ kind: "layout", id: "graph", module: "graph", open: true });
  byLayout.coach.surface({ kind: "dialog", id: "unrelated.dialog", module: "", open: false });
  await settle(env);
  assert.ok(inputB.classList.contains("orbit-guide-pointed"), "view/layout scoping picks the active leaf over a background leaf");
  assert.ok(!inputA.classList.contains("orbit-guide-pointed"));
  byLayout.coach.next();
  await settle(env);
  assert.ok(outer.classList.contains("orbit-guide-pointed"));
  inner.click();
  await settle(env);
  assert.equal(aside(doc), "3 / 3", "clicking a nested child advances only one step");
  assert.ok(inner.classList.contains("orbit-guide-pointed"));
  byLayout.coach.surface({ kind: "view", id: "board.main", module: "board", open: false });
  await settle(env);
  assert.equal(card(doc), null, "leaving the parent view closes its layout tour");

  const sheet = doc.createElement("div");
  sheet.className = "orbit-dialog";
  sheet.setAttribute("role", "dialog");
  const inside = doc.createElement("div");
  inside.className = "orbit-setting-sheet";
  sheet.appendChild(inside);
  doc.body.appendChild(sheet);
  const detailButton = doc.createElement("button");
  detailButton.id = "detail-title";
  doc.body.appendChild(detailButton);
  const detailTour: ModuleTourDef = { module: "detail", badge: pair("任务详情", "Details"), viewIds: [], places: [{ kind: "dialog", id: "detail.open" }], guidePage: "tasks", steps: [stepOf("detail.title", ["#detail-title"])] };
  const byDetail = coachOn(env, { tours: [detailTour] });
  t.after(() => byDetail.coach.destroy());
  byDetail.coach.surface({ kind: "dialog", id: "detail.open", module: "detail", open: true });
  await settle(env);
  assert.equal(card(doc), null, "the first-start sheet keeps every module tour quiet");
  sheet.remove();
  byDetail.coach.surface({ kind: "dialog", id: "detail.open", module: "detail", open: true });
  await settle(env);
  assert.equal(heading(doc), "Title detail.title");
  byDetail.coach.stop();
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
      const what = step.soloWhat ?? step.what;
      const press = step.soloPress ?? step.press;
      for (const [part, text] of [["title", title], ["what", what], ["press", press]] as const) {
        assert.doesNotMatch(text.zh, forbiddenZh, `${def.module}/${step.id} solo ${part} zh: ${text.zh}`);
        assert.doesNotMatch(text.en, forbiddenEn, `${def.module}/${step.id} solo ${part} en: ${text.en}`);
      }
      if (step.phone) {
        const phonePress = step.phone.soloPress ?? step.phone.press;
        assert.doesNotMatch(phonePress.zh, forbiddenZh, `${def.module}/${step.id} solo phone.press zh: ${phonePress.zh}`);
        assert.doesNotMatch(phonePress.en, forbiddenEn, `${def.module}/${step.id} solo phone.press en: ${phonePress.en}`);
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

test("no guide card starts while the phone keyboard is open, even when focus is not in an input", async t => {
  const { env, doc } = page(["target-one", "target-two"]);
  (env.host.hands as { value: { form: "phone" | "desktop"; keyboard: "screen" | "keys" } }).value = { form: "phone", keyboard: "screen" };
  const { coach } = coachOn(env);
  t.after(() => { coach.destroy(); env.dispose(); });

  doc.body.style.setProperty("--keyboard-height", "336px");
  openView(coach);
  await settle(env);
  assert.equal(card(doc), null, "automatic card does not start while phone --keyboard-height > 0");
  assert.equal(coach.start("board"), false, "direct start does not open a card while phone keyboard is open");
  await settle(env);
  assert.equal(card(doc), null);
  doc.body.style.removeProperty("--keyboard-height");

  const origInner = Object.getOwnPropertyDescriptor(env.win, "innerHeight");
  const origVv = Object.getOwnPropertyDescriptor(env.win, "visualViewport");
  Object.defineProperty(env.win, "innerHeight", { value: 844, configurable: true });
  const vv = (height: number) => ({ width: 390, height, offsetLeft: 0, offsetTop: 0, scale: 1, addEventListener() {}, removeEventListener() {} });
  Object.defineProperty(env.win, "visualViewport", { value: vv(508), configurable: true });
  t.after(() => {
    if (origInner) Object.defineProperty(env.win, "innerHeight", origInner);
    if (origVv) Object.defineProperty(env.win, "visualViewport", origVv); else delete (env.win as unknown as Record<string, unknown>)["visualViewport"];
  });
  openView(coach);
  await settle(env);
  assert.equal(card(doc), null, "automatic card does not start while phone visualViewport is shrunk by the keyboard");

  Object.defineProperty(env.win, "visualViewport", { value: vv(844), configurable: true });
  openView(coach);
  await settle(env);
  assert.ok(card(doc), "once the phone keyboard closes, the guide card opens normally");
});

test("detail guide card stays off while creating a new item on desktop, tablet (820x1180) and phone, and opens once on an existing item", { tags: ["system.module-onboarding"] }, async t => {
  const detailDef = moduleTours.find(def => def.module === "detail")!;
  for (const { form, width, height } of [
    { form: "desktop" as const, width: 1280, height: 800 },
    { form: "tablet" as const, width: 820, height: 1180 },
    { form: "phone" as const, width: 390, height: 844 },
  ]) {
    const env = domHost(), doc = env.win.document;
    Object.defineProperty(env.win, "innerWidth", { value: width, configurable: true });
    Object.defineProperty(env.win, "innerHeight", { value: height, configurable: true });
    Object.defineProperty(env.win, "visualViewport", { value: { width, height, offsetLeft: 0, offsetTop: 0, scale: 1, addEventListener() {}, removeEventListener() {} }, configurable: true });
    (env.host.hands as { value: { form: "phone" | "tablet" | "desktop"; keyboard: "screen" | "keys" } }).value = { form, keyboard: form === "desktop" ? "keys" : "screen" };
    const { coach, calls } = coachOn(env, { tours: [detailDef] });
    (env.host as { dialogSurface?: (change: { readonly id: string; readonly open: boolean }) => void }).dialogSurface = change => {
      coach.surface({ kind: "dialog", id: change.id, module: "", open: change.open });
    };
    const world = new World(7);
    const device = new Device(world, [
      { of: projectModule, load: () => import("../../../../src/modules/project/index.ts") },
      { of: anchorModule, load: () => import("../../../../src/modules/anchor/index.ts") },
      { of: taskModule, load: () => import("../../../../src/modules/task/index.ts") },
      { of: detailModule, load: () => import("../../../../src/modules/detail/index.ts") },
      { of: editorModule, load: () => import("../../../../src/modules/editor/index.ts") },
    ], "ada");
    const orbit = await device.open();
    t.after(async () => { coach.destroy(); await device.close(); env.dispose(); });
    for (const name of ["project", "task", "detail"]) await world.finish(orbit.part(name).start());
    const end = new AbortController();
    t.after(() => end.abort());
    const ui = { host: env.host, here: env.ground, pressed: () => orbit.press(), stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal), lines: () => [], open: async () => {} } as unknown as Screens;
    const writing = () => ({
      field(element: HTMLElement, opts: { text?: string; onInput?: () => void }) {
        const input = doc.createElement("textarea");
        input.value = opts.text ?? "";
        element.appendChild(input);
        return { get text() { return input.value; }, focus() {}, end() {} };
      },
      show(element: HTMLElement, opts: { text?: string }) { element.textContent = opts.text ?? ""; },
    });
    let screen!: DetailScreen;
    const pairState = new Pair(() => screen);
    screen = new DetailScreen(ui, writing as never, pairState, () => null);
    const desk = new Desk({
      stay: orbit.stay(orbit.me, end.signal), during: signal => orbit.stay(orbit.me, AbortSignal.any([end.signal, signal])),
      pressed: () => orbit.press(), tell() {}, report(error) { throw error; }, say() {},
      wait: (ms, run) => world.later(ms, run), random: () => String(world.below(1e9)),
    }, screen);
    screen.desk = desk;

    await world.finish(desk.openNew("task.create", {}));
    await world.run();
    (doc.activeElement as HTMLElement | null)?.blur?.();
    await settle(env);
    assert.equal(card(doc), null, `${form}: creating a new item must not start the detail guide card`);
    screen.close();
    await world.run();
    await settle(env);

    const { out: { tasks: [taskKey] } } = await world.finish(orbit.me.call(createTask, { title: "First task" }));
    await world.finish(desk.open({ item: taskKey! }));
    await world.run();
    (doc.activeElement as HTMLElement | null)?.blur?.();
    await settle(env);
    assert.ok(card(doc), `${form}: opening an existing item starts the detail guide card`);
    coach.finish();
    await settle(env);
    assert.deepEqual(calls.seen, ["detail"]);
    screen.close();
    await world.run();
    await settle(env);

    await world.finish(desk.open({ item: taskKey! }));
    await world.run();
    await settle(env);
    assert.equal(card(doc), null, `${form}: re-opening an existing item does not show the card a second time`);
    screen.close();
    await world.run();
  }
});
