import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { build } from "esbuild";
import { openChrome } from "../kit/chrome.ts";
import type { Screen } from "../kit/screen.ts";
import { OBSIDIAN_STUB_SOURCE } from "./obsidian-stub.ts";
import type { stand as Stand } from "./reading-stand.ts";

declare const stand: typeof Stand;
let chrome: Awaited<ReturnType<typeof openChrome>>, page: Screen;

before(async () => {
  const sheets = await Promise.all(["../host/elements.css", "../../../src/ui/base.css", "../../../src/ui/rich-field/field.css"].map(name => readFile(join(import.meta.dirname, name), "utf8")));
  const [{ outputFiles }, opened] = await Promise.all([build({
    entryPoints: [join(import.meta.dirname, "reading-stand.ts")], bundle: true, write: false, format: "iife", platform: "browser",
    banner: { js: 'globalThis.process = { platform: "darwin" }; globalThis[Symbol.for("orbit.obsidianStubFields")] = {};' },
    plugins: [{ name: "obsidian", setup: it => {
      it.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
      it.onLoad({ filter: /./, namespace: "stub" }, () => ({ contents: OBSIDIAN_STUB_SOURCE }));
    } }],
  }), openChrome()]);
  chrome = opened;
  page = await chrome.page("about:blank");
  await page.run((css: string) => { document.head.append(Object.assign(document.createElement("style"), { textContent: css })); }, sheets.join("\n"));
  await page.send("Runtime.evaluate", { expression: outputFiles[0]!.text });
});
after(() => chrome?.close());

test("the frame of a composer takes the colour of the focus, its field has no line of its own, and Send is filled only when enabled", async () => {
  const shown = await page.run(() => {
    const composer = document.createElement("div"), frame = document.createElement("div"), field = document.createElement("div"), input = document.createElement("textarea"), send = document.createElement("button");
    composer.className = "orbit-composer";
    composer.style.cssText = "--orbit-here: navy; --orbit-edge: gray; --orbit-soft: slategray; --background-modifier-border-focus: navy";
    frame.className = "orbit-composer-frame";
    field.className = "orbit-field";
    send.className = "mod-cta";
    send.disabled = true;
    field.append(input);
    frame.append(field);
    composer.append(frame, send);
    document.body.append(composer);
    const rest = getComputedStyle(field), line = getComputedStyle(frame), sendStyle = getComputedStyle(send);
    const idle = [rest.backgroundColor, rest.backgroundImage, rest.borderTopWidth, rest.borderBottomWidth, line.borderBottomWidth, line.borderBottomColor, sendStyle.backgroundColor];
    input.focus();
    send.disabled = false;
    const active = [rest.borderBottomWidth, line.borderBottomColor, sendStyle.backgroundColor];
    composer.remove();
    return { idle, active };
  });
  const clear = "rgba(0, 0, 0, 0)", accent = "rgb(0, 0, 128)";
  assert.deepEqual(shown, { idle: [clear, "none", "0px", "0px", "1px", "rgb(128, 128, 128)", clear], active: ["0px", accent, accent] });
});

test("a long note where nothing is marked is asked one thing at each change, and one with marks only for the blocks on the page", { tags: ["editor.live-field"] }, async () => {
  const cost = await page.run(async () => {
    const got: Record<string, readonly number[]> = {}, read = Document.prototype.createTreeWalker;
    let reads = 0;
    Document.prototype.createTreeWalker = function (...all) { reads++; return read.apply(this, all); };
    for (const marked of [0, 200]) {
      const text = Array.from({ length: 4500 }, (_, at) => "paragraph " + at + " of a long note").join("\n\n");
      const made = stand.module("a", text => Array.from({ length: marked }, (_, at) => { const from = text.indexOf("paragraph " + at * 20 + " "); return { id: String(at), from, to: from + 9 }; }));
      const shown = stand.open(made).preview().draw(text), counts: number[] = [];
      const count = async (change: () => void) => { await stand.rest(); const { asked } = shown, before = reads; change(); await stand.rest(); counts.push(shown.asked - asked, reads - before); };
      await count(() => {});
      await count(() => { shown.draw("new words\n\n" + text); });
      await count(() => { shown.look(2000); });
      await count(() => { shown.look(2001); });
      got[marked] = [made.told, ...counts];
      shown.close();
    }
    Document.prototype.createTreeWalker = read;
    return got;
  });
  assert.deepEqual(cost[0], [1, 0, 0, 2, 0, 1, 0, 1, 0], "one question more when the module answers");
  const [told, , , asked, read, scrolled, readThere, step, readNext] = cost[200]!;
  assert.equal(told, 1);
  assert.ok(asked! <= 42 && scrolled! <= 42 && step! <= 2, "asked for " + [asked, scrolled, step]);
  assert.deepEqual([read, readThere, readNext], [0, 2, 0], "a block is read only when a mark falls into it that wasn't there");
});

