import { conflicts, readConflict, showConflicts, type ConflictLedger } from "../../../contracts/conflict.ts";
import { act } from "../../../contracts/detail.ts";
import { limits, type WaitingSource } from "../../../contracts/inbox.ts";
import type { Key } from "../../../kernel/index.ts";
import { oneLine, shorten } from "../../../shared/old.ts";

export function waiting(ledger: ConflictLedger): WaitingSource {
  return {
    async read(eye) {
      const { entries } = await ledger.list({}, eye, true);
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
