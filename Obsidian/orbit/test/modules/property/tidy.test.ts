import assert from "node:assert/strict";
import test from "node:test";
import type { Refusal } from "../../../src/kernel/index.ts";
import { continueTidy, getRun, listChanges, listRuns, tidyAll, tidyNote, undoTidy } from "../../../src/contracts/property.ts";
import { World } from "../../kit/world/world.ts";
import { codeOf, settings, TidyDesk } from "./tidying.ts";

const DELTA = "Projects/Delta.md", COAST = "Projects/Coast.md", SEA = "Notes/Sea.md";
const old = (body: string, more = "") => `---\ncreated: 2026-12-28\n${more}---\n${body}`, tidied = (body: string, more = "") => `---\nadded: 2026-12-28\nupdated: 2026-12-28\n${more}---\n${body}`;
const NOTES = { [DELTA]: old("# Delta\n"), [COAST]: old("# Coast\n"), [SEA]: old("# Sea\n") }, TIDIED = { [DELTA]: tidied("# Delta\n"), [COAST]: tidied("# Coast\n"), [SEA]: tidied("# Sea\n") };
const textsOf = (desk: TidyDesk) => Object.fromEntries(desk.pages.files);

test("a look reads and writes nothing; the tidying does what it showed, and taking it back restores every byte, also of a note with CRLF and a byte order mark", { tags: ["property.normalize-all", "property.undo"] }, async () => {
  const before = { ...NOTES, [COAST]: "\uFEFF" + old("# Coast\r\n\nTwo  spaces and a tab\t\n", "# mine\nproject: Estuary # where\n").replace(/(?<!\r)\n/g, "\r\n"), "Templates/Meeting.md": old("# Meeting\n"), "Plain.md": "# No properties\n" };
  const desk = await new TidyDesk().start(before);
  const look = await desk.look();
  assert.deepEqual(textsOf(desk), before);
  assert.deepEqual([look.notes, look.choice.notes, look.rows.map(({ path }) => path)], [4, 3, [SEA, COAST, DELTA]]);
  const out = await desk.done(desk.orbit.me.call(tidyAll, look.choice));
  assert.deepEqual([out.state, out.notes, out.left], ["done", 3, 0]);
  assert.match(out.name, /^2026-12-\d\d \d\d:\d\d$/);
  assert.equal(desk.text(DELTA), TIDIED[DELTA]);
  assert.match(desk.text(COAST), /^\uFEFF---\r\nadded: 2026-12-28\r\n/);
  assert.ok(desk.text(COAST).includes("# mine") && desk.text(COAST).endsWith("# Coast\r\n\r\nTwo  spaces and a tab\t\r\n"));
  assert.equal(desk.text("Templates/Meeting.md"), before["Templates/Meeting.md"]);
  assert.deepEqual((await desk.done(desk.orbit.me.call(listRuns, {}))).runs.map(({ run, state }) => [run, state]), [[out.run, "done"]]);
  assert.equal((await desk.done(desk.orbit.me.call(undoTidy, { run: out.run }))).state, "undone");
  assert.deepEqual(textsOf(desk), before);
  await desk.close();
});

test("one look is one run: asked again it is answered, with another choice, another setting or after it was taken back it is refused", { tags: ["property.normalize-all"] }, async () => {
  const desk = await new TidyDesk().start(NOTES), { choice } = await desk.look(), call = (input: object) => codeOf(desk, desk.orbit.me.call(tidyAll, { ...choice, ...input }));
  for (const other of [{ notes: 2 }, { removeTags: ["sea"] }, { removeProperties: ["project"] }, { folder: "Projects" }, { look: "another" }]) assert.equal(await call(other), "look-again", JSON.stringify(other));
  settings.scheme = "none";
  assert.equal(await call({}), "look-again");
  settings.scheme = "four";
  assert.deepEqual(textsOf(desk), NOTES);
  const out = await desk.done(desk.orbit.me.call(tidyAll, choice));
  assert.deepEqual(textsOf(desk), TIDIED);
  assert.deepEqual(await desk.done(desk.orbit.me.call(tidyAll, choice)), out);
  assert.equal(await call({ removeTags: ["sea"] }), "look-again", "a run doesn't answer for another choice");
  await desk.done(desk.orbit.me.call(undoTidy, { run: out.run }));
  assert.equal(await call({}), "look-again");
  assert.deepEqual(textsOf(desk), NOTES);
  await desk.close();
});

