import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemberNote } from "../../../src/contracts/board.ts";
import { exportCalendar } from "../../../src/contracts/calendar.ts";
import { createReference, exportReferences } from "../../../src/contracts/cite.ts";
import { createCanvas } from "../../../src/contracts/graph.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { modules } from "../../../src/modules/index.ts";
import { normalizeVaultPath, portableFileName } from "../../../src/shared/path.ts";
import { createNote, ensureFile } from "../../../src/contracts/document.ts";
import { carryRules, checkAccess, deleteRule, listPlaces, placeRules, places, protectPlace, setPriority, touches, updateRule, type Touch, type Touches } from "../../../src/contracts/access.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { planFolder } from "../../../src/contracts/identity.ts";
import { growingAnswers, patchNote } from "../../../src/contracts/docmodel.ts";
import { contract, give, implement, operation, shape, text, undo, updateSettings, type Module } from "../../../src/kernel/index.ts";
import { Home, home } from "./home.ts";

const VAULT = { "Diary/Today.md": "Dear diary.\n", "Diary/2025/May.md": "Rain.\n", "Notes/Plan.md": "A plan.\n", ["Café/Menu.md".normalize("NFC")]: "Tea.\n" };
const placesIn = (one: Home) => [...one.orbit.me.all(places)].filter(row => row.locked || row.agents).map(({ path, locked, agents, $ }) => ({ path, locked, agents, private: $.private }));

test("a member folder cannot be renamed inside a locked parent, but its completed move can be cleared", { tags: ["access.check", "identity.member-folders"] }, async t => {
  const one = await home(VAULT, { team: true, only: ["access", "document", "docmodel", "guard", "identity"] });
  t.after(() => one.close());
  one.orbit.setRole("maintainer");
  await one.press(updateSettings, { for: "team", set: { [privateFolder.id]: "" } });
  await one.world.run();
  const mine = { person: one.person, which: "own" as const };
  const plan = { ...mine, from: "Diary/2025", to: "Diary/Renamed" };
  assert.equal(one.orbit.me.may(planFolder, plan).yes, true);
  await one.protect("Diary", { locked: true });
  const answer = one.orbit.me.may(planFolder, plan);
  assert.equal(answer.yes ? "yes" : answer.code, "locked");
  assert.equal(one.orbit.me.may(planFolder, mine).yes, true);
});

test("every declared create names the new item, not its parent", { tags: ["access.check"] }, () => {
  const folder = "Members", path = "Members/Index.md";
  const samples: Record<string, [object, string?]> = {
    "access.set-priority": [{ path }],
    "board.create-member-note": [{ folder, person: "yun", name: "Yun" }, "Members/Yun Board.md"],
    "cite.export-references": [{ path: "Members/List.bib" }, "Members/List.bib"],
    "docmodel.patch": [{ file: path, edits: [] }],
    "document.create": [{ title: "Plan", path: folder }, "Members/Plan.md"],
    "forge.publish-note": [{ path }],
    "graph.create-canvas": [{ folder: "Members//Maps?", name: "Plan: A", items: ["task:a"] }, "Members/Maps_/Plan_ A.canvas"],
    "history.restore": [{ path }],
    "identity.plan-folder": [{ from: "Members/Old", to: "Members/New" }, "Members/New"],
    "split.copy": [{ paths: [path], into: folder }],
    "split.create-in-pane": [{ folder, kind: "note", name: "Plan" }, "Members/Plan.md"],
    "split.move": [{ paths: [path], into: folder }],
    "template.undo": [{ path }],
  };
  for (const { of } of modules) for (const gift of of.gives ?? []) {
    if (gift.to !== touches || !("data" in gift)) continue;
    const { of: operation, places } = gift.data as Touches;
    const sample = samples[operation.id];
    assert.ok(sample, `Add a target example for ${operation.id}`);
    const [input, expected] = sample;
    const actual = places(input, { normalizeVaultPath, portableFileName, nameOf: person => person, say: words => words.en, folderOf: normalizeVaultPath });
    assert.deepEqual(actual.flatMap(touch => touch.does === "create" ? [touch.path] : []), expected ? [expected] : [], operation.id);
    delete samples[operation.id];
  }
  assert.deepEqual(Object.keys(samples), [], "every example has a declaration");
});

