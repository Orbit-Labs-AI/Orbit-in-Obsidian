import assert from "node:assert/strict";
import { test } from "node:test";
import { openNew, openOnBlock } from "../../../src/contracts/comment.ts";
import { Blocks, type Chosen, type Step } from "../../../src/modules/comment/block/choose.ts";
import { chooseBlock } from "../../../src/modules/comment/block/index.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { state, type NotePointing } from "../../../src/ui/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { A, side, TEAM } from "./side-stand.ts";

const NOTE = [
  "# Harbour", "", "Boats leave before noon.", "", "## Fees", "- one boat", "  - in winter", "- two boats", "", "The fee is due.", "",
  "| Boat | Fee |", "| --- | --- |", "| Anna | 40 |", "", "> [!note] Mind", "> the gate", "", "```js", "pay();", "", "leave();", "```", "", "$$", "a^2", "$$", "", "## Crew", "![[anna.png]]", "",
].join("\n");
const blocks = new Blocks(parse(NOTE)), on = (words: string, from = blocks) => from.at(from.tree.text.indexOf(words))!;
const words = (chosen: Chosen | null, from = blocks) => { if (!chosen) return null; const { from: start, to } = from.span(chosen); return from.tree.text.slice(start, to); };
const alone = (text: string, from = blocks): Chosen => ({ first: on(text, from), last: on(text, from) });
const walk = (from: Chosen | null, ...steps: readonly (Step | "more" | "less")[]) => steps.reduce<Chosen | null>((now, step) => step === "more" ? blocks.step(now, "next", true) : step === "less" ? blocks.step(now, "before", true) : blocks.step(now, step), from);

test("each line belongs to the block that a reader sees there, and an empty one between two blocks to none", { tags: ["comment.write"] }, () => {
  assert.equal(blocks.at(NOTE.indexOf("\n\nBoats") + 1), null);
  assert.equal(on("# Harbour").kind, "heading");
  assert.equal(words(alone("two boats")), "- two boats");
  assert.equal(words(alone("in winter")), "- in winter", "the inner item, not the one around it");
  assert.equal(words(alone("one boat")), "- one boat\n  - in winter");
  assert.equal(blocks.at(NOTE.indexOf("pay();\n") + 7)?.kind, "code", "an empty line in the code");
  for (const line of ["| Boat", "| ---", "| Anna"]) assert.equal(on(line).kind, "table", line);
  for (const line of ["> [!note]", "the gate"]) assert.equal(on(line).kind, "callout", line);
  assert.equal(words({ first: blocks.at(NOTE.indexOf("noon.") + 5)!, last: on("Boats") }), "Boats leave before noon.", "right behind the last word");
});

test("a heading stands for its section, and the arrows walk in the order of the text", { tags: ["comment.write"] }, () => {
  assert.equal(words(alone("## Fees")), NOTE.slice(NOTE.indexOf("## Fees"), NOTE.indexOf("\n\n## Crew")));
  const seen = [];
  for (let now = blocks.step(null, "next"); now; now = blocks.step(now, "next")) seen.push(now.first.kind);
  assert.deepEqual(seen, ["heading", "paragraph", "heading", "item", "item", "item", "paragraph", "table", "callout", "code", "formula", "heading", "paragraph"]);
  assert.equal(words(walk(alone("two boats"), "before")), "- in winter");
  assert.equal(words(walk(null, "last")), "![[anna.png]]");
  assert.equal(walk(null, "last", "next"), null, "behind the last one there is nothing");
  assert.equal(blocks.near(NOTE.indexOf("\n\nThe fee") + 1)!.first, on("The fee"), "between two blocks it begins with the next");
});

test("outwards leads to the item, the list, the section and the one around it; inwards to the first inside", { tags: ["comment.write"] }, () => {
  const inner = alone("in winter"), list = "- one boat\n  - in winter\n- two boats";
  assert.equal(words(walk(inner, "out")), "- one boat\n  - in winter", "past the list that holds this item alone");
  assert.equal(words(walk(inner, "out", "out")), list);
  assert.equal(walk(inner, "out", "out", "out")!.first, on("## Fees"));
  assert.equal(walk(inner, "out", "out", "out", "out")!.first, on("# Harbour"));
  assert.equal(walk(inner, "out", "out", "out", "out", "out"), null);
  assert.equal(words(walk(inner, "out", "out", "in")), "- one boat\n  - in winter");
  assert.equal(words(walk(inner, "out", "out", "next")), "The fee is due.", "a list is left at its end");
  assert.equal(words(walk(alone("## Fees"), "in")), "- one boat\n  - in winter");
});