test("a note that no longer reads as it was looked at is left and named: edited, being typed in, gone or renamed; the others are tidied", { tags: ["property.normalize-all"] }, async () => {
  const GONE = "Notes/Gone.md", NAMED = "Notes/Old name.md", desk = await new TidyDesk().start({ ...NOTES, [GONE]: old("# Gone\n"), [NAMED]: old("# Name\n") }), { choice } = await desk.look();
  desk.pages.outside(COAST, NOTES[COAST] + "Two metres a year.\n");
  const pane = desk.pages.open(SEA);
  pane.type({ from: pane.text.length, to: pane.text.length, insert: "Not saved yet.\n" });
  desk.pages.files.set("Notes/New name.md", desk.text(NAMED));
  for (const path of [GONE, NAMED]) desk.pages.files.delete(path);
  const out = await desk.done(desk.orbit.me.call(tidyAll, choice));
  assert.deepEqual(out.rows, [{ path: GONE, why: "gone" }, { path: NAMED, why: "gone" }, { path: SEA, why: "changed" }, { path: COAST, why: "changed" }]);
  assert.deepEqual(textsOf(desk), { [DELTA]: TIDIED[DELTA], [COAST]: NOTES[COAST] + "Two metres a year.\n", [SEA]: NOTES[SEA], "Notes/New name.md": old("# Name\n") });
  assert.equal(pane.text, NOTES[SEA] + "Not saved yet.\n");
  assert.deepEqual(await desk.done(desk.orbit.me.call(getRun, { run: out.run })), out);
  await desk.close();
});

for (const how of ["killed", "power"] as const) test(`wherever the app ends (${how}), every note is on one of its two sides; the next start finishes the run, and it can be taken back`, { tags: ["property.normalize-all", "property.undo"] }, async () => {
  const many = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`Notes/${i}.md`, old(`# Note ${i}\n`)])), after = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`Notes/${i}.md`, tidied(`# Note ${i}\n`)]));
  let ends = 0;
  for (const what of ["tidy", "undo"] as const) for (const kind of ["note", "store"] as const) for (let nth = 0; nth < 40; nth++) {
    const desk = await new TidyDesk("solo", new World(nth + 1)).start(many), { choice } = await desk.look();
    const run = what === "undo" ? (await desk.done(desk.orbit.me.call(tidyAll, choice))).run : null;
    let left = nth, isCut = false;
    if (kind === "store") desk.fuse.left = nth;
    else desk.pages.meanwhile = moment => { if (moment === "replaced" && left-- === 0) { isCut = true; desk.cut(how); throw new Error("the app is gone"); } };
    let isDone = false;
    const call = run ? desk.orbit.me.call(undoTidy, { run }) : desk.orbit.me.call(tidyAll, choice);
    call.then(() => { isDone = true; }, () => {});
    await desk.world.run(desk.world.now + 60_000);
    if (kind === "store") isCut = desk.fuse.dead;
    if (!isCut) { assert.equal(isDone, true); desk.fuse.left = Infinity; await desk.close(); break; }
    ends += 1;
    await desk.die(how);
    const [goal, other] = what === "tidy" ? [after, many] : [many, after];
    for (const [path, text] of desk.pages.files) assert.ok(text === goal[path] || text === other[path], `${path} is on neither side`);
    await desk.start();
    await desk.world.run();
    const [last] = desk.all(), isKept = last !== undefined && (what === "tidy" || last.state !== "done");
    assert.deepEqual([textsOf(desk), last?.state], isKept ? [goal, what === "tidy" ? "done" : "undone"] : [other, last?.state], `${what}, ${kind} ${nth}`);
    if (last) await desk.done(desk.orbit.me.call(undoTidy, { run: last.key }));
    assert.deepEqual(textsOf(desk), many, `${what}, ${kind} ${nth}: taken back`);
    await desk.close();
  }
  assert.ok(ends > 20, `only ${ends} ends were tried`);
});

