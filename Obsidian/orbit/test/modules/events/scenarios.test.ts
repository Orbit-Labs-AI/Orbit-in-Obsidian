import assert from "node:assert/strict";
import { test } from "node:test";
import {
  collection, contract, event, filesChanged, implement, looking, operation, Orbit, shape, switchModule, text, writes,
  type Eye, type FileChange, type Happened, type Module, type Tx,
} from "../../../src/kernel/index.ts";
import { createTestServices } from "../../kit/services/index.ts";
import { commentToTask, comments, postComment, posted } from "../../kit/world/contracts/comments.ts";
import { changeTask, createTask, created, tasks } from "../../kit/world/contracts/tasks.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const words = { en: "Events", zh: "事件" };
const sorted = (paths: readonly string[]) => [...paths].sort();
const changedPaths = (change: FileChange) => [
  ...change.files.map(file => `${file.is}:${file.path}`),
  ...change.moved.map(move => `move:${move.from}->${move.to}`),
];
const touched = (change: FileChange, prefix: string) => [
  ...change.files.filter(file => file.path.startsWith(prefix)).map(file => `${file.is}:${file.path}`),
  ...change.moved.flatMap(move => [
    ...(move.from.startsWith(prefix) ? [`from:${move.from}`] : []),
    ...(move.to.startsWith(prefix) ? [`to:${move.to}`] : []),
  ]),
];

test("file path changes reach only matching subscribers, survive a faulty listener, and stop cleanly when unsubscribed", { tags: ["events.changed-paths"] }, async () => {
  const world = new World(31), mac = new Device(world, []);
  const kit = createTestServices({ clock: mac.clock });
  kit.files.seed("projects", null);
  kit.files.seed("projects/alpha", null);
  kit.files.seed("projects/beta", null);
  kit.files.seed("inbox", null);
  kit.files.seed("projects/alpha/plan.md", "v1");
  kit.files.seed("projects/beta/notes.md", "n1");
  kit.files.seed("inbox/loose.md", "l1");

  const raw: string[][] = [], alpha: string[][] = [], beta: string[][] = [];
  const of = contract({ id: "paths", name: words });
  const part: Module = {
    of,
    load: async () => ({
      default: implement(of, context => {
        context.hear(filesChanged, change => { raw.push(sorted(changedPaths(change))); });
        context.hear(filesChanged, change => {
          if (changedPaths(change).some(path => path.endsWith(":inbox/loose.md"))) throw new Error("bad path subscriber");
        });
        return {};
      }),
    }),
  };
  const orbit = await world.finish(Orbit.open(mac.host(), [...kit.modules, part], kit.setup({ person: "me", workspace: { kind: "solo", name: "" } })));
  try {
    await world.finish(orbit.caughtUp());
    await world.finish(kit.attach(orbit));
    await world.finish(orbit.part("paths").start());

    const alphaStop = new AbortController(), betaStop = new AbortController();
    const alphaStay = orbit.stay(orbit.me, alphaStop.signal), betaStay = orbit.stay(orbit.me, betaStop.signal);
    alphaStay.on(filesChanged, change => { const hits = touched(change, "projects/alpha/"); if (hits.length) alpha.push(sorted(hits)); });
    betaStay.on(filesChanged, change => { const hits = touched(change, "projects/beta/"); if (hits.length) beta.push(sorted(hits)); });
    const listeners = orbit.count()["hears"]!;
    assert.equal(listeners, 4);

    kit.files.put("projects/alpha/plan.md", "v2");
    kit.files.put("inbox/loose.md", "l2");
    kit.files.put("projects/beta/notes.md", "n2");
    kit.files.flush();
    await world.run();
    assert.deepEqual(raw.at(-1), sorted(["changed:projects/alpha/plan.md", "changed:inbox/loose.md", "changed:projects/beta/notes.md"]));
    assert.deepEqual(alpha, [["changed:projects/alpha/plan.md"]]);
    assert.deepEqual(beta, [["changed:projects/beta/notes.md"]]);
    assert.ok(orbit.problems.some(problem => problem.where === "host.filesChanged" && String(problem.error).includes("bad path subscriber")));

    kit.files.rename("projects/alpha/plan.md", "projects/alpha/plan-v2.md");
    kit.files.flush();
    await world.run();
    assert.deepEqual(raw.at(-1), ["move:projects/alpha/plan.md->projects/alpha/plan-v2.md"]);
    assert.deepEqual(alpha.at(-1), sorted(["from:projects/alpha/plan.md", "to:projects/alpha/plan-v2.md"]));
    assert.deepEqual(beta, [["changed:projects/beta/notes.md"]]);

    kit.files.rename("projects/beta/notes.md", "projects/alpha/imported.md");
    kit.files.flush();
    await world.run();
    assert.deepEqual(raw.at(-1), ["move:projects/beta/notes.md->projects/alpha/imported.md"]);
    assert.deepEqual(alpha.at(-1), ["to:projects/alpha/imported.md"]);
    assert.deepEqual(beta.at(-1), ["from:projects/beta/notes.md"]);

    kit.files.remove("projects/alpha/plan-v2.md");
    kit.files.remove("inbox/loose.md");
    kit.files.flush();
    await world.run();
    assert.deepEqual(raw.at(-1), sorted(["deleted:projects/alpha/plan-v2.md", "deleted:inbox/loose.md"]));
    assert.deepEqual(alpha.at(-1), ["deleted:projects/alpha/plan-v2.md"]);
    assert.equal(beta.length, 2);
    assert.equal(orbit.problems.filter(problem => String(problem.error).includes("bad path subscriber")).length, 2);

    const alphaSeen = alpha.length;
    alphaStop.abort();
    assert.equal(orbit.count()["hears"], listeners - 1);
    kit.files.put("projects/alpha/stale.md", "stale");
    kit.files.flush();
    await world.run();
    assert.equal(alpha.length, alphaSeen);
    assert.ok(!alpha.flat().some(path => path.includes("stale")));
    assert.equal(beta.length, 2);
    assert.deepEqual(raw.at(-1), ["created:projects/alpha/stale.md"]);

    const betaSeen = beta.length;
    betaStop.abort();
    assert.equal(orbit.count()["hears"], listeners - 2);
    kit.files.put("projects/beta/final.md", "final");
    kit.files.flush();
    await world.run();
    assert.equal(beta.length, betaSeen);
    assert.deepEqual(raw.at(-1), ["created:projects/beta/final.md"]);
    assert.equal(orbit.count()["hears"], 2);
    assert.equal(world.waiting, 0);
  } finally {
    await world.finish(orbit.close());
    await kit.dispose();
  }
});

