import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { installObsidianStub } from "../../ui/rich-field/obsidian-stub.ts";
import type { PickedItem, TriggerAsking } from "../../../src/contracts/editor.ts";
import { choiceOf, recipients, TRIGGER } from "../../../src/contracts/mention.ts";
import type { FileChange, FileInfo, Files } from "../../../src/kernel/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { fakeFrame } from "../../ui/fakes.ts";
import { listOf, nameOf, type AgentRow, type Row } from "../../../src/modules/mention/list.ts";
import { Names } from "../../../src/modules/mention/names.ts";
import { Notes } from "../../../src/modules/mention/notes.ts";
import { goingOf } from "../../../src/modules/mention/strip.ts";
import { parse } from "../../../src/shared/markdown/parser.ts";
import { state } from "../../../src/ui/component.ts";
import type { Host } from "../../../src/ui/host.ts";

installObsidianStub();
const { collectTriggerFound, isProgressiveFound, openedAll, Triggers } = await import("../../../src/ui/rich-field/triggers.ts");

const TIDE = "# Tide\n\n## Fees\n\n### Boats\n\n## Rules\n\n### Boats\n\n## Night: late\n";
class Vault {
  reads = 0;
  readonly here = new Map<string, FileInfo>();
  constructor(...paths: string[]) { for (const [at, path] of paths.entries()) this.put(path, at); }
  put(path: string, changed: number): void { this.here.set(path, { path, bytes: 1, changed, folder: false }); }
  get files(): Files {
    const vault = this;
    return { all: () => vault.here.values(), get: (path: string) => vault.here.get(path), read: async (path: string) => { vault.reads++; if (path.includes("locked")) throw new Error("locked"); return TIDE; } } as unknown as Files;
  }
}
const alphaino: AgentRow = { is: "agent", agent: { to: "agent", person: "ada", agent: "alphaino" }, name: "AlphainO", can: true };
async function listed(agents: readonly AgentRow[] = [alphaino], ...paths: string[]) {
  const vault = new Vault(...paths), notes = new Notes(vault.files);
  await notes.fill(async () => {});
  const list = listOf({
    host: { ...fakeFrame(), language: state("zh" as const) } as unknown as Host, notes, agents: () => agents, fileOf: path => ({ to: "file", path }),
    names: () => new Names(agents.map(({ agent, name }) => ({ address: agent, names: [name, agent.agent] })), false),
  });
  const asking = (query: string, inside: readonly Row[] = []): TriggerAsking<Row> => ({ query, note: "", where: "short", sends: true, inside, signal: new AbortController().signal });
  const find = async (query: string, inside: readonly Row[] = []): Promise<readonly string[]> =>
    (await list.find(asking(query, inside))).map(row => row.is === "entry" ? row.entry.name : row.is === "agent" || row.is === "note" ? row.name : "title" in row ? row.title : "(" + row.says[1] + ")");
  return { vault, notes, list, asking, find };
}
const typed = (list: { readonly notAfter?: RegExp }, before: string): string | null =>
  openedAll([{ id: TRIGGER, opens: "@", blanks: true, find: () => [], show() {}, text: () => undefined, ...list }], before, "short")[0]?.query ?? null;

test("@ opens the list after a Chinese word, a sign or a blank, and never within an address", { tags: ["mention.choose"] }, async () => {
  const { list } = await listed();
  for (const [before, query] of [["@", ""], ["请@张", "张"], ["see (@al", "al"], ["你好，@", ""], ["かな@al", "al"]] as const) assert.equal(typed(list, before), query, before);
  for (const before of ["ada@orbit", "a.@x", "obsidian://@x", "meet @ noon", "2@x", "é@x"]) assert.equal(typed(list, before), null, before);
});

test("the team strip names each person once and leaves out me and quotes", { tags: ["mention.recipients"] }, () => {
  const names = new Names(["Ada", "Bob", "Chen"].map(name => ({ address: { to: "person", person: name.toLowerCase() }, names: [name] })), true, { vault: "Team", person: "ada" });
  const told = new Set<string>();
  goingOf({ text: "@Ada @Bob @Bob\n\n> @Chen", picks: [], lapsed: [] }, names, parse, told);
  assert.deepEqual([...told], ["@Bob"]);
});

