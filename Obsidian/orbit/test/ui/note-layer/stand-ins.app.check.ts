import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, walk } from "../../e2e/hand.ts";

const outDir = appCheckArgs().shots || "";
const shots = outDir ? join(outDir, "card-live-") : undefined;

const filler = "Short prose line for smooth scroll height check.\n".repeat(210);
const bigParts: string[] = ["# Big Note\n\n"];
for (let i = 0; i < 100; i++) {
  bigParts.push(filler);
  bigParts.push(`[Card ${i}](https://example.com/card/${i} "card")\n\n`);
}
const bigMd = bigParts.join("");
assert.ok(bigMd.length > 1_000_000, `Big.md size ${bigMd.length}`);

const smallMd = [
  "# Small Note",
  "",
  "Line above card",
  '[Guide](https://example.com/guide "card")',
  "Line below card",
  "",
].join("\n");

const plainMd = [
  "# Plain Note",
  "",
  "No links anywhere in this note.",
  "Just ordinary paragraphs of text.",
  "",
].join("\n");

if (outDir) await mkdir(outDir, { recursive: true });

const session = await openOrbitApp({
  name: "card-live",
  deadlineMs: 170_000,
  seedFiles: {
    "Big.md": bigMd,
    "Small.md": smallMd,
    "Plain.md": plainMd,
  },
});

const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots);

const openNote = async (path: string) => {
  await hand.run(async (p: string) => {
    const app = (window as any).app;
    const file = app.vault.getAbstractFileByPath(p);
    const leaf = app.workspace.getLeaf(false);
    await leaf.openFile(file, { state: { mode: "source", source: false } });
    app.workspace.setActiveLeaf(leaf, { focus: true });
  }, path);
};

await installWith(session.pluginDir, "../../test/ui/note-layer/stand-ins.sample.ts", "modules", false);
const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);

step("plain note without links parses and draws nothing", async () => {

  // 1. Plain note without links: parses and draws nothing.
  await hand.run(() => {
    const p = (window as any).orbitStandInProbe;
    p.ofCalls = 0;
    p.drawCalls = 0;
  });
  await openNote("Plain.md");
  await hand.until("Plain.md open", () => (window as any).app.workspace.activeLeaf?.view?.file?.path === "Plain.md");
  await new Promise(r => setTimeout(r, 250));
  const plainCounts = await hand.run(() => {
    const p = (window as any).orbitStandInProbe;
    return { ofCalls: p.ofCalls, drawCalls: p.drawCalls, widgets: document.querySelectorAll(".orbit-stand-in").length };
  });
  assert.deepEqual(plainCounts, { ofCalls: 0, drawCalls: 0, widgets: 0 }, "note without links must draw/resolve nothing");

});

