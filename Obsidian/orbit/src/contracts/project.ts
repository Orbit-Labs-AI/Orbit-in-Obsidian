import { itemRules } from "./comment-items.ts";
import { itemSources } from "./search.ts";
import { collection, command, contract, each, event, files, flag, give, key, list, long, maybe, named, one, operation, orNull, patch, point, shape, text, way, writes } from "../kernel/index.ts";
import { nameSources as componentNames } from "./component.ts";
import { reference } from "./reference.ts";
import type { FieldOf, Json, Key, Language, Look, Name, Of, Rec, Revision, Watch } from "../kernel/index.ts";
import { act, detailModule, itemKind, items, openNew, parts } from "./detail.ts";
import { ensureFile } from "./document.ts";
import { oldKinds, oldWriter } from "./old-records.ts";

export type ProjectKey = Key<"project">;

const file = key("file"), person = text<string>(80), folder = text(1_000, { zh: "仓库内的文件夹路径；空白表示整个仓库，只能用于个人空间", en: "A folder of the vault; empty means the whole vault, which only a personal workspace can choose" });
export const repository = (name: string) => name.length <= 200 && /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(name);
export const noProject: Name = { zh: "找不到项目", en: "Project not found." };
export const noPerson: Name = { zh: "找不到这个人，请选择一位成员", en: "Nobody is known by that name. Choose a member." };
export const projectLimits = { name: 100, about: 20_000, members: 100, files: 500, folders: 50, repositories: 50 } as const;
/** A repository names its branch and its folder by itself in small letters, as `owner/name`. */
const perRepository = text(200);

export const projects = collection({
  id: "project.projects", feature: "project.record", name: { zh: "项目", en: "Projects" },
  key: { key: key("project") }, shownAs: "name",
  proven: ["folders", "files", "repositories", "branches", "targets"],
  oldRights: { lead: [], members: "remove" },
  fields: {
    name: text(projectLimits.name, { zh: "怎么称呼它", en: "What it is called" }),
    formerNames: each(text(projectLimits.name), 100, { zh: "以前的名称，仍能找到它", en: "Names that it had; they still find it" }),
    about: long(projectLimits.about, { zh: "要做成什么，几句话就够", en: "What is to come of it, in a few sentences" }),
    note: maybe(key("file", { zh: "说明目标的笔记", en: "The note that says what it is for" })),
    folders: named(folder, projectLimits.folders, text(80), { zh: "其中的笔记都属于它，最深的文件夹算数；每个文件夹有自己的编号，改名后不变", en: "Their notes belong to it, and the deepest folder counts. Each has a key of its own, which stays when it is renamed" }),
    files: each(file, projectLimits.files, { zh: "别处也属于它的笔记和附件", en: "Notes and files elsewhere that belong to it as well" }),
    repositories: each(text(200), projectLimits.repositories, name => name.toLowerCase(), { zh: "在 GitHub 上查看的仓库，格式为 owner/name", en: "Repositories to read on GitHub, as owner/name" }),
    lead: maybe(text<string>(80, { zh: "找谁商量", en: "Whom one asks" })),
    members: each(person, projectLimits.members, { zh: "谁在做，分配时先列出", en: "Who works on it, and so is offered first" }),
    archived: flag({ zh: "已结束", en: "It is over" }),
    branches: named(text(250), projectLimits.repositories, perRepository, { zh: "发布到每个仓库的哪个分支", en: "The branch of each repository to which notes are published" }),
    targets: named(folder, projectLimits.repositories, perRepository, { zh: "发布到每个仓库的哪个文件夹", en: "The folder of each repository to which notes are published" }),
  },
  replaces: ["team/orbit-projects/record/Tools/obsidian/projects.json", "personal/orbit-projects/record/Orbit/projects.json"],
});
export type Project = Rec<typeof projects>;
export type ProjectField = FieldOf<typeof projects>;

