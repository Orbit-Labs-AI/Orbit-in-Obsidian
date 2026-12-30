import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { Address, Name } from "../../../src/contracts/mention.ts";
import { linked, Names, namesIn, read as readTree, written, type Listed, type Look } from "../../../src/modules/mention/names.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";

const old: unknown = createRequire(import.meta.url)("../../../../orbit-core/collab/mentions.js");

const person = (id: string): Address => ({ to: "person", person: id });
const agent = (id: string, name: string): Extract<Address, { to: "agent" }> => ({ to: "agent", person: id, agent: name });
const know = (address: Address, ...names: string[]): Listed => ({ address, names });
const team = new Names([
  know(person("gh-bob"), "Bob", "bob", "小鲍"), know(person("gh-yining"), "沈以宁", "yining"), know(person("gh-xm"), "周 小满", "xiaoman"),
  know(person("p-1"), "Sam"), know(person("p-2"), "sam"), know(person("gh-all"), "all"), know(person("gh-reviewer"), "Reviewer", "reviewer"),
  know(agent("gh-bob", "alphaino"), "AlphainO", "alphaino"), know(agent("gh-yining", "alphaino"), "AlphainO", "alphaino"),
  know(agent("gh-bob", "claude-code"), "Claude Code", "claude-code"), know(agent("gh-yining", "reviewer"), "Reviewer", "reviewer"),
  know({ to: "group", group: "g-1" }, "发布组"),
], true);
const solo = new Names([know(person("me"), ), know(agent("me", "alphaino"), "AlphainO", "alphaino"), know(agent("me", "claude-code"), "Claude Code", "claude-code")], false);
const look: Look = { place: link => { const place = /[?]block=(file:\w+\/\w+)$/.exec(link)?.[1]; return place ? { place, is: place.includes("later") ? "coming" : "here" } : null; }, is: thing => thing.to === "item" && thing.item.endsWith("deleted") ? "gone" : thing.to === "tool" && thing.tool !== "exa" ? "unknown" : "here" };
const read = (tree: Parameters<typeof readTree>[0], names: Names) => readTree(tree, names, look).names;
const say = (names: readonly Name[]): string[] => names.map(({ target }) => target.to === "person" ? target.person : target.to === "agent" ? `${target.person}/${target.agent}` : target.to === "group" ? target.group : target.to === "everyone" ? "*" : JSON.stringify(target));
const inText = (text: string, names = team): string[] => say(namesIn(text, [], names).names);
const inNote = (text: string, names = team): string[] => say(read(parse(text), names));

test("names are read as dev.23 reads them: case, width, earlier names, braces, Chinese without a space", () => {
  assert.deepEqual(inText("@bob @BOB @ｂｏｂ 请@小鲍看 @沈以宁请看 @{周 小满} bob@小鲍 a@bob.org x/@bob @bob/x \\@bob"), ["gh-bob", "gh-bob", "gh-bob", "gh-bob", "gh-yining", "gh-xm"]);
  assert.deepEqual(inText("@all请看 @所有人请看 @Everyone"), ["*", "*", "*"]);
});

test("a nested name lookup does not rewind the current scan", () => {
  let inside = false;
  class Directory extends Names {
    override all(name: string) {
      if (!inside) {
        inside = true;
        assert.deepEqual(inText("@Bob"), ["gh-bob"]);
      }
      return super.all(name);
    }
  }
  assert.deepEqual(inText("@Bob @yining", new Directory(team.known, true)), ["gh-bob", "gh-yining"]);
});

test("several people with one name are nobody, and a person goes before an agent of that name", () => {
  assert.deepEqual(inText("@Sam @reviewer @alphaino"), ["gh-reviewer"]);
});

test("an agent is named with its person, and an old agent address in the text names nobody new", () => {
  assert.deepEqual(inText("@{Bob@AlphainO} @{沈以宁@alphaino} @{bob@Claude Code} @{bob@claude-code} @{bob@Pi@Neon} @{bob@*} @{*@*}"), ["gh-bob/alphaino", "gh-yining/alphaino", "gh-bob/claude-code", "gh-bob/claude-code"]);
});

test("alone, only my agents are names; everybody else stays text", () => {
  assert.deepEqual(inText("@AlphainO @alphaino请总结 @bob @all @所有人 @{Claude Code} @claude-code", solo), ["me/alphaino", "me/alphaino", "me/claude-code", "me/claude-code"]);
});

test("no name in code, formulas, comments, links, addresses, properties or behind a backslash", () => {
  const note = "---\nauthor: \"@bob\"\n---\n\n`@bob` $@bob$ %%@bob%% [@bob](https://x.org/@bob) [[@bob]] https://x.org/@bob \\@bob <!-- @bob -->\n\n```js\n@bob\n```\n\n$$\n@bob\n$$\n\n%%\n@bob\n%%\n\nreal @bob";
  assert.deepEqual(inNote(note), ["gh-bob"]);
});

