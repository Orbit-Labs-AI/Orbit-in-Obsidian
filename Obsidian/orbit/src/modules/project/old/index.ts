import { projectLimits, projects as collection, type ProjectKey } from "../../../contracts/project.ts";
import type { Values } from "../../../kernel/index.ts";
import { canonical, compare, fold, oneLine, plain, shorten, uuidOf, type Remark } from "../../../shared/old.ts";

export interface Connection {
  readonly folders: readonly string[];
  readonly repositories: readonly string[];
  readonly branches: Readonly<Record<string, string>>;
  readonly targets: Readonly<Record<string, string>>;
}
export interface OldProject { readonly id: string; readonly name: string; readonly from: string; readonly place: string; readonly connection: Connection }
export interface OldProjects { readonly projects: readonly OldProject[]; readonly remarks: readonly Remark[] }
export interface TakenProject {
  readonly key: ProjectKey;
  readonly record: { readonly from: string; readonly place: string; readonly values: Values<typeof collection> };
  readonly later: Connection;
}
export interface Question { readonly is: "which" | "same" | "folder"; readonly words: string; readonly keys: readonly ProjectKey[] }
export interface TakenProjects {
  readonly projects: readonly TakenProject[];
  readonly questions: readonly Question[];
  readonly remarks: readonly Remark[];
  keyOf(text: string): ProjectKey;
}

const says = {
  file: { zh: "旧的项目文件已损坏，无法读取。原文附在这里，文件保持原样。", en: "The old projects file is damaged and can't be read. It stands here word for word, and the file stays as it is." },
  newer: { zh: "旧的项目文件由更新版本的 Orbit 写入，未读取。原文附在这里。", en: "A newer Orbit wrote the projects file, so it wasn't read. It stands here word for word." },
  row: { zh: "这个项目无法识别，未导入；其他项目不受影响。原文附在这里。", en: "This project can't be understood, so it wasn't taken over. The others aren't affected. It stands here word for word." },
  value: { zh: "项目已保留，但这个值无法使用。原值附在这里。", en: "The project is kept, but this value can't be used. It stands here as it was." },
  long: { zh: "项目名称超过 100 字，完整名称附在这里。", en: "The name of the project was longer than 100 characters. The whole name stands here." },
  id: { zh: "两个项目用了同一个编号。这一个换了新编号，两个都已保留。", en: "Two projects had the same ID. This one has a new ID, and both are kept." },
  which: { zh: "有几个项目叫这个名称，任务暂时归入其中一个，请选择。", en: "Several projects have this name. The tasks are in one of them for now; choose." },
  same: { zh: "这两个名称可能指同一个项目，请确认。两个都已保留。", en: "These two names may mean one project. Both are kept until somebody confirms." },
  folder: { zh: "两个项目用了同一个文件夹。它先归旧版选中的那个，发布前请确认。", en: "Two projects had the same folder. It stays with the one that the old build chose; confirm before anything is published." },
  later: { zh: "文件夹、仓库、分支和发布位置已保留，等项目有这些字段时再放入。", en: "Folders, repository, branch and publishing folder are kept until projects have these fields." },
} as const;

const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/, HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d+)?$/;
export const sources = { team: "orbit-collab", personal: "orbit-personal", texts: "orbit-task-projects" } as const;
export const folderOf = (value: string) => value.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
export const pathKey = (path: string) => folderOf(path).normalize("NFC").toLowerCase().normalize("NFC");
const repositoryOf = (value: unknown) => {
  const name = typeof value === "string" ? value.trim().replace(/^https?:\/\/(?:www\.)?github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "") : "";
  return REPOSITORY.test(name) && !/\/\.{1,2}$/.test(name) ? name : "";
};
const isProtected = (folder: string) => folder.split("/").some(part => part.startsWith(".") || !part.trim()) || /^(?:archive|collaboration|orbit|私有)$/i.test(folder.split("/")[0]!) || /[\0-\x1f\x7f]/.test(folder);
const none: Connection = { folders: [], repositories: [], branches: {}, targets: {} };

