import { archiveNote, copies, type Disposal } from "../../contracts/lifecycle.ts";
import { Refusal, type Context, type Files } from "../../kernel/index.ts";

export async function planDeletion(context: Context, vault: Files, paths: readonly string[]): Promise<Disposal> {
  const store = context.has(copies) ? context.use(copies) : undefined;
  const capacity = await store?.capacity?.();
  let bytes = capacity?.bytes ?? (store ? Infinity : 0);
  let slots = capacity?.slots ?? (store ? Infinity : 0);
  const withoutCopy: string[] = [];
  for (const path of paths) {
    const file = vault.get(path);
    if (!file || file.folder) throw new Refusal("outdated", archiveNote.refuses.outdated);
    if (file.bytes > bytes || slots < 1) withoutCopy.push(path);
    else {
      bytes -= file.bytes;
      slots--;
    }
  }
  return { goes: vault.trashDestination?.() ?? "unknown", withoutCopy };
}
