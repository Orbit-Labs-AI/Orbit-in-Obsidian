import type { OldKind, OldSource, Reading } from "../../../contracts/old-records.ts";
import { oldProjectWriter, projectLimits, projects, type ProjectKey } from "../../../contracts/project.ts";
import { digest, type Look } from "../../../kernel/index.ts";
import { folderKey, whyNoProject } from "../../../shared/home.ts";
import { folderId } from "../folders.ts";
import { fold, inTurns } from "../../../shared/old.ts";
import { mentionedId, personalSteps, projectFiles, projectSteps, sources, teamSteps, type OldProject, type OldProjects } from "./index.ts";

const accepts = (path: string, event?: string) => event === undefined && (path === projectFiles.team || path === projectFiles.personal);
const union = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])];

function *combine(files: readonly OldProjects[], aliases: Map<string, string>) {
  const groups = new Map<string, OldProject[]>(), projects: OldProject[] = [];
  for (const file of files) for (const one of file.projects) {
    yield;
    const name = fold(one.name);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(one);
  }
  for (const group of groups.values()) {
    yield;
    const team = group.find(one => one.from === sources.team), solo = group.find(one => one.from === sources.personal);
    if (!team || !solo || group.length !== 2) { projects.push(...group); continue; }
    const a = team.connection, b = solo.connection;
    aliases.set(solo.id, team.id);
    projects.push({ ...team, connection: {
      folders: union(a.folders, b.folders), repositories: union(a.repositories, b.repositories),
      branches: { ...b.branches, ...a.branches }, targets: { ...b.targets, ...a.targets },
    } });
  }
  return { projects, remarks: files.flatMap(file => file.remarks) };
}

export function oldProjects(look: Look): OldKind<typeof projects> {
  const prepared = new WeakMap<OldSource["project"], Reading<typeof projects>[]>();
  return {
    feature: oldProjectWriter.team.feature, writer: oldProjectWriter, accepts,
    async projects(source, texts) {
      const files: OldProjects[] = [], aliases = new Map<string, string>();
      for await (const file of source.files(accepts)) {
        const parse = file.path === projectFiles.team ? teamSteps : personalSteps;
        files.push(await inTurns(parse(file.text, file.path), source.pause));
      }
      const data = await inTurns(combine(files, aliases), source.pause);
      const named = (text: string) => aliases.get(text.trim()) ?? text;
      const result = await inTurns(projectSteps([data], [...texts].map(named)), source.pause);
      const targets = new Map<ProjectKey, ProjectKey>(), bindings = new Map<string, ProjectKey>();
      let steps = 0;
      for (const rows of [look.all(projects, "shared"), look.deletedOf(projects)]) for (const row of rows) {
        if (++steps % 64 === 0) await source.pause();
        const origin = row.$.made.old;
        if (!row.$.private && origin?.bound) bindings.set(origin.bound, row.key);
      }
      const disputed = new Set(result.questions.filter(q => q.is === "folder").map(q => folderKey(q.words)));
      const readings: Reading<typeof projects>[] = result.remarks.map(remark => ({ remark, unread: remark.is === "damaged" }));
      for (const { key, record, later: { folders, repositories, branches, targets: destinations } } of result.projects) {
        if (++steps % 64 === 0) await source.pause();
        const name = record.values.name, mentioned: ProjectKey = `project:${mentionedId(name)}`;
        const found = look.get(projects, mentioned) ?? look.deleted(projects, mentioned);
        const promote = found && !found.$.private && found.$.made.old?.from === sources.texts && !found.$.made.old.bound;
        const destination = bindings.get(key) ?? (promote ? mentioned : key);
        const synthetic = record.from === sources.texts, from = destination !== key ? sources.texts : record.from;
        const mark = digest(fold(name));
        targets.set(key, oldProjectWriter.destination(look, destination, from, false));
        const kept: Record<string, string> = {};
        const team = source.edition === "team";
        for (const path of folders) {
          const hidden = team && source.private(path + "/index.md");
          if (hidden || disputed.has(folderKey(path)) || whyNoProject(path, team ? "team" : "solo") || path.length > 1000 || Object.keys(kept).length >= projectLimits.folders) {
            readings.push({ remark: { is: "value", field: "folder", words: path, id: key, says: {
              zh: "这个文件夹不能自动归入项目，请检查。", en: "This folder could not be assigned automatically. Check its project.",
            } }, ...hidden && { private: true } });
          } else kept[folderId(path, kept)] = path;
        }
        readings.push({ key: destination, record: { ...record, from, values: { ...record.values, folders: kept },
          ...(destination !== key && { bound: key }),
          ...(!synthetic && { edition: record.from === sources.team ? "team" as const : "personal" as const }),
          ...(from === sources.texts && { marks: { name: mark, formerNames: mark } }),
        }, later: { repositories, ...(Object.keys(branches).length && { branches }),
          ...(Object.keys(destinations).length && { targets: destinations }) } });
      }
      const lookup = (text: string) => {
        const key = result.keyOf(named(text));
        return key && (targets.get(key) ?? key);
      };
      prepared.set(lookup, readings);
      return lookup;
    },
    *read(source) {
      const rows = prepared.get(source.project);
      if (!rows) throw new Error("Project names were not settled for this vault");
      prepared.delete(source.project);
      yield* rows;
    },
  };
}
