import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, walk } from "../../e2e/hand.ts";

const NOTE = "Notes/LintTarget.md";
const ORIGINAL = [
  "# Harbour log",
  "",
  "### Tides",
  "",
  "| Name | Value |",
  "| --- | --- |",
  "| only one cell |",
  "",
  "See [[Habour]] and [[FutureIdea]].",
  "",
  "Para ^dup",
  "",
  "Other ^dup",
  "",
].join("\n");

const session = await openOrbitApp({
  name: "lint-app-check",
  deadlineMs: 170_000,
  seedFiles: {
    [NOTE]: ORIGINAL,
    "Notes/Harbour.md": "# Harbour\n\nReal note.\n",
    "Private/Diary.md": "# Diary\n\nSee [[MissingSecret]].\n",
  },
});

const hand = new Hand(
  (method, params) => session.host.cdp!.send(method, params),
  process.env.ORBIT_GATE_OUT ? join(process.env.ORBIT_GATE_OUT, "lint-") : undefined,
  10_000,
);
const file = (path: string) => readFile(join(session.vault, path), "utf8");
const rest = (ms: number) => new Promise(done => setTimeout(done, ms));

const call = (id: string, input: unknown) => hand.run(async (id: string, input: unknown) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  return (await orbit.me.call(orbit.named(id), input)).out;
}, id, input);

const openNote = (path: string) => hand.run(async (path: string) => {
  const { app } = window as any;
  app.vault.setConfig("nativeMenus", false);
  app.workspace.rightSplit?.expand?.();
  const leaf = app.workspace.getLeaf(false);
  await leaf.openFile(app.vault.getAbstractFileByPath(path), { state: { mode: "source", source: false } });
  app.workspace.setActiveLeaf(leaf, { focus: true });
}, path);

const editorText = (path: string): Promise<string | null> => hand.run((path: string) => {
  const leaves = (window as any).app.workspace.getLeavesOfType("markdown").filter((l: any) => l.view?.file?.path === path);
  return leaves[0] ? leaves[0].view.getViewData() : null;
}, path);

const saved = async (path: string, wanted: string) => {
  for (const end = Date.now() + 8_000; Date.now() < end && (await file(path)) !== wanted; await rest(80));
  assert.equal(await file(path), wanted, path + " on disk");
};

type FindingsLeaf = { readonly view: { readonly contentEl: HTMLElement } };

const hoverRowAction = async (says: string, index: number) => {
  const point = () => hand.run((says: string, index: number) => {
    const leaves: readonly FindingsLeaf[] = (window as any).app.workspace.getLeavesOfType("orbit-lint.findings");
    for (const leaf of leaves) {
      const rows = [...leaf.view.contentEl.querySelectorAll<HTMLElement>('[role="row"][data-id]')];
      const row = rows.find(r => r.textContent?.includes(says) && r.querySelector(".orbit-list-actions"));
      if (!row) continue;
      const rr = row.getBoundingClientRect();
      const box = row.querySelector<HTMLElement>(".orbit-list-actions")!;
      const btn = box.querySelectorAll<HTMLButtonElement>("button")[index];
      const br = btn?.getBoundingClientRect();
      return { rowX: Math.round(rr.left + 24), rowY: Math.round(rr.top + rr.height / 2), bx: br ? Math.round(br.left + br.width / 2) : 0, by: br ? Math.round(br.top + br.height / 2) : 0, visible: Boolean(btn && getComputedStyle(box).visibility === "visible" && br && br.width > 0) };
    }
    return null;
  }, says, index);
  const first = await point();
  assert.ok(first, "row with actions not found for " + says);
  await session.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: first.rowX, y: first.rowY });
  await rest(120);
  const second = await point();
  assert.ok(second?.visible, "row actions not visible after hover for " + says + ": " + JSON.stringify(second));
  await session.host.cdp!.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: second.bx, y: second.by });
  await rest(80);
  await hand.reach("row action " + index + " for " + says, (says: string, index: number) => {
    const leaves: readonly FindingsLeaf[] = (window as any).app.workspace.getLeavesOfType("orbit-lint.findings");
    for (const leaf of leaves) {
      const rows = [...leaf.view.contentEl.querySelectorAll<HTMLElement>('[role="row"][data-id]')];
      const row = rows.find(r => r.textContent?.includes(says) && r.querySelector(".orbit-list-actions"));
      const btn = row?.querySelector<HTMLElement>(".orbit-list-actions")?.querySelectorAll<HTMLElement>("button")[index];
      if (btn && getComputedStyle(btn.closest(".orbit-list-actions")!).visibility === "visible") return btn;
    }
    return null;
  }, says, index);
};

