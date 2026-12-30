import type { ContextPacket } from "../../contracts/context.ts";
import type { WorkerModelSend } from "../../contracts/door.ts";
import type { Ask } from "../../contracts/mention.ts";
import type { History } from "./history.ts";
import type { Attached } from "./pictures.ts";
import type { answerLength } from "../../contracts/alphaino.ts";
import { digest, type Of } from "../../kernel/index.ts";

import { questionFor as asked, type Reading as Read } from "../../shared/agent/question.ts";

export interface Reading extends Read { readonly chat?: History | undefined }

const lengths: Readonly<Record<Of<typeof answerLength.type>, readonly string[]>> = {
  "as-needed": [], short: ["Keep the answer short, unless the question asks for more."], thorough: ["Answer in detail, unless the question asks for less."],
};
export interface Manner { readonly length: keyof typeof lengths; readonly instructions: string; readonly propose?: boolean }

export function questionFor(ask: Pick<Ask, "answer">, packet: ContextPacket, { length, instructions, propose }: Manner, chat?: History, hasTools = false): string {
  const manner = [...lengths[length], ...instructions.trim() ? [`The person has written down how you should always answer:\n${instructions.trim()}`] : []];
  if (propose && chat && !chat.shared) manner.push("To propose asking a colleague’s agent, put one standalone line in your answer: @{owner@agent} followed by the exact question. Use known names. Omit private details. Only the person can review and send it as a message; never say it has been sent.");
  return asked(ask, packet, { who: "You are AlphainO, the agent that lives in Orbit, inside the person's own notes.", digest, manner, citations: true, ...(hasTools && { tools: true }) }, chat);
}

const utf8 = new TextEncoder();
/** The worker knows the question only by a name. Its words take the place of that name in the request that is about to leave. */
export function withQuestion(event: WorkerModelSend, name: string, text: string, pictures: readonly Attached[] = []): WorkerModelSend {
  let places = 0;
  const used = new Set<string>();
  const body = JSON.stringify(JSON.parse(event.body, (key, value: unknown) => {
    if (value === name) { places++; return text; }
    if (key !== "data" && key !== "image_url") return value;
    for (const one of pictures) {
      const prefix = key === "data" ? "" : `data:${one.mimeType};base64,`;
      if (value !== prefix + one.name) continue;
      if (used.has(one.name)) throw new Error("Repeated picture");
      used.add(one.name);
      return prefix + one.data;
    }
    return value;
  }));
  if (used.size !== pictures.length) throw new Error("Missing picture");
  if (places !== 1) throw new Error(`The request has ${places} places for the question`);
  return { ...event, body, bytes: utf8.encode(body).byteLength };
}