test("a run that a person stops waits for him: it doesn't go on at the next start, goes on when he says so, and can be taken back as it is", { tags: ["property.normalize-all", "property.undo"] }, async () => {
  for (const next of ["go on", "take back"] as const) {
    const desk = await new TidyDesk().start(NOTES), { choice } = await desk.look(), call = desk.orbit.me.call(tidyAll, choice);
    let seen = 0;
    desk.pages.meanwhile = moment => { if (moment === "replaced" && ++seen === 2) call.cancel(); };
    assert.notEqual(await codeOf(desk, call), null);
    desk.pages.meanwhile = () => {};
    const [run] = desk.all(), half = textsOf(desk);
    assert.deepEqual([run!.state, run!.stopped], ["writing", true]);
    assert.ok(Object.entries(half).some(([path, text]) => text === TIDIED[path as keyof typeof TIDIED]) && Object.entries(half).some(([path, text]) => text === NOTES[path as keyof typeof NOTES]));
    await desk.die("killed");
    await desk.start();
    await desk.world.run();
    assert.deepEqual(textsOf(desk), half);
    if (next === "go on") assert.equal((await desk.done(desk.orbit.me.call(continueTidy, { run: run!.key }))).state, "done");
    if (next === "go on") assert.deepEqual(textsOf(desk), TIDIED);
    assert.equal((await desk.done(desk.orbit.me.call(undoTidy, { run: run!.key }))).left, 0);
    assert.deepEqual(textsOf(desk), NOTES);
    await desk.close();
  }
});

test("taking back twice does nothing the second time, also when the same notes were tidied again meanwhile; what was left then is tried again", { tags: ["property.undo"] }, async () => {
  const desk = await new TidyDesk().start(NOTES), first = await desk.tidy(), undo = () => desk.done(desk.orbit.me.call(undoTidy, { run: first.run }));
  desk.pages.outside(COAST, TIDIED[COAST] + "Two metres a year.\n");
  assert.deepEqual((await undo()).rows, [{ path: COAST, why: "changed" }]);
  assert.deepEqual(textsOf(desk), { ...NOTES, [COAST]: TIDIED[COAST] + "Two metres a year.\n" });
  const second = await desk.tidy();
  assert.equal(second.notes, 2);
  desk.pages.outside(COAST, TIDIED[COAST]);
  assert.equal((await undo()).left, 0);
  assert.deepEqual(textsOf(desk), { ...TIDIED, [COAST]: NOTES[COAST] }, "what the second run wrote is its own");
  await undo();
  assert.deepEqual(textsOf(desk), { ...TIDIED, [COAST]: NOTES[COAST] });
  await desk.close();
});

test("a note belongs to the newest run that tidied it: taking back an older one that had stopped, or whose change was undone by hand, leaves it", { tags: ["property.undo"] }, async () => {
  const desk = await new TidyDesk().start(NOTES), { choice } = await desk.look(), call = desk.orbit.me.call(tidyAll, choice);
  desk.pages.meanwhile = moment => { if (moment === "replaced") call.cancel(); };
  await codeOf(desk, call);
  desk.pages.meanwhile = () => {};
  const [older] = desk.all(), done = Object.keys(NOTES).filter(path => desk.text(path) === TIDIED[path as keyof typeof TIDIED]);
  assert.equal(done.length, 1);
  const newer = await desk.tidy();
  assert.equal(newer.notes, 2);
  await desk.done(desk.orbit.me.call(undoTidy, { run: older!.key }));
  assert.deepEqual(textsOf(desk), { ...TIDIED, [done[0]!]: NOTES[done[0] as keyof typeof NOTES] });
  await desk.done(desk.orbit.me.call(undoTidy, { run: newer.run }));
  assert.deepEqual(textsOf(desk), NOTES);
  await desk.close();
});

test("taking back an older run twice never restores a tag after a newer run wrote the same head over a different edit", { tags: ["property.undo"] }, async () => {
  const desk = await new TidyDesk().start({ [SEA]: old("Sea", "tags: [draft]\n") });
  const first = await desk.tidy({ removeTags: ["draft"] }), edited = "---\nupdated: 2026-12-28\nadded: 2026-12-28\n---\nSea";
  assert.equal(desk.text(SEA), tidied("Sea"));
  desk.pages.outside(SEA, edited);
  const next = await desk.tidy();
  assert.equal(next.notes, 1);
  for (let i = 0; i < 2; i++) {
    const out = await desk.done(desk.orbit.me.call(undoTidy, { run: first.run }));
    assert.equal(desk.text(SEA), tidied("Sea"));
    assert.deepEqual(out.rows, [{ path: SEA, why: "newer" }]);
  }
  await desk.done(desk.orbit.me.call(undoTidy, { run: next.run }));
  assert.equal(desk.text(SEA), edited);
  await desk.close();
});

