import { collection, command, contract, each, event, flag, key, list, maybe, named, one, operation, orNull, patch, shape, text, writes } from "../kernel/index.ts";
import type { FieldOf, Key, Language, Name, Of, Rec } from "../kernel/index.ts";

export type ProjectKey = Key<"project">;

const folder = text(1_000);

const repository = text(300);
const file = key("file"), person = text<string>(80);
export const projectLimits = { name: 100, members: 100, folders: 50, files: 500, repositories: 20 } as const;

export const projects = collection({
  id: "project.projects", feature: "project.record", name: { zh: "项目", en: "Projects" },
  key: { key: key("project") }, shownAs: "name",
  fields: {
    name: text(projectLimits.name, { zh: "怎么称呼它", en: "What it is called" }),
    formerNames: each(text(projectLimits.name), 100, { zh: "以前的名称，仍能找到它", en: "Names that it had; they still find it" }),
    note: maybe(key("file", { zh: "说明目标的笔记", en: "The note that says what it is for" })),
    folders: each(folder, projectLimits.folders, { zh: "其中的笔记都属于它，最深的文件夹算数", en: "Their notes belong to it; the deepest folder counts" }),
    files: each(file, projectLimits.files, { zh: "别处也属于它的笔记和附件", en: "Notes and files elsewhere that belong to it as well" }),
    repositories: each(repository, projectLimits.repositories, { zh: "GitHub 仓库", en: "Its GitHub repositories" }),
    branches: named(text(250), projectLimits.repositories, repository, { zh: "每个仓库用哪个分支", en: "The branch of each repository" }),
    targets: named(folder, projectLimits.repositories, repository, { zh: "笔记发布到每个仓库的哪个文件夹", en: "The folder of each repository to which notes are published" }),
    lead: maybe(text<string>(80, { zh: "找谁商量", en: "Whom one asks" })),
    members: each(person, projectLimits.members, { zh: "谁在做，分配时先列出", en: "Who works on it, and so is offered first" }),
    archived: flag({ zh: "已结束", en: "It is over" }),
  },
  replaces: ["team/orbit-projects/record/Tools/obsidian/projects.json", "personal/orbit-projects/record/Orbit/projects.json"],
});
export type Project = Rec<typeof projects>;
export type ProjectField = FieldOf<typeof projects>;

export const projectFields = {
  name: { zh: "名称", en: "Name", shown: "always" }, formerNames: { zh: "以前的名称", en: "Former names", shown: "set" }, note: { zh: "说明笔记", en: "Its note", shown: "always" },
  folders: { zh: "文件夹", en: "Folders", shown: "always" }, files: { zh: "其他笔记与附件", en: "Other notes and files", shown: "set" },
  repositories: { zh: "GitHub 仓库", en: "GitHub repositories", shown: "set" }, branches: { zh: "分支", en: "Branch", shown: "advanced" }, targets: { zh: "发布到的文件夹", en: "Folder for published notes", shown: "advanced" },
  lead: { zh: "项目负责人", en: "Lead", shown: "team" }, members: { zh: "项目成员", en: "Project members", shown: "team" }, archived: { zh: "已归档", en: "Archived", shown: "apart" },
} as const satisfies Record<ProjectField, Name & { readonly shown: "always" | "set" | "team" | "advanced" | "apart" }>;

const editable = ["maintains", "leads", "made", "unowned"] as const, ends = ["maintains", "leads"] as const;
const rule = <K extends string>(id: K, agent: "may" | "asks", roles: readonly string[], state: "live" | "deleted" | "archived" | "any" = "live") => ({ id, agent, roles, state });

export const projectRights = {
  create: rule("project.create", "may", ["member"]),
  update: rule("project.update", "may", editable),
  people: rule("project.set-people", "asks", ends),
  archive: rule("project.archive", "asks", editable),
  unarchive: rule("project.restore", "asks", editable, "archived"),
  delete: rule("project.delete", "asks", ends, "any"),
  restore: rule("project.restore", "asks", ends, "deleted"),
};
const authority = <K extends keyof typeof projectRights>(action: K) => ({ id: projectRights[action].id, agent: projectRights[action].agent });

const which = key("project", { zh: "哪个项目", en: "Which project" });
const written = shape({ project: key("project") });
export type ProjectWritten = Of<typeof written>;
const says = (verb: Name) => ({ project, ...more }: { readonly project: string }, language: Language, nameOf: (key: string) => string): string =>
  [`${verb[language]}${language === "zh" ? "：" : ": "}${nameOf(project)}`, ...Object.entries(more).filter(([, value]) => value !== undefined).map(([name, value]) => `${(projectFields as Record<string, Name>)[name]?.[language] ?? name}: ${JSON.stringify(value)}`)].join(language === "zh" ? "；" : "; ");
const taken: Name = { zh: "已有这个名称的项目", en: "A project has this name already" };