const draftWords = { en: "Draft", zh: "草稿" };
const drafts = collection({ id: "stream.drafts", feature: "events.workspace-stream", key: { id: text(40) }, fields: { title: text(120) } });
const drafted = event({ id: "stream.drafted", feature: "events.workspace-stream", name: draftWords, of: drafts, is: "created" });
const composeDraft = operation({
  id: "stream.compose", feature: "events.workspace-stream", does: "write", agent: "may", name: draftWords, what: draftWords,
  input: shape({ title: text(120) }), output: shape({ id: text(40) }), writes: [writes(drafts, { create: true })], says: () => "compose",
});
const brokenDraft = operation({
  id: "stream.broken", feature: "events.workspace-stream", does: "write", agent: "may", name: draftWords, what: draftWords,
  input: shape({ title: text(120) }), output: shape({ id: text(40) }), writes: [writes(drafts, { create: true })], says: () => "break",
});
const draftPart = contract({ id: "drafts", name: draftWords, collections: [drafts], events: [drafted], operations: { composeDraft, brokenDraft } });

interface Note {
  readonly kind: string;
  readonly op: string;
  readonly id: string;
  readonly value: string;
  readonly seen: string;
  readonly act: string;
}

function follower(id: string, notes: Note[]): Module {
  const of = contract({
    id,
    name: words,
    follows: {
      task: { event: created, runs: "everywhere", feature: "task.create", past: true },
      comment: { event: posted, runs: "everywhere", feature: "comment.post", past: true },
      draft: { event: drafted, runs: "everywhere", feature: "events.workspace-stream", past: true },
    },
  });
  const hear = (kind: string) => (happened: Happened<any>) => {
    const set = happened.set as { readonly title?: unknown; readonly text?: unknown };
    const row = happened.now() as { readonly title?: unknown; readonly text?: unknown } | undefined;
    notes.push({
      kind,
      op: happened.operation,
      id: String(happened.record),
      value: String(set.title ?? set.text),
      seen: String(row?.title ?? row?.text),
      act: happened.act.act,
    });
  };
  return {
    of,
    load: async () => ({ default: implement(of, () => ({ follows: { task: hear("task"), comment: hear("comment"), draft: hear("draft") } })) }),
  };
}

