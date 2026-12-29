import type { FileKey, FileRegister } from "../../contracts/document.ts";
import { keepSeen, reviewSeen } from "../../contracts/review.ts";
import type { Context, Look, Of, Tx } from "../../kernel/index.ts";
import { refuse } from "./state.ts";

const showing = new WeakMap<Context, Map<FileKey, string>>();

export async function remember(context: Context, file: FileKey, version: string): Promise<void> {
  const pending = showing.get(context) ?? new Map<FileKey, string>();
  if (pending.get(file) === version) return;
  const row = context.own.get(reviewSeen, file);
  if (!pending.has(file) && row?.version === version && row.person === context.me) return;
  showing.set(context, pending);
  pending.set(file, version);
  try {
    await context.own.call(keepSeen, { file, version });
  } finally {
    if (pending.get(file) === version) pending.delete(file);
  }
}

export const recordShown = (context: Context) => (tx: Tx, { file, version }: Of<typeof keepSeen.input>) => {
  if (showing.get(context)?.get(file) !== version) refuse("unseen");
  const row = tx.get(reviewSeen, file);
  const next = { version, person: context.me };
  if (!row) tx.create(reviewSeen, next, { key: file });
  else if (row.version !== version || row.person !== context.me) tx.change(reviewSeen, file, next);
};

export function seenVersionOf(look: Look, register: FileRegister | undefined, file: FileKey): string | undefined {
  let last = -1, version: string | undefined;
  for (const key of new Set([file, ...register?.keysOf(file, look) ?? []])) {
    const row = look.get(reviewSeen, key);
    if (row && row.person === look.by.person && row.$.last.n > last) {
      version = row.version;
      last = row.$.last.n;
    }
  }
  return version;
}