export const createProject = operation({
  ...authority("create"), feature: "project.record", does: "write",
  name: { zh: "新建项目", en: "New project" },
  what: { zh: "给一个目标起名。遇到重名先询问，不自动合并。", en: "Name a goal. When names coincide, ask instead of joining projects." },
  input: shape({
    name: projects.fields.name, note: projects.fields.note, files: maybe(projects.fields.files),
    again: maybe(flag({ zh: "这是某个项目以前的名称；仍要新建", en: "It is a former name of a project; make a new one all the same" })),
  }),
  output: written,
  writes: [writes(projects, { create: true })],
  refuses: { "name-taken": taken, "former-name": { zh: "有项目以前叫这个名称", en: "A project had this name before" } },
  says: ({ name, ...more }, language, nameOf) => says({ zh: "新建项目", en: "Make the project" })({ project: name, ...more }, language, nameOf),
  example: { input: { name: "Spring guide" } },
});
export const updateProject = operation({
  ...authority("update"), feature: "project.record", does: "write",
  name: { zh: "修改项目", en: "Change a project" },
  what: { zh: "修改名称、说明笔记和其他笔记。改名后，以前的名称仍能找到它。", en: "Changes its name, its note and other notes. After a new name the old one still finds it." },
  input: shape({ project: which, set: patch(projects, ["name", "note", "files"], { zh: "只写要改的", en: "Only what changes" }) }),
  output: written,
  writes: [writes(projects, { fields: ["name", "formerNames", "note", "files"] })],
  refuses: { "name-taken": taken },
  says: says({ zh: "修改项目", en: "Change the project" }),
});
export const setPeople = operation({
  ...authority("people"), feature: "project.people", does: "write", when: { workspace: "team" },
  name: { zh: "设置项目负责人与成员", en: "Set lead and members of a project" },
  what: { zh: "说明找谁商量、谁在做；不给任何人权限。", en: "Says whom to ask and who works on it; gives nobody a right." },
  input: shape({ project: which, set: patch(projects, ["lead", "members"], { zh: "只写要改的", en: "Only what changes" }) }),
  output: written,
  writes: [writes(projects, { fields: ["lead", "members"] })],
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
  id: "project.list", feature: "project.of-file", does: "read", agent: "may",
  name: { zh: "查询项目", en: "List projects" },
  what: { zh: "列出项目，或一个文件属于哪些项目，或一个编号、名称指的是哪个项目。", en: "Lists projects, or those of a file, or the one that a key or a name means." },
  input: shape({
    search: maybe(text(200, { zh: "名称里的文字", en: "Words of the name" })),
    called: maybe(text(200, { zh: "编号或名称；有几个符合就都给出，由人选择", en: "A key or a name; several that fit are all given, for a person to choose" })),
    in: maybe(one(["open", "archive", "trash", "all"], { zh: "不写就是进行中的", en: "Without it: those that aren't over" })),
  }),
  output: shape({ projects: list(row, 500), home: orNull(key("project")) }),
  replaces: ["team/orbit-projects/operation/projects.list", "personal/orbit-projects/operation/projects.list", "team/orbit-projects/operation/projects.status", "personal/orbit-projects/operation/projects.status"],
});
export const getProject = operation({
  id: "project.get", feature: "project.record", does: "read", agent: "may",
  name: { zh: "查看项目", en: "Get a project" }, what: { zh: "给出项目的全部字段。", en: "Every field of a project." },
  input: alone,
  output: shape({
    ...projects.fields, key: key("project"), revision: text(400), formerNames: list(text(projectLimits.name), 100),
    note: orNull(file), lead: orNull(person),
  }),
});
const about = { of: projects } as const;
export const created = event({ id: "project.created", feature: "project.record", name: { zh: "新项目", en: "New project" }, ...about, is: "created" });
export const updated = event({ id: "project.updated", feature: "project.record", name: { zh: "项目已修改", en: "Project changed" }, ...about, is: "changed" });
export const deleted = event({ id: "project.deleted", feature: "project.end", name: { zh: "项目已删除", en: "Project deleted" }, ...about, is: "deleted" });
export const restored = event({ id: "project.restored", feature: "project.end", name: { zh: "项目已恢复", en: "Project restored" }, ...about, is: "restored" });

export const projectModule = contract({
  id: "project", name: { zh: "项目", en: "Projects" }, what: { zh: "把同一目标的文件夹、笔记、任务和人放在一起。", en: "Keeps together the folders, notes, tasks and people of one goal." },
  collections: [projects],
  operations: { archiveProject, createProject, deleteProject, getProject, listProjects, restoreProject, setPeople, updateProject },
  events: [created, deleted, restored, updated],
  gives: [
    command(createProject, { icon: "folder-plus" }),
  ],
  labels: {
    ...projectFields, lead: { ...projectFields.lead, feature: "project.people" }, members: { ...projectFields.members, feature: "project.people" },
    "join-projects": { zh: "有两个同名项目。要合并吗？", en: "Two projects have this name. Join them?" },
    also: { zh: "{home} · 也属于 {others}", en: "{home} · also {others}" }, "was-deleted": { zh: "“{name}”已删除", en: "{name} was deleted" },
    "folder-gone": { zh: "找不到文件夹“{folder}”", en: "The folder {folder} is not there" }, "which-one": { zh: "有几个项目叫这个名称，请选择", en: "Several projects have this name: choose" },
  },
  skill: {
    zh: "提到项目时用编号；只有名称时先用 project.list 的 called，有几个就问用户。",
    en: "Name a project by its key. With only a name, ask project.list with called first; when several fit, ask the person.",
  },
});
