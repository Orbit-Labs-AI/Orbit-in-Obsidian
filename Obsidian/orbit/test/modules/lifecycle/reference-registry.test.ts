import assert from "node:assert/strict";
import test from "node:test";
import { commentModule, commentRefusals, comments, createComment, deleteComment, deleteThread, readThread, replyTo, restoreThread, threads } from "../../../src/contracts/comment.ts";
import { archiveDecision, conclude, createDecision, decisionModule, decisions, deleteDecision, restoreDecision, updateDecision, wordingOf } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { documentModule, ensureFile, fileKey, registeredFiles, type FileKey } from "../../../src/contracts/document.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { archiveNote, deleteNote, impact, lifecycleModule, moves } from "../../../src/contracts/lifecycle.ts";
import { archiveProject, createProject, deleteProject, projectModule, projects, restoreProject, updateProject } from "../../../src/contracts/project.ts";
import { reference, type Action, type Reference, type References } from "../../../src/contracts/reference.ts";
import { approveReview, reviewModule, reviews, submitReview, versionOf } from "../../../src/contracts/review.ts";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { taskModule } from "../../../src/contracts/task.ts";
import { contract, implement, list, operation, shape, text, undo, type Module, type Revision, type Setup, type Speaker } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { World } from "../../kit/world/world.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { VaultDevice } from "../document/harness.ts";
import { only } from "../task/fixture.ts";

const pathA = "Plans/Launch.md";
const pathB = "Plans/Checklist.md";
const privatePath = "Private/Launch.md";

