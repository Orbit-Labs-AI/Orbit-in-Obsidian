import {
  byPerson, collection, contract, event, implement, list, looking, maybe, moment, one, operation, setting, shape, text, whole, writes,
  type Caller, type Context, type Module, type Orbit,
} from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";

export const words = (en: string) => ({ en, zh: en });
export const base = (verb: string) => ({ id: "desk." + verb, feature: "desk.notes" as const, name: words(verb), what: words(verb) });
export const state = one("open", "doing", "done", "accepted");
export const notes = collection({
  id: "desk.notes", feature: "desk.notes", key: { id: text(200) },
  fields: { title: text(300), status: state, at: maybe(moment()), votes: byPerson(one("yes", "no")), count: maybe(whole(0, 1000)) },
});
export const id = text(200), given = shape({ id });
export const add = operation({ ...base("add"), does: "write", agent: "may", says: () => "add", input: shape({ title: text(300), count: maybe(whole(0, 1000)) }), output: shape({ id }), writes: [writes(notes, { create: true })] });
export const split = operation({ ...base("split"), does: "write", agent: "may", says: () => "split", input: given, output: shape({ id }), writes: [writes(notes, { create: true, fields: ["title"] })] });
export const rename = operation({ ...base("rename"), does: "write", agent: "may", says: () => "rename", input: shape({ id, title: text(300) }), writes: [writes(notes, { fields: ["title"] })] });
export const finish = operation({ ...base("finish"), does: "write", agent: "may", says: () => "finish", input: given, writes: [writes(notes, { only: { status: ["done"] } })] });
export const accept = operation({ ...base("accept"), does: "write", agent: "never", says: () => "accept", input: given, writes: [writes(notes, { only: { status: ["accepted"] } })] });
export const stamp = operation({ ...base("stamp"), does: "write", agent: "asks", says: () => "stamp", input: given, writes: [writes(notes, { fields: ["at"] })] });
export const vote = operation({ ...base("vote"), does: "write", agent: "may", says: () => "vote", input: shape({ id, value: one("yes", "no") }), writes: [writes(notes, { fields: ["votes"] })] });
export const count = operation({ ...base("count"), does: "write", agent: "may", says: () => "count", input: given, writes: [writes(notes, { fields: ["count"] })] });
export const init = operation({ ...base("init"), does: "write", agent: "may", says: () => "init", input: given, writes: [writes(notes, { fields: ["count"] })] });
export const clear = operation({ ...base("clear"), does: "write", agent: "may", says: () => "clear", input: given, writes: [writes(notes, { fields: ["count"] })] });
export const trash = operation({ ...base("trash"), does: "read", agent: "may", input: shape({}), output: list(text(300), 20) });
export const erase = operation({ ...base("erase"), does: "write", agent: "may", says: () => "erase", input: given, writes: [writes(notes, { delete: true })] });
export const fetchTitle = operation({ ...base("fetch"), does: "write", agent: "may", says: () => "fetch", input: given, writes: [writes(notes, { fields: ["title"] })] });
export const send = operation({ ...base("send"), does: "reach", agent: "may", says: () => "send", input: given, output: text(100) });
export const added = event({ id: "desk.added", feature: "desk.notes", name: words("added"), of: notes, is: "created" });
export const counted = event({ id: "desk.counted", feature: "desk.notes", name: words("counted"), of: notes, is: "changed", fields: ["count"] });
export const size = setting({ id: "desk.size", feature: "desk.notes", name: words("size"), what: words("size"), type: whole(0, 100000), agent: "asks", normal: 0, for: "person", level: "main" });
export const desk = contract({
  id: "desk", name: words("desk"), collections: [notes], settings: [size],
  operations: { add, split, rename, finish, accept, stamp, vote, count, init, clear, trash, erase, fetchTitle, send },
});
export const hang = { look: undefined as undefined | (() => Promise<unknown>), send: undefined as undefined | (() => Promise<string>) };
export const deskModule: Module = { of: desk, load: async () => ({ default: implement(desk, () => ({ operations: {
  add: (tx, { title, count }) => ({ id: tx.create(notes, { title, status: "open", votes: {}, ...(count === undefined ? {} : { count }) } as any) }),
  split: (tx, { id }) => {
    const child = tx.create(notes, { title: tx.need(notes, id).title, status: "open", votes: {} });
    tx.change(notes, id, { title: "split" });
    return { id: child };
  },
  rename: (tx, { id, title }) => tx.change(notes, id, { title }),
  finish: (tx, { id }) => tx.change(notes, id, { status: "done" }),
  accept: (tx, { id }) => tx.change(notes, id, { status: "accepted" }),
  stamp: (tx, { id }) => tx.change(notes, id, { at: tx.now as any }),
  vote: (tx, { id, value }) => tx.change(notes, id, { votes: value } as any),
  count: (tx, { id }) => tx.change(notes, id, { count: (tx.need(notes, id).count ?? 0) + 1 }),
  init: (tx, { id }) => { if (tx.need(notes, id).count == null) tx.change(notes, id, { count: 1 }); },
  clear: (tx, { id }) => tx.change(notes, id, { count: null } as any),
  trash: async (_, eye) => [...eye.deletedOf(notes)].map(note => note.title),
  erase: (tx, { id }) => tx.delete(notes, id),
  fetchTitle: looking({ look: async () => hang.look ? await hang.look() : "fetched", do: (tx, { id }: { id: string }, title) => tx.change(notes, id, { title: title as string }) }) as any,
  send: { run: async () => hang.send ? await hang.send() : "sent" },
} })) }) };
export const drive = (of: any, code: (context: Context, caller: Caller) => any): Module => ({ of, load: async () => ({ default: implement(of, code as any) }) });
export async function start(more: Module[] = [], person = "ada", world = new World()) {
  const device = new Device(world, [deskModule, ...more], person), orbit = await device.open();
  await world.finish(orbit.part("desk").start());
  return { world, device, orbit, me: orbit.me, make: async (title = "first") => (await world.finish(orbit.me.call(add, { title }))).out.id };
}
export const title = (orbit: Orbit, key: string) => orbit.me.get(notes, key)?.title;
export const settle = <T>(world: World, work: PromiseLike<T>, ms = 100) => {
  let result: string | undefined;
  work.then(() => { result = "done"; }, (error: any) => { result = error.code ?? String(error); });
  return world.run(world.now + ms).then(() => result ?? "pending");
};
