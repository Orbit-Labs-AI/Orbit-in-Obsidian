import { impact, openPreview, ownWays, type OwnWay } from "../../contracts/lifecycle.ts";
import type { Context, Stop } from "../../kernel/index.ts";

export function watchOwnWays(context: Context): Stop {
  if (!context.has(ownWays)) return () => {};
  let seq = 0;
  return context.use(ownWays).watch((way: OwnWay, signal: AbortSignal): Promise<"mine" | "go on"> => {
    if (signal.aborted || !way.paths.length) return Promise.resolve("go on");
    return new Promise<"mine" | "go on">(resolve => {
      context.work.once(`lifecycle.own-ways.${++seq}`, "soon", async caller => {
        try {
          if (signal.aborted) { resolve("go on"); return; }
          const { out } = await caller.call(impact, { action: way.action, paths: way.paths, ...(way.to ? { to: way.to } : {}) }, { signal });
          if (signal.aborted) { resolve("go on"); return; }
          if (
            way.action === "delete"
            && out.records.length === 0
            && !(out.attachments && out.attachments.some(a => !a.stays))
          ) {
            resolve("go on");
            return;
          }
          await caller.call(openPreview, { action: way.action, paths: way.paths }, { signal });
          resolve("mine");
        } catch {
          resolve("go on");
        }
      });
    });
  });
}
