import { localRights } from "../../contracts/access.ts";
import { act, sends, type Act, type PartCode } from "../../contracts/detail.ts";
import { connectProject, projectFields, projects, repository, updateProject, type Project, type ProjectKey } from "../../contracts/project.ts";
import { undo, type Screen, type Stay } from "../../kernel/index.ts";
import { ActionRow, Advanced, asWritten, Button, fill, h, mount, pair, PlainField, state, toast, type From, type Ground, type Words } from "../../ui/index.ts";

const words = {
  add: ["添加仓库", "Add repository"], remove: ["移出项目", "Remove from project"], save: ["保存", "Save"],
  added: ["已添加仓库", "Repository added"], removed: ["已移出仓库，文件夹和笔记不变", "Repository removed. Folders and notes are unchanged."],
  saved: ["已保存发布位置", "Publishing destination saved"], undo: ["撤销", "Undo"],
  address: ["仓库名称或 GitHub 地址", "Repository name or GitHub URL"], example: ["owner/name", "owner/name"],
  invalid: ["请填写 owner/name 或 GitHub 仓库地址。", "Enter owner/name or a GitHub repository URL."],
  duplicate: ["项目已有这个仓库。", "This repository is already in the project."],
  options: ["发布分支和文件夹", "Branch and publishing folder"], defaultBranch: ["留空使用默认分支", "Leave blank for the default branch"],
  defaultFolder: fill(["留空时按页面语言自动使用 {chinese} 或 {english}。", "Leave blank to use {chinese} or {english} automatically by page language."],
    { chinese: "docs/human/zh-CN/", english: "docs/human/en-US/" }),
  branch: ["{repo} 的发布分支", "Branch for {repo}"], target: ["{repo} 的发布文件夹", "Publishing folder for {repo}"],
} satisfies Record<string, Words>;

export function repositoryName(input: string) {
  const name = input.trim().replace(/^(?:https?:\/\/(?:www\.)?github\.com\/|git@github\.com:)/i, "").replace(/\/$/, "").replace(/\.git$/i, "");
  return repository(name) ? name : null;
}

export const canBind = (stay: Stay) => localRights(stay, stay.by).maintains && stay.may(connectProject).yes;

export function saveBinding(screen: Screen, stay: Stay, ground: Ground) {
  const send = sends(stay, screen.pressed);
  return async (change: Act, event: Event, text: Words) => {
    const result = await send(change, event), receipt = result.act;
    if (receipt) toast(ground, { text, action: { label: words.undo, onPress: ({ event }) => send({ by: undo, input: { act: receipt } }, event) } });
  };
}

const edit = (row: Project, id: string) => ({
  revision: row.$.revision, branch: state(row.branches[id] ?? ""), target: state(row.targets[id] ?? ""),
  beforeBranch: row.branches[id] ?? "", beforeTarget: row.targets[id] ?? "",
});

export const repositoriesPart: PartCode = {
  says(item, stay, show) {
    const tell = () => {
      const row = stay.get(projects, item as ProjectKey), n = row?.repositories.length;
      show(n ? { zh: `${n} 个仓库`, en: n === 1 ? "1 repository" : `${n} repositories` }
        : row && !row.archived && canBind(stay) ? projectFields.repositories : null);
    };
    const stop = stay.live(projects, {}, tell), rights = stay.rights(tell);
    return () => { stop(); rights(); };
  },
  draw(screen, stay) {
    mount(screen, stay, surface => {
      const { item: project } = screen.input as { item: ProjectKey }, save = saveBinding(screen, stay, surface.ground);
      const live = surface.live<Project>(projects, { where: (row: Project) => row.key === project });
      const input = state(""), allowed = state(canBind(stay)), drafts = new Map<string, ReturnType<typeof edit>>();
      surface.life.own(stay.rights(() => { allowed.value = canBind(stay); }));
      return () => {
        const row = live.value[0];
        if (!row) return null;
        const writable = allowed.value && !row.archived && stay.may(updateProject).yes, name = repositoryName(input.value);
        const problem = !name ? words.invalid : row.repositories.some(repo => repo.toLowerCase() === name.toLowerCase()) ? words.duplicate : undefined;
        const update = (repositories: { add: string[] } | { remove: string[] }) =>
          act(updateProject, { project, set: { repositories } }, [row.$.revision]);
        const advanced = (repo: string) => {
          const id = repo.toLowerCase();
          let draft = drafts.get(id);
          if (!draft || draft.revision !== row.$.revision && draft.branch.peek() === draft.beforeBranch && draft.target.peek() === draft.beforeTarget) {
            draft = edit(row, id);
            drafts.set(id, draft);
          }
          const { revision, branch, target } = draft;
          return [
            h(PlainField, { key: "branch:" + id, label: fill(words.branch, { repo }), value: branch, placeholder: words.defaultBranch }),
            h(PlainField, { key: "target:" + id, label: fill(words.target, { repo }), value: target, kind: "path", note: words.defaultFolder }),
            (branch.value !== draft.beforeBranch || target.value !== draft.beforeTarget) && h(Button, { key: "save:" + id, label: words.save, onPress: async ({ event }: From) => {
              await save(act(connectProject, { project, branches: { [id]: branch.peek().trim() || null }, targets: { [id]: target.peek().trim() || null } }, [revision]), event, words.saved);
              drafts.delete(id);
            } }),
          ];
        };
        return [
          ...row.repositories.map(repo => h(ActionRow, { key: repo, label: asWritten(repo), end: writable && h(Button, {
            label: words.remove, onPress: ({ event }: From) => save(update({ remove: [repo] }), event, words.removed),
          }) }, h(Button, { label: asWritten(repo), icon: "external-link", ...!repository(repo) && { blocked: words.invalid },
            onPress: () => { surface.ground.win.peek().open("https://github.com/" + repo, "_blank", "noopener,noreferrer"); } }))),
          writable && h(ActionRow, { label: pair(projectFields.repositories), end: h(Button, {
            label: words.add, ...problem && { blocked: problem }, onPress: async ({ event }: From) => {
              if (!name || problem) return;
              await save(update({ add: [name] }), event, words.added);
              input.value = "";
            },
          }) }, h(PlainField, { label: words.address, placeholder: words.example, value: input, ...input.value && problem && { problem } })),
          writable && row.repositories.length > 0 && h(Advanced, { holds: words.options, place: "project.destinations" }, row.repositories.flatMap(advanced)),
        ];
      };
    });
  },
};
