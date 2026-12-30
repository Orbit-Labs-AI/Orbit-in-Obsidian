import { canRemoveEntry, checkForget, entries, forgetEntries, forgotten, keysOf, memoryLimits, restsOn, type Memory, type MemoryKey } from "../../contracts/memory.ts";
import { Refusal, type Eye, type Look, type Of, type Stamp, type Tx } from "../../kernel/index.ts";
import { missing, tracesOf } from "./entries.ts";
import { refuse } from "./about.ts";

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

export function forgetting(nameOf: (stamp: Stamp) => string | null) {
  const allowed = (row: Memory, eye: Look) => canRemoveEntry(row, eye.by);
  return {
    checkForget({ entries: which }: Of<typeof checkForget.input>, eye: Eye): Of<typeof checkForget.output> {
      const { chosen, goes } = cascade(eye, which);
      const rows = [...goes.values()];
      return {
        goes: rows.filter(row => allowed(row, eye)).map(row => ({
          entry: row.key, revision: row.$.revision, text: row.text, more: row.details.length > 0, chosen: chosen.has(row.key), shared: !row.$.private,
        })),
        stays: rows.filter(row => !allowed(row, eye)).map(row => ({ entry: row.key, text: row.text, by: nameOf(row.$.made) })),
      };
    },
    forgetEntries(tx: Tx, { entries: which }: Of<typeof forgetEntries.input>) {
      const { chosen, goes } = cascade(tx.visible, which);
      const first = goes.values().next().value;
      if (!first) return;
      const traces = new Set<string>(), isPrivate = first.$.private;
      for (const row of goes.values()) {
        if (!chosen.has(row.key)) {
          if (row.$.private === isPrivate && allowed(row, tx.visible)) throw new Refusal("more", forgetEntries.refuses.more);
          continue;
        }
        if (row.$.private !== isPrivate) refuse("not-several");
        if (!allowed(row, tx.visible)) refuse("not-author");
        for (const trace of tracesOf(row.text, row.sources)) traces.add(trace);
        tx.delete(entries, row.key);
      }
      for (const trace of traces) tx.create(forgotten, { trace, lifted: false }, { private: isPrivate });
    },
  };
}