export const projectFields = {
  name: { zh: "名称", en: "Name", shown: "always" }, formerNames: { zh: "以前的名称", en: "Former names", shown: "set" }, about: { zh: "说明", en: "Description", shown: "always" }, note: { zh: "说明笔记", en: "Its note", shown: "always" },
  folders: { zh: "文件夹", en: "Folders", shown: "always" }, branches: { zh: "发布分支", en: "Branch for published notes", shown: "advanced" }, targets: { zh: "发布文件夹", en: "Folder for published notes", shown: "advanced" },
  repositories: { zh: "GitHub 仓库", en: "GitHub repositories", shown: "set" },
  files: { zh: "其他笔记与附件", en: "Other notes and files", shown: "set" },
  lead: { zh: "项目负责人", en: "Lead", shown: "team" }, members: { zh: "项目成员", en: "Project members", shown: "team" }, archived: { zh: "已归档", en: "Archived", shown: "apart" },
} as const satisfies Record<ProjectField, Name & { readonly shown: "always" | "set" | "team" | "advanced" | "apart" }>;

const editable = ["maintains", "leads", "made", "unowned"] as const, ends = ["maintains", "leads"] as const;
const rule = <K extends string>(id: K, agent: "may" | "asks", roles: readonly string[], state: "live" | "deleted" | "archived" | "any" = "live") => ({ id, agent, roles, state });

export const projectRights = {
  create: rule("project.create", "may", ["member"]),
  update: rule("project.update", "may", editable),
  connect: rule("project.connect", "asks", ["maintains"]),
  people: rule("project.set-people", "may", ends),
  archive: rule("project.archive", "may", editable),
  unarchive: rule("project.restore", "may", editable, "archived"),
  delete: rule("project.delete", "may", ends, "any"),
  restore: rule("project.restore", "may", ends, "deleted"),
};
const authority = <K extends keyof typeof projectRights>(action: K) => ({ id: projectRights[action].id, agent: projectRights[action].agent });

const which = key("project", { zh: "哪个项目", en: "Which project" });
const written = shape({ project: key("project") });
const says = (verb: Name) => ({ project, ...more }: { readonly project: string }, language: Language, nameOf: (key: string) => string): string =>
  [`${verb[language]}${language === "zh" ? "：" : ": "}${nameOf(project)}`, ...Object.entries(more).filter(([, value]) => value !== undefined).map(([name, value]) => `${(projectFields as Record<string, Name>)[name]?.[language] ?? name}: ${JSON.stringify(value)}`)].join(language === "zh" ? "；" : "; ");
const taken: Name = { zh: "已有这个名称的项目", en: "A project has this name already" };

/** Why no project can have a folder. The rule is `whyNoProject` in src/shared/home.ts. */
export const noFolder = {
  all: { zh: "团队空间里，项目不能占用整个仓库", en: "In a team a project can't have the whole vault" }, hidden: { zh: "隐藏文件夹不能归入项目", en: "A hidden folder can't belong to a project" },
  kept: { zh: "归档和 Orbit 自己的文件夹不能归入项目", en: "The archive and the folders of Orbit can't belong to a project" }, private: { zh: "只能将已确认共享的文件夹归入项目", en: "Only a confirmed shared folder can belong to a project" },
} as const satisfies Record<string, Name>;
const folderRefusals = {
  ...noFolder,
  "no-folder": { zh: "没有这个文件夹", en: "There is no such folder" },
  "folder-taken": { zh: "这个文件夹已属于另一个项目", en: "This folder belongs to another project" },
  "too-many": { zh: "一个项目最多 50 个文件夹", en: "A project has 50 folders at most" },
} as const;

