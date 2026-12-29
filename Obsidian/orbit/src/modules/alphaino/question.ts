import type { answerLength } from "../../contracts/alphaino.ts";
import type { ContextPacket } from "../../contracts/context.ts";
import type { WorkerModelSend } from "../../contracts/door.ts";
import type { Ask } from "../../contracts/mention.ts";
import { digest, type Of } from "../../kernel/index.ts";
import { questionFor as asked } from "../../shared/agent/question.ts";

const lengths: Readonly<Record<Of<typeof answerLength.type>, readonly string[]>> = {
  "as-needed": [], short: ["Keep the answer short, unless the question asks for more."], thorough: ["Answer in detail, unless the question asks for less."],
};
export interface Manner { readonly length: keyof typeof lengths; readonly instructions: string }

export const questionFor = (ask: Pick<Ask, "answer">, packet: ContextPacket, { length, instructions }: Manner): string => asked(ask, packet, {
  who: "You are AlphainO, the agent that lives in Orbit, inside the person's own notes.", digest,
  manner: [...lengths[length], ...instructions.trim() ? [`The person has written down how you should always answer:\n${instructions.trim()}`] : []],
});

const utf8 = new TextEncoder();
/** The worker knows the question only by a name. Its words take the place of that name in the request that is about to leave. */
export function withQuestion(event: WorkerModelSend, name: string, text: string): WorkerModelSend {
  let places = 0;
  const body = JSON.stringify(JSON.parse(event.body, (_, value: unknown) => value === name ? (places++, text) : value));
  if (places !== 1) throw new Error(`The request has ${places} places for the question`);
  return { ...event, body, bytes: utf8.encode(body).byteLength };
}
