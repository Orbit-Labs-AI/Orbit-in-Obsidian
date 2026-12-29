import { act, type Act } from "../../contracts/detail.ts";
import { tieRefusals, tieSteps } from "../../contracts/graph.ts";
import { moveTask, updateTask, type Prerequisite, type Related, type TaskKey } from "../../contracts/task.ts";
import type { Name } from "../../kernel/index.ts";
import type { Tie } from "../../shared/graph/map.ts";
import type { Refusal, RelationStep } from "../../shared/graph/read.ts";
import type { Read } from "./seat.ts";

type May = (what: Act) => boolean;

const between = (words: Name, a: string, b: string): Name => ({ zh: words.zh.replace("{a}", () => a).replace("{b}", () => b), en: words.en.replace("{a}", () => a).replace("{b}", () => b) });
/** The way through the relations in titles, in both languages. */
export function wayOf({ path, via }: Pick<Refusal, "path" | "via">, read: Read): Name {
  const steps = via.map((step, i) => between(tieSteps[step], read.title(path[i]!) ?? path[i]!, read.title(path[i + 1]!) ?? path[i + 1]!));
  return { zh: steps.map(one => one.zh).join("，"), en: steps.map(one => one.en).join(", ") };
}

/** Why this line can't be drawn, before anybody lets go of it; undefined when it can. */
export function whyNot({ kind, from, to }: Tie, read: Read): Name | undefined {
  const refusal = read.graph.relations.refusal(kind, from, to);
  if (!refusal) return;
  const words = tieRefusals[refusal.code], way = words.zh.includes("{path}") ? wayOf(refusal, read) : null;
  return way ? { zh: words.zh.replace("{path}", () => way.zh), en: words.en.replace("{path}", () => way.en) } : words;
}

export function stepToTie(step: RelationStep, a: string, b: string, includeRelated = false): Tie | null {
  if (step === "waitsFor") return { kind: "blocks", from: b, to: a };
  if (step === "partOf") return { kind: "parent", from: b, to: a };
  if (step === "contains") return { kind: "parent", from: a, to: b };
  if (includeRelated && step === "related") return { kind: "related", from: a < b ? a : b, to: a < b ? b : a };
  return null;
}

export function holds({ kind, from, to }: Tie, read: Read): boolean {
  if (kind === "related") return !!read.related.get(from as Related)?.has(to as Related);
  const row = read.rows.get(to as TaskKey);
  return kind === "parent" ? row?.parent === from : !!row?.prerequisites.includes(from as Prerequisite);
}

const related = (at: string, other: string, change: "add" | "remove") => act(updateTask, { tasks: [at as TaskKey], set: { related: { [change]: [other as Related] } } }, []);
/** Related is said of both and noted at one of them: where the person may write. */
const either = (from: string, to: string, change: "add" | "remove", may: May) => [related(to, from, change), related(from, to, change)].find(may) ?? related(to, from, change);

export function tied({ kind, from, to }: Tie, read: Read, may: May): Act {
  if (kind === "related") return either(from, to, "add", may);
  if (kind === "blocks") return act(updateTask, { tasks: [to as TaskKey], set: { prerequisites: { add: [from as Prerequisite] } } }, []);
  return act(moveTask, { tasks: [to as TaskKey], parent: from as TaskKey }, [read.rows.get(to as TaskKey)!.$.revision]);
}

export function untied({ kind, from, to }: Tie, read: Read, may: May): Act {
  if (kind === "related") return either(from, to, "remove", may);
  if (kind === "blocks") return act(updateTask, { tasks: [to as TaskKey], set: { prerequisites: { remove: [from as Prerequisite] } } }, []);
  return act(moveTask, { tasks: [to as TaskKey], parent: null }, [read.rows.get(to as TaskKey)!.$.revision]);
}
