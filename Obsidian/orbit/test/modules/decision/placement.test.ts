import { test } from "node:test";
import assert from "node:assert/strict";
import { blockText, insertBlock, listSelection, locations, optionsFrom, replaceSelection, requestAt } from "../../../src/modules/decision/placement.ts";

const decision = "decision:print";
const block = () => blockText(decision, 'Which press: "A" or B?');
const change = (text: string, at: number) => {
  const { from, to, insert } = insertBlock(text, at, block());
  return text.slice(0, from) + insert + text.slice(to);
};

test("one canonical decision block survives copying; old examples in comments and code are not places", { tags: ["decision.place", "decision.places"] }, () => {
  const card = block();
  assert.match(card, /^\x60{3}orbit\ndecision: .*\nid: decision:print\n\x60{3}$/);
  const old = '\x60\x60\x60orbit-decision\n{"id":"decision:other"}\n\x60\x60\x60';
  const body = [card, "%%", old, "%%", "~~~~example", card, "~~~~", old, card].join("\n");
  assert.deepEqual(locations(body).map(one => one.decision), [decision, "decision:other", decision]);
});

test("legacy links keep their spelling and inline code cannot hide a later paragraph's comment", { tags: ["decision.places"] }, () => {
  const old = (id: string) => ["~~~orbit-choice", JSON.stringify({ id }), "~~~"].join("\n");
  const uuid = "ABCDEF01-1234-5678-9ABC-123456789ABC";
  const shown = [old(uuid), old("decision:other")].join("\n");
  assert.deepEqual(locations(shown).map(one => one.decision), ["decision:" + uuid, "decision:other"]);
  for (const eol of ["\n", "\r\n"]) {
    const hidden = ["unclosed `", "", "%% `", old("hidden"), "%%", "<!-- ` -->", "`%%`", old("shown")].join(eol);
    assert.deepEqual(locations(hidden).map(one => one.decision), ["decision:shown"]);
  }
});

test("the whole card takes the quote, callout, or list text indentation without breaking the next line", { tags: ["decision.place"] }, () => {
  for (const [before, label, marks] of [
    ["> [!note] Paper\n> Ask here\n> More", "here", "> "],
    ["> [!note] Paper\n> \n> More", "Paper\n> ", "> "],
    ["- Paper\n  - Colour", "Paper", "  "],
    ["> 1. Ask here\n> 2. Later", "here", ">    "],
  ] as const) {
    const body = change(before, before.indexOf(label) + label.length);
    assert.ok(body.includes(block().split("\n").map(line => marks + line).join("\n")), body);
    assert.equal(locations(body)[0]?.decision, decision, body);
  }
});

test("a selection inside protected syntax and an unfinished tail refuse before writing", { tags: ["decision.place"] }, () => {
  for (const text of ["---\ntitle: Here\n---\nBody", "~~~js\nHere\n~~~", "%% Here %%", "<!-- Here -->", "a \x60Here\x60 b", "    Here", "Before %%\nHere\n%% after", "Before <!--\nHere\n--> after", "Before %%\nHere"]) {
    assert.throws(() => change(text, text.indexOf("Here") + 1), { code: "unsafe-place" }, text);
  }
  assert.throws(() => change("Before %%\nHere\n%% after", 2), { code: "unsafe-place" });
  assert.equal(locations(change("Use `%%` here\nBody", "Use `%%` here\nBody".length)).length, 1);
  for (const open of ["---", "~~~", "\x60\x60\x60js", "%%", "<!--", "$$"]) {
    const text = "Body\n\n" + open + "\nunfinished\n\n";
    const raw = open === "---" ? text.slice(6) : text;
    assert.throws(() => change(raw, raw.length), { code: "unsafe-place" }, raw);
  }
  assert.equal(locations(change("~~~js\nexample\n~~~", "~~~js\nexample\n~~~".length)).length, 1);
});

test("a selection gives the question above and only the list options; a real request is not code, a comment or an answered paragraph", { tags: ["decision.quick", "decision.request"] }, () => {
  const text = "Which paper?\n- Rough\n- Smooth\n\nOther";
  assert.deepEqual(optionsFrom(text, text.indexOf("- Rough"), text.indexOf("\n\n")), { question: "Which paper?", options: ["Rough", "Smooth"] });
  const rich = "Which cover?\n- [ ] [[Book|蓝色]] and **linen**\n- [x] [Paper](Design.md) ==white==\n## Delivery";
  const picked = listSelection(rich, rich.indexOf("- [ ]"), rich.indexOf("## Delivery"));
  assert.deepEqual(picked.options, ["[[Book|蓝色]] and **linen**", "[Paper](Design.md) ==white=="]);
  const replaced = replaceSelection(picked, block());
  const next = rich.slice(0, replaced.from) + replaced.insert + rich.slice(replaced.to);
  assert.ok(next.endsWith("\n## Delivery"), next);
  for (const tag of ["decision", "决策", "decision-needed", "待决策"]) {
    assert.equal(requestAt("#" + tag + " Which paper?", 0), "Which paper?");
  }
  for (const source of ["\x60#decision text\x60", "%% #decision text %%", "#decisionX Not it", "#decision Already answered\n" + block()]) {
    assert.equal(requestAt(source, 0), null);
  }
});
