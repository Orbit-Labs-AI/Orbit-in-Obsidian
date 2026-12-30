import { patchNote, type NoteEdit } from "../../contracts/docmodel.ts";
import { change, plans, staysBecause, undoSteps, type Plan, type Step } from "../../contracts/tool.ts";
import { Refusal, undo, type Act, type Context, type Json, type Key, type Of, type Past, type Speaker, type Stay } from "../../kernel/index.ts";
import type { PlanKey, Plans } from "./plans.ts";

type StayReason = keyof typeof staysBecause;
type StayedEntry = { readonly plan: PlanKey; readonly step: number; readonly why: StayReason };

const keyOf = (act: string): string => `back/${act}`;
const noteKeyOf = (plan: PlanKey, step: number, round: number): string => `back/note/${plan}/${step}/${round}`;

const refusalReason: Readonly<Record<string, StayReason>> = {
  stale: "changed",
  changed: "changed",
  unseen: "changed",
  conflict: "changed",
  "not-allowed": "not-allowed",
  forbidden: "not-allowed",
  "person-only": "not-allowed",
  uncertain: "unclear",
};

/** Where a step went beyond the records, as the person was told before it. */
const beyondRecords = ({ because }: Step): StayReason | undefined => (["leaves", "file", "here"] as const).find(why => because.includes(why));

function mapRefusal(error: unknown): StayReason {
  if (error instanceof Refusal) return refusalReason[error.code] ?? "failed";
  return "failed";
}

function fullyReversed(original: Act, reversal: Act): boolean {
  const restored = new Map(reversal.do.map(change => [change.in + "/" + change.id, change.set]));
  return original.do.every(change => {
    const fields = restored.get(change.in + "/" + change.id);
    return fields && (fields.$gone === true || Object.keys(change.set).every(key => Object.hasOwn(fields, key)));
  });
}

export async function originalActs(reader: Past, steps: readonly Step[]): Promise<readonly Act[]> {
  const acts = steps.flatMap(step => step.act && step.operation !== patchNote.id ? [step.act] : []);
  if (!acts.length) return [];
  const originals = await reader.past({ acts, most: acts.length });
  return originals.acts.map(({ act }) => act);
}

async function undoLinks(reader: Past, originals: readonly Act[], signal: AbortSignal) {
  const links = new Map<string, string>();
  const until = originals.at(-1)?.at;
  if (!until) return links;
  const history = new Map(originals.map(act => [act.act, act]));
  const records = [...new Set(originals.flatMap(act => act.do.map(change => change.id)))];
  let before: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await reader.past({ records, until, most: 100, ...before && { before } });
    for (const { act } of page.acts) {
      if (act.undoes) history.set(act.act, act);
    }
    before = page.next ?? undefined;
  } while (before);
  for (const act of history.values()) {
    const prior = act.undoes && history.get(act.undoes);
    if (prior && fullyReversed(prior, act)) links.set(prior.act, act.act);
  }
  return links;
}

async function lastOf(
  act: string,
  speaker: Speaker,
  links: ReadonlyMap<string, string>,
): Promise<{ readonly act: string; readonly state: "done" | "taken-back" } | "unclear"> {
  let current = act;
  let stands = true;
  for (let hop = 0; hop < 200; hop++) {
    const was = await speaker.became(undo, keyOf(current));
    if (was.is === "uncertain") return "unclear";
    const next = was.is === "done" && was.out.undone > 0 ? was.act : links.get(current);
    if (next === undefined) return { act: current, state: stands ? "done" : "taken-back" };
    if (!next) return "unclear";
    current = next;
    stands = !stands;
  }
  return "unclear";
}

export async function planInHistory(stay: Stay, plan: Plan, originals: readonly Act[], signal: AbortSignal): Promise<Plan> {
  const links = await undoLinks(stay, originals, signal);
  const steps: Step[] = [];
  for (const step of plan.steps) {
    signal.throwIfAborted();
    if (!step.act || step.operation === patchNote.id || (step.state !== "done" && step.state !== "taken-back")) {
      steps.push(step);
      continue;
    }
    const tip = await lastOf(step.act, stay, links);
    const state = tip === "unclear" ? "unclear" : tip.state;
    steps.push(step.state === state ? step : { ...step, state });
  }
  return { ...plan, steps };
}

interface NotePatchOut {
  readonly version: string;
  readonly back: readonly NoteEdit[];
  readonly round?: number;
}

function readNoteOut(out: Json | null): NotePatchOut | null {
  if (!out || typeof out !== "object" || Array.isArray(out)) return null;
  const obj = out as Record<string, unknown>;
  if (typeof obj["version"] !== "string" || !Array.isArray(obj["back"])) return null;
  return {
    version: obj["version"],
    back: obj["back"] as readonly NoteEdit[],
    ...(typeof obj["round"] === "number" ? { round: obj["round"] } : {}),
  };
}

function readNoteFile(input: Json): string | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const file = (input as Record<string, unknown>)["file"];
  return typeof file === "string" && file ? file : null;
}