for (const late of [false, true]) test("a change draws only the blocks with other words again" + (late ? ", also while the module still thinks" : "") + ", and who selects words keeps them", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async (late: boolean) => {
    const made = stand.module("a", stand.all(stand.on("«one» alpha"), stand.on("three «gamma» words"), stand.on("five **«epsilon»** words", { badge: { text: "2" } })), { late });
    const text = "one alpha words\n\ntwo beta words\n\nthree gamma words\n\nfive **epsilon** words", shown = stand.open(made).preview().draw(text);
    await stand.rest();
    const first = shown.seen(), marks = [...shown.root.querySelectorAll(".orbit-note-mark")], out: unknown[] = [];
    getSelection()!.selectAllChildren(shown.root.lastElementChild!);
    for (const next of ["zero words\n\n" + text, text.replace("two beta words\n\n", ""), text.replace("three", "three and"), text]) {
      shown.draw(next);
      await stand.rest();
      const thinking = shown.seen();
      if (late) { made.put(); await stand.rest(); }
      out.push([marks.map(one => one.isConnected), String(getSelection()), late ? thinking : null, shown.seen()]);
    }
    shown.close();
    return { first, out };
  }, late);
  const [one, two, three, five] = ["«one» alpha words", "two beta words", "three «gamma» words", "five «epsilon»(2) words"];
  const selected = "five epsilon words", all = [true, true, true];
  assert.deepEqual(got.first, [one, two, three, five]);
  assert.deepEqual(got.out, late ? [
    [all, selected, ["zero words", one, two, three, five], ["zero words", one, two, three, five]],
    [all, selected, [one, three, five], [one, three, five]],
    [[true, false, true], selected, [one, two, "three and gamma words", five], [one, two, "three and gamma words", five]],
    [[true, false, true], selected, [one, two, "three gamma words", five], [one, two, three, five]],
  ] : [
    [all, selected, null, ["zero words", one, two, three, five]],
    [all, selected, null, [one, three, five]],
    [[true, false, true], selected, null, [one, two, "three and gamma words", five]],
    [[true, false, true], selected, null, [one, two, three, five]],
  ]);
});

