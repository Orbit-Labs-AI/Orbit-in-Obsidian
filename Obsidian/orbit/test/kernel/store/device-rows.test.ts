import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { collection, text } from "../../../src/kernel/index.ts";
import { GONE, Table } from "../../../src/kernel/store/table.ts";
import { open } from "./adapter.ts";
import { Disk } from "./disk.ts";

const drafts = collection({
  id: "editor.drafts", place: "device", feature: "editor.composer", most: 200,
  key: { id: text(240) }, fields: { body: text(200_000) },
});
const file = "kernel/device." + drafts.id;
const row = (id: string) => file + "/" + id;
const previousBuild = (disk: Disk) => Table.from(drafts, disk.data.get(file)!);
const journal = (disk: Disk) => [...disk.data.keys()].filter(path => path.startsWith(row("")));
const stamp = (n: number) => ({ act: "writer." + n, n, at: "2026-12-29T08:00:00.000Z", device: "mac", by: { person: "ann" } });

type Session = Awaited<ReturnType<typeof open>>;
async function start(seed: number, local = new Disk()) {
  const ctx = await open(seed, { local });
  await ctx.store.load(drafts);
  return ctx;
}

const change = (ctx: Session, words: Record<string, string | null>, req?: string) => ctx.store.commit({
  by: { person: ctx.person }, via: "window", op: "draft.keep",
  ...(req && { req, sum: "r".repeat(20), out: null }),
  do: Object.entries(words).map(([id, body]) => {
    const table = ctx.store.table(drafts);
    return table.change(id, body === null ? { [GONE]: true } : { body }, !table.rows.has(id));
  }),
});

test("a keystroke writes one journal row; quiet time and close each leave the previous build a complete file", async () => {
  const ctx = await start(101), { local } = ctx;
  await change(ctx, Object.fromEntries(Array.from({ length: 20 }, (_, n) => ["draft-" + n, "row " + n + " " + "x".repeat(2000)])));
  await ctx.save();
  const before = local.data.get(file);
  local.reset();
  await change(ctx, { "draft-7": "changed " + "y".repeat(2000) });
  ok(local.counts.write === 1 && local.counts.bytesWritten < 4000, JSON.stringify(local.counts));
  equal(local.data.get(file), before);
  deepStrictEqual(journal(local), [row("draft-7")]);
  ctx.clock.advance(2000);
  await ctx.still();
  deepStrictEqual(journal(local), []);
  equal(previousBuild(local).get("draft-7")?.body, "changed " + "y".repeat(2000));
  await change(ctx, { "draft-7": "last words" });
  await ctx.close();
  deepStrictEqual(journal(local), []);
  const old = previousBuild(local);
  equal(old.rows.size, 20);
  equal(old.get("draft-7")?.body, "last words");
  old.fold(stamp(100), old.change("draft-7", { body: "edited after downgrade" }));
  local.data.set(file, old.toText());
  const again = await start(102, local);
  equal(again.store.lookUp.get(drafts, "draft-7")?.body, "edited after downgrade");
  await again.close();
});

test("a kill before folding and a full disk during folding keep both the old file and the newest words readable", async () => {
  const first = await start(103);
  await change(first, { a: "original", b: "kept" });
  await first.save();
  await change(first, { a: "newest", c: "just made" });
  const killed = first.local.fork();
  await first.close();
  let cuts = 0;
  killed.hook = (op, path) => { if (op === "remove" && path === row("c")) { cuts++; throw new Error("device full"); } };
  const second = await start(104, killed);
  equal(cuts, 1);
  equal(second.store.lookUp.get(drafts, "a")?.body, "newest");
  equal(second.store.lookUp.get(drafts, "b")?.body, "kept");
  equal(second.store.lookUp.get(drafts, "c")?.body, "just made");
  equal(previousBuild(killed).get("a")?.body, "original");
  deepStrictEqual(journal(killed).sort(), [row("a"), row("c")]);
  const interrupted = killed.fork();
  delete killed.hook;
  await second.save();
  equal(previousBuild(killed).get("a")?.body, "newest");
  deepStrictEqual(journal(killed), []);
  await second.close();
  const third = await start(105, interrupted);
  equal(third.store.table(drafts).rows.size, 3);
  equal(previousBuild(interrupted).get("a")?.body, "newest");
  deepStrictEqual(journal(interrupted), []);
  await third.close();
});

