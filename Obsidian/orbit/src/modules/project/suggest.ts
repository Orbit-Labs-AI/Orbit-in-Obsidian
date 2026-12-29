import { act, type PartCode } from "../../contracts/detail.ts";
import { connectProject, listSuggestions, projectLimits, projects, repository, type Project, type ProjectKey } from "../../contracts/project.ts";
import { files, Refusal, type Context, type Eye, type Of } from "../../kernel/index.ts";
import { plain } from "../../shared/old.ts";
import { readSharedFile } from "../../shared/privacy.ts";
import { ActionRow, Advanced, AlertBar, asWritten, Button, Chip, h, mount, pair, state, type From, type Words } from "../../ui/index.ts";
import type { bindings } from "./folders.ts";
import { canBind, saveBinding } from "./repositories.ts";

type Suggestion = Of<typeof listSuggestions.output>["suggestions"][number];
const normName = (name: string) => name.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter(v => typeof v === "string") : [];
const workspace = "Tools/workspace.json";

function repositories(text: string) {
  let data: unknown;
  try { data = JSON.parse(text); }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Refusal("invalid", { zh: `无法读取 ${workspace}，请检查文件格式。`, en: `Check the JSON in ${workspace}.` });
  }
  const index = new Map<string, Set<string>>();
  if (!plain(data) || typeof data.organization !== "string") return index;
  const excluded = new Set([data.excluded_repositories, data.archived_repositories, data.inactive_repositories].flatMap(strings).map(s => s.toLowerCase()));
  for (const name of [...strings(data.default_repositories), ...strings(data.optional_repositories)]) {
    const repo = data.organization.trim() + "/" + name;
    if (!repository(repo) || excluded.has(name.toLowerCase()) || excluded.has(repo.toLowerCase())) continue;
    const local = plain(data.local_directories) && data.local_directories[name];
    const aliases = plain(data.local_directory_aliases) && data.local_directory_aliases[name];
    const names = [name, typeof local === "string" ? local : "", ...typeof aliases === "string" ? [aliases] : strings(aliases)];
    for (const key of names.map(normName).filter(Boolean)) {
      if (!index.has(key)) index.set(key, new Set());
      index.get(key)!.add(repo);
    }
  }
  return index;
}

export function suggestions(context: Context, folders: ReturnType<typeof bindings>) {
  return async ({ project }: Of<typeof listSuggestions.input>, eye: Eye) => {
    const vault = context.use(files), register = folders.register.now;
    const match = new Map<string, Project[]>(), attached = new Map<string, Project[]>();
    const add = (map: Map<string, Project[]>, key: string, row: Project) => {
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(row);
    };
    for (const row of eye.all(projects)) {
      if (row.archived || row.$.private || project && project !== row.key) continue;
      if (!Object.keys(row.folders).length) add(match, normName(row.name), row);
      for (const repo of row.repositories) add(attached, repo.toLowerCase(), row);
    }
    const raw = context.workspace.kind === "team"
      ? await readSharedFile(vault, workspace, path => folders.register.now?.privacy(path, eye) !== "shared")
      : null;
    const known = raw === null ? undefined : repositories(raw);
    const suggestions: Suggestion[] = [];
    if (!match.size && !known?.size) return { suggestions };
    let count = 0;
    for (const file of vault.all()) {
      if (++count % 128 === 0) await context.work.breathe();
      const folder = file.path;
      if (!file.folder || !folder || folder.length > 1_000) continue;
      const name = folder.split("/").at(-1)!, key = normName(name);
      if (!key || !match.has(key) && !known?.has(key) || folders.forbidden(folder, eye)
        || register?.privacy(folder + "/index.md", eye) !== "shared" || folders.home(folder, eye).home) continue;
      const fits = new Map<string, Suggestion>();
      for (const row of match.get(key) ?? []) fits.set(row.key, { project: row.key, folder, repository: null, name: row.name });
      for (const repo of known?.get(key) ?? []) {
        const rows = attached.get(repo.toLowerCase()) ?? match.get(normName(repo.split("/")[1]!)) ?? [];
        for (const row of rows) fits.set(row.key, { project: row.key, folder, repository: repo, name: row.name });
        if (!rows.length && !project) fits.set(repo.toLowerCase(), { project: null, folder, repository: repo, name: name.slice(0, projectLimits.name) });
      }
      for (const one of fits.values()) {
        suggestions.push(one);
        if (suggestions.length === 200) return { suggestions };
      }
    }
    return { suggestions };
  };
}

const words = {
  folders: ["推荐文件夹", "Suggested folders"], take: ["采用", "Take"], taken: ["文件夹已归入项目", "Folder added to the project"],
  failed: ["无法读取推荐的文件夹，请重试。", "Could not read suggested folders. Try again."],
} satisfies Record<string, Words>;

export const suggestionsPart: PartCode = {
  says(item, stay, show) {
    let stop: (() => void) | undefined;
    const update = () => {
      stop?.();
      if (!canBind(stay)) { show(null); return; }
      stop = stay.answer(listSuggestions, { project: item as ProjectKey }, ({ suggestions }) => {
        const n = suggestions.length;
        show(n ? { zh: `${n} 个推荐文件夹`, en: n === 1 ? "1 suggested folder" : `${n} suggested folders` } : null);
      }, error => show(error instanceof Refusal ? error.says : { zh: words.failed[0], en: words.failed[1] }));
    };
    update();
    const rights = stay.rights(update);
    return () => { stop?.(); rights(); };
  },
  draw(screen, stay) {
    mount(screen, stay, surface => {
      const { item: project } = screen.input as { item: ProjectKey }, save = saveBinding(screen, stay, surface.ground);
      const live = surface.live<Project>(projects, { where: (row: Project) => row.key === project });
      const allowed = state(canBind(stay));
      surface.life.own(stay.rights(() => { allowed.value = canBind(stay); }));
      const answer = surface.answer<Of<typeof listSuggestions.output>>(listSuggestions, () =>
        allowed.value && live.value[0]?.archived === false ? { project } : null);
      return () => {
        const row = live.value[0], error = answer.error.value;
        if (!row || row.archived || !allowed.value) return null;
        if (error) return h(AlertBar, { tone: "warn", text: error instanceof Refusal ? pair(error.says) : words.failed });
        const found = answer.value.value?.suggestions;
        if (!found?.length) return null;
        const choices = found.map(({ folder, repository }) => h(ActionRow, {
          key: folder, label: words.folders, end: h(Button, {
            label: words.take, onPress: ({ event }: From) => save(
              act(connectProject, { project, folders: { add: [folder] } }, [row.$.revision]), event, words.taken),
          }),
        }, h(Chip, { label: asWritten(repository ? `${folder} · ${repository}` : folder) })));
        return Object.keys(row.folders).length ? h(Advanced, { holds: words.folders, place: "project.suggestions" }, choices) : choices;
      };
    });
  },
};