test("committed workspace events arrive in commit order across modules, catch up a late follower once, and leak nothing from failed or stopped writes", { tags: ["events.workspace-stream"] }, async () => {
  const world = new World(33), streamed: Note[] = [], caught: Note[] = [];
  const draftModule: Module = {
    of: draftPart,
    load: async () => ({
      default: implement(draftPart, context => {
        return {
          operations: {
            composeDraft: looking({
              async look(_input: { title: string }, eye: Eye) {
                await world.pause(50);
                eye.signal.throwIfAborted();
                return null;
              },
              do(tx: Tx, { title }: { title: string }) { return { id: tx.create(drafts, { title }) }; },
            }),
            brokenDraft(tx: Tx, { title }: { title: string }) {
              tx.create(drafts, { title });
              throw new Error("draft failed after writing");
            },
          },
        };
      }),
    }),
  };
  const mac = new Device(world, [...modules, draftModule, follower("stream", streamed), follower("late", caught)]);
  const orbit = await mac.open();
  try {
    await world.finish(orbit.me.call(switchModule, { module: "late", on: false, for: "person" }, { press: orbit.press() }));

    const stopViews = new AbortController(), stay = orbit.stay(orbit.me, stopViews.signal);
    const taskViews: string[][] = [], commentViews: string[][] = [], draftViews: string[][] = [];
    stay.live(tasks, {}, rows => { taskViews.push(rows.map(row => row.title)); });
    stay.live(comments, {}, rows => { commentViews.push(rows.map(row => row.text)); });
    stay.live(drafts, {}, rows => { draftViews.push(rows.map(row => row.title)); });
    await world.finish(orbit.still());
    taskViews.length = 0;
    commentViews.length = 0;
    draftViews.length = 0;

    const actIds = async () => {
      const ids: string[] = [];
      for await (const batch of orbit.store.log.all()) for (const act of batch) ids.push(act.act);
      return ids;
    };
    const before = await world.finish(actIds());

    const stopDraft = new AbortController();
    const aborted = orbit.me.call(composeDraft, { title: "Cancelled" }, { signal: stopDraft.signal });
    const abortedEnd = aborted.then(() => "done", (error: unknown) => (error as { code?: string }).code);
    await world.run(world.now + 10);
    stopDraft.abort();
    assert.equal(await world.finish(abortedEnd), "cancelled");
    await assert.rejects(world.finish(orbit.me.call(brokenDraft, { title: "Ghost" })), (error: unknown) => (error as { code?: string }).code === "failed");
    await world.finish(orbit.still());
    assert.deepEqual(await world.finish(actIds()), before);
    assert.deepEqual([...orbit.store.table(drafts).all()], []);
    assert.ok(orbit.problems.some(problem => problem.where === "stream.broken" && String(problem.error).includes("draft failed after writing")));
    assert.deepEqual([streamed.length, taskViews.length, commentViews.length, draftViews.length], [0, 0, 0, 0]);

    const firstTask = await world.finish(orbit.me.call(createTask, { title: "Alpha" }));
    await world.finish(orbit.still());
    assert.deepEqual(taskViews.at(-1), ["Alpha"]);
    const comment = await world.finish(orbit.me.call(postComment, { on: "page:x", text: "First note" }));
    await world.finish(orbit.still());
    assert.deepEqual(commentViews.at(-1), ["First note"]);
    const draft = await world.finish(orbit.me.call(composeDraft, { title: "Draft one" }));
    await world.finish(orbit.still());
    assert.deepEqual(draftViews.at(-1), ["Draft one"]);
    const fromComment = await world.finish(orbit.me.call(commentToTask, { id: comment.out.id }));
    await world.finish(orbit.still());
    assert.deepEqual(taskViews.at(-1), ["Alpha", "First note"]);

    const byKind = (notes: readonly Note[]) => ({
      task: notes.filter(note => note.kind === "task").map(({ op, id, value }) => [op, id, value]),
      comment: notes.filter(note => note.kind === "comment").map(({ op, id, value }) => [op, id, value]),
      draft: notes.filter(note => note.kind === "draft").map(({ op, id, value }) => [op, id, value]),
    });
    const expected = {
      task: [["tasks.create", firstTask.out.id, "Alpha"], ["comments.toTask", fromComment.out.task, "First note"]],
      comment: [["comments.post", comment.out.id, "First note"]],
      draft: [["stream.compose", draft.out.id, "Draft one"]],
    };
    assert.deepEqual(byKind(streamed), expected);
    assert.equal(streamed.length, 4);
    assert.ok(streamed.every(note => note.seen === note.value));
    assert.deepEqual((await world.finish(actIds())).slice(-4), [firstTask.act!, comment.act!, draft.act!, fromComment.act!]);

    await world.finish(orbit.me.call(changeTask, { id: fromComment.out.task, status: "done" }));
    await world.finish(orbit.still());
    assert.equal(orbit.store.table(comments).get(comment.out.id)?.solved, true);
    assert.equal(streamed.length, 4);

    await world.finish(orbit.me.call(switchModule, { module: "late", on: true, for: "person" }, { press: orbit.press() }));
    await world.finish(orbit.still());
    assert.deepEqual(byKind(caught), expected);
    assert.equal(caught.length, 4);
    assert.ok(caught.every(note => note.seen === note.value));

    const later = await world.finish(orbit.me.call(createTask, { title: "After late" }));
    await world.finish(orbit.still());
    const last = { kind: "task", op: "tasks.create", id: later.out.id, value: "After late", seen: "After late", act: later.act! };
    assert.deepEqual(streamed.at(-1), last);
    assert.deepEqual(caught.at(-1), last);
    assert.deepEqual([streamed.length, caught.length], [5, 5]);
    assert.equal(new Set(caught.map(note => note.act)).size, caught.length);

    const watching = orbit.count()["lives"]!;
    stopViews.abort();
    await world.run();
    assert.equal(orbit.count()["lives"], watching - 3);
    assert.deepEqual([orbit.count()["jobs"], orbit.count()["todo"]], [0, 0]);
  } finally {
    await world.finish(orbit.close());
  }
});
