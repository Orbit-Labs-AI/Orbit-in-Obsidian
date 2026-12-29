import assert from "node:assert/strict";
import {
  checkForget, createEntry, entries, forgetEntries, forgotten, getEntry, listEntries, listSubjects, memoryModule, mergeEntries, renameSubject, replaceEntry, updateEntry, type MemoryKey,
} from "../../../src/contracts/memory.ts";
import { contract, implement, operation, Refusal, shape, undo, writes, type Caller, type Day, type Language, type Module, type Of, type Operation, type Options, type Setup, type Values } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";

export const memory: Module = { of: memoryModule, load: () => import("../../../src/modules/memory/index.ts") };
export const around = modules.filter(({ of }) => ["access", "detail", "editor", "project"].includes(of.id));

/** Until the piece that forgets is there: takes entries away and leaves the traces that the contract asks for. */
export const forgetting = (leaves: (row: { readonly text: string; readonly sources: readonly { readonly at: string; readonly words?: string | null }[] }) => readonly string[]): Module => {
  const of = contract({ ...memoryModule, operations: { checkForget, forgetEntries } });
  return { of, load: async () => ({ default: implement(of, () => ({ operations: {
    checkForget: ({ entries: which }, eye) => ({ stays: [], goes: which.flatMap(entry => { const row = eye.get(entries, entry); return row ? [{ entry, revision: row.$.revision, text: row.text, more: row.details.length > 0, chosen: true }] : []; }) }),
    forgetEntries(tx, { entries: which }) {
      for (const key of which) { const row = tx.need(entries, key); for (const trace of leaves(row)) tx.create(forgotten, { trace, lifted: false }, { private: true }); tx.delete(entries, key); }
    },
  } })) }) };
};

/** Puts many entries into the log in one act, as an earlier life of the module would have left them. */
export const filling = (rows: readonly Values<typeof entries>[]): Module => {
  const fill = operation({ id: "memory.fill", feature: "memory.write", does: "write", agent: "may", name: memoryModule.name, what: memoryModule.what, input: shape({}), writes: [writes(entries, { create: true })], says: () => "" });
  const of = contract({ ...memoryModule, operations: { fill } });
  return { of, load: async () => ({ default: implement(of, () => ({ operations: { fill(tx) { for (const row of rows) tx.create(entries, row, { private: true }); } } })) }) };
};

/** The window of somebody who reads this language. */
class Reader extends Device {
  language: Language = "en";
  override setup(): Setup { return { ...super.setup(), language: this.language }; }
}
export async function desk({ world = new World(24), of = [memory], language = "en", device = Object.assign(new Reader(world, [...around, ...of], "ada"), { language }) }: { readonly world?: World; readonly of?: readonly Module[]; readonly language?: Language; readonly device?: Device } = {}) {
  const orbit = await device.open(), { me } = orbit;
  await world.finish(orbit.part("memory").start());
  const as = (who: Caller) => <I, O, P>(operation: Operation<I, O, P>, input: NoInfer<I>, options: Options = {}) => world.finish(who.call(operation, input, options));
  const call = as(me), agent = (session?: string) => as(orbit.as({ person: device.person, agent: { id: "alphaino", ...(session && { session }) } }, "agent"));
  const row = (key: MemoryKey) => me.get(entries, key), revision = (...keys: MemoryKey[]) => keys.map(key => row(key)!.$.revision);
  return {
    world, device, orbit, me, call, agent, row, revision,
    write: async (input: string | Of<typeof createEntry.input>) => (await call(createEntry, typeof input === "string" ? { text: input } : input)).out.entry,
    read: async (key: MemoryKey) => (await call(getEntry, { entry: key })).out,
    list: async (input: Of<typeof listEntries.input> = {}) => (await call(listEntries, input)).out.entries,
    words: async (input: Of<typeof listEntries.input> = {}) => (await call(listEntries, input)).out.entries.map(one => one.text),
    subjects: async (on?: Day) => (await call(listSubjects, on ? { on } : {})).out,
    correct: (entry: MemoryKey, set: Of<typeof updateEntry.input>["set"], more: { readonly detailsDigest?: string; readonly expect?: Options["expect"] } = {}) =>
      call(updateEntry, { entry, set, ...(more.detailsDigest !== undefined && { detailsDigest: more.detailsDigest }) }, { expect: more.expect ?? revision(entry) }),
    replace: async (entry: MemoryKey, input: Omit<Of<typeof replaceEntry.input>, "entry">) => { const done = await call(replaceEntry, { entry, ...input }, { expect: revision(entry) }); return { entry: done.out.entry, act: done.act! }; },
    merge: async (keys: readonly MemoryKey[], input: Omit<Of<typeof mergeEntries.input>, "entries">) => { const done = await call(mergeEntries, { entries: keys, ...input }, { expect: revision(...keys) }); return { entry: done.out.entry, act: done.act! }; },
    rename: async (from: string, to: string) => (await call(renameSubject, { from, to })).out.entries,
    undo: (act: string) => call(undo, { act: act as never }, { press: orbit.press() }),
    common: (folder = "log/") => device.disk.names(folder).map(path => device.disk.peek(path)).join("\n"),
    close: () => device.close(),
  };
}
export const refused = (code: string) => (error: unknown) => { assert.ok(error instanceof Refusal, String(error)); assert.equal(error.code, code, error.message); assert.ok(error.says.zh && error.says.en); return true; };