test("my agents stand first, then notes; a blank belongs to a name that goes on, and closes the list otherwise", { tags: ["mention.choose"] }, async () => {
  const { find } = await listed([alphaino], "Harbour fees.md", "Old/Alps.md", "picture.png", "Tide.md");
  assert.deepEqual(await find(""), ["AlphainO", "Tide", "Alps", "Harbour fees"]);
  assert.deepEqual((await find("al")).slice(0, 2), ["AlphainO", "Alps"]);
  assert.deepEqual(await find("harbour f"), ["Harbour fees"]);
  for (const query of ["harbour x", "AlphainO ", "AlphainO how many", "alphaino\u3000", "张三看一下"]) assert.deepEqual(await find(query), [], query);
  assert.ok((await find("智能体")).includes("AlphainO"));
});

test("the @ list and Send line distinguish names by owner or device, never by an internal ID", { tags: ["mention.choose", "mention.recipients"] }, async () => {
  const { host, win, dispose } = domHost();
  try {
    const echo = (person: string, owner: string, device: string, agent = "agent:echo"): AgentRow =>
      ({ is: "agent", agent: { to: "agent", person, agent }, name: "Echo", can: true, owner, device });
    const team = [echo("person:a", "Ada", "Studio"), echo("person:b", "Bea", "Tablet")];
    const solo = [echo("person:a", "", "Studio"), echo("person:a", "", "Tablet", "agent:other")];
    const rows = async (agents: readonly AgentRow[]): Promise<string[]> => {
      const list = listOf({ host, notes: null, agents: () => agents, fileOf: path => ({ to: "file", path }), names: () => new Names([], false) });
      const found = await list.find({ query: "ec", note: "", where: "short", sends: true, asksAgents: true, inside: [], signal: new AbortController().signal });
      return found.map(row => {
        assert.ok(row.is === "agent");
        const el = win.document.createElement("div");
        list.show(row, el);
        return el.textContent!;
      });
    };
    assert.deepEqual(await rows(team), ["EchoAda · Agent", "EchoBea · Agent"]);
    const remote = { ...team[0]!, name: "Ada/Echo", place: { agent: "agent:echo", person: "person:a", device: "device:a", key: "key:a", name: "Echo", on: "Studio", mine: false } };
    assert.deepEqual(await rows([remote]), ["EchoAda’s agent · Studio · ready"]);
    const { list, asking } = await listed([alphaino, remote]);
    const inNote = await list.find({ ...asking(""), where: "note", sends: false });
    assert.equal(inNote[1]?.is, "agent", "a note offers the colleague after my own agent");
    const picked = choiceOf(list.value!(inNote[1]!)!);
    assert.equal(picked?.wish.at?.key, remote.place.key);
    assert.equal(picked?.ask, true);
    assert.doesNotMatch((await rows([{ ...remote, owner: "person:a", place: { ...remote.place, name: "agent:echo" } }])).join(""), /person:|agent:/);
    assert.deepEqual(await rows(solo), ["EchoStudio · Agent", "EchoTablet · Agent"]);
    assert.deepEqual(nameOf(team, team[1]!.agent), ["Echo（Bea）", "Echo (Bea)"]);
    assert.deepEqual(nameOf(solo, solo[0]!.agent), ["Echo（Studio）", "Echo (Studio)"]);
    const shared = solo.map(row => ({ ...row, owner: "Ada" }));
    assert.equal(nameOf(shared, shared[1]!.agent)[1], "Echo (Ada · Tablet)");
    assert.deepEqual(nameOf([solo[0]!], solo[0]!.agent), ["Echo", "Echo"]);
    assert.deepEqual(nameOf([], solo[0]!.agent), ["Agent", "Agent"]);
    const hidden = [echo("person:a", "person:a", "device:abc"), echo("person:b", "person:b", "device:def")];
    assert.doesNotMatch((await rows(hidden)).join(" ") + nameOf(hidden, hidden[0]!.agent).join(" "), /person:|agent:|device:/);
  } finally { dispose(); }
});

test("an agent that can't work can be named and is never asked, and where there is none the list says so", { tags: ["mention.choose"] }, async () => {
  const away = { ...alphaino, can: false }, { list, asking, find } = await listed([away]);
  assert.equal(list.text(away, asking("al")), "@AlphainO ");
  assert.equal(choiceOf(list.value!(away)!)!.ask, false);
  assert.equal(choiceOf(list.value!(alphaino)!)!.ask, true);
  const none = await listed([]);
  assert.deepEqual(await none.find(""), ["(No agent can be asked on this device yet)"]);
  assert.deepEqual(await none.find("b"), []);
  const says = (await none.list.find(asking("")))[0]!;
  assert.deepEqual([none.list.text(says, asking("")), none.list.value!(says)], ["@", undefined], "taking it keeps what was typed and picks nobody");
  assert.deepEqual(await find(""), ["AlphainO"]);
});

