import {
  Orbit, offer, switchModule, undo, type Act, type Keys, type Module, type Options, type Rec, type Speaker,
} from "../../../src/kernel/index.ts";
import { notes, type Notes } from "../../kit/world/contracts/platform.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { takeOver } from "../../kit/world/shared/take-over.ts";
import {
  tasks, createTask, changeTask, deleteTask, moveBranch, acceptTask, findTasks, created,
} from "../../kit/world/contracts/tasks.ts";
import {
  comments, postComment, commentToTask, reactToComment,
} from "../../kit/world/contracts/comments.ts";
import { carrier } from "../../kit/world/carriers.ts";
import type { Host } from "../../../src/kernel/store/host.ts";
import { Disk, hash, random, Time, type File } from "./disk.ts";

export const privateProof = process.env.ORBIT_STORE_LOG === "private";
export const logRoot = privateProof ? "private/log/" : "log/";
const mounted = (path: string) => path.replace(/^log\//, logRoot);

type Hooks = { follow: (act: Act) => Promise<void> };
function probe(h: Hooks, id: string): Module {
  return {
    of: { id, name: { en: id, zh: id }, follows: { notify: { event: created, runs: "everywhere", feature: "task.create" } } },
    load: async () => ({ default: () => ({ follows: { notify: ({ act }) => h.follow(act) } }) }),
  };
}
export type Setup = { person?: string; disk?: Disk; local?: Disk; clock?: Time; hooks?: Hooks[]; keys?: Keys; carrier?: Host["carrier"]; sent?: (name: string) => boolean };
export type Task = Rec<typeof tasks>;
export type Comment = Rec<typeof comments>;
export const encode = (acts: unknown[], name = "log/import/joined"): File => {
  const lines = acts.map(a => JSON.stringify(a)).join("\n") + "\n";
  const text = lines + JSON.stringify({ seal: "", of: acts.length, sum: hash(lines).slice(0, 20) }) + "\n";
  return [mounted(name) + "." + hash(text).slice(0, 20) + ".jsonl", text];
};
export const decode = ([, text]: File) => text.trim().split("\n").map(s => JSON.parse(s) as Act).filter(a => a.act);
export const taskPagePath = "Tasks.md";
export function renameRecord(name: string, extra = "", upper = false) {
  return name.replace(/\.jsonl$/, extra + (upper ? ".JSONL" : ".jsonl"));
}
export function defective(file: File, kind: "foreign" | "future" | "futureCollection" | "invalidDelete", ...others: File[]) {
  const [act] = decode(file);
  if (kind === "foreign") return encode([{ hello: "foreign" }]);
  if (kind === "future") return encode([{ ...act, v: 99 }]);
  const changes = act!.do.map(c => kind === "futureCollection" ? { ...c, set: { ...c.set, priority: "future" } } : { ...c, set: { $gone: 9 } });
  return encode([{ ...act, do: changes }, ...others.flatMap(decode)]);
}
export const carried = (file: string) => file.startsWith(logRoot) && !file.includes("/.") && file.endsWith(".jsonl");
export const options = (id: string, values: Record<string, unknown>): Options => ({ expect: { ["tasks/" + id]: values } });

export async function open(seed: number, setup: Setup = {}, preload = true) {
  const { person = "ann", disk = new Disk(), local = new Disk(), clock = new Time(), hooks = [] } = setup;
  const pick = random(seed), extra = hooks.map((h, i) => probe(h, "probe" + i));
  const pages: Notes = {
    review: async () => false,
    read: async path => disk.data.has(path) ? disk.read(path) : undefined,
    replace: async (path, seen, text) => {
      if (disk.data.get(path) !== seen) return false;
      await disk.write(path, text);
      await disk.flush(path);
      disk.notify();
      return true;
    },
    watch: (path, look, signal) => {
      let seen = disk.data.get(path);
      disk.watch(() => {
        const next = disk.data.get(path);
        if (next !== seen) { seen = next; look(); }
      }, signal);
    },
  };
  const orbit = await Orbit.open({
    disk, local, clock, hash: async s => hash(s), ...(setup.carrier && { carrier: setup.carrier }), ...(setup.sent && { carrier: carrier(setup.sent) }), ...(setup.keys && { keys: setup.keys }),
    random: length => Array.from({ length }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[pick(36)]).join(""),
  }, [...modules, ...extra], { workspace: { kind: "solo", name: "" }, person, services: [offer(notes, pages)] });
  const { store, me } = orbit;
  if (privateProof) {
    const commit = store.commit.bind(store);
    store.commit = (what, signal, device, mine) => commit(what, signal, device, mine || what.do.length > 0 && what.do.every(c => c.made));
  }
  await orbit.caughtUp();
  await orbit.still();
  const load = async () => { await store.load(tasks); await store.load(comments); };
  if (preload) await load();
  const files = (): File[] => [...disk.data].filter(([name]) => carried(name));
  const receive = async (batch: readonly File[] = [], remove: string[] = []) => {
    for (const path of remove) disk.data.delete(mounted(path));
    for (const [path, value] of batch) disk.data.set(mounted(path), value);
    disk.notify(batch.length === 1 && !remove.length ? mounted(batch[0]![0]) : undefined);
    await orbit.still();
  };
  const file = (id: string) => {
    const match = files().find(f => decode(f).some(a => a.act === id));
    if (!match) throw new Error("not persisted: " + id);
    return match;
  };
  const speaker = (name?: string): Speaker => name ? orbit.as({ person, agent: { id: name } }, "tool") : me;
  const revised = (id: string): Options => { const row = all().get(id); return row ? { expect: row.$.revision } : {}; };
  const pressed = (agent?: string): Options => agent ? {} : { press: orbit.press() };
  const all = () => store.table(tasks);
  const discussion = () => store.table(comments);
  return {
    store, me, disk, local, clock, person, files, file, receive, load, loadTasks: () => store.load(tasks),
    id: store.device, problems: orbit.problems, status: () => store.check(), counts: () => orbit.count(),
    still: () => orbit.still(), save: () => store.saveNow(), close: () => orbit.close(), pack: () => store.log.tidy(),
    start: (module: string) => orbit.part(module).start(), enabled: (module: string) => orbit.part(module).on,
    changedPaths: async (id: string) => (await store.log.find(id))!.do.flatMap(c => Object.keys(c.set)),
    proven: (id: string) => store.log.proven(id),
    act: (id: string) => store.log.find(id), history: (id: string) => store.history(tasks, id),
    task: (id: string) => all().get(id) as Task | undefined, comment: (id: string) => discussion().get(id) as Comment | undefined,
    tasks: () => [...all().all()] as Task[], comments: () => [...discussion().all()] as Comment[],
    commentHistory: (id: string) => store.history(comments, id),
    commentConflicts: (id: string) => discussion().rivals(id),
    fate: (id: string) => all().fate(id), conflicts: (id: string) => all().rivals(id),
    head: (id: string, field: string) => all().heads(id, field)[0]?.stamp,
    watch: (where: (t: Task) => boolean, show: (rows: readonly Task[]) => void, signal: AbortSignal,
      order?: (a: Task, b: Task) => number) => store.live(tasks, { where, ...(order && { order }), limit: 200 }, show, signal),
    create: (title: string, opt?: Options, agent?: string) => speaker(agent).call(createTask, { title, ...(privateProof && { private: true }) }, opt),
    edit: (id: string, patch: Partial<Pick<Task, "status" | "title" | "people" | "waitsFor" | "body">>, opt?: Options, agent?: string) =>
      speaker(agent).call(changeTask, { id, ...patch }, opt),
    move: (id: string, parent: string) => me.call(moveBranch, { id, parent }),
    erase: (id: string) => me.call(deleteTask, { id }, revised(id)),
    accept: (id: string, agent?: string) => speaker(agent).call(acceptTask, { id }, pressed(agent)),
    undo: (act: string, agent?: string) => speaker(agent).call(undo, { act }, pressed(agent)),
    post: (text: string, answers?: string, opt?: Options, agent?: string) =>
      speaker(agent).call(postComment, { on: "note", text, ...(privateProof && { private: true }), ...(answers && { answers }) }, opt),
    react: (id: string, mood: string) => me.call(reactToComment, { id, mood }),
    convert: (id: string) => me.call(commentToTask, { id }),
    via: (entry: string, title: string) => orbit.as({ person }, entry).call(createTask, { title, ...(privateProof && { private: true }) }),
    importTasks: (page: string) => takeOver(me, page, undefined, privateProof),
    search: (words: string) => me.call(findTasks, { words, most: 1 }),
    toggle: (module: string, on: boolean) => me.call(switchModule, { module, on, for: "person" }, { press: orbit.press() }),
    observeReads() {
      let n = 0;
      const table = all(), get = table.get.bind(table);
      table.get = id => { n++; return get(id); };
      return () => n;
    },
  };
}
export { newKeys, keysOf } from "../../kit/world/platform/keys.ts";
export type Device = Awaited<ReturnType<typeof open>>;

export async function dataset(count: number, batch: number) {
  const source = await open(100);
  const sample = await source.create("sample");
  const [a] = decode(source.file(sample.act!));
  const change = a!.do[0]!;
  const writer = a!.act.split(".")[0];
  const id = (n: number) => "item" + String(n).padStart(12, "0");
  const files: File[] = [];
  for (let start = 1; start <= count; start += batch) {
    const group = [];
    for (let n = start; n <= Math.min(start + batch - 1, count); n++) {
      group.push({ ...a, n: a!.n + n, act: writer + "." + n, do: [{ ...change, id: id(n), set: { ...change.set, title: "Task " + id(n) } }] });
    }
    files.push(encode(group, "log/import/" + writer + "-" + start + "-" + (start + group.length - 1)));
  }
  return { files, id };
}