test("the words that are meant are marked, whatever marks them up and whatever else is drawn beside them", { tags: ["editor.live-field"] }, async () => {
  const embed = '<span class="internal-embed markdown-embed is-loaded"><span class="embed-title">plan</span><span>the plan here</span></span>', formula = (tex: string) => '<span class="math math-inline is-loaded"><mjx-container><mjx-c>' + tex + "</mjx-c></mjx-container></span>";
  const cases: readonly (readonly [string, string, string])[] = [
    ["The plan, a **«plan»** and a *plan* here", "<p>The plan, a <strong>plan</strong> and a <em>plan</em> here</p>", "The plan, a «plan» and a plan here"],
    ["a pl**an** then «plan», see [here](plan.md)", '<p>a pl<strong>an</strong> then plan, see <a href="plan.md">here</a></p>', "a plan then «plan», see here"],
    ["with **bold «words** in» the middle", "<p>with <strong>bold words</strong> in the middle</p>", "with bold «words in» the middle"],
    ["![plan](x.png) shows the «plan» here ![[Once]]", "<p><img alt=\"plan\"> shows the plan here " + embed + "</p>", "shows the «plan» here planthe plan here"],
    ["Now ![[Once]] the «plan» here", "<p>Now " + embed + " the plan here</p>", "Now planthe plan here the «plan» here"],
    ["a %%plan%% plan and the «plan»", "<p>a  plan and the plan</p>", "a plan and the «plan»"],
    ["so «that $x^2$ holds» for x", "<p>so that " + formula("x2") + " holds for x</p>", "so «that x2 holds» for x"],
    ["let $n$ be n and «n»", "<p>let " + formula("n") + " be n and n</p>", "let n be n and «n»"],
    ["1 more[^1] and «1» here", '<p>1 more<sup class="footnote-ref"><a>1</a></sup> and 1 here</p>', "1 more1 and «1» here"],
    ["[[Other#plan]] and the «plan»", '<p><a class="internal-link">Other &gt; plan</a> and the plan</p>', "Other > plan and the «plan»"],
    ["b &lt;b&gt; <b>b</b> \\*«b»\\* b", "<p>b &lt;b&gt; <b>b</b> *b* b</p>", "b <b> b *«b»* b"],
    ["snake_case_plan and _it_ «plan»", "<p>snake<em>case_plan and _it</em> plan</p>", "snakecase_plan and _it «plan»"],
    ["> [!note]\n> A Note and a «Note»", '<div class="callout"><div class="callout-title"><div class="callout-title-inner">Note</div></div><div class="callout-content"><p>A Note and a Note</p></div></div>', "NoteA Note and a «Note»"],
    ["| a | plan |\n| --- | --- |\n| plan | «plan» | plan |", "<table><tr><th>a</th><th>plan</th></tr><tr><td>plan</td><td>plan</td></tr></table>", "[muted]aplanplanplan"],
    ["- a plan\n  - b «plan»\n    - plan c", "<ul><li>a plan<ul><li>b plan<ul><li>plan c</li></ul></li></ul></li></ul>", "a planb «plan»plan c"],
    ["- TODO\n- «TODO»\n- odd &copy; item", "<ul><li>TODO</li><li>TODO</li><li>odd © item</li></ul>", "TODO«TODO»odd © item"],
    ["«# Budget plan»", '<h1><span class="heading-collapse-indicator collapse-indicator"><svg><title>plan</title></svg></span>Budget plan</h1>', "plan«Budget plan»"],
    ["计划 [[计划|方案]] 的«计划»很计划", '<p>计划 <a class="internal-link">方案</a> 的计划很计划</p>', "计划 方案 的«计划»很计划"],
  ];
  for (const [marked, html, seen] of cases) assert.deepEqual(await page.run(async (marked: string, html: string) => {
    const source = marked.replace(/[«»]/g, ""), shown = stand.open(stand.module("a", stand.on(marked))).preview().draw("before\n\n" + source, { [source]: html });
    await stand.rest();
    const seen = shown.seen()[1];
    shown.close();
    return seen;
  }, marked, html), seen, marked);
});

test("a mark whose words aren't drawn as they are written stands on its block with its badge, and a press there opens it", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const picture = "\u0060\u0060\u0060mermaid\ngraph A\n\u0060\u0060\u0060", html = { "a copy &copy; here": "<p>a copy © here</p>", [picture]: "<div class=\"mermaid\"><svg width=\"40\" height=\"20\"><text>A</text></svg></div>" };
    const made = stand.module("a", stand.all(stand.on("a «copy» &copy;", { badge: { text: "3" } }), stand.on(picture.replace("\u0060\u0060\u0060m", "«\u0060\u0060\u0060m") + "»", { id: "all of it" })));
    const shown = stand.open(made).preview().draw("a copy &copy; here\n\n" + picture, html);
    await stand.rest();
    const seen = shown.seen(), at = (el: Element) => { const { left, top, height } = el.getBoundingClientRect(); return { x: left + 5, y: top + height / 2 }; };
    Object.assign(window, { made, shown });
    const range = document.createRange();
    range.selectNodeContents(shown.root.querySelector("p")!);
    const { right, top } = range.getClientRects()[0]!;
    return { seen, words: at(shown.root.querySelector("p")!), badge: at(shown.root.querySelector(".orbit-note-mark-badge")!), picture: at(shown.root.querySelector("svg")!), beside: { x: right + 200, y: top + 5 } };
  });
  assert.deepEqual(got.seen, ["[muted]a copy © here(3)", "[accent]A"]);
  for (const point of [got.words, got.beside, got.badge, got.picture]) await page.click(point);
  assert.deepEqual(await page.run(() => { const { made, shown } = window as unknown as { made: { presses: string[] }; shown: { close(): void } }; shown.close(); return made.presses; }), ["copy", "copy", "all of it"]);
});