async function teamWithTargets(extra: string[], files: Record<string, string> = {}) {
  const targets = new Set<string>();
  const of = contract({ id: "observer", gives: [give(placeRules, { id: "observer.paths", feature: "access.check", data: {} })] });
  const observer: Module = { of, load: async () => ({ default: implement(of, () => ({
    gives: { "observer.paths": (touch: Touch) => {
      if (touch.does === "create") targets.add(touch.path);
      return null;
    } },
  })) }) };
  const only = ["access", "document", "docmodel", "guard", ...extra];
  const one = await home({ "Members/Index.md": "# Ferry", ...files }, { team: true, only, more: [observer] });
  return { one, targets };
}

test("new notes and member boards check the new file inside Members and at the vault root", { tags: ["access.check", "document.agent-create-update", "board.visit-view"] }, async t => {
  const { one, targets } = await teamWithTargets(["board"]);
  t.after(() => one.close());
  const member = { person: "yun", name: "小云" };
  const note = { title: "Cafe\u0301.MD" };
  assert.equal(one.offers(createNote, { ...note, path: "Members/" }), true);
  assert.equal(one.offers(createNote, { ...note, path: "Members/Index.md" }), true);
  assert.equal(one.offers(createMemberNote, { ...member, folder: "Members" }), true);
  assert.deepEqual([...targets], ["Members/Café.md", one.orbit.me.say({ en: "Members/小云 Board.md", zh: "Members/小云的看板.md" })]);
  assert.equal(one.offers(createNote, note), false);
  assert.equal(one.offers(createMemberNote, member), false);
});

test("canvases follow note rules and check the numbered file actually written", { tags: ["access.check", "graph.canvas-export"] }, async t => {
  const { one, targets } = await teamWithTargets(["board", "graph", "task", "detail", "project"], { "Members/Plan.canvas": "kept" });
  t.after(() => one.close());
  const { out: { tasks } } = await one.press(createTask, { title: "Check the tide" });
  const input = { items: [tasks[0]!], name: "Plan" };
  await assert.rejects(one.press(createCanvas, input), { code: "protected" });
  assert.equal(one.kit.files.service.get("Plan.canvas"), undefined);
  const { out } = await one.press(createCanvas, { ...input, folder: "Members/" });
  assert.equal(out.path, "Members/Plan 2.canvas");
  assert.ok(targets.has(out.path));
  assert.ok(one.kit.files.service.get(out.path));
});

test("reference files follow note rules, and replacing one is an edit", { tags: ["access.check", "cite.files"] }, async t => {
  const { one, targets } = await teamWithTargets(["cite", "anchor", "editor", "property"]);
  t.after(() => one.close());
  one.orbit.setRole("maintainer");
  await one.press(updateSettings, { for: "team", set: { [privateFolder.id]: "" } });
  one.orbit.setRole(null);
  await one.world.run();
  await one.press(createReference, { label: "estuary", title: "Estuary", authors: [], kind: "article" });
  await assert.rejects(one.press(exportReferences, { path: "List.bib" }), { code: "protected" });
  assert.equal(one.kit.files.service.get("List.bib"), undefined);
  const path = "Members/List.bib";
  const { out } = await one.press(exportReferences, { path });
  assert.equal(out.path, path);
  assert.ok(targets.has(path));
  assert.ok(one.kit.files.service.get(path));
  targets.clear();
  await one.press(exportReferences, { path, replace: true });
  assert.equal(targets.size, 0);
});