test("with Shift the choice grows and shrinks at its end, and every press is seen", { tags: ["comment.write"] }, () => {
  const items = walk(alone("one boat"), "more")!;
  assert.equal(words(items), "- one boat\n  - in winter\n- two boats", "the inner item is in it already");
  assert.equal(blocks.count(items), 2);
  assert.equal(words(walk(items, "more")), "- one boat\n  - in winter\n- two boats\n\nThe fee is due.");
  assert.equal(words(walk(items, "more", "less")), words(items));
  assert.equal(words(walk(alone("two boats"), "less")), "- in winter\n- two boats", "the other way round it is the same");
  assert.deepEqual(blocks.trail(items), ["Harbour", "Fees"]);
  assert.deepEqual(blocks.trail(alone("## Crew")), ["Harbour"]);
});

test("after an edit the same blocks are chosen again, and what was deleted no longer is", { tags: ["comment.write"] }, () => {
  const text = NOTE.replace("Boats leave", "Some words more. Boats leave"), later = new Blocks(parse(text)), by = text.length - NOTE.length;
  for (const chosen of [alone("two boats"), alone("## Fees"), walk(alone("one boat"), "more")!, walk(alone("in winter"), "out", "out")!]) {
    const { from, to } = blocks.span(chosen);
    assert.equal(words(later.again({ from: from + by, to: to + by }), later), words(chosen));
  }
  assert.equal(later.again({ from: 30, to: 30 }), null);
});

test("five thousand lines are walked without a pause", { tags: ["comment.write"] }, () => {
  const long = new Blocks(parse(Array.from({ length: 5_000 }, (_, at) => at % 50 ? "- item " + at : "\n## Part " + at + "\n").join("\n")));
  let now = long.near(long.tree.text.length / 2), worst = 0;
  for (const step of ["next", "out", "out", "out", "in", "before", "last", "first"] as const) {
    const begun = performance.now();
    now = long.step(now, step) ?? now;
    long.trail(now!);
    worst = Math.max(worst, performance.now() - begun);
  }
  assert.ok(worst < 50, Math.round(worst) + " ms for one key");
});

/** Somebody chooses in this note, beginning at these words. A press at x means the character with that number. */
function choosing(t: { after(end: () => void): void }, begin: string, phone = false) {
  const dom = domHost(), { document } = dom.win, strip = document.createElement("div"), place = document.createElement("div"), text = state(NOTE), taken: string[] = [];
  document.body.append(strip, place);
  strip.tabIndex = -1;
  if (phone) strip.style.width = "360px";
  let framed = "";
  const life = dom.host.life.child();
  const pointing: NotePointing = { ground: { ...dom.host.home }, life, text, begin: NOTE.indexOf(begin), strip, place, frame: span => { framed = span ? text.peek().slice(span.from, span.to) : ""; }, at: event => event.clientX };
  chooseBlock(dom.host, pointing, (from, span) => { taken.push(from.slice(span.from, span.to)); });
  t.after(() => { dom.dispose(); assert.deepEqual(dom.errors.map(String), []); });
  const press = (type: string, words: string, more: MouseEventInit = {}) => place.dispatchEvent(new dom.win.MouseEvent(type, { bubbles: true, cancelable: true, clientX: text.peek().indexOf(words), ...more }));
  return {
    strip, text, taken, life, press, document, flush: () => { dom.flushFrames(); },
    get framed() { return framed; },
    keys(...all: readonly string[]) {
      for (const one of all) strip.dispatchEvent(new dom.win.KeyboardEvent("keydown", { key: one.replace("Shift+", ""), shiftKey: one.startsWith("Shift+"), bubbles: true, cancelable: true }));
      dom.flushFrames();
    },
    button(label: string) {
      const found = [...strip.querySelectorAll("button")].find(one => [one.textContent?.trim(), one.getAttribute("aria-label")].includes(label));
      assert.ok(found, label + " in " + strip.textContent);
      found.click();
      dom.flushFrames();
    },
  };
}

test("a table, a formula, two items in a row and a section are taken by key alone, to the character", { tags: ["comment.write", "comment.exact-selection"] }, t => {
  for (const [begin, keys, words] of [
    ["The fee", ["ArrowDown"], "| Boat | Fee |\n| --- | --- |\n| Anna | 40 |"], ["pay();", ["ArrowDown"], "$$\na^2\n$$"],
    ["one boat", ["Shift+ArrowDown"], "- one boat\n  - in winter\n- two boats"], ["one boat", ["ArrowLeft", "ArrowLeft"], NOTE.slice(NOTE.indexOf("## Fees"), NOTE.indexOf("\n\n## Crew"))],
    ["Boats", ["End"], "![[anna.png]]"], ["Boats", ["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"], "Boats leave before noon."],
  ] as const) {
    const h = choosing(t, begin);
    h.keys(...keys);
    assert.equal(h.framed, words, "it is framed");
    h.keys("Enter", "Enter");
    assert.deepEqual([h.taken, h.life.ended], [[words], true]);
  }
});

