import type { ManagedNotes, ManagedWork, NoteChange } from "../../contracts/docmodel.ts";
import { localRights } from "../../contracts/access.ts";
import { tidyNote, type Step } from "../../contracts/property.ts";
import { digest, Refusal, type Context } from "../../kernel/index.ts";
import { editYaml } from "../../shared/markdown/yaml.ts";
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
  const people = (text: string) => {
    const head = editYaml(text, []);
    return head.ok ? read({ path, scheme: "seven" }, head.values).people : null;
  };
  const from = people(before), to = people(after);
  if (!from || !to || from.owner !== to.owner) return true;
  if (from.owner) return false;
  const previous = new Set(from.authors), next = new Set(to.authors);
  return previous.size !== next.size || [...next].some(key => !previous.has(key));
}

/** The only way in which a run, its continuation or its undo touches a note: from one side of the step to the other. Answers where the note stood; null: it was left. */
export async function bring<Input>(context: Context, notes: ManagedNotes, step: Step, to: Side, work: ManagedWork<Input>): Promise<Side | null> {
  const { text } = await notes.read({ file: step.path }, work.turn);
  let stood = sideOf(step, text);
  if (stood === null || stood === to) return stood;
  const guarded = context.workspace.kind === "team" && changesRights(step.path, text, step[to] + text.slice(step[stood].length));
  const check = () => {
    const { by } = work.turn;
    if (guarded && (by.agent || !localRights(context, by).maintains)) throw new Refusal("not-yours", tidyNote.refuses["not-yours"]);
  };
  check();
  await notes.write({ file: step.path, undo: guarded ? "none" : "own step", make(now): NoteChange[] {
    stood = sideOf(step, now.text);
    if (stood === null || stood === to) return [];
    check();
    return [{ from: 0, to: step[stood].length, insert: step[to] }];
  } }, work);
  return stood;
}