const dismissToasts = () => hand.run(() => {
  for (const box of document.querySelectorAll<HTMLElement>(".orbit-toast-actions")) {
    const buttons = box.querySelectorAll<HTMLButtonElement>("button");
    buttons[buttons.length - 1]?.click();
  }
});

await walk(session, hand, "lint-app-check", async () => {
  await hand.until("kernel and lint commands are ready", () => {
    const plugin = (window as any).app?.plugins?.plugins?.orbit;
    return Boolean(plugin?.running && (window as any).app.commands.commands["orbit:lint.open-note"]);
  });
}, [
  ["a broken link is found in the text and in the list, repaired from the list onto disk, and undone byte for byte", async () => {
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.me.call(orbit.named("config.update"), { set: { "ui.language": "en" }, for: "person" });
      if (orbit.part("lint").on) await orbit.part("lint").start();
      await orbit.still();
    });
    await hand.until("English interface", () => (window as any).app.plugins.plugins.orbit.shell?.host?.language?.peek?.() === "en");
    await hand.run(() => (window as any).app.changeTheme("moonstone"));
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
    await openNote(NOTE);
    assert.equal(await editorText(NOTE), ORIGINAL);

    const checked = await call("lint.check", { file: NOTE }) as any;
    const findings = checked.notes.flatMap((n: any) => n.findings);
    const link = findings.find((f: any) => f.words === "[[Habour]]");
    assert.ok(link, "no finding for [[Habour]]: " + JSON.stringify(findings.map((f: any) => [f.rule, f.words, f.line])));
    assert.equal(link.level, "wrong", JSON.stringify(link));
    assert.equal(link.line, ORIGINAL.slice(0, ORIGINAL.indexOf("[[Habour]]")).split("\n").length);
    assert.ok(link.repairs?.[0]?.edits?.length, "no edits repair for broken link: " + JSON.stringify(link));

    await hand.until("inline underline on broken link", () => {
      const marks = [...document.querySelectorAll<HTMLElement>(".cm-content .orbit-lint-mark")];
      return marks.some(m => m.textContent?.includes("Habour"));
    });

    assert.equal(await hand.run(() => (window as any).app.commands.executeCommandById("orbit:lint.open-note")), true);
    await hand.run(() => {
      const { app } = window as any;
      app.workspace.rightSplit?.expand?.();
      for (const leaf of app.workspace.getLeavesOfType("orbit-lint.findings")) app.workspace.revealLeaf(leaf);
    });
    await hand.until("finding row in lint panel with its line number", (says: string, line: number) => {
      const leaves: readonly FindingsLeaf[] = (window as any).app.workspace.getLeavesOfType("orbit-lint.findings");
      for (const leaf of leaves) {
        const rows = [...leaf.view.contentEl.querySelectorAll<HTMLElement>('[role="row"][data-id]')];
        const row = rows.find(r => r.textContent?.includes(says) && r.querySelector("button"));
        if (row && row.textContent?.includes("Line " + line)) return true;
      }
      return false;
    }, link.says, link.line);
    await hand.picture("step1-found-in-text-and-list");

    await dismissToasts();
    await hoverRowAction(link.says, 0);

    for (const end = Date.now() + 8_000; Date.now() < end && (await file(NOTE)) === ORIGINAL; await rest(80));
    const repaired = await file(NOTE);
    assert.notEqual(repaired, ORIGINAL, "repair did not reach disk");
    assert.ok(repaired.startsWith(ORIGINAL.slice(0, link.from)), "text before link changed: " + JSON.stringify(repaired));
    assert.ok(repaired.endsWith(ORIGINAL.slice(link.to)), "text after link changed: " + JSON.stringify(repaired));
    const replacement = repaired.slice(link.from, repaired.length - (ORIGINAL.length - link.to));
    assert.ok(replacement.includes("Harbour") && replacement !== "[[Habour]]", "unexpected replacement: " + replacement);
    assert.equal(await editorText(NOTE), repaired, "editor and disk agree after repair");

    await hand.until("undo button on repair toast", () => [...document.querySelectorAll<HTMLElement>(".orbit-toast button")]
      .some(b => b.textContent?.trim() === "Undo" && b.getClientRects().length));
    await hand.reach("Undo on repair toast", () => [...document.querySelectorAll<HTMLButtonElement>(".orbit-toast button")]
      .find(b => b.textContent?.trim() === "Undo" && b.getClientRects().length) ?? null);
    await saved(NOTE, ORIGINAL);
    for (const end = Date.now() + 6_000; Date.now() < end && (await editorText(NOTE)) !== ORIGINAL; await rest(80));
    assert.equal(await editorText(NOTE), ORIGINAL, "editor restored byte for byte after undo");
    await hand.picture("step1-undone-byte-for-byte");
  }],
]);
