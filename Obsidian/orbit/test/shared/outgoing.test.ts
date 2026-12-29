import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { isWhole, listTaken, type Cut, type Outgoing } from "../../src/shared/outgoing.ts";
import { apply } from "../../src/shared/markdown/text.ts";

const source = "status: secret\nSee [[Salaries|the table]] and %% ask Ada %%[site](https://example.org).\n![[Tides]]\n";
const at = (words: string, cut: Omit<Cut, "from" | "to">): Cut => ({ from: source.indexOf(words), to: source.indexOf(words) + words.length, ...cut });
const note = (what: string) => ({ note: what, heading: null, block: null });
const made = (source: string, cuts: readonly Cut[], more: Partial<Outgoing> = {}): Outgoing =>
  ({ source, cuts, text: apply(source, cuts), heading: null, files: [], notes: [], addresses: [], ...more });

const inner = made("High at noon. ^t1", [{ from: 13, to: 17, insert: "", kind: "block-id", does: "out", what: "t1" }]);
const cuts = [
  at("status: secret\n", { insert: "", kind: "property", does: "out", what: "status" }),
  at("[[Salaries|the table]]", { insert: "the table", kind: "vault-link", does: "changed", what: "Salaries", ref: note("Salaries") }),
  at("%% ask Ada %%", { insert: "", kind: "comment", does: "out", what: "ask Ada" }),
  at("![[Tides]]", { insert: inner.text, kind: "embed", does: "brought in", what: "Tides", inner, ref: note("Tides") }),
];

test("what goes out is the author's text with the named cuts and nothing else", { tags: ["export.redact"] }, () => {
  const whole = made(source, cuts);
  strictEqual(whole.text, "See the table and [site](https://example.org).\nHigh at noon.\n");
  strictEqual(isWhole(whole), true);
  strictEqual(isWhole({ ...whole, text: whole.text + "one word more" }), false);
  strictEqual(isWhole({ ...whole, cuts: whole.cuts.toReversed() }), false, "cuts stand in the order of the note");
  strictEqual(isWhole(made(source, [{ ...cuts[0]!, insert: "a word" }])), false, "what is taken out leaves no words behind");
  strictEqual(isWhole(made(source, [{ ...cuts[3]!, inner: { ...inner, text: "Low at noon." } }])), false, "words that were brought in are proven like the note");
  strictEqual(isWhole(made(source, [{ ...cuts[3]!, insert: "Salaries: 90,000" }])), false, "what stands there is what was cleaned");
  strictEqual(isWhole(made(source, [{ ...cuts[3]!, insert: "> High at noon." }])), true, "a quotation keeps its marks");
  const { inner: _, ...without } = cuts[3]!;
  strictEqual(isWhole(made(source, [without])), false, "words from elsewhere never come without their source");
});

test("the list of what was taken out names what came in with an embedded note as well", { tags: ["export.redact"] }, () => {
  deepStrictEqual(listTaken(made(source, cuts)), [
    { kind: "property", what: ["status"] }, { kind: "vault-link", what: ["Salaries"] }, { kind: "comment", what: ["ask Ada"] }, { kind: "block-id", what: ["t1"] },
  ]);
  const goes = { ...cuts[1]!, insert: "[the table](salaries.md)", goes: "salaries.md" };
  deepStrictEqual(listTaken(made(source, [goes])), [], "a link to a note that goes out as well is no loss");
});
