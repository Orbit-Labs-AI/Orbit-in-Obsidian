import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDecision, decisionPlaces, decisions, getDecision, placeDecision, quickDecision, requestDecision,
  startVote, undoPlacement, updateDecision, vote, type DecisionKey,
} from "../../../src/contracts/decision.ts";
import { getBlocks } from "../../../src/contracts/docmodel.ts";
import { ensureFile, registeredFiles } from "../../../src/contracts/document.ts";
import { syncStatus, transport, type Transport } from "../../../src/contracts/sync.ts";
import { offer, Refusal, type Operation, type Options } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { FileText } from "../../../src/shared/markdown/text.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { Desk, deskWithRuns } from "../docmodel/desk.ts";
import { sharedRegister } from "../document/harness.ts";
import { taskModules } from "../task/fixture.ts";

const path = "Drafts/Print.md";
const head = "\ufeff---\r\ntitle: 'Cover'\r\ntags: [proof]\r\n---\r\n\r\n";
const question = "Which cover?";
const options = [{ words: "Linen" }, { words: "Paper" }];
const clock = () => {
  const world = new World(24), run = world.run.bind(world);
  world.run = (until = world.now + 1_000) => run(until);
  return world;
};

const parts = [...taskModules, modules.find(m => m.of.id === "decision")!];
async function notebook(text: string, world = clock(), person?: string, road?: Transport) {
  const one = new Desk(world, undefined, true, road ? [...parts, ...modules.filter(m => ["guard", "sync"].includes(m.of.id))] : parts);
  if (road) {
    const setup = one.setup.bind(one);
    one.setup = () => {
      const base = setup();
      return { ...base, services: [...base.services!, offer(transport, road)] };
    };
  }
  if (person) {
    Object.assign(one, { modules: one.modules.map(m => m.of.id === "document" ? sharedRegister : m) });
    const setup = one.setup.bind(one), host = one.host.bind(one);
    one.setup = () => ({ ...setup(), person, workspace: { kind: "team", name: "Press" } });
    one.host = () => ({ ...host(), privacy: { tell() {} } });
  }
  one.pages.files.set(path, text);
  const open = async () => {
    const orbit = await one.open();
    for (const id of ["document", "docmodel", "access", "decision"]) await world.finish(orbit.part(id).start());
    await world.finish(orbit.still());
  };
  await open();
  const call = <I, O, P>(op: Operation<I, O, P>, input: NoInfer<I>, opts: Options = {}) =>
    world.finish(one.orbit.me.call(op, input, { press: one.orbit.press(), ...opts }));
  const read = async (file = path) => (await call(getBlocks, { file })).out.version;
  const create = async () => (await call(createDecision, { question, options })).out.decisions[0]!;
  const get = async (decision: DecisionKey) => (await call(getDecision, { decision })).out;
  const restart = async () => { await one.close(); await open(); };
  const raw = (file = path) => one.pages.files.get(file)!;
  const contents = (file = path) => new FileText(raw(file)).text;
  const register = async (name = path) => (await call(ensureFile, { path: name })).out.file;
  return { one, world, call, read, register, create, get, restart, raw, contents };
}

type Notebook = Awaited<ReturnType<typeof notebook>>;
const refused = (result: Promise<unknown>) => assert.rejects(result, (error: unknown) =>
  error instanceof Refusal && !!error.message.trim());

const place = async (book: Notebook, decision: DecisionKey, at: number, file = path, seen?: string) =>
  (await book.call(placeDecision, { decision, path: file, at, since: seen ?? await book.read(file) })).out;
const locations = async (book: Notebook, decision: DecisionKey) =>
  (await book.call(decisionPlaces, { decision })).out;
const quick = async (book: Notebook, at: number, end: number) => {
  const { out } = await book.call(quickDecision, { path, at, end, since: await book.read() });
  assert.equal(out.shown, "placed");
  assert.ok(out.decision);
  return { ...out, decision: out.decision };
};
const takeBack = async (book: Notebook, { receipt }: { receipt: string | null }) => {
  assert.ok(receipt);
  await book.call(undoPlacement, { receipt });
};

const forbidden = [
  "---\ntitle: HERE\n---\nBody",
  "\tHERE\n\nBody",
  "~~~ts\nHERE\n~~~\nBody",
  "Before <!--\nHERE\n--> after",
  "Before %%\nHERE\n%% after",
  "> [!warning]\n> ```\n> HERE\n> ```",
  "Start\n\n```orbit-decision\n{}\nHERE",
];

async function pair() {
  const world = clock(), hub = new Hub(world);
  const ada = await notebook("Meeting notes", world, "ada"), bob = await notebook("Meeting notes", world, "bob");
  const sync = async () => {
    for (const side of [ada, bob, ada, bob]) await world.finish(hub.meet(side.one, "git"));
    await world.run();
  };
  const decision = await ada.create();
  const { revision } = await ada.get(decision);
  await ada.call(startVote, { decision, review: revision }, { expect: revision });
  await sync();
  const cast = async () => {
    const shown = await bob.get(decision);
    await bob.call(vote, { decision, wording: shown.wording, options: [shown.options[1]!.id] }, { expect: shown.revision });
  };
  return { ada, bob, decision, cast, sync, hub };
}