export const setPeople = operation({
  ...authority("people"), feature: "project.people", does: "write", when: { workspace: "team" },
  name: { zh: "设置项目负责人与成员", en: "Set lead and members of a project" },
  what: { zh: "只有项目负责人和维护者可以更换负责人或调整成员。列为项目成员不会获得管理权限。没有负责人时，团队中的任何人都可编辑、归档或取消归档项目，但只有维护者可以指定负责人、调整成员、删除项目或从回收站恢复项目。", en: "Only the lead and maintainers can change the lead or members. Listing someone as a member gives no management rights. Without a lead, any team member can edit, archive or unarchive the project, but only maintainers can assign a lead, change members, delete the project or restore it from the trash." },
  input: shape({ project: which, set: patch(projects, ["lead", "members"], { zh: "只写要改的", en: "Only what changes" }) }),
  output: written,
  writes: [writes(projects, { fields: ["lead", "members"] })],
  refuses: { "unknown-person": noPerson },
  says: says({ zh: "设置项目成员", en: "Set the people of" }),
});
const alone = shape({ project: which });
export const archiveProject = operation({
  ...authority("archive"), feature: "project.end", does: "write",
  name: { zh: "归档项目", en: "Archive a project" }, what: { zh: "项目结束，不再出现在选择和分组里；任务不变。", en: "It is over and leaves pickers and groups; its tasks stay as they are." },
  input: alone, output: written, writes: [writes(projects, { only: { archived: [true] } })], says: says({ zh: "归档项目", en: "Archive the project" }),
});
export const deleteProject = operation({
  ...authority("delete"), feature: "project.end", does: "write",
  name: { zh: "删除项目", en: "Delete a project" }, what: { zh: "放进回收站，30 天内可以恢复；任务保留编号，恢复后重新归入。", en: "Puts it into the trash, from where it comes back for 30 days; tasks keep its key and are in it again afterwards." },
  input: alone, output: written, writes: [writes(projects, { delete: true })], says: says({ zh: "删除项目", en: "Delete the project" }),
});
export const restoreProject = operation({
  ...authority("restore"), feature: "project.end", does: "write",
  name: { zh: "恢复项目", en: "Restore a project" }, what: { zh: "从回收站取回；不在回收站的，从归档取回。", en: "Brings it back out of the trash, or out of the archive when it isn't in the trash." },
  input: alone, output: written, writes: [writes(projects, { delete: true, only: { archived: [false] } })], says: says({ zh: "恢复项目", en: "Restore the project" }),
});

const row = shape({ key: key("project"), name: projects.fields.name, note: orNull(file), archived: flag() });
export const listProjects = operation({
  id: "project.list", feature: "project.record", does: "read", agent: "may",
  name: { zh: "查询项目", en: "List projects" },
  what: { zh: "列出项目，或一个编号、名称指的是哪个项目。", en: "Lists projects, or the one that a key or a name means." },
  input: shape({
    search: maybe(text(200, { zh: "名称里的文字", en: "Words of the name" })),
    called: maybe(text(200, { zh: "编号或名称；有几个符合就都给出，由人选择", en: "A key or a name; several that fit are all given, for a person to choose" })),
    in: maybe(one(["open", "archive", "all"], { zh: "不写就是进行中的", en: "Without it: those that aren't over" })),
  }),
  output: shape({ projects: list(row, 500) }),
  replaces: ["team/orbit-projects/operation/projects.list", "personal/orbit-projects/operation/projects.list", "team/orbit-projects/operation/projects.status", "personal/orbit-projects/operation/projects.status"],
});
export const getProject = operation({
  id: "project.get", feature: "project.record", does: "read", agent: "may",
  name: { zh: "查看项目", en: "Get a project" }, what: { zh: "给出项目的全部字段。", en: "Every field of a project." },
  input: alone,
  output: shape({
    ...projects.fields, key: key("project"), revision: text<Revision>(1_600), formerNames: list(text(projectLimits.name), 100),
    about: text(projectLimits.about), folders: list(folder, projectLimits.folders), note: orNull(file), lead: orNull(person),
  }),
});
const about = { of: projects } as const;
export const created = event({ id: "project.created", feature: "project.record", name: { zh: "新项目", en: "New project" }, ...about, is: "created" });
export const updated = event({ id: "project.updated", feature: "project.record", name: { zh: "项目已修改", en: "Project changed" }, ...about, is: "changed" });
export const deleted = event({ id: "project.deleted", feature: "project.end", name: { zh: "项目已删除", en: "Project deleted" }, ...about, is: "deleted" });
export const restored = event({ id: "project.restored", feature: "project.end", name: { zh: "项目已恢复", en: "Project restored" }, ...about, is: "restored" });

export const oldProjectWriter = oldWriter(projects, "project.legacy-records");

const at = text(1_000, { zh: "笔记或文件夹的路径", en: "The path of a note or a folder" });
export const getHome = operation({
  id: "project.get-home", feature: "project.of-file", does: "read", agent: "may",
  name: { zh: "查询笔记所属的项目", en: "Find the project of a note" },
  what: { zh: "说明一篇笔记或一个文件夹属于哪个项目、由哪个文件夹决定，以及还有哪些项目也写了它。", en: "Says which project a note or a folder belongs to, which folder decides it, and which others name it as well." },
  input: shape({ path: at }),
  output: shape({
    home: orNull(key("project")), folder: orNull(folder),
    rivals: list(key("project"), 500, { zh: "也有同一个文件夹的项目，要由人选定归谁", en: "Projects with the same folder; a person has to say who keeps it" }), also: list(key("project"), 500, { zh: "单独写了这篇笔记的项目", en: "Projects that name the note itself" }),
  }),
  example: { input: { path: "Guides/Harbour/Tides.md" }, output: { home: null, folder: null, rivals: [], also: [] } },
});

