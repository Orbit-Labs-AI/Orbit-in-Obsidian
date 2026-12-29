import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { boardModule, copyViewLink, createView, listBoard, listViews } from "../../../src/contracts/board.ts";
import { dated } from "../../../src/contracts/calendar.ts";
import { copyLink, detailModule, listChanges } from "../../../src/contracts/detail.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { progress, waiting } from "../../../src/contracts/inbox.ts";
import { counted } from "../../../src/contracts/metrics.ts";
import { createProject, getDestination, getHome, getProject, listProjects, listSuggestions, makeProject, openProject, projectModule } from "../../../src/contracts/project.ts";
import { reference } from "../../../src/contracts/reference.ts";
import { clipboard } from "../../../src/contracts/services.ts";
import {
  createTask, deletedPlaces, deleteTask, finishTask, getDescription, getTask, listDeleted, listTasks, moveTask,
  skipTask, splitTask, taskModule, tasks, updateTask, type TaskKey,
} from "../../../src/contracts/task.ts";
import { writePage } from "../../../src/contracts/task-notes.ts";
import { agentEntry, contract, implement, offer, Refusal, updateSettings, type AgentEntry, type Day, type Module } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { path as readablePath } from "../../../src/modules/task/readable.ts";
import { rankAfter } from "../../../src/shared/rank.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { Desk } from "../docmodel/desk.ts";
import { MemoryPages } from "../docmodel/pages.ts";
import { Device as TeamDevice, taskModules } from "./fixture.ts";

const CANARY = "CANARY_PRIVATE_OUTWARD_9917";

