import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { openOrbitApp, sha256Of, type CleanupProof } from "../../e2e/app.ts";
import { Hand, MOD, installWith, otherWindow, pastFirstPage } from "../../e2e/hand.ts";

const NOTE_PATH = "Note.md";
const BIG_PATH = "Big.md";
const NOTE_BODY =
  "# Chapter 3\n\nHere is a commented passage that stays marked across typing.\n\nThis uncertain line carries a line mark.\n\nPlease check the summary below.\n";
const BIG_BODY =
  ("# Big Note\n\n" + ("Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(4) + "\n\n").repeat(4_500) + "Final paragraph ");

const SHOTS_DIR =
  process.env.ORBIT_SHOTS_DIR
  ?? join(homedir(), ".cache/orbit-test/agents/editor-notes-2/evidence");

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
      session.pluginDir,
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

    try {
      await hand.until("note marks rendered in Live Preview", () =>
        Boolean(document.querySelector(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']")),
      );
    } catch (error) {
      const diag = await hand.run(() => {
        const app = (window as any).app;
        const probe = (window as any).__orbitEditorNotesProbe;
        const view = app.workspace.activeEditor?.editor?.cm;
        const orbit = app.plugins?.plugins?.orbit?.running?.orbit;
        return {
          hasProbe: Boolean(probe),
          parts: orbit?.parts?.() ?? [],
          problems: (orbit?.problems ?? []).map((p: any) => ({
            where: p.where,
            error: p.error instanceof Error ? p.error.stack ?? p.error.message : String(p.error),
          })),
          markHostPanes: probe ? [...probe.markHosts.keys()] : [],
          panelHostPanes: probe ? [...probe.panelHosts.keys()] : [],
          docLen: view?.state?.doc?.length ?? -1,
          activeFile: app.workspace.activeEditor?.file?.path ?? null,
          orbitRunning: Boolean(orbit),
          markEls: document.querySelectorAll(".orbit-note-mark").length,
          lineEls: document.querySelectorAll(".orbit-note-mark-line").length,
        };
      });
      const inspectErr = await session.inspectOrbit().catch(() => null);
      throw new Error(
        `${error instanceof Error ? error.message : String(error)} | diag=${JSON.stringify(diag)} | errors=${JSON.stringify(inspectErr?.consoleErrors ?? [])}`,
      );
    }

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

    const badgeRect = await hand.run(() => {
      const badge = document.querySelector(".orbit-note-mark-badge[data-orbit-mark-id='thread:comment-1']") as HTMLElement | null;
      if (!badge) return null;
      const r = badge.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    assert.ok(badgeRect, "inline mark badge must render in Live Preview");
    await hand.click(badgeRect.x, badgeRect.y);
    await hand.until("badge click delivered once", () =>
      ((window as any).__orbitEditorNotesProbe?.clicks?.length ?? 0) === 2,
    );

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
    await hand.until("shifted mark click delivered", () =>
      ((window as any).__orbitEditorNotesProbe?.clicks?.length ?? 0) >= 3,
    );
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

    const start = await hand.run(() => {
      const cm = (window as any).app.workspace.activeEditor.editor.cm;
      const from = cm.state.doc.length, insert = "\n".repeat(60);
      cm.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true });
      return from;
    });
    await hand.until("the last line reaches the lower edge", () => {
      const cm = (window as any).app.workspace.activeEditor.editor.cm;
      const cursor = cm.coordsAtPos(cm.state.doc.length);
      if (!cursor) return false;
      const bottom = cm.scrollDOM.getBoundingClientRect().bottom - 56;
      cm.scrollDOM.scrollTop += cursor.bottom - bottom;
      return Math.abs(cursor.bottom - bottom) < 4;
    });
    await hand.type("@");
    await hand.until("the agent list opens above the cursor", () => {
      const cm = (window as any).app.workspace.activeEditor.editor.cm;
      const row = document.querySelector(".suggestion-container .suggestion-item");
      return row?.textContent?.includes("AlphainO") && row.getBoundingClientRect().bottom <= cm.coordsAtPos(cm.state.doc.length).top;
    });
    const point = await hand.run(() => {
      const box = document.querySelector(".suggestion-container .suggestion-item")!.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, button: "left", clickCount: 1 };
    });
    await hand.picture("agent-above-cursor");
    await send("Input.dispatchMouseEvent", { ...point, type: "mousePressed" });
    try {
      await hand.run(async () => {
        const probe = (window as any).__orbitEditorNotesProbe;
        probe.releaseMore([{ id: "bob", label: "Bob’s helper" }, { id: "alice", label: "Alice’s helper" }]);
        await probe.lastMorePromise;
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      await hand.picture("agent-press");
      const target = await hand.run(({ x, y }) => document.elementFromPoint(x, y)?.closest(".suggestion-item")?.textContent, point);
      assert.equal(target, "AlphainO", "the pressed row keeps its place above the cursor");
    } finally {
      await send("Input.dispatchMouseEvent", { ...point, type: "mouseReleased" });
    }
    await hand.picture("agent-picked");
    const picked = await hand.run((from: number) => {
      const cm = (window as any).app.workspace.activeEditor.editor.cm;
      const text = cm.state.doc.sliceString(from).trim();
      cm.dispatch({ changes: { from, to: cm.state.doc.length }, selection: { anchor: from }, scrollIntoView: true });
      cm.focus();
      return text;
    }, start);
    assert.equal(picked, "@AlphainO", "late results above the cursor must not replace the agent under the pointer during a press");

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
      const chip = document.querySelector(".orbit-pick-chip") as HTMLElement | null;
      return {
        doc,
        runs: (window as any).__orbitEditorNotesProbe.runs.length,
        chipText: chip?.textContent ?? null,
        btnText: btn.firstChild?.textContent,
        btnRect: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      };
    });
    assert.equal(afterPick.runs, 0, "choosing in list must never start anybody");
    assert.equal(afterPick.chipText, "@AlphainO", "picked name must render with shared .orbit-pick-chip mark decoration");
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

    await hand.run(() => {
      const view = (window as any).app.workspace.activeEditor?.editor?.cm;
      view?.focus();
    });
    await hand.key("Enter", "Enter", 13, MOD);
    await hand.until("Mod+Enter in waiting paragraph opens Chinese panel", () =>
      Boolean(document.querySelector(".orbit-note-panel-body")?.textContent?.includes("默认模型")),
    );
    await hand.picture("light-zh-panel");

    await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 760, deviceScaleFactor: 2, mobile: false });
    await new Promise(r => setTimeout(r, 120));
    await hand.picture("light-zh-360");
    await send("Emulation.clearDeviceMetricsOverride");

    await hand.run(() => {
      (document.querySelector(".orbit-e2e-panel-close") as HTMLElement)?.click();
      (window as any).app.vault.setConfig("vimMode", true);
    });
    await new Promise(r => setTimeout(r, 200));
    await hand.run(() => {
      const view = (window as any).app.workspace.activeEditor?.editor?.cm;
      view?.focus();
    });
    await hand.key("Escape", "Escape", 27);
    await hand.until("Vim normal mode fat cursor active", () => Boolean(document.querySelector(".cm-fat-cursor")));
    const runsBeforeVimNormal = await hand.run(() => (window as any).__orbitEditorNotesProbe.runs.length);
    const docBeforeVimNormal = await hand.run(() => (window as any).app.workspace.activeEditor?.editor?.cm?.state.doc.toString() ?? "");
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: MOD });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: MOD });
    await new Promise(r => setTimeout(r, 120));
    const runsAfterVimNormal = await hand.run(() => (window as any).__orbitEditorNotesProbe.runs.length);
    assert.equal(runsAfterVimNormal, runsBeforeVimNormal, "Vim normal mode must block Mod+Enter");

    await hand.run((expectedDoc: string) => {
      const view = (window as any).app.workspace.activeEditor?.editor?.cm;
      if (!view) return;
      const cur = view.state.doc.toString();
      if (cur !== expectedDoc && cur.startsWith(expectedDoc)) {
        view.dispatch({ changes: { from: expectedDoc.length, to: cur.length, insert: "" }, selection: { anchor: expectedDoc.length - 1 } });
      } else {
        const at = cur.indexOf("@AlphainO");
        if (at >= 0) view.dispatch({ selection: { anchor: at + 1 } });
      }
      view.focus();
    }, docBeforeVimNormal);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "i", code: "KeyI", windowsVirtualKeyCode: 73, text: "i" });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "i", code: "KeyI", windowsVirtualKeyCode: 73 });
    await hand.until("Vim insert mode entered", () => !document.querySelector(".cm-fat-cursor"));
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: MOD });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: MOD });
    await hand.until(
      "Vim insert mode allows Mod+Enter to open panel",
      (expectedRuns: number) =>
        (window as any).__orbitEditorNotesProbe.runs.length === expectedRuns
        && Boolean(document.querySelector(".orbit-note-panel")),
      runsBeforeVimNormal + 1,
    );
    await hand.run(() => {
      (window as any).app.vault.setConfig("vimMode", false);
    });
    await new Promise(r => setTimeout(r, 150));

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
      const readingBadge = document.querySelector(".markdown-preview-view .orbit-note-mark-badge[data-orbit-mark-id='thread:comment-1']") as HTMLElement | null;
      const clicksBeforeReadingBadge = (window as any).__orbitEditorNotesProbe.clicks.length;
      readingBadge?.click();
      const clicksAfterReadingBadge = (window as any).__orbitEditorNotesProbe.clicks.length;
      const readingClickMode = (window as any).__orbitEditorNotesProbe.clicks.at(-1)?.mode ?? null;

      secondLeaf.detach();
      readingLeaf.detach();
      return {
        marksInTwoPanes,
        readingMarks,
        readingBadgeFound: Boolean(readingBadge),
        readingBadgeDelta: clicksAfterReadingBadge - clicksBeforeReadingBadge,
        readingClickMode,
      };
    }, NOTE_PATH);
    assert.ok(splitAndModes.marksInTwoPanes >= 2, "marks must render in both Live Preview and Source mode split panes");
    assert.ok(splitAndModes.readingMarks >= 1, "marks must render in Reading view");
    assert.equal(splitAndModes.readingBadgeFound, true, "Reading view must render sibling mark badge");
    assert.equal(splitAndModes.readingBadgeDelta, 1, "Reading view badge click must fire onClick exactly once");
    assert.equal(splitAndModes.readingClickMode, "reading");

    const popoutHand = await otherWindow(session, async () => {
      await hand.run(async (notePath: string) => {
        const app = (window as any).app;
        const file = app.vault.getAbstractFileByPath(notePath);
        const leaf = app.workspace.getLeaf("window");
        (window as any).__orbitPopoutLeaf = leaf;
        await leaf.openFile(file, { state: { mode: "source", source: false } });
      }, NOTE_PATH);
    });
    await popoutHand.until("note marks rendered inside popout window", () => {
      const mark = document.querySelector(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']") as HTMLElement | null;
      return Boolean(mark && mark.getBoundingClientRect().width > 0);
    });
    await new Promise(r => setTimeout(r, 150));
    const popoutMarkRect = await popoutHand.run(() => {
      const mark = document.querySelector(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']") as HTMLElement;
      const r = mark.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width, height: r.height };
    });
    assert.ok(popoutMarkRect.width > 0 && popoutMarkRect.height > 0);
    const clicksBeforePopout = await hand.run(() => (window as any).__orbitEditorNotesProbe.clicks.length);
    await popoutHand.click(popoutMarkRect.x, popoutMarkRect.y);
    try {
      await hand.until(
        "popout mark click delivered with distinct pane ID",
        (before: number) => ((window as any).__orbitEditorNotesProbe?.clicks?.length ?? 0) > before,
        clicksBeforePopout,
      );
    } catch (error) {
      const pdiag = await popoutHand.run((x: number, y: number) => {
        const hit = document.elementFromPoint(x, y) as HTMLElement | null;
        return {
          x,
          y,
          innerW: window.innerWidth,
          innerH: window.innerHeight,
          hitTag: hit?.tagName ?? null,
          hitClass: hit?.className ?? null,
          hitId: hit?.getAttribute?.("data-orbit-mark-id") ?? null,
          markCount: document.querySelectorAll(".orbit-note-mark").length,
        };
      }, popoutMarkRect.x, popoutMarkRect.y);
      throw new Error(`${error instanceof Error ? error.message : String(error)} | popoutDiag=${JSON.stringify(pdiag)}`);
    }
    const popoutClick = await hand.run(() => {
      const c = (window as any).__orbitEditorNotesProbe.clicks.at(-1);
      return { id: c.mark.id, mode: c.mode, note: c.note, pane: c.pane };
    });
    assert.equal(popoutClick.id, "thread:comment-1");
    assert.equal(popoutClick.mode, "live");
    assert.notEqual(popoutClick.pane, (await hand.run(() => (window as any).__orbitEditorNotesProbe.clicks[0].pane)), "popout window must have its own NotePaneId");

    await popoutHand.run(() => {
      const cm = (window as any).__orbitPopoutLeaf?.view?.editor?.cm
        ?? (window as any).opener?.__orbitPopoutLeaf?.view?.editor?.cm;
      if (cm) {
        cm.focus();
        const end = cm.state.doc.length;
        cm.dispatch({ selection: { anchor: end } });
      }
    });
    await hand.run(() => {
      const cm = (window as any).__orbitPopoutLeaf?.view?.editor?.cm;
      if (cm) {
        cm.focus();
        const end = cm.state.doc.length;
        cm.dispatch({ selection: { anchor: end } });
      }
    });
    await popoutHand.type("@");
    await popoutHand.until("@ suggest menu opens inside popout window", () =>
      [...document.querySelectorAll(".suggestion-container .suggestion-item")].some(el =>
        el.textContent?.includes("AlphainO"),
      ),
    );
    await popoutHand.key("Escape", "Escape", 27);
    await popoutHand.until("@ suggest menu closes inside popout window", () => !document.querySelector(".suggestion-container .suggestion-item"));
    await popoutHand.key("Backspace", "Backspace", 8);
    await new Promise(r => setTimeout(r, 80));
    await hand.run(() => {
      (window as any).__orbitPopoutLeaf?.detach();
      delete (window as any).__orbitPopoutLeaf;
    });
    await new Promise(r => setTimeout(r, 150));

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
      let panelsOff = -1;
      let marksOn = -1;
      for (let i = 0; i < 10; i++) {
        await orbit.me.call(switchOp, { module: "e2e-talk-probe", on: false, for: "device" }, { press: orbit.press() });
        await new Promise(r => setTimeout(r, 40));
        marksOff = document.querySelectorAll(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']").length;
        panelsOff = document.querySelectorAll(".orbit-note-panel").length;
        if (marksOff !== 0) throw new Error(`round ${i}: marks remained after switch off (${marksOff})`);
        if (panelsOff !== 0) throw new Error(`round ${i}: panels remained after switch off (${panelsOff})`);
        await orbit.me.call(switchOp, { module: "e2e-talk-probe", on: true, for: "device" }, { press: orbit.press() });
        await new Promise(r => setTimeout(r, 40));
        marksOn = document.querySelectorAll(".orbit-note-mark[data-orbit-mark-id='thread:comment-1']").length;
        if (marksOn < 1) throw new Error(`round ${i}: marks failed to restore after switch on`);
      }
      return { skipped: false, marksOff, panelsOff, marksOn };
    });
    assert.equal(toggle10.skipped, false, "10x module switch-off/on must execute via runtime.switch-module");

    await hand.run(async (notePath: string) => {
      const app = (window as any).app;
      for (const leaf of app.workspace.getLeavesOfType("markdown")) {
        if (leaf.view?.file?.path === notePath) {
          await leaf.view.save?.();
        }
      }
    }, NOTE_PATH);
    await new Promise(r => setTimeout(r, 150));
    const diskNote = await session.readVaultFile(NOTE_PATH);
    assert.equal(diskNote.exists, true);
    const diskText = diskNote.text;
    assert.equal(diskText, NOTE_BODY + "meet @ noon @AlphainO ", "Note.md on disk must contain ONLY what the user typed and chose");
    assert.equal(diskText.includes("Ask") || diskText.includes("提问") || diskText.includes("Default model") || diskText.includes("默认模型"), false);

    const inspect = await session.inspectOrbit();
    assert.deepEqual(inspect.consoleErrors, [], "zero console errors in real Obsidian");

    cleanup = await session.close();
    assert.equal(cleanup.allPidsGone, true);
    assert.equal(cleanup.dirGone, true);

    return {
      ok: true,
      host: hostname(),
      obsidian: launch.userAgent,
      firstClick,
      secondClick,
      slashCount: slashItems.length,
      progressiveRes,
      splitAndModes,
      popoutClick,
      bigCost,
      toggle10,
      diskSha256: sha256Of(Buffer.from(diskText, "utf8")),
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