test("a concurrent ballot, long Markdown background, priority and note relation survive sync and restart", { tags: ["decision.background", "decision.priority", "decision.relations"] }, async () => {
  const { ada, bob, decision, cast, sync } = await pair();
  const file = await ada.register();
  const background = "**纸张** [[Print|options]]\n".padEnd(10_000, "字");
  const before = await ada.get(decision);
  await ada.call(updateDecision, { decision, set: { background, priority: "urgent", related: { add: [file] } } }, { expect: before.revision });
  await cast();
  await sync();
  await bob.restart();
  for (const side of [ada, bob]) {
    const row = await side.get(decision);
    assert.equal(row.background, background);
    assert.equal(row.priority, "urgent");
    assert.ok(side.one.orbit.me.get(decisions, decision)!.related.includes(file));
    assert.deepEqual(row.poll!.ballots.map(one => one.voter), ["bob"]);
  }
});

test("placement and one Undo leave a BOM, front matter, nested callout list, CRLF and the missing final newline intact", { tags: ["decision.place", "decision.places", "decision.quick"] }, async () => {
  const before = head + "> [!note] Brief\r\n> > - Parent\r\n> >   - Choose **now**\r\n\r\nLast line";
  const book = await notebook(before);
  const decision = await book.create();
  const at = book.contents().indexOf("now**") + "now**".length;
  const result = await place(book, decision, at);
  const written = book.raw();
  assert.ok(written.startsWith(head));
  assert.ok(written.endsWith("\r\n\r\nLast line"));
  assert.ok(!/(?<!\r)\n/.test(written));
  assert.ok(written.includes(result.block.split("\n").map(line => "> >     " + line).join("\r\n")), written);
  assert.ok(written.includes(decision));
  const found = await locations(book, decision);
  await takeBack(book, result);
  assert.equal(book.raw(), before);
  assert.ok(await book.get(decision));
  assert.deepEqual(found.places.map(p => p.path), [path]);
  assert.equal((await locations(book, decision)).places.length, 0);
});

test("properties, indented or fenced code, both kinds of comment and unfinished blocks refuse without edits", { tags: ["decision.place", "decision.places", "decision.quick"] }, async () => {
  const book = await notebook("Cover"), decision = await book.create();
  const changed: string[] = [];
  for (const text of forbidden) {
    book.one.pages.files.set(path, text);
    await book.one.fileChanged(path);
    const result = await place(book, decision, text.indexOf("HERE") + 2).catch((error: unknown) => {
      assert.ok(error instanceof Refusal && error.message);
      return null;
    });
    if (result || book.raw() !== text) changed.push(book.raw());
  }
  assert.deepEqual(changed, []);
});

test("a stale reading, a restricted caller or a note held back by sync is refused without a write", { tags: ["decision.place", "decision.places", "decision.quick"] }, async () => {
  const book = await notebook("Title\n\nHere"), decision = await book.create();
  const since = await book.read(), at = book.contents().length;
  const changed = "Title\n\nElsewhere\n\nHere";
  book.one.pages.files.set(path, changed);
  await book.one.fileChanged(path);
  await refused(place(book, decision, at, path, since));
  assert.equal(book.raw(), changed);

  const { one, run } = await deskWithRuns({ [path]: changed }, parts);
  const key = (await one.finish(one.orbit.me.call(createDecision, { question, options }))).decisions[0]!;
  const version = (await one.finish(one.orbit.me.call(getBlocks, { file: path }))).version;
  const limited = run("writer", [placeDecision, getDecision]);
  await refused(one.world.finish(limited.speaker.call(placeDecision, { decision: key, path, at, since: version })));
  assert.equal(one.pages.files.get(path), changed);
  limited.stop.abort();

  const held = await notebook("Keep my version", clock(), undefined, {
    state: { phase: "stopped", waiting: 1, since: null, says: null, cause: "held" },
    held: () => [[path, "clash"] as const],
    place: file => file === path ? { at: "held-back", why: "clash" } : null,
    choices: () => null, choose: async () => false, keepBranch: async () => false, followAgain: async () => false, watch: () => () => {}, use() {}, nudge() {}, async now() {}, suspend() {}, async drained() {},
  });
  assert.equal((await held.call(syncStatus, { file: path })).out.file?.at, "held-back");
  const other = await held.create();
  const result = await place(held, other, held.contents().length).catch((error: unknown) => {
    assert.ok(error instanceof Refusal && error.message);
    return null;
  });
  assert.equal(held.raw(), "Keep my version");
  assert.equal(result, null);
});

