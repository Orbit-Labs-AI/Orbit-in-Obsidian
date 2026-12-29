import { copyFiles, moveFiles, refusals, type LeftBecause, type MoveStep } from "../../../contracts/split-moves.ts";
import { digest, Refusal, type FileInfo, type Files, type Speaker } from "../../../kernel/index.ts";
import { parentOf } from "../../../shared/paths.ts";
import type { SplitEngine } from "../engine.ts";

export type Placement = { from: string; to: string };
export type Left = { path: string; why: LeftBecause };
export type Step = MoveStep & Placement;
export type Progress = (doing: "checking" | "moving" | "links", done: number, total: number, path?: string) => void;
export const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const join = (parent: string, name: string) => parent ? parent + "/" + name : name;
export const folded = (path: string) => path.normalize("NFC").toLowerCase();
export const inside = (path: string, parent: string) => path === parent || path.startsWith(parent + "/");
export const refused = (code: keyof typeof refusals) => new Refusal(code, refusals[code]);
export const note = (path: string) => /\.(?:md|markdown|canvas)$/i.test(path);

export function allowed(engine: SplitEngine, caller: Speaker, path: string, into: string, copy = false, target = join(into, leaf(path))) {
  if (engine.gate.waitingForRights) throw refused("rights-unknown");
  for (const item of [path, into]) {
    if (item && (item.length > 1000 || engine.isStoreRoot(item) || engine.isProtected(item) || /[\\:\x00-\x1f]/.test(item)
      || item.split("/").some(part => !part || part.startsWith(".") || /[. ]$/.test(part)))) throw refused("not-allowed-here");
  }
  engine.gate.checkPath(target, path, caller);
  const may = copy ? caller.may(copyFiles, { paths: [path], into }) : caller.may(moveFiles, { paths: [path], into });
  if (!may.yes) throw new Refusal(may.code, may.says);
}

export function chosen(paths: readonly string[]) {
  const roots = new Set(paths.map(folded));
  const used = new Set<string>();
  return paths.filter(path => {
    const key = folded(path);
    if (!key || used.has(key)) return false;
    used.add(key);
    for (let p = parentOf(key); p; p = parentOf(p)) if (roots.has(p)) return false;
    return true;
  });
}

export async function proof(files: Files, info: FileInfo, children?: readonly string[]) {
  if (info.folder) return digest(JSON.stringify([...(children ?? [...files.all()].filter(i => parentOf(i.path) === info.path).map(i => leaf(i.path)))].sort()));
  return note(info.path) ? digest(await files.read(info.path)) : String(info.bytes);
}

function numbered(path: string, n: number, folder: boolean) {
  const dot = path.lastIndexOf(".");
  const at = !folder && dot > path.lastIndexOf("/") + 1 ? dot : path.length;
  return path.slice(0, at) + " " + n + path.slice(at);
}

export async function plan(engine: SplitEngine, caller: Speaker, paths: readonly string[], into: string, copy: boolean, progress: Progress) {
  const files = engine.files!, roots = chosen(paths), selected = new Set(roots.map(folded));
  const taken = new Set<string>(), numbers = new Map<string, number>(), contents = new Map<string, string[]>();
  const members = new Map<string, FileInfo[]>(), steps: Step[] = [], left: Left[] = [];
  if (!roots.length) throw refused("nothing-to-move");
  if (into && !files.get(into)?.folder) throw new Refusal("missing", { en: "The destination folder is missing.", zh: "目标文件夹已不存在。" });
  let visited = 0;
  for (const info of files.all()) {
    const key = folded(info.path);
    taken.add(key);
    const dir = parentOf(info.path);
    if (!contents.has(dir)) contents.set(dir, []);
    contents.get(dir)!.push(leaf(info.path));
    for (let p = key; p; p = parentOf(p)) {
      if (!selected.has(p)) continue;
      const relative = info.path.split("/").slice(p.split("/").length - 1).join("/");
      allowed(engine, caller, info.path, parentOf(join(into, relative)), copy);
      if (!members.has(p)) members.set(p, []);
      members.get(p)!.push(info);
      break;
    }
    if (++visited % 128 === 0) await engine.context.work.breathe(caller);
  }
  for (const from of roots) {
    const info = files.get(from);
    allowed(engine, caller, from, into, copy);
    if (!info) { left.push({ path: from, why: "missing" }); continue; }
    const goal = join(into, leaf(from));
    if (info.folder && inside(folded(into), folded(from))) { left.push({ path: from, why: "inside" }); continue; }
    if (!copy && (folded(goal) === folded(from) || info.folder && taken.has(folded(goal)))) {
      left.push({ path: from, why: "exists" }); continue;
    }
    let to = goal, n = numbers.get(folded(goal)) ?? 0;
    while (taken.has(folded(to))) to = numbered(goal, ++n, info.folder);
    numbers.set(folded(goal), n);
    taken.add(folded(to));
    const target = copy ? members.get(folded(from)) ?? [info] : [info];
    for (const file of target) {
      const destination = to + file.path.slice(from.length);
      if (destination.length > 1000 || steps.length >= 10_000) throw new Refusal("too-many", { en: "Choose fewer items or a shorter path.", zh: "请选择更少的项目或更短的路径。" });
      steps.push({ does: copy && file.folder ? "make" : "move", from: file.path, to: destination, folder: file.folder, proof: "" });
    }
    if (steps.length % 64 === 0) {
      progress("checking", steps.length, Math.max(steps.length, roots.length), from);
      await engine.context.work.breathe(caller);
    }
  }
  if (copy) steps.sort((a, b) => a.to.length - b.to.length);
  const notes = [...members.values()].flatMap(items => items.filter(i => !i.folder && note(i.path)).map(i => i.path));
  return { steps, left, notes, contents };
}
