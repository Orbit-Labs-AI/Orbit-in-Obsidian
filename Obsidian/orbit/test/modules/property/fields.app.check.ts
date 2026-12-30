// People and agents in Obsidian's own properties, in the real Obsidian with an isolated profile and vault: node test/modules/property/fields.app.check.ts [team|solo|phone|credit] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, otherWindow, pastFirstPage, walk } from "../../e2e/hand.ts";

export const appParts = ["team", "solo", "phone", "credit"] as const;
const { part: scenario, shots } = appCheckArgs(appParts), inTeam = scenario !== "solo", DELTA = "Projects/Delta.md", COAST = "Projects/Coast.md", TEMPLATE = "Templates/Meeting.md";
const body = "# Delta\n\nThe coast retreats two metres a year.\n";
const session = await openOrbitApp({ name: "property-" + scenario, deadlineMs: 110_000, seedFiles: {
  [DELTA]: `---\nadded: 2026-12-28\nAuthor:\n  - ben\n  - gus\nOwner: ben\nReviewer: []\nAgent:\n  - Claude Code · Opus 5.6\nproject: Estuary\n---\n${body}`,
  [COAST]: `---\nAuthor:\n  - marta\n---\n${body}`, [TEMPLATE]: "---\nAuthor:\n  - ben\n---\n",
} });
await installWith(session.pluginDir, "../../test/modules/property/page/inside.ts", "modules", true);
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, scenario + "-"));
const steps: [string, () => Promise<void>][] = [], step = (name: string, work: () => Promise<void>) => steps.push([name, work]);
const MOD = process.platform === "darwin" ? 4 : 2;

const row = (name: string) => `.workspace-leaf.mod-active .metadata-property[data-property-key="${name.toLowerCase()}"]`;
/** Who stands in a row, as it is read; null where the field is Obsidian's own. */
const named = (selector: string) => { const place = document.querySelector(`${selector} .orbit-property-place`); return place && [...place.querySelectorAll(".orbit-person-mark")].map(mark => [...mark.children].filter(part => part.getAttribute("aria-hidden") !== "true").map(part => part.textContent!.trim()).filter(Boolean).join(" ")); };
const says = (name: string, people: readonly string[] | null, at = hand) => at.until(`${name}: ${JSON.stringify(people)}`, (named: string, selector: string, wanted: string) => JSON.stringify((0, eval)(`(${named})`)(selector)) === wanted, String(named), row(name), JSON.stringify(people));
const inTitle = (seals: string | null) => hand.until(`the title: ${seals}`, (seals: string | null) => {
  const place = document.querySelector(".workspace-leaf.mod-active .view-header .orbit-property-place"), seen = place && [...place.querySelectorAll(".orbit-person-mark-seal")].map(one => one.textContent).join("");
  return seen === seals;
}, seals);
const open = async (path: string) => { await hand.run(async path => { const { workspace, vault } = (window as any).app; await workspace.getLeaf(false).openFile(vault.getFileByPath(path)); }, path); await hand.until(path, path => (window as any).app.workspace.activeLeaf.view.file?.path === path, path); };
const press = (name: string, at = hand) => at.reach(name, (selector: string) => document.querySelector(`${selector} .orbit-property-place button`), row(name));
const pick = (who: string, at = hand) => at.reach(who, (who: string) => [...document.querySelectorAll(".orbit-picker-list-option")].find(one => one.textContent!.includes(who)), who);
const onDisk = async (path: string, words: string) => { for (const end = Date.now() + 6000; Date.now() < end; await new Promise(done => setTimeout(done, 60))) if ((await readFile(join(session.vault, path), "utf8")).includes(words)) return; throw new Error(`${path} never said ${words}: ${await readFile(join(session.vault, path), "utf8")}`); };
const mode = (state: object) => hand.run(async state => { const { view } = (window as any).app.workspace.activeLeaf; await view.setState({ ...view.getState(), ...state }, { history: false }); }, state);
const focus = () => hand.run(() => { const at = document.activeElement as HTMLElement; return at.closest(".orbit-property-place") ? "value" : at.matches(".metadata-property") ? `row ${at.dataset["propertyKey"]}` : at.className; });

