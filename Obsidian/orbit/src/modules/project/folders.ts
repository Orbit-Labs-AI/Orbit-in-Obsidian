import { localRights } from "../../contracts/access.ts";
import { fileRegister, registeredFiles, registerChanged, type RegisterChange } from "../../contracts/document.ts";
import { connectProject, moveFolder, projectLimits, projects, type Project, type ProjectKey } from "../../contracts/project.ts";
import { digest, files, filesChanged, Refusal, type Context, type Look, type Of, type Tx } from "../../kernel/index.ts";
import { cleaned, folderKey, Homes, movedFolder, whyNoProject } from "../../shared/home.ts";
import { watchPoint } from "../../shared/points.ts";
import { projectPermission } from "./rights.ts";

type Folders = Readonly<Record<string, string>>;
type Change = NonNullable<Of<typeof connectProject.input>["folders"]>;

export function folderId(path: string, current: Folders): string {
  const key = folderKey(path);
  let id = digest(key);
  while (current[id] !== undefined && folderKey(current[id]!) !== key) id = digest(id);
  return id;
}

function inferred(folder: string, moves: RegisterChange["moved"]): string | undefined {
  const depth = folder.split("/").length;
  let found: string | undefined;
  for (const { from, to } of moves) {
    if (!folderKey(from).startsWith(folderKey(folder) + "/")) continue;
    const suffix = cleaned(from).split("/").slice(depth);
    const parts = cleaned(to).split("/");
    if (suffix.length >= parts.length || suffix.join("/") !== parts.slice(-suffix.length).join("/")) return;
    const target = parts.slice(0, -suffix.length).join("/");
    if (found !== undefined && folderKey(found) !== folderKey(target)) return;
    found = target;
  }
  return found;
}

export function bindings(context: Context) {
  const vault = context.has(files) ? context.use(files) : undefined;
  const register = watchPoint(context, fileRegister);
  let cache: { scope: string; homes: Homes } | undefined;
  const forget = () => { cache = undefined; };
  context.live(projects, {}, forget);
  context.rights(forget);
  const exists = (path: string) => path === "" || vault?.get(path)?.folder === true;
  const forbidden = (path: string, look: Look) => whyNoProject(path, context.workspace.kind)
    ?? (path && register.now?.privacy(path, look) === "private" && context.workspace.kind === "team" ? "private" : null);
  function home(path: string, eye: Look) {
    const scope = JSON.stringify([eye.by, eye.readPrivate()]);
    if (cache?.scope !== scope) cache = { scope, homes: new Homes(eye.all(projects)) };
    const here = cleaned(path);
    if (forbidden(here, eye) || here && register.now?.privacy(here, eye) === "unknown") return { home: null, folder: null, rivals: [], also: [] };
    return cache.homes.of(here, register.now?.keysOf(here, eye));
  }
  function additions(tx: Tx, paths: readonly string[], current: Folders, item?: ProjectKey) {
    if (!paths.length) return {};
    if (!localRights(context, tx.by).maintains) throw new Refusal("not-allowed", { zh: "只有维护者可以设置项目文件夹", en: "Only a maintainer can set project folders." });
    const taken = new Set<string>();
    for (const row of tx.visible.all(projects)) if (!row.archived && row.key !== item) {
      for (const path of Object.values(row.folders)) taken.add(folderKey(path));
    }
    const seen = new Set(Object.values(current).map(folderKey)), add: Record<string, string> = {};
    for (const raw of paths) {
      const path = cleaned(raw), key = folderKey(path), why = forbidden(path, tx.visible);
      if (why) throw new Refusal(why, connectProject.refuses![why]!);
      if (taken.has(key)) throw new Refusal("folder-taken", connectProject.refuses!["folder-taken"]!);
      if (seen.has(key)) continue;
      if (!exists(path)) throw new Refusal("no-folder", connectProject.refuses!["no-folder"]!);
      if (seen.size >= projectLimits.folders) throw new Refusal("too-many", connectProject.refuses!["too-many"]!);
      add[folderId(path, { ...current, ...add })] = path;
      seen.add(key);
    }
    return add;
  }
  function connect(tx: Tx, row: Project, { add = [], remove = [] }: Change) {
    const gone = new Set(remove.map(folderKey)), kept: Record<string, string> = {}, edits: Record<string, string | null> = {};
    for (const [id, path] of Object.entries(row.folders)) {
      if (gone.has(folderKey(path))) edits[id] = null;
      else kept[id] = path;
    }
    Object.assign(edits, additions(tx, add, kept, row.key));
    if (Object.keys(edits).length) tx.change(projects, row.key, { folders: edits });
  }
  function move(tx: Tx, { from, to }: Of<typeof moveFolder.input>) {
    const changed: ProjectKey[] = [];
    if (!from || !to || forbidden(to, tx.visible) || !exists(cleaned(to))) return { projects: changed };
    for (const row of tx.visible.all(projects)) {
      if (!projectPermission(context, tx, row, "connect").yes) continue;
      const edits: Record<string, string> = {};
      for (const [key, old] of Object.entries(row.folders)) {
        const path = movedFolder(old, from, to);
        if (path !== null && !forbidden(path, tx.visible) && exists(path)) edits[key] = path;
      }
      if (!Object.keys(edits).length) continue;
      tx.change(projects, row.key, { folders: edits });
      changed.push(row.key);
    }
    return { projects: changed };
  }
  const pending = new Map<string, string>();
  function follow(from: string, to: string) {
    if (!from || from === to || forbidden(to, context)) return;
    for (const [first, last] of pending) {
      const next = movedFolder(last, from, to);
      if (next !== null) pending.set(first, next);
    }
    pending.set(from, to);
    context.work.once("project:folders", "now", async speaker => {
      const moves = [...pending];
      pending.clear();
      for (const [from, to] of moves) if (from !== to && exists(to)) await speaker.call(moveFolder, { from, to });
    });
  }
  context.hear(filesChanged, ({ moved }) => {
    for (const entry of moved) if (entry.folder) follow(entry.from, entry.to);
  });
  context.hear(registerChanged, ({ moved }) => {
    if (!moved.length || !vault) return;
    for (const row of context.all(projects)) for (const path of Object.values(row.folders)) {
      if (!path || exists(path)) continue;
      const to = inferred(path, moved);
      if (!to || !exists(to)) continue;
      const prefix = folderKey(path) + "/";
      if (![...context.all(registeredFiles)].some(file => !file.gone && folderKey(file.path).startsWith(prefix))) follow(path, to);
    }
  });
  return { home, additions, connect, move };
}