test("headings, lists, tables, callouts and quotes are read; words quoted from others are marked", () => {
  const found = read(parse("# Plan @bob\n\n- one @bob\n  - two @沈以宁\n\n| a | b |\n| - | - |\n| @bob | x |\n\n> [!todo] for @bob\n> and @沈以宁\n\n> she wrote @bob\n"), team);
  assert.deepEqual(say(found), ["gh-bob", "gh-bob", "gh-yining", "gh-bob", "gh-bob", "gh-yining", "gh-bob"]);
  assert.deepEqual(found.map(name => name.quoted), [false, false, false, false, false, false, true]);
});

test("offsets count the text of the note, in every kind of block", () => {
  const text = "# 计划 🚀 @bob\n\n> [!note] 🚀\n> 请@小鲍看\n\n- [ ] 🚀 @{周 小满}\n";
  assert.deepEqual(read(parse(text), team).map(({ from, to }) => text.slice(from, to)), ["@bob", "@小鲍", "@{周 小满}"]);
});

const CJK = /\p{Script=Han}/u;
test("40,000 random texts: nobody is named that dev.23 didn't name, and nobody is left out", () => {
  const { mentionSpans } = old as { mentionSpans(text: string, members: unknown): { login: string; all?: boolean; from: number; to: number }[] };
  const roster = [{ id: "bob", label: "Bob", aliases: ["小鲍"] }, { id: "yining", label: "沈以宁", aliases: [] }, { id: "xiaoman", label: "周 小满", aliases: ["小满"] }, { id: "ann-lee", label: "Ann", aliases: ["安"] }];
  const names = new Names(roster.map(one => know(person(one.id), one.label, one.id, ...one.aliases)), true), known = new Set(roster.map(one => one.id));
  const bits = ["@", "@", "@", "@{", "}", "bob", "Bob", "BOB", "小鲍", "沈以宁", "周 小满", "小满", "ann-lee", "Ann", "安", "all", "所有人", "everyone", "请看", "看", " ", " ", "\n", ",", "。", "（", ".", "/", "-", "_", "x", "9", "é", "🚀", "nobody", "\\"];
  let seed = 20261229;
  const next = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  let compared = 0, accidents = 0, unknown = 0;
  for (let round = 0; round < 40_000; round++) {
    const text = Array.from({ length: 1 + next(9) }, () => (next(3) ? "" : `@${bits[5 + next(13)]!}`) + bits[next(bits.length)]!).join("").replace(/\\@/g, "@");
    const accident = (span: { from: number; to: number }): boolean => !CJK.test(text.slice(span.from, span.to)) && text[span.from + 1] !== "{" && /^(?!\p{Script=Han})[\p{L}\p{N}_-]/u.test(text.slice(span.to));
    const spans = mentionSpans(text, roster);
    if (spans.some(accident)) { accidents++; continue; }
    const was = spans.map(span => `${span.all ? "*" : known.has(span.login) ? span.login : "?"}:${span.from}-${span.to}`);
    const found = namesIn(text, [], names), now = [...found.names, ...found.unclear.filter(({ words }) => !words.slice(1).includes("@"))].sort((a, b) => a.from - b.from).map(one => `${!("target" in one) ? "?" : one.target.to === "everyone" ? "*" : one.target.to === "person" ? one.target.person : "!"}:${one.from}-${one.to}`);
    assert.deepEqual(now, was, JSON.stringify(text));
    unknown += found.unclear.length;
    compared += now.length;
  }
  assert.ok(compared > 20_000 && unknown > 3_000 && accidents < 2_000, `${compared} names compared, ${unknown} of them mean nobody, ${accidents} texts with the accident`);
});

