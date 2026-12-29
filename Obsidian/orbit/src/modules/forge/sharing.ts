import { canRegisterPath } from "../../contracts/document.ts";
import { refusals } from "../../contracts/forge-act.ts";
import { files, Refusal, type Context, type FileInfo, type Look } from "../../kernel/index.ts";
import type { Outgoing } from "../../shared/outgoing.ts";
import { getFileRegister } from "./publish/records.ts";

export function cleanPath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

export function sharedSources(ctx: Context, eye: Look) {
  const store = ctx.has(files) ? ctx.use(files) : undefined;
  const register = getFileRegister(ctx);
  const seen = new Map<string, FileInfo>();
  let blocked = false;

  const shared = (path: string) => {
    if (!canRegisterPath(path) || /^(?:Archive|Private|Orbit-Ob)\//i.test(path)) return false;
    const info = store?.get(path);
    if (!info || info.folder || info.path !== path || register?.privacy(path, eye) !== "shared") return false;
    const previous = seen.get(path);
    if (!previous) seen.set(path, { ...info });
    return !previous || previous.changed === info.changed && previous.bytes === info.bytes && previous.created === info.created;
  };
  const track = (path: string) => {
    if (!shared(path)) blocked = true;
    return !blocked;
  };
  const resolve = (from: string, target: string, note = false): string | null => {
    if (!store || !target) return null;
    const clean = note ? cleanPath(target.replace(/\.md$/i, "")) + ".md" : cleanPath(target);
    if (!canRegisterPath(clean)) return null;
    const dir = from.slice(0, from.lastIndexOf("/") + 1);
    if (dir && store.get(dir + clean)) return dir + clean;
    if (store.get(clean)) return clean;
    const lower = clean.toLowerCase();
    let found: string | null = null;
    for (const info of store.all()) {
      const path = info.path.toLowerCase();
      if (info.folder || path !== lower && !path.endsWith("/" + lower)) continue;
      if (found) return null;
      found = info.path;
    }
    return found;
  };
  const links = (out: Outgoing, from: string) => {
    for (const { ref, inner, kind } of out.cuts) {
      if (kind === "local-address") blocked = true;
      if (!ref) continue;
      const path = "note" in ref ? ref.note ? resolve(from, ref.note, true) : from : resolve(from, ref.target);
      if (!path || !track(path)) {
        blocked = true;
        return;
      }
      if (inner) links(inner, path);
    }
  };
  const valid = () => {
    if (!seen.size) return !blocked;
    if (getFileRegister(ctx) !== register) blocked = true;
    for (const path of seen.keys()) if (!track(path)) return false;
    return !blocked;
  };
  const verify = () => {
    if (!valid()) throw new Refusal("stays-here", refusals["stays-here"]);
  };
  const versions = () => Array.from(seen.values(), ({ path, changed, bytes, created }) => [path, changed, bytes, created]);
  return { store, register, track, resolve, links, valid, verify, versions };
}