export function createUndoStepsHandler(context: Context, book: Plans) {
  return {
    run: async (input: Of<typeof undoSteps.input>, speaker: Speaker): Promise<Of<typeof undoSteps.output>> => {
      const again = Boolean(input.again);
      const targets: Plan[] = [];
      if ("plan" in input) {
        const found = book.get(input.plan);
        if (!found) throw new Refusal("no-plan", undoSteps.refuses["no-plan"]);
        targets.push(found);
      } else {
        const allowed = input.plans ? new Set(input.plans) : null;
        const matched = book.all()
          .filter(row => row.on === input.request && row.state !== "waits" && row.state !== "working" && (!allowed || allowed.has(row.plan)))
          .sort((a, b) => a.$.made.n - b.$.made.n || a.plan.localeCompare(b.plan));
        if (!matched.length) throw new Refusal("no-plan", undoSteps.refuses["no-plan"]);
        targets.push(...matched);
      }

      const orderedPlans = again ? targets : [...targets].reverse();
      let back = 0;
      const stayed: StayedEntry[] = [];

      for (const originalPlan of orderedPlans) {
        const steps = originalPlan.steps.slice();
        const originals = await originalActs(context, steps), links = await undoLinks(context, originals, speaker.signal);
        const recorded = new Set(originals.flatMap(({ act, do: changes }) => changes.length ? [act] : []));
        const indices = steps.map((_, index) => index);
        if (!again) indices.reverse();
        let mutated = false;

        for (const index of indices) {
          const stepNumber = index + 1;
          const step = steps[index]!;

          if (step.state === "unclear") {
            if (!again) stayed.push({ plan: originalPlan.plan, step: stepNumber, why: "unclear" });
            continue;
          }
          if (step.state !== "done" && step.state !== "taken-back") continue;

          if (step.operation === patchNote.id) {
            const wantsUndo = !again && step.state === "done";
            const wantsRedo = again && step.state === "taken-back";
            if (!wantsUndo && !wantsRedo) continue;

            const file = readNoteFile(step.input);
            const noteOut = readNoteOut(step.out);
            if (!file || !noteOut || !noteOut.back.length) {
              if (!again) stayed.push({ plan: originalPlan.plan, step: stepNumber, why: "here" });
              continue;
            }
            const nextRound = (noteOut.round ?? 0) + 1;
            const patchKey = noteKeyOf(originalPlan.plan, stepNumber, nextRound);
            try {
              const { out } = await speaker.call(
                patchNote,
                { file, edits: [...noteOut.back], since: noteOut.version, key: patchKey },
                { key: patchKey, signal: speaker.signal },
              );
              const nextOut: Json = change.fields.input.check({
                version: out.version,
                back: out.back,
                already: out.already,
                round: nextRound,
              }, "out");
              steps[index] = { ...step, state: again ? "done" : "taken-back", out: nextOut };
              mutated = true;
              back++;
            } catch (error) {
              stayed.push({ plan: originalPlan.plan, step: stepNumber, why: mapRefusal(error) });
            }
            continue;
          }

          const beyond = beyondRecords(step);
          if (!step.act || beyond && !recorded.has(step.act)) {
            if (!again && step.state === "done") {
              stayed.push({ plan: originalPlan.plan, step: stepNumber, why: beyond ?? "here" });
            }
            continue;
          }

          const tip = await lastOf(step.act, speaker, links);
          if (tip === "unclear") {
            stayed.push({ plan: originalPlan.plan, step: stepNumber, why: "unclear" });
            continue;
          }
          if (tip.state === (again ? "done" : "taken-back")) {
            if (step.state !== tip.state) {
              steps[index] = { ...step, state: tip.state };
              mutated = true;
            }
            continue;
          }

          try {
            const { out } = await speaker.call(
              undo,
              { act: tip.act },
              { key: keyOf(tip.act), signal: speaker.signal },
            );
            if (out.undone === 0) {
              stayed.push({ plan: originalPlan.plan, step: stepNumber, why: "changed" });
              continue;
            }
            back++;
            if (out.kept.length > 0) {
              stayed.push({ plan: originalPlan.plan, step: stepNumber, why: "changed" });
            }
            steps[index] = { ...step, state: again ? "done" : "taken-back" };
            mutated = true;
          } catch (error) {
            stayed.push({ plan: originalPlan.plan, step: stepNumber, why: mapRefusal(error) });
          }
        }

        if (mutated) {
          const fresh = book.get(originalPlan.plan) ?? originalPlan;
          await book.save(
            originalPlan.plan,
            {
              state: fresh.state,
              agent: fresh.agent,
              ...(typeof fresh.why === "string" ? { why: fresh.why } : {}),
              ...(typeof fresh.said === "string" ? { said: fresh.said } : {}),
              steps,
              session: fresh.session,
              until: fresh.until,
              on: fresh.on ?? null,
              chosen: fresh.chosen,
              asked: fresh.asked,
              question: fresh.question ?? null,
            },
            fresh.$.revision,
          );
        }
      }

      void context;
      return { back, stayed };
    },
  };
}
