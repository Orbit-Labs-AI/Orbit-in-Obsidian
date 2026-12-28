import { createProject, projectModule, projectRights, projects, type Project, type ProjectKey } from "../../contracts/project.ts";
import { implement, Refusal, type Tx } from "../../kernel/index.ts";

const fold = (name: string) => name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();

function matches(rows: Project[], called: string) {
  const key = called.trim(), value = fold(called);
  const tests: ((row: Project) => boolean)[] = [
    row => row.key === key || row.key === `project:${key}`,
    row => fold(row.name) === value,
    row => row.formerNames.some(old => fold(old) === value),
  ];
  for (const test of tests) {
    const found = rows.filter(test);
    if (found.length) return found;
  }
  return [];
}

function checkName(tx: Tx, name: string, own?: ProjectKey, again = false) {
  const value = fold(name);
  if (!value) throw new Refusal("invalid", { zh: "请输入项目名称", en: "Give the project a name." });
  let former = false;
  for (const row of tx.all(projects)) {
    if (row.key === own) continue;
    if (fold(row.name) === value) throw new Refusal("name-taken", createProject.refuses!["name-taken"]!);
    if (!own && !again && row.formerNames.some(old => fold(old) === value)) former = true;
  }
  if (former) throw new Refusal("former-name", createProject.refuses!["former-name"]!);
}

const missing = () => new Refusal("missing", { zh: "找不到项目", en: "Project not found." });

export default implement(projectModule, context => {
  const solo = context.workspace.kind === "solo";
  function check(tx: Tx, key: ProjectKey, action: keyof typeof projectRights) {
    const deleted = action === "restore";
    const row = deleted ? tx.deleted(projects, key) : tx.get(projects, key);
    if (!row) throw missing();
    const rule = projectRights[action], roles = new Set(["member"]);
    if (solo && context.me === tx.by.person) roles.add("maintains");
    if (!row.lead) roles.add("unowned");
    if (tx.by.person === row.lead) roles.add("leads");
    if (tx.by.person === row.$.made.by.person) roles.add("made");
    const state = deleted ? "deleted" : row.archived ? "archived" : "live";
    if (rule.state !== "any" && rule.state !== state || !rule.roles.some(role => roles.has(role))) {
      throw new Refusal("not-allowed", { zh: "无法更改这个项目", en: "You cannot change this project." });
    }
    return row;
  }

  return { operations: {
    createProject(tx, { name, again, note, files }) {
      checkName(tx, name, undefined, again);
      return { project: tx.create(projects, { name: name.trim(), note: note ?? null, files: files ?? [], archived: false }) };
    },
    updateProject(tx, { project, set }) {
      const row = check(tx, project, "update");
      const rename = set.name !== undefined && set.name.trim() !== row.name;
      if (rename) checkName(tx, set.name!, project);
      tx.change(projects, project, { ...set, ...(rename && { name: set.name!.trim(), formerNames: { add: [row.name] } }) });
      return { project };
    },
    setPeople(tx, { project, set }) {
      check(tx, project, "people");
      tx.change(projects, project, set);
      return { project };
    },
    archiveProject(tx, { project }) {
      check(tx, project, "archive");
      tx.change(projects, project, { archived: true });
      return { project };
    },
    deleteProject(tx, { project }) {
      check(tx, project, "delete");
      tx.delete(projects, project);
      return { project };
    },
    restoreProject(tx, { project }) {
      const gone = tx.fate(projects, project) === "deleted";
      check(tx, project, gone ? "restore" : "unarchive");
      if (gone) tx.restore(projects, project);
      else tx.change(projects, project, { archived: false });
      return { project };
    },
    getProject({ project }, eye) {
      const row = eye.get(projects, project);
      if (!row) throw missing();
      const { $, ...fields } = row;
      return { ...fields, revision: $.revision, ...(solo && { lead: null, members: [] }) };
    },
    listProjects({ search, called, in: scope }, eye) {
      if (scope === "trash") throw new Refusal("off", { zh: "暂时无法列出回收站中的项目", en: "Listing deleted projects is unavailable." });
      const query = fold(search ?? "");
      const rows = [...eye.all(projects)].filter(row => (scope === "all" || row.archived === (scope === "archive")) && fold(row.name).includes(query));
      const found = called === undefined ? rows : matches(rows, called);
      found.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
      return { projects: found.slice(0, 500).map(({ key, name, note, archived }) => ({ key, name, note, archived })), home: null };
    },
  } };
});
