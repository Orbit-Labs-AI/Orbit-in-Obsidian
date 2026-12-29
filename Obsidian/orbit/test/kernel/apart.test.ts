import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { comments, postComment, reactToComment, solveComment } from "../kit/world/contracts/comments.ts";
import { changeTask, createTask, deleteTask, moveBranch, tasks } from "../kit/world/contracts/tasks.ts";
import { Refusal, type Act, type Collection } from "../../src/kernel/index.ts";
import { Seen } from "../../src/kernel/store/seen.ts";
import { modules } from "../kit/world/modules/index.ts";
import { Hub, type Kind } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const FROM = Number(process.env["ORBIT_FROM"] ?? 1), SEEDS = Math.ceil(60 * Number(process.env["ORBIT_MORE"] ?? 1));
const YEAR = 365 * 86_400_000;

async function life(seed: number, kind: Kind): Promise<{ acts: number; rivals: number; revived: number }> {
  const world = new World(seed * 7919 + kind.length), hub = new Hub(world);
  const people = ["ada", "ben", "ada"], devices = people.map(person => new Device(world, modules, person));
  for (const device of devices) {
    device.skew = world.pick([0, 0, 5000, -YEAR, 1000 * YEAR, -40 * YEAR]);
    device.disk.slow = 3;
    await device.open();
    for (const id of ["tasks", "comments"]) await world.finish(device.orbit.part(id).start());
  }
  const saw = new Map<string, Seen>(), ids: string[] = [], notes: string[] = [];
  for (const { orbit: { store } } of devices) {
    const commit = store.commit.bind(store);
    store.commit = async (write, signal) => {
      const known = Seen.from(store.known), act = await commit(write, signal);
      saw.set(act.act, known);
      return act;
    };
  }
  const act = async (device: Device): Promise<void> => {
    const { me } = device.orbit, id = world.pick(ids.slice(-4)), note = world.pick(notes.slice(-3));
    const word = `w${world.below(1000)}`;
    const said = world.pick([
      () => me.call(createTask, { title: word }).then(done => { ids.push(done.out.id); return done; }),
      () => me.call(changeTask, { id: id!, title: word }),
      () => me.call(changeTask, { id: id!, status: world.pick(["open", "doing", "done"] as const) }),
      () => me.call(changeTask, { id: id!, title: word, status: "doing", due: `2027-0${1 + world.below(9)}-01` }),
      () => me.call(changeTask, { id: id!, people: [...device.orbit.store.table(tasks).get(id!)?.people ?? [], word] }),
      () => me.call(changeTask, { id: id!, people: [...device.orbit.store.table(tasks).get(id!)?.people ?? []].slice(1) }),
      () => me.call(moveBranch, { id: id!, ...(ids.length > 1 ? { parent: ids[0]! } : {}) }),
      () => me.call(deleteTask, { id: id! }, { expect: device.orbit.store.table(tasks).revision(id!) }),
      () => me.call(postComment, { on: id ?? "page:x", text: word }).then(done => { notes.push(done.out.id); return done; }),
      () => me.call(solveComment, { id: note!, solved: world.random() < 0.5 }),
      () => me.call(reactToComment, { id: note!, mood: world.pick(["+1", "heart"]) }),
    ]);
    try {
      const call = said(), decided = Seen.from(device.orbit.store.known), done = await call;
      if (!done.act) return;
      ok(!decided.has(done.act), "a decision is not published until its file is durable");
      ok(device.orbit.store.knows(done.act), "a confirmed act is visible");
    } catch (error) { if (!(error instanceof Refusal)) throw error; }
  };
  for (let turn = 0; turn < 50; turn++) {
    const device = world.pick(devices);
    if (world.random() < 0.8) void act(device).catch(error => { throw error; });
    else void hub.meet(device, kind);
    if (world.random() < 0.05) device.skew += world.pick([-YEAR, YEAR]);
    if (world.random() < 0.6) await world.run(world.now + world.below(20));
  }
  await world.run();
  for (let i = 0; i < 4; i++) for (const device of devices) { await world.finish(hub.meet(device, kind)); await world.finish(device.orbit.still()); }

  const where = `${kind}, seed ${seed}`;
  deepStrictEqual(hub.clashes.filter(name => name.startsWith("log/")), [], `${where}: two devices wrote one file`);
  const [first, ...others] = devices.map(device => device.orbit.store.state());
  for (const other of others) strictEqual(other, first, `${where}: the devices differ`);
  for (const device of devices) {
    deepStrictEqual(device.orbit.problems, [], where);
    const { unread, missing } = await world.finish(device.orbit.store.check());
    deepStrictEqual([unread, missing], [[], []], where);
  }

  const { store } = devices[0]!.orbit, acts = new Map<string, Act>();
  const all = store.log.all()[Symbol.asyncIterator]();
  for (let next = await world.finish(all.next()); !next.done; next = await world.finish(all.next())) for (const one of next.value) acts.set(one.act, one);
  let rivals = 0, revived = 0;
  for (const kept of [tasks, comments] as Collection<any>[]) {
    const left = new Map<string, Act[]>();
    const writes = Map.groupBy([...acts.values()].flatMap(one => one.do.filter(change => change.in === kept.id).flatMap(change => Object.keys(change.set).filter(path => path !== "$gone").map(path => ({ act: one, at: `${change.id} ${path}`, id: change.id, path })))), write => write.at);
    for (const group of writes.values()) {
      const { id, path } = group[0]!, stand = group.filter(write => !group.some(other => saw.get(other.act.act)?.has(write.act.act)));
      left.set(id, [...left.get(id) ?? [], ...stand.map(write => write.act)]);
      const heads = store.table(kept).heads(id, path);
      deepStrictEqual(heads.map(head => head.stamp.act).sort(), stand.map(write => write.act.act).sort(), `${where}: ${id} ${path} keeps other writes than those nobody had seen and replaced`);
      for (const write of group) for (const other of group) if (saw.get(other.act.act)?.has(write.act.act)) ok(other.act.n > write.act.n, `${where}: a later act has a lower number`);
      if (stand.length > 1) rivals++;
    }
    for (const row of store.table(kept).rows.values()) {
      const deletions = [...acts.values()].filter(one => one.do.some(change => change.id === row.id && change.set["$gone"]));
      const unseen = !deletions.some(deletion => left.get(row.id)?.every(one => saw.get(deletion.act)?.has(one.act)));
      if (deletions.length) { strictEqual(store.table(kept).get(row.id) !== undefined, unseen, `${where}: a deletion took an edit that it had not seen, or did not delete`); if (unseen) revived++; }
    }
  }
  return { acts: acts.size, rivals, revived };
}

for (const kind of ["git", "sync", "cloud"] as const) test(`three devices with wrong clocks work apart and end up the same, and nothing is lost unsaid (${kind})`, async context => {
  const sum = { acts: 0, rivals: 0, revived: 0 };
  for (let seed = FROM; seed < FROM + SEEDS; seed++) { const found = await life(seed, kind); sum.acts += found.acts; sum.rivals += found.rivals; sum.revived += found.revived; }
  ok(sum.rivals > SEEDS / 6 && sum.revived > SEEDS / 10, `the orders are hard enough to matter: ${JSON.stringify(sum)}`);
  context.diagnostic(`${SEEDS} lives, ${sum.acts} acts, ${sum.rivals} fields changed on two devices at once, ${sum.revived} records saved from a deletion`);
});
