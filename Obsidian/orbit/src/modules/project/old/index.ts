import { projects as collection, type ProjectKey } from "../../../contracts/project.ts";
import type { Values } from "../../../kernel/index.ts";
import { canonical, compare, fit, fold, oneLine, plain, uninterrupted, type Remark } from "../../../shared/old.ts";
import { uuidOf } from "../../../kernel/index.ts";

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
  keyOf(text: string): ProjectKey | null;
}

const says = {
  file: { zh: "旧的项目文件已损坏，无法读取。原文附在这里，文件保持原样。", en: "The old projects file is damaged and can't be read. The original text is included below, and the file remains unchanged." },
  newer: { zh: "旧的项目文件由更新版本的 Orbit 写入，未读取。原文附在这里。", en: "A newer version of Orbit wrote the projects file, so it was not read. The original text is included below." },
  row: { zh: "这个项目无法识别，未导入；其他项目不受影响。原文附在这里。", en: "This project could not be recognized and was not imported; other projects are unaffected. The original text is included below." },
  value: { zh: "项目已保留，但这个值无法使用。原值附在这里。", en: "The project was kept, but this value could not be used. The original value is included below." },
  shortened: { zh: "项目名称超过 100 字，已截短，完整名称附在这里。", en: "The project name exceeded 100 characters and was shortened. The full name is included below." },
  left: { zh: "这些旧名称无法保留，已略去。原文附在这里。", en: "These former names could not be kept and were omitted. The original names are included below." },
  key: { zh: "项目的旧编号无法继续使用，已换成新编号。指向旧编号的任务仍归入这个项目。", en: "The old ID of this project can't be used any more, so it has a new one. Tasks that name the old ID still belong to it." },
  id: { zh: "两个项目用了同一个编号。这一个换了新编号，两个都已保留。", en: "Two projects had the same ID. This one has a new ID, and both are kept." },
  which: { zh: "有几个项目使用这个名称或编号。原文已保留，请选择项目。", en: "Several projects use this name or ID. The original words are kept. Choose a project." },
  same: { zh: "这些名称可能指同一个项目，请确认。确认前全部保留。", en: "These names may mean one project. All of them are kept until somebody confirms." },
  folder: { zh: "两个项目用了同一个文件夹。它先归旧版选中的那个，发布前请确认。", en: "Two projects had the same folder. It stays with the one that the old build chose; confirm before anything is published." },
  later: { zh: "已保留 Git 仓库、分支和发布位置，以便稍后设置。", en: "Repository, branch and publishing folder are kept for later setup." },
} as const;

