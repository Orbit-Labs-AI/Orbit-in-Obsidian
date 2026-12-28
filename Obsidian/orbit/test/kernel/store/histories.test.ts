import { test } from "node:test";
import assert from "node:assert/strict";
import { open, decode, renameRecord, type Device, type Task } from "./adapter.ts";
import { Disk, random, type File } from "./disk.ts";

type Field = "title" | "status";
type Values = Partial<Pick<Task, Field>>;
interface Write {
  act: string; id: string; values: Values; erased: boolean; restores?: string;
  seen: string[]; replaced: Record<Field, string[]>;
}
type Carrier = "git" | "sync" | "cloud";
const routes: Carrier[] = ["git", "sync", "cloud"];
const fields = ["title", "status"] as const;
const year = 365 * 86400000;

function heads(writes: Write[], field: Field) {
  const old = new Set(writes.filter(w => !w.erased).flatMap(w => w.replaced[field]));
  return writes.filter(w => field in w.values && !old.has(w.act));
}

function deletions(writes: Write[]) {
  const marks = writes.filter(w => w.erased || w.restores);
  const standing = marks.filter(w => !marks.some(other => other.seen.includes(w.act)));
  return standing.some(w => w.restores) ? [] : standing;
}

const late = { taken: 0, refused: 0 };
async function history(seed: number) {
  const pick = random(seed), choose = <T>(rows: T[]) => rows[pick(rows.length)]!;
  const route = routes[seed % routes.length]!;
  const shuffled = <T>(rows: T[]) => {
    for (let i = rows.length - 1; i > 0; i--) {
      const j = pick(i + 1);
      [rows[i], rows[j]] = [rows[j]!, rows[i]!];
    }
    return rows;
  };
  let salt = seed * 101;
  const a = await open(++salt);
  const b = await open(++salt, { person: "ben", local: seed % 2 === 0 ? a.local.fork() : new Disk() });
  const phone = await open(++salt, { person: "chen" });
  const devices = [a, b, phone];
  a.clock.advance(5 * year);
  b.clock.advance(-4 * year);
  const expected = new Map<string, { person: string; agent?: string }>();
  const edits: Write[] = [], posts = new Map<string, { text: string; answers?: string }>();
  const known = new Map(devices.map(d => [d, new Set<string>()]));
  let prefix = 0, partial = 0, writes = 0, sleeps = 0;
  const remember = (d: Device, act: string, agent?: string) => {
    expected.set(act, { person: d.person, ...(agent && { agent }) });
    known.get(d)!.add(act);
    writes++;
  };
  const record = (d: Device, act: string, id: string, values: Values, agent?: string, restores?: string) => {
    const complete = new Set<string>();
    const visible = edits.filter(e => {
      if (id !== e.id || !known.get(d)!.has(e.act) || e.seen.some(parent => !complete.has(parent))) return false;
      complete.add(e.act);
      return true;
    });
    const erased = !restores && !Object.keys(values).length;
    const replace = (f: Field) => f in values || erased ? heads(visible, f).map(w => w.act) : [];
    edits.push({ act, id, values, seen: visible.map(e => e.act), erased, ...(restores && { restores }), replaced: { title: replace("title"), status: replace("status") } });
    remember(d, act, agent);
  };
  const make = async (d: Device, title: string, agent?: string) => {
    const { out: { id }, act } = await d.create(title, {}, agent);
    record(d, act!, id, { title, status: "open" }, agent);
    return id;
  };
  const post = async (d: Device, text: string, answers?: string, agent?: string) => {
    const { out: { id }, act } = await d.post(text, answers, {}, agent);
    remember(d, act!, agent);
    posts.set(id, { text, ...(answers && { answers }) });
  };
  const checkPrefix = async (d: Device) => {
    const have = known.get(d)!;
    const incomplete = edits.filter(e => have.has(e.act) && fields.some(f => e.replaced[f].some(id => !have.has(id))));
    if (!incomplete.length) return;
    partial++;
    const s = await d.status();
    if (!s.unread.length && !s.missing.length && incomplete.some(e => d.fate(e.id) === "here")) prefix++;
  };
  const deliver = async (d: Device, batch: File[], kind: Carrier, removed: string[] = []) => {
    const apply = async (files: File[], del: string[]) => {
      await d.receive(files, del);
      for (const file of files) for (const act of decode(file)) known.get(d)!.add(act.act);
      await checkPrefix(d);
    };
    if (kind === "git") return apply(batch, removed);
    if (removed.length) await apply([], removed);
    for (const file of shuffled(batch)) {
      if (kind === "cloud" && pick(6) === 0 && !d.disk.data.has(file[0])) {
        await d.receive([[file[0], file[1].slice(0, pick(file[1].length))]]);
        assert.ok((await d.status()).unread.length > 0, "truncated cloud file was not diagnosed");
      }
      await apply([file], []);
      if (pick(7) === 0) await apply([file], []);
      if (kind === "cloud" && pick(10) === 0) {
        const copy = renameRecord(file[0], " (Conflicted copy phone)");
        await d.receive([[copy, file[1]]]);
      }
    }
  };
  await make(a, "root");
  await post(a, "opener");
  await deliver(b, a.files(), route);
  await deliver(phone, a.files(), route);
  for (let step = 0; step < 32; step++) {
    const active = step < 20 ? devices.slice(0, 2) : devices;
    const d = choose(active), op = pick(10), word = "s" + seed + "-" + step;
    const agent = pick(4) === 0 ? "helper" : undefined;
    if (step === 20) { phone.clock.advance(year / 2); sleeps++; }
    if (op <= 2) {
      const to = choose(active.filter(other => other !== d));
      const pending = d.files().filter(([name]) => !name.includes("Conflicted copy") && !to.disk.data.has(name));
      await deliver(to, shuffled(pending).slice(0, 3), route);
    } else if (op === 3) {
      const parent = d.comments().length ? choose(d.comments()).id : undefined;
      await post(d, word, parent, agent);
    } else if (op === 4) {
      const id = await make(d, word);
      const title = d.head(id, "title")!.act;
      const gone = await d.erase(id);
      record(d, gone.act!, id, {});
      const restored = await d.undo(gone.act!);
      record(d, restored.act!, id, {}, undefined, gone.act!);
      assert.equal(d.head(id, "title")?.act, title);
      assert.equal(d.task(id)?.title, word);
    } else if (op === 6 && edits.some(e => e.erased && known.get(d)!.has(e.act)) && pick(2)) {
      const gone = choose(edits.filter(e => e.erased && known.get(d)!.has(e.act)));
      const restored = await d.undo(gone.act).then(done => done, (error: any) => { if (!["stale", "missing"].includes(error.code)) throw error; return undefined; });
      late[restored?.act ? "taken" : "refused"]++;
      if (restored?.act) record(d, restored.act, gone.id, {}, undefined, gone.act);
      else if (restored) assert.ok(restored.out.kept.length, "an undo names everything it leaves alone");
    } else if (op === 5 || !d.tasks().length) {
      await make(d, word, agent);
    } else if (op === 6) {
      const id = choose(d.tasks()).id;
      const gone = await d.erase(id);
      record(d, gone.act!, id, {});
    } else {
      const task = choose(d.tasks());
      const patch: Values = pick(2) ? { title: word, status: task.status === "open" ? "doing" : "open" } : { title: word };
      const changed = await d.edit(task.id, patch, { expect: task.$.revision }, agent);
      record(d, changed.act!, task.id, patch, agent);
    }
    if (step === 12 || step === 27) {
      await d.still();
      const fresh = await open(++salt, { disk: d.disk.fork(), local: d.local.fork(), clock: d.clock, person: d.person });
      devices[devices.indexOf(d)] = fresh;
      known.set(fresh, known.get(d)!);
      await d.close();
    }
  }
  for (const d of devices) await d.still();
  const union = [...new Map(devices.flatMap(d => d.files().filter(([p]) => !p.includes("Conflicted copy"))))] as File[];
  for (const d of devices) await deliver(d, union.filter(([p]) => !d.disk.data.has(p)), route);
  const fresh = await open(++salt, { disk: devices[2]!.disk.fork() });
  const views = new Set<string>();
  for (const d of [...devices, fresh]) {
    const seen = new Map(d.files().flatMap(f => decode(f).map(act => [act.act, act] as const)));
    assert.deepEqual([...seen.keys()].sort(), [...expected.keys()].sort(), "the delivered acts are exactly the successful calls");
    for (const [id, by] of expected) {
      assert.equal(seen.get(id)?.by.person, by.person);
      assert.equal(seen.get(id)?.by.agent?.id, by.agent);
    }
    const ids = [...new Set(edits.map(e => e.id))];
    for (const id of ids) {
      const writes = edits.filter(e => e.id === id);
      const alive = !deletions(writes).some(mark => writes.every(w => w.erased || w.restores || mark.seen.includes(w.act)));
      assert.equal(d.fate(id), alive ? "here" : "deleted", "life of " + id + ": " + JSON.stringify(writes));
      if (!alive) continue;
      for (const f of fields) {
        const want = new Set(heads(writes, f).map(e => e.values[f]));
        const got = new Set([d.task(id)?.[f], ...d.conflicts(id).filter(r => r.field === f).map(r => r.value)]);
        assert.deepEqual(got, want, "competing values of " + id + "/" + f);
      }
    }
    assert.equal(d.comments().length, posts.size);
    for (const [id, message] of posts) {
      assert.equal(d.comment(id)?.text, message.text);
      assert.equal(d.comment(id)?.answers, message.answers ?? null);
    }
    const rows = [...d.tasks(), ...d.comments()].sort((x, y) => x.id.localeCompare(y.id));
    views.add(JSON.stringify([rows, ids.map(id => d.conflicts(id))]));
  }
  assert.equal(views.size, 1, "live devices disagree with cold replay");
  for (const d of [...devices, fresh]) await d.close();
  return { writes, prefix, partial, sleeps, route };
}

test("three replicas and a fresh reader agree after late undoing of deletions, on all acts, rivals, replies and deletions after delivery", async t => {
  const start = Number(process.env.ORBIT_SEED ?? 1), count = Number(process.env.ORBIT_HISTORIES ?? 60);
  let acts = 0, partial = 0, warningsMissed = 0, affected = 0;
  const affectedSeeds: number[] = [];
  const kinds = { git: 0, sync: 0, cloud: 0 };
  for (let seed = start; seed < start + count; seed++) {
    const result = await history(seed).catch(e => { throw new Error("ORBIT_HISTORIES=1 ORBIT_SEED=" + seed, { cause: e }); });
    acts += result.writes;
    kinds[result.route]++;
    partial += result.partial;
    warningsMissed += result.prefix;
    if (result.prefix) { affected++; affectedSeeds.push(seed); }
  }
  assert.equal(warningsMissed, 0, `unmarked histories: ${affectedSeeds.join()}`);
  t.diagnostic(JSON.stringify({ late, start, count, kinds, acts, incompletePrefixes: partial, unmarked: warningsMissed, affected, affectedSeeds }));
});
