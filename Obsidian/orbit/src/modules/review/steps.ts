import { act, type Seen, type Step } from "../../contracts/detail.ts";
import {
  approveReview, giveBackReview, openAsk, reopenReview, reviseReview, sendBackReview, withdrawReview, type ReviewAction, type ReviewCheckOutput, type ReviewKey,
} from "../../contracts/review.ts";
import type { AnyOperation } from "../../kernel/index.ts";
import { peopleOf, type Looker } from "./told.ts";

export type Offering = Pick<ReviewCheckOutput, "state" | "can" | "turn" | "enough" | "people"> & { readonly review: ReviewKey; readonly currentVersion: string | null; readonly hasRemarks?: boolean };
export interface Offered { readonly steps: readonly Step[]; /** The one that everybody waits for, if it is his. */ readonly next: string | undefined }

/** More than this many acts at once and nobody finds the one that matters. */
const IN_THE_OPEN = 2;

/** What the one who looks may do now, the most important first: the same acts in the same words above the note and in the dialog. */
export function offeredOf(now: Offering, item: Seen, looker: Looker, may: (by: AnyOperation) => boolean): Offered {
  const { review, state, can, currentVersion } = now, { me, solo } = looker, version = currentVersion ? { version: currentVersion } : {};
  const again = state === "changed" && (solo || now.people.some(one => one.person === me && one.is === "changed"));
  const settled = solo || now.enough === "every" ? [] : now.people.filter(one => one.is === "sent-back" && one.person !== me).map(one => one.person);
  const all: Partial<Record<ReviewAction, { readonly by: AnyOperation; readonly step: Omit<Step, "id" | "item"> }>> = {
    revise: { by: reviseReview, step: { icon: "file-check-2", name: { zh: "标为已修改", en: "Mark revised" }, after: { zh: "已标为修改完成", en: "Marked as revised" }, act: () => act(reviseReview, { review }, []) } },
    approve: { by: approveReview, step: {
      icon: "check", name: again ? { zh: "再次通过", en: "Approve again" } : { zh: "通过", en: "Approve" }, after: { zh: "已通过当前版本", en: "Approved this version" },
      ...settled.length > 0 && { says: [{ words: { zh: "通过后，{who}要求的修改就不用再处理。", en: "Once you approve, the changes requested by {who} are settled." }, with: { who: peopleOf(settled, looker) } }] },
      act: () => act(approveReview, { review, ...version }, []),
    } },
    "send-back": { by: sendBackReview, step: {
      icon: "pencil-line", name: { zh: "要求修改", en: "Request changes" }, after: { zh: "已要求修改", en: "Changes requested" },
      words: { name: { zh: "需要改什么？", en: "What should change?" }, ...!now.hasRemarks && { needed: true } }, act: ({ words }) => act(sendBackReview, { review, reason: words, ...version }, []),
    } },
    "give-back": { by: giveBackReview, step: {
      icon: "undo-2", name: { zh: "交还", en: "Give back" }, after: { zh: "已交还，发起人会收到通知", en: "Returned; the requester will be notified" },
      words: { name: { zh: "为什么不能审阅，或建议请谁", en: "Why you can’t, or whom to ask instead" } }, act: ({ words }) => act(giveBackReview, { review, ...words.trim() && { note: words.trim() } }, []),
    } },
    ...(!solo ? { update: { by: openAsk, step: { icon: "user-round-check", name: { zh: "调整审阅", en: "Change reviewers" }, after: { zh: "已打开审阅设置", en: "Opened review settings" }, act: () => act(openAsk, { review }, []) } } } : {}),
    reopen: { by: reopenReview, step: { icon: "rotate-ccw", name: { zh: "重新打开", en: "Reopen" }, after: { zh: "已重新打开审阅", en: "Review reopened" }, act: () => act(reopenReview, { review }, []) } },
    withdraw: { by: withdrawReview, step: {
      icon: "circle-slash", name: { zh: "撤回审阅", en: "Withdraw review" }, after: { zh: "已撤回审阅", en: "Review withdrawn" },
      words: { name: { zh: "不再需要审阅的原因", en: "Why this no longer needs review" } }, act: ({ words }) => act(withdrawReview, { review, ...words.trim() && { note: words.trim() } }, []),
    } },
  };
  const steps = (Object.entries(all) as [ReviewAction, NonNullable<typeof all[ReviewAction]>][]).filter(([id, { by }]) => can.includes(id) && may(by)).map(([id, { step }], at): Step => ({ id, item, ...step, ...(at >= IN_THE_OPEN || id === "withdraw") && { rare: true } }));
  const mine = solo || now.turn.includes(me), wanted = state === "sent-back" ? "revise" : state === "approved" ? "" : "approve";
  return { steps, next: mine && steps.some(step => step.id === wanted) ? wanted : undefined };
}