const relocation = shape({ from: folder, to: folder });
export const connectProject = operation({
  ...authority("connect"), feature: "project.binding", does: "write",
  name: { zh: "设置项目文件夹和发布位置", en: "Set project folders and publishing destinations" },
  what: { zh: "为项目关联文件夹和仓库、更新移动后的文件夹路径，或指定发布分支和文件夹。填 null 恢复默认值。移出文件夹不删除笔记。团队空间中仅维护者可设置。", en: "Assigns folders and repositories, follows a folder move or sets a branch and publishing folder. Use null to restore the default. Removing a folder keeps its notes. Only maintainers can do this in a team." },
  input: shape({
    project: which, folders: maybe(shape({ add: maybe(list(folder, projectLimits.folders)), remove: maybe(list(folder, projectLimits.folders)) })),
    move: maybe(relocation), set: maybe(patch(projects, ["repositories"])),
    branches: maybe(named(orNull(text(250)), projectLimits.repositories, perRepository, projects.fields.branches.says)),
    targets: maybe(named(orNull(folder), projectLimits.repositories, perRepository, projects.fields.targets.says)),
  }),
  output: written,
  writes: [writes(projects, { fields: ["folders", "repositories", "branches", "targets"] })],
  refuses: folderRefusals,
  says({ project, folders, move, set, branches, targets }, language, nameOf) {
    const isZh = language === "zh", all = (paths: readonly string[]) => paths.map(path => isZh ? path ? `“${path}”` : "整个仓库" : path ? `"${path}"` : "the whole vault").join(isZh ? "、" : ", ");
    const { add = [], remove = [] } = folders ?? {}, name = nameOf(project);
    const setting = (label: string, values: Readonly<Record<string, string | null>> = {}) =>
      Object.entries(values).map(([repo, value]) => `${name} · ${repo} · ${label}: ${value ?? (isZh ? "默认" : "default")}`);
    return [
      ...move ? [isZh ? `项目“${name}”跟随文件夹从“${move.from}”移至“${move.to}”` : `Follow "${move.from}" to "${move.to}" in "${name}"`] : [],
      ...set?.repositories ? [`${name} · ${projectFields.repositories[language]}: ${JSON.stringify(set.repositories)}`] : [],
      ...add.length ? [isZh ? `把文件夹${all(add)}归入项目“${name}”` : `Add ${all(add)} to the project "${name}"`] : [],
      ...remove.length ? [isZh ? `把文件夹${all(remove)}移出项目“${name}”，文件夹和笔记不变` : `Take ${all(remove)} out of the project "${name}"; folders and notes stay`] : [],
      ...setting(isZh ? "发布分支" : "Branch", branches),
      ...setting(isZh ? "发布文件夹" : "Publishing folder", targets),
    ].join(isZh ? "；" : "; ") || (isZh ? `项目“${name}”没有变化` : `Nothing changes in the project "${name}"`);
  },
  replaces: ["team/orbit-projects/operation/projects.set", "personal/orbit-projects/operation/projects.set"],
});
export const createProject = operation({
  ...authority("create"), feature: "project.record", does: "write",
  name: { zh: "创建项目", en: "Create a project" },
  what: { zh: "新建项目，不合并同名项目。更改可撤销。在团队中，你会成为项目负责人。负责人和维护者可以编辑、归档、取消归档、删除或恢复项目，也可以更换负责人和调整成员。移交后，创建人仍可编辑、归档或取消归档。团队中只有维护者能关联文件夹或 Git 仓库，智能体关联前须征得确认。", en: "Creates a project without merging it with another of the same name. You can undo the changes. In a team, you become the lead. The lead and maintainers can edit, archive, unarchive, delete or restore the project and change its lead and members. The creator can still edit, archive or unarchive it after handing it over. Only maintainers can link folders or repositories in a team. Agents must ask before linking either." },
  input: shape({
    name: projects.fields.name, about: maybe(text(projectLimits.about, projects.fields.about.says)), note: projects.fields.note, files: maybe(projects.fields.files), repositories: maybe(projects.fields.repositories), folders: maybe(list(folder, projectLimits.folders)),
    again: maybe(flag({ zh: "这是某个项目以前的名称；仍要新建", en: "It is a former name of a project; make a new one all the same" })),
  }),
  output: written,
  writes: [writes(projects, { create: true })], with: [connectProject],
  refuses: { ...folderRefusals, "name-taken": taken, "former-name": { zh: "有项目以前叫这个名称", en: "A project had this name before" } },
  says: ({ name, ...more }, language, nameOf) => says({ zh: "新建项目", en: "Make the project" })({ project: name, ...more }, language, nameOf),
  saysField: "name",
  example: { input: { name: "Spring guide" } },
});
export const updateProject = operation({
  ...authority("update"), feature: "project.record", does: "write",
  name: { zh: "修改项目", en: "Change a project" },
  what: { zh: "修改名称、说明、说明笔记、其他笔记和 GitHub 仓库。团队中仅维护者可修改仓库，智能体须先征得确认。改名后，以前的名称仍能找到它。", en: "Changes its name, its description, notes and GitHub repositories. Only maintainers can change repositories in a team. Agents must ask before changing repositories. After a new name the old one still finds it." },
  input: shape({ project: which, set: patch(projects, ["name", "about", "note", "files", "repositories"], { zh: "只写要改的", en: "Only what changes" }) }),
  output: written,
  writes: [writes(projects, { fields: ["name", "formerNames", "about", "note", "files"] })], with: [connectProject],
  refuses: { "name-taken": taken },
  says: says({ zh: "修改项目", en: "Change the project" }),
});
export const moveFolder = operation({
  id: "project.move-folder", feature: "project.follow-folder", does: "write", agent: "may",
  name: { zh: "项目跟随文件夹", en: "Follow a folder" },
  what: { zh: "文件夹改名或移动后，更新项目里的路径。只更新使用者可以修改的项目。", en: "After a folder was renamed or moved, changes its path in the projects that the person may change." },
  input: relocation, output: shape({ projects: list(key("project"), 500) }),
  writes: [], with: [connectProject],
  says: ({ from, to }, language) => language === "zh" ? `项目跟随文件夹“${from}”到“${to}”` : `Follow the folder "${from}" to "${to}"`,
});

