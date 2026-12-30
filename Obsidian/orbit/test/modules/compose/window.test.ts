import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { signal, type Signal } from "@preact/signals";
import { openCompose } from "../../../src/contracts/compose.ts";
import { offer, type Of, type Stay } from "../../../src/kernel/index.ts";
import type { Journal } from "../../../src/modules/compose/journal.ts";
import type { Picked } from "../../../src/modules/compose/menu.ts";
import { windowFor } from "../../../src/modules/compose/window.ts";
import { screens, type Screens } from "../../../src/ui/host.ts";
import { domHost } from "../../ui/dom-host.ts";
import { MoveDesk, old } from "./desk.ts";

const texts: Record<string, string> = {
  "Plans/Long.md": "# Long\n\n" + Array.from({ length: 30 }, (_, i) => `## Part ${i + 1}\n\nThe words of part ${i + 1}.\n`).join("\n"),
  "Notes/One.md": "# One\n\nFirst.\n",
  "Notes/Two.md": "# Two\n\nSecond.\n",
  "Notes/Three.md": "# Three\n\nThird.\n",
  "Notes/Four.md": "# Four\n\nFourth.\n",
  "Notes/Five.md": "# Five\n\nFifth.\n",
};
const five = ["Notes/One.md", "Notes/Two.md", "Notes/Three.md", "Notes/Four.md", "Notes/Five.md"];
const choices = Object.keys(texts).map(path => ({ path, changed: 1 }));

async function open(t: TestContext, input: object, language: "en" | "zh", picked: Picked | null = null) {
  const dom = domHost();
  t.after(() => dom.dispose());
  (dom.host.language as Signal<"en" | "zh">).value = language;
  Object.assign(dom.host, { notes: () => choices });
  const stop = new AbortController();
  let title = "";
  const ui = { host: dom.host, note: signal(null), notes: { picked: () => picked, caret: () => null } } as unknown as Screens;
  const journal = {
    context: { use: () => ui, own: { all: () => [] } },
    read: async (path: string) => ({ path, text: texts[path], version: "one" }),
  } as unknown as Journal;
  const el = dom.win.document.createElement("div");
  dom.win.document.body.appendChild(el);
  const frame = { el, host: dom.host, signal: stop.signal, input, title: (words: string) => { title = words; }, close: () => stop.abort(), pressed: () => undefined };
  const stay = { signal: stop.signal, leaving: () => {}, call: () => { throw new Error("the dialog is only opened here"); } } as unknown as Stay;
  await windowFor(journal)(frame, stay);
  await new Promise(done => setTimeout(done, 20));
  dom.flushFrames();
  return { el, title: () => title };
}

test("with nothing to move, show or split the reason is said and no dialog opens", { tags: ["compose.choose"] }, async t => {
  const opened: string[] = [];
  let caret: number | null = null;
  const ui = {
    whenAttached: () => () => {}, note: signal(null), notes: { picked: () => null, caret: () => caret }, stay: () => desk.orbit.me,
    open: async (_: unknown, input: Of<typeof openCompose.input>) => { opened.push(input.as); },
  } as unknown as Screens;
  class Shown extends MoveDesk {
    override setup() { const base = super.setup(); return { ...base, services: [...base.services!, offer(screens, ui)] }; }
  }
  const desk = await new Shown().begin({ [old]: "First words.\n\n\nLast words.\n" });
  t.after(() => desk.close());
  const ask = (as: Of<typeof openCompose.input>["as"]) => desk.finish(desk.orbit.me.call(openCompose, { as, path: old }));
  for (const at of [null, 13]) {
    caret = at;
    await assert.rejects(ask("move"), { code: "empty", message: /put the cursor in the paragraph/ });
    await assert.rejects(ask("show"), { code: "empty" });
  }
  await assert.rejects(ask("split"), { code: "no-headings", message: /no headings/ });
  assert.deepEqual(opened, []);
  caret = 2;
  for (const as of ["move", "show", "join"] as const) await ask(as);
  assert.deepEqual(opened, ["move", "show", "join"]);
});

test("the split dialog names the number of chosen sections in its one act", { tags: ["compose.choose"] }, async t => {
  for (const [language, words] of [["en", "Split into 30 notes"], ["zh", "拆成 30 篇笔记"]] as const) {
    const { el } = await open(t, { as: "split", path: "Plans/Long.md" }, language);
    assert.equal(el.querySelector(".orbit-setting-sheet-act [data-tone=main]")?.textContent?.trim(), words);
    assert.equal(el.querySelectorAll("button[data-tone=main]").length, 1);
  }
});

test("the join dialog keeps the chosen order above the picker, removes by its verb and names the number in its one act", { tags: ["compose.choose"] }, async t => {
  for (const [language, act, remove] of [["en", "Join 5 notes", "Remove"], ["zh", "合并 5 篇笔记", "移出"]] as const) {
    const { el } = await open(t, { as: "join", paths: five }, language);
    assert.equal(el.querySelector(".orbit-setting-sheet-act [data-tone=main]")?.textContent?.trim(), act);
    assert.equal(el.querySelectorAll("button[data-tone=main]").length, 1);
    const named = (one: Element) => one.getAttribute("aria-label") || one.textContent?.trim() || "";
    const buttons = [...el.querySelectorAll("button")].map(named);
    assert.equal(buttons.filter(text => text === remove).length, 5);
    assert.deepEqual(buttons.filter(text => text.endsWith(".md")), []);
    assert.deepEqual([...el.querySelectorAll(".orbit-action-row > .orbit-sentence-pattern")].map(one => one.textContent), five);
    const inOrder = [...el.querySelectorAll(".orbit-setting-sheet button, .orbit-setting-sheet input")].map(one => one.tagName + ":" + named(one));
    assert.ok(inOrder.lastIndexOf("BUTTON:" + remove) < inOrder.findIndex(name => name.startsWith("INPUT")), "every chosen note stands above the search of the picker");
    const atEnd = [...el.querySelectorAll<HTMLElement>(".orbit-action-row-end > button")].filter(one => named(one) === remove);
    assert.equal(atEnd.length, 5, "every remove act stands at the right end of its row");
  }
});

test("the join picker leaves out the notes already in the join order", { tags: ["compose.choose"] }, async t => {
  const { el } = await open(t, { as: "join", paths: ["Notes/One.md"] }, "en");
  const offered = () => [...el.querySelectorAll<HTMLElement>(".orbit-picker-list-option")].map(one => one.textContent ?? "");
  assert.ok(offered().some(one => one.includes("Two")), "other notes are offered");
  assert.ok(!offered().some(one => one.includes("One")), "a note already in the join order is not offered");
});

test("the show dialog asks in which note a block is shown and offers a live embed", { tags: ["compose.choose"] }, async t => {
  const text = texts["Notes/One.md"]!;
  for (const [language, title, live, gone] of [["en", "Show in which note?", "Live embed", "Live reference"], ["zh", "显示到哪篇笔记？", "实时嵌入", "实时引用"]] as const) {
    const { el, title: shown } = await open(t, { as: "show", path: "Notes/One.md" }, language, { path: "Notes/One.md", text, spans: [{ from: 0, to: text.length }] });
    assert.equal(shown(), title);
    assert.ok(el.textContent?.includes(live));
    assert.ok(!el.textContent?.includes(gone));
  }
});
