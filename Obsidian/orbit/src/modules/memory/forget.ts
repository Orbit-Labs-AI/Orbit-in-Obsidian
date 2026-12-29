import { checkForget, entries, forgetEntries, forgotten, keysOf, memoryLimits, restsOn, type Memory, type MemoryKey } from "../../contracts/memory.ts";
import { Refusal, type Eye, type Look, type Of, type Tx } from "../../kernel/index.ts";
import { missing, tracesOf } from "./entries.ts";

function cascade(eye: Look, which: readonly MemoryKey[]) {
  const chosen = new Set(which), goes = new Map<MemoryKey, Memory>();
  const derived = new Map<MemoryKey, Memory[]>();
  for (const key of chosen) {
    const row = eye.get(entries, key);
    if (!row) throw missing();
    goes.set(key, row);
  }
  for (const row of eye.all(entries)) for (const key of restsOn(row)) {
    if (!derived.has(key)) derived.set(key, []);
    derived.get(key)!.push(row);
  }
  for (const row of goes.values()) for (const key of keysOf(row)) {
    for (const summary of derived.get(key) ?? []) goes.set(summary.key, summary);
  }
  if (goes.size > memoryLimits.atOnce) throw new Refusal("too-many", checkForget.refuses["too-many"]);
  return { chosen, goes };
}

export const forgetting = {
  checkForget({ entries: which }: Of<typeof checkForget.input>, eye: Eye): Of<typeof checkForget.output> {
    const { chosen, goes } = cascade(eye, which);
    return { goes: [...goes.values()].map(row => ({
      entry: row.key, revision: row.$.revision, text: row.text, more: row.details.length > 0, chosen: chosen.has(row.key),
    })), stays: [] };
  },
  forgetEntries(tx: Tx, { entries: which }: Of<typeof forgetEntries.input>) {
    const { chosen, goes } = cascade(tx.visible, which);
    if (chosen.size !== goes.size) throw new Refusal("more", forgetEntries.refuses.more);
    const traces = new Set<string>();
    for (const row of goes.values()) {
      for (const trace of tracesOf(row.text, row.sources)) traces.add(trace);
      tx.delete(entries, row.key);
    }
    for (const trace of traces) tx.create(forgotten, { trace, lifted: false }, { private: true });
  },
};
