import type { LogPieces } from "../../contracts/guard.ts";
import type { Act, Context } from "../../kernel/index.ts";
import { legacyOrbitFolder, logFolder, orbitFolder } from "../../shared/orbit-root.ts";

const folders = [logFolder, legacyOrbitFolder + "log/"];
export const logPath = (path: string) => folders.some(folder => path.toLowerCase().startsWith(folder.toLowerCase()));

export async function preserved(context: Context, { removed, kept }: LogPieces, signal: AbortSignal) {
  const covered = new Set<string>(), held = new Set<string>(), copies = new Map<string, Act[]>();
  for (const files of [kept, removed]) for (const [path, raw] of files) {
    signal.throwIfAborted();
    if (files === kept && removed.has(path)) continue;
    const root = path.startsWith(logFolder) ? orbitFolder : legacyOrbitFolder;
    if (!path.startsWith(root + "log/")) continue;
    if (files === kept && context.holdsNeverShared(raw)) { held.add(path); continue; }
    const content = await context.inspectLog(path.slice(root.length), raw);
    if (content.warning || !content.acts.length) continue;
    const device = path.slice(0, path.lastIndexOf("/") + 1);
    if (files === kept) {
      for (const act of content.acts) {
        const key = device + act.act;
        const list = copies.get(key) ?? [];
        list.push(act);
        copies.set(key, list);
      }
    } else if (content.acts.every(original => copies.get(device + original.act)?.some(candidate =>
      context.preservesLog(original, candidate)))) covered.add(path);
  }
  return { covered, held };
}
