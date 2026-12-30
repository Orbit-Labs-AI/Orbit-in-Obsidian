import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { anchorModule } from "../../../src/contracts/anchor.ts";
import { commentModule, comments, createComment, deleteComment, draftOf, replyTo, threads } from "../../../src/contracts/comment.ts";
import { decisions } from "../../../src/contracts/decision.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { documentModule } from "../../../src/contracts/document.ts";
import { drafts, editorModule, setDraft } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import {
  eraseLimits,
  eraseNow,
  openErase,
  previewErase,
} from "../../../src/contracts/erase.ts";
import { guardModule } from "../../../src/contracts/guard.ts";
import { guardGit, type GuardGit } from "../../../src/contracts/guard-team.ts";
import { identityReads, type IdentityReads } from "../../../src/contracts/identity.ts";
import { storeModule } from "../../../src/contracts/store.ts";
import { taskModule, tasks } from "../../../src/contracts/task.ts";
import { Orbit, contract, give, implement, offer, type Host, type Keys, type Module } from "../../../src/kernel/index.ts";
import { attachRole } from "../../../src/platform/host/role.ts";
import { buildEraseConfirmSpec, reviewedErase } from "../../../src/modules/store/erase/dialog.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { createTaskModule } from "../../../src/modules/task/index.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { screens, state } from "../../../src/ui/index.ts";
import type { Screens } from "../../../src/ui/host.ts";
import { domHost } from "../../ui/dom-host.ts";
import { keysOf, newKeys } from "../../kernel/store/adapter.ts";
import { Disk, hash, random, Time, type File } from "../../kernel/store/disk.ts";

const taskBase = { status: "todo", priority: "none", rank: "", archived: false } as const;

const decisionRecords = contract({
  id: "decision",
  name: { en: "Decisions", zh: "决策" },
  what: { en: "Test decisions", zh: "测试决策" },
  collections: [decisions],
});

