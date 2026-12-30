import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, installWith, pastFirstPage, walk } from "../../e2e/hand.ts";
import { Touch } from "../../e2e/touch.ts";
import type { Probe } from "./reading-marks-contributor.ts";

declare const readingProbe: Probe;
const FENCE = "\u0060\u0060\u0060";
/** Each block with the words that are meant, and what is seen of them: the words marked, with a little of what stands beside them. Obsidian draws each of these in its own way. */
const CASES: readonly (readonly [string, string])[] = [
  ["The plan says plan twice and the *second «plan»* counts.", "the second «plan» counts."],
  ["An «escaped \\* star» and [[Other|name]] end.", "An «escaped * star» and name"],
  ["The plan, a **«plan»** and a *plan* here.", "The plan, a «plan» and a plan"],
  ["The plan, a «**plan**» and plan here.", "The plan, a «plan» and plan"],
  ["The plan is in [[plan|the paper]], a «plan».", "the paper, a «plan»."],
  ["The plan is in [«plan»](plan.md) and plan again.", "The plan is in «plan» and plan"],
  ["A pl**an** then «plan», see [here](plan.md).", "A plan then «plan», see here"],
  ["A plan %%plan%% and a «plan».", "A plan  and a «plan»."],
  ["words «end\nand begin» plan", "words «end\nand begin» plan"],
  ["A sentence «with **bold words** in» the middle.", "A sentence «with bold words in» the middle"],
  ["A sentence with **bold «words** in» the middle.", "with bold «words in» the middle"],
  ["# «Budget» plan", "«Budget» plan"],
  ["«## Whole heading»", "«Whole heading»"],
  ["计划里的«计划»是**计划**。", "计划里的«计划»是计划。"],
  ["计划 [[计划|方案]] 的«计划»很计划", "计划 方案 的«计划»很计划"],
  ["The plan ![[Emb]] then «plan» one.", "then «plan» one."],
  ["Now ![[Emb]] the «budget» here", "the «budget» here"],
  ["![plan](x.png) shows the «plan» here ![[Once]]", "shows the «plan» here"],
  ["![[plan.png]] shows that «plan» here ![[Once]]", "shows that «plan» here"],
  ["> [!note]\n> A Note and a «Note» here.", "A Note and a «Note» here."],
  ["> [!note]\n> See [here](Note.md) and «Note» ![Note](y.png)", "See here and «Note» "],
  ["> [!tip]- Title plan\n> body «plan» one\n> plan", "body «plan» one"],
  ["> [!warning] The «title» is meant\n> title", "The «title» is meant"],
  ["Three 1 and[^1] a «1» more.", " a «1» more."],
  ["Let $n$ be n and «n» big n", " be n and «n» big n"],
  ["so «that $x^2$ holds» for all", "so «that 𝑥2 holds» for all"],
  ["the formula «$y^2$» alone", "the formula «𝑦2» alone"],
  ["A &amp; B and «B» & B", "A & B and «B» & B"],
  ["<b>plan</b> a «plan» in HTML", "plan a «plan» in HTML"],
  ["One <!-- plan --> plan «plan» y", "One  plan «plan» y"],
  ["\u0060plan\u0060 a «plan» of code", "plan a «plan» of code"],
  [FENCE + "js\nconst plan = 1\nlet «plan» = plan\n" + FENCE, "plan = 1\nlet «plan» = plan"],
  [FENCE + "\nplain plan, «plan»\n" + FENCE, "plain plan, «plan»"],
  ["[[Other#plan]] the «plan» of it", "> plan the «plan» of it"],
  ["- a plan\n  - b «plan» x\n    - c plan", "b «plan» x"],
  ["- see\n  " + FENCE + "js\n  const «boats» = boats\n  " + FENCE, "const «boats» = boats"],
  ["- [x] «plan» done\n- [ ] plan open", "«plan» done"],
  ["- first «plan\n- second» plan", "first «plan»|«second» plan"],
  ["| a | b |\n| --- | --- |\n| a \\| plan | «plan» c |", "«plan» c"],
  ["| a | b |\n| --- | --- |\n| plan | plan |\n| «plan» | other |", "«plan»"],
  ["==plan== «plan» ~~plan~~", "plan «plan» plan"],
  ["#plan is a «plan» tag", "#plan is a «plan» tag"],
  ["😀 plan 😀 «plan» smile", "😀 plan 😀 «plan» smile"],
  ["https://x.org/plan see «plan» there", "x.org/plan see «plan» there"],
  ["[plan][p] and «plan» again", "plan and «plan» again"],
  ["see «[[Other]] for» more", "see «Other for» more"],
  ["a«aa»a b", "a«aa»a b"],
  ["snake_case_plan, _it_ and «plan»", " and «plan»"],
  ["> plan\n> «plan» quoted", "plan\n«plan» quoted"],
  ["a copy &copy; and «copy»", "[muted] a copy © and copy"],
  [FENCE + "mermaid\ngraph TD; «A»-->B;\n" + FENCE, "[muted]"],
];
const TAIL = "\n\n[^1]: a foot\n\n[p]: http://plan.org\n";
const six = (first = "one") => ["k1 " + first + " budget here", "TODO", "k3 three **budget** here", "TODO", "k6 last budget and budget here"].join("\n\n") + "\n";
const line = (at: number) => "- item " + at + " asks for the plan and the *plan* again", para = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(4);
const LIST = Array.from({ length: 2000 }, (_, at) => line(at)).join("\n") + "\n", BIG = "# Big\n\n" + (para + "\n\n").repeat(4500) + "End\n";