test("calendar export checks the vault root before writing a calendar file", { tags: ["access.check", "calendar.file"] }, async t => {
  const one = await home({}, { team: true, only: ["access", "document", "docmodel", "guard", "calendar"] });
  t.after(() => one.close());
  one.kit.surroundings.update({ form: "phone" });
  await assert.rejects(one.press(exportCalendar, { scope: "all" }), { code: "protected" });
  assert.equal(one.kit.files.service.get("orbit-calendar.ics"), undefined);
  one.orbit.setRole("maintainer");
  const { out } = await one.press(exportCalendar, { scope: "all" });
  assert.equal(out.path, "orbit-calendar.ics");
  assert.ok(one.kit.files.service.get(out.path));
});

test("new notes ask about the destination folder, also when the caller names a note there", { tags: ["access.check", "access.explorer-changes"] }, async t => {
  const one = await home(VAULT);
  t.after(() => one.close());
  const may = (path?: string) => one.agent.may(createNote, { title: "New", ...path && { path } }).yes;
  await one.protect("Diary/Today.md", { locked: true });
  assert.equal(may("Diary/Today.md"), true);
  await one.protect("Diary", { agents: "never" });
  for (const path of ["Diary", "Diary/", "Diary/Today.md", "Diary/2025/May.md"]) {
    assert.equal(may(path), false, path);
    assert.equal(await one.codeOf(one.agent.call(createNote, { title: "New", path })), "agents");
  }
  assert.equal(may("Notes/Plan.md"), true);
  assert.equal(may(), true);
  assert.equal(one.offers(createNote, { title: "New", path: "Diary" }), true);
});

test("a folder that keeps agents out is closed to every agent, however its path is written, and open to his person", { tags: ["access.check", "access.protect"] }, async () => {
  const one = await home(VAULT);
  assert.equal(await one.write("Diary/Today.md"), null);
  const { out: { file } } = await one.world.finish(one.agent.call(ensureFile, { path: "Diary/Today.md" }));
  await one.protect("diary", { agents: "never" });
  for (const path of ["Diary/Today.md", "Diary/2025/May.md", "Diary/Today", "[[Diary/Today]]", "./Diary/Today.md", "/Diary/Today.md", "Diary\\Today.md", "DIARY/today.md", "Diary/New.md", "Diary./Today.md", file]) assert.equal(await one.write(path), "agents", path);
  assert.equal(await one.write("Notes/../Diary/Today.md"), "outside");
  assert.equal(await one.write("Notes/Plan.md"), null);
  assert.equal(await one.write("Diary/Today.md", "me"), null);
  assert.match(one.pages.files.get("Diary/Today.md")!, /^Dear diary\.\n\nOne more line\.\n\nOne more line\.\n$/);
  assert.equal(one.pages.files.get("Diary/2025/May.md"), "Rain.\n");
  await one.close();
});

test("a folder with an accent is the same folder in either way of writing it", { tags: ["access.check"] }, async () => {
  const one = await home(VAULT);
  await one.protect("Café".normalize("NFD"), { agents: "never" });
  for (const form of ["NFC", "NFD"] as const) assert.equal(await one.write("café/Menu.md".normalize(form)), "agents", form);
  await one.close();
});

test("an agent can neither unlock, nor let itself in, nor carry a rule away, nor take back what his person set", { tags: ["access.protect"] }, async () => {
  const one = await home(VAULT);
  const kept = await one.protect("Diary", { agents: "never" });
  await one.protect("Notes/Plan.md", { locked: true });
  assert.equal(await one.codeOf(one.agent.call(protectPlace, { path: "Diary", agents: "may" })), "person-only");
  assert.equal(await one.codeOf(one.agent.call(protectPlace, { path: "Notes/Plan.md", locked: false })), "person-only");
  assert.equal(await one.codeOf(one.agent.call(carryRules, { moves: [{ from: "Diary", to: "Notes" }], private: false })), "not-allowed");
  assert.equal(await one.codeOf(one.orbit.me.call(carryRules, { moves: [{ from: "Diary", to: "Notes" }], private: false })), "not-allowed");
  assert.equal(await one.codeOf(one.agent.call(undo, { act: kept.act! })), "person-only");
  assert.equal(await one.codeOf(one.agent.call(setPriority, { path: "Diary/Today.md", priority: "high" })), "agents");
  assert.equal(await one.codeOf(one.agent.call(setPriority, { path: "Notes/Plan.md", priority: "high" })), "locked");
  assert.equal(one.agent.may(patchNote, { file: "Diary/Today.md", edits: [] }).yes, false);
  assert.deepEqual(placesIn(one).map(({ path, locked, agents }) => [path, locked, agents]), [["Diary", false, "never"], ["Notes/Plan.md", true, null]]);
  await one.close();
});