test("ambiguous names use a declared read-only shell link or stay plain without a vault", { tags: ["mention.names", "mention.name-button"] }, () => {
  const known = [know(person("p-1"), "Sam"), know(person("p-2"), "Sam")];
  const text = written(person("p-1"), new Names(known, true, { person: "p-1", vault: "Harbour (team)" }));
  assert.match(text, /^\[@Sam\]\(obsidian:\/\/orbit\?open=mention&[^()]+\)$/);
  assert.deepEqual(inNote(text, team), ["p-1"]);
  const plain = written(person("p-1"), new Names(known, true));
  assert.equal(written(person("p-1"), new Names(known, true, { person: "p-1", vault: "../invalid" })), plain);
  assert.equal(written(person("p-1"), new Names(known, true, { person: "p-2", vault: "Harbour" })), plain);
  assert.doesNotMatch(plain, /obsidian:\/\//);
  assert.deepEqual(inNote(plain, new Names(known, true)), []);
});

test("what Orbit writes reads back as the same one, or it is a link that says who", () => {
  for (const names of [team, solo]) for (const { address, names: own } of names.known) {
    if (!own.length) continue;
    const here = "person" in address ? { person: address.person, vault: "Harbour" } : undefined;
    const text = written(address, new Names(names.known, names.team, here)), back = read(parse(`请${text} 看`), names);
    assert.deepEqual(back.map(({ target }) => target), [address], text);
  }
  assert.equal(written(person("gh-xm"), team), "@{周 小满}");
  assert.equal(written(agent("gh-bob", "alphaino"), team), "@{Bob@AlphainO}");
  assert.equal(written(agent("gh-bob", "claude-code"), team), "@{Bob@claude-code}");
  assert.equal(written(agent("me", "alphaino"), solo), "@AlphainO");
  assert.equal(written(person("p-1"), team), "\\@Sam");
  assert.equal(written({ to: "group", group: "g (1)" }, new Names([know({ to: "group", group: "g (1)" }, "x", "y"), know(person("p"), "x"), know(person("q"), "y")], true)), "\\@x");
  assert.equal(written(person("gh-all"), team), "\\@all");
});

test("the plain fallback for a person named all never names everyone", () => {
  assert.deepEqual(inNote(written(person("gh-all"), team)), []);
});

test("a build of dev.23 reads nobody into the name of an agent or into a link", () => {
  const { mentionSpans } = old as { mentionSpans(text: string, members: unknown): { login: string }[] };
  const roster = [{ id: "bob", label: "Bob", aliases: [] }];
  for (const text of ["@{Bob@AlphainO} please", "[@Bob](obsidian://orbit?person=gh-bob)", "[@Exa](obsidian://orbit?tool=exa)"]) assert.deepEqual(mentionSpans(text, roster), [], text);
});

test("links of all kinds are read by their address, never by their words", () => {
  const to = (link: string, names = team) => linked(link, names, look);
  assert.deepEqual(to("obsidian://orbit?task=t-7"), { to: "item", item: "task:t-7" });
  assert.deepEqual(to("obsidian://orbit?agent=gh-bob%2Falphaino"), agent("gh-bob", "alphaino"));
  assert.deepEqual(to("obsidian://orbit?block=file:k3f9x2ab10/p7"), { to: "place", place: "file:k3f9x2ab10/p7" });
  assert.equal(to("obsidian://orbit?task=t-7&run=1"), null);
  assert.equal(to("https://orbit?task=t-7"), null);
  assert.deepEqual(say(read(parse("[@Bob](obsidian://orbit?person=gh-yining)"), team)), ["gh-yining"]);
});

test("a name that several people have stops the search for a shorter one, and unknown names are kept for the check", () => {
  const names = new Names([know(person("gh-1"), "小周"), know(person("gh-2"), "小周"), know(person("gh-3"), "小"), know(person("gh-bob"), "Bob", "bob")], true);
  const found = namesIn("@小周 @小周请看 @{小周} @小李请看 @new @new请看 @{Bob@Pi}", [], names);
  assert.deepEqual(say(found.names), ["gh-3"]);
  assert.deepEqual(found.unclear.map(({ words, why, could }) => [words, why, could.length]), [["@小周", "several", 2], ["@小周", "several", 2], ["@{小周}", "several", 2], ["@new", "unknown", 0], ["@new", "unknown", 0], ["@{Bob@Pi}", "unknown", 0]]);
  assert.deepEqual(namesIn("@bob @new @{x@y}", [], solo), { names: [], unclear: [] });
});

test("a link that can't be read is text: the names behind it are found, and no link brings a stranger in", () => {
  const all = (note: string, names = team) => { const { names: found, unclear } = readTree(parse(note), names, look); return [say(found), unclear.map(({ why }) => why)]; };
  assert.deepEqual(all("[x](obsidian://orbit?person=%) real @bob"), [["gh-bob"], ["broken"]]);
  for (const bad of ["person=", "person=%E4%A", "agent=x", "agent=%2F", "agent=gh-bob%2F", "block=garbage", "block=%", "file=../x", "task=a%20b", "tool=%FF"]) assert.deepEqual(all(`[x](obsidian://orbit?${bad}) @bob`)[0], ["gh-bob"], bad);
  assert.deepEqual(all("[a](obsidian://orbit?person=gh-nobody) [b](obsidian://orbit?agent=gh-bob%2Fpi) [c](obsidian://orbit?group=g-9) [d](obsidian://orbit?task=deleted) [e](obsidian://orbit?block=file:later12345/p7) [f](obsidian://orbit?tool=rm)"), [[], ["unknown", "unknown", "unknown", "gone", "coming", "unknown"]]);
  assert.deepEqual(all("[@Bob](obsidian://orbit?person=bob) [x](obsidian://orbit?agent=bob%2Falphaino) [y](obsidian://orbit?group=g-1) [mine](obsidian://orbit?agent=me%2Falphaino)", solo)[0], ["me/alphaino"]);
  const renamed = new Names([{ address: person("gh-bob"), names: ["Bob"], was: ["p-7"] }, know(agent("gh-bob", "alphaino"), "AlphainO", "alphaino")], true);
  assert.deepEqual(all("[@Bob](obsidian://orbit?person=p-7) [x](obsidian://orbit?agent=p-7%2Falphaino)", renamed)[0], ["gh-bob", "gh-bob/alphaino"]);
});