const session = await openOrbitApp({ name: "reading-marks", deadlineMs: 170_000, seedFiles: {
  "Cases.md": CASES.map(([source]) => source.replace(/[«»]/g, "")).join("\n\n") + TAIL, "Six.md": six(), "Big.md": BIG, "List.md": LIST,
  "Proof.md": "Please check this draft.\n\n- Check the date\n- Send the plan\n\nCopyright &copy; our team.\n", "Emb.md": "plan inside the plan\n", "Once.md": "all of the plan\n", "Other.md": "other\n\n# plan\n",
  "Press.md": "Please see [[Other]] for more words of this line.\n\n- [ ] buy milk\n", "Parts.md": "![[Parts of it#One]]\n\n![[Parts of it]]\n", "Parts of it.md": "# One\n\nfirst budget\n\n# Two\n\nsecond budget\n",
} });
await installWith(session.pluginDir, resolve(import.meta.dirname, "reading-marks-contributor.ts"), "modules", true);
const pictures = process.env["ORBIT_GATE_OUT"], hand = new Hand((method, params) => session.host.cdp!.send(method, params), pictures && join(pictures, "reading-marks-"));
const size = (width: number, height: number) => session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });

/** Opens a note in Reading view and waits until all of it that fits the window is drawn. */
const open = (path: string, marks: Probe["marks"][string], late = 0) => hand.run(async (path: string, marks: Probe["marks"][string], late: number) => {
  const { app } = window as any, leaf = app.workspace.getLeaf(false), file = app.vault.getAbstractFileByPath(path);
  readingProbe.presses.length = 0;
  Object.assign(readingProbe, { marks: { [path]: marks, "Parts of it.md": [{ id: "second", stretch: "second «budget»" }] }, late });
  await leaf.openFile(app.vault.getAbstractFileByPath("Other.md"), { state: { mode: "preview" } });
  await leaf.openFile(file, { state: { mode: "preview" } });
  app.workspace.setActiveLeaf(leaf, { focus: true });
  const { renderer } = leaf.view.previewMode;
  for (const end = Date.now() + 9000; Date.now() < end; await new Promise(done => setTimeout(done, 20))) if (renderer.lastText?.length && renderer.asyncSections.length === 0 && renderer.sections.every((one: any) => one.rendered)) break;
  await new Promise(done => setTimeout(done, 60));
}, path, marks, late);
const ready = () => hand.until("the probe watches", () => "readingProbe" in window);