test("a locked note is changed by nobody until it is unlocked, and only one of the two lines is offered", { tags: ["access.protect", "access.check"] }, async () => {
  const one = await home(VAULT), offered = (path: string) => [one.offers(protectPlace, { path, locked: true }), one.offers(protectPlace, { path, locked: false }), one.offers(protectPlace, { path, agents: "never" }), one.offers(protectPlace, { path, agents: "may" })];
  assert.deepEqual(offered("Notes/Plan.md"), [true, false, true, false]);
  await one.protect("Notes/Plan.md", { locked: true });
  assert.deepEqual(offered("Notes/Plan.md"), [false, true, true, false]);
  for (const by of ["me", "agent"] as const) assert.equal(await one.write("Notes/Plan.md", by), "locked");
  assert.equal(await one.codeOf(one.orbit.me.call(protectPlace, { path: "Notes/Plan.md", locked: true }, { press: one.orbit.press() })), "unavailable");
  await one.protect("Notes/Plan.md", { locked: false });
  assert.equal(await one.write("Notes/Plan.md", "me"), null);
  await one.protect("Notes", { locked: true });
  assert.equal(await one.write("Notes/Plan.md", "me"), "locked");
  assert.deepEqual(offered("Notes/Plan.md").slice(0, 2), [false, false]);
  await one.close();
});

test("what a person lets in again leaves no word behind that would outlive a later limit", { tags: ["access.protect"] }, async () => {
  const one = await home(VAULT);
  await one.protect("Diary/2025", { agents: "never" });
  await one.protect("Diary/2025", { agents: "may" });
  await one.protect("Diary", { agents: "never" });
  assert.equal(await one.write("Diary/2025/May.md"), "agents");
  await one.protect("Diary/2025", { agents: "may" });
  assert.deepEqual([await one.write("Diary/2025/May.md"), await one.write("Diary/Today.md")], [null, "agents"]);
  await one.close();
});

test("a rule goes along with a renamed folder and with every folder in it, and a new folder at the old path has none", { tags: ["access.rule-rename"] }, async () => {
  const one = await home(VAULT);
  await one.protect("Diary/2025", { locked: true });
  await one.protect("Diary", { agents: "never" });
  await one.move("Diary", "Journal");
  assert.deepEqual(placesIn(one).map(({ path }) => path).sort(), ["Journal", "Journal/2025"]);
  assert.deepEqual([await one.write("Journal/Today.md"), await one.write("Journal/2025/May.md", "me"), await one.write("Journal/Today.md", "me")], ["agents", "locked", null]);
  one.kit.files.seed("Diary/New.md", "New.\n");
  one.pages.files.set("Diary/New.md", "New.\n");
  assert.equal(await one.write("Diary/New.md"), null);
  await one.protect("Diary", { locked: true });
  assert.deepEqual([await one.write("Diary/New.md", "me"), await one.write("Journal/Today.md", "me")], ["locked", null]);
  await one.close();
});

test("a note is locked by its lasting key too, and no key leads a move out of the vault", { tags: ["access.protect", "access.check"] }, async () => {
  const one = await home(VAULT), { out: { file } } = await one.world.finish(one.agent.call(ensureFile, { path: "Notes/Plan.md" }));
  assert.deepEqual([one.reads.may({ does: "move", path: file, into: "../Out" }, { person: "me" }).yes, one.reads.may({ does: "move", path: file, into: "Diary" }, { person: "me" }).yes], [false, true]);
  await one.protect(file, { locked: true });
  assert.deepEqual([await one.write("Notes/Plan.md", "me"), placesIn(one).map(({ path }) => path)], ["locked", ["Notes/Plan.md"]]);
  await one.protect(file, { locked: false });
  assert.equal(await one.write(file, "me"), null);
  await one.close();
});