const stubDeps: Module[] = [
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: anchorModule, load: () => import("../../../src/modules/anchor/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: documentModule, load: () => import("../../../src/modules/document/index.ts") },
];

const testIdentityContract = contract({
  id: "identity",
  name: { en: "Identity", zh: "身份" },
  what: { en: "Test identity", zh: "测试身份" },
  gives: [give(identityReads, { id: "identity.reads", feature: "identity.me", data: {} })],
});

function allDiskContents(disk: Disk, local: Disk): string[] {
  return [...disk.data.values(), ...local.data.values()];
}

function hasTextAnywhere(disk: Disk, local: Disk, needle: string): boolean {
  return allDiskContents(disk, local).some(body => body.includes(needle));
}

async function openSolo(
  t: TestContext,
  options: {
    seed?: number;
    disk?: Disk;
    local?: Disk;
    clock?: Time;
    carrierKind?: "none" | "git";
    withUi?: boolean;
  } = {},
) {
  const disk = options.disk ?? new Disk();
  const local = options.local ?? new Disk();
  const clock = options.clock ?? new Time();
  const pick = random(options.seed ?? 701);
  const pair = await newKeys();
  const keys = keysOf(pair, () => pair);
  const dom = options.withUi ? domHost() : undefined;
  const carrier: Host["carrier"] = {
    kind: options.carrierKind ?? "none",
    most: 5_000_000,
    carries: () => ({ yes: true }),
    arrived: () => "yes",
    nudge() {},
  };
  let orbit!: Orbit;
  const ui = dom
    ? ({
        host: dom.host,
        get here() { return dom.ground; },
        note: state(null),
        notes: { picked: () => null, cursor: () => null, text: async () => null, show: async () => "shown" as const },
        stay: (signal: AbortSignal) => orbit.stay(orbit.me, signal),
        pressed: () => orbit.press(),
        again() {},
        open: async () => {},
        lines: () => [],
      } as unknown as Screens)
    : undefined;
  const mods: Module[] = [
    ...stubDeps,
    { of: taskModule, load: async () => ({ default: createTaskModule() }) },
    { of: commentModule, load: async () => ({ default: createCommentModule() }) },
    { of: decisionRecords, load: async () => ({ default: implement(decisionRecords, () => ({})) }) },
    { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
  ];
  orbit = await Orbit.open(
    {
      disk,
      local,
      clock,
      keys,
      carrier,
      privacy: { tell() {} },
      hash: async s => hash(s),
      random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
    },
    mods,
    {
      workspace: { kind: "solo", name: "Vault" },
      person: "ann",
      environment: {
        device: "computer",
        ...(options.carrierKind === "git" ? { carrier: "git" } : {}),
      },
      ...(ui ? { services: [offer(screens, ui)] } : {}),
    },
  );
  t.after(async () => {
    await orbit.close();
    dom?.dispose();
  });
  await orbit.caughtUp();
  await orbit.part("task").start();
  await orbit.part("comment").start();
  await orbit.part("decision").start();
  await orbit.part("store").start();
  await orbit.still();
  return { orbit, disk, local, clock, dom };
}

function teamWorld(t: TestContext) {
  const trusted = new Map<string, { person: string; device: string; open: string }>();
  const names = new Map<string, string>([["ann", "Ann"], ["bob", "Bob"], ["admin", "Admin"]]);
  let seed = 800;
  return async (person: string, options: { admin?: string } = {}) => {
    const disk = new Disk();
    const local = new Disk();
    const clock = new Time();
    const pair = await newKeys();
    const pick = random(++seed);
    let selfDevice = "";
    const rawKeys = keysOf(pair, (id, act) => {
      const known = trusted.get(id);
      return known?.person === act.by.person && known.device === act.device ? known : undefined;
    });
    const keys: Keys = {
      id: rawKeys.id,
      sign: rawKeys.sign,
      async check(text, seal, act, vouches) {
        const known = trusted.get(seal.seal);
        const allowed = seal.seal === pair.id
          ? act.by.person === person && (!selfDevice || act.device === selfDevice)
          : vouches
            ? vouches(seal.seal, act.device, act.by.person)
            : known?.person === act.by.person && known?.device === act.device;
        if (!allowed) return false;
        return rawKeys.check(text, seal, act);
      },
    };
    const pending = new Set<string>();
    const identityMod: Module = {
      of: testIdentityContract,
      load: async () => ({
        default: implement(testIdentityContract, context => {
          const reads: IdentityReads = {
            here: () => ({
              device: context.device, key: pair.id, code: null, person: context.me,
              called: names.get(context.me) ?? context.me, name: names.get(context.me) ?? context.me,
              agents: [], sure: true, restoredConflict: false, stoppedBy: [], stoppedKeys: [], waiting: 0, others: [],
            }),
            localAgents: () => [],
            owner: () => null,
            proof: proofStandIn(wrote => pending.has(wrote.by?.person ?? "") ? "unknown" : "proven"),
            byline: wrote => {
              const p = wrote.by?.person ?? null;
              if (p && pending.has(p)) return { name: "", person: null, agent: null, sure: "open", you: false };
              return { name: (p && names.get(p)) || p || "", person: p, agent: null, sure: "known", you: p === context.me };
            },
            who: id => id,
            author: wrote => wrote.by?.person ?? null,
            mine: () => [context.me],
            places: () => [],
            verify: async () => ({ ok: false, why: "broken" }),
            isHere: () => false,
            answers: () => false,
            mayAsk: async () => ({ ok: false, why: "off" }),
            vouches: (key, device, who) => {
              const known = trusted.get(key);
              return known?.person === who && known?.device === device;
            },
            wasVouched: (key, device, who) => {
              const known = trusted.get(key);
              return known?.person === who && known?.device === device;
            },
          };
          return { gives: { "identity.reads": reads } };
        }),
      }),
    };
    const git: GuardGit = {
      replayMaintainers: async () => ({
        verified: true,
        genesis: "a".repeat(40),
        maintainers: options.admin ? [options.admin] : [],
        diverged: false,
        terms: [],
      }),
      signerStatus: async () => { throw new Error("unused"); },
      verifyTeamFile: async () => { throw new Error("unused"); },
      syncPreCommitHook: async () => { throw new Error("unused"); },
      checkBinaryAttributes: async () => [],
      sortPrivate: async () => ({ moved: [], removed: [], secrets: 0, waiting: 0, failed: 0 }),
    };
    const mods: Module[] = [
      ...stubDeps,
      identityMod,
      { of: taskModule, load: async () => ({ default: createTaskModule() }) },
      { of: commentModule, load: async () => ({ default: createCommentModule() }) },
      { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") },
      { of: storeModule, load: () => import("../../../src/modules/store/index.ts") },
    ];
    const orbit = await Orbit.open(
      {
        disk,
        local,
        clock,
        keys,
        privacy: { tell() {} },
        hash: async s => hash(s),
        random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
      },
      mods,
      {
        workspace: { kind: "team", name: "Team" },
        person,
        services: options.admin ? [offer(guardGit, git)] : [],
      },
    );
    const roleStop = new AbortController();
    attachRole(orbit, roleStop.signal);
    t.after(async () => { roleStop.abort(); await orbit.close(); });
    selfDevice = orbit.store.device;
    trusted.set(pair.id, { person, device: orbit.store.device, open: pair.open });
    await orbit.caughtUp();
    await orbit.part("guard").start();
    await orbit.part("task").start();
    await orbit.part("comment").start();
    await orbit.part("store").start();
    await orbit.still();
    const files = (): File[] => [...disk.data].filter(([name]) => name.startsWith("log/") && name.endsWith(".jsonl"));
    const receive = async (batch: readonly File[]) => {
      for (const [name, raw] of batch) disk.data.set(name, raw);
      disk.notify();
      await orbit.still();
    };
    return { orbit, disk, local, files, receive, pending };
  };
}

test("erasing a task with two threads, replies and a soft-deleted comment removes all words (Git off and after restart) while keeping a sibling task whole", { tags: ["store.erase-shared"] }, async t => {
  const { orbit, disk, local } = await openSolo(t, { seed: 711, carrierKind: "none" });
  const taskTable = orbit.store.table(tasks);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "tasks.create",
    do: [
      taskTable.change("task:doomed", { title: "DOOMED-TASK-TITLE", description: "DOOMED-TASK-BODY", ...taskBase }, true),
      taskTable.change("task:kept", { title: "KEPT-TASK-TITLE", description: "Keep this intact", ...taskBase }, true),
    ],
  });
  const t1 = await orbit.me.call(createComment, { on: { item: "task:doomed" }, text: "DOOMED-COMMENT-ONE" });
  const r1 = await orbit.me.call(replyTo, { thread: t1.out.thread, after: t1.out.comment, text: "DOOMED-REPLY-TWO" });
  const t2 = await orbit.me.call(createComment, { on: { item: "task:doomed" }, text: "DOOMED-THREAD-TWO" });
  const softDel = await orbit.me.call(replyTo, { thread: t2.out.thread, text: "DOOMED-SOFT-DELETED" });
  await orbit.me.call(deleteComment, { comment: softDel.out.comment }, {
    expect: [orbit.me.get(comments, softDel.out.comment)!.$.revision, orbit.me.get(threads, t2.out.thread)!.$.revision],
  });
  const keptComment = await orbit.me.call(createComment, { on: { item: "task:kept" }, text: "KEPT-COMMENT-SAFE" });
  const replyDraftParts = draftOf("ann", { reply: t1.out.thread });
  await orbit.me.call(setDraft, {
    draft: "draft:reply-on-doomed",
    module: "comment",
    parts: [...replyDraftParts],
    preview: "DOOMED-DRAFT-TEXT",
    text: "DOOMED-DRAFT-TEXT",
  });
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:doomed" }] })).out;
  const erasedKeys = new Set(preview.items.map(item => item.key));
  ok(erasedKeys.has("task:doomed"));
  ok(erasedKeys.has(t1.out.thread));
  ok(erasedKeys.has(t1.out.comment));
  ok(erasedKeys.has(r1.out.comment));
  ok(erasedKeys.has(t2.out.thread));
  ok(erasedKeys.has(t2.out.comment));
  ok(erasedKeys.has(softDel.out.comment), "soft-deleted comment goes along");
  strictEqual(erasedKeys.has("task:kept"), false);
  strictEqual(erasedKeys.has(keptComment.out.comment), false);

  const spec = buildEraseConfirmSpec(preview, { onConfirm: () => {} });
  match(spec.title[1], /and 4 comments/);
  match(spec.title[0], /及 4 条评论/);
  deepStrictEqual(spec.items, ["DOOMED-TASK-TITLE"]);

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  strictEqual([...orbit.me.all(drafts)].length, 0, "reply draft on erased thread is scrubbed");
  for (const needle of ["DOOMED-TASK-TITLE", "DOOMED-TASK-BODY", "DOOMED-COMMENT-ONE", "DOOMED-REPLY-TWO", "DOOMED-THREAD-TWO", "DOOMED-SOFT-DELETED", "DOOMED-DRAFT-TEXT"]) {
    strictEqual(hasTextAnywhere(disk, local, needle), false, needle + " must be gone from every file");
  }
  ok(hasTextAnywhere(disk, local, "KEPT-TASK-TITLE"));
  ok(hasTextAnywhere(disk, local, "KEPT-COMMENT-SAFE"));

  const reopened = await openSolo(t, { seed: 712, disk: disk.fork(), local: local.fork(), carrierKind: "none" });
  for (const needle of ["DOOMED-TASK-TITLE", "DOOMED-COMMENT-ONE", "DOOMED-REPLY-TWO", "DOOMED-THREAD-TWO", "DOOMED-SOFT-DELETED"]) {
    strictEqual(hasTextAnywhere(reopened.disk, reopened.local, needle), false, needle + " must stay gone after restart");
  }
  strictEqual(reopened.orbit.store.table(tasks).get("task:kept")?.title, "KEPT-TASK-TITLE");
  strictEqual(reopened.orbit.store.table(comments).get(keptComment.out.comment)?.said.text, "KEPT-COMMENT-SAFE");
});

test("erasing a task with comments with Git on warns about Git history and removes all words from current log files", { tags: ["store.erase-shared"] }, async t => {
  const { orbit, disk, local } = await openSolo(t, { seed: 721, carrierKind: "git" });
  const taskTable = orbit.store.table(tasks);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "tasks.create",
    do: [
      taskTable.change("task:git-doomed", { title: "GIT-DOOMED-TASK", ...taskBase }, true),
      taskTable.change("task:git-kept", { title: "GIT-KEPT-TASK", ...taskBase }, true),
    ],
  });
  await orbit.me.call(createComment, { on: { item: "task:git-doomed" }, text: "GIT-DOOMED-COMMENT" });
  await orbit.me.call(createComment, { on: { item: "task:git-kept" }, text: "GIT-KEPT-COMMENT" });
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:git-doomed" }] })).out;
  ok(preview.limits.some(limit => limit.kind === "git-history"));
  const spec = buildEraseConfirmSpec(preview, { onConfirm: () => {} });
  match(spec.title[1], /and 1 comment/);

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  strictEqual(hasTextAnywhere(disk, local, "GIT-DOOMED-TASK"), false);
  strictEqual(hasTextAnywhere(disk, local, "GIT-DOOMED-COMMENT"), false);
  ok(hasTextAnywhere(disk, local, "GIT-KEPT-TASK"));
  ok(hasTextAnywhere(disk, local, "GIT-KEPT-COMMENT"));
});

