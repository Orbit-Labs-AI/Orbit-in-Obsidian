import type { ManagedNotes, ManagedWork, NoteChange } from "../../contracts/docmodel.ts";
import { localRights } from "../../contracts/access.ts";
import { tidyNote, type Step } from "../../contracts/property.ts";
import { digest, Refusal, type By, type Context } from "../../kernel/index.ts";
import { editYaml } from "../../shared/markdown/yaml.ts";
import { ownerNames } from "./owner.ts";
import { read } from "./rules.ts";
import type { Plan } from "./parts.ts";

export type Side = "before" | "after";
export const stepOf = (path: string, text: string, { before, after }: Pick<Plan, Side>): Step => ({ path, before, after, below: digest(text.slice(before.length)) });

/** Which side of its step a note is on, by its whole text. null: somebody has changed it, or it is another note at the same path. */
export function sideOf(step: Step, text: string): Side | null {
  const reads = (head: string) => text.startsWith(head) && digest(text.slice(head.length)) === step.below;
  return reads(step.before) ? "before" : reads(step.after) ? "after" : null;
}
function changesRights(path: string, before: string, after: string): boolean {
  const about = (text: string) => {
    const head = editYaml(text, []);
    return head.ok ? read({ path, scheme: "seven" }, head.values) : null;
  };
  const from = about(before), to = about(after);
  if (!from?.people || !to?.people || from.people.owner !== to.people.owner) return true;
  if (ownerNames.some(key => from.unclear.includes(key) !== to.unclear.includes(key))) return true;
  if (from.people.owner) return false;
  const previous = new Set(from.people.authors), next = new Set(to.people.authors);
  return previous.size !== next.size || [...next].some(key => !previous.has(key));
}

function requireMaintainer(context: Context, by: By) {
  if (by.agent || !localRights(context, by).maintains) throw new Refusal("not-yours", tidyNote.refuses["not-yours"]);
}

export function authorizeStep(context: Context, by: By, path: string, before: string, after: string): boolean {
  const guarded = context.workspace.kind === "team" && changesRights(path, before, after);
  if (guarded) requireMaintainer(context, by);
  return guarded;
}

/** The only way in which a run, its continuation or its undo touches a note: from one side of the step to the other. Answers where the note stood; null: it was left. */
export async function bring<Input>(context: Context, notes: ManagedNotes, step: Step, to: Side, work: ManagedWork<Input>): Promise<Side | null> {
  const { text } = await notes.read({ file: step.path }, work.turn);
  let stood = sideOf(step, text);
  if (stood === null || stood === to) return stood;
  const guarded = authorizeStep(context, work.turn.by, step.path, text, step[to] + text.slice(step[stood].length));
  await notes.write({ file: step.path, undo: guarded ? "none" : "own step", make(now): NoteChange[] {
    stood = sideOf(step, now.text);
    if (stood === null || stood === to) return [];
    if (guarded) requireMaintainer(context, work.turn.by);
    return [{ from: 0, to: step[stood].length, insert: step[to] }];
  } }, work);
  return stood;
}
