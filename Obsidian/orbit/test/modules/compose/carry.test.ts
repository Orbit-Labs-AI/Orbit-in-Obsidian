import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { carry, relead, type Leads } from "../../../src/modules/compose/carry.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { spotOf } from "../../../src/shared/markdown/place.ts";
import type { Block, Change, MarkdownTree } from "../../../src/shared/markdown/tree.ts";

const files: Record<string, string> = { Delta: "Projects/Delta", Tides: "Notes/Tides", "map.png": "../map.png", "../map.png": "map.png", "Tides.md": "../Notes/Tides.md" };
const leads: Leads = {
  of: (target, as) => target === "Delta" || target === "Delta.md" ? "old" : files[target] ? { there: as === "wiki" ? files[target] : files[target] } : null,
  old: as => as === "wiki" ? "Delta" : "../Projects/Delta.md",
  now: as => as === "wiki" ? "Estuary" : "../Rivers/Estuary.md",
};
const apply = (text: string, changes: readonly Change[]) => [...changes].sort((a, b) => b.from - a.from || b.to - a.to).reduce((now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to), text);
const holding = (tree: MarkdownTree, words: string): Block => {
  const found = [...tree.blocks()].filter(block => tree.source(block).includes(words) && !block.children.some(child => tree.source(child).includes(words)))[0];
  ok(found, words);
  return found;
};
function move(from: string, words: readonly string[], to = "", { section = false, leave = "" } = {}) {
  const source = parse(from), out = carry(source, words.map(one => spotOf([holding(source, one)], section)), parse(to), leads, leave);
  return { ...out, rest: apply(from, out.old) };
}

test("a footnote goes along, and stays as well where another paragraph still uses it", { tags: ["compose.carry"] }, () => {
  const note = "Mud settles.[^a]\n\nSand moves.[^b]\n\nSilt too.[^b]\n\n[^a]: Core 4.\n[^b]: Core 9, see [^c].\n[^c]: A table.\n";
  const mud = move(note, ["Mud"]);
  deepStrictEqual([mud.text, mud.definitions, mud.footnotes], ["Mud settles.[^a]", "[^a]: Core 4.", 1]);
  strictEqual(mud.rest, "Sand moves.[^b]\n\nSilt too.[^b]\n\n[^b]: Core 9, see [^c].\n[^c]: A table.\n");
  const sand = move(note, ["Sand"]);
  strictEqual(sand.definitions, "[^b]: Core 9, see [^c].\n[^c]: A table.");
  strictEqual(sand.rest, note.replace("Sand moves.[^b]\n\n", ""));
});

test("a definition that moves away with its section stays for those who need it", { tags: ["compose.carry"] }, () => {
  const { text, rest } = move("Above.[^n]\n\n## Cores\n\nBelow.[^n]\n\n[^n]: Drilled in May.\n", ["Cores"], "", { section: true });
  strictEqual(text, "## Cores\n\nBelow.[^n]\n\n[^n]: Drilled in May.");
  strictEqual(rest, "Above.[^n]\n\n[^n]: Drilled in May.\n");
});

test("a name that means something else in the new note gets another one, and the same meaning is used once", { tags: ["compose.carry"] }, () => {
  const note = "One[^1] and two[^lim] and [chart][map] and [map].\n\n[^1]: First.\n[^lim]: Sixty seconds.\n\n[map]: https://example.org/a\n";
  const { text, definitions } = move(note, ["One"], "Here[^1][^lim] [map]\n\n[^1]: Other.\n[^lim]: Sixty  seconds.\n\n[map]: https://example.org/b\n");
  strictEqual(text, "One[^2] and two[^lim] and [chart][map-2] and [map][map-2].");
  strictEqual(definitions, "[^2]: First.\n\n[map-2]: https://example.org/a");
});

test("links and pictures lead to the same file as before", { tags: ["compose.carry"] }, () => {
  const { text, links } = move("See [[Tides#Spring|tides]], ![[map.png]], [t](Tides.md#Spring), ![m](<map.png>), [w](https://example.org/x) and [[Nowhere]].\n", ["See"]);
  strictEqual(text, "See [[Notes/Tides#Spring|tides]], ![[../map.png]], [t](../Notes/Tides.md#Spring), ![m](<../map.png>), [w](https://example.org/x) and [[Nowhere]].");
  strictEqual(links, 4);
});

test("a link within the note follows what it points at, in both directions", { tags: ["compose.carry", "compose.links"] }, () => {
  const note = "Start with [[#Cores]] and [c](#Cores), then [[#^k1]].\n\n## Cores\n\nAs in [[#Start]], [[#Depth]] and [[Delta#Depth]].\n\n### Depth\n\nNine metres. ^k1\n\n## Start\n";
  const { text, rest } = move(note, ["## Cores"], "Old. ^k1\n", { section: true });
  strictEqual(text, "## Cores\n\nAs in [[Delta#Start]], [[#Depth]] and [[#Depth]].\n\n### Depth\n\nNine metres. ^k1-2");
  strictEqual(rest, "Start with [[Estuary#Cores]] and [c](../Rivers/Estuary.md#Cores), then [[Estuary#^k1-2]].\n\n## Start\n");
});

test("other notes hear where a heading went, and links to what stayed are left alone", { tags: ["compose.links"] }, () => {
  const other = "[[Delta#Cores|cores]], [[Delta#Start]], [[Delta]], `[[Delta#Cores]]` and [[Tides#Cores]].\n";
  const { parts } = move("## Start\n\n## Cores\n", ["Cores"], "", { section: true });
  strictEqual(apply(other, relead(parse(other), target => target === "Delta", parts, () => "Estuary")), other.replace("[[Delta#Cores|", "[[Estuary#Cores|"));
});