test("erasing one comment takes its replies along without touching parent, sibling or task", { tags: ["store.erase-shared"] }, async t => {
  const { orbit, disk, local } = await openSolo(t, { seed: 731, carrierKind: "none" });
  const taskTable = orbit.store.table(tasks);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "tasks.create",
    do: [taskTable.change("task:parent", { title: "PARENT-TASK-STAYS", ...taskBase }, true)],
  });
  const root = await orbit.me.call(createComment, { on: { item: "task:parent" }, text: "ROOT-COMMENT-STAYS" });
  const branch = await orbit.me.call(replyTo, { thread: root.out.thread, after: root.out.comment, text: "BRANCH-COMMENT-GOES" });
  const leaf = await orbit.me.call(replyTo, { thread: root.out.thread, after: branch.out.comment, text: "LEAF-REPLY-GOES" });
  const sibling = await orbit.me.call(replyTo, { thread: root.out.thread, text: "SIBLING-COMMENT-STAYS" });
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: comments.id, key: branch.out.comment }] })).out;
  deepStrictEqual(preview.items.map(i => i.key).sort(), [branch.out.comment, leaf.out.comment].sort());
  const spec = buildEraseConfirmSpec(preview, { onConfirm: () => {} });
  match(spec.title[1], /and 1 reply/);
  match(spec.title[0], /及 1 条回复/);

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  strictEqual(hasTextAnywhere(disk, local, "BRANCH-COMMENT-GOES"), false);
  strictEqual(hasTextAnywhere(disk, local, "LEAF-REPLY-GOES"), false);
  strictEqual(orbit.store.table(tasks).get("task:parent")?.title, "PARENT-TASK-STAYS");
  strictEqual(orbit.store.table(comments).get(root.out.comment)?.said.text, "ROOT-COMMENT-STAYS");
  strictEqual(orbit.store.table(comments).get(sibling.out.comment)?.said.text, "SIBLING-COMMENT-STAYS");
});

