import assert from "node:assert/strict";
import test from "node:test";
import { patchNote } from "../../../src/contracts/docmodel.ts";
import type { NoteChange } from "../../../src/contracts/docmodel.ts";
import { startsWithOrbit } from "../../../src/contracts/config.ts";
import { LEGACY_COMMAND_MAP } from "../../../src/modules/transfer/commands.ts";
import { creditNote, handOver, listChanges, openTidy, propertyModule, runs, RUNS, saveHandover, saveRun, tidyAll, undoTidy, updatePeople } from "../../../src/contracts/property.ts";
import type { RunKey, SavedRun, Tidied } from "../../../src/contracts/property.ts";
import { contract, implement, Refusal, signal } from "../../../src/kernel/index.ts";
import type { Caller, Context, Module } from "../../../src/kernel/index.ts";
import { bring as bringTo, stepOf } from "../../../src/modules/property/steps.ts";
import { World } from "../../kit/world/world.ts";
import { PropertyDesk } from "./desk.ts";
import type { Bring } from "./desk.ts";

const DELTA = "Projects/Delta.md", COAST = "Projects/Coast.md";
const OLD = "---\ncreated: 2026-12-28\nproject: Estuary\n---\n", NEW = "---\nadded: 2026-12-28\n---\n", BODY = "# Delta\n\nThe coast retreats.\n";
const run = (name: string) => `run:${name}` as RunKey;
const tidying = (state: SavedRun["state"], ...texts: readonly (readonly [string, string])[]): SavedRun =>
  ({ name: "2026-12-29 10:31 · Projects", state, stopped: false, steps: texts.map(([path, body]) => stepOf(path, OLD + body, { before: OLD, after: NEW })) });
async function codeOf(desk: PropertyDesk, call: { readonly then: Promise<unknown>["then"] }): Promise<string | null> {
  const why = await desk.world.finish(call.then(() => null, (error: unknown) => error));
  assert.ok(why === null || why instanceof Refusal, String(why));
  return why && why.code;
}
/** A desk that keeps runs and takes one back. */
function keeping(world = new World()) {
  let context: Context;
  const answered: RunKey[] = [], hold = { answer: false };
  const bring: Bring = (given, notes) => {
    context = given;
    return {
      saveRun(tx, { run, ...values }) {
        if (tx.get(runs, run)) tx.change(runs, run, { state: values.state, steps: values.steps });
        else tx.create(runs, values, { key: run });
      },
      undoTidy: { async run(input, turn): Promise<Tidied> {
        const kept = given.own.get(runs, input.run);
        if (!kept) throw new Refusal("no-run", undoTidy.refuses["no-run"]);
        const door = await notes, left: { path: string; why: "changed" }[] = [];
        for (const step of kept.steps) if (await bringTo(door, step, "before", { operation: undoTidy, input, turn }) === null) left.push({ path: step.path, why: "changed" });
        await given.own.call(saveRun, { run: input.run, name: kept.name, state: "undone", steps: kept.steps, stopped: false });
        answered.push(input.run);
        if (hold.answer) await new Promise(() => {});
        return { run: input.run, name: kept.name, at: kept.$.made.at!, state: "undone", notes: kept.steps.length, left: left.length, rows: left, next: null };
      } },
    };
  };
  const desk = new PropertyDesk(bring, "solo", world);
  return { desk, answered, hold, keep: (name: string, values: SavedRun) => desk.finish(context.own.call(saveRun, { run: run(name), ...values })), own: () => context.own, states: () => [...context.own.all(runs)].reverse().map(({ key, state }) => [key, state]) };
}

test("a run is kept with all its notes in one step, by the module alone: no agent, no tool and nobody in the window can write one", { tags: ["property.undo"] }, async () => {
  const { desk, keep, own } = keeping();
  await desk.start();
  await keep("first", tidying("writing", [DELTA, BODY], [COAST, "# Coast\n"]));
  assert.deepEqual(own().get(runs, run("first"))?.steps.map(({ path }) => path), [DELTA, COAST]);
  await keep("first", tidying("done", [DELTA, BODY], [COAST, "# Coast\n"]));
  assert.equal(own().get(runs, run("first"))?.state, "done");
  for (const caller of [desk.agent, desk.orbit.me, desk.orbit.as({ person: "ada" }, "automatic")]) assert.equal(await codeOf(desk, caller.call(saveRun, { run: run("forged"), ...tidying("done", [DELTA, BODY]) })), "person-only");
  assert.equal(desk.orbit.offered({ person: "ada", agent: { id: "alphaino" } } as never, "tool").some(({ id }) => id === saveRun.id), false);
  assert.equal([...own().all(runs)].length, 1);
  await desk.close();
});

