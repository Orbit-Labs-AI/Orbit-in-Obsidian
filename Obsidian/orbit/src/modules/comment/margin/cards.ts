import type { Comment, ThreadKey } from "../../../contracts/comment.ts";
import { asWritten, fill, h, ProofMark, type Child, type MarginCard, type Words } from "../../../ui/index.ts";
import { atClock } from "../../../ui/parts/time/said.ts";
import type { WindowInput } from "../discussion.ts";
import type { TalkOf } from "../side/list.ts";
import { words as shared } from "../window/words.ts";

export const NEW = "new";

const words = {
  card: ["{who}：{text}", "{who}: {text}"],
  draft: ["新评论", "New comment"],
  liked: ["已赞同", "Liked"],
  disliked: ["已不赞同", "Disliked"],
  likeOne: ["赞同 1", "1 like"],
  likes: ["赞同 {n}", "{n} likes"],
  dislikeOne: ["不赞同 1", "1 dislike"],
  dislikes: ["不赞同 {n}", "{n} dislikes"],
  replyAt: ["1 条回复 · {at}", "1 reply, {at}"],
  repliesAt: ["{n} 条回复 · {at}", "{n} replies, {at}"],
} as const satisfies Record<string, Words>;

export interface ReactionTotals {
  readonly like: number;
  readonly dislike: number;
  readonly mine: "like" | "dislike" | null;
}

export function reactionsByThread(
  rows: readonly Comment[],
  me: string,
  proven?: (row: Comment, person: string) => boolean,
): ReadonlyMap<ThreadKey, ReactionTotals> {
  const counts = new Map<ThreadKey, { like: number; dislike: number; mine: "like" | "dislike" | null }>();
  for (const row of rows) {
    if (!row.thread) continue;
    let entry = counts.get(row.thread);
    for (const [person, reaction] of Object.entries(row.reactions)) {
      if (reaction !== "like" && reaction !== "dislike") continue;
      if (proven && !proven(row, person)) continue;
      if (!entry) { entry = { like: 0, dislike: 0, mine: null }; counts.set(row.thread, entry); }
      if (reaction === "like") entry.like += 1; else entry.dislike += 1;
      if (person === me) entry.mine = reaction;
    }
  }
  return counts;
}

export function reactionFacts(totals: ReactionTotals | undefined, solo: boolean): readonly Words[] {
  if (!totals) return [];
  if (solo) return totals.mine === "like" ? [words.liked] : totals.mine === "dislike" ? [words.disliked] : [];
  return [
    ...totals.like ? [totals.like === 1 ? words.likeOne : fill(words.likes, { n: totals.like })] : [],
    ...totals.dislike ? [totals.dislike === 1 ? words.dislikeOne : fill(words.dislikes, { n: totals.dislike })] : [],
  ];
}

export function cardOf(
  talk: TalkOf,
  at: number | null,
  reactions: ReactionTotals | undefined,
  options: {
    readonly solo: boolean;
    alone(by: { readonly person: string | null; readonly agent: string | null }): boolean;
    draw(input: WindowInput): Child;
    now: number;
  },
): MarginCard {
  const { row, first, count, last, state: says } = talk;
  const by = row.first?.by;
  const who = by && !options.alone(by) ? by.name : null;
  const when = count > 1 && last.at ? atClock(last.at, options.now) : null;
  const reply: Words | null = count <= 1 ? null
    : when ? fill(count === 2 ? words.replyAt : words.repliesAt, { n: count - 1, at: when })
    : count === 2 ? shared.oneReply : fill(shared.replies, { n: count - 1 });
  const facts: Words[] = [
    ...reply ? [reply] : [],
    ...reactionFacts(reactions, options.solo),
    ...says ? [says] : [],
  ];
  const mark = who && talk.proof ? h(ProofMark, { key: "proof", proof: talk.proof, mode: "icon" }) : undefined;
  return {
    id: talk.thread,
    at,
    mark: {
      text: String(count),
      name: who ? fill(words.card, { who, text: first }) : asWritten(first),
      ...row.state === "resolved-unseen" && { tone: "warn" },
    },
    brief: { by: who, mark, at: row.first?.at ?? undefined, text: first, facts },
    draw: () => options.draw({ on: row.on, thread: talk.thread }),
  };
}

export function draftCard(at: number | null, input: WindowInput, draw: (input: WindowInput) => Child): MarginCard {
  return {
    id: NEW,
    at,
    mark: { text: "+", name: words.draft },
    brief: { text: "" },
    draw: () => draw(input),
  };
}