step("Small.md: caret, free-ground click, DOM kept while editing, arrow keys, needs: link, Reading view", async () => {
  await openNote("Small.md");
  await hand.until("Small.md stand-in mounted", () => Boolean(document.querySelector('.orbit-sample-card[data-key="https://example.com/guide"]')));
  await hand.picture("01-small-at-rest");

  const caretBefore = await hand.run(() => (window as any).orbitScreens.notes.caret("Small.md"));
  assert.equal(caretBefore, null, "Notes.caret must be null before cursor is set");

  // Capture DOM element identity before editing
  await hand.run(() => {
    (window as any).__cardEl = document.querySelector('.orbit-sample-card[data-key="https://example.com/guide"]');
  });

  // Click free ground of the stand-in (right side of .orbit-stand-in, outside the 420px card)
  const clickPt = await hand.run(() => {
    const wrap = document.querySelector<HTMLElement>(".orbit-stand-in")!;
    const card = wrap.querySelector<HTMLElement>(".orbit-sample-card")!;
    const wr = wrap.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    if (wr.right - cr.right > 20) return { x: cr.right + 10, y: wr.top + wr.height / 2 };
    return { x: cr.left + 12, y: cr.top + 12 };
  });
  await hand.click(clickPt.x, clickPt.y);

  await hand.until("raw link revealed above card", () => {
    const el = document.querySelector('.orbit-sample-card[data-key="https://example.com/guide"]');
    return el?.getAttribute("data-edited") === "true";
  });
  await hand.picture("02-small-editing");

  const afterClick = await hand.run(() => {
    const el = document.querySelector('.orbit-sample-card[data-key="https://example.com/guide"]');
    const caret = (window as any).orbitScreens.notes.caret("Small.md");
    const cmd = (window as any).app.commands.commands["orbit:standin.inspect"];
    return {
      sameElement: el === (window as any).__cardEl,
      caret,
      commandAvailable: Boolean(cmd?.checkCallback?.(true)),
    };
  });
  assert.equal(afterClick.sameElement, true, "card DOM element must stay when cursor enters the line");
  assert.equal(typeof afterClick.caret, "number", "Notes.caret must return numeric offset after clicking");
  assert.equal(afterClick.commandAvailable, true, "needs: link command must be offered on link line");

  // Open Command Palette: Notes.caret must remain preserved while palette has focus, and running Inspect this link line delivers { path: "Small.md", line: 4 }
  await hand.run(() => { (window as any).app.commands.executeCommandById("command-palette:open"); });
  await hand.until("palette open", () => Boolean(document.querySelector(".prompt-input")));
  const caretInPalette = await hand.run(() => (window as any).orbitScreens.notes.caret("Small.md"));
  assert.equal(caretInPalette, afterClick.caret, "Notes.caret must stay intact while command palette has focus");
  await hand.type("Inspect this link line");
  await hand.until("palette finds inspectLink", () => document.querySelector(".suggestion-item.is-selected")?.textContent?.includes("Inspect this link line"));
  await hand.key("Enter", "Enter", 13);
  await hand.until("inspectLink ran", () => (window as any).orbitStandInProbe.inspected.length > 0);
  const inspected = await hand.run(() => (window as any).orbitStandInProbe.inspected);
  assert.deepEqual(inspected, [{ path: "Small.md", line: 4 }]);

  // ArrowDown moves cursor off the link line onto line 5 ("Line below card")
  await hand.key("ArrowDown", "ArrowDown", 40);
  await hand.until("ArrowDown leaves card line", () => {
    const el = document.querySelector('.orbit-sample-card[data-key="https://example.com/guide"]');
    return el?.getAttribute("data-edited") === "false";
  });
  const onProse = await hand.run(() => {
    const view = (window as any).app.workspace.activeLeaf.view;
    const cmd = (window as any).app.commands.commands["orbit:standin.inspect"];
    return { line: view.editor.getCursor().line + 1, offered: Boolean(cmd?.checkCallback?.(true)) };
  });
  assert.equal(onProse.line, 5, "ArrowDown passes the card to line 5");
  assert.equal(onProse.offered, false, "needs: link command is not offered on prose line");

  // ArrowUp from line 5 passes across the card to reach line 3 ("Line above card") without getting stuck
  await hand.key("ArrowUp", "ArrowUp", 38);
  await new Promise(r => setTimeout(r, 100));
  const afterUp1 = await hand.run(() => (window as any).app.workspace.activeLeaf.view.editor.getCursor().line + 1);
  if (afterUp1 === 4) {
    await hand.key("ArrowUp", "ArrowUp", 38);
    await new Promise(r => setTimeout(r, 100));
  }
  const afterUp = await hand.run(() => (window as any).app.workspace.activeLeaf.view.editor.getCursor().line + 1);
  console.log("ARROW_UP", { afterUp1, afterUp });
  assert.equal(afterUp, 3, `ArrowUp must pass the card to reach line 3 (afterUp1=${afterUp1}, afterUp=${afterUp})`);

  // ArrowDown from line 3 also passes the card to reach line 5 ("Line below card")
  await hand.key("ArrowDown", "ArrowDown", 40);
  await new Promise(r => setTimeout(r, 100));
  const afterDown1 = await hand.run(() => (window as any).app.workspace.activeLeaf.view.editor.getCursor().line + 1);
  if (afterDown1 === 4) {
    await hand.key("ArrowDown", "ArrowDown", 40);
    await new Promise(r => setTimeout(r, 100));
  }
  const afterDown = await hand.run(() => (window as any).app.workspace.activeLeaf.view.editor.getCursor().line + 1);
  console.log("ARROW_DOWN", { afterDown1, afterDown });
  assert.equal(afterDown, 5, `ArrowDown must pass the card to reach line 5 (afterDown1=${afterDown1}, afterDown=${afterDown})`);

  // Switch to Reading view: Notes.caret returns null
  await hand.run(async () => {
    const leaf = (window as any).app.workspace.activeLeaf;
    await leaf.setViewState({ ...leaf.getViewState(), state: { ...leaf.getViewState().state, mode: "preview" } });
  });
  await hand.until("Reading view active", () => (window as any).app.workspace.activeLeaf.view.getMode() === "preview");
  const readingCaret = await hand.run(() => (window as any).orbitScreens.notes.caret("Small.md"));
  assert.equal(readingCaret, null, "Notes.caret must return null in Reading view");

});