const measure = async (path: string, marks: Probe["marks"][string]) => {
  const now = await hand.run(async (path: string, marks: Probe["marks"][string]) => {
    const { app } = window as any, leaf = app.workspace.getLeaf(false), file = app.vault.getAbstractFileByPath(path), text = await app.vault.read(file);
    await leaf.openFile(app.vault.getAbstractFileByPath("Other.md"), { state: { mode: "preview" } });
    await new Promise(done => setTimeout(done, 200));
    Object.assign(readingProbe, { marks: { [path]: marks }, late: 0 });
    const until = async (wanted: string) => {
      let before = performance.now(), longest = 0, still = 0;
      for (const end = before + 9000; before < end && still < 40;) {
        await new Promise(done => { const { port1, port2 } = new MessageChannel(); port1.onmessage = done; port2.postMessage(0); });
        const now = performance.now(), renderer = leaf.view.previewMode?.renderer;
        longest = Math.max(longest, now - before);
        still = leaf.view.file === file && renderer?.lastText === wanted && renderer.sections.every((one: any) => one.rendered) ? still + now - before : 0;
        before = now;
      }
      if (still < 40) throw new Error(path + " did not finish rendering");
      return Math.round(longest);
    };
    void leaf.openFile(file, { state: { mode: "preview" } });
    const opens = await until(text);
    const next = "new words\n\n" + text, shifted = marks.map(one => ({ ...one, from: one.from! + 11, to: one.to! + 11 }));
    readingProbe.marks[path] = shifted;
    void app.vault.modify(file, next);
    const changes = await until(next), drawn = document.querySelectorAll(".markdown-preview-view .orbit-note-mark").length;
    await app.vault.modify(file, text);
    return { opens, changes, drawn };
  }, path, marks);
  if (path === "List.md") assert.equal(now.drawn, marks.length, "each list mark was drawn");
  else assert.equal(now.drawn > 0, marks.length > 0, path + " drew " + now.drawn);
  return now;
};

const pairedCost = async (path: string, marks: Probe["marks"][string]) => {
  const opens: number[] = [], changes: number[] = [];
  for (let pair = 0; pair < 5; pair++) {
    const bare = await measure(path, []), marked = await measure(path, marks);
    opens.push(marked.opens - bare.opens);
    changes.push(marked.changes - bare.changes);
  }
  const median = (times: number[]) => times.sort((a, b) => a - b)[Math.floor(times.length / 2)]!;
  return { opens: median(opens), changes: median(changes) };
};

const checkBadges = async (phone?: Touch) => {
  const badge = { text: "1", icon: "message-square", label: "1 comment" };
  await open("Proof.md", [{ id: "draft", stretch: "this «draft»" }, { id: "task", kind: "block", stretch: "«- Send the plan»", badge }, { id: "owner", stretch: "«our team»", badge }]);
  for (const theme of ["light", "dark"]) {
    await hand.run((theme: string) => {
      document.body.classList.remove("theme-light", "theme-dark");
      document.body.classList.add("theme-" + theme);
    }, theme);
    await new Promise(done => setTimeout(done, 250));
    await hand.picture((phone ? "phone-" : "narrow-") + theme);
  }
  const seen = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".markdown-preview-view .orbit-note-mark-line")].map(block => {
    const badge = block.querySelector<HTMLElement>(".orbit-note-mark-badge")!, high = block.getBoundingClientRect().height;
    const fits = badge.getBoundingClientRect().height <= parseFloat(getComputedStyle(block).lineHeight);
    badge.style.setProperty("display", "none", "important");
    const grows = high - block.getBoundingClientRect().height;
    badge.style.removeProperty("display");
    return { id: block.dataset["orbitMarkId"], dotted: getComputedStyle(block).outlineStyle === "dotted", grows, fits };
  }));
  assert.deepEqual(seen, [{ id: "task", dotted: false, grows: 0, fits: true }, { id: "owner", dotted: true, grows: 0, fits: true }]);
  const selector = '.orbit-note-mark-badge[data-orbit-mark-id="owner"]';
  if (phone) await phone.tap(selector);
  else await hand.reach("badge on the doubtful block", selector => document.querySelector(selector), selector);
  await hand.until("the doubtful mark opens", () => readingProbe.presses.join() === "owner");
};

