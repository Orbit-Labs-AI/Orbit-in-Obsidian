import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { conclude, createDecision, decisions, getDecision, updateDecision } from "../../../src/contracts/decision.ts";
import { openBoard } from "../../../src/contracts/board.ts";
import { blanks } from "../../../src/contracts/detail.ts";
import { archiveProject, createProject, deleteProject, projects, setPeople, updateProject, type ProjectKey } from "../../../src/contracts/project.ts";
import { archiveTask, finishTask, submitTask, tasks, updateTask } from "../../../src/contracts/task.ts";
import { fileRegister, type FileRegister } from "../../../src/contracts/document.ts";
import { ProjectNotes } from "../../../src/modules/project/notes.ts";
import { encode } from "../../kernel/store/adapter.ts";
import { World } from "../../kit/world/world.ts";
import { meet, now, open, rows, says, step, viewOf, type Here } from "./fixture.ts";

const TASKS = "task.of-project", DECISIONS = "decision.of-project";
const make = async (at: Here, name = "Spring guide", more: object = {}) => (await at.call(createProject, { name, ...more })).out.project as ProjectKey;
const notesIn = async (at: Here, project: ProjectKey) => {
  let register: FileRegister | undefined;
  at.me.items(fileRegister, ([item]) => { register = item?.code; });
  const list = new ProjectNotes(project, at.orbit.stay(at.me, new AbortController().signal), at.vault.service, () => register);
  list.follow(() => {});
  await at.world.run();
  return list;
};
const day = (at: Here, days: number) => { const one = new Date(at.world.now + days * 86_400_000); return `${one.getFullYear()}-${String(one.getMonth() + 1).padStart(2, "0")}-${String(one.getDate()).padStart(2, "0")}`; };