step("Big.md (1 MB, 100 cards): scroll end to start without jump and type 200 letters under 16ms", async () => {
  await openNote("Big.md");
  await hand.until("Big.md open", () => (window as any).app.workspace.activeLeaf?.view?.file?.path === "Big.md");
  await new Promise(r => setTimeout(r, 300));

  const scrollReport = await hand.run(async () => {
    const view = (window as any).app.workspace.activeLeaf.view;
    const cm = view.editor.cm;
    const scroller = cm.scrollDOM as HTMLElement;
    scroller.scrollTop = scroller.scrollHeight;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

    // Scroll upward across 20 cards from end to start, checking whether any visible anchor line jumps as each card enters view above it.
    let maxLineJump = 0;
    let cardsSeen = 0;
    const seenKeys = new Set<string>();
    const stepPx = 300;
    for (let step = 0; step < 250 && scroller.scrollTop > 0; step++) {
      const linesBefore = [...(cm.contentDOM as HTMLElement).querySelectorAll<HTMLElement>(".cm-line")];
      const anchor = linesBefore.find(el => {
        const r = el.getBoundingClientRect();
        const sr = scroller.getBoundingClientRect();
        return r.top >= sr.top + sr.height * 0.4 && r.top <= sr.bottom - 40 && r.height > 0;
      });
      const anchorTopBefore = anchor?.getBoundingClientRect().top ?? null;
      const scrollBefore = scroller.scrollTop;
      scroller.scrollTop = Math.max(0, scrollBefore - stepPx);
      const actualDelta = scrollBefore - scroller.scrollTop;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      for (const el of document.querySelectorAll<HTMLElement>(".orbit-sample-card[data-key]")) {
        seenKeys.add(el.getAttribute("data-key")!);
      }
      if (anchor && anchor.isConnected && anchorTopBefore !== null) {
        const expectedTop = anchorTopBefore + actualDelta;
        const actualTop = anchor.getBoundingClientRect().top;
        const jump = Math.abs(actualTop - expectedTop);
        if (jump > maxLineJump) maxLineJump = jump;
      }
    }
    cardsSeen = seenKeys.size;
    // Also scroll all the way to the top (start of note)
    scroller.scrollTop = 0;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return {
      totalHeight: scroller.scrollHeight,
      maxLineJump: Number(maxLineJump.toFixed(1)),
      cardsSeen,
      defaultLineHeight: cm.defaultLineHeight,
    };
  });
  console.log("SCROLL_REPORT", JSON.stringify(scrollReport));
  assert.ok(scrollReport.cardsSeen >= 10, `expected >= 10 cards seen while scrolling up, saw ${scrollReport.cardsSeen}`);
  assert.ok(scrollReport.maxLineJump <= 4, `visible line jumped by ${scrollReport.maxLineJump}px while scrolling end to start (details: ${JSON.stringify(scrollReport)})`);

  // Type 200 letters into the first card line of Big.md and measure per-keystroke dispatch and animation frames
  const typingReport = await hand.run(async () => {
    const view = (window as any).app.workspace.activeLeaf.view;
    const cm = view.editor.cm;
    const docText = cm.state.doc.toString();
    const cardIdx = docText.indexOf("[Card 0]");
    if (cardIdx < 0) throw new Error("Card 0 missing");
    const pos = cardIdx + 6;
    cm.dispatch({ selection: { anchor: pos }, scrollIntoView: true, userEvent: "select.pointer" });
    cm.focus();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const elBefore = document.querySelector('.orbit-sample-card[data-key="https://example.com/card/0"]');

    const dispatchTimes: number[] = [];
    const frameTimes: number[] = [];
    let lastRaf = performance.now();
    for (let i = 0; i < 200; i++) {
      const t0 = performance.now();
      const head = cm.state.selection.main.head;
      cm.dispatch({ changes: { from: head, to: head, insert: "a" }, selection: { anchor: head + 1 }, userEvent: "input.type" });
      dispatchTimes.push(performance.now() - t0);
      await new Promise<void>(resolve => requestAnimationFrame(() => {
        const now = performance.now();
        frameTimes.push(now - lastRaf);
        lastRaf = now;
        resolve();
      }));
    }
    const elAfter = document.querySelector('.orbit-sample-card[data-key="https://example.com/card/0"]');
    const sortedDispatch = [...dispatchTimes].sort((a, b) => a - b);
    const sortedFrames = [...frameTimes].sort((a, b) => a - b);
    return {
      sameEl: Boolean(elBefore && elBefore === elAfter),
      maxDispatchMs: Number(sortedDispatch.at(-1)!.toFixed(2)),
      p95DispatchMs: Number(sortedDispatch[Math.floor(sortedDispatch.length * 0.95)]!.toFixed(2)),
      p95FrameMs: Number(sortedFrames[Math.floor(sortedFrames.length * 0.95)]!.toFixed(2)),
      maxFrameMs: Number(sortedFrames.at(-1)!.toFixed(2)),
    };
  });
  assert.equal(typingReport.sameEl, true, "card element stays across 200 typed letters");
  assert.ok(typingReport.maxDispatchMs < 16, `maxDispatchMs ${typingReport.maxDispatchMs} >= 16ms`);

  console.log(JSON.stringify({ scrollReport, typingReport }));
});

await walk(
  session,
  hand,
  "card-live",
  async () => {
    await hand.until("orbit running", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running));
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.part("standin-sample").start();
      await orbit.still();
    });
    await hand.until("stand-in probe ready", () => Boolean((window as any).orbitStandInProbe));
  },
  steps,
);