test("a note becomes a link that Obsidian reads by itself, also when two have one name", { tags: ["mention.choose"] }, async () => {
  const { list, asking, vault, notes, find } = await listed([], "A/Tide.md", "B/Tide.md", "C/Fees.md");
  const text = async (query: string) => Promise.all((await list.find(asking(query))).map(row => list.text(row, asking(query))));
  assert.deepEqual((await text("tide")).sort(), ["[[A/Tide|Tide]]", "[[B/Tide|Tide]]"]);
  assert.deepEqual(await text("fees"), ["[[Fees]]"]);
  vault.here.delete("B/Tide.md");
  vault.put("D/Ebb.md", 99);
  notes.change({ files: [{ path: "B/Tide.md", is: "deleted", origin: { is: "other" } }, { path: "D/Ebb.md", is: "created", origin: { is: "other" } }], moved: [] });
  assert.deepEqual(await text("tide"), ["[[Tide]]"]);
  assert.equal((await find(""))[1], "Ebb");
  vault.here.delete("D/Ebb.md");
  vault.put("E/Ebb.md", 99);
  notes.change({ files: [], moved: [{ from: "D", to: "E", folder: true, origin: { is: "other" } }] });
  assert.deepEqual((await list.find(asking("ebb"))).map(row => row.is === "note" && row.path), ["E/Ebb.md"]);
});

test("inside a note its headings stand in their order, and each link leads to exactly one of them", { tags: ["mention.reference"] }, async () => {
  const { list, asking, vault, find } = await listed([], "Tide.md", "locked.md"), note = (await list.find(asking("tide")))[0]!;
  assert.equal(list.into!(note), true);
  assert.deepEqual(await find("", [note]), ["Tide", "Fees", "Boats", "Rules", "Boats", "Night: late"]);
  const rows = await list.find(asking("boats", [note]));
  assert.deepEqual(rows.map(row => list.text(row, asking("boats"))), ["[[Tide#Tide#Fees#Boats]]", "[[Tide#Tide#Rules#Boats]]"]);
  assert.deepEqual((await list.find(asking("night", [note]))).map(row => list.text(row, asking(""))), ["[[Tide#Night late]]"]);
  assert.equal(vault.reads, 1, "one reading is enough while the note stays the same");
  const locked = (await list.find(asking("locked")))[0]!;
  assert.deepEqual(await find("", [locked]), ["(This note can’t be read; Backspace goes back)"]);
});

test("a note that is deleted or renamed while the names are read for the first time doesn't come back", { tags: ["mention.choose"] }, async () => {
  const vault = new Vault(...Array.from({ length: 600 }, (_, at) => `A/Map${at}.md`), "A/Old.md", "A/Before.md"), notes = new Notes(vault.files);
  let first = true;
  await notes.fill(async () => {
    if (!first) return;
    first = false;
    for (const path of ["A/Old.md", "A/Before.md"]) vault.here.delete(path);
    vault.put("A/After.md", 700);
    notes.change({ files: [{ path: "A/Old.md", is: "deleted" }], moved: [{ from: "A/Before.md", to: "A/After.md", folder: false }] } as unknown as FileChange);
  });
  assert.deepEqual(["Old", "Before", "After"].map(name => notes.find(name).map(row => row.path)), [[], [], ["A/After.md"]]);
});