test("it says what is chosen and where it stands, and Escape leaves nothing behind", { tags: ["comment.write"] }, async t => {
  const h = choosing(t, "one boat"), said = async () => { await new Promise(done => setImmediate(done)); h.flush(); return h.strip.querySelector(".orbit-sentence-pattern")!.textContent; };
  assert.equal(await said(), "List item · Harbour › Fees");
  h.keys("Shift+ArrowDown");
  assert.equal(await said(), "2 blocks · Harbour › Fees");
  h.keys("End");
  assert.equal(await said(), "Embed · Harbour › Crew");
  h.keys("Escape");
  assert.deepEqual([h.taken, h.life.ended], [[], true]);
});

test("a press chooses, dragging or Shift takes all between, and a second press opens the box", { tags: ["comment.write"] }, t => {
  const h = choosing(t, "Boats");
  h.press("mousedown", "one boat");
  h.press("mousemove", "two boats", { buttons: 1 });
  assert.equal(h.framed, "- one boat\n  - in winter\n- two boats");
  h.press("click", "two boats", { detail: 1 });
  h.press("mousemove", "pay();");
  assert.equal(h.framed, "- one boat\n  - in winter\n- two boats", "without a press nothing follows the pointer");
  h.press("mousedown", "| Anna");
  h.press("click", "| Anna", { detail: 1 });
  h.press("mousedown", "The fee", { shiftKey: true });
  assert.equal(h.framed, "The fee is due.\n\n| Boat | Fee |\n| --- | --- |\n| Anna | 40 |", "upwards too");
  h.press("mousedown", "a^2");
  h.press("click", "a^2", { detail: 2 });
  assert.deepEqual(h.taken, ["$$\na^2\n$$"]);
});

test("phone block selector offers all steps in one menu beside Cancel and Comment", { tags: ["comment.write"] }, async t => {
  const h = choosing(t, "in winter", true);
  const controls = [...h.strip.querySelectorAll("button")];
  assert.equal(controls.length, 3);
  assert.match(controls[0]!.textContent!, /List item/);
  assert.equal(controls[0]!.getAttribute("aria-haspopup"), "menu");
  assert.equal(controls[1]!.dataset.words, "icon");
  assert.equal(controls[2]!.dataset.tone, "main");
  controls[0]!.click();
  h.flush();
  await new Promise(done => setImmediate(done));
  const steps = [...h.document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  assert.deepEqual(steps.map(s => s.textContent?.trim()), ["Outer block", "Inner block", "Add the next block"]);
  steps[2]!.click();
  h.flush();
  h.button("Comment");
  assert.deepEqual(h.taken, ["- in winter\n- two boats"]);
});

test("desktop block actions stay side by side", { tags: ["comment.write"] }, t => {
  const h = choosing(t, "in winter");
  h.button("Outer block");
  assert.equal(h.framed, "- one boat\n  - in winter");
  h.button("Inner block");
  assert.equal(h.framed, "- in winter");
  h.button("Add the next block");
  assert.equal(h.framed, "- in winter\n- two boats");
  h.button("Comment");
  assert.deepEqual(h.taken, ["- in winter\n- two boats"]);
});

test("while others write, the same words stay chosen, and what is deleted gives way to the next block", { tags: ["comment.write"] }, t => {
  const h = choosing(t, "two boats");
  h.text.value = NOTE.replace("Boats leave", "A new line.\n\nBoats leave");
  assert.equal(h.framed, "- two boats");
  h.text.value = h.text.value.replace("- two boats", "- two boats and more");
  assert.equal(h.framed, "- two boats and more");
  h.text.value = h.text.value.replace("- two boats and more\n", "");
  h.keys("Enter");
  assert.equal(h.taken.length, 1);
  assert.doesNotMatch(h.taken[0]!, /two boats/);
});

test("an agent only asks for it, and on a private note the box says that it is about the whole note", { tags: ["comment.write"] }, async t => {
  const h = await side(t, TEAM), diary = "Private/Diary.md", input = () => h.openedDialogs.at(-1)?.input;
  await h.share("");
  await h.go(A);
  const answer = await h.world.finish(h.device.orbit.as({ person: "me", agent: { id: "crew" } }, "agent").call(openOnBlock, {}));
  assert.deepEqual([answer.out, h.openedDialogs.length], [{ shown: "offered" }, 0]);
  h.services.files.put(diary, "# Diary\n\nOnly for me.\n");
  h.services.files.flush();
  await h.settle();
  await h.go(diary);
  await h.world.finish(h.me.call(openOnBlock, {}));
  assert.deepEqual(input(), { on: await h.keyOf(diary), selected: true });
  for (const operation of [openNew, openOnBlock]) {
    await h.go(A);
    await h.world.finish(h.me.call(operation, { path: diary }));
    assert.equal(h.activeNote.peek()?.path, diary, "the menu of a note is about that note, also while another one is open");
    assert.equal((input() as { on?: string }).on, await h.keyOf(diary));
  }
  await h.go(null);
  await assert.rejects(h.world.finish(h.me.call(openOnBlock, {})), { code: "no-note" });
});