test("a two-row draft change and a receipt each publish all or nothing", async () => {
  const ctx = await start(106), { local } = ctx;
  await change(ctx, { a: "first", b: "second" });
  const req = "j".repeat(20);
  for (const request of [undefined, req]) {
    local.hook = (op, path) => {
      if (request ? op === "remove" && path === row("a") : op === "rename" && path === row("b")) throw new Error("full");
    };
    await rejects(change(ctx, { a: "changed", b: "also changed" }, request), /full/);
    delete local.hook;
    const again = await start(107, local.fork());
    for (const active of [ctx, again]) {
      equal(active.store.deviceAnswers.has(req), false);
      equal(active.store.lookUp.get(drafts, "a")?.body, "first");
      equal(active.store.lookUp.get(drafts, "b")?.body, "second");
    }
    await again.close();
  }
  await change(ctx, { a: "changed", b: "also changed" }, req);
  deepStrictEqual(journal(local), []);
  const old = previousBuild(local);
  equal(old.answers.get(req)?.op, "draft.keep");
  equal(old.get("a")?.body, "changed");
  equal(old.get("b")?.body, "also changed");
  await ctx.close();
});

test("a kill immediately after sending cannot bring a journalled draft back", async () => {
  const ctx = await start(108);
  await change(ctx, { a: "old words", b: "other draft" });
  await ctx.save();
  await change(ctx, { a: "words sent" });
  ok(ctx.local.data.has(row("a")));
  await change(ctx, { a: null });
  const killed = ctx.local.fork();
  await ctx.close();
  deepStrictEqual(journal(killed), []);
  equal(previousBuild(killed).get("a"), undefined);
  const again = await start(109, killed);
  equal(again.store.lookUp.get(drafts, "a"), undefined);
  equal(again.store.lookUp.get(drafts, "b")?.body, "other draft");
  await again.close();
});

test("a cut primary is set aside without blocking pending drafts or a new edit after recovery", async () => {
  const first = await start(113);
  await change(first, { a: "from journal" });
  const local = first.local.fork();
  await first.close();
  const cut = '{"rows":[["damaged"';
  local.data.set(file, cut);
  const recovered = await start(114, local);
  equal(recovered.store.lookUp.get(drafts, "a")?.body, "from journal");
  equal(local.data.get("kernel/aside/device.editor.drafts"), cut);
  await change(recovered, { b: "after recovery" });
  await recovered.close();
  const clean = await start(115, local);
  equal(clean.store.lookUp.get(drafts, "a")?.body, "from journal");
  equal(clean.store.lookUp.get(drafts, "b")?.body, "after recovery");
  equal((await clean.store.health()).aside.some(entry => entry.path === file), false);
  deepStrictEqual(journal(local), []);
  await clean.close();
});

test("a newer primary wins over a stale journal, and a damaged or misplaced row cannot replace a good draft", async () => {
  const ctx = await start(110);
  await change(ctx, { a: "older", b: "good" });
  const stale = ctx.local.data.get(row("a"))!;
  await change(ctx, { a: "newer" });
  await ctx.close();
  const { local } = ctx;
  local.data.set(row("a"), stale);
  local.data.set(row("b"), "{broken json");
  local.data.set(row("wrong"), stale);
  const again = await start(111, local);
  equal(again.store.lookUp.get(drafts, "a")?.body, "newer");
  equal(again.store.lookUp.get(drafts, "b")?.body, "good");
  equal(local.data.get("kernel/aside/device.editor.drafts/b"), "{broken json");
  equal(local.data.get("kernel/aside/device.editor.drafts/wrong"), stale);
  ok((await again.store.health()).aside.some(item => item.path === row("b") && item.why === "malformed"));
  await again.close();
});

test("an older 5,000-row device collection opens without needing space to migrate", async () => {
  const many = collection({ ...drafts, id: "rows.many", most: 5000 });
  const local = new Disk(), seed = new Table(many), path = "kernel/device." + many.id;
  for (let n = 1; n <= 5000; n++) seed.fold(stamp(n), seed.change("draft-" + n, { body: "draft-" + n }, true));
  const prior = seed.toText();
  local.data.set(path, prior);
  const ctx = await open(112, { local });
  local.reset();
  local.hook = op => { if (op === "write" || op === "rename" || op === "remove") throw new Error("device full"); };
  await ctx.store.load(many);
  equal(ctx.store.table(many).rows.size, 5000);
  equal(ctx.store.lookUp.get(many, "draft-2300")?.body, "draft-2300");
  equal(local.counts.read, 1);
  equal(local.counts.write, 0);
  equal(local.data.get(path), prior);
  delete local.hook;
  await ctx.close();
});