test("a comment on a whole item, cell or paragraph tints just that", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const block = { kind: "block", badge: { text: "1" } } as const, text = "- one\n- two\n- three\n\nwords";
    const shown = stand.open(stand.module("a", stand.all(stand.on("«- two»\n", block), stand.on("«words»", block)))).preview().draw(text);
    await stand.rest();
    const seen = shown.seen(), tinted = [...shown.root.querySelectorAll(".orbit-note-mark-line")].map(({ tagName }) => tagName);
    shown.close();
    return { seen, tinted };
  });
  assert.deepEqual(got, { seen: ["one [accent]two(1) three", "[accent]words(1)"], tinted: ["LI", "P"] });
});

test("code keeps its marks when it is coloured afterwards, and never takes a badge for its words", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const code = "\u0060\u0060\u0060js\nconst plan = 1\nlet plan2 = plan\n\u0060\u0060\u0060", made = stand.module("a", stand.on("plan2 = «plan»", { badge: { text: "7" } }));
    const shown = stand.open(made).preview().draw("before\n\n" + code), colour = (el: Element) => { el.innerHTML = el.textContent.replace(/\b(const|let)\b/g, '<span class="token">$1</span>'); el.classList.add("is-loaded"); };
    await stand.rest();
    const first = shown.seen()[1];
    colour(shown.root.querySelector("code")!);
    await stand.rest();
    const coloured = [shown.seen()[1], shown.root.querySelectorAll(".token").length];
    /** The same code in another block: Obsidian takes the coloured element over, with what stands in it. */
    made.marks = () => [];
    shown.draw("before that\n\n" + code, { [code]: '<pre class="other"><code>' + "const plan = 1\nlet plan2 = plan\n" + "</code></pre>" });
    await stand.rest();
    const taken = [shown.seen()[1], shown.root.querySelectorAll(".token").length];
    shown.close();
    return { first, coloured, taken };
  });
  assert.deepEqual(got, { first: "const plan = 1 let plan2 = «plan»(7)", coloured: ["const plan = 1 let plan2 = «plan»(7)", 2], taken: ["const plan = 1 let plan2 = plan", 2] });
});

test("many blocks of code that are coloured in the same moment all keep their marks", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const code = (at: number) => "\u0060\u0060\u0060js\nlet boat" + at + " = plan\n\u0060\u0060\u0060", all = Array.from({ length: 35 }, (_, at) => at);
    const one = stand.open(stand.module("a", stand.all(...all.map(at => stand.on("«boat" + at + "» =", { id: String(at) }))))), shown = one.preview().draw(all.map(code).join("\n\n"));
    await stand.rest();
    for (const el of shown.root.querySelectorAll("code")) el.innerHTML = el.textContent.replace("let", '<span class="token">let</span>');
    await stand.rest();
    const marked = shown.root.querySelectorAll(".orbit-note-mark").length;
    shown.close();
    return { marked, faults: one.faults };
  });
  assert.deepEqual(got, { marked: 35, faults: [] });
});

