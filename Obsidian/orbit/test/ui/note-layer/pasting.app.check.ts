import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, walk } from "../../e2e/hand.ts";

const outDir = appCheckArgs().shots || "";
const shots = outDir ? join(outDir, "card-paste-") : undefined;

const pasteMd = [
  "---",
  "title: Paste Test",
  "---",
  "",
  "# Paste Check",
  "",
  "",
  "Read ",
  "- ",
  "> ",
  "",
  "```ts",
  "",
  "```",
  "Inline `code` end",
  "Math $x+y$ end",
  "Secret %%note%% end",
  "Link [title](",
  "Select me here",
  "",
].join("\n");

if (outDir) await mkdir(outDir, { recursive: true });

const session = await openOrbitApp({
  name: "card-paste",
  deadlineMs: 170_000,
  seedFiles: {
    "Paste.md": pasteMd,
  },
});

const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots);
const setCard = (set: Record<string, unknown>) => hand.run(async (set: Record<string, unknown>) => {
  const { orbit } = (window as any).app.plugins.plugins.orbit.running;
  await orbit.me.call(orbit.named("config.update"), { for: "person", set });
}, set);

await installWith(session.pluginDir, "../../test/ui/note-layer/pasting.sample.ts", "modules", true);

const openPasteNote = async () => {
  await hand.run(async () => {
    const app = (window as any).app;
    const file = app.vault.getAbstractFileByPath("Paste.md");
    const leaf = app.workspace.getLeaf(false);
    await leaf.openFile(file, { state: { mode: "source", source: false } });
    app.workspace.setActiveLeaf(leaf, { focus: true });
  });
  await hand.until("Paste.md open in Live Preview", () => {
    const view = (window as any).app.workspace.activeLeaf?.view;
    return view?.file?.path === "Paste.md" && Boolean(view?.editor?.cm);
  });
};

const placeCursor = async (lineNumber1Based: number, ch: number, anchorCh = ch) => {
  await hand.run((ln: number, c: number, a: number) => {
    const cm = (window as any).app.workspace.activeLeaf.view.editor.cm;
    const line = cm.state.doc.line(ln);
    cm.dispatch({
      selection: { anchor: line.from + a, head: line.from + c },
      scrollIntoView: true,
      userEvent: "select",
    });
    cm.focus();
  }, lineNumber1Based, ch, anchorCh);
};

const dispatchPasteOnActive = async (plain: string, html = "") => {
  await hand.run((text: string, htmlText: string) => {
    const target = document.activeElement as HTMLElement | null;
    if (!target) throw new Error("No active element for paste");
    const data = new DataTransfer();
    data.setData("text/plain", text);
    if (htmlText) data.setData("text/html", htmlText);
    const event = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
  }, plain, html);
};

const undoActiveNote = async () => {
  const isMac = process.platform === "darwin";
  await hand.key("z", "KeyZ", 90, isMac ? 4 : 2);
};

const steps: [string, () => Promise<void>][] = [];
const step = (name: string, work: () => Promise<void>) => steps.push([name, work]);

step("install network watcher and open Paste.md", async () => {
  await hand.run(() => {
    const netLog: string[] = [];
    (window as any).__orbitNetLog = netLog;
    const origFetch = window.fetch.bind(window);
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (/^https?:/i.test(url)) netLog.push("fetch:" + url);
      return origFetch(input, init);
    }) as typeof window.fetch;
    const origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method: string, url: string | URL, ...rest: unknown[]) {
      const href = String(url);
      if (/^https?:/i.test(href)) netLog.push("xhr:" + href);
      return (origOpen as (...a: unknown[]) => unknown).call(this, method, url, ...rest);
    };
    (window as any).__orbitBaselineResources = performance
      .getEntriesByType("resource")
      .filter(e => /^https?:/i.test(e.name)).length;
  });
  await openPasteNote();
});

