import { reasons, requests } from "../../contracts/agent.ts";
import { answerOf, chats, getChat, limits, turns, type TurnKey } from "../../contracts/alphaino.ts";
import { answers } from "../../contracts/answer.ts";
import type { Reader } from "../../contracts/context.ts";
import type { Ask, RequestKey } from "../../contracts/mention.ts";
import { digest, Refusal, type Context, type Of } from "../../kernel/index.ts";

type Page = Of<typeof getChat.output>;

export function forModel(page: Page, room: number) {
  const answers = new Map<TurnKey, string>(), exchanges: string[][] = [];
  for (const row of page.turns) if (row.after && row.whole && !row.cut) answers.set(row.after, row.words);
  for (let i = page.turns.length - 1; i >= 0; i--) {
    const question = page.turns[i]!, answer = answers.get(question.turn);
    if (question.after || !answer || question.cut) continue;
    room -= question.words.length + answer.length;
    if (room < 0) break;
    exchanges.push([question.words, answer]);
  }
  return { exchanges: exchanges.reverse(), earlier: page.left + page.turns.length - exchanges.length * 2 };
}

export function turnIn({ about: [{ on }] }: Ask): TurnKey | undefined {
  return on.to === "item" && on.item.startsWith("turn:") ? on.item as TurnKey : undefined;
}

export async function history(context: Context, as: Reader, ask: Ask, turn: TurnKey) {
  const question = as.get(turns, turn);
  if (!question) return;
  const { chat, files } = question;
  if (ask.asker !== context.me || ask.to.person !== context.me || ask.answer !== "reply" || !question.$.private || question.after ||
    !chat || question.wordsDigest !== digest(ask.words) || question.words.length !== ask.words.length) throw new Refusal("changed", reasons.changed);
  const input = { chat, before: turn, budget: limits.history };
  const { out } = await as.call(getChat, input);
  const seen = [turn, ...out.turns.map(one => one.turn)].map(key => as.get(turns, key));
  const resumes = ask.about.flatMap(({ on }) => on.to === "item" && on.item.startsWith("request:") ? [on.item as RequestKey] : []);
  const from = resumes[0], kept = from && as.get(answers, from);
  let prefix = "";
  if (from) {
    if (resumes.length !== 1 || !kept || kept.whole || as.get(requests, from)?.on[0] !== turn) throw new Refusal("changed", reasons.changed);
    if (kept.state === "kept") prefix = kept.text;
    if (kept.state === "placed") {
      const row = as.get(turns, answerOf(from));
      if (!row || row.after !== turn || row.chat !== chat || row.whole || row.request !== from) throw new Refusal("changed", reasons.changed);
      seen.push(row);
      prefix = (await context.text(turns, row.turn, "words")).text;
    }
    if (!prefix) throw new Refusal("changed", reasons.changed);
  }
  return {
    ...forModel(out, limits.history - ask.words.length - prefix.length), turn, files, prefix, from,
    current: () => as.may(getChat, input).yes && !!as.get(chats, chat)?.$.private &&
      seen.every(one => one && one.$.private && as.get(turns, one.turn)?.$.revision === one.$.revision) &&
      (!from || as.get(answers, from)?.$.revision === kept?.$.revision && as.get(requests, from)?.on[0] === turn),
  };
}

export type History = NonNullable<Awaited<ReturnType<typeof history>>>;