test("erasing a private decision takes its comments and replies along", { tags: ["store.erase-private"] }, async t => {
  const { orbit, disk, local } = await openSolo(t, { seed: 741, carrierKind: "none" });
  const decisionTable = orbit.store.table(decisions);
  const threadTable = orbit.store.table(threads);
  const commentTable = orbit.store.table(comments);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "decision.create",
    do: [decisionTable.change("decision:priv1", {
      question: "SECRET-DECISION-Q",
      several: false,
      own: false,
      majority: false,
      priority: "none",
      archived: false,
    }, true)],
  }, undefined, undefined, true);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "comment.create",
    do: [
      threadTable.change("thread:dec1", { on: "decision:priv1", anchors: [], last: "comment:dec1", covered: {} }, true),
      commentTable.change("comment:dec1", { thread: "thread:dec1", after: null, said: { text: "DECISION-COMMENT-SECRET", names: [] } }, true),
    ],
  }, undefined, undefined, true);
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "comment.reply",
    do: [
      commentTable.change("comment:dec2", { thread: "thread:dec1", after: "comment:dec1", said: { text: "DECISION-REPLY-SECRET", names: [] } }, true),
    ],
  }, undefined, undefined, true);
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: decisions.id, key: "decision:priv1" }] })).out;
  strictEqual(preview.scope, "private");
  deepStrictEqual(preview.items.map(i => i.key).sort(), ["comment:dec1", "comment:dec2", "decision:priv1", "thread:dec1"]);
  const spec = buildEraseConfirmSpec(preview, { onConfirm: () => {} });
  match(spec.title[1], /and 2 comments/);

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();

  for (const needle of ["SECRET-DECISION-Q", "DECISION-COMMENT-SECRET", "DECISION-REPLY-SECRET"]) {
    strictEqual(hasTextAnywhere(disk, local, needle), false, needle + " must be gone");
  }
});

