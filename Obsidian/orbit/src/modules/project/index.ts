import { talk } from "./talk.ts";
import { foundProjects } from "./found.ts";
import { localRights } from "../../contracts/access.ts";
import { connectProject, createProject, noPerson, noProject, oldProjectWriter, projectModule, projects, repository, type Project, type ProjectKey } from "../../contracts/project.ts";
import { implement, Refusal, type Look, type Tx } from "../../kernel/index.ts";
import { identities, people } from "../../shared/held.ts";
import { changeDestinations, destinations, removedDestinations } from "./destination.ts";
import { bindings } from "./folders.ts";
import { folderMenu } from "./menu.ts";
import { repositoriesPart } from "./repositories.ts";
import { suggestions, suggestionsPart } from "./suggest.ts";
import { projectReferences } from "./reference.ts";
import { oldProjects } from "./old/import.ts";
import { page } from "./page.ts";
import { leadOf, maintainerRequired, membersOf, projectPermission, type Action } from "./rights.ts";

const fold = (name: string) => name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();

function checkRepositories(names: readonly string[] = []) {
  if (!names.every(repository)) throw new Refusal("invalid", { zh: "请按 owner/name 格式填写仓库。", en: "Use owner/name for each repository." });
}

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
  const solo = context.workspace.kind === "solo", folders = bindings(context), menu = folderMenu(context, folders);
  const who = identities(context.workspace.kind, context.me, context.device), asked = { solo, who };
  const noteOf = (look: Look, row: Project) => row.note && look.nameOf(row.note) !== row.note ? row.note : null;

  function check(tx: Tx, key: ProjectKey, action: Action) {
    if (action === "connect") {
      const pending = tx.get(projects, key);
      if (pending && !pending.$) {
        if (!localRights(context, { person: tx.by.person }).maintains) throw new Refusal("not-allowed", maintainerRequired);
        return pending;
      }
    }
    const deleted = action === "restore";
    const row = deleted ? (tx.visible.deleted(projects, key) ? tx.deleted(projects, key) : undefined) : (tx.visible.get(projects, key) ? tx.get(projects, key) : undefined);
    if (!row) throw missing();
    const allowed = projectPermission(context, tx, row, action, deleted);
    if (!allowed.yes) throw new Refusal(allowed.code, allowed.says);
    return row;
  }

  return { gives: {
    "project.block-names": (_stay, show) => context.live(projects, {}, rows => {
      show(rows.filter(row => !row.archived && !row.$.private).map(row => ({
        id: row.key,
        words: { zh: row.name, en: row.name },
        ...(row.formerNames.length ? { also: row.formerNames } : {}),
      })));
    }),
    "project.talk": talk,
    "project.found": foundProjects(context),
    "project.item": page(context, asked), "project.menu": menu.fits,
    "project.old": oldProjects(context), "project.reference": projectReferences(context),
    "project.repositories": repositoriesPart, "project.suggestions": suggestionsPart,
  }, operations: {
    importTeamProjects: oldProjectWriter.take, importSoloProjects: oldProjectWriter.take,
    connectProject(tx, { project, folders: patch, move, set, branches, targets }) {
      const row = check(tx, project, "connect");
      if (patch) folders.connect(tx, row, patch);
      if (move) folders.relocate(tx, tx.need(projects, project), move);
      if (set?.repositories) {
        checkRepositories(set.repositories.add);
        tx.change(projects, project, { repositories: set.repositories, ...removedDestinations(row, set.repositories) });
      }
      if (branches || targets) changeDestinations(tx, tx.need(projects, project), branches, targets);
      return { project };
    },
    getHome: ({ path }, eye) => folders.home(path, eye),
    getDestination: destinations(context, folders),
    openProject: menu.openProject, makeProject: menu.makeProject,
    listSuggestions: suggestions(context, folders),
    moveFolder: folders.move,
    createProject(tx, { name, again, about, note, files, repositories, folders: paths }) {
      checkName(tx, name, undefined, again);
      const project = tx.create(projects, { name: name.trim(), about: about ?? "", note: note ?? null, files: files ?? [], archived: false, ...(!solo && { lead: tx.by.person }) });
      if (paths?.length || repositories?.length) tx.do(connectProject, {
        project,
        ...paths?.length && { folders: { add: paths } },
        ...repositories?.length && { set: { repositories: { add: repositories, order: repositories } } },
      });
      return { project };
    },
    updateProject(tx, { project, set }) {
      const row = check(tx, project, "update");
      const { name, repositories, ...fields } = set;
      if (repositories) tx.do(connectProject, { project, set: { repositories } });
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
      const rows = [...eye.all(projects, eye.by.person !== context.me ? "shared" : undefined)].filter(row => (scope === "all" || row.archived === (scope === "archive")) && fold(row.name).includes(query));
      const found = called === undefined ? rows : matches(rows, called);
      found.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
      return { projects: found.slice(0, 500).map(row => ({ key: row.key, name: row.name, note: noteOf(eye, row), archived: row.archived })) };
    },
  } };
});