test("taking back the latest edit releases the earlier step on the same note", { tags: ["property.undo"] }, async () => {
  const original = old("Sea", "project: Delta\n"), desk = await new TidyDesk().start({ [SEA]: original });
  const first = await desk.tidy(), after = desk.text(SEA), next = await desk.tidy({ removeProperties: ["project"] });
  assert.notEqual(desk.text(SEA), after);
  await desk.done(desk.orbit.me.call(undoTidy, { run: next.run }));
  assert.equal(desk.text(SEA), after);
  await desk.done(desk.orbit.me.call(undoTidy, { run: first.run }));
  assert.equal(desk.text(SEA), original);
  await desk.close();
});

test("a refused single note cannot prevent an earlier paused run from finishing", { tags: ["property.normalize-note", "property.normalize-all"] }, async () => {
  const desk = await new TidyDesk().start(NOTES), { choice } = await desk.look(), call = desk.orbit.me.call(tidyAll, choice);
  desk.pages.meanwhile = moment => { if (moment === "replaced") call.cancel(); };
  await codeOf(desk, call);
  desk.pages.meanwhile = () => {};
  const [older] = desk.all(), path = Object.keys(NOTES).find(path => desk.text(path) === NOTES[path as keyof typeof NOTES])!;
  desk.closed.add(path);
  assert.notEqual(await codeOf(desk, desk.agent.call(tidyNote, { path }, { key: "refused" })), null);
  assert.equal(desk.all().length, 2);
  const continued = await desk.done(desk.orbit.me.call(continueTidy, { run: older!.key }));
  assert.equal(continued.left, 0);
  assert.deepEqual(textsOf(desk), TIDIED);
  await desk.close();
});

test("a cancelled single note waits to be continued instead of claiming it was tidied", { tags: ["property.normalize-note"] }, async () => {
  const desk = await new TidyDesk().start(NOTES), call = desk.orbit.me.call(tidyNote, { path: SEA });
  desk.pages.meanwhile = moment => { if (moment === "decided") call.cancel(); };
  assert.notEqual(await codeOf(desk, call), null);
  desk.pages.meanwhile = () => {};
  const [run] = desk.all();
  assert.equal(desk.text(SEA), NOTES[SEA]);
  assert.deepEqual([run!.state, run!.stopped], ["writing", true]);
  await desk.done(desk.orbit.me.call(continueTidy, { run: run!.key }));
  assert.equal(desk.text(SEA), TIDIED[SEA]);
  await desk.close();
});

test("a tidied note is found again under another name or in another folder, but not if it stands there twice", { tags: ["property.undo"] }, async () => {
  const desk = await new TidyDesk().start(NOTES), { run } = await desk.tidy(), files = desk.pages.files;
  files.set("Archive/The coast.md", files.get(COAST)!);
  files.delete(COAST);
  for (const copy of ["Notes/One.md", "Notes/Two.md"]) files.set(copy, files.get(SEA)!);
  files.delete(SEA);
  assert.deepEqual((await desk.done(desk.orbit.me.call(undoTidy, { run }))).rows, [{ path: SEA, why: "gone" }]);
  assert.deepEqual(textsOf(desk), { [DELTA]: NOTES[DELTA], "Archive/The coast.md": NOTES[COAST], "Notes/One.md": TIDIED[SEA], "Notes/Two.md": TIDIED[SEA] });
  await desk.close();
});

test("two tidyings never run side by side, and the one that is refused leaves no record", { tags: ["property.normalize-all"] }, async () => {
  const desk = await new TidyDesk().start(NOTES), all = await desk.look(), some = await desk.look({ folder: "Projects" });
  const codes = [codeOf(desk, desk.orbit.me.call(tidyAll, all.choice)), codeOf(desk, desk.orbit.me.call(tidyAll, some.choice))];
  assert.deepEqual((await Promise.all(codes)).sort(), [null, "running"].sort());
  assert.equal(desk.all().length, 1);
  await desk.close();
});