test("a line of a list or a quotation stands by itself in the new note, and something can stay in its place", { tags: ["compose.carry"] }, () => {
  const quote = move("> First.\n>\n> Second[^q].\n\n[^q]: Why.\n", ["Second"], "", { leave: "[[Estuary]]" });
  deepStrictEqual([quote.text, quote.rest], ["Second[^q].", "> First.\n>\n> [[Estuary]]\n"]);
  const note = "- one\n- two\n- three\n\nEnd.\n", source = parse(note), items = [...source.blocks()].filter(block => block.kind === "item").slice(0, 2);
  const list = carry(source, items.map(item => spotOf([item])), parse(""), leads);
  deepStrictEqual([list.text, apply(note, list.old)], ["- one\n- two", "- three\n\nEnd.\n"]);
});

test("nothing is written into code, and no word is lost or doubled", { tags: ["compose.carry"] }, () => {
  const note = "A[^x].\n\n```md\n[^x]: not one, [[Tides]]\n```\n\nB.\n\n[^x]: Real.\n\n    Its second part, [[Tides]].\n";
  const code = move(note, ["not one"]);
  deepStrictEqual([code.text, code.definitions, code.links], ["```md\n[^x]: not one, [[Tides]]\n```", "", 0]);
  const first = move(note, ["A[^x]"]);
  strictEqual(first.definitions, "[^x]: Real.\n\n    Its second part, [[Notes/Tides]].");
  strictEqual(first.rest, "```md\n[^x]: not one, [[Tides]]\n```\n\nB.\n");
});

test("a definition that the new note has already isn't written a second time", { tags: ["compose.carry"] }, () => {
  const { text, definitions } = move("Above.\n\n## Cores\n\nBelow.[^n]\n\n[^n]: Drilled in May.\n\nLast.\n", ["## Cores"], "Known.[^n]\n\n[^n]: Drilled in May.\n", { section: true });
  deepStrictEqual([text, definitions], ["## Cores\n\nBelow.[^n]\n\nLast.", ""]);
});

test("whatever moves, each footnote and each link means the same in both notes, and every word is still there", { tags: ["compose.carry", "compose.recover"] }, () => {
  let seed = 20261229;
  const roll = (below: number) => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, Math.floor(seed / 2 ** 32 * below));
  const pick = <T>(all: readonly T[]) => all[roll(all.length)]!, names = ["1", "2", "a", "Lim", "lim"];
  const note = (tag: string) => {
    const used = new Set<string>(), refer = () => { const name = pick(names), isNote = roll(2) > 0; used.add(`${isNote ? "^" : ""}${name}`); return isNote ? `[^${name}]` : `[see ${tag}][${name}]`; };
    const blocks = Array.from({ length: 2 + roll(6) }, (_, at) => pick([
      () => `${tag}word${at} ${refer()} and ${refer()}.`, () => `## ${tag}head${at}`, () => `- ${tag}item${at} ${refer()}\n- ${tag}more${at}`,
      () => `> ${tag}quote${at} ${refer()}`, () => `\`\`\`\n${tag}code${at} [^1] [x][a]\n\`\`\``,
    ])());
    const defined = [...new Map([...used].map(name => [name.toLowerCase(), name])).values()].map(name => name.startsWith("^") ? `[${name}]: ${pick(["Shared.", `${tag}says${name.slice(1)}.`])}` : `[${name}]: https://example.org/${pick(["shared", `${tag}-${name}`])}`);
    for (const one of defined) blocks.splice(roll(3) ? blocks.length : roll(blocks.length + 1), 0, one);
    return blocks.join("\n\n") + "\n";
  };
  const meanings = (tree: MarkdownTree, only: (words: string) => boolean) => {
    const defined = new Map<string, string>(), out: string[] = [];
    for (const one of tree.blocks()) if (one.kind === "footnote" || one.kind === "linkDefinition") { const key = `${one.kind}:${one.label.toLowerCase()}`; if (!defined.has(key)) defined.set(key, tree.source(one).replace(/^[^\]]*\]:/, "").trim()); }
    for (const one of tree.blocks()) if (one.kind !== "footnote" && one.kind !== "linkDefinition") for (const link of tree.inline(one)) {
      const key = link.kind === "footnote" ? `footnote:${link.label.toLowerCase()}` : link.kind === "reference" ? `linkDefinition:${link.reference.toLowerCase()}` : null, words = tree.source(one).split("[")[0]!.replace(/^[>\s-]*/, "");
      if (key && only(words)) out.push(`${words}|${defined.get(key) ?? "nothing"}`);
    }
    return out.sort();
  };
  const wordsOf = (text: string) => new Set(text.match(/[ab](?:word|head|item|more|quote|code|says)\w*/g));
  for (let round = 0; round < 1_500; round++) {
    const from = note("a"), to = note("b"), source = parse(from), roots = source.roots.filter(() => roll(3) === 0);
    if (!roots.length) continue;
    const out = carry(source, roots.map(root => spotOf([root])), parse(to), leads), rest = apply(from, out.old);
    const now = `${to}\n${out.text}\n${out.definitions ? `\n${out.definitions}\n` : ""}`, told = `round ${round}\n--- old\n${from}\n--- into\n${to}\n--- rest\n${rest}\n--- now\n${now}`;
    const all = [...meanings(parse(rest), () => true), ...meanings(parse(now), () => true)].sort();
    deepStrictEqual(all, [...meanings(source, () => true), ...meanings(parse(to), () => true)].sort(), told);
    deepStrictEqual([...wordsOf(rest + now)].sort(), [...wordsOf(from + to)].sort(), told);
  }
});