test("outward-path privacy audit covers every read/reach way out of task, project, board, and detail", { tags: ["task.query", "task.readable-copy", "detail.link", "board.list"] }, async t => {
  const world = new World(71), hub = new Hub(world);
  const copied: string[] = [];
  const entries = new Map<string, AgentEntry>();
  const entryContract = contract({ id: "agent", name: { en: "Audit", zh: "审计" }, uses: [agentEntry] });
  const baseMods: readonly Module[] = modules.filter(m => ["access", "anchor", "guard", "project", "editor", "detail", "task", "board"].includes(m.of.id));
  const makeDevice = (person: string) => {
    const pages = new MemoryPages();
    const auditAgentMod: Module = { of: entryContract, load: async () => ({ default: implement(entryContract, ctx => { entries.set(person, ctx.use(agentEntry)); return {}; }) }) };
    const dev = new class extends Desk {
      constructor() { super(world, pages, true, [...baseMods, auditAgentMod]); }
      override setup() {
        const base = super.setup();
        return {
          ...base,
          workspace: { kind: "team" as const, name: "Audit team" },
          services: [...base.services ?? [], offer(clipboard, { async write(data) { copied.push(data.text); } })],
        };
      }
      override host() { return { ...super.host(), privacy: { tell() {} } }; }
    }();
    (dev as unknown as { person: string }).person = person;
    return dev;
  };

  const aliceDev = makeDevice("ada"), bobDev = makeDevice("bob");
  aliceDev.pages.files.set("Notes/Shared.md", "# Shared note\n");
  aliceDev.pages.files.set("Private/Secret.md", "# Secret note\n");
  const alice = await aliceDev.open(), bob = await bobDev.open();
  t.after(async () => { await aliceDev.close(); await bobDev.close(); });
  for (const orbit of [alice, bob]) {
    for (const id of ["guard", "document", "docmodel", "project", "detail", "task", "board", "agent"]) {
      await world.finish(orbit.part(id).start());
    }
  }
  alice.setRole("maintainer");
  await world.finish(alice.me.call(updateSettings, { for: "team", set: { "guard.private-folder": "Private" } }));

  const { out: { file: sharedFile } } = await world.finish(alice.me.call(ensureFile, { path: "Notes/Shared.md" }));
  const { out: { file: privFile } } = await world.finish(alice.me.call(ensureFile, { path: "Private/Secret.md" }));
  const { out: { project: sharedProj } } = await world.finish(alice.me.call(createProject, { name: "Public Project" }));
  const [sharedTask] = (await world.finish(alice.me.call(createTask, { title: "Team task", project: sharedProj, due: "2026-12-30" }))).out.tasks as [TaskKey];
  const [privTask, privSub] = (await world.finish(alice.me.call(createTask, {
    title: "Secret " + CANARY,
    description: "Body " + CANARY,
    due: "2026-12-30",
    private: true,
    related: [sharedTask],
    files: [privFile],
    subtasks: [{ title: "Sub " + CANARY }],
  }))).out.tasks as [TaskKey, TaskKey];
  const [privUnderShared] = (await world.finish(alice.me.call(createTask, {
    title: "Child " + CANARY,
    parent: sharedTask,
    private: true,
  }))).out.tasks as [TaskKey];
  const [privDone] = (await world.finish(alice.me.call(createTask, { title: "Done " + CANARY, status: "done", private: true }))).out.tasks as [TaskKey];
  const [privDeleted] = (await world.finish(alice.me.call(createTask, { title: "Deleted " + CANARY, private: true }))).out.tasks as [TaskKey];
  await world.finish(alice.me.call(deleteTask, { tasks: [privDeleted] }, { expect: [alice.me.get(tasks, privDeleted)!.$.revision] }));
  const { out: { view: privView } } = await world.finish(alice.me.call(createView, {
    name: "View " + CANARY,
    view: { layout: "list", filters: { parent: [privTask] } },
    shared: false,
  }));

  await world.finish(alice.me.call(writePage, {}));
  const pageText = aliceDev.pages.files.get(readablePath) ?? "";
  ok(pageText.includes("Team task"), `${readablePath} includes shared task`);
  for (const leak of [CANARY, privTask, privSub, privUnderShared, privDeleted]) {
    ok(!pageText.includes(leak), `${readablePath} never contains ${leak}`);
  }

  for (let i = 0; i < 2; i++) {
    await world.finish(hub.meet(aliceDev, "git"));
    await world.finish(hub.meet(bobDev, "git"));
    await world.run();
  }

  const sharedLog = aliceDev.disk.names("log/").map(p => aliceDev.disk.peek(p)).join("");
  for (const leak of [CANARY, privTask, privSub, privUnderShared, privDeleted, privView]) {
    ok(!sharedLog.includes(leak), "shared log never contains " + leak);
  }

  const colleague = alice.as({ person: "bob" }, "window");
  const colleagueAgent = alice.as({ person: "bob", agent: { id: "claude", model: "test" } }, "agent");
  const sharedRun = entries.get("ada")!.open({ from: alice.me, agent: { id: "claude" }, signal: new AbortController().signal, answer: { at: sharedTask }, bounds: () => ({ yes: true }) });

  for (const caller of [colleague, colleagueAgent, sharedRun, bob.me]) {
    const profile = (await world.finish(caller.call(getTask, { task: sharedTask }))).out;
    ok(!JSON.stringify(profile).includes(CANARY) && !JSON.stringify(profile).includes(privUnderShared), "task.get hides private subtasks/related on shared task");
    await rejects(world.finish(caller.call(getTask, { task: privTask })), { code: "missing" });
    await rejects(world.finish(caller.call(getDescription, { task: privTask })), { code: "missing" });
    const listed = (await world.finish(caller.call(listTasks, { in: "all" }))).out;
    ok(!JSON.stringify(listed).includes(CANARY) && !JSON.stringify(listed).includes(privTask), "task.list hides private tasks");
    const delList = (await world.finish(caller.call(listDeleted, {}))).out;
    ok(!JSON.stringify(delList).includes(CANARY) && !JSON.stringify(delList).includes(privDeleted), "task.list-deleted hides private deleted tasks");
    const delPlaces = (await world.finish(caller.call(deletedPlaces, {}))).out;
    strictEqual(delPlaces.all, 0, "task.deleted-places does not count private deleted tasks for others");
    ok(!JSON.stringify(delPlaces).includes(CANARY), "task.deleted-places hides private deleted places");
    await rejects(world.finish(caller.call(listChanges, { item: privTask })), { code: "missing" });
    await rejects(world.finish(caller.call(listChanges, { item: privDeleted })), { code: "missing" });
    await rejects(world.finish(caller.call(copyLink, { item: privTask }, caller === colleague || caller === bob.me ? { press: caller === bob.me ? bob.press() : alice.press() } : {})), { code: "missing" });
    const board = (await world.finish(caller.call(listBoard, { start: "all" }))).out;
    ok(!JSON.stringify(board).includes(CANARY) && !JSON.stringify(board).includes(privTask) && !JSON.stringify(board).includes(privDeleted), "board.list hides private live and deleted tasks");
    const viewsList = (await world.finish(caller.call(listViews, {}))).out;
    ok(!JSON.stringify(viewsList).includes(CANARY) && !JSON.stringify(viewsList).includes(privView), "board.list-views hides private saved views");
    const projList = (await world.finish(caller.call(listProjects, { in: "all" }))).out;
    ok(projList.projects.some(p => p.key === sharedProj));
    const projOne = (await world.finish(caller.call(getProject, { project: sharedProj }))).out;
    ok(!JSON.stringify(projOne).includes(CANARY));
  }

  await rejects(world.finish(alice.me.call(copyLink, { item: privTask }, { press: alice.press() })), (e: unknown) => e instanceof Refusal && e.code === "private");
  await rejects(world.finish(alice.me.call(copyViewLink, { start: privView }, { press: alice.press() })), (e: unknown) => e instanceof Refusal && e.code === "private");
  const stripped = (await world.finish(alice.me.call(copyViewLink, { view: { layout: "list", filters: { parent: [sharedTask, privTask] } } }, { press: alice.press() }))).out;
  ok(!stripped.link.includes(privTask));
  strictEqual(copied.length, 1);

  let waitingCode: { read: (eye: unknown) => { readonly entries: readonly { readonly item: string; readonly private?: boolean }[] } } | undefined;
  let progressCode: { read: (eye: unknown) => { readonly entries: readonly { readonly item: string; readonly private?: boolean }[] } } | undefined;
  let datedCode: { read: (eye: unknown, q: unknown) => readonly { readonly item: string }[] } | undefined;
  let countedCode: { read: (eye: unknown) => readonly { readonly private?: true }[]; now?: (eye: unknown, today: Day) => readonly { readonly n: number }[] } | undefined;
  let refCode: ((keys: readonly string[], look: unknown, action: "archive" | "delete" | "restore") => readonly { readonly id: string; readonly stays: unknown }[]) | undefined;
  alice.me.items(waiting, all => { waitingCode = all.find(one => one.id === "task.waiting")?.code as never; });
  alice.me.items(progress, all => { progressCode = all.find(one => one.id === "task.progress")?.code as never; });
  alice.me.items(dated, all => { datedCode = all.find(one => one.id === "task.dated")?.code as never; });
  alice.me.items(counted, all => { countedCode = all.find(one => one.id === "task.counted")?.code as never; });
  alice.me.items(reference, all => { refCode = all.find(one => one.id === "task.reference")?.code as never; });
  await world.run();

  const lookEnd = new AbortController();
  t.after(() => lookEnd.abort());
  const colleagueLook = alice.stay(colleague, lookEnd.signal);

  const aliceWaiting = waitingCode!.read(alice.me);
  ok(aliceWaiting.entries.some(e => e.item === privTask && e.private === true), "owner waiting marks private entry private: true");
  const bobWaiting = waitingCode!.read(colleagueLook);
  ok(!bobWaiting.entries.some(e => e.item === privTask), "colleague waiting omits private task");

  const aliceProgress = progressCode!.read(alice.me);
  ok(aliceProgress.entries.some(e => e.item === privDone && e.private === true), "owner progress marks private done entry private: true");
  const bobProgress = progressCode!.read(colleagueLook);
  ok(!bobProgress.entries.some(e => e.item === privDone), "colleague progress omits private done task");

  const sharedBeforeAttach = alice.me.get(tasks, sharedTask)!.$.revision;
  await rejects(world.finish(alice.me.call(updateTask, { tasks: [sharedTask], attachPaths: ["Private/Secret.md"] }, { expect: [sharedBeforeAttach] })), (e: unknown) => e instanceof Refusal && (e.code === "private" || e.code === "hidden"));
  strictEqual(alice.me.get(tasks, sharedTask)!.$.revision, sharedBeforeAttach, "attaching private path to shared task refuses without modifying it");

  const bobDated = datedCode!.read(colleagueLook, { from: "2026-12-01", to: "2027-01-31", today: "2026-12-29", late: true, undated: true });
  ok(!bobDated.some(e => e.item === privTask), "colleague dated omits private task");

  const aliceCounted = countedCode!.read(alice.me);
  ok(aliceCounted.some(e => e.private === true), "owner counted marks private events private: true");
  const bobCounted = countedCode!.read(colleagueLook);
  ok(!bobCounted.some(e => e.private === true), "colleague counted omits private events");
  strictEqual(countedCode!.now!(colleagueLook, "2026-12-29")[0]!.n, 1, "colleague standing count includes only shared task");

  const privHome = (await world.finish(bob.me.call(getHome, { path: "Private/Secret.md" }))).out;
  strictEqual(privHome.home, null, "project.get-home never exposes a private folder home");
  await rejects(world.finish(sharedRun.call(getDestination, { path: "Private/Secret.md" })), { code: "private" });
  await rejects(world.finish(colleague.call(openProject, { path: "Private/Secret.md" })), { code: "no-project" });
  await rejects(world.finish(alice.me.call(makeProject, { path: "Private" })), { code: "private" });
  const suggested = (await world.finish(sharedRun.call(listSuggestions, {}))).out.suggestions;
  ok(!suggested.some(one => one.folder === "Private" || one.folder.startsWith("Private/")), "a shared answer cannot suggest private folders");
  const [privWithSharedFile] = (await world.finish(alice.me.call(createTask, { title: "Priv citing shared file", private: true, files: [sharedFile] }))).out.tasks as [TaskKey];
  const crossRefs = refCode!([sharedFile], alice.me, "delete");
  const cross = crossRefs.find(r => r.id === privWithSharedFile);
  ok(cross && cross.stays !== null, "task.reference refuses cross-scope archive/delete when scopes mismatch");

  const audited = new Set([
    "task.get", "task.get-description", "task.list", "task.list-deleted", "task.deleted-places",
    "task.write-page", "task.list-checkboxes", "task.checkboxes", "task.update-checkbox", "task.write-line",
    "task.open-source", "task.from-selection", "task.check-line", "task.take-line", "task.make-note", "task.promote-checkbox",
    "project.list", "project.get", "project.get-home", "project.get-destination", "project.list-suggestions", "project.open", "project.open-new",
    "board.open", "board.list", "board.list-views", "board.copy-link", "board.create-member-note", "board.refresh",
    "detail.open", "detail.open-new", "detail.copy-link", "detail.open-note", "detail.list-changes",
  ]);
  for (const mod of [taskModule, projectModule, boardModule, detailModule]) {
    for (const op of Object.values(mod.operations)) {
      if (op.does === "read" || op.does === "reach") {
        ok(audited.has(op.id), "outward operation " + op.id + " must be audited for privacy");
      }
    }
  }
});

