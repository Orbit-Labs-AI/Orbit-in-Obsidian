import { openThread, threads, comments } from "../../contracts/comment.ts";
import { openItem, sends, type Mark, type PartCode, type Row } from "../../contracts/detail.ts";
import { listVersions } from "../../contracts/history.ts";
import {
  listSteps, reviews, stepKinds, type ReviewKey, type ReviewRequest, type ReviewStep, type StepKind,
} from "../../contracts/review.ts";
import type { Context, Day, Draw, Name, Stay } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { h, mount, state, Timeline, type TimelineMark, type TimelineMissing, type TimelineStep, type Words } from "../../ui/index.ts";
import { follow } from "./follow.ts";
import type { Names } from "./names.ts";
import type { Reviews } from "./read.ts";
import { canonicalFileKey, reviewsOf } from "./state.ts";
import { remarksOn } from "./threads.ts";
import { lookerOf, peopleOf } from "./told.ts";

const WORDS = {
  timeline: ["审阅时间线", "Review timeline"],
  empty: ["还没有记录", "No steps yet"],
  historySource: ["历史版本", "Note history"],
  historyUnavailable: ["这台设备上未能读取版本历史", "Version history is unavailable on this device"],
  system: ["笔记", "Note"],
} as const satisfies Record<string, Words>;

const REQUEST_TO_STEP: Readonly<Record<ReviewRequest["kind"], StepKind>> = {
  submit: "ask",
  revise: "revise",
  reopen: "reopen",
  withdraw: "withdraw",
  "give-back": "give-back",
};

const ROW_KINDS = {
  submit: { zh: "提交审阅", en: "Submitted" },
  revise: { zh: "已修改", en: "Revised" },
  reopen: { zh: "重新打开", en: "Reopened" },
  withdraw: { zh: "撤回", en: "Withdrawn" },
  "give-back": { zh: "交还", en: "Given back" },
  approve: { zh: "通过", en: "Approved" },
  "send-back": { zh: "要求修改", en: "Changes requested" },
} as const satisfies Record<ReviewRequest["kind"] | "approve" | "send-back", Name>;

export interface BuiltTimeline {
  readonly steps: readonly ReviewStep[];
  readonly more: boolean;
  readonly missing: readonly TimelineMissing[];
}

function pairOf(name: Name): Words {
  return [name.zh, name.en];
}

function sortNewestFirst(a: ReviewStep, b: ReviewStep): number {
  const timeCmp = (b.at ?? "").localeCompare(a.at ?? "");
  if (timeCmp !== 0) return timeCmp;
  return b.id.localeCompare(a.id);
}

function roundForTime(at: string | null, starts: readonly { readonly round: number; readonly at: string }[]): number {
  if (!at || !starts.length) return 0;
  let found = 0;
  for (const start of starts) {
    if (start.at <= at) found = start.round;
  }
  return found;
}

