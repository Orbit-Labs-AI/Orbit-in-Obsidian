import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  addressKey, asks, choiceOf, digestOf, linkTo, recipients, requestKey, sameAddress, sha256, TRIGGER,
  type Address, type AgentRef, type Ask, type Choice, type Instruction, type Picked, type Recipient, type Target,
} from "../../../src/contracts/mention.ts";
import { Names, read, written, type Look } from "../../../src/modules/mention/names.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";

const agent = (person: string): AgentRef => ({ person, agent: "alphaino" });
const mine = agent("gh-linche"), bob = agent("gh-bob"), bobby = agent("gh-bobby");
const target = (one: AgentRef): Extract<Address, { to: "agent" }> => ({ to: "agent", ...one });
const none = { model: null, thinking: null };
const own: Recipient = { agent: mine, wish: null };
const look: Look = { place: () => null, is: () => "unknown" };
const people = (...names: [string, string][]) => new Names(names.flatMap(([person, name]) => [
  { address: { to: "person", person } as const, names: [name] }, { address: target(agent(person)), names: ["AlphainO", "alphaino"] },
]), true, { person: "gh-bob", vault: "Harbour (team)" });

const pick = (at: Target, text: string, from: number, over: Partial<Choice> = {}): Picked =>
  ({ trigger: TRIGGER, value: JSON.stringify({ target: at, wish: none, ask: true, ...over }), text, from, to: from + text.length });
const picked = (one: AgentRef, name: string, before = "", after = "", over: Partial<Choice> = {}) => {
  const text = before + name + after;
  return { picks: [pick(target(one), name, before.length, over)], tree: parse(text) };
};
const chosen = (one: ReturnType<typeof picked>, otherwise: Recipient | null = null, lapsed: readonly Picked[] = []) => {
  const { to, dropped } = recipients(one.picks, one.tree, otherwise, lapsed);
  return { to: to.map(({ agent: { person } }) => person), dropped: dropped.length };
};

const names = people(["gh-linche", "林澈"], ["gh-bob", "Bob"], ["gh-bobby", "Bob"]);
const link = written(target(bob), names);

test("an agent whose name needs a link is asked when it was picked, and never replaced by the chat's own agent", () => {
  assert.match(link, /^\[@Bob@AlphainO\]\(obsidian:\/\/orbit\?open=mention&[^()]+\)$/);
  for (const [before, after] of [["", ""], ["", " is that right?"], ["请 ", " 看一下"], ["- ", ""], ["**", "**"], ["> [!note]\n> ", " ?"], ["| a |\n| --- |\n| ", " |"]] as const) {
    const one = picked(bob, link, before, after);
    assert.deepEqual(chosen(one, own), { to: ["gh-bob"], dropped: 0 }, before);
  }
});