test("private-to-common write audit keeps ranks, repeating successors, shared finishes, mixed splits, relations, and moves isolated", { tags: ["task.create", "task.split", "task.repeat"] }, async t => {
  const world = new World(79);
  const device = new TeamDevice(world, [...taskModules], "ada", { privacy: { tell() {} } });
  const orbit = await device.open(), { me } = orbit;
  t.after(() => device.close());
  await world.finish(orbit.part("task").start());

  const [shared1] = (await world.finish(me.call(createTask, { title: "Shared 1" }))).out.tasks as [TaskKey];
  const [privSibling] = (await world.finish(me.call(createTask, { title: "Private sibling", private: true }))).out.tasks as [TaskKey];
  const [shared2] = (await world.finish(me.call(createTask, { title: "Shared 2" }))).out.tasks as [TaskKey];
  strictEqual(me.get(tasks, shared2)!.rank, rankAfter([me.get(tasks, shared1)!], shared2), "shared task rank ignores private sibling");

  const [privRepeat] = (await world.finish(me.call(createTask, {
    title: "Weekly private",
    private: true,
    due: "2026-12-30",
    repeat: { rule: { frequency: "weekly", interval: 1 }, from: "due" },
  }))).out.tasks as [TaskKey];
  const finRep = (await world.finish(me.call(finishTask, { tasks: [privRepeat] }, { press: orbit.press(), expect: [me.get(tasks, privRepeat)!.$.revision] }))).out;
  strictEqual(finRep.tasks.length, 2);
  const nextRep = finRep.tasks[0]!;
  strictEqual(me.get(tasks, nextRep)!.$.private, true, "finishing private repeating task creates private successor");

  const skipRep = (await world.finish(me.call(skipTask, { tasks: [nextRep] }, { expect: [me.get(tasks, nextRep)!.$.revision] }))).out;
  strictEqual(skipRep.tasks.length, 2);
  strictEqual(me.get(tasks, skipRep.tasks[0]!)!.$.private, true, "skipping private repeating task creates private successor");

  const [sharedParent] = (await world.finish(me.call(createTask, { title: "Shared parent", description: "- [ ] step one\n- [ ] step two" }))).out.tasks as [TaskKey];
  const [privChild] = (await world.finish(me.call(createTask, { title: "Open private child", parent: sharedParent, private: true }))).out.tasks as [TaskKey];
  const privLogBeforeFinish = device.local.names("private/log/").map(p => device.local.peek(p)).join("");
  await world.finish(me.call(finishTask, { tasks: [sharedParent] }, { press: orbit.press(), expect: [me.get(tasks, sharedParent)!.$.revision] }));
  strictEqual(me.get(tasks, sharedParent)!.status, "done");
  strictEqual(me.get(tasks, privChild)!.status, "todo");
  strictEqual(device.local.names("private/log/").map(p => device.local.peek(p)).join(""), privLogBeforeFinish, "finishing shared parent writes nothing to private log");

  const [splitHost] = (await world.finish(me.call(createTask, { title: "Split host", description: "- [ ] alpha\n- [ ] beta" }))).out.tasks as [TaskKey];
  const hostRev = me.get(tasks, splitHost)!.$.revision;
  await rejects(world.finish(me.call(splitTask, {
    task: splitHost,
    into: [{ title: "Alpha", step: "- [ ] alpha" }, { title: "Secret beta", step: "- [ ] beta", private: true }],
  }, { expect: [hostRev] })), { code: "private" });
  strictEqual(me.get(tasks, splitHost)!.$.revision, hostRev, "mixed-scope split leaves shared parent untouched");
  strictEqual((await world.finish(orbit.store.archive.text(tasks, splitHost, "description"))).text, "- [ ] alpha\n- [ ] beta");

  const [privRel] = (await world.finish(me.call(createTask, { title: "Private with shared relation", private: true, related: [shared1] }))).out.tasks as [TaskKey];
  await world.finish(me.call(updateTask, { tasks: [privRel], set: { related: { remove: [shared1] } } }, { expect: [me.get(tasks, privRel)!.$.revision] }));
  deepStrictEqual(me.get(tasks, privRel)!.related, []);

  await rejects(world.finish(me.call(moveTask, { tasks: [shared2], parent: privSibling })), { code: "missing" });
  strictEqual(me.get(tasks, shared2)!.parent, null);
  await rejects(world.finish(me.call(moveTask, { tasks: [shared2, privSibling], parent: shared1 })), { code: "private" });
  strictEqual(me.get(tasks, shared2)!.parent, null);
  strictEqual(me.get(tasks, privSibling)!.parent, null);

  const sharedLogBeforeMove = device.disk.names("log/").map(p => device.disk.peek(p)).join("");
  const privLogBeforeMove = device.local.names("private/log/").map(p => device.local.peek(p)).join("");
  await rejects(world.finish(me.call(moveTask, { tasks: [privSibling], parent: shared2 })), { code: "hidden" });
  strictEqual(me.get(tasks, privSibling)!.parent, null);
  strictEqual(device.disk.names("log/").map(p => device.disk.peek(p)).join(""), sharedLogBeforeMove, "refused private-to-shared move writes nothing to shared log");
  strictEqual(device.local.names("private/log/").map(p => device.local.peek(p)).join(""), privLogBeforeMove, "refused private-to-shared move writes nothing to private log");

  const [privHome] = (await world.finish(me.call(createTask, { title: "Private home", private: true }))).out.tasks as [TaskKey];
  const [privNext] = (await world.finish(me.call(createTask, { title: "Private destination", private: true }))).out.tasks as [TaskKey];
  const [privWithPrereq] = (await world.finish(me.call(createTask, { title: "Private with shared prereq", private: true, parent: privHome, prerequisites: [shared1] }))).out.tasks as [TaskKey];
  const privLogBeforeBadChildMove = device.local.names("private/log/").map(p => device.local.peek(p)).join("");
  await rejects(world.finish(me.call(moveTask, { tasks: [privWithPrereq], parent: shared2 })), { code: "hidden" });
  strictEqual(me.get(tasks, privWithPrereq)!.parent, privHome);
  strictEqual(device.local.names("private/log/").map(p => device.local.peek(p)).join(""), privLogBeforeBadChildMove, "private child with shared prerequisite cannot move under shared parent");
  await world.finish(me.call(moveTask, { tasks: [privWithPrereq], parent: privNext }));
  strictEqual(me.get(tasks, privWithPrereq)!.parent, privNext);
  deepStrictEqual(me.get(tasks, privWithPrereq)!.prerequisites, [shared1]);

  const sharedDisk = device.disk.names("log/").map(p => device.disk.peek(p)).join("");
  for (const secret of [privSibling, privRepeat, nextRep, privChild, privRel, "Weekly private", "Private sibling", "Secret beta"]) {
    ok(!sharedDisk.includes(secret), "shared log contains no private artifact (" + secret + ")");
  }
});