export async function collectTimelineSteps(
  context: Context,
  reads: Reviews,
  stay: Stay,
  reviewKey: ReviewKey,
  before?: string,
  limit = 100,
): Promise<BuiltTimeline> {
  if (stay.may(listSteps, { review: reviewKey }).yes) {
    try {
      const { out } = await stay.call(listSteps, { review: reviewKey, limit, ...(before ? { before } : {}) });
      return { steps: out.steps, more: out.more, missing: out.missing };
    } catch {
      // Fall through to direct collection assembly when review.list-steps handler is not mounted.
    }
  }

  const register = await reads.register();
  const row = stay.get(reviews, reviewKey);
  if (!row?.file) return { steps: [], more: false, missing: [] };
  const file = canonicalFileKey(register, row.file, stay);
  const records = reviewsOf(stay, register, file);
  if (!records.length) return { steps: [], more: false, missing: [] };

  const { held, evaluation } = reads.standing(stay, records, null);
  const solo = stay.workspace.kind === "solo";
  const me = stay.me;
  const currentRound = evaluation.round;
  const starts = held.requests
    .filter(one => one.kind !== "give-back")
    .map(one => ({ round: one.round, at: one.at }))
    .toSorted((a, b) => a.at.localeCompare(b.at));

  const seenIds = new Set<string>();
  const steps: ReviewStep[] = [];
  const missing: TimelineMissing[] = [];

  const push = (step: ReviewStep) => {
    if (seenIds.has(step.id)) return;
    if (solo && step.person && step.person !== me) return;
    seenIds.add(step.id);
    steps.push(step);
  };

  for (const req of held.requests) {
    push({
      id: `req:${req.id}`,
      kind: REQUEST_TO_STEP[req.kind],
      at: req.at,
      person: req.by,
      agent: req.agent,
      round: req.round,
      words: req.note,
      version: req.version || null,
      opens: null,
      counts: req.round === currentRound,
    });
  }

  for (const dec of held.decisions) {
    const active = dec.round === currentRound && (!evaluation.holding || evaluation.holding.id === dec.id || evaluation.people.some(one => one.decision?.id === dec.id));
    push({
      id: `dec:${dec.id}`,
      kind: dec.kind,
      at: dec.at,
      person: dec.by,
      agent: null,
      round: dec.round,
      words: dec.reason,
      version: dec.version || null,
      opens: null,
      counts: active,
    });
  }

  const remarks = remarksOn(stay, register, file, "", { workspace: context.workspace.kind, identity: reads.identity });
  for (const remark of remarks) {
    push({
      id: `cmt:${remark.thread}:${remark.at}`,
      kind: "comment",
      at: remark.at,
      person: remark.person,
      agent: remark.agent,
      round: roundForTime(remark.at, starts),
      words: remark.text,
      version: null,
      opens: remark.thread,
      counts: true,
    });
  }

  const about = register?.about(file, stay);
  const path = about && about.is !== "unknown" ? about.path : null;
  if (path && stay.may(listVersions, { path }).yes) {
    try {
      const { out } = await stay.call(listVersions, { path, most: 200 });
      for (const ver of out.versions) {
        const at = ver.at || null;
        const dup = steps.some(one => one.version && ver.id && one.version === ver.id && one.at === at);
        if (dup) continue;
        push({
          id: `ver:${ver.source}:${ver.id}`,
          kind: "version",
          at,
          person: ver.by?.name ?? null,
          agent: null,
          round: roundForTime(at, starts),
          words: ver.message ?? "",
          version: ver.id,
          opens: reviewKey,
          counts: true,
        });
      }
      for (const src of out.sources ?? []) {
        if (src.state === "unreadable" || src.state === "partial") {
          missing.push({ source: src.source, why: stay.say(src.says ?? { zh: WORDS.historyUnavailable[0], en: WORDS.historyUnavailable[1] }) });
        }
      }
    } catch {
      missing.push({ source: stay.say({ zh: WORDS.historySource[0], en: WORDS.historySource[1] }), why: stay.say({ zh: WORDS.historyUnavailable[0], en: WORDS.historyUnavailable[1] }) });
    }
  }

  const ordered = steps.toSorted(sortNewestFirst);
  const startIdx = before ? ordered.findIndex(one => one.id === before) + 1 : 0;
  const page = ordered.slice(Math.max(0, startIdx), Math.max(0, startIdx) + limit);
  return {
    steps: page,
    more: Math.max(0, startIdx) + limit < ordered.length,
    missing,
  };
}

export function toTimelineSteps(
  steps: readonly ReviewStep[],
  reviewKey: ReviewKey,
  stay: Stay,
  names: Names,
  onOpenComment: (threadKey: string, event: Event) => Promise<void>,
  onOpenChanges: (event: Event) => Promise<void>,
): readonly TimelineStep[] {
  const solo = stay.workspace.kind === "solo";
  return steps.map((step): TimelineStep => {
    const actor = step.agent
      ? `agent:${step.person ?? ""}:${step.agent}`
      : step.person ?? "system";
    const unknownPerson = step.kind === "comment" || step.kind === "reply" || step.kind === "file";
    const actorKind: TimelineStep["actorKind"] = step.agent
      ? "agent"
      : step.person === stay.me
        ? "me"
        : step.person || unknownPerson
          ? "person"
          : "system";
    const actorName = step.agent
      ? stay.say(names.of(step.person ?? stay.me, step.agent))
      : step.person || unknownPerson
        ? stay.say(names.of(step.person))
        : stay.say({ zh: WORDS.system[0], en: WORDS.system[1] });

    const isComment = (step.kind === "comment" || step.kind === "reply") && Boolean(step.opens);
    const isVersion = step.kind === "version" || Boolean(step.version && step.kind !== "ask" && step.kind !== "withdraw");

    return {
      id: step.id,
      actor,
      actorName,
      actorKind,
      mark: step.kind as TimelineMark,
      kindLabel: pairOf(stepKinds[step.kind]),
      ...(step.words ? { words: step.words } : {}),
      at: step.at,
      round: step.round,
      counts: step.counts,
      ...(isComment
        ? { onOpen: async ({ event }) => { await onOpenComment(step.opens!, event); } }
        : isVersion
          ? { onOpen: async ({ event }) => { await onOpenChanges(event); } }
          : {}),
    };
  });
}