step("note empty line becomes card, strip stands below card without stealing focus, Plain address swaps and undoes cleanly", async () => {
  await placeCursor(7, 0);
  await dispatchPasteOnActive("https://arxiv.org/abs/2401.00001");

  await hand.until("card and paste strip shown", () =>
    Boolean(document.querySelector(".orbit-sample-card")) && Boolean(document.querySelector(".orbit-paste-strip")),
  );
  await new Promise(r => setTimeout(r, 150));
  await hand.picture("01-note-card-strip");

  const info = await hand.run(() => {
    const cm = (window as any).app.workspace.activeLeaf.view.editor.cm;
    const card = document.querySelector<HTMLElement>(".orbit-sample-card")!;
    const stripLayer = document.querySelector<HTMLElement>(".orbit-paste-strip")!.closest<HTMLElement>(".orbit-layer")!;
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".orbit-paste-strip-offer")];
    return {
      lineText: cm.state.doc.line(7).text,
      focusKept: document.activeElement === cm.contentDOM || cm.contentDOM.contains(document.activeElement),
      cardBottom: Math.round(card.getBoundingClientRect().bottom),
      stripTop: Math.round(stripLayer.getBoundingClientRect().top),
      offers: buttons.map(b => [b.dataset.offer, b.dataset.current ?? "", b.textContent?.trim() ?? ""]),
    };
  });
  assert.equal(info.lineText, '[arxiv.org · 2401.00001](https://arxiv.org/abs/2401.00001 "card")');
  assert.equal(info.focusKept, true, "strip must not steal focus from note editor");
  assert.ok(info.stripTop >= info.cardBottom - 2, "strip top (" + info.stripTop + ") should sit below card bottom (" + info.cardBottom + ")");
  assert.deepEqual(
    info.offers.map(([id, cur]) => [id, cur]),
    [
      ["cite.paste", ""],
      ["card.paste.card", "true"],
      ["card.paste.short", ""],
      ["card.paste.plain", ""],
      ["cite.paper", ""],
    ],
  );

  await hand.clickOn('[data-offer="card.paste.plain"]');
  await hand.until("strip dismissed after clicking Plain address", () => !document.querySelector(".orbit-paste-strip"));

  const afterPlain = await hand.run(() => {
    const cm = (window as any).app.workspace.activeLeaf.view.editor.cm;
    return {
      lineText: cm.state.doc.line(7).text,
      focusKept: document.activeElement === cm.contentDOM || cm.contentDOM.contains(document.activeElement),
    };
  });
  assert.equal(afterPlain.lineText, "https://arxiv.org/abs/2401.00001");
  assert.equal(afterPlain.focusKept, true, "clicking strip button must keep focus in editor");

  await undoActiveNote();
  await hand.until("first undo restores card", () =>
    (window as any).app.workspace.activeLeaf.view.editor.cm.state.doc.line(7).text === '[arxiv.org · 2401.00001](https://arxiv.org/abs/2401.00001 "card")',
  );
  await undoActiveNote();
  await hand.until("second undo restores empty line in one paste step", () =>
    (window as any).app.workspace.activeLeaf.view.editor.cm.state.doc.line(7).text === "",
  );
});

step("note sentence becomes short link and mock cite offer stands beside it", async () => {
  await placeCursor(8, 5);
  await dispatchPasteOnActive("https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/pull/23");
  await hand.until("strip shown for in-sentence paste", () => Boolean(document.querySelector(".orbit-paste-strip")));

  const state = await hand.run(() => {
    const cm = (window as any).app.workspace.activeLeaf.view.editor.cm;
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".orbit-paste-strip-offer")];
    return {
      lineText: cm.state.doc.line(8).text,
      offers: buttons.map(b => [b.dataset.offer, b.dataset.current ?? ""]),
    };
  });
  assert.equal(state.lineText, "Read [Orbit-Labs-AI/Orbit-in-Obsidian#23](https://github.com/Orbit-Labs-AI/Orbit-in-Obsidian/pull/23)");
  assert.deepEqual(state.offers, [
    ["card.paste.short", "true"],
    ["card.paste.plain", ""],
    ["cite.paper", ""],
  ]);

  await hand.clickOn('[data-offer="cite.paper"]');
  await hand.until("cite offer replaced pasted link", () =>
    (window as any).app.workspace.activeLeaf.view.editor.cm.state.doc.line(8).text === "Read [@cite-23]"
    && !document.querySelector(".orbit-paste-strip"),
  );
  const citeCalls = await hand.run(() => (window as any).orbitPasteProbe.citeCalls);
  assert.equal(citeCalls.length, 1);
  assert.equal(citeCalls[0].path, "Paste.md");
  assert.equal(citeCalls[0].isAlone, false);
});