test("an agent tidies at once, without a question, and a note that he may not edit is left and named; so is a file that another program holds", { tags: ["property.normalize-all"] }, async () => {
  const desk = await new TidyDesk().start(NOTES), { choice } = await desk.done(desk.agent.call(listChanges, {}));
  desk.closed.add(COAST);
  desk.pages.meanwhile = (moment, path) => { if (moment === "decided" && path === SEA) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }); };
  const out = await desk.done(desk.agent.call(tidyAll, choice, { key: "tidy" }));
  desk.pages.meanwhile = () => {};
  assert.deepEqual(out.rows, [{ path: SEA, why: "locked" }, { path: COAST, why: "right" }]);
  assert.deepEqual(textsOf(desk), { ...NOTES, [DELTA]: TIDIED[DELTA] });
  await desk.close();
});

test("a maintainer can tidy team notes; losing that role blocks continuation but not undo", { tags: ["property.normalize-all", "property.undo"] }, async () => {
  const desk = await new TidyDesk("team").start(NOTES);
  desk.orbit.setRole("maintainer");
  const { choice } = await desk.look(), call = desk.orbit.me.call(tidyAll, choice);
  desk.pages.meanwhile = moment => { if (moment === "replaced") call.cancel(); };
  assert.notEqual(await codeOf(desk, call), null);
  desk.pages.meanwhile = () => {};
  const [run] = desk.all(), half = textsOf(desk);
  assert.notDeepEqual(half, NOTES);
  assert.equal(run!.state, "writing");
  desk.orbit.setRole(null);
  assert.equal(await codeOf(desk, desk.orbit.me.call(continueTidy, { run: run!.key })), "not-yours");
  assert.deepEqual(textsOf(desk), half);
  await desk.done(desk.orbit.me.call(undoTidy, { run: run!.key }));
  assert.deepEqual(textsOf(desk), NOTES);
  await desk.close();
});

test("in a team nobody tidies all notes before rights are known, and one note is open to whoever may edit it", { tags: ["property.normalize-all", "property.normalize-note"] }, async () => {
  const desk = await new TidyDesk("team").start(NOTES), { choice } = await desk.look();
  assert.equal(await codeOf(desk, desk.orbit.me.call(tidyAll, choice)), "not-yours");
  await desk.done(desk.orbit.me.call(tidyNote, { path: DELTA }));
  assert.deepEqual(textsOf(desk), { ...NOTES, [DELTA]: TIDIED[DELTA] });
  await desk.close();
});

test("one note is tidied as it reads now, with what is being typed; a dry run writes nothing, and every refusal leaves it as it is", { tags: ["property.normalize-note", "property.undo"] }, async () => {
  const ODD = "Notes/Odd.md", texts = { ...NOTES, [ODD]: "---\ncreated: 2026-12-28\ncreated: 2026-12-27\n---\n# Odd\n", "Templates/Meeting.md": old("# Meeting\n"), "Empty.md": "---\ntags: []\n---\n" }, desk = await new TidyDesk().start(texts);
  const tidyOne = (path: string, more: object = {}) => desk.orbit.me.call(tidyNote, { path, ...more });
  const dry = await desk.done(tidyOne(DELTA, { dryRun: true }));
  assert.deepEqual([dry.run, dry.changes.map(({ what, name, to }) => [what, name, to])], [undefined, [["renamed", "created", "added"], ["filled", "updated", undefined]]]);
  assert.deepEqual([(await desk.done(tidyOne(ODD, { dryRun: true }))).refused, await codeOf(desk, tidyOne(ODD)), await codeOf(desk, tidyOne("Templates/Meeting.md")), await codeOf(desk, tidyOne("Notes/None.md"))], ["duplicate", "unclear", "left", "no-note"]);
  const why = await desk.world.finish(tidyOne(ODD).then(() => null, (error: unknown) => error)) as Refusal;
  assert.deepEqual([(why.detail as { stands: object }).stands, why.says.en, why.says.zh], [{ path: ODD, line: 3 }, `"${ODD}" stays as it is: Line 3 repeats the property "created"; each property name can appear only once.`, `“${ODD}”保持原样：第 3 行的属性“created”重复出现，每个属性名只能出现一次。`]);
  assert.deepEqual([textsOf(desk), desk.all().length], [texts, 0]);
  const pane = desk.pages.open(DELTA);
  pane.type({ from: pane.text.length, to: pane.text.length, insert: "Typed.\n" });
  const { run } = await desk.done(tidyOne(DELTA));
  assert.equal(pane.text, TIDIED[DELTA] + "Typed.\n");
  assert.match(desk.run(run!)!.name, /^2026-12-\d\d \d\d:\d\d · Projects\/Delta\.md$/);
  await desk.done(desk.orbit.me.call(undoTidy, { run: run! }));
  assert.equal(pane.text, NOTES[DELTA] + "Typed.\n");
  assert.equal((await desk.done(tidyOne(DELTA))).changes.length, 2);
  assert.deepEqual([(await desk.done(tidyOne(DELTA))).run, desk.all().length], [undefined, 2], "a note that is in order leaves no run");
  await desk.close();
});

