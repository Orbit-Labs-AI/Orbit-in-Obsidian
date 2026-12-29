import {
  checkReview, reviewStates, reviews, type ReviewCheckOutput, type ReviewKey, type ReviewRequest,
} from "../../contracts/review.ts";
import { comments, threads } from "../../contracts/comment.ts";
import type { ItemCode, Line, Mark, Row, Seen } from "../../contracts/detail.ts";
import type { Context, Day, Name, Stay } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { fill } from "../../ui/index.ts";
import { follow } from "./follow.ts";
import type { Names } from "./names.ts";
import { partsOf } from "./parts.ts";
import type { Reviews } from "./read.ts";
import { noteTitle, reviewsOf } from "./state.ts";
import { offeredOf } from "./steps.ts";
import { peopleOf, toldOf, type Looker } from "./told.ts";

export const lookerOf = (context: Context, stay: Stay, names: Names): Looker => ({ me: stay.me, solo: stay.workspace.kind === "solo", today: localDay(context.now()) as Day, nameOf: person => names.of(person), agentOf: (person, agent) => names.of(person, agent) });

export const stateMarkOf = (state: keyof typeof reviewStates): Mark =>
  state === "approved" ? "done" : state === "withdrawn" ? "canceled" : state === "sent-back" ? "waiting" : "in-review";

const fates: Partial<Record<ReviewCheckOutput["fileState"], Name>> = {
  deleted: { zh: "这篇笔记已删除，原审阅结论不再有效。", en: "This note was deleted; its earlier approval no longer applies." },
  "on-its-way": { zh: "这篇笔记正在同步中。", en: "This note is still syncing." },
};
/** The other answer of the same person, given on a device that didn't know of the one that holds. */
const otherOf = ({ kind, reason }: ReviewCheckOutput["others"][number]): Line => ({
  tone: "warn",
  words: kind === "approve"
    ? reason ? { zh: "另一台设备同时通过了另一版（{reason}），当前以较新版本为准。", en: "Another device also approved concurrently ({reason}); the newer version holds." } : { zh: "另一台设备同时通过了另一版，当前以较新版本为准。", en: "Another device also approved concurrently; the newer version holds." }
    : reason ? { zh: "另一台设备同时对另一版要求修改（{reason}），当前以较新版本为准。", en: "Another device also requested changes concurrently ({reason}); the newer version holds." } : { zh: "另一台设备同时对另一版要求修改，当前以较新版本为准。", en: "Another device also requested changes concurrently; the newer version holds." },
  ...reason && { with: { reason } },
});

const kinds = {
  submit: { zh: "提交审阅", en: "Submitted" }, revise: { zh: "已修改", en: "Revised" }, reopen: { zh: "重新打开", en: "Reopened" }, withdraw: { zh: "撤回", en: "Withdrawn" }, "give-back": { zh: "交还", en: "Given back" },
  approve: { zh: "通过", en: "Approved" }, "send-back": { zh: "要求修改", en: "Changes requested" },
} as const satisfies Record<ReviewRequest["kind"] | "approve" | "send-back", Name>;

export function page(context: Context, reads: Reviews, names: Names): ItemCode {
  return {
    watch(item, stay, show) {
      const key = item as ReviewKey;
      let turn = 0, path: string | null = null;
      const tell = async () => {
        const at = ++turn, { out } = await stay.call(checkReview, { review: key });
        if (at !== turn || stay.signal.aborted) return;
        path = out.path;
        if (!out.exists || !out.review || !out.state || !out.revision) { show({ fate: stay.fate(reviews, key) === "on-its-way" ? "on-its-way" : "unknown" }); return; }
        const title = noteTitle(out.path, out.review), seen: Seen = { key, title, revision: out.revision }, looker = lookerOf(context, stay, names), fate = fates[out.fileState], told = toldOf(out, looker, { reason: false }), [zh, en] = told ? fill([told.words.zh, told.words.en], told.with) : [reviewStates[out.state].zh, reviewStates[out.state].en];
        const register = await reads.register();
        if (at !== turn || stay.signal.aborted) return;
        const hasRemarks = !!out.file && !!out.round && out.can.includes("send-back") && reads.remarks(stay, register, out.file, out.round).some(one => one.writers.has(stay.me));
        const { steps, next } = offeredOf({ ...out, review: out.review, hasRemarks }, seen, looker, by => stay.may(by).yes);
        show({
          fate: "here", item: seen, state: { words: { zh: zh.trim().replace(/。$/, ""), en: en.trim().replace(/[.]$/, "") }, mark: stateMarkOf(out.state), whole: true }, path: [], steps, ...next && { next }, open: stay.get(reviews, key)?.$.open ?? [],
          values: { title, path: out.path ?? "", round: out.round ?? 1 },
          /* What was asked while it waits, what should change once somebody has said it: one text at a time. */
          texts: { note: { text: out.state === "waiting" || out.state === "revised" ? out.note : "", revision: out.revision }, reason: { text: out.state === "sent-back" ? out.reason : "", revision: out.revision } },
          lines: [...fate ? [{ tone: "warn" as const, words: fate }] : [], ...out.others.map(otherOf)],
          mayNot: ["title", "path", "round", "note", "reason"],
        });
      };
      const stop = follow(stay, news => { if (news && path && !reads.versions.affected(path, news)) return; void tell().catch(() => { if (!stay.signal.aborted) show({ fate: "unknown" }); }); }, [threads, comments]);
      return () => { turn++; stop(); };
    },
    parts: {
      ...partsOf(context, reads, names),
      history: {
        rows: (item, stay, show) => follow(stay, async () => {
          const register = await reads.register(), file = stay.get(reviews, item as ReviewKey)?.file, records = file ? reviewsOf(stay, register, file) : [];
          if (stay.signal.aborted) return;
          if (!records.length) { show([]); return; }
          const { held } = reads.standing(stay, records, null), looker = lookerOf(context, stay, names);
          const row = (id: string, { kind, round, at, by }: { readonly kind: keyof typeof kinds; readonly round: number; readonly at: string; readonly by: string }, said: string, agent: string | null, mark: Mark): { readonly at: string; readonly row: Row } => {
            const label = stay.say({ zh: `第 ${round} 轮 · ${kinds[kind].zh}`, en: `Round ${round} · ${kinds[kind].en}` }), day = localDay(Date.parse(at)) as Day;
            const who: Name | null = agent ? names.of(by, agent) : looker.solo ? null : peopleOf([by], looker);
            return { at, row: { key: id, title: said ? `${label} — ${said}` : label, mark, under: who ? { words: { zh: "{who}，{day}", en: "{who}, {day}" }, with: { who, day: { day } } } : { words: { zh: "{day}", en: "{day}" }, with: { day: { day } } } } };
          };
          show([
            ...held.requests.map(one => row(`req:${one.id}`, one, one.note, one.agent, "in-review")),
            ...held.decisions.map(one => row(`dec:${one.id}`, one, one.reason, null, one.kind === "approve" ? "done" : "waiting")),
          ].sort((a, b) => b.at.localeCompare(a.at)).map(one => one.row));
        }),
      },
    },
    choices: () => [],
    nameOf: (_, value, stay) => stay.say(names.of(String(value))),
  };
}
