import type { FlowGuardKind, GateLook } from "../../contracts/flow.ts";
import { gateStateOf } from "../../contracts/flow.ts";
import { flowGateModule } from "../../contracts/flow-gate.ts";
import { flowActions, flowBindings, flowExceptions, flowNotices, flowRules, flowTemplates } from "../../contracts/flow.ts";
import { decisions } from "../../contracts/decision.ts";
import { registeredFiles, type FileKey } from "../../contracts/document.ts";
import { projects, type ProjectKey } from "../../contracts/project.ts";
import { reviews } from "../../contracts/review.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import { Homes } from "../../shared/home.ts";
import type { AnyCollection, Asked, By, Context, Guard, Look, May } from "../../kernel/index.ts";
import { implement } from "../../kernel/index.ts";

const gateUnmet = (says: { readonly en: string; readonly zh: string }): May => ({
  yes: false, code: "state.precondition", says, decides: "GATE_UNMET",
});

const projectOfTask = (look: GateLook, task: TaskKey, depth = 0): ProjectKey | null => {
  const row = look.get(tasks, task);
  if (!row || depth > 8) return null;
  return row.project ?? (row.parent ? projectOfTask(look, row.parent, depth + 1) : null);
};

const projectOfNote = (look: GateLook, path: string, file: string | undefined): ProjectKey | null => {
  const live = [...look.all(projects)].filter(one => !one.archived).sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const named = file ? live.filter(one => one.files.includes(file as FileKey)) : [];
  if (named.length === 1) return named[0]!.key;
  const claim = new Homes(live).of(path, file ? [file as FileKey] : []);
  if (claim.home) return claim.home;
  const repos = live.filter(one => one.repositories.length > 0);
  return repos.length === 1 && Object.keys(repos[0]!.folders).length === 0 ? repos[0]!.key : null;
};

export default implement(flowGateModule, (context: Context) => {
  const check = (look: GateLook, project: ProjectKey | null, kind: FlowGuardKind, by: By): May => {
    if (!project) return { yes: true };
    const state = gateStateOf(look, project, kind, context.now(), [by.person]);
    return state && state.status === "blocked" ? gateUnmet(state.sentence) : { yes: true };
  };

  const warmed: readonly AnyCollection[] = [
    flowActions, flowBindings, flowExceptions, flowNotices, flowRules, flowTemplates,
    decisions, registeredFiles, projects, reviews, tasks,
  ];
  const guard: Guard = {
    sees: () => true,
    reads: (_of, sight) => sight ? [] : warmed,
    may(asked: Asked, visible?: Look): May {
      const { operation, by } = asked, look: GateLook = visible ?? context;
      if (by.agent && (operation.id === "flow.grant-exception" || operation.id === "flow.approve" || operation.id === "flow.send-back")) {
        return { yes: false, code: "policy.denied", says: { zh: "只有人批准关口步骤或签发豁免。", en: "Only a person may approve a gate step or grant an exception." } };
      }
      if (operation.id === "forge.publish-note") {
        const input = asked.input as { readonly path?: unknown; readonly file?: unknown } | undefined, path = input?.path;
        if (typeof path === "string" && path) {
          const file = typeof input?.file === "string" ? input.file : undefined;
          const blocked = check(look, projectOfNote(look, path, file), "note-publish", by);
          if (!blocked.yes) return blocked;
        }
        return { yes: true };
      }
      for (const change of asked.changes ?? []) {
        if (change.in === tasks.id && change.set.status === "done") {
          const project = (typeof change.set.project === "string" ? change.set.project as ProjectKey : null)
            ?? (typeof change.set.parent === "string" ? projectOfTask(look, change.set.parent as TaskKey) : change.made ? null : projectOfTask(look, change.id as TaskKey));
          const blocked = check(look, project, "task-done", by);
          if (!blocked.yes) return blocked;
        }
        if (change.in === projects.id && change.set.archived === true) {
          const blocked = check(look, change.id as ProjectKey, "project-close", by);
          if (!blocked.yes) return blocked;
        }
      }
      return { yes: true };
    },
  };

  return { guard };
});