test("Orbit goes on by itself only once: if the app ends again meanwhile, the run waits, and the older runs keep nothing that belongs to it", { tags: ["property.normalize-all", "property.undo"] }, async () => {
  const desk = await new TidyDesk().start(NOTES), { choice } = await desk.look(), cutAt = (nth: number) => { let left = nth; desk.pages.meanwhile = moment => { if (moment === "replaced" && left-- === 0) { desk.cut("power"); throw new Error("the app is gone"); } }; };
  cutAt(0);
  desk.orbit.me.call(tidyAll, choice).then(() => {}, () => {});
  await desk.world.run(desk.world.now + 60_000);
  await desk.die("power");
  cutAt(0);
  await desk.start();
  await desk.world.run(desk.world.now + 60_000);
  await desk.die("power");
  const half = textsOf(desk);
  assert.equal(Object.entries(half).filter(([path, text]) => text === TIDIED[path as keyof typeof TIDIED]).length, 2);
  await desk.start();
  await desk.world.run();
  const [run] = desk.all();
  assert.deepEqual([textsOf(desk), run!.state, run!.stopped], [half, "writing", true]);
  await desk.done(desk.orbit.me.call(continueTidy, { run: run!.key }));
  assert.deepEqual(textsOf(desk), TIDIED);
  await desk.close();
});

test("a moved note is not taken back in a template folder; it can be taken back once outside", { tags: ["property.undo"] }, async () => {
  const desk = await new TidyDesk().start({ [SEA]: NOTES[SEA] }), { run } = await desk.tidy(), files = desk.pages.files;
  files.delete(SEA);
  files.set("Templates/Index.md", TIDIED[SEA]);
  assert.deepEqual((await desk.done(desk.orbit.me.call(undoTidy, { run }))).rows, [{ path: SEA, why: "alone" }]);
  assert.equal(desk.text("Templates/Index.md"), TIDIED[SEA]);
  files.delete("Templates/Index.md");
  files.set("Index.md", TIDIED[SEA]);
  assert.equal((await desk.done(desk.orbit.me.call(undoTidy, { run }))).left, 0);
  assert.equal(desk.text("Index.md"), NOTES[SEA]);
  await desk.close();
});

for (const scheme of ["none", "four"] as const) test(`a run leaves unwritten notes alone when the scheme changes from seven to ${scheme}; taking back still works`, { tags: ["property.normalize-all", "property.undo"] }, async () => {
  const desk = await new TidyDesk().start(NOTES);
  settings.scheme = "seven";
  const { choice } = await desk.look(), call = desk.orbit.me.call(tidyAll, choice);
  desk.pages.meanwhile = moment => { if (moment === "replaced") call.cancel(); };
  await codeOf(desk, call);
  desk.pages.meanwhile = () => {};
  const [run] = desk.all(), half = textsOf(desk);
  settings.scheme = scheme;
  const out = await desk.done(desk.orbit.me.call(continueTidy, { run: run!.key }));
  assert.deepEqual([out.state, out.rows.map(({ why }) => why), textsOf(desk)], ["done", ["alone", "alone"], half]);
  await desk.done(desk.orbit.me.call(undoTidy, { run: run!.key }));
  assert.deepEqual(textsOf(desk), NOTES);
  await desk.close();
});

test("a head with line ends of both kinds is told apart from the note that it was: taking back never writes other words", { tags: ["property.undo"] }, async () => {
  const mixed = "---\r\ncreated: 2026-12-28\nproject: Estuary\r\n---\n# Mixed\r\nTwo\n", desk = await new TidyDesk().start({ [DELTA]: mixed }), { run } = await desk.tidy();
  await desk.done(desk.orbit.me.call(undoTidy, { run }));
  assert.equal(desk.text(DELTA).replaceAll("\r", ""), mixed.replaceAll("\r", ""));
  assert.equal(desk.text(DELTA).split("# Mixed")[1], mixed.split("# Mixed")[1]);
  await desk.close();
});