const REPOSITORY = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/, HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d+)?$/;
export const sources = { team: "orbit-collab", personal: "orbit-personal", texts: "orbit-task-projects" } as const;
export const folderOf = (value: string) => value.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "");
export const pathKey = (path: string) => folderOf(path).normalize("NFC").toLowerCase().normalize("NFC");
const repositoryOf = (value: unknown) => {
  const name = typeof value === "string" ? value.trim().replace(/^https?:\/\/(?:www\.)?github\.com\//i, "").replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "") : "";
  return REPOSITORY.test(name) && !/\/\.{1,2}$/.test(name) ? name : "";
};
const kept = { team: /^(?:archive|collaboration|私有)$/i, personal: /^orbit$/i };
const isProtected = (folder: string, isTeam: boolean) => folder.split("/").some(part => part.startsWith(".") || !part.trim()) || kept[isTeam ? "team" : "personal"].test(folder.split("/")[0]!) || /[\0-\x1f\x7f]/.test(folder);
const none: Connection = { folders: [], repositories: [], branches: {}, targets: {} };

function load(text: string, path: string): { readonly rows: Record<string, unknown> | readonly unknown[] | null; readonly remarks: Remark[] } {
  if (!text.trim()) return { rows: null, remarks: [] };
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
  const folder = typeof row.folder === "string" ? folderOf(row.folder) : null, isFolder = folder === null ? row.folder == null : folder === "" ? !isTeam : !isProtected(folder, isTeam);
  if (!isFolder) refuse("folder", row.folder);
  const host = typeof row.host === "string" && row.host.trim() ? row.host.trim().toLowerCase() : "github.com", isHost = HOST.test(host) && (row.host == null || typeof row.host === "string"), full = repository && isHost ? `${host}/${repository}` : "";
  if (!isHost) refuse("host", row.host);
  if (!full) for (const field of [...(repository ? ["repo"] : []), "branch", "docs"]) if (row[field]) refuse(field, row[field]);
  const branch = typeof row.branch === "string" ? row.branch.trim() : "", target = typeof row.docs === "string" ? folderOf(row.docs) : null;
  if (full && row.docs !== undefined && (target === null || target.split("/").some(part => part === ".." || part.startsWith(".")))) refuse("docs", row.docs);
  const isTarget = target !== null && !target.split("/").some(part => part.startsWith("."));
  for (const field of Object.keys(row)) if (!["id", "name", "repo", "folder", "docs", "branch", "host", "isDefault"].includes(field)) refuse(field, row[field]);
  return {
    id: own, name: name || repository.split("/")[1]!, from: isTeam ? sources.team : sources.personal, place,
    connection: {
      folders: folder && isFolder ? [folder] : !folder && isFolder && !isTeam ? [""] : [],
      repositories: full ? [full] : [], branches: full && branch ? { [full]: branch } : {}, targets: full && isTarget ? { [full]: target } : {},
    },
  };
}

export const projectFiles = { team: "Tools/obsidian/projects.json", personal: "Orbit/projects.json" };

export function *teamSteps(text: string, path = projectFiles.team): Generator<void, OldProjects> {
  const { rows, remarks } = load(text, path), projects: OldProject[] = [];
  const all = Array.isArray(rows) ? rows.map(row => [plain(row) && typeof row.id === "string" ? row.id : "", row] as const) : Object.entries(rows ?? {}).sort(([a], [b]) => compare(a, b));
  for (const [id, row] of all) {
    yield;
    const read = plain(row) ? rowOf(id.trim(), row, true, path, remarks) : null;
    if (read) projects.push(read); else remarks.push({ is: "damaged", says: says.row, words: JSON.stringify({ [id]: row }), path });
  }
  return { projects, remarks };
}

export function *personalSteps(text: string, path = projectFiles.personal): Generator<void, OldProjects> {
  const { rows, remarks } = load(text, path), projects: OldProject[] = [], defaults: OldProject[] = [];
  for (const [id, row] of Array.isArray(rows) ? rows.map(row => ["", row] as const) : Object.entries(rows ?? {})) {
    yield;
    const own = plain(row) && typeof row.id === "string" && row.id.trim() ? row.id.trim() : id, read = plain(row) ? rowOf(own, row, false, path, remarks) : null;
    if (!read) { remarks.push({ is: "damaged", says: says.row, words: JSON.stringify(row), path }); continue; }
    projects.push(read);
    if (plain(row) && row.isDefault) defaults.push(read);
  }
  const first = defaults[0];
  if (first && !projects.some(one => one.connection.folders.includes(""))) projects[projects.indexOf(first)] = { ...first, connection: { ...first.connection, folders: [...first.connection.folders, ""] } };
  return { projects, remarks };
}

export const readTeamProjects = uninterrupted(teamSteps);
export const readPersonalProjects = uninterrupted(personalSteps);
export const settleProjects = uninterrupted(projectSteps);
export const mentionedId = (name: string) => uuidOf("project\0" + fold(name));

export function *projectSteps(files: readonly OldProjects[], texts: Iterable<string>): Generator<void, TakenProjects> {
  const remarks: Remark[] = files.flatMap(one => one.remarks), questions: Question[] = [], taken: { readonly key: ProjectKey; readonly old: OldProject; readonly names: readonly string[] }[] = [];
  const said = [...new Set(texts)].filter(text => text.trim()).sort(compare), old = files.flatMap(one => one.projects);
  const reserved = new Set([...old.map(one => one.id), ...said.map(text => text.trim())]), used = new Set<string>();
  const make = (seed: string) => { let id = uuidOf(seed); while (reserved.has(id) || used.has(id)) id = uuidOf(`${id}\0${seed}`); return id; };
  const folders = new Map<string, ProjectKey>(), keyed = new Map<string, ProjectKey[]>(), named = new Map<string, ProjectKey[]>(), folded = new Map<string, ProjectKey[]>();
  const add = (index: Map<string, ProjectKey[]>, text: string, key: ProjectKey) => {
    if (!index.has(text)) index.set(text, []);
    index.get(text)!.push(key);
  };
  const distinct = new Map<string, OldProject>(), first = new Map<string, string>();
  for (const one of old) {
    yield;
    const whole = canonical({ ...one, place: "" });
    if (!distinct.has(whole)) distinct.set(whole, one);
    if (!first.has(one.id) || whole < first.get(one.id)!) first.set(one.id, whole);
  }
  for (const [whole, one] of distinct) {
    yield;
    const duplicate = first.get(one.id) !== whole;
    const isKey = one.id.length <= 190 && !/[\0-\x1f\x7f]/.test(one.id), id = isKey && !duplicate ? one.id : make(`project\0${whole}`), key: ProjectKey = `project:${id}`;
    if (id !== one.id) remarks.push({ is: "decided", says: duplicate ? says.id : says.key, words: duplicate ? one.name : one.id, path: one.place, id });
    add(keyed, one.id, key);
    add(named, one.name, key);
    add(folded, fold(one.name), key);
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
  const fresh = new Map<string, string[]>();
  const matches = (word: string) => keyed.get(word) ?? named.get(word) ?? folded.get(fold(word));
  for (const text of said) {
    yield;
    const found = matches(text.trim());
    if (!found) {
      const name = fold(text);
      if (!fresh.has(name)) fresh.set(name, []);
      fresh.get(name)!.push(text);
    } else if (found.length > 1) {
      questions.push({ is: "which", words: text, keys: found.toSorted(compare) });
      remarks.push({ is: "guess", says: says.which, words: text, field: "project" });
    }
  }
  for (const [word, spellings] of [...fresh].sort(([a], [b]) => compare(a, b))) {
    yield;
    const preferred = mentionedId(word);
    const id = reserved.has(preferred) || used.has(preferred) ? make(`project\0${word}`) : preferred;
    const key: ProjectKey = `project:${id}`, [name, ...names] = [...new Set(spellings.map(oneLine))];
    used.add(id);
    add(folded, word, key);
    taken.push({ key, old: { id, name: name!, from: sources.texts, place: "", connection: none }, names });
  }
  const alike = new Map<string, ProjectKey[]>(), labels = new Map<ProjectKey, string>();
  for (const { key, old: one } of taken) {
    yield;
    labels.set(key, one.name);
    const names = [one.name, ...one.connection.repositories.map(repository => repository.split("/").at(-1)!)];
    for (const word of new Set(names.map(name => fold(name).replace(/[^\p{L}\p{N}]+/gu, "")))) if (word) add(alike, word, key);
  }
  const asked = new Set<string>();
  for (const pair of alike.values()) {
    yield;
    if (pair.length < 2) continue;
    const sign = JSON.stringify(pair.sort(compare));
    if (asked.has(sign)) continue;
    asked.add(sign);
    const words = pair.map(key => labels.get(key)).join("\n");
    questions.push({ is: "same", words, keys: pair });
    remarks.push({ is: "guess", says: says.same, words, field: "project" });
  }
  const projects: TakenProject[] = [];
  for (const { key, old: one, names } of taken) {
    yield;
    const about = { ...(one.place && { path: one.place }), id: one.id }, name = oneLine(one.name);
    const { repositories, branches, targets } = one.connection;
    if (repositories.length) remarks.push({ is: "later", says: says.later, words: JSON.stringify({ repositories, branches, targets }), ...about });
    const values: Values<typeof collection> = { name, formerNames: names.filter(other => other !== name), note: null, files: [], lead: null, members: [], archived: false };
    projects.push({ key, later: one.connection, record: { from: one.from, place: one.place, values: fit(collection.fields, values, (field, how, words) => remarks.push({ is: "value", says: says[how], words, field, ...about })) } });
  }
  return { projects, questions, remarks, keyOf(text) {
    const found = matches(text.trim());
    return found?.length === 1 ? found[0]! : null;
  } };
}