test("quick options keep raw links and marks, and unsupported entries never silently disappear", { tags: ["decision.place", "decision.places", "decision.quick"] }, async t => {
  for (const words of [["Same", "Different", "Same"], ["Short", "长".repeat(2_000)]]) {
    const text = question + "\n- " + words.join("\n- ");
    const book = await notebook(text);
    const result = await quick(book, question.length + 1, text.length).catch((error: unknown) => {
      assert.ok(error instanceof Refusal && error.message);
      t.diagnostic(words.length + " list entries: " + error.code);
      return null;
    });
    if (result) assert.deepEqual((await book.get(result.decision)).options.map(option => option.words), words);
    else {
      assert.equal(book.raw(), text);
      assert.equal([...book.one.orbit.me.all(decisions)].length, 0);
    }
  }

  const words = ["[[Book|蓝色]] and **linen**", "[Paper](Design.md) ==white==", "纸 📖 #blue"];
  const list = words.map((word, i) => (i + 1) + ". " + word).join("\r\n");
  const initial = head + question + "\r\n" + list;
  const book = await notebook(initial);
  const result = await quick(book, book.contents().indexOf("1. "), book.contents().length);
  const row = await book.get(result.decision);
  assert.ok(book.raw().includes(result.decision));
  await takeBack(book, result);
  assert.equal(book.raw(), initial);
  assert.equal([...book.one.orbit.me.all(decisions)].length, 0);
  assert.equal(row.question, question);
  assert.deepEqual(row.options.map(option => option.words), words);
});

test("a Team list leaves no decision after one Undo or a failed conversion, even across restart", { tags: ["decision.place", "decision.places", "decision.quick"] }, async () => {
  const failures = [];
  for (const suffix of ["", "## Delivery"]) {
    const initial = question + "\n- Linen\n- Paper" + (suffix ? "\n" + suffix : "");
    const book = await notebook(initial, clock(), "ada");
    let stage = "create";
    try {
      const result = await quick(book, initial.indexOf("- Linen"), initial.length - suffix.length);
      assert.ok(book.raw().includes(result.decision));
      if (suffix) assert.ok(book.raw().endsWith("\n" + suffix));
      stage = "undo";
      await takeBack(book, result);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      failures.push({ suffix, stage, refusal: error.code });
    }
    assert.equal(book.raw(), initial);
    await book.restart();
    for (const row of book.one.orbit.me.all(decisions)) failures.push({ suffix, survived: row.question, asked: row.asked });
  }
  assert.deepEqual(failures, []);
});

test("offline copies point to a single vote through rename, archive, removal, restart and restoration", { tags: ["decision.place", "decision.places", "decision.quick"] }, async () => {
  const { ada, bob, decision, cast, sync } = await pair();
  const other = "Proof.md", renamed = "Revised.md", archived = "Archive/Revised.md";
  bob.one.pages.files.set(other, "Bob");
  await bob.register(other);
  await place(ada, decision, ada.contents().length);
  await place(bob, decision, bob.contents(other).length, other);
  await cast();
  const share = async (destination: Notebook, file: string, text: string) => {
    destination.one.pages.files.set(file, text);
    await destination.one.fileChanged(file);
  };
  await share(ada, other, bob.raw(other));
  await share(bob, path, ada.raw());
  await sync();
  const here = async () => (await locations(ada, decision)).places.filter(p => p.state === "here").map(p => p.path).sort();
  assert.deepEqual(await here(), [path, other].sort());
  await ada.one.move(other, renamed);
  assert.deepEqual(await here(), [path, renamed].sort());
  await ada.one.move(renamed, archived);
  assert.deepEqual(await here(), [path]);
  const original = ada.raw();
  ada.one.pages.files.delete(path);
  await ada.one.fileChanged(path, "deleted");
  await ada.restart();
  assert.equal((await locations(ada, decision)).archived, true);
  await share(ada, path, original);
  assert.equal((await locations(ada, decision)).archived, false);
  assert.deepEqual(await here(), [path]);
  assert.deepEqual((await ada.get(decision)).poll!.ballots.map(one => one.voter), ["bob"]);
  assert.deepEqual([...ada.one.orbit.me.all(decisions)].map(one => one.key), [decision]);
});

test("a private note with a block and #decision exposes neither its location nor the tagged paragraph", { tags: ["decision.place", "decision.places", "decision.quick"] }, async () => {
  const { ada, bob, decision, sync, hub } = await pair();
  const privatePath = "Private/Costings.md", paragraph = "Reduce the bid by 8 percent? #decision";
  const before = await locations(bob, decision);
  const local = paragraph + "\n\n```orbit-decision\n" + JSON.stringify({ id: decision }) + "\n```";
  ada.one.pages.files.set(privatePath, local);
  const file = await ada.register(privatePath);
  assert.equal(ada.one.orbit.me.get(registeredFiles, file)!.$.private, true);
  await ada.one.fileChanged(privatePath);
  await ada.call(requestDecision, { file, path: privatePath, paragraph, at: 0, since: await ada.read(privatePath) }).catch((error: unknown) => {
    assert.ok(error instanceof Refusal && error.message);
  });
  assert.equal(ada.raw(privatePath), local);
  assert.equal([...ada.one.orbit.me.all(decisions)].length, 1);
  await sync();
  await bob.restart();
  assert.deepEqual(await locations(bob, decision), before);
  const shared = [...hub.files.values()].join("");
  for (const marker of [privatePath, paragraph, file]) assert.ok(!shared.includes(marker), marker);
});
