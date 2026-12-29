import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Json, ModuleState, Setting } from "../../../src/contracts/config.ts";
import { entriesOf, finder, judge, type Scope } from "../../../src/modules/config/finder.ts";
import { FINDS, type Trouble } from "../../../src/modules/config/finds.ts";
import { PAGES } from "../../../src/modules/config/pages.ts";
import { loadRegisterSettings } from "./standin.ts";

const all = loadRegisterSettings(), word = (text: string) => ({ zh: text, en: text });
const modules: ModuleState[] = [...new Set([...all.map(({ id }) => id.split(".")[0]!), "board"])].map(id => ({ id, name: word("module " + id), what: word(id), state: "running", takes: [], settings: all.filter(one => one.id.startsWith(id + ".")) }));
const scope = (more: Partial<Scope["env"]> = {}): Scope => ({ env: { workspace: { kind: "solo" }, form: "computer", carrier: "git", ...more }, modules, commands: [{ id: "board.open", label: ["打开看板", "Open the board"], onPress() {} }], pages: new Set(PAGES.map(({ id }) => id)) });
const idOf = (hit: ReturnType<ReturnType<typeof finder>>["hits"][number]) => `${hit.kind}:${hit.of.id}`;
const trouble = (id: string) => FINDS.find(one => one.id === id) as Trouble;
const values = (set: Record<string, Json>) => ({ setting: (of: Setting) => (set[of.id] ?? of.normal) as never });

test("finds.ts is finds.jsonl", () => {
  assert.deepEqual(FINDS, readFileSync(new URL("../../../scripts/settings/finds.jsonl", import.meta.url), "utf8").trim().split("\n").map(line => JSON.parse(line)));
});

test("a setting is found by pinyin, by a typing mistake, by the other language and by an old name", { tags: ["config.search"] }, () => {
  const ask = finder(scope());
  assert.equal(idOf(ask("fenzhi").hits[0]!), "setting:git.branch");
  assert.equal(idOf(ask("langauge").hits[0]!), "setting:ui.language");
  assert.equal(idOf(ask("界面语言").hits[0]!), "setting:ui.language");
  assert.equal(idOf(ask("默认视图").hits[0]!), "moved:board");
  assert.equal(idOf(ask("open the board").hits[0]!), "command:board.open");
  assert.equal(idOf(ask("通知").hits[0]!), "page:notify");
  assert.deepEqual(ask("qqqqxyz"), { trouble: null, hits: [] });
});

test("a complaint leads when no name fits, and waits at the end when one does", { tags: ["config.complaints"] }, () => {
  const ask = finder(scope());
  for (const [words, id] of [["网页卡片不出来", "card.not-shown"], ["link card missing", "card.not-shown"], ["文件不见了", "split.file-missing"]] as const) {
    const { trouble } = ask(words);
    assert.deepEqual([trouble?.of.id, trouble?.leads], [id, true], words);
  }
  assert.notEqual(ask("横幅").trouble?.leads, true);
});

test("somebody alone finds nothing of a team, and a phone still finds what only a computer has", () => {
  const ids = (more: Partial<Scope["env"]>) => entriesOf(scope(more)).map(({ id }) => id);
  assert.ok(!ids({}).some(id => id === "complaint:access.cannot-edit" || id === "complaint:ui.look-changed" || id === "page:team"), "team");
  assert.ok(ids({ workspace: { kind: "team", name: "T", role: "member" } }).includes("complaint:access.cannot-edit"));
  const only = all.find(({ when }) => when?.device === "computer" && !when.workspace)!;
  assert.ok(ids({ form: "phone" }).includes("setting:" + only.id));
});

test("the first cause that holds is the answer; what was looked at before it is fine", { tags: ["config.complaints"] }, async () => {
  const cards = trouble("card.not-shown"), off = modules.map(one => one.id === "card" ? { ...one, state: "off" as const } : one);
  assert.equal((await judge(cards, off, values({}))).cause?.says.en, "This feature is off.");
  const both = await judge(cards, modules, values({ "card.show-in": "off", "card.fetch-online": false }));
  assert.deepEqual([both.cause?.fix.en, both.fine.map(({ en }) => en)], ["Show them as cards", ["The feature is on."]]);
  const second = await judge(cards, modules, values({ "card.fetch-online": false }));
  assert.deepEqual([second.cause?.fix.zh, second.fine.length], ["允许联网", 2]);
});

test("a check of the module is asked last and may name the cause; one that this package lacks is not said to have been made", { tags: ["config.complaints"] }, async () => {
  const cards = trouble("card.not-shown"), stay = values({});
  assert.deepEqual([(await judge(cards, modules, stay)).cause, (await judge(cards, modules, stay)).fine.length], [null, 3]);
  const check = async () => [{ id: "a", fine: true, says: word("fine") }, { id: "b", fine: false, says: word("refused"), fix: { operation: "card.refresh", input: {}, name: word("Again") } }];
  const found = await judge(cards, modules, { ...stay, check });
  assert.deepEqual([found.cause?.says.en, found.cause?.fix.en, found.fine.at(-1)?.en], ["refused", "Again", "fine"]);
});

test("the index stands in 20 ms with less than 200 KB of words, and a key takes less than 4 ms", () => {
  finder(scope())("warm");
  const least = (work: () => void) => Math.min(...Array.from({ length: 5 }, () => { const began = performance.now(); work(); return performance.now() - began; }));
  const built = least(() => { finder(scope()); }), ask = finder(scope());
  assert.ok(built < 20, `${built} ms`);
  assert.ok(JSON.stringify(entriesOf(scope()).map(({ data: _, ...words }) => words)).length < 200_000);
  for (const words of ["f", "fenzhi", "网页卡片不出来", "notification sound"]) { const one = least(() => { ask(words); }); assert.ok(one < 4, `${words}: ${one} ms`); }
});