test("above Send one agent stands once, and it is asked as long as one of its names is", { tags: ["mention.recipients"] }, () => {
  const value = (ask: boolean): string => JSON.stringify({ target: alphaino.agent, wish: { model: null, thinking: null }, ask });
  const pick = (id: string, from: number, ask: boolean): PickedItem => ({ id, trigger: TRIGGER, value: value(ask), text: "@AlphainO", from, to: from + 9 });
  const text = "@AlphainO and @AlphainO", both = [pick("a", 0, false), pick("b", 14, true)];
  const names = new Names([{ address: alphaino.agent, names: ["AlphainO"] }], false), note = { ...both[0]!, id: "n", value: JSON.stringify({ target: { to: "file", path: "A.md" }, ask: false }) };
  const lines = (text: string, picks: readonly PickedItem[], lapsed: readonly PickedItem[] = []) => {
    const going = goingOf({ text, picks, lapsed }, names), sent = recipients(picks, parse(text), null, lapsed);
    assert.deepEqual(going.filter(({ how }) => how === "asked").length, sent.to.length, "the line and the Send never differ");
    assert.equal(going.some(({ how }) => how === "lost"), sent.dropped.length > 0);
    return going.map(({ how, choice, picks }) => [how, choice.ask, picks.map(({ id }) => id).join("")]);
  };
  assert.deepEqual(lines(text, [...both, note]), [["asked", true, "ab"]]);
  assert.deepEqual(lines(text, [pick("a", 0, false)]), [["named", false, "a"]]);
  assert.deepEqual(lines("Twelve boats", []), [], "nobody is named where nobody is meant");
  assert.deepEqual(lines("see @AlphainO", []), [["pasted", false, ""]]);
  assert.deepEqual(lines("`@AlphainO`", [pick("c", 1, true)]), [["lost", true, "c"]]);
  assert.deepEqual(lines("@AlphainOx", [], [pick("d", 0, true)]), [["lost", true, "d"]]);
  assert.deepEqual(lines("`@AlphainO` or @AlphainO", [pick("c", 1, true), pick("e", 15, true)]), [["asked", true, "ce"]]);
});

test("agents from @ complete synchronously on Enter even while async extra sources are still pending", { tags: ["mention.choose"] }, async () => {
  const vault = new Vault("Tide.md"), notes = new Notes(vault.files);
  await notes.fill(async () => {});
  const pending = Promise.withResolvers<readonly { readonly target: { readonly to: "person"; readonly person: string }; readonly kind: "person"; readonly name: string; readonly where: null; readonly also: readonly string[]; readonly cannot: null; readonly into: false; readonly outside: null }[]>();
  const list = listOf({
    host: { ...fakeFrame(), language: state("en" as const) } as unknown as Host,
    notes,
    agents: () => [alphaino],
    fileOf: path => ({ to: "file", path }),
    names: () => new Names([{ address: alphaino.agent, names: ["AlphainO", "alphaino"] }], false),
    extra: () => pending.promise,
  });
  const asking: TriggerAsking<Row> = { query: "al", note: "", where: "short", sends: true, asksAgents: true, inside: [], signal: new AbortController().signal };
  const found = list.find(asking);
  assert.ok(isProgressiveFound(found), "matching agents must be delivered synchronously via ProgressiveFound");
  assert.equal(found.items.length, 1);
  assert.equal(found.items[0]?.is === "agent" && found.items[0].name, "AlphainO");

  let doc = EditorState.create({ doc: "@al", selection: { anchor: 3 } });
  const dom = { isConnected: true, contains: () => true };
  const cm = {
    dom,
    get state() { return doc; },
    dispatch(tr: { changes?: { from: number; to: number; insert: string }; selection?: { anchor: number } }) {
      if (tr.changes) doc = doc.update({ changes: tr.changes, selection: tr.selection }).state;
    },
  };
  const editor = { cm, getLine: () => doc.doc.toString() };
  const app = { workspace: { activeEditor: { editor, orbitField: true, shape: "short", path: "", sends: true, asksAgents: true }, editorSuggest: { suggests: [] } } } as never;
  const triggers = new Triggers(app);
  const trigger = { id: TRIGGER, opens: "@", blanks: true, ...list };
  triggers.add(trigger);
  triggers.onTrigger({ line: 0, ch: 3 }, editor as never);
  triggers.selectSuggestion({ trigger, item: alphaino, query: "a" } as never);
  assert.equal(doc.doc.toString(), "@AlphainO ", "Enter with stale row.query must still complete @AlphainO while extra is pending");

  pending.resolve([{ target: { to: "person", person: "p:alice" }, kind: "person", name: "Alice", where: null, also: [], cannot: null, into: false, outside: null }]);
  const all = await collectTriggerFound(list.find({ ...asking, query: "" }));
  assert.deepEqual(all.map(row => row.is === "entry" ? row.entry.name : row.is === "agent" || row.is === "note" ? row.name : ""), ["AlphainO", "Alice", "Tide"]);
});
