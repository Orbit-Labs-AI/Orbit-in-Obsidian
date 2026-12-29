import { fileRegister, registeredFiles, type FileRegister } from "../../contracts/document.ts";
import { archiveFolder, inArchive } from "../../contracts/lifecycle.ts";
import { reviews, type ReviewKey } from "../../contracts/review.ts";
import type { TieSource } from "../../contracts/task.ts";
import { files, filesChanged, type Context, type Look, type Stop } from "../../kernel/index.ts";
import { watchPoint } from "../../shared/points.ts";
import type { Reviews } from "./read.ts";
import { resolveTarget } from "./state.ts";

/** A task waiting on a review: finished while the present version is approved, open again once it changed, canceled when withdrawn or the note is gone or archived. */
export function reviewTies(context: Context, reads: Reviews): TieSource {
  let register: FileRegister | undefined;
  const refreshers = new Set<() => void>(), warming = new Set<string>();
  watchPoint(context, fileRegister, code => { register = code; });
  const refreshAll = () => { for (const refresh of [...refreshers]) refresh(); };
  context.hear(filesChanged, refreshAll);

  const warm = (path: string | null, look: Look) => {
    if (!path || reads.versions.peek(path, look, register) !== undefined || warming.has(path)) return;
    warming.add(path);
    void reads.versions.read([path], look, register).then(refreshAll, () => undefined).finally(() => { warming.delete(path); });
  };

  const read = (key: string, look: Look): ReturnType<TieSource["read"]> => {
    const vault = context.has(files) ? context.use(files) : undefined, target = resolveTarget({ review: key as ReviewKey }, look, register, vault);
    if (!target.rows.length) return undefined;
    const peeked = target.path ? reads.versions.peek(target.path, look, register) : undefined;
    const now = reads.of(look, register, target.rows, peeked ?? null);
    warm(now.path, look);
    const archived = Boolean(now.path && inArchive(now.path, context.setting(archiveFolder)));
    const unknownVersion = Boolean(target.path && now.fileState === "here" && peeked === undefined);
    const state = now.fileState === "deleted" || archived || now.state === "withdrawn" ? "canceled" : !unknownVersion && now.state === "approved" && now.approvedVersion !== null ? "finished" : "open";
    return { title: now.title, state };
  };

  return {
    read,
    forIndex(look) {
      const memo = new Map<string, ReturnType<TieSource["read"]>>();
      return key => {
        if (!memo.has(key)) memo.set(key, read(key, look));
        return memo.get(key);
      };
    },
    watch(watch, refresh): Stop {
      refreshers.add(refresh);
      const stops = [watch.live(reviews, {}, refresh), watch.live(registeredFiles, {}, refresh)];
      return () => { refreshers.delete(refresh); for (const stop of stops) stop(); };
    },
  };
}
