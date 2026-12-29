import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileRegister } from "../../../src/contracts/document.ts";
import { readLink } from "../../../src/contracts/links.ts";
import { choiceOf, listPlaces, mentionLinkKey, mentionLinks, placeLink } from "../../../src/contracts/mention.ts";
import type { Eye, FileChange, Files } from "../../../src/kernel/index.ts";
import { listOf, type Row } from "../../../src/modules/mention/list.ts";
import { Names } from "../../../src/modules/mention/names.ts";
import { Notes } from "../../../src/modules/mention/notes.ts";
import { Places } from "../../../src/modules/mention/places/index.ts";
import { paragraph, reference, sentences, type Passage } from "../../../src/modules/mention/places/sentences.ts";
import { fromLink } from "../../../src/shared/markdown/link.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { find, spanOf } from "../../../src/shared/markdown/place.ts";
import { domHost } from "../../ui/dom-host.ts";

const ada = { to: "person", person: "p1" } as const, bob = { to: "person", person: "p2" } as const;
const roster = new Names([{ address: ada, names: ["Ada"] }, { address: bob, names: ["Bob"] }], true);
const note = "Port.md", key = "file:port";
function bench() {
  const data = new Map([[note, "# Plan\n\n- @Ada Port\n  - @Bob Rates\n  - [ ] Check boat\n\n> @Ada on loan\n\n| One | Two |\n| --- | --- |\n| @Ada | `@Ada` |"],
    ["Private/Diary.md", "@Ada"], ["Closed/Map.md", "@Ada"], ["One.txt", "@Ada"]]);
  const reads: string[] = [], linked = new Map<string, string>();
  const file = (path: string) => ({ path, bytes: data.get(path)?.length, changed: 1, folder: false });
  const files = { get: file, all: () => [...data.keys()].map(file), read: async (path: string) => { reads.push(path); return data.get(path)!; } } as unknown as Files;
  const register = { privacy: (path: string) => path.startsWith("Closed") ? "unknown" : path.startsWith("Private") ? "private" : "shared",
    keyOf: (path: string) => path === note ? key : undefined, about: () => ({ is: "here", path: note, file: file(note) }) } as unknown as FileRegister;
  const eye = { signal: new AbortController().signal, by: { person: ada.person }, get: (of: unknown, id: string) => of === mentionLinks ? { task: linked.get(id) } : { title: "Rates" } } as unknown as Eye;
  const places = new Places(files, () => roster, () => register, async () => {});
  return { data, files, reads, linked, places, eye, register };
}

test("places reads nothing at startup, skips closed notes, folds lists, separates inherited work and follows a task link", { tags: ["mention.places"] }, async () => {
  const { data, reads, linked, places, eye } = bench();
  assert.deepEqual(reads, []);
  const first = await places.list({ who: ada }, eye);
  assert.ok(listPlaces.output.check(first).ok);
  assert.deepEqual(reads, [note]);
  assert.deepEqual(first.places.map(p => p.direct), [true, false, true]);
  const item = first.places[0]!;
  assert.deepEqual(item.names.map(n => item.words.slice(n.from, n.to)), ["@Ada", "@Bob"]);
  linked.set(mentionLinkKey(item.id, ada.person), "task:rates");
  assert.equal((await places.list({ who: ada, file: key }, eye)).places[0]?.task, "task:rates");
  assert.equal((await places.list({ who: ada, unconverted: true }, eye)).places.length, 2);
  assert.equal((await places.list({ who: bob, limit: 1 }, eye)).places[0]?.task, null);
  assert.deepEqual(reads, [note]);
  data.set(note, "@Bob");
  places.change({ moved: [], files: [{ path: note, is: "changed" }] } as unknown as FileChange);
  assert.deepEqual((await places.list({ who: ada }, eye)).places, []);
  assert.deepEqual(reads, [note, note]);
});