const shown = shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) });
export const openProject = operation({
  id: "project.open", feature: "project.open-from-folder", does: "reach", stays: "here", agent: "may",
  says: ({ path }, language) => language === "zh" ? `打开“${path}”所属的项目` : `Open the project for ${path}`,
  saysField: "path",
  name: { zh: "打开项目", en: "Open project" }, what: { zh: "打开一个文件夹或一篇笔记所属的项目。", en: "Opens the project that a folder or a note belongs to." },
  input: shape({ path: at }), output: shown, refuses: { "no-project": { zh: "它不属于任何项目", en: "It belongs to no project" } },
});
export const makeProject = operation({
  id: "project.open-new", feature: "project.open-from-folder", does: "reach", stays: "here", agent: "may",
  says: ({ path }, language) => language === "zh" ? `用“${path}”填写新项目草稿` : `Start a project draft for ${path}`,
  saysField: "path",
  name: { zh: "把文件夹设为项目", en: "Make this folder a project" }, what: { zh: "打开新项目的空白页，已填好文件夹和它的名称；按下新建之前不写入任何内容。", en: "Opens the empty page of a new project with the folder and its name filled in. Nothing is written before the person creates it." },
  input: shape({ path: at }), output: shown, refuses: folderRefusals,
});
export const listSuggestions = operation({
  id: "project.list-suggestions", feature: "project.suggest", does: "read", agent: "may", uses: [files],
  name: { zh: "查看推荐的文件夹与 Git 仓库", en: "List suggested folders and repositories" },
  what: { zh: "列出名称相配、还没有归属的文件夹：配还没有文件夹的项目，或配团队工作空间文件里的 Git 仓库。由人决定是否采用。", en: "Lists folders that belong to nothing yet and whose name fits a project without a folder, or a repository of the workspace file. A person decides whether to take one." },
  input: shape({ project: maybe(which) }),
  output: shape({ suggestions: list(shape({ project: orNull(key("project")), folder, repository: orNull(perRepository), name: projects.fields.name }), 200) }),
});