describe("the page of a project", () => {
  test("one opens it from its task; it says what it is for and how far it is, and what is next stands on top", { tags: ["project.page"] }, async () => {
    const at = await open(), project = await make(at, "Spring guide", { about: "A **pocket guide**" });
    await at.task("Later", { project, status: "backlog" });
    const overdue = day(at, -1), plates = await at.task("Plates", { project, due: day(at, 7) });
    await at.task("Index", { project, prerequisites: [plates] });
    const text = await at.task("Text", { project }), going = await at.task("Photos", { project, status: "in-progress" }), done = await at.task("Title", { project });
    await at.task("Paper", { project, due: overdue });
    await at.task("Elsewhere");
    await at.call(finishTask, { tasks: [done] }, { expect: at.me.get(tasks, done)!.$.revision });
    const agent = at.orbit.as({ person: at.me.me, agent: { id: "alphaino" } }, "agent");
    await at.world.finish(agent.call(submitTask, { tasks: [text] }, { expect: at.me.get(tasks, text)!.$.revision }));

    const task = await at.show(going), [above] = now(task).path;
    assert.deepEqual(above, { title: "Spring guide", item: project });
    const page = await at.show(above!.item!);
    assert.deepEqual([now(page).item.title, now(page).state.words.en, now(page).texts["about"]?.text], ["Spring guide", "Active", "A **pocket guide**"]);
    assert.deepEqual(rows(page, TASKS).map(row => [row.title, row.mark]), [["Photos", "in-progress"], ["Text", "in-review"], ["Paper", "todo"], ["Plates", "todo"], ["Index", "waiting"], ["Later", "backlog"]]);
    assert.equal(says(page, TASKS), "1 of 7 tasks done");
    assert.equal(viewOf(at, page).arranged.value.words.en, "{state}, 1 of 7 tasks done.");
    assert.deepEqual(at.errors, []);
  });

  test("of many tasks the next few stand there, and one press shows all of them on the board, for this project alone", { tags: ["project.page"] }, async () => {
    const at = await open(), project = await make(at);
    for (let n = 0; n < 9; n++) await at.task(`Plate ${n}`, { project });
    const page = await at.show(project), whole = page.wholes[TASKS]!.peek()!;
    assert.equal(rows(page, TASKS).length, 7);
    assert.deepEqual([whole.name.en, whole.act.by.id, whole.act.input], ["All 9 on the board", openBoard.id, { view: { filters: { project: [project] } } }]);
    assert.equal(says(page, TASKS), "0 of 9 tasks done");
  });

  test("after an act on its tasks each module reads them once, however much of the page speaks of them", { tags: ["project.page"] }, async () => {
    const at = await open(), project = await make(at), print = await at.task("Print", { project }), page = await at.show(project);
    await at.call(createDecision, { question: "Which paper?", options: [{ words: "A" }, { words: "B" }], waiting: [print] });
    await at.world.run();
    assert.equal(says(page, DECISIONS), "1 decision to make");
    at.reads.clear();
    await at.task("Bind", { project });
    await at.world.run();
    assert.deepEqual([rows(page, TASKS).length, at.reads.get(tasks.id)], [2, 2]);
  });

  test("the one act is a new task, which is in the project and stands there at once; without a task nothing speaks of tasks", { tags: ["project.page"] }, async () => {
    const at = await open(), project = await make(at), page = await at.show(project), view = viewOf(at, page);
    assert.deepEqual([view.main()?.data.add?.name.en, view.arranged.value.words.en, view.arranged.value.centre, view.arranged.value.add.includes(TASKS)], ["New task", "{state}.", ["about"], false]);
    assert.equal(await at.world.finish(page.add(TASKS, { words: "Draw the map" }, "press")), true);
    await at.world.run();
    const [row] = rows(page, TASKS);
    assert.deepEqual([row?.title, at.me.get(tasks, row!.item!.key as never)?.project], ["Draw the map", project]);
    assert.deepEqual(view.arranged.value.centre, ["about", TASKS]);
    await at.world.finish(at.call(finishTask, { tasks: [row!.key as never] }, { expect: row!.item!.revision }));
    await at.world.run();
    assert.deepEqual([rows(page, TASKS), says(page, TASKS), view.arranged.value.words.en], [[], "its one task done", "{state}, its one task done."]);
  });

  test("archived it takes no change and offers the way back; deleted, one line says what stays, and what comes back is in it again", { tags: ["project.page", "project.end"] }, async () => {
    const at = await open(), project = await make(at), first = await at.task("One", { project });
    await at.task("Below", { parent: first });
    const old = await at.task("Old", { project });
    await at.call(archiveTask, { tasks: [old] }, { expect: at.me.get(tasks, old)!.$.revision });
    const page = await at.show(project), view = viewOf(at, page);
    assert.equal(await at.world.finish(page.take(step(page, "archive"), "press")), true);
    await at.world.run();
    assert.deepEqual([now(page).state.words.en, now(page).next, page.may("name"), page.may("about"), page.may(TASKS), view.main()], ["Archived", "unarchive", false, false, false, undefined]);
    assert.deepEqual([at.told.at(-1)?.says.en, view.part(page.parts.find(part => part.name === "about")!)], ["Archived", undefined]);
    await at.world.finish(page.take(step(page, "unarchive"), "press"));
    await at.world.run();
    assert.deepEqual([now(page).state.words.en, page.may("name")], ["Active", true]);

    await at.world.finish(page.take(step(page, "delete"), "press"));
    await at.world.run();
    assert.equal(at.told.at(-1)?.says.en, "Moved to the trash; 2 tasks keep their project and are in it again when you restore it");
    const gone = page.now.peek()!;
    assert.equal(gone.fate, "deleted");
    if (gone.fate !== "deleted") return;
    await at.world.finish(page.take(gone.steps[0]!, "press"));
    await at.world.run();
    assert.deepEqual([page.now.peek()?.fate, rows(page, TASKS).map(row => row.title).toSorted()], ["here", ["Below", "One"]]);
  });

  test("former names stand in Advanced, and only when there are any", { tags: ["project.page"] }, async () => {
    const at = await open(), project = await make(at, "Guide"), page = await at.show(project), view = viewOf(at, page);
    assert.deepEqual(view.arranged.value.advanced, []);
    await at.world.finish(page.save("name", "Spring guide", page.text("name")!));
    await at.world.run();
    assert.deepEqual([view.arranged.value.advanced, now(page).values["formerNames"]], [["formerNames"], ["Guide"]]);
  });

  test("alone nothing speaks of a lead or of members; in a team an unknown lead is said, and who may not change it is offered nothing", { tags: ["project.page", "project.people"] }, async () => {
    const at = await open(), alone = await at.show(await make(at)), { facts, add, words } = viewOf(at, alone).arranged.value;
    assert.deepEqual([[...facts, ...add].filter(name => name === "lead" || name === "members"), words.en], [[], "{state}."]);

    const world = new World(9), ada = await open({ team: true, world }), bob = await open({ team: true, world, person: "bob" });
    const project = await make(ada);
    await meet(ada, bob);
    const mine = await ada.show(project), his = await bob.show(project);
    assert.deepEqual([viewOf(ada, mine).arranged.value.words.en, now(mine).values["lead"], mine.may("lead"), mine.may("members")], ["{state}, led by {lead}.", "ada", true, true]);
    assert.deepEqual([now(his).steps, his.may("name"), his.may("lead"), his.may("note"), his.may(TASKS)], [[], false, false, false, true]);
    await ada.call(setPeople, { project, set: { lead: null } });
    await meet(ada, bob);
    assert.equal(viewOf(bob, his).arranged.value.words.en, "{state}, {lead}.");
    assert.deepEqual([his.may("name"), his.may("lead")], [true, false]);
  });

  test("what one device wrote about it and the name that another gave it both stay", { tags: ["project.page", "project.fresh-table"] }, async () => {
    const world = new World(4), a = await open({ world }), b = await open({ world }), project = await make(a, "Guide");
    await meet(a, b);
    const here = await a.show(project), there = await b.show(project);
    assert.deepEqual(await world.finish(here.save("about", "For **the field**\n\n- light\n- dry", here.text("about")!)).then(saved => "done" in saved), true);
    assert.deepEqual(await world.finish(there.save("name", "Spring guide", there.text("name")!)).then(saved => "done" in saved), true);
    await meet(a, b);
    for (const page of [here, there]) assert.deepEqual([page.title, page.text("about")?.text, page.rivals.peek()], ["Spring guide", "For **the field**\n\n- light\n- dry", []]);
  });

  test("a project that this device can't read in full is only looked at, and one that isn't here says so", { tags: ["project.page"] }, async () => {
    const at = await open(), project = await make(at), { disk } = at.device;
    assert.equal((await at.show("project:nowhere")).now.peek()?.fate, "unknown");
    const page = await at.show(project);
    await at.call(archiveProject, { project }, { expect: at.me.get(projects, project)!.$.revision });
    const last = disk.names("log").flatMap(name => disk.peek(name)!.trim().split("\n").map(line => JSON.parse(line))).filter(one => one.do?.some((each: { set?: object }) => each.set && "archived" in each.set)).at(-1);
    disk.put(...encode([{ ...last, act: "stranger0001.1", n: last.n + 1, do: [{ ...last.do[0], seen: [last.act], set: { archived: "perhaps" } }] }], "log/import/stranger0001-1-1") as [string, string]);
    await at.world.run();
    const now = page.now.peek();
    assert.deepEqual([now?.fate, page.may("name"), page.may(TASKS), viewOf(at, page).main()], ["damaged", false, false, undefined]);
  });
});

