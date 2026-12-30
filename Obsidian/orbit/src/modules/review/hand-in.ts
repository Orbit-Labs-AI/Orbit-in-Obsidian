import { decisionModule, decisions, type DecisionKey } from "../../contracts/decision.ts";
import { handIn, reviewModule, submitReview, type ReviewKey } from "../../contracts/review.ts";
import { taskModule, tasks, type TaskKey } from "../../contracts/task.ts";
import { digest, Refusal, type Context, type Implementation, type Key, type Operation } from "../../kernel/index.ts";
import type { Reviews } from "./read.ts";

type Ops = Implementation<typeof reviewModule>["operations"];

const cut = (text: string, most: number): string => text.length <= most ? text : text.slice(0, most - 1) + "…";
const hasReviewers = (value: object): value is { readonly reviewers: { people(ids: readonly string[]): string[] } } => {
  if (!("reviewers" in value)) return false;
  const candidate = value.reviewers;
  return typeof candidate === "object" && candidate !== null && "people" in candidate && typeof candidate.people === "function";
};

/** review.hand-in: one hand-in of finished work; each note goes through review.submit, the rest goes on, and message.create posts it once. */
export function handingIn(context: Context, reads: Reviews): Pick<Ops, "handIn"> {
  let messageCreate: Operation | undefined;
  const stopModules = context.modules(parts => {
    const part = parts.find(one => one.of.id === "message" && context.isOn(one.of));
    const candidate = part?.of.operations?.["createMessage"];
    messageCreate = candidate && candidate.does === "write" ? candidate : undefined;
  });
  context.defer(stopModules);
  const supportsPeople = Boolean(submitReview.input.fields && "people" in submitReview.input.fields);

  return {
    handIn: {
      async run(input, turn) {
        const summary = input.summary.trim(), notes = [...new Set(input.notes ?? [])];
        const taskKeys = [...new Set(input.tasks ?? [])], decisionKeys = [...new Set(input.decisions ?? [])];
        if (!summary || (!notes.length && !taskKeys.length && !decisionKeys.length)) throw new Refusal("empty", handIn.refuses!.empty!);
        const wanted = [...new Set(input.people ?? [])];
        const people = wanted.length && hasReviewers(reads) ? reads.reviewers.people(wanted) : wanted;

        const reviewKeys: ReviewKey[] = [], skipped: { note: string; why: string }[] = [];
        for (const path of notes) {
          const askInput: Record<string, unknown> = { path, note: summary };
          if (supportsPeople && people.length && !reads.solo) askInput["people"] = people;
          try {
            const { out } = await turn.call(submitReview, askInput as { path: string; note: string });
            if (!reviewKeys.includes(out.review)) reviewKeys.push(out.review);
          } catch (error) {
            const why = error instanceof Refusal ? context.say(error.says) : error instanceof Error ? error.message : String(error);
            skipped.push({ note: path, why: cut(why.trim() || "Refused", 2_000) });
          }
        }

        let messageKey: Key<"message"> | null = null;
        if (messageCreate) {
          const to = !reads.solo && people.length ? people.map(person => ({ to: "person" as const, person })) : [{ to: "person" as const, person: turn.by.person }];
          const sections = [input.text?.trim() ? summary + "\n\n" + input.text.trim() : summary];
          if (notes.length) {
            sections.push(context.say({ zh: "笔记：", en: "Notes:" }) + "\n" + notes.map(path => {
              const skippedOne = skipped.find(one => one.note === path);
              return skippedOne ? `- ${path} (${skippedOne.why})` : `- ${path}`;
            }).join("\n"));
          }
          if (taskKeys.length) {
            sections.push(context.say({ zh: "任务：", en: "Tasks:" }) + "\n" + taskKeys.map(key => {
              const title = context.isOn(taskModule) ? turn.get(tasks, key as TaskKey)?.title : undefined;
              return `- ${key}${title ? ` ${title}` : ""}`;
            }).join("\n"));
          }
          if (decisionKeys.length) {
            sections.push(context.say({ zh: "决策：", en: "Decisions:" }) + "\n" + decisionKeys.map(key => {
              const title = context.isOn(decisionModule) ? turn.get(decisions, key as DecisionKey)?.question : undefined;
              return `- ${key}${title ? ` ${title}` : ""}`;
            }).join("\n"));
          }
          const text = sections.filter(Boolean).join("\n\n");
          const sending = "review-hand-in:" + digest(JSON.stringify([
            turn.by.person, turn.by.agent?.id ?? null, summary, input.text ?? "", notes, taskKeys, decisionKeys, people, to.map(one => one.person),
          ]));
          const messageInput: Record<string, unknown> = { to, title: cut(summary, 120), text: cut(text, 20_000) };
          if (messageCreate.input.fields && "sending" in messageCreate.input.fields) messageInput["sending"] = sending;
          try {
            const { out } = await turn.call(messageCreate, messageInput, { key: sending });
            if (out && typeof out.message === "string") messageKey = out.message as Key<"message">;
          } catch {
            // message: null in the answer tells the agent that no board message was posted; submitted reviews stand.
            messageKey = null;
          }
        }
        return { submitted: reviewKeys, skipped, message: messageKey };
      },
    },
  };
}
