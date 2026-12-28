import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { openOrbitApp, type CleanupProof } from "../../e2e/app.ts";
import { Hand, installWith, pastFirstPage } from "../../e2e/hand.ts";

const NOTE_PATH = "Note.md";
const BIG_PATH = "Big.md";
const NOTE_BODY =
  "# Chapter 3\n\nHere is a commented passage that stays marked across typing.\n\nThis uncertain line carries a line mark.\n\nPlease check the summary below.\n";
const BIG_BODY =
  ("# Big Note\n\n" + ("Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(4) + "\n\n").repeat(4_500) + "Final paragraph ");

const SHOTS_DIR = resolve(import.meta.dirname, "../../../../../agents/editor-notes/evidence");

export async function runEditorNotesAppCheck() {
  await mkdir(SHOTS_DIR, { recursive: true });
  const session = await openOrbitApp({
    name: "editor-notes",
    deadlineMs: 180_000,
    seedFiles: {
      [NOTE_PATH]: NOTE_BODY,
      [BIG_PATH]: BIG_BODY,
    },
  });

  let cleanup: CleanupProof | null = null;
  try {
    await installWith(
      join(session.vault, ".obsidian/plugins/orbit"),
      resolve(import.meta.dirname, "e2e-note-contributor.ts"),
    );

    const launch = await session.launch({ enableOrbit: true });
    const send = (method: string, params?: Record<string, unknown>) => session.host.cdp!.send(method, params);
    const hand = new Hand(send, join(SHOTS_DIR, "notes-"));
    await pastFirstPage(hand);

    await hand.run(async (notePath: string) => {
      const app = (window as any).app;
      const file = app.vault.getAbstractFileByPath(notePath);
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(file, { state: { mode: "source", source: false } });
    }, NOTE_PATH);

    await hand.until("note marks rendered in Live Preview", () =>
      Boolean(document.querySelector(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']")),
    );

    const markClickRes = await hand.run(async () => {
      const mark = document.querySelector(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']") as HTMLElement;
      const rect = mark.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, text: mark.textContent };
    });
    assert.equal(markClickRes.text, "commented passage");
    await hand.click(markClickRes.x, markClickRes.y);
    await hand.until("mark click delivered to contributor", () =>
      ((window as any).__orbitEditorNotesProbe?.clicks?.length ?? 0) >= 1,
    );
    const firstClick = await hand.run(() => {
      const c = (window as any).__orbitEditorNotesProbe.clicks[0];
      return { id: c.mark.id, from: c.mark.from, to: c.mark.to, mode: c.mode, note: c.note };
    });
    assert.equal(firstClick.id, "thread:comment-1");
    assert.equal(firstClick.mode, "live");
    assert.equal(firstClick.note, NOTE_PATH);

    await hand.run(() => {
      const app = (window as any).app;
      const view = app.workspace.activeEditor?.editor?.cm;
      view.dispatch({ changes: { from: 0, insert: "PRE " }, userEvent: "input.type" });
    });
    const shiftedMark = await hand.run(() => {
      const mark = document.querySelector(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']") as HTMLElement;
      const rect = mark.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await hand.click(shiftedMark.x, shiftedMark.y);
    const secondClick = await hand.run(() => {
      const c = (window as any).__orbitEditorNotesProbe.clicks.at(-1);
      return { from: c.mark.from, to: c.mark.to };
    });
    assert.equal(secondClick.from, firstClick.from + 4, "mark must shift by +4 after prefix typing");
    assert.equal(secondClick.to, firstClick.to + 4);

    await hand.run(() => {
      const app = (window as any).app;
      const view = app.workspace.activeEditor?.editor?.cm;
      view.dispatch({ changes: { from: 0, to: 4, insert: "" }, userEvent: "input.type" });
      view.focus();
      const end = view.state.doc.length;
      view.dispatch({ selection: { anchor: end } });
    });

    await hand.type("/");
    await hand.until("slash suggest menu opens in real note", () =>
      Boolean(document.querySelector(".suggestion-container .suggestion-item")),
    );
    const slashItems = await hand.run(() =>
      [...document.querySelectorAll(".suggestion-container .suggestion-item")].map(el => el.textContent?.trim() ?? ""),
    );
    assert.ok(slashItems.length > 0, "slash menu must show safe text commands in note");
    assert.equal(
      slashItems.some(t => /delete current file|删除当前文件/i.test(t)),
      false,
      "slash menu must never offer Delete current file",
    );
    await hand.key("Escape", "Escape", 27);
    await hand.until("slash menu closes on Escape", () => !document.querySelector(".suggestion-container .suggestion-item"));
    await hand.key("Backspace", "Backspace", 8);

    await hand.type("meet @ noon ");
    await new Promise(resolve => setTimeout(resolve, 150));
    const afterSpace = await hand.run(() => {
      const app = (window as any).app;
      const doc = app.workspace.activeEditor?.editor?.cm?.state.doc.toString() ?? "";
      return {
        hasMeetAtNoon: doc.includes("meet @ noon "),
        suggestOpen: Boolean(document.querySelector(".suggestion-container .suggestion-item")),
        picks: ((window as any).__orbitEditorNotesProbe?.picks ?? []).length,
      };
    });
    assert.equal(afterSpace.hasMeetAtNoon, true);
    assert.equal(afterSpace.suggestOpen, false, "Space must close @ without choosing");
    assert.equal(afterSpace.picks, 0, "Space must never pick an entry");

    await hand.type("@");
    await hand.until("@ suggest menu opens with immediate rows", () =>
      [...document.querySelectorAll(".suggestion-container .suggestion-item")].some(el =>
        el.textContent?.includes("AlphainO"),
      ),
    );
    const progressiveRes = await hand.run(async () => {
      const app = (window as any).app;
      const probe = (window as any).__orbitEditorNotesProbe;
      const triggers = app.workspace.editorSuggest.suggests.find((s: any) => s.all?.size > 0);
      triggers.suggestions.setSelectedItem(1, false);
      const beforeSelected = triggers.suggestions.selectedItem;
      probe.releaseMore?.([{ id: "late-note", label: "Late Note Row" }]);
      await new Promise(r => setTimeout(r, 80));
      const rows = [...document.querySelectorAll(".suggestion-container .suggestion-item")].map(e => e.textContent?.trim());
      const afterSelected = triggers.suggestions.selectedItem;
      triggers.suggestions.setSelectedItem(0, false);
      return { beforeSelected, afterSelected, rows };
    });
    assert.equal(progressiveRes.beforeSelected, 1);
    assert.equal(progressiveRes.afterSelected, 1, "progressive batch must not move marked row in real Obsidian");
    assert.ok(progressiveRes.rows.some((r: string) => r.includes("Late Note Row")));

    await hand.key("Enter", "Enter", 13);
    await hand.until("quiet Ask button renders beside picked @AlphainO", () =>
      Boolean(document.querySelector(".orbit-note-pick-action")),
    );
    const afterPick = await hand.run(() => {
      const app = (window as any).app;
      const doc = app.workspace.activeEditor?.editor?.cm?.state.doc.toString() ?? "";
      const btn = document.querySelector(".orbit-note-pick-action") as HTMLElement;
      const rect = btn.getBoundingClientRect();
      return {
        doc,
        runs: (window as any).__orbitEditorNotesProbe.runs.length,
        btnText: btn.firstChild?.textContent,
        btnRect: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      };
    });
    assert.equal(afterPick.runs, 0, "choosing in list must never start anybody");
    assert.ok(afterPick.doc.includes("@AlphainO "));
    assert.equal(afterPick.doc.includes("Ask"), false, "quiet Ask button must never be written into the note");
    await hand.picture("dark-en-ask-button");

    await hand.click(afterPick.btnRect.x, afterPick.btnRect.y);
    await hand.until("below-paragraph panel opens when Ask is clicked", () =>
      Boolean(document.querySelector(".orbit-note-panel")),
    );
    await hand.picture("dark-en-panel");

    const panelCheck = await hand.run(() => {
      const app = (window as any).app;
      const doc = app.workspace.activeEditor?.editor?.cm?.state.doc.toString() ?? "";
      const panelText = document.querySelector(".orbit-note-panel-body")?.textContent ?? "";
      return {
        doc,
        panelText,
        hasPanelWordsInDoc: doc.includes("Default model"),
        runs: (window as any).__orbitEditorNotesProbe.runs.length,
      };
    });
    assert.equal(panelCheck.hasPanelWordsInDoc, false, "panel must never be written into the note");
    assert.ok(panelCheck.panelText.includes("AlphainO"));
    assert.equal(panelCheck.runs, 1);

    await hand.run(async () => {
      const probe = (window as any).__orbitEditorNotesProbe;
      probe.language = "zh";
      document.body.classList.remove("theme-dark");
      document.body.classList.add("theme-light");
      (document.querySelector(".orbit-e2e-panel-close") as HTMLElement)?.click();
    });
    await hand.until("Chinese quiet Ask button appears in light theme", () =>
      document.querySelector(".orbit-note-pick-action")?.firstChild?.textContent === "提问",
    );
    await hand.picture("light-zh-ask-button");

    await hand.key("Enter", "Enter", 13, process.platform === "darwin" ? 4 : 2);
    await hand.until("Mod+Enter in waiting paragraph opens Chinese panel", () =>
      Boolean(document.querySelector(".orbit-note-panel-body")?.textContent?.includes("默认模型")),
    );
    await hand.picture("light-zh-panel");

    await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 760, deviceScaleFactor: 2, mobile: false });
    await new Promise(r => setTimeout(r, 120));
    await hand.picture("light-zh-360");
    await send("Emulation.clearDeviceMetricsOverride");

    const splitAndModes = await hand.run(async (notePath: string) => {
      const app = (window as any).app;
      const file = app.vault.getAbstractFileByPath(notePath);
      const secondLeaf = app.workspace.getLeaf("split");
      await secondLeaf.openFile(file, { state: { mode: "source", source: true } });
      await new Promise(r => setTimeout(r, 150));
      const marksInTwoPanes = document.querySelectorAll(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']").length;

      const readingLeaf = app.workspace.getLeaf("split");
      await readingLeaf.openFile(file, { state: { mode: "preview" } });
      await new Promise(r => setTimeout(r, 250));
      const readingMarks = document.querySelectorAll(".markdown-preview-view .orbit-note-mark[data-orbit-mark-id='thread:comment-1']").length;

      secondLeaf.detach();
      readingLeaf.detach();
      return { marksInTwoPanes, readingMarks };
    }, NOTE_PATH);
    assert.ok(splitAndModes.marksInTwoPanes >= 2, "marks must render in both Live Preview and Source mode split panes");
    assert.ok(splitAndModes.readingMarks >= 1, "marks must render in Reading view");

    const bigCost = await hand.run(async (bigPath: string) => {
      const app = (window as any).app;
      const file = app.vault.getAbstractFileByPath(bigPath);
      const leaf = app.workspace.getLeaf("tab");
      await leaf.openFile(file, { state: { mode: "source", source: false } });
      const cm = leaf.view.editor.cm;
      const len = cm.state.doc.length;
      cm.dispatch({ changes: { from: len, insert: "@Al" }, selection: { anchor: len + 3 }, userEvent: "input.type" });
      const triggers = app.workspace.editorSuggest.suggests.find((s: any) => s.all?.size > 0);
      const t0 = performance.now();
      const hit = triggers.onTrigger(leaf.view.editor.getCursor(), leaf.view.editor);
      const elapsedMs = performance.now() - t0;
      triggers.close();
      leaf.detach();
      return { len, hitQuery: hit?.query ?? null, elapsedMs };
    }, BIG_PATH);
    assert.ok(bigCost.len > 1_000_000);
    assert.equal(bigCost.hitQuery, "Al");
    assert.ok(bigCost.elapsedMs < 50, `1 MB trigger lookup took ${bigCost.elapsedMs} ms`);

    const toggle10 = await hand.run(async () => {
      const app = (window as any).app;
      const orbit = app.plugins.plugins.orbit.running.orbit;
      const switchOp = orbit.operations().find((op: any) => op.id === "config.switch-module" || op.id === "runtime.switch-module");
      if (!switchOp) return { skipped: true, marksOff: 0, marksOn: 0 };
      let marksOff = -1;
      let marksOn = -1;
      for (let i = 0; i < 10; i++) {
        await orbit.me.call(switchOp, { module: "e2e-talk-probe", on: false, for: "device" }, { press: orbit.press() });
        await new Promise(r => setTimeout(r, 40));
        marksOff = document.querySelectorAll(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']").length;
        if (marksOff !== 0) throw new Error(`round ${i}: marks remained after switch off (${marksOff})`);
        await orbit.me.call(switchOp, { module: "e2e-talk-probe", on: true, for: "device" }, { press: orbit.press() });
        await new Promise(r => setTimeout(r, 40));
        marksOn = document.querySelectorAll(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']").length;
        if (marksOn < 1) throw new Error(`round ${i}: marks failed to restore after switch on`);
      }
      return { skipped: false, marksOff, marksOn };
    });

    const inspect = await session.inspectOrbit();
    assert.deepEqual(inspect.consoleErrors, [], "zero console errors in real Obsidian");

    cleanup = await session.close();
    assert.equal(cleanup.allPidsGone, true);
    assert.equal(cleanup.dirGone, true);

    return {
      ok: true,
      obsidian: launch.userAgent,
      firstClick,
      secondClick,
      slashCount: slashItems.length,
      progressiveRes,
      splitAndModes,
      bigCost,
      toggle10,
      shotsDir: SHOTS_DIR,
    };
  } finally {
    if (!cleanup) await session.close().catch(() => {});
  }
}

if (import.meta.main) {
  const result = await runEditorNotesAppCheck();
  console.log(JSON.stringify(result, null, 2));
}