test("a block that Obsidian draws anew in place, or that comes back into view, has its marks", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const text = ["a copy &copy; here", ...Array.from({ length: 100 }, (_, at) => "paragraph " + at)].join("\n\n"), html = { "a copy &copy; here": "<p>a copy © here</p>" };
    const shown = stand.open(stand.module("a", stand.all(stand.on("a «copy»"), stand.on("«paragraph» 3\n"), stand.on("«paragraph» 90\n")))).preview().draw(text, html), look = async () => { await stand.rest(); return shown.seen().filter(one => /[«[]/.test(one)); }, out = [await look()];
    shown.again();
    out.push(await look());
    shown.look(60);
    out.push(await look());
    shown.again();
    shown.look(0);
    out.push(await look());
    shown.close();
    return out;
  });
  const top = ["[muted]a copy © here", "«paragraph» 3"];
  assert.deepEqual(got, [top, top, ["«paragraph» 90"], top]);
});

test("links, boxes and selected words stay Obsidian's, and of several marks the innermost whose module listens is pressed", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const text = "see [[Other]] and more words", html = { [text]: '<p>see <a class="internal-link">Other</a> and <input type="checkbox"> more words</p>' };
    const block = stand.module("block", stand.on("«" + text + "»", { kind: "block" })), outer = stand.module("outer", stand.on("«see [[Other]] and more words»")), inner = stand.module("inner", stand.on("«more» words")), deaf = stand.module("deaf", stand.on("more «words»"), { deaf: true });
    const shown = stand.open(block, inner, outer, deaf).preview().draw(text, html);
    await stand.rest();
    let around = 0;
    shown.scroller.addEventListener("click", () => { around++; });
    /** With a pointer in the middle of the words, or beside them, or with a key. */
    const press = (el: Element, way: "on" | "beside" | "key" = "on") => { const { left, top, width, height } = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: way === "key" ? 0 : 1, clientX: way === "beside" ? innerWidth + 90 : left + width / 2, clientY: top + height / 2 })); };
    const find = (words: string) => [...shown.root.querySelectorAll(".orbit-note-mark")].filter(one => one.textContent === words).at(-1)!;
    const out: unknown[] = [], look = () => { out.push([block, outer, inner].flatMap(({ presses }) => presses.splice(0).map(() => 0).length ? [1] : [0])); };
    press(shown.root.querySelector("a")!.firstElementChild!); look();
    press(shown.root.querySelector("input")!); look();
    press(find("more")); look();
    press(find("words")); look();
    press(find("see ")); look();
    press(find("see "), "beside"); look();
    getSelection()!.selectAllChildren(find("more"));
    press(find("more")); look();
    press(find("more"), "key"); look();
    getSelection()!.removeAllRanges();
    shown.close();
    return { out, around };
  });
  assert.deepEqual(got, { out: [[0, 0, 0], [0, 0, 0], [0, 0, 1], [0, 1, 0], [0, 1, 0], [0, 0, 0], [0, 0, 0], [0, 0, 1]], around: 8 });
});

test("a note embedded in a marked block has its own marks and takes the press on them", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const made = stand.module("a", text => text.startsWith("inner") ? stand.on("inner «plan»")(text) : stand.on("«![[Inner]]»", { kind: "block", id: "embed" })(text)), one = stand.open(made);
    const shown = one.preview().draw("![[Inner]]", { "![[Inner]]": '<p><span class="internal-embed"></span></p>' });
    await stand.rest();
    const inner = one.preview(shown.root.querySelector<HTMLElement>(".internal-embed")!);
    inner.path = "Inner.md";
    inner.draw("inner plan here");
    await stand.rest();
    const seen = [inner.seen(), shown.root.firstElementChild!.className];
    inner.root.querySelector(".orbit-note-mark")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    inner.root.querySelector("p")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    made.marks = text => text.startsWith("inner") ? stand.on("inner «plan»")(text) : [];
    for (const { host } of [made]) host.set([], host.version);
    shown.draw("![[Inner]]\n\nend", { "![[Inner]]": '<p><span class="internal-embed"></span></p>' });
    await stand.rest();
    const after = inner.seen();
    inner.close();
    shown.close();
    return { seen, presses: made.presses, after };
  });
  assert.deepEqual(got.seen, [["inner «plan» here"], "orbit-note-mark-line"]);
  assert.deepEqual(got.presses, ["plan", "embed"]);
});