test("the last fifty runs stay, each with all its notes, and the oldest goes as a whole", { tags: ["property.undo"] }, async () => {
  const { desk, keep, states, own } = keeping();
  await desk.start();
  for (let i = 0; i <= RUNS; i++) await keep(String(i), tidying("done", [DELTA, BODY], [COAST, String(i)]));
  assert.deepEqual([states().length, states()[0]![0], states().at(-1)![0]], [RUNS, run(String(RUNS)), run("1")]);
  assert.ok([...own().all(runs)].every(({ steps }) => steps.length === 2));
  await desk.close();
});

test("a run is taken back by its name only: asked again after the power went, Orbit takes back the same one and never the one before", { tags: ["property.undo"] }, async () => {
  assert.equal(undoTidy.input.check({}).ok, false, "the latest one is no name: it is another one after the first try");
  const { desk, keep, states, answered, hold } = keeping();
  await desk.start({ [DELTA]: NEW + BODY, [COAST]: NEW + "# Coast\n" });
  await keep("older", tidying("done", [COAST, "# Coast\n"]));
  await keep("newer", tidying("done", [DELTA, BODY]));
  hold.answer = true;
  void desk.orbit.me.call(undoTidy, { run: run("newer") }, { key: "take-back-once" }).then(() => {}, () => {});
  await desk.world.run(desk.world.now + 400);
  assert.deepEqual(answered, [run("newer")]);
  desk.cut("power");
  hold.answer = false;
  await desk.start();
  const { out } = await desk.world.finish(desk.orbit.me.call(undoTidy, { run: run("newer") }, { key: "take-back-once" }));
  assert.deepEqual([out.state, out.left, answered], ["undone", 0, [run("newer"), run("newer")]]);
  assert.deepEqual(states(), [[run("newer"), "undone"], [run("older"), "done"]]);
  assert.deepEqual([desk.text(DELTA), desk.text(COAST)], [OLD + BODY, NEW + "# Coast\n"]);
  await desk.close();
});

test("a note gets its former properties only while it reads as the run left it, with every word", { tags: ["property.undo"] }, async () => {
  const other = "# Another note at the same path\n", crlf = (NEW + "# Coast\n").replaceAll("\n", "\r\n"), EMPTY = "Notes/Empty.md", SEA = "Notes/Sea.md";
  const { desk, keep } = keeping();
  await desk.start({ [DELTA]: NEW + other, [COAST]: crlf, [SEA]: NEW + BODY });
  const gone = stepOf(EMPTY, "---\nproject: Estuary\n---\n# Budget\n", { before: "---\nproject: Estuary\n---\n", after: "" });
  desk.pages.files.set(EMPTY, other);
  await keep("one", { ...tidying("done", [DELTA, BODY], [COAST, "# Coast\n"], [SEA, BODY]), steps: [...tidying("done", [DELTA, BODY], [COAST, "# Coast\n"], [SEA, BODY]).steps, gone] });
  const pane = desk.pages.open(SEA);
  pane.type({ from: pane.text.length, to: pane.text.length, insert: "Not saved yet.\n" });
  const { out } = await desk.world.finish(desk.orbit.me.call(undoTidy, { run: run("one") }));
  assert.deepEqual(out.rows, [DELTA, SEA, EMPTY].map(path => ({ path, why: "changed" })));
  assert.deepEqual([desk.text(DELTA), desk.text(EMPTY)], [NEW + other, other], "another note at the same path, and one whose head is as empty");
  assert.equal(desk.text(SEA), NEW + BODY, "what is being typed isn't saved by an undo either");
  assert.equal(desk.text(COAST), (OLD + "# Coast\n").replaceAll("\n", "\r\n"));
  await desk.close();
});