export const getDestination = operation({
  id: "project.get-destination", feature: "project.binding", does: "read", agent: "may",
  name: { zh: "查询笔记会发布到哪里", en: "Find where a note would be published" },
  what: { zh: "给出笔记现在对应的仓库，以及设置过的分支和路径。如有冲突须先确认。发布前显示一次，写出前再查一次；不一样就停下。", en: "The repository of a note, with branch and path where set. Conflicting destinations require confirmation. Whoever publishes shows it, asks again before the first byte leaves, and stops when it differs." },
  input: shape({ path: at, repository: maybe(perRepository) }),
  output: shape({
    project: key("project"), repository: perRepository, branch: orNull(text(250, { zh: "没有设置时为空，由发布取仓库的默认分支", en: "Empty when none is set; publishing then takes the default branch of the repository" })),
    path: orNull(text(2_000, { zh: "没有设置发布文件夹时为空，由发布按笔记的语言选择", en: "Empty when no folder is set; publishing then chooses one by the language of the note" })),
  }),
  refuses: {
    ...noFolder, "no-destination": { zh: "它不属于任何项目，或者项目还没有仓库", en: "It belongs to no project, or its project has no repository" },
    unconfirmed: { zh: "项目文件夹、仓库、分支或发布路径尚未核实。请维护者确认发布位置。", en: "The project folder, repository, branch or publishing path is unverified. A maintainer must confirm the destination." },
  },
});

export type Destination = Of<typeof getDestination.output>;
export const sameDestination = (a: Destination, b: Destination) =>
  a.project === b.project && a.repository.toLowerCase() === b.repository.toLowerCase() && a.branch === b.branch && a.path === b.path;

const on = itemKind("project"), f = projects.fields;
const keyed = <T>(made: (file: Key<"file">) => T) => ({ act: (path: string) => act(ensureFile, { path }, []), made: ({ file }: Of<typeof ensureFile.output>) => made(file) });
export const projectItem = on.item({
  name: { zh: "项目", en: "Project" }, icon: "folder", addLabel: { zh: "补充信息", en: "Add details" },
  fields: {
    name: on.field(f.name, { name: projectFields.name, in: "title", write: ({ key, revision }, name) => act(updateProject, { project: key, set: { name: name ?? "" } }, [revision]) }),
    lead: on.field(f.lead, { name: projectFields.lead, in: "sentence", for: "team", chosen: true, empty: { zh: "尚未指定负责人", en: "no lead yet" }, write: ({ key, revision }, lead) => act(setPeople, { project: key, set: { lead: lead ?? null } }, [revision]) }),
    members: on.field(f.members, { name: projectFields.members, in: "facts", for: "team", chosen: true, write: ({ key }, members) => act(setPeople, { project: key, set: { members } }, []) }),
    folders: on.field(each(folder, projectLimits.folders, f.folders.says), { name: projectFields.folders, in: "facts", chosen: true, write: ({ key, revision }, { add, remove }) => act(connectProject, { project: key, folders: { ...add && { add }, ...remove && { remove } } }, [revision]) }),
    note: on.field(f.note, { name: projectFields.note, in: "facts", chosen: true, make: keyed(file => file), write: ({ key, revision }, note) => act(updateProject, { project: key, set: { note: note ?? null } }, [revision]) }),
    files: on.field(f.files, { name: projectFields.files, in: "facts", chosen: true, make: keyed(file => ({ add: [file] })), write: ({ key }, files) => act(updateProject, { project: key, set: { files } }, []) }),
    formerNames: on.field(f.formerNames, { name: projectFields.formerNames, in: "advanced", shown: "set" }),
    about: on.field(f.about, { name: projectFields.about, in: "text", write: ({ key, revision }, about) => act(updateProject, { project: key, set: { about: String(about ?? "") } }, [revision]) }),
  },
  sentences: [
    { for: "team", has: ["lead"], words: { zh: "{state}，{lead}负责。", en: "{state}, led by {lead}." } }, { for: "team", words: { zh: "{state}，{lead}。", en: "{state}, {lead}." } },
    { words: { zh: "{state}。", en: "{state}." } },
  ],
  parts: {
    about: on.part({ name: projectFields.about, place: "centre", order: 100, as: "text", empty: { zh: "写下要做成什么，以及怎样算完成", en: "Say what is to come of it, and how one knows that it is done" } }),
    notes: on.part({ name: { zh: "笔记", en: "Notes" }, place: "folded", order: 300, as: "own" }),
  },
  creates: {
    by: createProject, stays: true, name: { zh: "新项目", en: "New project" }, needs: ["name"], asks: { zh: "项目叫什么？", en: "What is the project called?" }, missing: { zh: "写好名称就能新建。", en: "It can be created once it has a name." },
    anyway: { code: "former-name", name: { zh: "仍要新建", en: "Create it all the same" }, with: { again: true } },
    act: (values: Of<typeof createProject.input>) => act(createProject, values, []), made: ({ project }: Of<typeof written>) => project,
  },
});
export type FolderOffer = (path: string, action: "open" | "make", look: Look) => boolean;
export const folderOffers = point<Record<string, never>, FolderOffer>({
  id: "project.folder-offers", feature: "project.open-from-folder", eager: true,
  name: { zh: "文件夹可用的项目操作", en: "Project actions for a folder" },
});
export const fitsProject = (action: "open" | "make") => (about: Json | undefined, look: Look) => {
  if (!about || typeof about !== "object" || !("path" in about) || typeof about.path !== "string" || !("items" in look)) return false;
  let fits = false;
  const path = about.path;
  const stop = (look as Watch).items(folderOffers, ([offer]) => { fits = offer?.code?.(path, action, look) ?? false; });
  stop();
  return fits;
};