function load(text: string, path: string): { readonly rows: Record<string, unknown> | readonly unknown[] | null; readonly remarks: Remark[] } {
  if (!text.trim()) return { rows: null, remarks: text ? [{ is: "damaged", says: says.file, words: "", path }] : [] };
  let read: unknown;
  try { read = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { read = undefined; }
  const rows = Array.isArray(read) ? read : plain(read) ? read.projects : undefined, isNewer = plain(read) && typeof read.schema === "number" && read.schema > 1;
  if (!isNewer && (Array.isArray(rows) || plain(rows))) return { rows, remarks: [] };
  return { rows: null, remarks: [{ is: "damaged", says: isNewer ? says.newer : says.file, words: text, path }] };
}

function rowOf(id: string, row: Record<string, unknown>, isTeam: boolean, place: string, remarks: Remark[]): OldProject | null {
  const repository = repositoryOf(row.repo), name = typeof row.name === "string" ? row.name.trim() : "", own = id || repository;
  if (!own || (!name && !repository)) return null;
  const refuse = (field: string, value: unknown) => { remarks.push({ is: "value", says: says.value, words: typeof value === "string" ? value : canonical(value), field, path: place, id: own }); };
  if (!repository && row.repo !== undefined) refuse("repo", row.repo);
  const folder = typeof row.folder === "string" ? folderOf(row.folder) : null, isRoot = folder === "" && (!isTeam || row.folder === "");
  if (row.folder !== undefined && row.folder !== null && (folder === null || (folder && isProtected(folder)))) refuse("folder", row.folder);
  const given = typeof row.host === "string" ? row.host.trim().toLowerCase() : "", host = given && HOST.test(given) ? given : "github.com", full = `${host}/${repository}`;
  if (given && given !== host) refuse("host", row.host);
  const branch = typeof row.branch === "string" ? row.branch.trim() : "", target = typeof row.docs === "string" ? folderOf(row.docs) : null;
  if (row.docs !== undefined && (target === null || target.split("/").some(part => part === ".." || part.startsWith(".")))) refuse("docs", row.docs);
  const isTarget = target !== null && !target.split("/").some(part => part.startsWith("."));
  for (const field of Object.keys(row)) if (!["id", "name", "repo", "folder", "docs", "branch", "host", "isDefault"].includes(field)) refuse(field, row[field]);
  return {
    id: own, name: name || repository.split("/")[1]!, from: isTeam ? sources.team : sources.personal, place,
    connection: {
      folders: folder && !isProtected(folder) ? [folder] : isRoot || (!isTeam && folder === null) ? [""] : [],
      repositories: repository ? [full] : [], branches: repository && branch ? { [full]: branch } : {}, targets: repository && isTarget ? { [full]: target } : {},
    },
  };
}

export function readTeamProjects(text: string, path = "Tools/obsidian/projects.json"): OldProjects {
  const { rows, remarks } = load(text, path), projects: OldProject[] = [];
  const all = Array.isArray(rows) ? rows.map(row => [plain(row) && typeof row.id === "string" ? row.id : "", row] as const) : Object.entries(rows ?? {}).sort(([a], [b]) => compare(a, b));
  for (const [id, row] of all) {
    const read = plain(row) ? rowOf(id.trim(), row, true, path, remarks) : null;
    if (read) projects.push(read); else remarks.push({ is: "damaged", says: says.row, words: JSON.stringify({ [id]: row }), path });
  }
  return { projects, remarks };
}

export function readPersonalProjects(text: string, path = "Orbit/projects.json"): OldProjects {
  const { rows, remarks } = load(text, path), projects: OldProject[] = [], defaults: OldProject[] = [];
  for (const [id, row] of Array.isArray(rows) ? rows.map(row => ["", row] as const) : Object.entries(rows ?? {})) {
    const own = plain(row) && typeof row.id === "string" && row.id.trim() ? row.id.trim() : id, read = plain(row) ? rowOf(own, row, false, path, remarks) : null;
    if (!read) { remarks.push({ is: "damaged", says: says.row, words: JSON.stringify(row), path }); continue; }
    projects.push(read);
    if (plain(row) && row.isDefault) defaults.push(read);
  }
  const first = defaults[0];
  if (first && !projects.some(one => one.connection.folders.includes(""))) projects[projects.indexOf(first)] = { ...first, connection: { ...first.connection, folders: [...first.connection.folders, ""] } };
  return { projects, remarks };
}

export function settleProjects(files: readonly OldProjects[], texts: Iterable<string>): TakenProjects {
  const remarks: Remark[] = files.flatMap(one => one.remarks), questions: Question[] = [], taken: { readonly key: ProjectKey; readonly old: OldProject; readonly names: readonly string[] }[] = [];
  const said = [...new Set(texts)].filter(text => text.trim()).sort(compare), old = files.flatMap(one => one.projects);
  const reserved = new Set([...old.map(one => one.id), ...said.map(text => text.trim())]), used = new Set<string>();
  const make = (seed: string) => { let id = uuidOf(seed); while (reserved.has(id) || used.has(id)) id = uuidOf(`${id}\0${seed}`); return id; };
  const folders = new Map<string, ProjectKey>(), seen = new Set<string>();
  for (const one of old) {
    const whole = canonical({ ...one, place: "" });
    if (seen.has(whole)) continue;
    seen.add(whole);
    const isKey = one.id.length <= 190, id = isKey && !used.has(one.id) ? one.id : make(`project\0${whole}`), key: ProjectKey = `project:${id}`;
    if (used.has(one.id)) remarks.push({ is: "decided", says: says.id, words: one.name, path: one.place, id });
    used.add(id);
    const own = one.connection.folders.filter(folder => {
      const holder = folders.get(pathKey(folder));
      if (holder === undefined) { folders.set(pathKey(folder), key); return true; }
      questions.push({ is: "folder", words: folder, keys: [holder, key] });
      remarks.push({ is: "guess", says: says.folder, words: folder || "/", field: "folder", path: one.place, id });
      return false;
    });
    taken.push({ key, old: { ...one, connection: { ...one.connection, folders: own } }, names: [] });
  }
  const keys = new Map<string, ProjectKey>(), fresh = new Map<string, string[]>();
  const named = (text: string) => taken.filter(one => one.old.name === text).concat(taken.filter(one => one.old.name !== text && fold(one.old.name) === fold(text)));
  for (const text of said) {
    const exact = taken.find(one => one.key === `project:${text.trim()}`), found = exact ? [exact] : named(text.trim());
    if (found.length > 1) {
      const all = found.map(one => one.key).sort(compare);
      questions.push({ is: "which", words: text, keys: all });
      remarks.push({ is: "guess", says: says.which, words: text, field: "project" });
      keys.set(text, all[0]!);
    } else if (found[0]) keys.set(text, found[0].key);
    else fresh.set(fold(text), [...fresh.get(fold(text)) ?? [], text]);
  }
  for (const [folded, spellings] of [...fresh].sort(([a], [b]) => compare(a, b))) {
    const id = make(`project\0${folded}`), key: ProjectKey = `project:${id}`, [name, ...names] = [...new Set(spellings.map(oneLine))];
    used.add(id);
    for (const text of spellings) keys.set(text, key);
    taken.push({ key, old: { id, name: name!, from: sources.texts, place: "", connection: none }, names });
  }
  const alike = new Map<string, ProjectKey[]>();
  for (const { key, old: one } of taken) for (const word of new Set([one.name, ...one.connection.repositories.map(repository => repository.split("/").at(-1)!)].map(name => fold(name).replace(/[^\p{L}\p{N}]+/gu, "")))) if (word) alike.set(word, [...alike.get(word) ?? [], key]);
  const asked = new Set<string>();
  for (const [, all] of alike) {
    const pair = [...new Set(all)].sort(compare), sign = pair.join();
    if (pair.length < 2 || asked.has(sign)) continue;
    asked.add(sign);
    const words = taken.filter(one => pair.includes(one.key)).map(one => one.old.name).join("\n");
    questions.push({ is: "same", words, keys: pair });
    remarks.push({ is: "guess", says: says.same, words, field: "project" });
  }
  const projects = taken.map(({ key, old: one, names }): TakenProject => {
    const about = { ...(one.place && { path: one.place }), id: one.id }, name = shorten(oneLine(one.name), projectLimits.name);
    if (oneLine(one.name).length > projectLimits.name) remarks.push({ is: "value", says: says.long, words: one.name, field: "name", ...about });
    if (one.connection.folders.length || one.connection.repositories.length) remarks.push({ is: "later", says: says.later, words: JSON.stringify(one.connection), ...about });
    return { key, later: one.connection, record: { from: one.from, place: one.place, values: { name, formerNames: names.map(other => shorten(other, projectLimits.name)).filter(other => other !== name).slice(0, 100), note: null, files: [], lead: null, members: [], archived: false } } };
  });
  return {
    projects, questions, remarks,
    keyOf(text) {
      const key = keys.get(text);
      if (!key) throw new RangeError("This project text was not among the texts that were settled.");
      return key;
    },
  };
}