test("marks and badges add nothing to the text and nothing to the line: what is copied, searched or coloured is the note", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const text = "Take **some marked** words of a line here", shown = stand.open(stand.module("a", stand.on("«some marked** words» of", { badge: { text: "7", icon: "message", label: "7 comments" } }))).preview().draw(text);
    await stand.rest();
    const el = shown.root.firstElementChild!, high = el.getBoundingClientRect().height;
    getSelection()!.selectAllChildren(el);
    const out = { seen: shown.seen(), text: el.textContent, copied: String(getSelection()) };
    getSelection()!.removeAllRanges();
    Object.assign(window, { shown, badge: el.querySelector(".orbit-note-mark-badge") });
    for (const one of el.querySelectorAll<HTMLElement>(".orbit-note-mark-badge")) one.style.setProperty("display", "none", "important");
    const grew = high - el.getBoundingClientRect().height;
    for (const one of el.querySelectorAll<HTMLElement>(".orbit-note-mark-badge")) one.style.removeProperty("display");
    return { ...out, grew };
  });
  const words = "Take some marked words of a line here";
  assert.deepEqual(got, { seen: ["Take «some marked words»(7) of a line here"], text: words, copied: words, grew: 0 });
  const { result } = await page.send("Runtime.evaluate", { expression: "badge" }) as { result: { objectId: string } };
  const { nodes } = await page.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false }) as { nodes: { role: { value: string }; name: { value: string } }[] };
  assert.deepEqual([nodes[0]!.role.value, nodes[0]!.name.value], ["button", "7 comments"]);
  await page.run(() => { (window as unknown as { shown: { close(): void } }).shown.close(); });
});

test("a note that was open before the module is marked when it comes, and is as before when it goes or breaks", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const one = stand.open(), shown = one.preview().draw("some words here\n\nand &copy;", { "and &copy;": "<p>and ©</p>" });
    await stand.rest();
    const html = () => shown.root.innerHTML.replaceAll(' class=""', ""), before = html(), out: unknown[] = [], made = stand.module("a", stand.all(stand.on("«words»"), stand.on("«and» &copy;", { title: "perhaps", badge: { text: "1" } })));
    for (let turn = 0; turn < 3; turn++) {
      one.modules(made);
      out.push(shown.seen());
      one.modules();
      out.push(html() === before);
    }
    const broken = stand.module("broken", stand.on("«some» words"), { throws: true });
    one.modules(broken);
    out.push(html() === before, one.faults, made.ended);
    one.modules(made);
    shown.close();
    out.push(made.ended);
    return out;
  });
  const marked = ["some «words» here", "[muted]and ©(1)"];
  assert.deepEqual(got, [marked, true, marked, true, marked, true, true, ["broken.watch"], 3, 4]);
});

test("positions of an older text are refused, the module hears of the new one, and another note in the same pane is watched afresh", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const made = stand.module("a", () => []), one = stand.open(made), shown = one.preview().draw("one\n\ntwo\n\nfive epsilon words"), out: unknown[] = [];
    await stand.rest();
    const old = made.host.version, next = "one\n\nfive epsilon words", from = next.indexOf("epsilon"), marks = [{ id: "e", from, to: from + 7 }];
    shown.draw(next);
    out.push(made.host.set(marks, old), one.faults, made.told, made.host.slice(0, made.host.length) === next, shown.seen());
    out.push(made.host.set(marks, made.host.version), shown.seen(), made.host.rectOf("e")!.width > 0, made.host.rectOf("gone"), made.host.visible());
    shown.path = "Other.md";
    shown.draw("other epsilon");
    await stand.rest();
    out.push(made.host.note, made.ended, made.told, shown.seen());
    shown.close();
    return out;
  });
  assert.deepEqual(got, [false, ["a.set"], 1, true, ["one", "five epsilon words"], true, ["one", "five «epsilon» words"], true, null, [{ from: 0, to: 3 }, { from: 5, to: 23 }], "Other.md", 1, 1, ["other epsilon"]]);
});

