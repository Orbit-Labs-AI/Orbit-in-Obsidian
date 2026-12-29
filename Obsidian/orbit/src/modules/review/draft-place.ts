import { pagePrivacy, type FileRegister } from "../../contracts/document.ts";
import type { DraftKey, DraftPlaceCode } from "../../contracts/editor.ts";
import { checkReview, openReview, reviews, type ReviewKey } from "../../contracts/review.ts";
import { Refusal, type Context, type Day, type Name, type Stay } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { screens } from "../../ui/host.ts";
import { state, type State } from "../../ui/index.ts";
import type { Names } from "./names.ts";
import { canonicalFileKey, notePrivacy, noteTitle } from "./state.ts";
import { offeredOf } from "./steps.ts";

export interface PendingReviewBox {
  readonly review: ReviewKey;
  readonly step: string;
  readonly serial: number;
}

export interface ReviewDraftOpener {
  readonly pending: State<PendingReviewBox | null>;
  request(review: ReviewKey, step: string): number;
  take(serial: number): PendingReviewBox | null;
  clear(serial: number): void;
}

export function createReviewDraftOpener(): ReviewDraftOpener {
  let next = 0;
  const pending = state<PendingReviewBox | null>(null);
  return {
    pending,
    request(review, step) {
      const serial = ++next;
      pending.value = { review, step, serial };
      return serial;
    },
    take(serial) {
      const current = pending.peek();
      if (!current || current.serial !== serial) return null;
      pending.value = null;
      return current;
    },
    clear(serial) {
      if (pending.peek()?.serial === serial) pending.value = null;
    },
  };
}

const STEP_NAMES: Readonly<Record<string, Name>> = {
  "send-back": { zh: "要求修改", en: "Request changes" },
  "give-back": { zh: "交还", en: "Give back" },
  withdraw: { zh: "撤回审阅", en: "Withdraw the review" },
};

const REVIEW_FALLBACK: Name = { zh: "审阅", en: "Review" };

export function reviewDraftPlace(
  context: Context,
  names: Names,
  register: () => FileRegister | undefined,
  opener: ReviewDraftOpener,
): DraftPlaceCode {
  let liveStay: Stay | undefined;
  const speaker = () => (liveStay ??= context.has(screens) ? context.use(screens).stay(context.signal) : undefined) ?? context.own;
  context.defer(() => { liveStay = undefined; });

  const parse = (parts: DraftKey) => {
    if (parts.length < 5 || parts[0] !== "review") return null;
    const [, person, workspace, item, step] = parts;
    if (!person || !workspace || !item || !step) return null;
    if (person !== context.me || workspace !== context.workspace.name) return null;
    return { item: item as ReviewKey, step };
  };

  return {
    name(parts) {
      const parsed = parse(parts);
      if (!parsed) return REVIEW_FALLBACK;
      const stepLabel = STEP_NAMES[parsed.step] ?? REVIEW_FALLBACK;
      const row = context.get(reviews, parsed.item);
      const reg = register();
      const file = row?.file ? canonicalFileKey(reg, row.file, context) : null;
      const about = file ? reg?.about(file, context) : undefined;
      if (!about || about.is !== "here" || !about.path || notePrivacy(about.path, context, reg) !== "shared") {
        return stepLabel;
      }
      const title = noteTitle(about.path, parsed.item);
      return { zh: `${stepLabel.zh} · ${title}`, en: `${stepLabel.en} in ${title}` };
    },
    async open(parts) {
      const parsed = parse(parts);
      if (!parsed) return false;
      let serial = 0;
      const run = speaker();
      try {
        const { out } = await run.call(checkReview, { review: parsed.item });
        if (!out.exists || !out.review || !out.revision || !out.state || out.state === "withdrawn") return false;
        const reg = register();
        if (out.fileState !== "here" || !out.path || (reg ? notePrivacy(out.path, context, reg) : pagePrivacy(context.workspace, out.path)) !== "shared") return false;
        const looker = {
          me: context.me,
          solo: context.workspace.kind === "solo",
          today: localDay(context.now()) as Day,
          nameOf: (person: string) => names.of(person),
          agentOf: (person: string, agent: string | null) => names.of(person, agent),
        };
        const { steps } = offeredOf(
          { ...out, review: out.review },
          { key: out.review, title: out.title, revision: out.revision },
          looker,
          by => run.may(by).yes,
        );
        if (!steps.some(one => one.id === parsed.step && one.words)) return false;
        serial = opener.request(out.review, parsed.step);
        await run.call(openReview, { path: out.path });
        return true;
      } catch (error) {
        if (serial) opener.clear(serial);
        if (error instanceof Refusal) return false;
        throw error;
      }
    },
  };
}