export function timelinePart(context: Context, reads: Reviews, names: Names): PartCode {
  const draw: Draw = (screen, stay) => {
    mount(screen, stay, ({ life }) => {
      const { item } = screen.input as { readonly item: ReviewKey };
      const send = sends(stay, screen.pressed);
      const data = state<BuiltTimeline>({ steps: [], more: false, missing: [] });
      let seq = 0;

      const refresh = async () => {
        const at = ++seq;
        const next = await collectTimelineSteps(context, reads, stay, item);
        if (at !== seq || life.ended || stay.signal.aborted) return;
        data.value = next;
      };

      const loadMore = async () => {
        const last = data.peek().steps.at(-1)?.id;
        if (!last) return;
        const next = await collectTimelineSteps(context, reads, stay, item, last);
        if (life.ended || stay.signal.aborted) return;
        const existing = new Set(data.peek().steps.map(one => one.id));
        const merged = [...data.peek().steps, ...next.steps.filter(one => !existing.has(one.id))];
        data.value = { steps: merged, more: next.more, missing: [...data.peek().missing, ...next.missing] };
      };

      life.own(follow(stay, () => { void refresh(); }));
      life.own(stay.live(threads, {}, () => { void refresh(); }));
      life.own(stay.live(comments, {}, () => { void refresh(); }));
      void refresh();

      return () => {
        const current = data.value;
        const mapped = toTimelineSteps(
          current.steps,
          item,
          stay,
          names,
          async (threadKey, event) => {
            await send({ by: openThread, input: { thread: threadKey as Parameters<typeof openThread.input.check>[0] extends { thread: infer T } ? T : never } }, event);
            screen.close();
          },
          async event => {
            await send({ by: openItem, input: { item, at: "changes" } }, event);
          },
        );
        return h(Timeline, {
          label: WORDS.timeline,
          steps: mapped,
          empty: WORDS.empty,
          missing: current.missing,
          more: current.more,
          onMore: loadMore,
        });
      };
    });
  };

  const rows: NonNullable<PartCode["rows"]> = (item, stay, show) => follow(stay, async () => {
    const register = await reads.register(), file = stay.get(reviews, item as ReviewKey)?.file, records = file ? reviewsOf(stay, register, file) : [];
    if (stay.signal.aborted) return;
    if (!records.length) { show([]); return; }
    const { held } = reads.standing(stay, records, null), looker = lookerOf(context, stay, names);
    const row = (id: string, { kind, round, at, by }: { readonly kind: keyof typeof ROW_KINDS; readonly round: number; readonly at: string; readonly by: string }, said: string, agent: string | null, mark: Mark): { readonly at: string; readonly row: Row } => {
      const label = stay.say({ zh: `第 ${round} 轮 · ${ROW_KINDS[kind].zh}`, en: `Round ${round} · ${ROW_KINDS[kind].en}` }), day = localDay(Date.parse(at)) as Day;
      const who: Name | null = agent ? names.of(by, agent) : looker.solo || !by ? null : peopleOf([by], looker);
      return { at, row: { key: id, title: said ? `${label} — ${said}` : label, mark, under: who ? { words: { zh: "{who}，{day}", en: "{who}, {day}" }, with: { who, day: { day } } } : { words: { zh: "{day}", en: "{day}" }, with: { day: { day } } } } };
    };
    show([
      ...held.requests.map(one => row(`req:${one.id}`, one, one.note, one.agent, "in-review")),
      ...held.decisions.map(one => row(`dec:${one.id}`, one, one.reason, null, one.kind === "approve" ? "done" : "waiting")),
    ].sort((a, b) => b.at.localeCompare(a.at)).map(one => one.row));
  });

  const says: NonNullable<PartCode["says"]> = (item, stay, show) => follow(stay, async () => {
    const built = await collectTimelineSteps(context, reads, stay, item as ReviewKey, undefined, 200);
    if (stay.signal.aborted) return;
    const count = built.steps.length;
    show(count > 0 ? { zh: `共 ${count} 条记录`, en: count === 1 ? "1 step" : `${count} steps` } : null, count > 0 ? count : null);
  });

  return { draw, rows, says };
}
