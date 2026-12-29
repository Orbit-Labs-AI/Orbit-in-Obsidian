import { collection, command, contract, each, event, flag, key, list, maybe, one, operation, orNull, patch, shape, text, writes } from "../kernel/index.ts";
import type { FieldOf, Key, Language, Name, Of, Rec, Revision } from "../kernel/index.ts";

export type ProjectKey = Key<"project">;

const file = key("file"), person = text<string>(80);
export const repository = (name: string) => name.length <= 200 && /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(name);
export const noProject: Name = { zh: "找不到项目", en: "Project not found." };
export const noPerson: Name = { zh: "找不到这个人，请选择一位成员", en: "Nobody is known by that name. Choose a member." };
export const projectLimits = { name: 100, members: 100, files: 500 } as const;

export const projects = collection({
  id: "project.projects", feature: "project.record", name: { zh: "项目", en: "Projects" },
  key: { key: key("project") }, shownAs: "name",
  fields: {
    name: text(projectLimits.name, { zh: "怎么称呼它", en: "What it is called" }),
    formerNames: each(text(projectLimits.name), 100, { zh: "以前的名称，仍能找到它", en: "Names that it had; they still find it" }),
    note: maybe(key("file", { zh: "说明目标的笔记", en: "The note that says what it is for" })),
    files: each(file, projectLimits.files, { zh: "别处也属于它的笔记和附件", en: "Notes and files elsewhere that belong to it as well" }),
    repositories: each(text(200), 50, name => name.toLowerCase(), { zh: "在 GitHub 上查看的仓库，格式为 owner/name", en: "Repositories to read on GitHub, as owner/name" }),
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
  repositories: { zh: "GitHub 仓库", en: "GitHub repositories", shown: "set" },
  files: { zh: "其他笔记与附件", en: "Other notes and files", shown: "set" },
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
const says = (verb: Name) => ({ project, ...more }: { readonly project: string }, language: Language, nameOf: (key: string) => string): string =>
  [`${verb[language]}${language === "zh" ? "：" : ": "}${nameOf(project)}`, ...Object.entries(more).filter(([, value]) => value !== undefined).map(([name, value]) => `${(projectFields as Record<string, Name>)[name]?.[language] ?? name}: ${JSON.stringify(value)}`)].join(language === "zh" ? "；" : "; ");
const taken: Name = { zh: "已有这个名称的项目", en: "A project has this name already" };

export const createProject = operation({
  ...authority("create"), feature: "project.record", does: "write",
  name: { zh: "新建项目", en: "New project" },
  what: { zh: "重名时请先确认，不自动合并。个人空间中 Agent 可直接创建项目；团队空间中会将使用者设为项目负责人，需本人确认一次。", en: "Ask before reusing a name. An agent creates a project directly in a personal workspace; in a team, naming its owner as project lead requires one confirmation." },
  input: shape({
    name: projects.fields.name, note: projects.fields.note, files: maybe(projects.fields.files), repositories: maybe(projects.fields.repositories),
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
  what: { zh: "修改名称、说明笔记、其他笔记和供查看的 GitHub 仓库。改名后，以前的名称仍能找到它。", en: "Changes its name, notes and repositories to read on GitHub. After a new name the old one still finds it." },
  input: shape({ project: which, set: patch(projects, ["name", "note", "files", "repositories"], { zh: "只写要改的", en: "Only what changes" }) }),
  output: written,
  writes: [writes(projects, { fields: ["name", "formerNames", "note", "files", "repositories"] })],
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
  id: "project.list", feature: "project.of-file", does: "read", agent: "may",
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
    note: orNull(file), lead: orNull(person),
  }),
});
const about = { of: projects } as const;
export const created = event({ id: "project.created", feature: "project.record", name: { zh: "新项目", en: "New project" }, ...about, is: "created" });
export const updated = event({ id: "project.updated", feature: "project.record", name: { zh: "项目已修改", en: "Project changed" }, ...about, is: "changed" });
export const deleted = event({ id: "project.deleted", feature: "project.end", name: { zh: "项目已删除", en: "Project deleted" }, ...about, is: "deleted" });
export const restored = event({ id: "project.restored", feature: "project.end", name: { zh: "项目已恢复", en: "Project restored" }, ...about, is: "restored" });

export const projectModule = contract({
  id: "project", name: { zh: "项目", en: "Projects" }, what: { zh: "同一目标的任务和笔记。", en: "Tasks and notes of one goal." },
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
    "which-one": { zh: "有几个项目叫这个名称，请选择", en: "Several projects have this name: choose" },
  },
  skill: {
    zh: "提到项目时用编号；只有名称时先用 project.list 的 called，有几个就问用户。",
    en: "Name a project by its key. With only a name, ask project.list with called first; when several fit, ask the person.",
  },
});
