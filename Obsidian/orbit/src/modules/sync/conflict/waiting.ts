import { conflicts, readConflict, showConflicts, type ConflictLedger } from "../../../contracts/conflict.ts";
import { act } from "../../../contracts/detail.ts";
import { limits, type WaitingSource } from "../../../contracts/inbox.ts";
import type { Eye, Key } from "../../../kernel/index.ts";
import { oneLine, shorten } from "../../../shared/old.ts";

export async function questions(ledger: ConflictLedger, eye: Eye, onlyMine: boolean) {
  const first = await ledger.list({}, eye, onlyMine);
  if (first.entries.length === first.total) return first.entries;
  const seen = new Map(first.entries.map(entry => [entry.conflict, entry]));
  let offset = first.entries.length;
  while (offset && offset < first.total) {
    eye.signal.throwIfAborted();
    const page = await ledger.list({ offset }, eye, onlyMine);
    if (!page.entries.length) break;
    for (const item of page.entries) seen.set(item.conflict, item);
    offset += page.entries.length;
  }
  return [...seen.values()];
}

export function waiting(ledger: ConflictLedger): WaitingSource {
  return {
    async read(eye) {
      const entries = await questions(ledger, eye, true);
      return { entries: entries.map(({ conflict, path, preview, round, at }) => {
        const row = conflict.startsWith("conflict:") ? eye.get(conflicts, conflict as Key<"conflict">) : undefined;
        return {
          entry: "sync/" + conflict, round, kind: "settle" as const, item: conflict,
          title: shorten(oneLine(path.split("/").at(-1) || preview), limits.title),
          line: preview || null, where: path ? shorten(oneLine(path), limits.title) : null,
          since: at, from: null, due: null, revision: row?.$.revision ?? null, private: row?.$.private ?? true,
        };
      }) };
    },
    opens(one) {
      return act(showConflicts, readConflict.input.check({ conflict: one.item }, ""), []);
    },
  };
}
