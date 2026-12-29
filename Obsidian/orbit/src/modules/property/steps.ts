import type { ManagedNotes, ManagedWork, NoteChange } from "../../contracts/docmodel.ts";
import type { Step } from "../../contracts/property.ts";
import { digest } from "../../kernel/index.ts";
import type { Plan } from "./parts.ts";

export type Side = "before" | "after";
export const stepOf = (path: string, text: string, { before, after }: Pick<Plan, Side>): Step => ({ path, before, after, below: digest(text.slice(before.length)) });

/** Which side of its step a note is on, by its whole text. null: somebody has changed it, or it is another note at the same path. */
export function sideOf(step: Step, text: string): Side | null {
  const reads = (head: string) => text.startsWith(head) && digest(text.slice(head.length)) === step.below;
  return reads(step.before) ? "before" : reads(step.after) ? "after" : null;
}
/** The only way in which a run, its continuation or its undo touches a note: from one side of the step to the other. Answers where the note stood; null: it was left. */
export async function bring<Input>(notes: ManagedNotes, step: Step, to: Side, work: ManagedWork<Input>): Promise<Side | null> {
  let stood = sideOf(step, (await notes.read({ file: step.path }, work.turn)).text);
  const turn = ({ text }: { readonly text: string }): NoteChange[] => {
    stood = sideOf(step, text);
    return stood === null || stood === to ? [] : [{ from: 0, to: step[stood].length, insert: step[to] }];
  };
  // A write saves what is being typed in the note, even if it changes nothing. So a note that stays isn't written at all.
  if (stood !== null && stood !== to) await notes.write({ file: step.path, undo: "own step", make: turn }, work);
  return stood;
}