test("in a team, a colleague's comment stays and is named with count and author while the author's task and comment are erased; a new comment in between stops with stale", { tags: ["store.erase-shared"] }, async t => {
  const open = teamWorld(t);
  const ann = await open("ann", { admin: "admin" });
  const bob = await open("bob", { admin: "admin" });

  await ann.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "tasks.create",
    do: [ann.orbit.store.table(tasks).change("task:team1", { title: "ANN-TEAM-TASK", ...taskBase }, true)],
  });
  await ann.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "comment.create",
    do: [
      ann.orbit.store.table(threads).change("thread:team1", { on: "task:team1", anchors: [], last: "comment:ann1", covered: {} }, true),
      ann.orbit.store.table(comments).change("comment:ann1", { thread: "thread:team1", after: null, said: { text: "ANN-OWN-COMMENT", names: [] } }, true),
    ],
  });
  await bob.receive(ann.files());

  await bob.orbit.store.commit({
    by: { person: "bob" },
    via: "window",
    op: "comment.reply",
    do: [
      bob.orbit.store.table(comments).change("comment:bob1", { thread: "thread:team1", after: "comment:ann1", said: { text: "BOB-COLLEAGUE-WORD", names: [] } }, true),
    ],
  });
  await ann.receive(bob.files());

  const preview = (await ann.orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:team1" }] })).out;
  const erasedKeys = new Set(preview.items.map(i => i.key));
  ok(erasedKeys.has("task:team1"));
  ok(erasedKeys.has("comment:ann1"));
  strictEqual(erasedKeys.has("comment:bob1"), false, "Bob's comment is not erased by Ann");
  strictEqual(erasedKeys.has("thread:team1"), false, "thread holding Bob's comment stays so Bob's comment is not orphaned");

  const rightsStaying = preview.staying?.find(entry => entry.kind === "comments" && entry.why === "rights");
  ok(rightsStaying, "preview names staying colleague comments");
  strictEqual(rightsStaying.count, 1);
  deepStrictEqual(rightsStaying.by, ["Bob"]);

  ann.pending.add("bob");
  const pending = (await ann.orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:team1" }] })).out;
  deepStrictEqual(pending.items.map(item => item.key), preview.items.map(item => item.key));
  deepStrictEqual(pending.stayingTargets, preview.stayingTargets);
  const unnamed = pending.staying?.find(entry => entry.kind === "comments" && entry.why === "rights");
  ok(unnamed);
  strictEqual(unnamed.count, 1);
  strictEqual(unnamed.by, undefined);
  ann.pending.delete("bob");

  const spec = buildEraseConfirmSpec(preview, { onConfirm: () => {} });
  match(spec.title[1], /and 1 comment/);
  match(spec.says[1], /1 comment by Bob/);
  match(spec.says[0], /Bob 的 1 条评论/);

  await bob.orbit.store.commit({
    by: { person: "bob" },
    via: "window",
    op: "comment.reply",
    do: [
      bob.orbit.store.table(comments).change("comment:bob2", { thread: "thread:team1", after: "comment:ann1", said: { text: "BOB-LATE-COMMENT", names: [] } }, true),
    ],
  });
  await ann.receive(bob.files());

  await rejects(
    Promise.resolve(ann.orbit.me.call(eraseNow, reviewedErase(preview), { press: ann.orbit.press() })),
    { code: "stale" },
    "a new comment arriving after preview stops the erase",
  );

  const freshPreview = (await ann.orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:team1" }] })).out;
  const freshRights = freshPreview.staying?.find(entry => entry.kind === "comments" && entry.why === "rights");
  strictEqual(freshRights?.count, 2);
  deepStrictEqual(freshRights?.by, ["Bob"]);

  await ann.orbit.me.call(eraseNow, reviewedErase(freshPreview), { press: ann.orbit.press() });
  await ann.orbit.still();

  strictEqual(hasTextAnywhere(ann.disk, ann.local, "ANN-TEAM-TASK"), false);
  strictEqual(hasTextAnywhere(ann.disk, ann.local, "ANN-OWN-COMMENT"), false);
  strictEqual(ann.orbit.store.table(comments).get("comment:bob1")?.said.text, "BOB-COLLEAGUE-WORD");
  strictEqual(ann.orbit.store.table(comments).get("comment:bob2")?.said.text, "BOB-LATE-COMMENT");
  ok(ann.orbit.store.table(threads).get("thread:team1"), "thread stays for Bob's comments");

  const admin = await open("admin", { admin: "admin" });
  await ann.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "tasks.create",
    do: [ann.orbit.store.table(tasks).change("task:team2", { title: "ANN-ADMIN-ERASE", ...taskBase }, true)],
  });
  await ann.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "comment.create",
    do: [
      ann.orbit.store.table(threads).change("thread:team2", { on: "task:team2", anchors: [], last: "comment:ann2", covered: {} }, true),
      ann.orbit.store.table(comments).change("comment:ann2", { thread: "thread:team2", after: null, said: { text: "ANN-C2", names: [] } }, true),
    ],
  });
  await bob.receive(ann.files());
  await bob.orbit.store.commit({
    by: { person: "bob" },
    via: "window",
    op: "comment.reply",
    do: [bob.orbit.store.table(comments).change("comment:bob3", { thread: "thread:team2", after: "comment:ann2", said: { text: "BOB-ADMIN-ERASED", names: [] } }, true)],
  });
  await admin.receive([...ann.files(), ...bob.files()]);
  const adminPreview = (await admin.orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:team2" }] })).out;
  deepStrictEqual(adminPreview.items.map(i => i.key).sort(), ["comment:ann2", "comment:bob3", "task:team2", "thread:team2"]);
  strictEqual(adminPreview.staying, undefined);
  await admin.orbit.me.call(eraseNow, reviewedErase(adminPreview), { press: admin.orbit.press() });
  await admin.orbit.still();
  strictEqual(admin.orbit.store.isErased(comments.id, "comment:bob3"), true);
  strictEqual(admin.orbit.store.table(comments).get("comment:bob3"), undefined);
  await bob.receive(admin.files());
  strictEqual(hasTextAnywhere(bob.disk, bob.local, "BOB-ADMIN-ERASED"), false);

  await ann.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "tasks.create",
    do: [ann.orbit.store.table(tasks).change("task:team-many", { title: "ANN-MANY-COLLEAGUE", ...taskBase }, true)],
  });
  await bob.receive(ann.files());
  await bob.orbit.store.commit({
    by: { person: "bob" },
    via: "window",
    op: "comment.create",
    do: [bob.orbit.store.table(threads).change("thread:team-many", { on: "task:team-many", anchors: [], last: null, covered: {} }, true)],
  });
  for (let start = 0; start < eraseLimits.maxTargets + 5; start += 100) {
    const batch = [];
    for (let i = start; i < Math.min(start + 100, eraseLimits.maxTargets + 5); i++) {
      batch.push(bob.orbit.store.table(comments).change("comment:bob-many-" + i, { thread: "thread:team-many", after: null, said: { text: "bm" + i, names: [] } }, true));
    }
    await bob.orbit.store.commit({ by: { person: "bob" }, via: "window", op: "comment.reply", do: batch });
  }
  await ann.receive(bob.files());
  const manyPreview = (await ann.orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:team-many" }] })).out;
  deepStrictEqual(manyPreview.items.map(i => i.key), ["task:team-many"]);
  strictEqual(manyPreview.staying?.find(s => s.kind === "comments" && s.why === "rights")?.count, eraseLimits.maxTargets + 5);
  await ann.orbit.me.call(eraseNow, reviewedErase(manyPreview), { press: ann.orbit.press() });
  await ann.orbit.still();
  strictEqual(hasTextAnywhere(ann.disk, ann.local, "ANN-MANY-COLLEAGUE"), false);
});

