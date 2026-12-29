import type { KindCode, KindRow, Value } from "../../contracts/board.ts";
import { registeredFiles, type FileRegister } from "../../contracts/document.ts";
import { reviews, reviewStates, type ReviewAction, type ReviewState } from "../../contracts/review.ts";
import type { Context, Look, Name, Stay } from "../../kernel/index.ts";
import { addDays, localDay } from "../../shared/day.ts";
import type { ReviewNow, Reviews } from "./read.ts";

const ORDER: readonly ReviewState[] = ["waiting", "revised", "changed", "sent-back", "approved", "withdrawn"];
const ACTION_NAMES: Readonly<Record<ReviewAction, Name>> = {
  submit: { zh: "提交审阅", en: "Submit for review" },
  update: { zh: "调整审阅", en: "Change review" },
  approve: { zh: "通过", en: "Approve" },
  "send-back": { zh: "要求修改", en: "Request changes" },
  revise: { zh: "标为已修改", en: "Mark revised" },
  reopen: { zh: "重新打开", en: "Reopen" },
  "give-back": { zh: "交还", en: "Give back" },
  withdraw: { zh: "撤回", en: "Withdraw" },
};

function markOf(state: ReviewState): KindRow["mark"] {
  if (state === "approved") return { state: "done", words: "none" };
  if (state === "withdrawn") return { state: "canceled", words: "none" };
  if (state === "sent-back") return { state: "waiting", words: "none" };
  return { state: "in-review", words: "none" };
}

function reviewRow(one: ReviewNow, look: Look, context: Context, cutoff: string): KindRow {
  const team = context.workspace.kind === "team";
  const sinceDay = one.since ? localDay(one.since) : null;
  const olderApproved = Boolean(one.state === "approved" && sinceDay !== null && sinceDay < cutoff);
  const canText = one.can.map(act => context.say(ACTION_NAMES[act])).join(context.say({ zh: "、", en: ", " })) || null;
  const turnNames = team ? one.turn.map(id => look.nameOf(id as never) || id) : [];
  const values: Record<string, Value | readonly Value[]> = {
    state: one.state,
    path: one.path,
    can: canText,
    due: one.due,
    since: sinceDay,
    waiting: one.waiting,
    olderApproved,
    ...(team ? { turn: turnNames, mine: one.turn.includes(look.by.person) } : {}),
  };
  const search = [one.path ?? "", one.reason, one.note].filter(Boolean).join(" ");
  return {
    key: one.review,
    title: one.title,
    revision: one.revision,
    mark: markOf(one.state),
    values,
    ...(search ? { search } : {}),
  };
}

export function reviewBoardCode(context: Context, reads: Reviews, currentRegister: () => FileRegister | undefined): KindCode {
  return {
    rows(look: Look, today: string): readonly KindRow[] {
      const cutoff = addDays(today, -30);
      return reads.known(look, currentRegister()).map(one => reviewRow(one, look, context, cutoff));
    },
    watch(stay: Stay, again: () => void) {
      const s1 = stay.live(reviews, {}, () => again());
      const s2 = stay.live(registeredFiles, {}, () => again());
      return () => { s1(); s2(); };
    },
    values(field: string) {
      if (field === "state") return ORDER.map(id => ({ value: id, label: context.say(reviewStates[id]) }));
      return [];
    },
  };
}
