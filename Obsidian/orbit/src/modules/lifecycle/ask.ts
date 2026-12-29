import { impact, openPreview, ownWays, type OwnWay } from "../../contracts/lifecycle.ts";
import type { Context, Stop } from "../../kernel/index.ts";

let seq = 0;

export function watchOwnWays(context: Context): Stop {
  if (!context.has(ownWays)) return () => {};
  return context.use(ownWays).watch((way: OwnWay, signal: AbortSignal): Promise<"mine" | "go on"> => {
    if (signal.aborted || !way.paths.length) return Promise.resolve("go on");
    return new Promise<"mine" | "go on">(resolve => {
      const done = (answer: "mine" | "go on") => resolve(answer);
      const onAbort = () => done("go on");
      signal.addEventListener("abort", onAbort, { once: true });
      context.work.once(`lifecycle.own-ways.${++seq}`, "soon", async caller => {
        try {
          if (signal.aborted) { done("go on"); return; }
          const { out } = await caller.call(impact, { action: way.action, paths: way.paths, ...(way.to ? { to: way.to } : {}) }, { signal });
          if (signal.aborted) { done("go on"); return; }
          if (
            way.action === "delete"
            && out.records.length === 0
            && !(out.attachments && out.attachments.some(a => !a.stays))
          ) {
            done("go on");
            return;
          }
          await caller.call(openPreview, { action: way.action, paths: way.paths }, { signal });
          done("mine");
        } catch {
          done("go on");
        } finally {
          signal.removeEventListener("abort", onAbort);
        }
      });
    });
  });
}