test("mixed-scope comment stays named, subtasks/linked tasks/notes stay named, >500 comments gives actionable refusal, and dialog focuses Cancel", { tags: ["store.erase-dialog"] }, async t => {
  const { orbit, disk, local, dom } = await openSolo(t, { seed: 751, carrierKind: "none", withUi: true });
  const taskTable = orbit.store.table(tasks);
  const threadTable = orbit.store.table(threads);
  const commentTable = orbit.store.table(comments);

  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "tasks.create",
    do: [
      taskTable.change("task:main", { title: "MAIN-SHARED-TASK", "files/file:note1": "file:note1", "related/task:linked": "task:linked", ...taskBase }, true),
      taskTable.change("task:sub", { title: "SUBTASK-STAYS", parent: "task:main", ...taskBase }, true),
      taskTable.change("task:linked", { title: "LINKED-TASK-STAYS", ...taskBase }, true),
    ],
  });
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "comment.create",
    do: [
      threadTable.change("thread:priv-on-shared", { on: "task:main", anchors: [], last: "comment:priv1", covered: {} }, true),
      commentTable.change("comment:priv1", { thread: "thread:priv-on-shared", after: null, said: { text: "PRIVATE-ON-SHARED-STAYS", names: [] } }, true),
    ],
  }, undefined, undefined, true);
  await orbit.still();

  const preview = (await orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:main" }] })).out;
  strictEqual(preview.scope, "shared");
  deepStrictEqual(preview.items.map(i => i.key), ["task:main"]);
  ok(preview.staying?.some(s => s.kind === "comments" && s.why === "scope" && s.count === 1));
  ok(preview.staying?.some(s => s.kind === "subtasks" && s.why === "own" && s.count === 1));
  ok(preview.staying?.some(s => s.kind === "linked-tasks" && s.why === "own" && s.count === 1));
  ok(preview.staying?.some(s => s.kind === "notes" && s.why === "own" && s.count === 1));

  const spec = buildEraseConfirmSpec(preview, { onConfirm: () => {} });
  match(spec.says[1], /1 subtask will stay/);
  match(spec.says[1], /1 linked task will stay/);
  match(spec.says[1], /1 linked note will stay/);
  match(spec.says[1], /1 comment in another privacy scope will stay/);

  await orbit.me.call(openErase, { item: "task:main" }, { press: orbit.press() });
  dom!.flushFrames();
  const dialog = dom!.win.document.querySelector('[role="alertdialog"]');
  ok(dialog, "confirm dialog opened");
  const buttons = [...dialog.querySelectorAll("button")];
  const cancelBtn = buttons.find(b => b.textContent?.includes("Cancel"));
  const eraseBtn = buttons.find(b => b.textContent?.includes("Erase for good"));
  ok(cancelBtn && eraseBtn);
  strictEqual(dom!.win.document.activeElement, cancelBtn, "Cancel has focus at opening");
  ok(dom!.win.document.activeElement !== eraseBtn, "Erase button never has focus at opening");
  cancelBtn.click();
  dom!.flushFrames();

  await orbit.me.call(eraseNow, reviewedErase(preview), { press: orbit.press() });
  await orbit.still();
  strictEqual(hasTextAnywhere(disk, local, "MAIN-SHARED-TASK"), false);
  strictEqual(orbit.store.table(tasks).get("task:sub")?.title, "SUBTASK-STAYS");
  strictEqual(orbit.store.table(tasks).get("task:linked")?.title, "LINKED-TASK-STAYS");
  strictEqual(orbit.store.table(comments).get("comment:priv1")?.said.text, "PRIVATE-ON-SHARED-STAYS");

  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "tasks.create",
    do: [taskTable.change("task:huge", { title: "HUGE-TASK", ...taskBase }, true)],
  });
  await orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "comment.create",
    do: [threadTable.change("thread:huge", { on: "task:huge", anchors: [], last: null, covered: {} }, true)],
  });
  const total = eraseLimits.maxTargets + 5;
  for (let start = 0; start < total; start += 100) {
    const batch = [];
    for (let i = start; i < Math.min(start + 100, total); i++) {
      batch.push(commentTable.change("comment:huge-" + i, { thread: "thread:huge", after: null, said: { text: "c" + i, names: [] } }, true));
    }
    await orbit.store.commit({ by: { person: "ann" }, via: "window", op: "comment.reply", do: batch });
  }
  await orbit.still();

  await rejects(
    Promise.resolve(orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:huge" }] })),
    (err: unknown) => {
      const e = err as { code?: string; message?: string };
      strictEqual(e.code, "too-many");
      match(e.message ?? "", /500/);
      match(e.message ?? "", /comments/i);
      return true;
    },
  );
});