const OWNED = "---\nadded: 2026-12-28\nOwner: ada\n---\n";
const HEADS: Readonly<Record<string, string>> = { "a note without a head": BODY, "a head without an owner": NEW + BODY };
const claims = ["Owner: ada", "orbit_owner: ada", "orbit_author: ada", '"\\u004fwner": ada'];
async function patched(desk: PropertyDesk, change: (blocks: readonly { readonly at: string; readonly kind: string }[]) => object): Promise<string | null> {
  const { version, blocks } = await desk.read({ file: DELTA });
  return codeOf(desk, desk.agent.call(patchNote, { file: DELTA, since: version, edits: [change(blocks) as never] }));
}
const head = (blocks: readonly { readonly at: string; readonly kind: string }[]) => blocks.find(({ kind }) => kind === "properties")!.at;

test("in a team whoever edits a note can neither change its owner nor make one, and is told what hands it over", { tags: ["property.transfer-owner"] }, async () => {
  const desk = await new PropertyDesk(undefined, "team").start({ [DELTA]: OWNED + BODY });
  for (const name of ["Owner: ada", "ada"]) assert.equal(await patched(desk, blocks => ({ do: "words", at: head(blocks), find: name, text: "Owner: bo" })), "managed");
  const why = await desk.refused({ file: DELTA, since: (await desk.read({ file: DELTA })).version, edits: [{ do: "remove", at: head((await desk.read({ file: DELTA })).blocks) }] });
  assert.match(JSON.stringify([why.message, why.detail]), new RegExp(handOver.id));
  assert.equal(await patched(desk, blocks => ({ do: "words", at: head(blocks), find: "2026-12-28", text: "2026-12-27" })), null, "every other line of the head stays open");
  assert.equal(desk.text(DELTA), OWNED.replace("28", "27") + BODY);
  for (const [name, text] of Object.entries(HEADS)) for (const claim of claims) {
    desk.pages.outside(DELTA, text);
    const made = await patched(desk, blocks => text === BODY ? { do: "insert", at: blocks[0]!.at, where: "before", text: `---\n${claim}\n---` } : { do: "words", at: head(blocks), find: "added: 2026-12-28", text: `added: 2026-12-28\n${claim}` });
    assert.equal(made, "managed", `${claim} in ${name}`);
    assert.equal(desk.text(DELTA), text);
  }
  desk.pages.outside(DELTA, NEW + BODY);
  assert.equal(await patched(desk, blocks => ({ do: "words", at: head(blocks), find: "added: 2026-12-28", text: "added: 2026-12-28\nstatus: open" })), null, "any other property can be made");
  await desk.close();
});

test("alone nobody owns a note, so nothing in it is kept from an agent", { tags: ["property.transfer-owner"] }, async () => {
  const desk = await new PropertyDesk().start({ [DELTA]: OWNED + BODY });
  assert.equal(await patched(desk, blocks => ({ do: "words", at: head(blocks), find: "Owner: ada", text: "Owner: bo" })), null);
  assert.deepEqual([handOver, updatePeople, saveHandover].map(operation => desk.orbit.me.may(operation as never).yes), [false, false, false]);
  await desk.close();
});

test("the module itself writes the owner and the lines beside it", { tags: ["property.transfer-owner"] }, async () => {
  const swap = (text: string, was: string, insert: string): NoteChange => { const from = text.indexOf(was); return { from, to: from + was.length, insert }; };
  const bring: Bring = (_, notes) => ({ handOver: { async run(input, turn) {
    await (await notes).write({ file: input.path, undo: "own step", make: ({ text }) => [swap(text, "2026-12-28", "2026-12-29"), swap(text, "Owner: ada", `Owner: ${input.to}`)] }, { operation: handOver, input, turn });
    return { path: input.path, added: null, updated: null, agents: null, types: null, people: { authors: null, owner: input.to, reviewers: null }, unclear: [] };
  } } });
  const desk = await new PropertyDesk(bring, "team").start({ [DELTA]: OWNED + BODY });
  await desk.world.finish(desk.orbit.me.call(handOver, { path: DELTA, to: "bo", from: "ada" }));
  assert.equal(desk.text(DELTA), OWNED.replace("28", "29").replace("ada", "bo") + BODY);
  await desk.close();
});

test("the Personal undo shortcut opens the tidy history, never the record undo operation", { tags: ["property.undo"] }, () => {
  const old = "undo-normalize-document-properties", target = LEGACY_COMMAND_MAP.get(`orbit-personal:${old}`);
  assert.equal(target?.newFullId, `orbit:${openTidy.id}`);
  const command = propertyModule.gives.find(item => item.id === openTidy.id);
  assert.deepEqual(command?.replaces, [`personal/orbit-personal/command/${old}`]);
});

