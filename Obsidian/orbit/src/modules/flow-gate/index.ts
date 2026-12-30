import type { FlowGuardKind, GateLook } from "../../contracts/flow.ts";
import { gateStateOf } from "../../contracts/flow.ts";
import { flowGateModule } from "../../contracts/flow-gate.ts";
import { projects, type ProjectKey } from "../../contracts/project.ts";
import { tasks, type TaskKey } from "../../contracts/task.ts";
import type { Asked, By, Context, Guard, Look, May } from "../../kernel/index.ts";
import { implement } from "../../kernel/index.ts";

const gateUnmet = (says: { readonly en: string; readonly zh: string }): May => ({
  yes: false, code: "state.precondition", says, decides: "GATE_UNMET",
});

const projectOfTask = (look: GateLook, task: TaskKey, depth = 0): ProjectKey | null => {
  const row = look.get(tasks, task);
  if (!row || depth > 8) return null;
  return row.project ?? (row.parent ? projectOfTask(look, row.parent, depth + 1) : null);
};

const projectOfPath = (look: GateLook, path: string): ProjectKey | null => {
  let best: ProjectKey | null = null, longest = -1;
  for (const project of look.all(projects)) {
    if (project.archived) continue;
    for (const folder of Object.values(project.folders)) {
      const trimmed = folder.replace(/\/+$/u, "");
      if (!trimmed) continue;
      if ((path === trimmed || path.startsWith(trimmed + "/")) && trimmed.length > longest) { best = project.key; longest = trimmed.length; }
    }
  }
  return best;
};

export default implement(flowGateModule, (context: Context) => {
  const check = (look: GateLook, project: ProjectKey | null, kind: FlowGuardKind, by: By): May => {
    if (!project) return { yes: true };
    const state = gateStateOf(look, project, kind, context.now(), [by.person]);
    return state && state.status === "blocked" ? gateUnmet(state.sentence) : { yes: true };
  };

  const guard: Guard = {
    sees: () => true,
    may(asked: Asked, visible?: Look): May {
      const { operation, by } = asked, look: GateLook = visible ?? context;
      if (by.agent && (operation.id === "flow.grant-exception" || operation.id === "flow.approve" || operation.id === "flow.send-back")) {
        return { yes: false, code: "policy.denied", says: { zh: "只有人批准关口步骤或签发豁免。", en: "Only a person may approve a gate step or grant an exception." } };
      }
      if (operation.id === "forge.publish-note") {
        const path = (asked.input as { readonly path?: unknown } | undefined)?.path;
        if (typeof path === "string" && path) {
          const blocked = check(look, projectOfPath(look, path), "note-publish", by);
          if (!blocked.yes) return blocked;
        }
        return { yes: true };
      }
      for (const change of asked.changes ?? []) {
        if (change.in === tasks.id && change.set.status === "done") {
          const project = change.made
            ? (typeof change.set.project === "string" ? change.set.project as ProjectKey : null)
            : projectOfTask(look, change.id as TaskKey);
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