step("list and quotation become cards, and Escape, typing on, and leaving the line dismiss the strip", async () => {
  await placeCursor(9, 2);
  await dispatchPasteOnActive("https://example.com/list");
  await hand.until("strip shown for list paste", () => Boolean(document.querySelector(".orbit-paste-strip")));
  const listLine = await hand.run(() => (window as any).app.workspace.activeLeaf.view.editor.cm.state.doc.line(9).text);
  assert.equal(listLine, '- [example.com · list](https://example.com/list "card")');

  await hand.key("Escape", "Escape", 27);
  await hand.until("Escape dismisses strip", () => !document.querySelector(".orbit-paste-strip"));

  await placeCursor(10, 2);
  await dispatchPasteOnActive("https://example.com/quote");
  await hand.until("strip shown for quote paste", () => Boolean(document.querySelector(".orbit-paste-strip")));
  const quoteLine = await hand.run(() => (window as any).app.workspace.activeLeaf.view.editor.cm.state.doc.line(10).text);
  assert.equal(quoteLine, '> [example.com · quote](https://example.com/quote "card")');

  await hand.type(" note");
  await hand.until("typing dismisses strip", () => !document.querySelector(".orbit-paste-strip"));

  await placeCursor(11, 0);
  await dispatchPasteOnActive("https://example.com/leave");
  await hand.until("strip shown before leaving line", () => Boolean(document.querySelector(".orbit-paste-strip")));
  await hand.key("ArrowUp", "ArrowUp", 38);
  await hand.until("leaving line dismisses strip", () => !document.querySelector(".orbit-paste-strip"));
});

step("blocked contexts and non-empty selection do not convert URLs or open the strip", async () => {
  const setSourceMode = async (source: boolean) => {
    await hand.run(async (src: boolean) => {
      const leaf = (window as any).app.workspace.activeLeaf;
      await leaf.setViewState({ ...leaf.getViewState(), state: { ...leaf.getViewState().state, mode: "source", source: src } });
    }, source);
    await new Promise(r => setTimeout(r, 120));
  };

  await setSourceMode(true);
  await placeCursor(2, 17);
  await dispatchPasteOnActive("https://example.com/blocked");
  await new Promise(r => setTimeout(r, 80));
  const fmCheck = await hand.run(() => ({
    text: (window as any).app.workspace.activeLeaf.view.editor.cm.state.doc.line(2).text,
    stripOpen: Boolean(document.querySelector(".orbit-paste-strip")),
  }));
  assert.equal(fmCheck.stripOpen, false, "strip must stay closed in frontmatter");
  assert.equal(fmCheck.text.includes('"card"'), false, "no card conversion in frontmatter");
  await setSourceMode(false);

  const cases: Array<[string, number, number, number?]> = [
    ["fenced code", 13, 0],
    ["inline code", 15, 10],
    ["math", 16, 8],
    ["comment", 17, 11],
    ["markdown link", 18, 13],
    ["selection", 19, 6, 0],
  ];
  for (const [label, ln, ch, anchor] of cases) {
    await placeCursor(ln, ch, anchor ?? ch);
    await dispatchPasteOnActive("https://example.com/blocked");
    await new Promise(r => setTimeout(r, 80));
    const check = await hand.run((lineNum: number) => ({
      text: (window as any).app.workspace.activeLeaf.view.editor.cm.state.doc.line(lineNum).text,
      stripOpen: Boolean(document.querySelector(".orbit-paste-strip")),
    }), ln);
    assert.equal(check.stripOpen, false, "strip must stay closed in " + label);
    assert.equal(check.text.includes('"card"'), false, "no card conversion in " + label);
  }
});