describe("the notes of a project", () => {
  const many = Object.fromEntries(Array.from({ length: 24 }, (_, n) => [`Guides/Harbour/N${String(n).padStart(2, "0")}.md`, 1_000 + n]));

  test("they are those in its folders and those it names, the latest first, and none is opened for it", { tags: ["project.page", "project.of-file"] }, async () => {
    const at = await open({ notes: { ...many, "Guides/Harbour/Maps/Bay.md": 9_000, "Guides/Harbour/plan.png": 9_500, "Loose/Letter.md": 8_000, "Loose/Other.md": 8_500 } });
    const project = await make(at), maps = await make(at, "Maps");
    await at.folders(project, "Guides/Harbour");
    await at.folders(maps, "guides/harbour/maps");
    const page = await at.show(project);
    assert.deepEqual([says(page, "notes"), page.counts["notes"]!.peek()], ["24 notes", 24]);
    await at.world.finish(page.make("files", "Loose/Letter.md", "press"));
    await at.world.run();
    assert.deepEqual([says(page, "notes"), page.counts["notes"]!.peek()], ["25 notes", 25]);
    const list = await notesIn(at, project);
    assert.deepEqual(list.all.slice(0, 3).map(one => one.path), ["Loose/Letter.md", "Guides/Harbour/N23.md", "Guides/Harbour/N22.md"]);
    at.vault.create("Guides/Harbour/New.md", "", { is: "typed" }, 99_000);
    at.vault.remove("Guides/Harbour/N00.md");
    await at.world.run();
    assert.deepEqual([says(page, "notes"), list.all[0]?.path, list.all.some(one => one.path.endsWith("N00.md"))], ["25 notes", "Guides/Harbour/New.md", false]);
    at.vault.moveFolder("Guides/Harbour/Maps", "Maps");
    at.vault.rename("Guides/Harbour/N23.md", "Loose/N23.md");
    await at.world.run();
    assert.deepEqual([says(page, "notes"), at.vault.counts.reads], ["24 notes", 0]);
  });

  test("two thousand notes are read once from the list of files; one that changes doesn't walk the list again", { tags: ["project.page"] }, async () => {
    const at = await open({ notes: Object.fromEntries(Array.from({ length: 2_000 }, (_, n) => [`Guides/N${n}.md`, n])) }), project = await make(at), { all } = at.vault.service;
    await at.folders(project, "Guides");
    let walks = 0;
    Object.assign(at.vault.service, { all: () => { walks++; return all(); } });
    const list = await notesIn(at, project), before = walks;
    at.vault.edit("Guides/N7.md", "new", { is: "typed" }, 9_999);
    await at.world.run();
    assert.deepEqual([list.all.length, list.all[0]?.path, before, walks, at.vault.counts.reads], [2_000, "Guides/N7.md", 1, 1, 0]);
  });

  test("archived it keeps its notes in sight, until another project has taken the folder", { tags: ["project.page", "project.end"] }, async () => {
    const at = await open({ notes: { "Guides/": 0, "Guides/One.md": 1, "Guides/Two.md": 2 } }), project = await make(at);
    await at.folders(project, "Guides");
    const page = await at.show(project);
    await at.call(archiveProject, { project }, { expect: at.me.get(projects, project)!.$.revision });
    await at.world.run();
    assert.deepEqual([says(page, "notes"), page.counts["notes"]!.peek()], ["2 notes", 2]);
    const next = await make(at, "Next");
    await at.folders(next, "guides");
    assert.deepEqual([says(page, "notes") ?? null, now(page).lines, says(await at.show(next), "notes")], [null, [], "2 notes"]);
  });

  test("a folder that isn't on this device is named, never taken for an empty project", { tags: ["project.page"] }, async () => {
    const at = await open({ notes: { "Guides/": 0 } }), project = await make(at);
    await at.folders(project, "Guides", "Guides/Harbour");
    const page = await at.show(project), [line] = now(page).lines;
    assert.deepEqual([line?.words.en, line?.with, line?.mends?.field, line?.mends?.name.en], ["The folder “{folder}” isn’t on this device.", { folder: "Guides/Harbour" }, "folders", "Choose another"]);
    at.vault.seedFolder("Guides/Harbour");
    at.vault.create("Guides/Harbour/Tides.md", "");
    await at.world.run();
    assert.deepEqual([now(page).lines, says(page, "notes")], [[], "1 note"]);
  });
});