export const projectBlockNames = give(componentNames, {
  id: "project.block-names", feature: "component.kinds", data: { space: "project" },
});

export const projectModule = contract({
  id: "project", name: { zh: "项目", en: "Projects" }, what: { zh: "同一目标的任务和笔记。", en: "Tasks and notes of one goal." },
  needs: [detailModule], collections: [projects],
  operations: {
    archiveProject, connectProject, createProject, deleteProject, getProject, getDestination, getHome, importTeamProjects: oldProjectWriter.team, importSoloProjects: oldProjectWriter.solo,
    listProjects, listSuggestions, moveFolder, openProject, makeProject, restoreProject, setPeople, updateProject,
  },
  events: [created, deleted, restored, updated],
  gives: [
    projectBlockNames,
    command(openNew, { id: "project.create", name: { zh: "新建项目", en: "New project" }, input: { by: createProject.id }, icon: "folder-plus" }),
    give(itemSources, { id: "project.found", feature: "search.items", data: { kind: "project", name: projectItem.name, icon: projectItem.icon } }),
    give(items, { id: "project.item", feature: "project.page", data: projectItem }),
    way("menu", makeProject, { id: "project.make-here", at: "file", only: ["folder"], group: "change", icon: "folder-plus", fits: fitsProject("make") }),
    give(folderOffers, { id: "project.menu", feature: "project.open-from-folder", data: {} }),
    give(oldKinds, { id: "project.old", feature: oldProjectWriter.team.feature, data: { feature: oldProjectWriter.team.feature } }),
    way("menu", openProject, { id: "project.open-here", at: "file", only: ["folder", "note"], group: "open", icon: "folder", fits: fitsProject("open") }),
    give(reference, { id: "project.reference", feature: "lifecycle.reference-registry", data: {} }),
    give(parts, { id: "project.repositories", feature: "project.binding", data: {
      on: ["project"], name: projectFields.repositories, place: "folded", order: 310, as: "own",
    } }),
    give(parts, { id: "project.suggestions", feature: "project.suggest", data: {
      on: ["project"], name: { zh: "推荐文件夹", en: "Suggested folders" }, place: "centre", order: 120, as: "own",
    } }),
    give(itemRules, { id: "project.talk", feature: "comment.in-item", data: { kind: "project" } }),
  ],
  labels: {
    ...projectFields, lead: { ...projectFields.lead, feature: "project.people" }, members: { ...projectFields.members, feature: "project.people" },
    "join-projects": { zh: "有两个同名项目。要合并吗？", en: "Two projects have this name. Join them?" },
    also: { zh: "{home} · 也属于 {others}", en: "{home} · also {others}" }, "was-deleted": { zh: "“{name}”已删除", en: "{name} was deleted" },
    "which-one": { zh: "有几个项目叫这个名称，请选择", en: "Several projects have this name: choose" },
  },
  skill: {
    zh: "提到项目时用编号；只有名称时先用 project.list 的 called，有几个就问用户。",
    en: "Name a project by its key. With only a name, ask project.list with called first; when several fit, ask the person.",
  },
});
