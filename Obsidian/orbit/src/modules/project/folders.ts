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

function writeFolders(tx: Tx, row: Project, edits: Record<string, string | null>) {
  tx.change(projects, row.key, { folders: edits });
  for (const [key, next] of Object.entries(edits)) {
    const path = "folders/" + key, current = row.folders[key];
    if (current === undefined) continue;
    const rivals = row.$.open.flatMap(one => one.is === "other-value" && one.field === path ? [one.value] : []);
    if (rivals.length && rivals.every(value => typeof value === "string" && folderKey(value) === folderKey(current))) {
      tx.restore(projects, row.key, path, next);
    }
  }
}

export function bindings(context: Context) {
  const vault = context.has(files) ? context.use(files) : undefined;
  const register = watchPoint(context, fileRegister);
  let cache: { scope: string; homes: Homes } | undefined;
  const forget = () => { cache = undefined; };
  context.defer(context.rights(forget));
  const exists = (path: string) => path === "" || vault?.get(path)?.folder === true;
  const forbidden = (path: string, look: Look) => whyNoProject(path, context.workspace.kind)
    ?? (register.now?.privacy(path ? path + "/index.md" : "index.md", look) === "shared" ? null : "private");
  function home(path: string, eye: Look, fresh = false) {
    const here = cleaned(path);
    if (forbidden(here, eye) || here && register.now?.privacy(here, eye) !== "shared") return { home: null, folder: null, rivals: [], also: [] };
    const scope = JSON.stringify(eye.by);
    if (fresh || cache?.scope !== scope) cache = { scope, homes: new Homes(eye.all(projects, "shared")) };
    return cache.homes.of(here, register.now?.keysOf(here, eye));
  }
  function additions(tx: Tx, paths: readonly string[], current: Folders, item?: ProjectKey) {
    if (!paths.length) return {};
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
      const present = exists(path) ? path : [...vault?.all() ?? []].find(one => one.folder && folderKey(one.path) === key)?.path;
      if (present === undefined) throw new Refusal("no-folder", connectProject.refuses!["no-folder"]!);
      if (present !== path && forbidden(present, tx.visible)) throw new Refusal("private", connectProject.refuses!.private!);
      if (seen.size >= projectLimits.folders) throw new Refusal("too-many", connectProject.refuses!["too-many"]!);
      add[folderId(path, { ...current, ...add })] = present;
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
    if (Object.keys(edits).length) writeFolders(tx, row, edits);
  }
  function relocate(tx: Tx, row: Project, { from, to }: Of<typeof moveFolder.input>) {
    if (!from || !to || forbidden(cleaned(to), tx.visible) || !exists(cleaned(to))) return;
    const taken = new Set<string>();
    for (const other of tx.visible.all(projects)) if (!other.archived && other.key !== row.key) {
      for (const path of Object.values(other.folders)) taken.add(folderKey(path));
    }
    const edits: Record<string, string> = {};
    for (const [key, old] of Object.entries(row.folders)) {
      const path = movedFolder(old, from, to);
      if (path !== null && !forbidden(path, tx.visible) && !taken.has(folderKey(path)) && exists(path)) edits[key] = path;
    }
    if (Object.keys(edits).length) writeFolders(tx, row, edits);
  }
  function move(tx: Tx, move: Of<typeof moveFolder.input>) {
    const changed: ProjectKey[] = [];
    if (forbidden(cleaned(move.to), tx.visible)) return { projects: changed };
    for (const row of tx.visible.all(projects)) {
      if (!Object.values(row.folders).some(path => movedFolder(path, move.from, move.to) !== null)
        || !projectPermission(context, tx, row, "connect").yes) continue;
      tx.do(connectProject, { project: row.key, move });
      if (tx.need(projects, row.key).folders !== row.folders) changed.push(row.key);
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
  function reconcile(moved: RegisterChange["moved"]) {
    if (!moved.length || !vault) return;
    for (const row of context.all(projects)) for (const path of Object.values(row.folders)) {
      if (!path || exists(path)) continue;
      const to = inferred(path, moved);
      if (!to || !exists(to)) continue;
      const prefix = folderKey(path) + "/";
      if (![...context.all(registeredFiles)].some(file => !file.gone && folderKey(file.path).startsWith(prefix))) follow(path, to);
    }
  }
  context.hear(registerChanged, ({ moved }) => reconcile(moved));
  context.work.once("project:startup", "now", async () => {
    await register.ready;
    if (!context.signal.aborted) reconcile(register.now?.startupMoves?.(context) ?? []);
  });
  context.defer(context.live(projects, {}, rows => {
    forget();
    if (!vault || !localRights(context, context.by).maintains) return;
    const moved = new Map<string, string>();
    for (const row of rows) if (!row.archived) for (const [id, path] of Object.entries(row.folders)) {
      if (digest(folderKey(path)) !== id) moved.set(id, path);
    }
    if (!moved.size) return;
    for (const row of rows) if (!row.archived) for (const path of Object.values(row.folders)) {
      if (exists(path)) continue;
      let at = path.lastIndexOf("/");
      while (at > 0) {
        const old = path.slice(0, at), next = moved.get(digest(folderKey(old)));
        if (next && !exists(old) && exists(next + path.slice(at))) {
          follow(old, next);
          break;
        }
        at = path.lastIndexOf("/", at - 1);
      }
    }
  }));
  return { home, additions, connect, relocate, move, exists, forbidden, register };
}
