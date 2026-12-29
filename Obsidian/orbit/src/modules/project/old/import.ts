import type { OldKind, OldSource } from "../../../contracts/old-records.ts";
import { oldProjectWriter, type projects } from "../../../contracts/project.ts";
import { inTurns } from "../../../shared/old.ts";
import { personalSteps, projectFiles, projectSteps, teamSteps, type OldProjects, type TakenProjects } from "./index.ts";

const accepts = (path: string, event?: string) => event === undefined && (path === projectFiles.team || path === projectFiles.personal);

export function oldProjects(): OldKind<typeof projects> {
  const prepared = new WeakMap<OldSource["project"], TakenProjects>();
  return {
    feature: oldProjectWriter.team.feature, writer: oldProjectWriter, accepts,
    async projects(source, texts) {
      const files: OldProjects[] = [], parse = source.edition === "team" ? teamSteps : personalSteps;
      for await (const file of source.files(accepts)) {
        if (file.path === projectFiles[source.edition]) files.push(await inTurns(parse(file.text, file.path), source.pause));
      }
      const result = await inTurns(projectSteps(files, texts), source.pause);
      prepared.set(result.keyOf, result);
      return result.keyOf;
    },
    *read(source) {
      const result = prepared.get(source.project);
      if (!result) throw new Error("Project names were not settled for this store");
      prepared.delete(source.project);
      for (const remark of result.remarks) yield { remark, unread: remark.is === "damaged" };
      for (const { key, record, later: { folders, repositories, branches, targets } } of result.projects) {
        yield { key, record, later: { folders, repositories,
          ...(Object.keys(branches).length && { branches }), ...(Object.keys(targets).length && { targets }) } };
      }
    },
  };
}