test("a page closed during the read cannot leak words, even on a cache hit", { tags: ["mention.places"] }, async () => {
  const { places, eye, register } = bench();
  const pending = places.list({}, eye);
  Object.assign(register, { privacy: () => "private" });
  assert.deepEqual((await pending).places, []);
  assert.deepEqual((await places.list({}, eye)).places, []);
});

test("passage titles and link labels never split a supplementary character at either limit", { tags: ["mention.reference"] }, () => {
  const text = "a".repeat(47) + "🌊" + "b".repeat(40) + "🌊";
  const tree = parse(text), row = paragraph(tree, key, [...tree.blocks()][0]!, "en");
  for (const part of [row, ...row.parts]) {
    assert.equal(part.title, text.slice(0, 89));
    assert.ok(reference(part).startsWith("[" + "a".repeat(47) + "]("));
  }
});

test("a sentence link drills into the chosen heading and resolves to those words without changing the note", { tags: ["mention.reference"] }, async () => {
  const { host, dispose } = domHost();
  try {
    const { data, files, reads } = bench(), text = "# Fees\n\nFirst boat. Next boat.\n\n# Time\n\nNoon.";
    data.set(note, text);
    const notes = new Notes(files);
    await notes.fill(async () => {});
    const list = listOf({ host, notes, names: () => roster, agents: () => [], fileOf: () => ({ to: "file", file: key }) });
    const ask = (inside: Row[]) => ({ query: "", inside, note, where: "short" as const, sends: true, signal: new AbortController().signal });
    const root = notes.find("Port")[0]!, heading = (await list.find(ask([root])))[0]!;
    assert.ok(list.into!(heading));
    const paras = await list.find(ask([root, heading]));
    assert.equal(paras.length, 1);
    const row = paras[0]!;
    assert.ok(list.into!(row));
    const part = (await list.find(ask([root, heading, row])))[1]!;
    const markdown = list.text(part, ask([]))!;
    assert.match(markdown, /^\[Next boat\.\]\(obsidian:\/\/orbit\?block=/);
    const address = markdown.slice(markdown.indexOf("](") + 2, -1), link = fromLink(address, () => null)!;
    assert.deepEqual(readLink(placeLink, address), { block: link.place });
    const tree = parse(text), found = find(tree, link.place);
    assert.ok("at" in found);
    const span = spanOf(tree, found.at);
    assert.equal(text.slice(span.from, span.to), "Next boat.");
    assert.deepEqual(choiceOf(list.value!(part)!)?.target, { to: "place", place: link.place });
    assert.equal(data.get(note), text);
    assert.deepEqual(reads, [note]);
    assert.deepEqual(sentences("Go. Stop. Then.", [{ from: 0, to: 9 }], "en"), [{ from: 0, to: 9 }, { from: 10, to: 15 }]);
  } finally { dispose(); }
});

test("passage titles and reference labels never cut an emoji surrogate pair at 90 or 48", { tags: ["mention.places", "mention.reference"] }, () => {
  const ship = "\u{1F6A2}";
  const paraTree = parse("a".repeat(89) + ship + " more words here.\n");
  const para = paragraph(paraTree, "file:port", paraTree.roots[0]!, "en");
  assert.equal(para.title.isWellFormed(), true);
  assert.equal(para.title, "a".repeat(89));

  const wholeTree = parse("a".repeat(88) + ship + " more words here.\n");
  const whole = paragraph(wholeTree, "file:port", wholeTree.roots[0]!, "en");
  assert.equal(whole.title.isWellFormed(), true);
  assert.equal(whole.title, "a".repeat(88) + ship);

  const row: Passage = { ...para, title: "b".repeat(47) + ship + " trailing words" };
  const link = reference(row);
  assert.equal(link.isWellFormed(), true);
  assert.ok(link.startsWith("[" + "b".repeat(47) + "]("));

  const refTree = parse("c".repeat(47) + ship + " trailing words in a sentence.\n");
  const refPara = paragraph(refTree, "file:port", refTree.roots[0]!, "en");
  assert.equal(reference(refPara).isWellFormed(), true);
});