step("offers-only mode keeps URL plain and lets strip convert it to a card", async () => {
  await setCard({ "card.paste-as-card": false });
  await placeCursor(7, 0);
  await dispatchPasteOnActive("https://example.com/plain-first");
  await hand.until("strip shown in offers-only mode", () => Boolean(document.querySelector(".orbit-paste-strip")));
  const before = await hand.run(() => ({
    lineText: (window as any).app.workspace.activeLeaf.view.editor.cm.state.doc.line(7).text,
    currentOffer: document.querySelector<HTMLElement>('.orbit-paste-strip-offer[data-current="true"]')?.dataset.offer ?? null,
  }));
  assert.equal(before.lineText, "https://example.com/plain-first");
  assert.equal(before.currentOffer, "card.paste.plain");

  await hand.clickOn('[data-offer="card.paste.card"]');
  await hand.until("card offer converted plain URL", () =>
    (window as any).app.workspace.activeLeaf.view.editor.cm.state.doc.line(7).text === '[example.com · plain-first](https://example.com/plain-first "card")',
  );
  await setCard({ "card.paste-as-card": true });
});

step("comment rich field formats card and short link, shows strip with cite, and undoes in one step", async () => {
  await hand.run(() => {
    const host = document.createElement("div");
    host.id = "orbit-paste-comment-host";
    host.style.cssText = "position:fixed;right:24px;bottom:140px;width:420px;z-index:20;padding:12px;border:1px solid var(--background-modifier-border);border-radius:8px;background:var(--background-primary);box-shadow:var(--shadow-s);";
    document.body.appendChild(host);
    const composer = (window as any).orbitPasteProbe.mountComposer(host);
    (window as any).__orbitCommentComposer = composer;
    composer.focus();
  });
  await hand.until("comment composer focused", () => Boolean(document.querySelector("#orbit-paste-comment-host .cm-content")));

  await dispatchPasteOnActive("https://arxiv.org/abs/2401.00001");
  await hand.until("strip shown for comment composer paste", () => Boolean(document.querySelector(".orbit-paste-strip")));
  await new Promise(r => setTimeout(r, 120));
  await hand.picture("02-comment-field-strip");

  const fieldCard = await hand.run(() => ({
    kind: (window as any).__orbitCommentComposer.kind,
    text: (window as any).__orbitCommentComposer.text,
    offers: [...document.querySelectorAll<HTMLButtonElement>(".orbit-paste-strip-offer")].map(b => b.dataset.offer),
  }));
  assert.equal(fieldCard.text, '[arxiv.org · 2401.00001](https://arxiv.org/abs/2401.00001 "card")');
  assert.deepEqual(fieldCard.offers, ["card.paste.card", "card.paste.short", "card.paste.plain", "cite.paper"]);

  await hand.clickOn('[data-offer="card.paste.plain"]');
  await hand.until("comment composer reverted to plain URL", () =>
    (window as any).__orbitCommentComposer.text === "https://arxiv.org/abs/2401.00001"
    && !document.querySelector(".orbit-paste-strip"),
  );

  await hand.run(() => {
    (window as any).__orbitCommentComposer.setText("See ");
  });
  await dispatchPasteOnActive("https://example.com/in-comment");
  await hand.until("comment in-sentence paste formatted as short link", () =>
    (window as any).__orbitCommentComposer.text === "See [example.com · in-comment](https://example.com/in-comment)",
  );

  await undoActiveNote();
  await hand.until("single undo reverts comment paste", () =>
    (window as any).__orbitCommentComposer.text === "See ",
  );

  await hand.run(() => {
    (window as any).__orbitCommentComposer?.unload();
    document.querySelector("#orbit-paste-comment-host")?.remove();
  });
});

step("zero web requests left the device during all paste actions", async () => {
  const net = await hand.run(() => {
    const after = performance.getEntriesByType("resource").filter(e => /^https?:/i.test(e.name)).length;
    return {
      logged: (window as any).__orbitNetLog as string[],
      addedResources: after - ((window as any).__orbitBaselineResources as number),
    };
  });
  assert.deepEqual(net.logged, [], "unexpected network requests: " + JSON.stringify(net.logged));
  assert.equal(net.addedResources, 0, "unexpected browser resource loads: " + net.addedResources);
});

await walk(
  session,
  hand,
  "card-paste",
  async () => {
    await hand.until("orbit running", () => Boolean((window as any).app?.plugins?.plugins?.orbit?.running));
    await hand.run(async () => {
      const { orbit } = (window as any).app.plugins.plugins.orbit.running;
      await orbit.part("pasting-sample").start();
      await orbit.still();
    });
    await hand.until("paste probe ready", () => Boolean((window as any).orbitPasteProbe));
    await setCard({ "card.show-in": "off" });
  },
  steps,
);