test("previewErase without private access hides private comments and private subtasks completely while the person still sees them as staying", { tags: ["store.erase-dialog"] }, async t => {
  const open = teamWorld(t);
  const ann = await open("ann", { admin: "admin" });
  const taskTable = ann.orbit.store.table(tasks);
  const threadTable = ann.orbit.store.table(threads);
  const commentTable = ann.orbit.store.table(comments);

  await ann.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "tasks.create",
    do: [taskTable.change("task:shared-mix", { title: "SHARED-TASK-MIX", ...taskBase }, true)],
  });
  await ann.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "comment.create",
    do: [
      threadTable.change("thread:shared-mix", { on: "task:shared-mix", anchors: [], last: "comment:shared-mix", covered: {} }, true),
      commentTable.change("comment:shared-mix", { thread: "thread:shared-mix", after: null, said: { text: "SHARED-VISIBLE-COMMENT", names: [] } }, true),
    ],
  });
  await ann.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "comment.create",
    do: [
      threadTable.change("thread:priv-mix", { on: "task:shared-mix", anchors: [], last: "comment:priv-mix", covered: {} }, true),
      commentTable.change("comment:priv-mix", { thread: "thread:priv-mix", after: null, said: { text: "PRIVATE-SECRET-COMMENT", names: [] } }, true),
    ],
  }, undefined, undefined, true);
  await ann.orbit.store.commit({
    by: { person: "ann" },
    via: "window",
    op: "tasks.create",
    do: [taskTable.change("task:priv-sub", { title: "PRIVATE-SUBTASK", parent: "task:shared-mix", ...taskBase }, true)],
  }, undefined, undefined, true);
  await ann.orbit.still();

  const noPrivateCaller = ann.orbit.as({ person: "admin" }, "window");
  const restrictedPreview = (await noPrivateCaller.call(previewErase, { targets: [{ of: tasks.id, key: "task:shared-mix" }] })).out;
  deepStrictEqual(restrictedPreview.items.map(i => i.key).sort(), ["comment:shared-mix", "task:shared-mix", "thread:shared-mix"]);
  strictEqual(restrictedPreview.staying, undefined, "no private comment count, author or private subtask leaks");
  deepStrictEqual(restrictedPreview.stayingTargets, [], "no private keys leak in stayingTargets");
  const serialized = JSON.stringify(restrictedPreview);
  strictEqual(serialized.includes("priv-mix"), false);
  strictEqual(serialized.includes("priv-sub"), false);
  strictEqual(serialized.includes("Ann"), false);

  const agentCaller = ann.orbit.as({ person: "ann", agent: { id: "helper" } }, "agent");
  await rejects(
    Promise.resolve(agentCaller.call(previewErase, { targets: [{ of: tasks.id, key: "task:shared-mix" }] })),
    { code: "not-allowed" },
  );

  const personPreview = (await ann.orbit.me.call(previewErase, { targets: [{ of: tasks.id, key: "task:shared-mix" }] })).out;
  deepStrictEqual(personPreview.items.map(i => i.key).sort(), ["comment:shared-mix", "task:shared-mix", "thread:shared-mix"]);
  ok(personPreview.staying?.some(s => s.kind === "comments" && s.why === "scope" && s.count === 1));
  ok(personPreview.staying?.some(s => s.kind === "subtasks" && s.why === "own" && s.count === 1));
  ok(personPreview.stayingTargets?.some(s => s.key === "comment:priv-mix"));
});
