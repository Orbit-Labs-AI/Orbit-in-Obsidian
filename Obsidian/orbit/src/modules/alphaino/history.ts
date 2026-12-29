import { reasons, requests } from "../../contracts/agent.ts";
import { answerOf, chats, getChat, inChat, limits, memberChat, turns, type TurnKey } from "../../contracts/alphaino.ts";
import { answers } from "../../contracts/answer.ts";
import type { Reader } from "../../contracts/context.ts";
import type { Ask, RequestKey } from "../../contracts/mention.ts";
import { digest, Refusal, type Context, type Of } from "../../kernel/index.ts";

type Page = Of<typeof getChat.output>;

export async function forModel(page: Page, room: number, older: (before: TurnKey) => Promise<Page>) {
  const total = page.left + page.turns.length, exchanges: string[][] = [];
  let answer: Page["turns"][number] | undefined;
  pages: for (;;) {
    for (let i = page.turns.length - 1; i >= 0; i--) {
      const row = page.turns[i]!;
      if (row.after) {
        if (row.whole && !answer) answer = row;
        continue;
      }
      if (answer?.after === row.turn) {
        room -= row.words.length + answer.words.length;
        if (room < 0 || row.cut || answer.cut) break pages;
        exchanges.push([row.words, answer.words]);
      }
      answer = undefined;
    }
    if (!page.left || !page.turns.length || room <= 0) break;
    page = await older(page.turns[0]!.turn);
  }
  return { exchanges: exchanges.reverse(), earlier: total - exchanges.length * 2 };
}

export function turnIn({ about: [{ on }] }: Ask): TurnKey | undefined {
  return on.to === "item" && on.item.startsWith("turn:") ? on.item as TurnKey : undefined;
}

export async function history(context: Context, as: Reader, ask: Ask, turn: TurnKey) {
  const question = as.get(turns, turn);
  if (!question) return;
  const { chat, files } = question;
  const parent = chat && as.get(chats, chat), shared = !question.$.private;
  if (ask.asker !== context.me || ask.to.person !== context.me || ask.answer !== "reply" || question.after ||
    !chat || !parent || !inChat(question, parent) || shared && (!memberChat(parent) || parent.member !== context.me || context.workspace.kind !== "team" || ask.about.length !== 1) ||
    question.wordsDigest !== digest(ask.words) || question.words.length !== ask.words.length) throw new Refusal("changed", reasons.changed);
  const seen = [question], pages: Of<typeof getChat.input>[] = [];
  const page = async (before: TurnKey) => {
    const input = { chat, before, budget: limits.history };
    const { out } = await as.call(getChat, input);
    pages.push(input);
    for (const entry of out.turns) {
      const row = as.get(turns, entry.turn);
      if (!row || !inChat(row, parent)) throw new Refusal("changed", reasons.changed);
      seen.push(row);
    }
    return out;
  };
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
    ...await forModel(await page(turn), limits.history - ask.words.length - prefix.length, page), chat, turn, files, prefix, from, shared,
    current: () => pages.every(input => as.may(getChat, input).yes) && as.get(chats, chat)?.$.revision === parent.$.revision &&
      seen.every(one => as.get(turns, one.turn)?.$.revision === one.$.revision) &&
      (!from || as.get(answers, from)?.$.revision === kept?.$.revision && as.get(requests, from)?.on[0] === turn),
  };
}

export type History = NonNullable<Awaited<ReturnType<typeof history>>>;