test("a private rule charges nobody else's shared act with having read something private", { tags: ["access.protect"] }, async () => {
  const outer = operation({ id: "bundle.mark", feature: "bundle.mark", does: "write", agent: "may", name: { en: "Mark", zh: "标记" }, what: { en: "Mark", zh: "标记" }, input: shape({ path: text(200) }), writes: [], with: [setPriority], says: () => "Mark" });
  const of = contract({ id: "bundle", operations: { outer } }), bundle: Module = { of, load: async () => ({ default: implement(of, () => ({ operations: { outer(tx, { path }) { tx.do(setPriority, { path, priority: "high" }); } } })) }) };
  const one = await home({ ...VAULT, "Private/Love.md": "Secret.\n" }, { more: [bundle] });
  await one.press(setPriority, { path: "Notes/Plan.md", priority: "low" });
  const locking = one.orbit.me.call(protectPlace, { path: "Private", locked: true }, { press: one.orbit.press() }).then(() => one.orbit.me.call(outer, { path: "Notes/Plan.md" }));
  await one.world.finish(locking);
  assert.deepEqual([...one.orbit.me.all(places)].map(row => [row.path, row.priority, row.$.private]).sort(), [["Notes/Plan.md", "high", false], ["Private", null, true]]);
  await one.close();
});

test("two folders that swap their names in one moment swap nothing of their rules", { tags: ["access.rule-rename"] }, async () => {
  const one = await home({ "A/a.md": "a\n", "B/b.md": "b\n" });
  await one.protect("A", { locked: true });
  one.kit.files.rename("A", "C"); one.kit.files.rename("B", "A"); one.kit.files.rename("C", "B");
  one.kit.files.flush();
  await one.world.run();
  assert.deepEqual(placesIn(one).map(({ path, locked }) => [path, locked]), [["B", true]]);
  await one.close();
});

test("a folder that a carrier moved here brings its rule by itself, so nothing is carried twice", { tags: ["access.rule-rename"] }, async () => {
  const one = await home(VAULT);
  await one.protect("Diary", { locked: true });
  await one.move("Diary", "Journal", { is: "carrier" });
  assert.deepEqual(placesIn(one).map(({ path }) => path), ["Diary"]);
  await one.close();
});

test("a locked note follows renames and moves by key and accepts the first write after its owner unlocks it", { tags: ["access.protect", "access.check"] }, async t => {
  for (const [from, to, path] of [
    ["Notes/Plan.md", "Notes/Idea.md", "Notes/Idea.md"],
    ["Notes/Plan.md", "Café/Plan.md", "Café/Plan.md"],
    ["Notes", "Journal", "Journal/Plan.md"],
  ] as const) {
    const one = await home(VAULT);
    t.after(() => one.close());
    await one.protect("Notes/Plan.md", { locked: true });
    await one.world.run();
    const note = [...one.orbit.me.all(places)][0]!.note;
    await one.move(from, to);
    assert.equal(await one.write(path, "me"), "locked");
    one.kit.files.put("Notes/Plan.md", "Another.\n");
    one.pages.files.set("Notes/Plan.md", "Another.\n");
    one.kit.files.flush();
    await one.world.run();
    assert.equal(await one.write("Notes/Plan.md", "me"), null);
    assert.equal(one.offers(protectPlace, { path, locked: false }), true);
    await one.protect(path, { locked: false });
    assert.deepEqual([...one.orbit.me.all(places)].map(row => [row.note, row.path, row.locked]), [[note, path, false]]);
    assert.equal(await one.write(path, "me"), null);
    assert.match(one.pages.files.get(path)!, /A plan\.\n\nOne more line\./);
  }
});