const steps: readonly (readonly [string, () => Promise<void>])[] = [
  ["the words that are meant are marked in every kind of block, at once and after the same marks are set again", async () => {
    let at = 0;
    const marks = CASES.map(([source], nth) => { const from = at + source.indexOf("«"), to = at + source.indexOf("»") - 1; at += source.length; return { id: String(nth), from, to }; });
    await size(1100, 9000);
    await open("Cases.md", marks);
    const seen = () => hand.run((most: number) => Array.from({ length: most }, (_, id) => [...document.querySelectorAll<HTMLElement>('.markdown-preview-view [data-orbit-mark-id="' + id + '"]')].map((one, nth, all) => {
      if (one.matches(".orbit-note-mark-line")) return "[" + one.dataset["orbitTone"] + "] " + (one.innerText.length < 60 ? one.innerText : "");
      const range = (from: Node | null, to: Node | null) => { const range = document.createRange(), box = one.closest("p, li, td, h1, h2, code, .callout-title-inner")!; if (from) range.setStartAfter(from); else range.setStart(box, 0); if (to) range.setEndBefore(to); else range.setEnd(box, box.childNodes.length); return range.cloneContents().textContent; };
      const same = (other: Element | undefined) => !!other && other.closest("p, li, td, code") === one.closest("p, li, td, code");
      return (same(all[nth - 1]) ? range(all[nth - 1]!, one) : (nth ? "|" : "") + range(null, one).slice(-24) + "«") + one.textContent + (same(all[nth + 1]) ? "" : "»" + range(one, null).slice(0, 12));
    }).join("")), CASES.length);
    const first = await seen(), wrong = CASES.flatMap(([source, wanted], nth) => first[nth]!.trim().includes(wanted.trim()) ? [] : [{ source, wanted, seen: first[nth] }]);
    assert.deepEqual(wrong, []);
    await hand.run(async () => { readingProbe.put("Cases.md"); await new Promise(done => setTimeout(done, 100)); });
    assert.deepEqual(await seen(), first);
    await size(1100, 800);
  }],
  ["notes embedded whole and in part have their marks", async () => {
    await open("Parts.md", []);
    const seen = () => hand.run(() => [...document.querySelectorAll<HTMLElement>(".markdown-preview-view .markdown-embed")].map(one => [one.innerText.includes("first budget"), ...[...one.querySelectorAll(".orbit-note-mark")].map(mark => mark.parentElement!.textContent)]));
    await hand.until("both parts are drawn", () => [...document.querySelectorAll<HTMLElement>(".markdown-preview-view .markdown-embed")].filter(one => one.innerText.includes("first budget")).length === 2);
    assert.deepEqual(await seen(), [[true], [true, "second budget"]]);
  }],
  ["a change elsewhere never takes a mark away, not for one frame, while the module still thinks, and who selects words keeps them", async () => {
    const badge = { text: "2" };
    await open("Six.md", [{ id: "k1", stretch: "one «budget»", badge }, { id: "k3", stretch: "three **«budget»**", badge }, { id: "k6", stretch: "and «budget» here", badge }], 60);
    const got = await hand.run(async (texts: readonly string[]) => {
      const { app } = window as any, { previewMode } = app.workspace.activeLeaf.view, file = app.workspace.getActiveFile(), root = previewMode.containerEl as HTMLElement, out: unknown[] = [];
      const kept = root.querySelector('[data-orbit-mark-id="k6"]')!, seen = () => [...root.querySelectorAll<HTMLElement>(".orbit-note-mark")].map(one => one.dataset["orbitMarkId"] + one.textContent).join();
      getSelection()!.selectAllChildren(kept.closest("p")!);
      for (const text of texts) {
        const frames = new Set<string>();
        await app.vault.modify(file, text);
        for (const end = performance.now() + 450; performance.now() < end; await new Promise(done => requestAnimationFrame(done))) frames.add(seen());
        out.push([...frames]);
      }
      return { out, kept: kept.isConnected, selected: String(getSelection()), shown: previewMode.renderer.lastText === texts.at(-1) };
    }, ["new words\n\n" + six(), six().replace("TODO\n\n", ""), six(), six().replace("three", "three or more")]);
    const all = "k1budget,k3budget,k6budget";
    assert.deepEqual(got, { out: [[all], [all], [all], [all, "k1budget,k6budget"]], kept: true, selected: "k6 last budget and budget here", shown: true });
  }],
  ["a link opens, a box is ticked, words are selected and copied as they are, and a press on marked words opens the mark", async () => {
    await open("Press.md", [{ id: "line", stretch: "«see [[Other]] for more words» of", badge: { text: "7", icon: "message-square", label: "7 comments" } }, { id: "task", stretch: "«- [ ] buy milk»", kind: "block" }]);
    const at = (selector: string, end = false) => hand.run((selector: string, end: boolean) => { const box = [...document.querySelectorAll(".markdown-preview-view " + selector)].at(end ? -1 : 0)!.getClientRects()[0]!; return { x: end ? box.right - 3 : box.left + 8, y: box.top + box.height / 2 }; }, selector, end);
    const pressed = () => hand.run(async () => { await new Promise(done => setTimeout(done, 80)); return readingProbe.presses.splice(0); });
    const press = async (selector: string) => { const { x, y } = await at(selector); await hand.click(x, y); return pressed(); };
    assert.deepEqual(await press(".orbit-note-mark"), ["line"]);
    assert.deepEqual(await press(".orbit-note-mark-badge"), ["line"]);
    await hand.run(() => { document.querySelector<HTMLElement>(".markdown-preview-view .orbit-note-mark-badge")!.focus(); });
    await hand.key("Enter", "Enter", 13);
    assert.deepEqual(await pressed(), ["line"], "with a key");
    const from = await at(".orbit-note-mark"), to = await at(".orbit-note-mark", true), mouse = (type: string, { x, y }: { x: number; y: number }, buttons: number) => session.host.cdp!.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
    await mouse("mousePressed", from, 1);
    await mouse("mouseMoved", { x: from.x + 40, y: from.y }, 1);
    await mouse("mouseMoved", to, 1);
    await mouse("mouseReleased", to, 0);
    assert.deepEqual([await pressed(), (await hand.run(() => String(getSelection()))).length > 15], [[], true], "who selects opens nothing");
    const line = await hand.run(() => {
      const p = document.querySelector<HTMLElement>(".markdown-preview-view .el-p p")!, badge = p.querySelector<HTMLElement>(".orbit-note-mark-badge")!, high = p.offsetHeight, own = badge.offsetHeight;
      getSelection()!.selectAllChildren(p);
      const copied = String(getSelection()), text = p.textContent;
      getSelection()!.removeAllRanges();
      badge.style.setProperty("display", "none", "important");
      const without = p.offsetHeight;
      badge.style.removeProperty("display");
      return { copied, text, grows: high - without, fits: own <= parseFloat(getComputedStyle(p).lineHeight) };
    });
    const words = "Please see Other for more words of this line.";
    assert.deepEqual(line, { copied: words, text: words, grows: 0, fits: true });
    assert.deepEqual(await press("input[type=checkbox]"), []);
    await hand.until("the box is ticked", async () => (await (window as any).app.vault.adapter.read("Press.md")).includes("- [x] buy milk"));
    assert.deepEqual(await press("a.internal-link"), []);
    await hand.until("the link opens", () => (window as any).app.workspace.getActiveFile().path === "Other.md");
  }],
  ["a passage far below is gone to, and is marked when it comes into view", async () => {
    await size(1100, 800);
    await open("Big.md", [{ id: "far", from: 500_007, to: 500_030 }]);
    const got = await hand.run(async () => {
      const host = [...readingProbe.hosts.values()].find(one => one.note === "Big.md")!, before = host.rectOf("far");
      let scrolled = false;
      const off = host.onViewport(() => { scrolled = true; });
      host.scrollTo(500_007);
      await new Promise(done => setTimeout(done, 400));
      const at = host.rectOf("far");
      off();
      return { scrolled, before, seen: !!at && at.top > 0 && at.top < innerHeight, spans: host.visible().length < 60 };
    });
    assert.deepEqual(got, { scrolled: true, before: null, seen: true, spans: true });
  }],
  ["in 1 MB a change costs what it costs without marks, and a list of 100 kB with 200 marks opens at once", async () => {
    const far = Array.from({ length: 200 }, (_, at) => ({ id: String(at), from: 7 + at * 5000, to: 30 + at * 5000 }));
    const items = Array.from({ length: 200 }, (_, at) => { const from = LIST.indexOf(line(at * 10)) + line(at * 10).indexOf("plan"); return { id: String(at), from, to: from + 4 }; });
    const big = await pairedCost("Big.md", far), list = await pairedCost("List.md", items);
    console.log("Median extra stall in ms across alternating unmarked/marked pairs to limit machine load noise:", JSON.stringify({ big, list }));
    assert.ok(big.changes <= 30 && list.opens <= 200 && list.changes <= 50, JSON.stringify({ big, list }));
  }],
  ["in a narrow desktop pane, icon badges fit the line and a doubtful block has a dotted outline", async () => {
    await hand.run(() => {
      const { workspace } = (window as any).app;
      workspace.leftSplit.collapse();
      workspace.rightSplit.collapse();
    });
    await size(360, 780);
    await checkBadges();
  }],
  ["on a phone, icon badges fit the line and tapping a doubtful block's badge opens it", async () => {
    await hand.run(() => { (window as any).app.workspace.detachLeavesOfType("markdown"); });
    const phone = new Touch(session);
    await phone.emulate("phone");
    await ready();
    await pastFirstPage(hand);
    await checkBadges(phone);
  }],
];
await walk(session, hand, "marks in Reading view", async () => { await size(1100, 800); await ready(); }, steps);