test("a renamed note keeps its marks, also where only some of its blocks have been drawn since, and a new note of the old name is another", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const made = stand.module("a", stand.on("«one» alpha")), one = stand.open(made), shown = one.preview().draw("one alpha\n\ntwo"), out: unknown[] = [];
    const look = async () => { await stand.rest(); out.push([made.host.note, made.ended, shown.seen()]); };
    await look();
    one.rename("Note.md", "New.md");
    await look();
    shown.path = "New.md";
    shown.draw("zero\n\none alpha\n\ntwo");
    await look();
    shown.path = "Note.md";
    shown.draw("one alpha again");
    await look();
    shown.close();
    return out;
  });
  assert.deepEqual(got, [
    ["Note.md", 0, ["«one» alpha", "two"]], ["New.md", 1, ["«one» alpha", "two"]],
    ["New.md", 1, ["zero", "«one» alpha", "two"]], ["Note.md", 2, ["«one» alpha again"]],
  ]);
});

test("going to a passage goes to its line, also where nothing of it is on the page yet", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const made = stand.module("a", () => []), one = stand.open(made), shown = one.preview().draw(Array.from({ length: 300 }, (_, at) => "paragraph " + at).join("\n\n"));
    await stand.rest();
    made.host.scrollTo(made.host.slice(0, made.host.length).indexOf("graph 250"));
    shown.close();
    return one.went;
  });
  assert.deepEqual(got, [500]);
});

test("a mark across blocks has one badge at its end, and its last sign of a list tints nothing", { tags: ["editor.live-field"] }, async () => {
  const seen = await page.run(async () => {
    const badge = { text: "1" }, shown = stand.open(stand.module("a", stand.all(stand.on("«words end\n\nand begin» here", { badge }), stand.on("«the last»\n", { badge })), {})).preview().draw("words end\n\nand begin here\n\nthe last\n\n- item");
    await stand.rest();
    const first = shown.seen();
    shown.close();
    const more = stand.open(stand.module("a", stand.on("the «last\n\n- »item"))).preview().draw("the last\n\n- item");
    await stand.rest();
    const second = more.seen();
    more.close();
    return [first, second];
  });
  assert.deepEqual(seen, [["«words end»", "«and begin»(1) here", "«the last»(1)", "item"], ["the «last»", "item"]]);
});

test("the pointer is reported when it comes onto a mark and when it leaves", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const made = stand.module("a", stand.all(stand.on("«one» and"), stand.on("«**two** too»"))), shown = stand.open(made).preview().draw("one and **two** too");
    await stand.rest();
    const over = (el: Element) => { el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); }, [one, two, too] = shown.root.querySelectorAll(".orbit-note-mark");
    for (const el of [one!, one!, shown.root.querySelector("p")!, two!, too!]) over(el);
    shown.root.dispatchEvent(new MouseEvent("mouseleave"));
    shown.close();
    return made.hovers;
  });
  assert.deepEqual(got, ["one", null, "**two** too", null]);
});

test("somebody who takes every mark out again doesn't keep Obsidian busy for ever", { tags: ["editor.live-field"] }, async () => {
  const got = await page.run(async () => {
    const one = stand.open(stand.module("a", stand.on("«words»"))), shown = one.preview().draw("some words here"), el = shown.root.firstElementChild!;
    let turns = 0;
    const other = new MutationObserver(() => { if (el.querySelector(".orbit-note-mark") && turns++ < 500) el.innerHTML = "<p>some words here</p>"; });
    other.observe(el, { childList: true, subtree: true });
    await stand.rest();
    await stand.rest();
    other.disconnect();
    shown.close();
    return { turns, faults: one.faults };
  });
  assert.ok(got.turns > 1 && got.turns < 40, String(got.turns));
  assert.deepEqual(got.faults, ["editor.note-marks.reading"]);
});