test("nothing about a private place reaches the shared log, also when a folder moves there", { tags: ["access.protect", "access.rule-rename"] }, async () => {
  const one = await home({ "Private/Love.md": "Secret.\n", "Diary/Today.md": "Dear diary.\n", "Private/Other/x.md": "x\n" });
  await one.protect("Private/Love.md", { locked: true });
  await one.protect("Private/Other", { agents: "never" });
  await one.protect("Diary", { locked: true, agents: "never" });
  assert.deepEqual(placesIn(one).map(row => [row.path, row.private]).sort(), [["Diary", false], ["Private/Love.md", true], ["Private/Other", true]]);
  await one.move("Diary", "Private/Diary");
  assert.deepEqual(placesIn(one).map(row => [row.path, row.locked, row.agents, row.private]).sort(), [["Private/Diary", true, "never", true], ["Private/Love.md", true, null, true], ["Private/Other", false, "never", true]]);
  await one.world.finish(one.orbit.store.log.settle());
  const shared = one.disk.names().filter(name => !name.startsWith("private/")).map(name => one.disk.peek(name)).join("\n");
  assert.ok(shared.includes("Diary"));
  assert.doesNotMatch(shared, /Private|Love/);
  assert.deepEqual([await one.write("Private/Diary/Today.md", "me"), await one.write("Private/Other/x.md"), await one.write("Private/Love.md", "me")], ["locked", "agents", "locked"]);
  await one.close();
});

test("an answer that grows into a note asks for the right when it begins and again when it is written", { tags: ["access.check", "docmodel.drafts"] }, async () => {
  let growing: { begin(request: object, caller: unknown): Promise<any> } | undefined;
  const asker: Module = { of: contract({ id: "asker" }), load: async () => ({ default: context => { context.items(growingAnswers, items => { void items[0]?.load().then(code => { growing = code as never; }); }); return {}; } }) };
  const one = await home(VAULT, { more: [asker] });
  await one.world.finish(one.orbit.part("asker").start());
  await one.world.run();
  const begin = (file: string, key: string) => growing!.begin({ file, at: "", where: "end", key }, one.agent);
  const draft = await one.world.finish(begin("Diary/Today.md", "first"));
  draft.push("The answer.");
  await one.protect("Diary", { agents: "never" });
  assert.equal(await one.codeOf(draft.finish()), "agents");
  assert.deepEqual([draft.text, one.pages.files.get("Diary/Today.md")], ["The answer.", "Dear diary.\n"]);
  assert.equal(await one.codeOf(begin("Diary/Today.md", "second")), "agents");
  await one.protect("Diary", { agents: "may" });
  await one.world.finish(draft.finish());
  assert.match(one.pages.files.get("Diary/Today.md")!, /The answer\./);
  await one.close();
});

test("a question before the lasting keys are known is a no, and after a restart the lock holds from the first question", { tags: ["access.check"] }, async () => {
  const one = await home(VAULT);
  await one.protect("Notes/Plan.md", { locked: true });
  await one.close();
  const { Orbit } = await import("../../../src/kernel/index.ts"), codes = new Set<string>();
  const opening = Orbit.open(one.host(), one.modules, one.setup()).then(orbit => {
    const may = orbit.me.may(patchNote, { file: "Notes/Plan.md", edits: [] });
    codes.add(may.yes ? "yes" : may.code);
    return orbit;
  });
  one.orbit = await one.world.finish(opening);
  await one.world.run();
  const later = one.orbit.me.may(patchNote, { file: "Notes/Plan.md", edits: [] });
  assert.ok(!codes.has("yes"), [...codes].join());
  assert.equal(later.yes ? "yes" : later.code, "locked");
  await one.close();
});

test("without a rule the document register stays cold and the guard can resolve the current identity", { tags: ["access.check"] }, async () => {
  const one = new Home(VAULT, { only: ["access", "document", "docmodel", "guard", "identity"] });
  await one.open();
  assert.equal(one.orbit.me.may(patchNote, { file: "Notes/Plan.md", edits: [] }).yes, true);
  assert.equal(one.reads.may({ does: "edit", path: "Notes/Plan.md" }, { person: "me", agent: { id: "alphaino" } }).yes, true);
  assert.deepEqual(["document", "identity"].map(id => one.orbit.part(id).state), ["idle", "running"]);
  await one.protect("Notes", { agents: "never" });
  await one.world.run();
  assert.equal(one.orbit.part("identity").state, "running");
  await one.close();
});