const lifecycleMod: Module = { of: lifecycleModule, load: () => import("../../../src/modules/lifecycle/index.ts") };
const anchorMod: Module = { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") };
const taskMod: Module = { of: taskModule, load: () => import("../../../src/modules/task/index.ts") };
const detailMod: Module = { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") };
const editorMod: Module = { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") };
const decisionMod: Module = { of: decisionModule, load: () => import("../../../src/modules/decision/index.ts") };
const reviewMod: Module = { of: reviewModule, load: () => import("../../../src/modules/review/index.ts") };
const projectMod: Module = { of: projectModule, load: () => import("../../../src/modules/project/index.ts") };
const commentWireMod: Module = { of: commentModule, load: () => import("../../../src/modules/comment/wire.ts") };

class TeamVaultDevice extends VaultDevice {
  override setup(): Setup {
    return { ...super.setup(), workspace: { kind: "team", name: "Spring guide" } };
  }
}

const runRefs = operation({
  id: "probe.refs",
  feature: "lifecycle.reference-registry",
  does: "read",
  agent: "may",
  name: { en: "Read references", zh: "读取引用" },
  what: { en: "Queries reference providers in tests.", zh: "在测试中查询引用提供者。" },
  input: shape({ keys: list(fileKey, 50), action: text(20) }),
  output: shape({}),
});

const runTake = operation({
  id: "probe.take",
  feature: "lifecycle.reference-registry",
  does: "write",
  agent: "may",
  name: { en: "Take reference", zh: "执行引用操作" },
  what: { en: "Runs take or attach on a reference entry in tests.", zh: "在测试中执行引用条目的操作。" },
  input: shape({ id: text(200), action: text(20), from: text(200), to: text(200) }),
  output: shape({}),
  writes: [],
  says: () => "probe take",
  with: [
    archiveDecision, deleteDecision, restoreDecision, updateDecision,
    archiveProject, deleteProject, restoreProject, updateProject,
    deleteThread, restoreThread,
  ],
});

interface ProbeBridge {
  entries: Map<string, Reference>;
  last: readonly (Reference & { readonly module: string })[];
}

function makeProbe(bridge: ProbeBridge): Module {
  const mod = contract({
    id: "probe",
    name: { en: "Probe", zh: "探针" },
    what: { en: "Exercises reference providers through kernel eyes and transactions.", zh: "通过内核视图和事务测试引用提供者。" },
    needs: [documentModule, lifecycleModule],
    operations: { runRefs, runTake },
  });
  return {
    of: mod,
    load: async () => ({
      default: implement(mod, async context => {
        let items: readonly { readonly module: string; load(): Promise<References> }[] = [];
        await new Promise<void>(ready => context.items(reference, list => { items = list; ready(); }));
        return {
          operations: {
            async runRefs(input, eye) {
              const { keys, action } = input as unknown as { keys: readonly FileKey[]; action: Action };
              const providers = await Promise.all(items.map(item => item.load()));
              const found = providers.flatMap((get, i) => get(keys, eye, action).map(entry => ({ ...entry, module: items[i]!.module })));
              bridge.entries.clear();
              for (const entry of found) bridge.entries.set(entry.id, entry);
              bridge.last = found;
              return {};
            },
            runTake(tx, { id, action, from, to }) {
              const entry = bridge.entries.get(id);
              assert.ok(entry, `missing reference entry ${id}`);
              if (action === "attach") {
                assert.ok(entry.attach, `no attach handler on ${id}`);
                entry.attach(tx, from as FileKey, to as FileKey);
              } else {
                entry.take(tx, action as Action);
              }
              return {};
            },
          },
        };
      }),
    }),
  };
}

function makeHider(hidden: Set<string>): Module {
  const mod = contract({
    id: "hider",
    name: { en: "Hider", zh: "隐藏规则" },
    what: { en: "Hides selected record keys from callers.", zh: "向调用者隐藏指定记录。" },
    guards: true,
  });
  return {
    of: mod,
    load: async () => ({
      default: implement(mod, () => ({
        guard: {
          may: () => ({ yes: true }),
          sees: (_by, _of, id) => !hidden.has(id),
        },
      })),
    }),
  };
}

async function openAll(options: {
  seed?: number;
  person?: string;
  team?: boolean;
  include?: readonly ("task" | "comment" | "decision" | "review" | "project")[];
  hidden?: Set<string>;
  commentOptions?: Parameters<typeof createCommentModule>[0];
} = {}) {
  const world = new World(options.seed ?? 41);
  const want = new Set(options.include ?? ["task", "comment", "decision", "review", "project"]);
  const bridge: ProbeBridge = { entries: new Map(), last: [] };
  const needsDetail = want.has("task") || want.has("decision") || want.has("review") || want.has("project");
  const needsTask = want.has("task") || want.has("decision");
  const mods: Module[] = [
    ...(needsDetail ? [detailMod, editorMod] : []),
    ...(needsTask ? [anchorMod, taskMod] : []),
    lifecycleMod,
    ...(want.has("decision") ? [decisionMod] : []),
    ...(want.has("review") ? [reviewMod] : []),
    ...(want.has("project") ? [projectMod] : []),
    ...(want.has("comment")
      ? [options.commentOptions ? { of: commentModule, load: async () => ({ default: createCommentModule(options.commentOptions) }) } : commentWireMod]
      : []),
    ...(options.hidden ? [makeHider(options.hidden)] : []),
    makeProbe(bridge),
  ];
  const Cls = options.team ? TeamVaultDevice : VaultDevice;
  const device = new Cls(world, mods, options.person ?? "ada");
  device.vault.seed(pathA, "# Launch\n\nReady.");
  device.vault.seed(pathB, "# Checklist\n\nItems.");
  const orbit = await device.open();
  const { me } = orbit;
  const query = async (keys: readonly FileKey[], action: Action, caller: Speaker = me) => {
    await world.finish(caller.call(runRefs, { keys: [...keys], action }));
    return bridge.last;
  };
  const take = async (id: string, action: Action | "attach", expect: readonly Revision[] = [], caller: Speaker = me, from = "", to = "") =>
    world.finish(caller.call(runTake, { id, action, from, to }, { expect: [...expect] }));
  return { world, device, orbit, me, bridge, query, take };
}

test("cards and citations leave the expected list while comment, decision, review and project register", { tags: ["lifecycle.reference-registry", "lifecycle.preview-impact"] }, async () => {
  const full = await openAll();
  const { out: { unknown } } = await full.world.finish(full.me.call(impact, { path: pathA, action: "archive" }));
  for (const name of ["task", "comment", "decision", "review", "project", "card", "citation"]) {
    assert.ok(!unknown.includes(name), `unexpected unknown module: ${name}`);
  }
  await full.device.close();

  const partial = await openAll({ include: ["task"] });
  const { out: { unknown: missing } } = await partial.world.finish(partial.me.call(impact, { path: pathA, action: "archive" }));
  for (const name of ["comment", "decision", "review", "project"]) assert.ok(missing.includes(name), `expected ${name} in unknown`);
  assert.ok(!missing.includes("card") && !missing.includes("citation"));
  await partial.device.close();
});

test("decisions archive, delete, restore, keep shared ones, and enforce own rights on attach", { tags: ["lifecycle.reference-registry", "lifecycle.archive", "lifecycle.delete", "lifecycle.restore"] }, async () => {
  const { world, device, orbit, me, query, take } = await openAll();
  const fileA = (await world.finish(me.call(ensureFile, { path: pathA }))).out.file;
  const fileB = (await world.finish(me.call(ensureFile, { path: pathB }))).out.file;
  const soloDec = (await world.finish(me.call(createDecision, { question: "Pick launch date", related: [fileA] }))).out.decisions[0]!;
  const sharedDec = (await world.finish(me.call(createDecision, { question: "Shared roadmap", related: [fileA, fileB] }))).out.decisions[0]!;
  const archivedDec = (await world.finish(me.call(createDecision, { question: "Old question", related: [fileA] }))).out.decisions[0]!;
  await world.finish(me.call(archiveDecision, { decisions: [archivedDec] }));

  const preview = (await world.finish(me.call(impact, { path: pathA, action: "archive" }))).out;
  const byId = new Map(preview.records.map(r => [r.id, r]));
  assert.equal(byId.get(soloDec)?.stays, null);
  assert.equal(byId.get(soloDec)?.title.en, "Pick launch date");
  assert.equal(byId.get(sharedDec)?.stays?.en, "Another note uses it too.");
  assert.equal(byId.get(archivedDec)?.stays?.en, "Already archived.");

  const { out: { tickets: [ticket] } } = await world.finish(me.call(archiveNote, { path: pathA, stamp: preview.stamp }, { expect: preview.expect }));
  await world.run();
  assert.equal(me.get(decisions, soloDec)?.archived, true);
  assert.equal(me.get(decisions, sharedDec)?.archived, false);

  const restoreArchived = await query([fileA], "restore");
  const archivedEntry = restoreArchived.find(r => r.id === soloDec);
  assert.ok(archivedEntry && archivedEntry.stays === null);
  await take(soloDec, "restore", archivedEntry.revisions);
  assert.equal(me.get(decisions, soloDec)?.archived, false);

  await device.vault.service.move("Archive/" + pathA, pathA);
  await world.run();
  const delPreview = (await world.finish(me.call(impact, { path: pathA, action: "delete" }))).out;
  await world.finish(me.call(deleteNote, { path: pathA, stamp: delPreview.stamp }, { expect: delPreview.expect }));
  await world.run();
  assert.equal(me.fate(decisions, soloDec), "deleted");

  const restoreDeleted = await query([fileA], "restore");
  const deletedEntry = restoreDeleted.find(r => r.id === soloDec);
  assert.ok(deletedEntry && deletedEntry.stays === null);
  await take(soloDec, "restore", deletedEntry.revisions);
  assert.equal(me.fate(decisions, soloDec), "here");

  const bothLost = await query([fileA, fileB], "delete");
  const sharedBoth = bothLost.find(r => r.id === sharedDec);
  assert.ok(sharedBoth && sharedBoth.stays === null);
  assert.deepEqual([...sharedBoth.files].sort(), [fileA, fileB].sort());

  const row = me.get(decisions, soloDec)!;
  await world.finish(me.call(conclude, { decision: soloDec, wording: wordingOf(row), words: "Monday" }, { press: orbit.press() }));
  const liveEntries = await query([fileA], "archive");
  const concludedEntry = liveEntries.find(r => r.id === soloDec)!;
  const agent = orbit.as({ person: me.by.person, agent: { id: "alphaino" } }, "agent");
  await assert.rejects(take(soloDec, "attach", concludedEntry.revisions, agent, fileA, fileB), only("decided"));
  await take(soloDec, "attach", concludedEntry.revisions, me, fileA, fileB);
  assert.deepEqual(me.get(decisions, soloDec)?.related, [fileB]);

  assert.ok(ticket);
  await device.close();
});

test("projects archive, delete, restore, honor team lead rights, and re-attach notes", { tags: ["lifecycle.reference-registry", "lifecycle.archive", "lifecycle.delete", "lifecycle.restore"] }, async () => {
  const { world, device, me, query, take } = await openAll();
  const fileA = (await world.finish(me.call(ensureFile, { path: pathA }))).out.file;
  const fileB = (await world.finish(me.call(ensureFile, { path: pathB }))).out.file;
  const projSolo = (await world.finish(me.call(createProject, { name: "Launch Pad", note: fileA }))).out.project;
  const projShared = (await world.finish(me.call(createProject, { name: "Shared Effort", note: fileA, files: [fileB] }))).out.project;

  const preview = (await world.finish(me.call(impact, { path: pathA, action: "archive" }))).out;
  assert.equal(preview.records.find(r => r.id === projSolo)?.stays, null);
  assert.equal(preview.records.find(r => r.id === projSolo)?.title.en, "Launch Pad");
  assert.equal(preview.records.find(r => r.id === projShared)?.stays?.en, "Another note uses it too.");

  await world.finish(me.call(archiveNote, { path: pathA, stamp: preview.stamp }, { expect: preview.expect }));
  await world.run();
  assert.equal(me.get(projects, projSolo)?.archived, true);
  assert.equal(me.get(projects, projShared)?.archived, false);

  const restoredArch = await query([fileA], "restore");
  const pEntry = restoredArch.find(r => r.id === projSolo)!;
  assert.equal(pEntry.stays, null);
  await take(projSolo, "restore", pEntry.revisions);
  assert.equal(me.get(projects, projSolo)?.archived, false);

  await device.vault.service.move("Archive/" + pathA, pathA);
  await world.run();
  const delPrev = (await world.finish(me.call(impact, { path: pathA, action: "delete" }))).out;
  await world.finish(me.call(deleteNote, { path: pathA, stamp: delPrev.stamp }, { expect: delPrev.expect }));
  await world.run();
  assert.equal(me.fate(projects, projSolo), "deleted");

  const restoredDel = await query([fileA], "restore");
  const dEntry = restoredDel.find(r => r.id === projSolo)!;
  assert.equal(dEntry.stays, null);
  await take(projSolo, "restore", dEntry.revisions);
  assert.equal(me.fate(projects, projSolo), "here");

  const attachEntries = await query([fileA], "archive");
  const toAttach = attachEntries.find(r => r.id === projSolo)!;
  await take(projSolo, "attach", toAttach.revisions, me, fileA, fileB);
  assert.equal(me.get(projects, projSolo)?.note, fileB);
  await device.close();

  const team = await openAll({ team: true, person: "gh-ann", include: ["project"] });
  const tFile = "file:team-plan-a" as FileKey;
  const annProj = (await team.world.finish(team.me.call(createProject, { name: "Ann Project", note: tFile }))).out.project;
  const bob = team.orbit.as({ person: "gh-bob" }, "window");
  const bobArch = await team.query([tFile], "archive", bob);
  assert.equal(bobArch.find(r => r.id === annProj)?.stays?.en, "You cannot change this project.");
  const bobDel = await team.query([tFile], "delete", bob);
  assert.equal(bobDel.find(r => r.id === annProj)?.stays?.en, "You cannot change this project.");
  const annDel = await team.query([tFile], "delete", team.me);
  assert.equal(annDel.find(r => r.id === annProj)?.stays, null);
  await team.take(annProj, "delete", annDel.find(r => r.id === annProj)!.revisions, team.me);
  const bobRes = await team.query([tFile], "restore", bob);
  assert.equal(bobRes.find(r => r.id === annProj)?.stays?.en, "You cannot change this project.");
  await team.device.close();
});

test("reviews list with state and stay untouched on archive, delete and restore", { tags: ["lifecycle.reference-registry", "review.follows-page"] }, async () => {
  const { world, device, orbit, me, query } = await openAll({ include: ["review"] });
  const fileA = (await world.finish(me.call(ensureFile, { path: pathA }))).out.file;
  const submitted = (await world.finish(me.call(submitReview, { path: pathA, note: "Ready to review" }))).out;
  const revId = submitted.review;

  const archPrev = (await world.finish(me.call(impact, { path: pathA, action: "archive" }))).out;
  const archEntry = archPrev.records.find(r => r.id === revId);
  assert.ok(archEntry);
  assert.ok(archEntry.title.en.includes("Launch") && archEntry.stays !== null && archEntry.stays.en.length > 0 && archEntry.stays.zh.length > 0);

  await world.finish(me.call(archiveNote, { path: pathA, stamp: archPrev.stamp }, { expect: archPrev.expect }));
  await world.run();
  assert.ok(me.get(reviews, revId));

  device.vault.seed(pathB, "# Checklist\n\nReview me.", 1_700_000_000_000);
  const fileB = (await world.finish(me.call(ensureFile, { path: pathB }))).out.file;
  const approved = (await world.finish(me.call(approveReview, { path: pathB, version: versionOf("# Checklist\n\nReview me.") }, { press: orbit.press() }))).out;
  const delPrev = (await world.finish(me.call(impact, { path: pathB, action: "delete" }))).out;
  const delEntry = delPrev.records.find(r => r.id === approved.review);
  assert.ok(delEntry && delEntry.stays !== null);
  await world.finish(me.call(deleteNote, { path: pathB, stamp: delPrev.stamp }, { expect: delPrev.expect }));
  await world.run();
  assert.ok(me.get(reviews, approved.review));

  const resEntries = await query([fileA, fileB], "restore");
  assert.equal(resEntries.filter(r => r.module === "review").length, 0);
  await device.close();
});

test("comments stay on archive, delete with rights, and keep earlier author-deleted threads and comments deleted on restore", { tags: ["lifecycle.reference-registry", "lifecycle.delete", "lifecycle.restore", "comment.delete"] }, async () => {
  const { world, device, orbit, me, query, take } = await openAll({ include: ["comment"] });
  const fileA = (await world.finish(me.call(ensureFile, { path: pathA }))).out.file;

  const own = (await world.finish(me.call(createComment, { on: { item: fileA }, text: "Check launch checklist" }))).out;
  const deletedReply = (await world.finish(me.call(replyTo, { thread: own.thread, after: own.comment, text: "Draft mistake" }))).out;
  await world.finish(me.call(deleteComment, { comment: deletedReply.comment }, {
    expect: [me.get(comments, deletedReply.comment)!.$.revision, me.get(threads, own.thread)!.$.revision],
  }));

  const earlier = (await world.finish(me.call(createComment, { on: { item: fileA }, text: "Secret earlier deleted thread" }))).out;
  await world.finish(me.call(deleteThread, { thread: earlier.thread }, { expect: me.get(threads, earlier.thread)!.$.revision }));

  const archPrev = (await world.finish(me.call(impact, { path: pathA, action: "archive" }))).out;
  const ownArch = archPrev.records.find(r => r.id === own.thread);
  assert.ok(ownArch && ownArch.title.en.includes("Check launch checklist") && ownArch.stays !== null);
  assert.equal(archPrev.records.find(r => r.id === earlier.thread), undefined);

  const delPrev = (await world.finish(me.call(impact, { path: pathA, action: "delete" }))).out;
  assert.equal(delPrev.records.find(r => r.id === own.thread)?.stays, null);
  assert.equal(delPrev.records.find(r => r.id === earlier.thread), undefined);

  const agent = orbit.as({ person: me.by.person, agent: { id: "alphaino" } }, "agent");
  const agentPrev = (await world.finish(agent.call(impact, { path: pathA, action: "delete" }))).out;
  assert.equal(agentPrev.records.find(r => r.id === own.thread)?.stays?.en, commentRefusals["not-yours"].en);

  const { out: { tickets: [ticket] } } = await world.finish(me.call(deleteNote, { path: pathA, stamp: delPrev.stamp }, { expect: delPrev.expect }));
  await world.run();
  assert.equal(readThread(me, own.thread).thread, undefined);
  assert.ok(readThread(me, own.thread).deletedThread);

  const whileGone = await query([fileA], "restore");
  assert.equal(whileGone.find(r => r.id === earlier.thread), undefined);
  assert.equal(whileGone.find(r => r.id === own.thread)?.stays?.en, commentRefusals.private.en);

  device.vault.create(pathA, "# Launch\n\nReady.", { is: "typed" }, 1_700_000_000_000);
  await world.run();
  const restoreList = await query([fileA], "restore");
  assert.equal(restoreList.find(r => r.id === earlier.thread), undefined);
  const ownRes = restoreList.find(r => r.id === own.thread);
  assert.ok(ownRes && ownRes.stays === null);

  await take(own.thread, "restore", ownRes.revisions);
  const afterOwn = readThread(me, own.thread);
  assert.ok(afterOwn.thread);
  assert.deepEqual(afterOwn.visible.map(c => c.comment), [own.comment]);
  assert.equal(me.fate(comments, deletedReply.comment), "deleted");
  assert.equal(readThread(me, earlier.thread).thread, undefined);
  assert.ok(readThread(me, earlier.thread).deletedThread);

  const moveRow = me.get(moves, ticket!)!;
  await world.finish(me.call(undo, { act: moveRow.$.made.act }, { press: orbit.press() }));
  assert.equal(readThread(me, earlier.thread).thread, undefined);
  await device.close();
});

test("a record the person may not see never appears in archive, delete or restore previews", { tags: ["lifecycle.reference-registry", "lifecycle.preview-impact"] }, async () => {
  const hidden = new Set<string>();
  const { world, device, me, query } = await openAll({ hidden });
  const fileA = (await world.finish(me.call(ensureFile, { path: pathA }))).out.file;
  const dec = (await world.finish(me.call(createDecision, { question: "Hidden decision", related: [fileA] }))).out.decisions[0]!;
  const proj = (await world.finish(me.call(createProject, { name: "Hidden project", note: fileA }))).out.project;
  const rev = (await world.finish(me.call(submitReview, { path: pathA }))).out.review;
  const thr = (await world.finish(me.call(createComment, { on: { item: fileA }, text: "Hidden thread" }))).out.thread;
  const delDec = (await world.finish(me.call(createDecision, { question: "Hidden deleted decision", related: [fileA] }))).out.decisions[0]!;
  await world.finish(me.call(deleteDecision, { decisions: [delDec] }, { expect: me.get(decisions, delDec)!.$.revision }));

  for (const id of [dec, proj, rev, thr, delDec]) hidden.add(id);

  for (const action of ["archive", "delete"] as const) {
    const out = (await world.finish(me.call(impact, { path: pathA, action }))).out;
    for (const id of [dec, proj, rev, thr, delDec]) {
      assert.equal(out.records.find(r => r.id === id), undefined, `${action} leaked ${id}`);
    }
  }
  const res = await query([fileA], "restore");
  for (const id of [dec, proj, rev, thr, delDec]) {
    assert.equal(res.find(r => r.id === id), undefined, `restore leaked ${id}`);
  }
  await device.close();
});

test("same note in a private and a shared folder keeps private records out of shared moves and logs", { tags: ["lifecycle.reference-registry", "lifecycle.archive", "lifecycle.delete"] }, async () => {
  const { world, device, me } = await openAll();
  device.vault.seed(privatePath, "# Launch\n\nPrivate copy.");
  const sharedFile = (await world.finish(me.call(ensureFile, { path: pathA }))).out.file;
  const privateFile = (await world.finish(me.call(ensureFile, { path: privatePath }))).out.file;
  assert.notEqual(sharedFile, privateFile);
  assert.equal(me.get(registeredFiles, sharedFile)?.$.private, false);
  assert.equal(me.get(registeredFiles, privateFile)?.$.private, true);

  const privThread = (await world.finish(me.call(createComment, { on: { item: privateFile }, text: "Private note secret" }))).out.thread;
  const sharedThread = (await world.finish(me.call(createComment, { on: { item: sharedFile }, text: "Shared note remark" }))).out.thread;

  const delPrev = (await world.finish(me.call(impact, { path: pathA, action: "delete" }))).out;
  assert.equal(delPrev.records.find(r => r.id === privThread), undefined);
  assert.equal(delPrev.records.find(r => r.id === sharedThread)?.stays, null);

  await world.finish(me.call(deleteNote, { path: pathA, stamp: delPrev.stamp }, { expect: delPrev.expect }));
  await world.run();
  assert.ok(readThread(me, privThread).thread);
  assert.equal(readThread(me, sharedThread).thread, undefined);

  const logNames = await world.finish(device.disk.list("log"));
  const sharedLog = (await world.finish(Promise.all(logNames.map(name => device.disk.read(name))))).filter(Boolean).join("\n");
  for (const secret of [privThread, privateFile, "Private note secret"]) {
    assert.ok(!sharedLog.includes(secret), `shared log leaked ${secret}`);
  }
  await device.close();
});

test("comment privacy scope mismatch stays instead of crossing privacy boundary", { tags: ["lifecycle.reference-registry", "comment.delete"] }, async () => {
  let scope: "shared" | "private" | "unknown" = "shared";
  const { world, device, me } = await openAll({
    include: ["comment"],
    commentOptions: { privacy: () => scope, currentPrivacy: () => scope },
  });
  const fileA = (await world.finish(me.call(ensureFile, { path: pathA }))).out.file;
  const thr = (await world.finish(me.call(createComment, { on: { item: fileA }, text: "Was shared" }))).out.thread;

  scope = "private";
  const prev = (await world.finish(me.call(impact, { path: pathA, action: "delete" }))).out;
  assert.equal(prev.records.find(r => r.id === thr)?.stays?.en, commentRefusals.private.en);
  await world.finish(me.call(deleteNote, { path: pathA, stamp: prev.stamp }, { expect: prev.expect }));
  await world.run();
  assert.ok(readThread(me, thr).thread);
  await device.close();
});

test("another person's comment thread stays on delete, and a thread deleted concurrently by its author stays deleted on restore", { tags: ["lifecycle.reference-registry", "comment.delete"] }, async () => {
  const world = new World(77);
  const hub = new Hub(world);
  const bridge1: ProbeBridge = { entries: new Map(), last: [] };
  const bridge2: ProbeBridge = { entries: new Map(), last: [] };
  const makeDev = (person: string, bridge: ProbeBridge) => new TeamVaultDevice(world, [
    lifecycleMod,
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
    makeProbe(bridge),
  ], person);

  const d1 = makeDev("gh-ann", bridge1);
  const d2 = makeDev("gh-bob", bridge2);
  const o1 = await d1.open();
  const o2 = await d2.open();

  const fileA = "file:team-shared-a" as FileKey;
  const annThread = (await world.finish(o1.me.call(createComment, { on: { item: fileA }, text: "Ann only" }))).out.thread;
  const mixedThread = (await world.finish(o1.me.call(createComment, { on: { item: fileA }, text: "Ann starts" }))).out.thread;
  await world.finish(hub.meet(d1, "sync"));
  await world.finish(hub.meet(d2, "sync"));
  await world.finish(o2.me.call(replyTo, { thread: mixedThread, text: "Bob replies" }));
  await world.finish(hub.meet(d2, "sync"));
  await world.finish(hub.meet(d1, "sync"));

  await world.finish(o1.me.call(runRefs, { keys: [fileA], action: "delete" }));
  assert.equal(bridge1.last.find(r => r.id === annThread)?.stays, null);
  assert.equal(bridge1.last.find(r => r.id === mixedThread)?.stays?.en, commentRefusals["not-yours"].en);

  await d1.close();
  await d2.close();
});

test("a comment thread deleted concurrently by its author on a second device stays deleted on restore", { tags: ["lifecycle.reference-registry", "comment.delete", "lifecycle.restore"] }, async () => {
  const world = new World(79);
  const hub = new Hub(world);
  const bridge1: ProbeBridge = { entries: new Map(), last: [] };
  const bridge2: ProbeBridge = { entries: new Map(), last: [] };
  const makeDev = (bridge: ProbeBridge) => new VaultDevice(world, [
    lifecycleMod,
    commentWireMod,
    makeProbe(bridge),
  ]);

  const d1 = makeDev(bridge1);
  const d2 = makeDev(bridge2);
  d1.vault.seed(pathA, "# Launch");
  d2.vault.seed(pathA, "# Launch");
  const o1 = await d1.open();
  const o2 = await d2.open();

  const fileA = (await world.finish(o1.me.call(ensureFile, { path: pathA }))).out.file;
  const thr = (await world.finish(o1.me.call(createComment, { on: { item: fileA }, text: "Concurrent author delete" }))).out.thread;
  await world.finish(hub.meet(d1, "sync"));
  await world.finish(hub.meet(d2, "sync"));

  const delPrev = (await world.finish(o1.me.call(impact, { path: pathA, action: "delete" }))).out;
  assert.equal(delPrev.records.find(r => r.id === thr)?.stays, null);
  await world.finish(o1.me.call(deleteNote, { path: pathA, stamp: delPrev.stamp }, { expect: delPrev.expect }));
  await world.run();

  await world.finish(o2.me.call(runRefs, { keys: [fileA], action: "delete" }));
  const thrOn2 = o2.me.get(threads, thr)!;
  await world.finish(o2.me.call(deleteThread, { thread: thr }, { expect: [thrOn2.$.revision] }));

  await world.finish(hub.meet(d1, "sync"));
  await world.finish(hub.meet(d2, "sync"));
  await world.finish(hub.meet(d1, "sync"));

  d1.vault.create(pathA, "# Launch");
  await world.run();

  await world.finish(o1.me.call(runRefs, { keys: [fileA], action: "restore" }));
  assert.equal(bridge1.last.find(r => r.id === thr), undefined);

  await d1.close();
  await d2.close();
});
