import type { FileKey, FileRegister } from "../../contracts/document.ts";
import { countedText, keepSeen, reviewSeen } from "../../contracts/review.ts";
import { filesChanged, type Context, type Eye, type FileChange, type Files, type Look, type Of, type Tx } from "../../kernel/index.ts";
import { Bindings } from "../../shared/points.ts";
import { screens } from "../../ui/index.ts";
import { prepare, refuse, type Seen, type TargetInput } from "./state.ts";

const showing = new Bindings<Context, Map<FileKey, string>>();

export async function remember(context: Context, file: FileKey, version: string): Promise<void> {
  const pending = showing.get(context);
  if (!pending) refuse("unseen");
  if (pending.get(file) === version) return;
  const row = context.own.get(reviewSeen, file);
  if (!pending.has(file) && row?.version === version && row.person === context.me) return;
  pending.set(file, version);
  try {
    await context.own.call(keepSeen, { file, version });
  } finally {
    if (pending.get(file) === version) pending.delete(file);
  }
}

export function recordShown(context: Context) {
  const pending = new Map<FileKey, string>();
  context.defer(showing.bind(context, pending));
  return (tx: Tx, { file, version }: Of<typeof keepSeen.input>) => {
    if (pending.get(file) !== version) refuse("unseen");
    const row = tx.get(reviewSeen, file);
    const next = { version, person: context.me };
    if (!row) tx.create(reviewSeen, next, { key: file });
    else if (row.version !== version || row.person !== context.me) tx.change(reviewSeen, file, next);
  };
}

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

export function waitForSave(context: Context) {
  const notes = context.has(screens) ? context.use(screens).notes : null;
  const waiting = new Set<(change: FileChange) => void>();
  let serial = 0;
  if (notes) context.hear(filesChanged, change => { for (const tell of waiting) tell(change); });

  const saved = async ({ note }: Seen) => {
    const text = await notes!.text(note.path);
    return text === null || countedText(text) === countedText(note.raw);
  };
  return async (seen: Seen, input: TargetInput, eye: Eye, vault: Files): Promise<Seen> => {
    if (!notes || await saved(seen)) return seen;
    const key = "save:" + ++serial, path = seen.note.path, signal = AbortSignal.any([context.signal, eye.signal]);
    let wake = Promise.withResolvers<void>(), expired = false;
    const resume = () => wake.resolve();
    const changed = ({ files, moved }: FileChange) => {
      if (files.some(one => one.path === path) || moved.some(one => one.from === path || one.to === path)) resume();
    };
    waiting.add(changed);
    signal.onabort = resume;
    context.work.after(5_000, key, () => { expired = true; resume(); });
    try {
      while (!signal.aborted) {
        const current = await prepare(input, eye, seen.register, vault);
        if (current.note.path !== path || current.file !== seen.file) refuse("changed");
        if (await saved(current)) return current;
        if (expired) break;
        await wake.promise;
        wake = Promise.withResolvers<void>();
      }
      refuse("unsaved");
    } finally {
      signal.onabort = null;
      waiting.delete(changed);
      context.work.forget(key);
    }
  };
}