test("200 rules and 10,000 notes are answered in well under a millisecond a question", { tags: ["access.check"] }, async t => {
  const paths = Array.from({ length: 10_000 }, (_, n) => `Area ${n % 200}/Part ${n % 40}/Note ${n}.md`), one = await home(Object.fromEntries(paths.map(path => [path, "x\n"])));
  for (let n = 0; n < 100; n++) { await one.protect(`Area ${n}`, n % 2 ? { locked: true } : { agents: "never" }); await one.protect(paths[100 + n]!, { agents: "never" }); }
  await one.world.run();
  const agent = one.agent, each = (ask: (path: string) => unknown) => { const took = paths.map(path => { const from = performance.now(); ask(path); return performance.now() - from; }).sort((a, b) => a - b); return { median: took[5_000]!, most: took[9_900]! }; };
  const codes = new Map<string, number>();
  const reads = each(path => { const may = one.reads.may({ does: "edit", path }, agent.by), code = may.yes ? "yes" : may.code; codes.set(code, (codes.get(code) ?? 0) + 1); });
  const gate = each(path => agent.may(patchNote, { file: path, edits: [] })), about = each(path => one.reads.about(path));
  const start = performance.now(), root = one.reads.may({ does: "edit", path: "" }, agent.by), whole = performance.now() - start;
  t.diagnostic(`median and 99 of 100, in ms: ${JSON.stringify({ reads, gate, about, "a folder with everything in it": whole })}`);
  assert.deepEqual([Object.fromEntries(codes), root.yes], [{ agents: 2_600, locked: 2_500, yes: 4_900 }, false]);
  for (const { most } of [reads, gate, about]) assert.ok(most < 1, String(most));
  await one.close();
});

test("a question says who decides, and the list names every place with a rule once", { tags: ["access.check", "access.rules"] }, async () => {
  const one = await home(VAULT);
  await one.protect("Diary", { agents: "never" });
  await one.protect("Notes/Plan.md", { locked: true });
  await one.press(setPriority, { path: "Notes/Plan.md", priority: "high" }).then(() => assert.fail("a locked note takes no priority"), error => assert.equal(error.code, "locked"));
  const ask = async (path: string) => one.finish(one.agent.call(checkAccess, { path }));
  const { may, code, says, about } = await ask("Diary/Today.md");
  assert.deepEqual([may, code, says?.en, about.agents, about.locked], [false, "agents", "Agents may not change “Diary”.", { may: false, from: "Diary" }, null]);
  assert.deepEqual((({ may, code }) => [may, code])(await ask("Notes")), [false, "locked"]);
  assert.deepEqual((({ may, code, about }) => [may, code, about.edits, about.owners])(await ask("Café")), [true, null, { is: "everyone", from: null }, []]);
  assert.equal(await one.codeOf(one.agent.call(checkAccess, { path: "../x.md" })), "outside");
  await one.protect("Notes/Plan.md", { locked: false });
  const { rows, all, enforced } = await one.finish(one.agent.call(listPlaces, {}));
  assert.deepEqual([rows.map(row => [row.path, row.folder, row.gone, row.agents]), all, enforced], [[["Diary", true, false, "never"]], 1, false]);
  await one.close();
});

test("probing access operations without a string path reports no guard error", { tags: ["access.check"] }, async t => {
  const solo = await home(VAULT), team = await home(VAULT, { team: true });
  t.after(async () => { await solo.close(); await team.close(); });
  for (const input of [{}, { path: 42 }]) {
    assert.deepEqual(solo.orbit.me.may(protectPlace, input as never), { yes: true });
    for (const op of [updateRule, deleteRule, protectPlace]) assert.deepEqual(team.orbit.me.may(op, input as never), { yes: true }, op.id);
  }
});