test("the decisions its tasks wait for or relate to stand there, those to decide first", { tags: ["project.page"] }, async () => {
  const at = await open(), project = await make(at), print = await at.task("Print", { project });
  const ask = async (question: string, more: object = {}) => (await at.call(createDecision, { question, options: [{ words: "A" }, { words: "B" }], ...more })).out.decisions[0]!;
  const made = await ask("Which paper?"), size = await ask("How large?", { closes: day(at, 9) }), soon = await ask("Which names?", { closes: day(at, 2) });
  await ask("Not here");
  await at.call(updateTask, { tasks: [print], set: { prerequisites: { add: [made, size] } } });
  await at.call(updateDecision, { decision: soon, set: { related: { add: [print] } } }, { expect: at.me.get(decisions, soon)!.$.revision });
  const seen = (await at.call(getDecision, { decision: made })).out;
  await at.call(conclude, { decision: made, wording: seen.wording, review: seen.revision, outcome: [seen.options[1]!.id] }, { expect: seen.revision });
  const page = await at.show(project);
  assert.deepEqual(rows(page, DECISIONS).map(row => row.title), ["Which names?", "How large?", "Which paper?"]);
  assert.equal(says(page, DECISIONS), "2 decisions to make, 1 made");
});

describe("a new project", () => {
  test("begins on the empty page, which keeps what was typed and offers it by its name", { tags: ["project.page", "detail.new"] }, async () => {
    const at = await open();
    await at.world.finish(at.desk.openNew(createProject.id, {}));
    at.blank().change("name", "Harbour guide");
    at.blank().change("about", "Where to **land**");
    await at.world.run();
    await at.world.finish(at.desk.closed(at.blank()));
    await at.world.run();
    assert.deepEqual(at.desk.waiting.peek().map(one => one.title), ["Harbour guide"]);
    const [kept] = [...at.me.all(blanks)];
    await at.world.finish(at.desk.resume(kept!.key));
    const project = await at.world.finish(at.desk.create(at.blank(), "press"));
    await at.world.run();
    assert.deepEqual([at.desk.top?.key, at.me.get(projects, project as ProjectKey)?.name], [project, "Harbour guide"]);
    assert.equal((at.desk.top as Awaited<ReturnType<Here["show"]>>).text("about")?.text, "Where to **land**");
  });

  test("a name that another project had before is said with that project, and the person may take it all the same", { tags: ["project.page", "project.record"] }, async () => {
    const at = await open(), project = await make(at, "Guide");
    await at.call(updateProject, { project, set: { name: "Spring guide" } }, { expect: at.me.get(projects, project)!.$.revision });
    await at.world.finish(at.desk.openNew(createProject.id, { name: "guide" }));
    const blank = at.blank();
    assert.equal(await at.world.finish(at.desk.create(blank, "press")), null);
    assert.deepEqual([blank.trouble.peek()?.en, blank.overrules.peek()?.en], ["“Spring guide” had this name before.", "Create it all the same"]);
    const made = await at.world.finish(at.desk.create(blank, "press", true));
    assert.equal(at.me.get(projects, made as ProjectKey)?.name, "guide");
  });

  test("a project in the trash is no longer in the way of its tasks", { tags: ["project.end"] }, async () => {
    const at = await open(), project = await make(at), key = await at.task("One", { project });
    await at.call(archiveProject, { project }, { expect: at.me.get(projects, project)!.$.revision });
    await at.call(deleteProject, { project }, { expect: at.me.get(projects, project)!.$.revision });
    assert.deepEqual(now(await at.show(key)).path, []);
  });
});