test("whatever signs a name has, what Orbit writes for him reads back as him, and picked it asks him, also between other words", () => {
  const signs = ["`", "$", "%%", "<b>", "</b>", "<", ">", "[", "]", "[[", "(", ")", "*", "**", "_", "~~", "==", "#", "^", "|", "!", "\\", "{", "}", "://", "https://a.b", "www.a.b", "mailto:x", "Bob", "Lee", "小满", "9", " ", ".", "-", "&amp;"];
  let seed = 3;
  const next = (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const all = ["A `B`", "Bob $9$", "[x](foo)", "Bob #dev", "https://a.b", "my_agent", "_x_"], round = 3_000;
  for (let i = 0; i < round; i++) all.push(`B${Array.from({ length: 1 + next(5) }, () => signs[next(signs.length)]!).join("")}x`);
  for (const name of all) {
    const known = people(["gh-bob", name]), text = written(target(bob), known);
    for (const [before, after] of [["", ""], ["请 ", " 看 $5 and 6$ `x` *y* <br>"]] as const) {
      const one = picked(bob, text, before, after);
      assert.deepEqual(chosen(one, own), { to: ["gh-bob"], dropped: 0 }, `${name} as ${text}`);
      assert.deepEqual(read(one.tree, known, look).names.map(({ target: found }) => found), [target(bob)], text);
    }
  }
});

test("an earlier agent link can still be read and only a deliberate pick counts", () => {
  const old = "[@Bob@AlphainO](obsidian://orbit?agent=gh-bob%2Falphaino)";
  assert.deepEqual(read(parse(old), names, look).names.map(one => one.target), [target(bob)]);
  assert.deepEqual(recipients([], parse(old), null, []), { to: [], dropped: [] });
  assert.deepEqual(chosen(picked(bob, old)), { to: ["gh-bob"], dropped: 0 });
});

test("the same link pasted names him and asks nobody", () => {
  const tree = parse(`${link} is that right?`);
  assert.equal(recipients.length, 4);
  assert.deepEqual(read(tree, names, look).names.map(({ target: one }) => one), [target(bob)]);
  assert.deepEqual(recipients([], tree, null, []), { to: [], dropped: [] });
  assert.deepEqual(recipients([], tree, own, []).to, [own]);
});

test("a pick that stands in code, a quotation or other protected syntax asks nobody, says so, and the chat's own agent doesn't step in", () => {
  for (const name of [link, "@{Bob@AlphainO}", "@AlphainO"]) {
    for (const [before, after] of [["`", "`"], ["`see ", " there`"], ["```\n", "\n```"], ["> ", ""], ["> - ", ""], ["%%", "%%"], ["$", "$"], ["$$\n", "\n$$"], ["\\", ""], ["![", "](x.png)"], ["[[", "]]"], ["---\nby: ", "\n---\n"], ["<!-- ", " -->"],
      ["<code>", "</code>"], ["<CODE class=\"x\">see ", "</CODE>"], ["<pre>", "</pre>"], ["<span title=\"", "\">x</span>"], ["<span title='", "'>x</span>"], ["<img alt=\"", "\">"], ["x <img alt=\"", "\">"], ["x <!-- a > b ", " -->"]] as const) {
      const one = picked(bob, name, before, after);
      assert.deepEqual(chosen(one, own), { to: [], dropped: 1 }, JSON.stringify(before + name + after));
    }
  }
});

test("a link that was changed after it was picked, or that means somebody else, asks nobody", () => {
  const other = written(target(bobby), new Names(names.known, true, { person: bobby.person, vault: "Harbour" })), edited = link.replace("gh-bob", "gh-eve");
  assert.deepEqual(chosen({ picks: [pick(target(bob), other, 0)], tree: parse(other) }, own), { to: [], dropped: 1 });
  assert.deepEqual(chosen({ picks: [pick(target(bob), link, 0)], tree: parse(edited) }, own), { to: [], dropped: 1 });
  assert.deepEqual(chosen({ picks: [pick(target(bob), "@{Bob@AlphainO}", 3)], tree: parse("@{Bob@AlphainO}") }, own), { to: [], dropped: 1 });
  assert.deepEqual(chosen({ picks: [pick(target(bob), "@{Bob@AlphainO}", 0)], tree: parse("@{Eve@AlphainO}") }, own), { to: [], dropped: 1 });
});

test("a pick that grew into another name by typing isn't asked, and Chinese right behind it is no part of the name", () => {
  assert.deepEqual(chosen(picked(mine, "@AlphainO", "", "2 please")), { to: [], dropped: 1 });
  for (const more of ["é", "e\u0301", "\u0301", "ф", "ß", "ع", "٢", "क", "𐐨", "_x", ".é"]) assert.deepEqual(chosen(picked(mine, "@AlphainO", "", more)), { to: [], dropped: 1 }, more);
  for (const more of ["。", ".", " é", "看", "の", "을", "😀"]) assert.deepEqual(chosen(picked(mine, "@AlphainO", "", more)), { to: ["gh-linche"], dropped: 0 }, more);
  assert.deepEqual(chosen(picked(mine, "@AlphainO", "mail", "")), { to: [], dropped: 1 });
  assert.deepEqual(chosen(picked(mine, "@AlphainO", "请", "看一下")), { to: ["gh-linche"], dropped: 0 });
  assert.deepEqual(chosen(picked(mine, "@AlphainO ", "", "please")), { to: ["gh-linche"], dropped: 0 });
});

test("a chat gives its own agent with no @, with a pasted one, or when the picked one was taken out, and never beside a picked one", () => {
  const name = "@{Bob@AlphainO}";
  assert.deepEqual(chosen({ picks: [], tree: parse(`${name} said so`) }, own), { to: ["gh-linche"], dropped: 0 });
  assert.deepEqual(chosen(picked(bob, name, "", "", { ask: false }), own), { to: ["gh-linche"], dropped: 0 });
  assert.deepEqual(chosen(picked(bob, name), own), { to: ["gh-bob"], dropped: 0 });
});

test("angle-bracket links and visible inline HTML leave a picked name asking", () => {
  for (const name of [link, "@{Bob@AlphainO}", "@AlphainO"]) {
    for (const [before, after] of [
      ["[my note](<my note.md>) ", ""],
      ["[doc](<https://example.com/a (b)>) ", ""],
      ["[[<draft>]] ", ""],
      ["<input type=\"text\"> ", ""],
      ["<span>", "</span>"],
      ["<u>", "</u>"],
      ["<kbd>", "</kbd>"],
      ["<b>x</b> ", " ?"],
      ["<br> ", ""],
      ["<code>x</code> ", ""],
    ] as const) {
      assert.deepEqual(chosen(picked(bob, name, before, after), own), { to: ["gh-bob"], dropped: 0 }, JSON.stringify(before + name + after));
    }
  }
});

test("a pick that the field lost asks nobody else in its place, unless the same agent is picked once more", () => {
  const name = "@{Bob@AlphainO}", gone = [pick(target(bob), link, 1)], text = parse("\\" + link);
  assert.deepEqual(chosen({ picks: [], tree: text }, own, gone), { to: [], dropped: 1 });
  assert.deepEqual(chosen({ picks: [pick(target(mine), "@AlphainO", 0)], tree: parse("@AlphainO") }, own, gone), { to: ["gh-linche"], dropped: 1 });
  assert.deepEqual(chosen({ picks: [], tree: parse(name) }, own, picked(bob, name).picks), { to: [], dropped: 1 });
  assert.deepEqual(chosen(picked(bob, name), own, gone), { to: ["gh-bob"], dropped: 0 });
  assert.deepEqual(chosen({ picks: [], tree: text }, own, [pick({ to: "person", person: "gh-bob" }, "@Bob", 0), pick(target(bob), link, 1, { ask: false })]), { to: ["gh-linche"], dropped: 0 });
});

test("people, groups, everyone and things are picked and never asked; a pick that can't be read is reported", () => {
  const tree = parse("@x"), things: Target[] = [{ to: "person", person: "gh-bob" }, { to: "group", group: "g1" }, { to: "everyone" }, { to: "tool", tool: "exa" }, { to: "item", item: "task:t-1" }];
  assert.deepEqual(recipients(things.map(one => pick(one, "@x", 0)), tree, own, []), { to: [own], dropped: [] });
  for (const value of ["{", "null", "[]", '{"target":{"to":"agent"}}', '{"target":{"to":"agent","person":"gh-bob","agent":"alphaino"},"wish":{"model":null,"thinking":null,"at":{"device":123}}}']) {
    assert.equal(choiceOf(value), null, value);
    assert.equal(recipients([{ ...pick(target(bob), "@x", 0), value }], tree, own, []).dropped.length, 1, value);
  }
  assert.deepEqual(recipients([{ ...pick(target(bob), "@x", 0), trigger: "editor.text" }], tree, null, []), { to: [], dropped: [] });
});

test("picking the same agent twice with conflicting remote devices drops the conflict", () => {
  const text = "@AlphainO and @AlphainO", tree = parse(text);
  const localPick = pick(target(mine), "@AlphainO", 0, { wish: none });
  const remotePick = pick(target(mine), "@AlphainO", 14, { wish: { ...none, at: { device: "dev-2", key: "k-2" } } });
  const otherRemote = pick(target(mine), "@AlphainO", 14, { wish: { ...none, at: { device: "dev-3", key: "k-3" } } });
  const firstRemote = pick(target(mine), "@AlphainO", 0, { wish: { ...none, at: { device: "dev-2", key: "k-2" } } });
  assert.equal(recipients([localPick, remotePick], tree, null, []).dropped.length, 1);
  assert.equal(recipients([firstRemote, otherRemote], tree, null, []).dropped.length, 1);
});

const says = (over: Partial<Instruction> = {}): Instruction => ({
  key: "k1", asker: "gh-linche", words: "Is that right?", names: [], to: [{ agent: bob, wish: null }],
  about: [{ on: { to: "place", place: "file:0123456789/p" }, seen: "v1", words: "The limit is 30 days.", why: "here" }], answer: "reply", ...over,
});

test("one request for each agent, whatever the order of its properties, and none for whom the words only name", () => {
  const turned = { agent: "alphaino", person: "gh-bob" }, all = asks(says({ to: [{ agent: bob, wish: null }, { agent: mine, wish: null }, { agent: turned, wish: { model: "opus", thinking: "high" } }], names: [{ from: 0, to: 1, target: target(bobby) }] }));
  assert.deepEqual(all.map(({ to: { person }, wish: { model } }) => [person, model]), [["gh-bob", "opus"], ["gh-linche", null]]);
  assert.equal(asks(says({ to: [{ agent: turned, wish: null }] }))[0]!.request, asks(says())[0]!.request);
  assert.deepEqual(asks(says({ to: [], names: [{ from: 0, to: 1, target: target(bob) }] })), []);
  const slashes = asks(says({ to: [{ agent: { person: "a/b", agent: "c" }, wish: null }, { agent: { person: "a", agent: "b/c" }, wish: null }] }));
  assert.equal(new Set(slashes.map(({ request }) => request)).size, 2);
});

test("an address is the same by kind and ID, also for finding a name, a link and whoever had an earlier ID", () => {
  const turned = { person: "gh-bob", to: "person" } as const, alias = new Names([{ address: turned, names: ["Bob"], was: ["me-1"] }, { address: { agent: "alphaino", person: "gh-bob", to: "agent" }, names: ["alphaino"] }], true);
  assert.ok(sameAddress(turned, { to: "person", person: "gh-bob" }));
  assert.equal(new Set(([{ to: "person", person: "x" }, { to: "group", group: "x" }, { to: "agent", person: "x", agent: "x" }, { to: "everyone" }] as Address[]).map(addressKey)).size, 4);
  for (const text of [`[Bob](${linkTo({ to: "person", person: "gh-bob" })})`, `[Bob](${linkTo({ to: "person", person: "me-1" })})`, "@Bob", "@{Bob@alphaino}"]) assert.equal(read(parse(text), alias, look).names.length, 1, text);
  assert.equal(written({ to: "person", person: "gh-bob" }, alias), "@Bob");
});

test("everything that is agreed to is in the digest, and the request keeps its key", () => {
  const [first] = asks(says());
  assert.deepEqual(asks(says()), [first]);
  assert.equal(first!.request, requestKey("k1", { agent: "alphaino", person: "gh-bob" }));
  for (const over of [{ words: "?" }, { to: [{ agent: bob, wish: { model: "opus", thinking: null } }] }, { answer: "below" }, { about: [{ ...says().about[0], seen: "v2" }] }, { about: [{ ...says().about[0], words: "45 days" }] }, { asker: "gh-bob" }, { names: [{ from: 0, to: 1, target: target(mine) }] }] as Partial<Instruction>[]) {
    const [other] = asks(says(over));
    assert.equal(other!.request, first!.request);
    assert.notEqual(other!.digest, first!.digest);
  }
});

test("the request that talk signed once keeps the digest that it was signed with", () => {
  const { signed: { line } } = JSON.parse(readFileSync(new URL("request.signed.json", import.meta.url), "utf8")) as { signed: { line: string } };
  const { ask } = (JSON.parse(line) as { body: { ask: Ask } }).body;
  assert.equal(digestOf(ask), ask.digest);
  const [made] = asks({ ...ask, key: "again", to: [{ agent: ask.to, wish: ask.wish }] });
  assert.deepEqual({ ...made, request: ask.request }, ask);
  assert.equal(JSON.stringify({ ...made, request: ask.request }), JSON.stringify(ask));
});

test("the digest is SHA-256 for every length around a block, for Chinese, emoji and half a surrogate", () => {
  for (const sign of ["a", "字", "😀", "\ud800"]) for (let length = 0; length < 200; length++) {
    const text = sign.repeat(length);
    assert.equal(sha256(text), createHash("sha256").update(text).digest("base64url"));
  }
});