test("what a person agrees to names every tag and property that goes, and the run that is taken back", { tags: ["property.normalize-all"] }, async () => {
  const { desk, keep } = keeping();
  await desk.start();
  await keep("one", tidying("done", [DELTA, BODY]));
  const says = async (call: { dry: true }, removeTags: readonly string[], removeProperties: readonly string[]) =>
    (await desk.world.finish(desk.agent.call(tidyAll, { look: "k3f9", notes: 12, folder: "Projects", removeTags, removeProperties }, call))).plan!.says;
  assert.deepEqual(await says({ dry: true }, [], []), { zh: "整理“Projects”中 12 篇笔记的属性", en: 'Tidy the properties of 12 notes in "Projects"' });
  assert.deepEqual(await says({ dry: true }, ["delta", "river"], ["invoice"]), {
    zh: "整理“Projects”中 12 篇笔记的属性，并去掉标签“delta”“river”和属性“invoice”", en: 'Tidy the properties of 12 notes in "Projects" and remove the tags "delta", "river" and the property "invoice"',
  });
  assert.equal(tidyAll.input.check({ look: "k3f9", notes: 12 }).ok, false, "what goes is said, never left open");
  assert.deepEqual((await desk.world.finish(desk.agent.call(undoTidy, { run: run("one") }, { dry: true }))).plan!.says, { zh: "撤销笔记属性的整理（2026-12-29 10:31 · Projects）", en: "Take back the tidying of 2026-12-29 10:31 · Projects" });
  assert.deepEqual(listChanges.output.fields.choice, tidyAll.input, "the answer of the look is the input of the tidying");
  await desk.close();
});

test("a list of people is changed against the list of the moment, or set if it is still the one that was read", { tags: ["property.change-reviewers", "property.change-authors"] }, () => {
  const takes = (reviewers: object) => updatePeople.input.check({ path: DELTA, reviewers }).ok;
  assert.deepEqual([{ add: ["bo"] }, { remove: ["bo"] }, { add: ["bo"], remove: ["cy"] }, { set: [], was: ["bo"] }].map(takes), [true, true, true, true]);
  assert.deepEqual([{}, { set: [] }, { set: ["bo"], add: ["cy"] }].map(takes), [false, false, false]);
});

const typed = signal<{ readonly path: string }>("host.pageChanged");
let press: () => void;
const keys = contract({ id: "keyboard", name: { en: "Keyboard", zh: "键盘" }, what: { en: "Somebody types.", zh: "有人打字。" } });
const keyboard: Module = { of: keys, load: async () => ({ default: implement(keys, context => { press = () => context.emit(typed, { path: DELTA }); return {}; }) }) };
test("Orbit hears the first words that a person types, before anybody has opened anything of this module, and writes the date without a step in his undo or a line in the log", { tags: ["property.edit-credit"] }, async () => {
  const desk = new PropertyDesk(({ hear, work }, notes) => {
    hear(typed, ({ path }, turn) => work.after(1500, path, async (job: Caller) => { await job.call(creditNote, { path }); }, turn));
    return { creditNote: { async run(input, turn) {
      await (await notes).write({ file: input.path, undo: "none", make: ({ text }) => { const from = text.indexOf("2026-12-28"); return [{ from, to: from + 10, insert: "2026-12-29" }]; } }, { operation: creditNote, input, turn });
      return { path: input.path, added: null, updated: "2026-12-29", agents: null, types: null, people: null, unclear: [] };
    } } };
  }, "solo", new World(), [keyboard]);
  desk.pages.files.set(DELTA, NEW + BODY);
  await desk.open();
  await desk.world.finish(desk.orbit.part(keyboard.of.id).start());
  desk.orbit.me.items(startsWithOrbit, () => {});
  await desk.world.run();
  const pane = desk.pages.open(DELTA), log = () => desk.disk.names("log/").map(name => desk.disk.peek(name)).join("");
  pane.type({ from: pane.text.length, to: pane.text.length, insert: "More.\n" });
  const before = log(), steps = pane.steps;
  press();
  await desk.world.run(desk.world.now + 2000);
  assert.equal(pane.text, NEW.replace("28", "29") + BODY + "More.\n");
  assert.deepEqual([pane.steps, log()], [steps, before]);
  await desk.close();
});
