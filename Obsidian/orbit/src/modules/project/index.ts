import { createProject, noPerson, noProject, oldProjectWriter, projectModule, projectRights, projects, type Project, type ProjectKey } from "../../contracts/project.ts";
import { implement, Refusal, type Look, type Tx } from "../../kernel/index.ts";
import { identities, people } from "../../shared/held.ts";
import { oldProjects } from "./old/import.ts";
import { page } from "./page.ts";
import { leadOf, lets, membersOf, rolesOf, type Action } from "./rights.ts";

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
  let former: Project | undefined;
  for (const row of tx.visible.all(projects)) {
    if (row.key === own) continue;
    if (fold(row.name) === value) throw new Refusal("name-taken", createProject.refuses!["name-taken"]!);
    if (!own && !again && row.formerNames.some(old => fold(old) === value)) former = row;
  }
  if (former) throw new Refusal("former-name", { zh: `“${former.name}”以前叫这个名称。`, en: `“${former.name}” had this name before.` });
}

const missing = () => new Refusal("missing", noProject);

export default implement(projectModule, context => {
  const solo = context.workspace.kind === "solo";
  const who = identities(context.workspace.kind, context.me, context.device), asked = { solo, me: context.me, who };
  const noteOf = (look: Look, row: Project) => row.note && look.nameOf(row.note) !== row.note ? row.note : null;

  function check(tx: Tx, key: ProjectKey, action: Action) {
    const deleted = action === "restore";
    const row = deleted ? (tx.visible.deleted(projects, key) ? tx.deleted(projects, key) : undefined) : (tx.visible.get(projects, key) ? tx.get(projects, key) : undefined);
    if (!row) throw missing();
    const rule = projectRights[action], state = deleted ? "deleted" : row.archived ? "archived" : "live";
    if (!lets(action, rolesOf(tx, row, tx.by.person, asked))) throw new Refusal("not-allowed", { zh: "无法更改这个项目", en: "You cannot change this project." });
    if (rule.state !== "any" && rule.state !== state) throw new Refusal("unavailable", { zh: "当前状态下不能执行此操作", en: "Not available in this state" });
    return row;
  }

  return { gives: { "project.item": page(context, asked), "project.old": oldProjects(context) }, operations: {
    importTeamProjects: oldProjectWriter.take, importSoloProjects: oldProjectWriter.take,
    createProject(tx, { name, again, about, note, files }) {
      checkName(tx, name, undefined, again);
      return { project: tx.create(projects, { name: name.trim(), about: about ?? "", note: note ?? null, files: files ?? [], archived: false, ...(!solo && { lead: tx.by.person }) }) };
    },
    updateProject(tx, { project, set }) {
      const row = check(tx, project, "update");
      const { name, ...fields } = set;
      if (name === undefined || name.trim() === row.name) tx.change(projects, project, fields);
      else {
        checkName(tx, name, project);
        tx.change(projects, project, { ...fields, name: name.trim(), formerNames: { add: [row.name] } });
      }
      return { project };
    },
    setPeople(tx, { project, set }) {
      const row = check(tx, project, "people"), { device } = context;
      const lead = set.lead && who(set.lead, { device });
      const members = set.members && people(row.members, who, device, member => tx.wrote(projects, project, "members", member), set.members);
      if (set.lead != null && !lead || members === null) throw new Refusal("unknown-person", noPerson);
      tx.change(projects, project, { ...(lead !== undefined && { lead }), ...(members && { members }) });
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
      const gone = tx.visible.fate(projects, project) === "deleted";
      check(tx, project, gone ? "restore" : "unarchive");
      if (gone) tx.restore(projects, project);
      else tx.change(projects, project, { archived: false });
      return { project };
    },
    async getProject({ project }, eye) {
      const row = eye.get(projects, project);
      if (!row) throw missing();
      const { $, ...fields } = row;
      return {
        ...fields, about: (await eye.text(projects, project, "about")).text, folders: Object.values(row.folders).sort(), revision: $.revision, members: solo ? [] : membersOf(eye, row, who), lead: solo ? null : leadOf(eye, row, who),
        note: noteOf(eye, row), files: row.files.filter(id => eye.nameOf(id) !== id),
      };
    },
    listProjects({ search, called, in: scope }, eye) {
      const query = fold(search ?? "");
      const rows = [...eye.all(projects)].filter(row => (scope === "all" || row.archived === (scope === "archive")) && fold(row.name).includes(query));
      const found = called === undefined ? rows : matches(rows, called);
      found.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
      return { projects: found.slice(0, 500).map(row => ({ key: row.key, name: row.name, note: noteOf(eye, row), archived: row.archived })) };
    },
  } };
});