async function ready() {
  await hand.until("the kernel runs", () => (window as any).app?.plugins?.plugins?.orbit?.running);
  if (inTeam) {
    await hand.run(async () => {
      const { app } = window as any, { plugins, vault: { adapter } } = app;
      await adapter.mkdir("Collaboration"); await adapter.mkdir("Collaboration/team");
      await plugins.disablePlugin("orbit");
      let kept: any;
      Object.defineProperty(plugins.plugins, "orbit", { configurable: true, enumerable: true, get: () => kept, set: next => { if (next) next.setup.workspace = { kind: "team", name: "Crew" }; kept = next; } });
      await plugins.enablePlugin("orbit");
    });
    await hand.until("the kernel runs for a team", () => (window as any).app.plugins.plugins.orbit?.running?.orbit.me.workspace.kind === "team");
    await hand.until("the crew has verified its maintainer", () => (window as any).app.plugins.plugins.orbit.running.orbit.me.role() === "maintainer");
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.update"), { for: "team", set: { "guard.private-folder": "" } }, { press: orbit.press() });
      await orbit.still();
    });
  }
}

if (scenario === "credit") {
  const origin = async (word: string) => {
    await hand.until(word + " reported", word => (window as any).changes.some((e: any) => e.after.includes(word) && !e.before?.includes(word)), word);
    return hand.run(word => (window as any).changes.find((e: any) => e.after.includes(word) && !e.before?.includes(word)).origin, word);
  };
  step("a paste by a plugin is not typing", async () => {
    await open(COAST);
    await says("Author", ["Marta Silva"]);
    await hand.run(paths => {
      const w = window as any, { app } = w;
      const bridge = app.plugins.plugins.orbit.services.bridge, emit = bridge.emit;
      w.changes = [];
      bridge.emit = (signal: any, value: any) => {
        if (signal.id === "host.pageChanged" && paths.includes(value.path)) w.changes.push(value);
        return emit(signal, value);
      };
      const cm = app.workspace.activeEditor.editor.cm, from = cm.state.doc.length;
      cm.focus();
      cm.dispatch({ changes: { from, insert: "Plugin." }, userEvent: "input.paste", selection: { anchor: from + 7 } });
    }, [COAST, DELTA]);
    assert.equal((await origin("Plugin.")).is, "other");
  });
  step("typed words add credit; one editor undo removes it", async () => {
    await open(DELTA);
    await says("Author", ["Ben Lind", "Gus Nan left the team"]);
    await hand.run(() => {
      const cm = (window as any).app.workspace.activeEditor.editor.cm;
      cm.dispatch({ selection: { anchor: cm.state.doc.length } });
      cm.focus();
    });
    await hand.type(" Draft.");
    assert.deepEqual(await origin("Draft."), { is: "typed" });
    await says("Author", ["Ben Lind", "Gus Nan left the team", "Ada Okafor"]);
    await hand.picture("typed");
    await hand.key("z", "KeyZ", 90, MOD);
    await hand.until("undo reported", () => (window as any).changes.some((e: any) => e.before?.includes("Draft.") && !e.after.includes("Draft.")));
    const undo = await hand.run(() => (window as any).changes.find((e: any) => e.before?.includes("Draft.") && !e.after.includes("Draft.")));
    assert.deepEqual(undo.origin, { is: "typed", history: true });
    assert.ok(undo.after.endsWith(body));
    await says("Author", ["Ben Lind", "Gus Nan left the team"]);
  });
  step("a trusted paste is marked as pasted and credited", async () => {
    await hand.run(() => {
      const cm = (window as any).app.workspace.activeEditor.editor.cm;
      cm.focus();
      const data = new DataTransfer();
      data.setData("text/plain", " Pasted.");
      window.addEventListener("paste", event => { Object.defineProperty(event, "clipboardData", { value: data }); }, { capture: true, once: true });
    });
    await session.host.cdp!.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "v", code: "KeyV", modifiers: MOD, windowsVirtualKeyCode: 86, commands: ["Paste"] });
    await session.host.cdp!.send("Input.dispatchKeyEvent", { type: "keyUp", key: "v", code: "KeyV", modifiers: MOD, windowsVirtualKeyCode: 86 });
    assert.deepEqual(await origin("Pasted."), { is: "typed", pasted: true });
    await says("Author", ["Ben Lind", "Gus Nan left the team", "Ada Okafor"]);
    await hand.picture("pasted");
  });
  step("a trusted plain text drop has the same mark", async () => {
    const target = await hand.run(() => {
      const cm = (window as any).app.workspace.activeEditor.editor.cm;
      cm.focus();
      const at = cm.coordsAtPos(cm.state.doc.length);
      return { x: at.left, y: (at.top + at.bottom) / 2 };
    });
    const data = { items: [{ mimeType: "text/plain", data: " Dropped." }], dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver", "drop"]) await session.host.cdp!.send("Input.dispatchDragEvent", { type, ...target, data });
    assert.deepEqual(await origin("Dropped."), { is: "typed", pasted: true });
    await hand.picture("drop");
  });
} else if (scenario === "team") {
  step("the rows name the people, Obsidian knows the kinds, and nothing is written for either", async () => {
    await open(DELTA);
    await says("Author", ["Ben Lind", "Gus Nan left the team"]);
    await says("Owner", ["Ben Lind"]);
    await says("Reviewer", []);
    await says("Agent", ["Claude Code Opus 5.6"]);
    await says("project", null);
    await hand.picture("rest");
    assert.deepEqual(await hand.run(() => ["added", "author", "owner", "reviewer", "agent", "types"].map(name => (window as any).app.metadataTypeManager.getAssignedWidget(name))), ["date", "multitext", "text", "multitext", "multitext", "multitext"]);
    assert.equal(existsSync(join(session.vault, ".obsidian/types.json")), false);
    const sizes = await hand.run(selector => {
      const own = document.querySelector<HTMLElement>(`${selector} .metadata-property-value > :not(.orbit-property-place)`)!;
      const height = (name: string) => Math.round(document.querySelector(`.workspace-leaf.mod-active .metadata-property[data-property-key="${name}"]`)!.getBoundingClientRect().height);
      return { nativeHidden: own.offsetParent === null, author: height("author"), project: height("project") };
    }, row("Author"));
    assert.ok(sizes.nativeHidden, "the native field is hidden");
    assert.equal(sizes.author, sizes.project, `author row ${sizes.author}px, native row ${sizes.project}px`);
  });
  step("a press opens the list where one pressed; it is written once, when the list closes, and the keyboard is back at the value", async () => {
    await press("Author");
    await pick("Marta Silva");
    await pick("Gus Nan");
    await hand.picture("list");
    await hand.key("Escape", "Escape", 27);
    await says("Author", ["Ben Lind", "Marta Silva"]);
    await onDisk(DELTA, "Author:\n  - ben\n  - marta\nOwner");
    assert.equal(await focus(), "value");
    await hand.key("Escape", "Escape", 27);
    assert.equal(await focus(), "row author");
    await hand.key("Enter", "Enter", 13);
    assert.equal(await focus(), "value");
  });
  step("one undo in the note takes it back, and the row says so before the note is saved", async () => {
    await hand.run(() => { (window as any).app.workspace.activeLeaf.view.editor.focus(); });
    await hand.key("z", "KeyZ", 90, MOD);
    const began = Date.now();
    await says("Author", ["Ben Lind", "Gus Nan left the team"]);
    assert.ok(Date.now() - began < 1000, `${Date.now() - began} ms`);
    await onDisk(DELTA, "Author:\n  - ben\n  - gus\nOwner");
  });
  step("handing over asks first", async () => {
    await press("Owner");
    await pick("Marta Silva");
    await hand.until("the question", () => document.querySelector("[role=alertdialog]")?.textContent?.includes("Marta Silva"));
    await hand.picture("hand-over");
    await hand.press("yes", "Hand over");
    await says("Owner", ["Marta Silva"]);
    await onDisk(DELTA, "Owner: marta\n");
    await hand.until("the completed handover is shared", () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      const records = orbit.part("property").of.collections.find((entry: any) => entry.id === "property.handovers");
      return [...orbit.me.all(records)].some(row => row.from === "ben" && row.to === "marta" && row.done && !row.$.private);
    });
  });
  step("folded properties, the source and a hidden head leave the authors in the title bar; the reading view has its rows", async () => {
    await inTitle(null);
    await hand.reach("the heading", () => document.querySelector(".workspace-leaf.mod-active .metadata-properties-heading"));
    await inTitle("BG");
    await hand.picture("title");
    await hand.reach("the heading", () => document.querySelector(".workspace-leaf.mod-active .metadata-properties-heading"));
    await inTitle(null);
    await mode({ mode: "source", source: true });
    await inTitle("BG");
    await mode({ mode: "preview" });
    await says("Author", ["Ben Lind", "Gus Nan left the team"]);
    await inTitle(null);
    await mode({ mode: "source", source: false });
  });
  step("another note in the same tab has its own people; a template keeps Obsidian's field", async () => {
    await open(COAST);
    await says("Author", ["Marta Silva"]);
    await open(TEMPLATE);
    await says("Author", null);
    await hand.run(async (from, to) => { const { fileManager, vault } = (window as any).app; await fileManager.renameFile(vault.getFileByPath(from), to); }, TEMPLATE, "Projects/Meeting.md");
    await says("Author", ["Ben Lind"]);
  });
  step("in a window of its own the note has its people, and the list opens there", async () => {
    await open(DELTA);
    const other = await otherWindow(session, () => hand.run(() => { const { workspace } = (window as any).app; workspace.moveLeafToPopout(workspace.activeLeaf); }), shots && join(shots, scenario + "-window-"));
    await says("Author", ["Ben Lind", "Gus Nan left the team"], other);
    await press("Author", other);
    await pick("Marta Silva", other);
    await other.picture("list");
    await other.press("done", "Done");
    await onDisk(DELTA, "Author:\n  - ben\n  - gus\n  - marta\nOwner");
    await says("Author", ["Ben Lind", "Gus Nan left the team", "Marta Silva"], other);
    await other.run(() => { window.close(); }).catch(() => {});
  });
  step("switched off, every row is Obsidian's again; switched on, it is ours", async () => {
    await open(COAST);
    const turn = (on: boolean) => hand.run(async on => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("runtime.switch-module"), { module: "property", on, for: "device" }, { press: orbit.press() }); }, on);
    await turn(false);
    await says("Author", null);
    assert.equal(await hand.run(() => document.querySelectorAll(".orbit-property-place").length), 0);
    await turn(true);
    await says("Author", ["Marta Silva"]);
  });
  step("in the reading view a choice is written too", async () => {
    await open(COAST);
    await mode({ mode: "preview" });
    await says("Author", ["Marta Silva"]);
    await press("Author");
    await pick("Ben Lind");
    await hand.press("done", "Done");
    await onDisk(COAST, "Author:\n  - marta\n  - ben\n---");
    await says("Author", ["Marta Silva", "Ben Lind"]);
  });
} else if (scenario === "solo") {
  step("alone only the agents are drawn, and the list has no word about colleagues", async () => {
    await open(DELTA);
    await says("Agent", ["Claude Code Opus 5.6"]);
    await says("Author", null);
    await says("Owner", null);
    await press("Agent");
    await hand.picture("list");
    assert.doesNotMatch(await hand.run(() => document.querySelector<HTMLElement>(".orbit-layer")!.innerText), /author|owner|reviewer|member|colleague/i);
    await hand.type("Codex");
    await hand.key("Enter", "Enter", 13);
    await hand.key("Escape", "Escape", 27);
    await says("Agent", ["Claude Code Opus 5.6", "Codex"]);
    await onDisk(DELTA, "Agent:\n  - Claude Code · Opus 5.6\n  - Codex\n");
  });
} else {
  step("on a phone every value is a target for a finger, and the list stands in the window", async () => {
    await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
    await new Promise(done => setTimeout(done, 1500));
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await session.host.cdp!.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await hand.until("the phone stands", () => (window as any).app?.isMobile && (window as any).app.workspace.layoutReady && (window as any).app.plugins.plugins.orbit?.running);
    await pastFirstPage(hand);
    await open(DELTA);
    await hand.until("the people", () => document.querySelectorAll(".metadata-property .orbit-property-place").length > 0);
    await hand.picture("rest");
    const heights = await hand.run(() => [...document.querySelectorAll(".metadata-property .orbit-property-place button")].map(one => one.getBoundingClientRect().height));
    assert.ok(heights.length && heights.every(height => height >= 44), heights.join());
    await hand.reach("the agents", () => document.querySelector(".metadata-property[data-property-key=agent] .orbit-property-place button"));
    await hand.until("the list", () => document.querySelector(".orbit-picker-list"));
    await hand.picture("list");
    const { left, right, bottom } = await hand.run(() => document.querySelector(".orbit-layer")!.getBoundingClientRect().toJSON()) as DOMRect;
    assert.ok(left >= 0 && right <= 390 && bottom <= 844, [left, right, bottom].join());
  });
}
await walk(session, hand, "property " + scenario, ready, steps);
