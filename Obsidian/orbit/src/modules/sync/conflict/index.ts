import { conflictFiles, conflictReceipts, conflicts } from "../../../contracts/conflict.ts";
import type { Guard } from "../../../contracts/guard.ts";
import type { Context } from "../../../kernel/index.ts";
import { card } from "./card.ts";
import { choices } from "./choice.ts";
import { join } from "./join.ts";
import { oldConflicts } from "./legacy.ts";
import { conflictRule, records } from "./records.ts";
import { waiting } from "./waiting.ts";

export function comparisons(context: Context, changed: () => void, guard: () => Guard | undefined) {
  const files = context.has(conflictFiles) ? context.use(conflictFiles) : undefined;
  const { ledger, operations } = records(context, files);
  const decisions = choices(context, ledger, files), dialog = card(context);
  if (files) context.defer(files.connect(join(context, ledger, files), changed, guard));
  context.defer(context.live(conflicts, {}, changed));
  context.defer(context.live(conflictReceipts, {}, changed));
  return {
    ledger,
    operations: { ...operations, ...decisions.operations, ...dialog.operations },
    gives: {
      ...decisions.gives, ...dialog.gives,
      "sync.conflict-todos": waiting(ledger), "sync.conflicts": conflictRule, "sync.old-conflicts": oldConflicts,
    },
  };
}
