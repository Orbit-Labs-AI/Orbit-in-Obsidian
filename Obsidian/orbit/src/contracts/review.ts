import { itemRules } from "./comment-items.ts";
import { kinds as boardKinds, type KindData } from "./board.ts";
import { comments, threads } from "./comment.ts";
import { startsWithOrbit } from "./config.ts";
import { detailModule, tabs, itemKind, items } from "./detail.ts";
import { documentModule, ensureFile, fileKey, registeredFiles, type FileKey } from "./document.ts";
import { draftPlaces, editorModule } from "./editor.ts";
import { waiting as waitingPoint } from "./inbox.ts";
import { noteLinks } from "./lifecycle.ts";
import { ties } from "./task.ts";
import { reference } from "./reference.ts";
import { counted, units, type Metric } from "./metrics.ts";
import { oldKinds, oldWriter } from "./old-records.ts";
import {
  collection, command, contract, day, dialog, digest, each, either, event, files, flag, give, key, list, long, maybe, moment, one, operation, orNull, setting, shape, text, way, whole, writes,
} from "../kernel/index.ts";
import type { Key, Language, Name, Of, Rec, Revision } from "../kernel/index.ts";

export type ReviewKey = Key<"review">;
export const reviewLimits = { path: 1_000, title: 300, reason: 4_000, note: 2_000, entries: 200, supersedes: 50, text: 2_000_000, atOnce: 500, people: 50, parts: 500, handedIn: 20, seats: 20 } as const;
const limits = reviewLimits;

const review = key("review", { zh: "审阅编号（review:…）", en: "Review key (review:…)" });
const versionDigest = text(64, { zh: "笔记正文、属性和嵌入内容的版本摘要", en: "Digest of the note, its properties and what it embeds" });
const entryId = text(64), notePath = text(limits.path, { zh: "仓库内的笔记路径", en: "Vault-relative note path" }), person = text<string>(80);

export const reviewStates = {
  waiting: { zh: "待审阅", en: "Needs review" },
  "sent-back": { zh: "要求修改", en: "Changes requested" },
  revised: { zh: "已修改，待复审", en: "Revised, ready for re-review" },
  approved: { zh: "已通过", en: "Approved" },
  changed: { zh: "已通过，之后有修改", en: "Approved, changed since" },
  withdrawn: { zh: "已撤回", en: "Withdrawn" },
} as const satisfies Record<string, Name>;
export type ReviewState = keyof typeof reviewStates;

export const reviewFileStates = {
  here: { zh: "在仓库中", en: "In the vault" }, "on-its-way": { zh: "同步中", en: "On its way" },
  deleted: { zh: "已删除", en: "Deleted" }, unknown: { zh: "未登记", en: "Unknown" },
} as const satisfies Record<string, Name>;
export type ReviewFileState = keyof typeof reviewFileStates;

/** When several people are asked: one of them is enough, or each of them has to approve the same version. */
export const enoughs = {
  one: { zh: "一人通过即可", en: "One approval is enough" }, every: { zh: "每个人都要通过", en: "Everybody has to approve" },
} as const satisfies Record<string, Name>;
export type Enough = keyof typeof enoughs;

export const reviewRules = {
  "legacy-single-verdict": { zh: "旧版单人通过", en: "Earlier single verdict" },
  "flat-one": { zh: "任意一人通过", en: "One approval is enough" },
  "flat-every": { zh: "每个人都要通过", en: "Everybody has to approve" },
  "seats-v1": { zh: "按席位会签", en: "By seats" },
} as const satisfies Record<string, Name>;
export type ReviewRule = keyof typeof reviewRules;

export const reviewSeat = shape({
  id: text(60, { zh: "席位编号", en: "Seat ID" }), role: text(80, { zh: "席位名称", en: "Seat name" }),
  count: whole(1, 20, { zh: "需要几位成员", en: "How many people fill it" }),
  people: list(person, limits.people, { zh: "可以担任的成员", en: "Members who may fill it" }),
  group: maybe(text(80, { zh: "可以担任的小组", en: "Group whose members may fill it" })),
  maintainers: maybe(flag({ zh: "维护者可以担任", en: "Maintainers may fill it" })),
});
export type ReviewSeat = Of<typeof reviewSeat>;

export const reviewSeatAsk = shape({
  id: maybe(text(60, { zh: "席位编号（可选）", en: "Seat ID (optional)" })), role: text(80, { zh: "席位名称", en: "Seat name" }),
  count: maybe(whole(1, 20, { zh: "需要几位成员", en: "How many people fill it" })),
  people: maybe(list(person, limits.people, { zh: "可以担任的成员", en: "Members who may fill it" })),
  group: maybe(orNull(text(80, { zh: "可以担任的小组", en: "Group whose members may fill it" }))),
  maintainers: maybe(flag({ zh: "维护者可以担任", en: "Maintainers may fill it" })),
});
export type ReviewSeatAsk = Of<typeof reviewSeatAsk>;

export interface SeatNeed { readonly id: string; readonly count: number; readonly qualified: readonly string[] }
export interface SeatFill { readonly id: string; readonly people: readonly string[] }
export interface SeatMatch { readonly total: number; readonly filled: number; readonly complete: boolean; readonly seats: readonly SeatFill[] }

/** The largest matching between seat places and the people who approved, apart from any review record; flow gates uses it too. One person fills at most one place. */
export function matchSeats(seats: readonly SeatNeed[], approvers: readonly string[]): SeatMatch {
  const allowed = new Set(approvers), slots: { readonly seat: number; readonly pool: number; readonly qualified: readonly string[] }[] = [];
  seats.forEach((seat, index) => { for (let n = 0; n < seat.count; n += 1) slots.push({ seat: index, pool: seat.qualified.length, qualified: seat.qualified.filter(one => allowed.has(one)).toSorted() }); });
  const order = slots.map((_, at) => at).toSorted((a, b) => slots[a]!.pool - slots[b]!.pool || slots[a]!.qualified.length - slots[b]!.qualified.length || slots[a]!.seat - slots[b]!.seat || a - b);
  const holds = new Map<string, number>();
  const fill = (slot: number, seen: Set<string>): boolean => {
    for (const person of slots[slot]!.qualified) {
      if (seen.has(person)) continue;
      seen.add(person);
      const taken = holds.get(person);
      if (taken === undefined || fill(taken, seen)) { holds.set(person, slot); return true; }
    }
    return false;
  };
  let filled = 0;
  for (const slot of order) if (slots[slot]!.qualified.length > 0 && fill(slot, new Set())) filled += 1;
  const per: string[][] = seats.map(() => []);
  for (const [person, slot] of holds) per[slots[slot]!.seat]!.push(person);
  return { total: slots.length, filled, complete: filled === slots.length, seats: seats.map((seat, at) => ({ id: seat.id, people: per[at]!.toSorted() })) };
}

/** All but `give-back` begin a round, and only the verdicts of the present round count. */
const reviewTime = either(moment(), one([""]));
const requestKind = one(["submit", "revise", "reopen", "withdraw", "give-back"]), decisionKind = one(["approve", "send-back"]);

export const reviewRequest = shape({
  id: entryId, round: whole(1, 100_000), kind: requestKind, version: versionDigest,
  versionAt: whole(0, 10_000_000_000_000), note: text(limits.note), by: text(120), agent: orNull(text(120)), at: reviewTime,
});
export type ReviewRequest = Of<typeof reviewRequest>;

export const reviewDecision = shape({
  id: entryId, round: whole(1, 100_000), kind: decisionKind, version: versionDigest,
  versionAt: whole(0, 10_000_000_000_000), reason: text(limits.reason), by: text(120), at: reviewTime,
  supersedes: list(entryId, limits.supersedes),
});
export type ReviewDecision = Of<typeof reviewDecision>;

export const reviews = collection({
  id: "review.reviews", feature: "review.flow", name: { zh: "审阅记录", en: "Reviews" }, proven: true,
  key: { review }, shownAs: "file", oldRights: { asked: "remove", enough: [] },
  fields: {
    file: maybe(fileKey),
    requests: each(reviewRequest, limits.entries, one => one.id, { zh: "发起、修改与重新打开记录", en: "Submit, revision and reopen steps" }),
    decisions: each(reviewDecision, limits.entries, one => one.id, { zh: "本人的通过与修改要求", en: "Approvals and requests for changes, each by the person himself" }),
    asked: each(person, limits.people, { zh: "请谁审阅；独自使用时为空", en: "Who is asked; empty for somebody who works alone" }),
    enough: maybe(one(enoughs), { zh: "几个人通过才算数；不写就是一人即可", en: "How many have to approve; without it one is enough" }),
    seats: maybe(list(reviewSeat, limits.seats, { zh: "会签席位；不写就按一人或所有人通过", en: "Sign-off seats; without them one approval or everybody" })),
    rule: maybe(one(reviewRules), { zh: "按哪条规则判定这份审阅", en: "Which rule judges this review" }),
    due: maybe(day({ zh: "希望哪天之前看完", en: "The day by which it should be looked at" })),
  },
});
export type Review = Rec<typeof reviews>;
export const oldReviewWriter = oldWriter(reviews, "review.legacy");

const textKey = key("review-text");
const shownPart = shape({
  at: text(limits.path, { zh: "笔记里显示的图片、嵌入的笔记或会变的内容", en: "A picture, an embedded note or a live part that the note shows" }), version: versionDigest,
});
export type ShownPart = Of<typeof shownPart>;
/** What a verdict was about, written with it and never changed. Its key comes from the file and the version, so the same text is kept once, whoever judges it; only after an Undo it gets another one, because no key is given twice. */
export const reviewTexts = collection({
  id: "review.texts", feature: "review.what-changed", name: { zh: "审阅过的版本", en: "Versions that were reviewed" },
  key: { kept: textKey },
  fields: {
    file: maybe(fileKey), version: versionDigest,
    text: long(limits.text, { zh: "当时的整篇笔记原文", en: "The whole note as it stood" }),
    parts: list(shownPart, limits.parts, { zh: "笔记当时显示的其他内容", en: "What the note showed besides its own words" }),
  },
});
export const reviewTextKeyOf = (file: FileKey, version: string): Key<"review-text"> => `review-text:${file.slice(5)}-${version}`;

export const reviewSeen = collection({
  id: "review.seen", feature: "review.in-order", name: { zh: "这台设备上看过的版本", en: "Versions shown on this device" }, place: "device", most: 2_000,
  key: { file: fileKey }, fields: { version: versionDigest, person: text(120) }, quiet: ["person", "version"],
});

export const reviewFields = {
  title: { zh: "笔记", en: "Note" }, path: { zh: "路径", en: "Path" }, round: { zh: "轮次", en: "Round" }, reason: { zh: "需要改什么", en: "What should change" }, note: { zh: "说明", en: "Note" },
} as const satisfies Record<string, Name>;

const oldNames = "[\\p{L}\\p{N}_.@-]*(?:、[\\p{L}\\p{N}_.@-]+)*", oldOpening = 20;
/** The coloured line in the words of dev.23 and the blank lines behind it. In any other words it is something that a person wrote. */
const oldLine = new RegExp(`^ {0,3}>[ \\t]?\\[!(?:danger|warning|info|success)(\\|orbit-review-[0-9a-f-]{36})?\\][+-]?[ \\t]*Agent 撰写 · (?:待 ${oldNames} 审阅|${oldNames} 要求修改|已修改，待 ${oldNames} 复审|${oldNames} 已审阅通过)[ \\t]*$\\n*`, "gimu");
/** Where dev.23 finds its line again: by its number anywhere, without a number only at the top, and never in a code block. */
export function oldLineIn(text: string): { readonly from: number; readonly to: number } | null {
  const body = /^---[ \t]*\n(?:[^]*?\n)?---[ \t]*(?:\n|$)/.exec(text)?.[0].length ?? 0;
  for (const { 0: line, 1: number, index } of text.matchAll(oldLine)) {
    const above = text.slice(body, index).split("\n"), inCode = above.filter(one => /^ {0,3}(?:```|~~~)/.test(one)).length % 2 === 1;
    if (index >= body && !inCode && (number || above.length <= oldOpening)) return { from: index, to: index + line.length };
  }
  return null;
}
/**
 * What of a note a verdict is about: all of it with its properties. Not part of it: line ends and the byte order mark, which Git
 * changes on Windows, and the one coloured line that dev.23 keeps in the note and repaints after a verdict.
 */
export function countedText(raw: string): string {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), old = oldLineIn(text);
  return old ? text.slice(0, old.from) + text.slice(old.to) : text;
}
export const versionOf = (raw: string): string => digest(countedText(raw));

/** Canonical deterministic review key for a registered file key. */
export const reviewKeyOf = (file: FileKey): ReviewKey => `review:${file.slice(5)}` as ReviewKey;

/**
 * Total order over concurrent decisions: negative means `a` holds over `b`.
 * Higher round wins; within a round, the decision about the newer version holds; on the exact same
 * version, send-back stands over sign-off so an uninformed sign-off never hides a send-back.
 */
export function compareDecisions(a: ReviewDecision, b: ReviewDecision, currentVersion?: string | null): number {
  if (a.round !== b.round) return b.round - a.round;
  if (a.version === b.version) {
    if (a.kind !== b.kind) return a.kind === "send-back" ? -1 : 1;
    return a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.id.localeCompare(b.id);
  }
  if (currentVersion) {
    const aNow = a.version === currentVersion ? 1 : 0, bNow = b.version === currentVersion ? 1 : 0;
    if (aNow !== bNow) return bNow - aNow;
  }
  if (a.versionAt !== b.versionAt) return b.versionAt - a.versionAt;
  return a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.id.localeCompare(b.id);
}

/** Who has to look, in a team. What isn't given here a person can't claim by writing his name into a decision. */
export interface ReviewTeam {
  readonly asked: readonly string[];
  readonly enough: Enough;
  /** Whoever began the round, a person also where his agent did it: his turn when changes are requested or nobody is left to look. */
  readonly asker: string | null;
  readonly author?: string | null;
  readonly left?: (person: string) => boolean;
  readonly seats?: readonly ReviewSeat[];
  readonly qualified?: (seat: ReviewSeat) => readonly string[];
  readonly authors?: readonly string[];
}
export interface ReviewKnown {
  /** Without it the workspace belongs to one person, and every decision in it is his. */
  readonly team?: ReviewTeam;
  /** Whether a verdict on that version still counts for the text that stands now; without it only a verdict on the same text does. */
  readonly holds?: (version: string) => boolean;
}
export const personStates = {
  waiting: { zh: "还没有答复", en: "Hasn’t answered yet" }, approved: { zh: "已通过", en: "Approved" }, changed: { zh: "通过的是之前的版本", en: "Approved an earlier version" },
  "sent-back": { zh: "要求修改", en: "Requests changes" }, left: { zh: "已离开团队", en: "Has left the team" },
} as const satisfies Record<string, Name>;
export type PersonState = keyof typeof personStates;
export interface ReviewPerson { readonly person: string; readonly is: PersonState; readonly decision: ReviewDecision | null }
export interface ReviewSeatState { readonly id: string; readonly role: string; readonly count: number; readonly filled: readonly string[]; readonly waiting: readonly string[] }

export interface ReviewEvaluation {
  readonly round: number; readonly authors: readonly string[]; readonly state: ReviewState; readonly holding: ReviewDecision | null;
  /** What the same person decided on another device without knowing of what holds. */
  readonly others: readonly ReviewDecision[]; readonly latestRequest: ReviewRequest | null;
  readonly approvedVersion: string | null; readonly reason: string; readonly note: string;
  readonly waiting: boolean; readonly since: string | null;
  /** In a team: everybody who is asked or has answered in this round, and whose turn it is. */
  readonly people: readonly ReviewPerson[]; readonly turn: readonly string[];
  readonly rule: ReviewRule; readonly seats: readonly ReviewSeatState[];
}

/**
 * How a review stands, from its steps and decisions alone, the same on every device.
 * A person's last decision of the round is his answer. A request for changes stands until the next round, until he answers anew or, where one
 * approval is enough, until somebody approves who knew of it. An approval counts for the text it was given for.
 */
export function reviewRound(row: Pick<Review, "requests" | "decisions">): number {
  let round = 1;
  for (const one of [...row.requests, ...row.decisions]) if (one.round > round) round = one.round;
  return round;
}
export function roundAuthors(requests: readonly ReviewRequest[], round: number): readonly string[] {
  return [...new Set(requests.filter(one => one.round === round && one.kind !== "give-back" && one.by).map(one => one.by))];
}
export function originalAuthorOf(requests: readonly ReviewRequest[]): string | null {
  const first = requests.filter(one => one.kind !== "give-back" && one.by).toSorted((a, b) =>
    a.round !== b.round ? a.round - b.round : a.at === b.at ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.at < b.at ? -1 : 1)[0];
  return first?.by || null;
}
export function reviewAuthors(requests: readonly ReviewRequest[], round: number): { readonly original: string | null; readonly round: readonly string[]; readonly all: readonly string[] } {
  const original = originalAuthorOf(requests), rounders = roundAuthors(requests, round);
  return { original, round: rounders, all: [...new Set([...original ? [original] : [], ...rounders])] };
}
export function gaveBackInRound(requests: readonly ReviewRequest[], asked: readonly string[], round: number): ReadonlySet<string> {
  return new Set(requests.filter(one => one.kind === "give-back" && one.round === round && one.by && !asked.includes(one.by)).map(one => one.by));
}
export function evaluateReview(row: Pick<Review, "requests" | "decisions"> & { readonly seats?: readonly ReviewSeat[] | null; readonly rule?: ReviewRule | null }, currentVersion?: string | null, { team, holds = version => version === currentVersion }: ReviewKnown = {}): ReviewEvaluation {
  const round = reviewRound(row);
  const latestRequest = row.requests.filter(one => one.round === round && one.kind !== "give-back")
    .toSorted((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1))[0] ?? null;
  const seatList = team ? team.seats ?? row.seats ?? [] : [];
  const rule: ReviewRule = seatList.length ? "seats-v1" : team?.enough === "every" ? "flat-every" : row.rule === "flat-one" ? "flat-one" : "legacy-single-verdict";
  const withdrawn = latestRequest?.kind === "withdraw";
  const fits = (one: ReviewDecision) => !one.version || !currentVersion || holds(one.version);
  const left = (one: string) => team?.left?.(one) ?? false;
  const info = reviewAuthors(row.requests, round), fixed = team ? team.author ?? team.asker : null;
  const authors = new Set([...(team?.authors ?? []), ...info.all]);
  if (fixed) authors.add(fixed);
  const seated = Boolean(team && seatList.length > 0);
  const blocked = new Set(round > 1 || !team ? authors : fixed ? [fixed] : info.round);
  const authorList = seated ? [...authors] : [...blocked];

  if (team && seatList.length > 0) {
    const gave = gaveBackInRound(row.requests, team.asked, round);
    const qualified = seatList.map(seat => [...new Set((team.qualified ? team.qualified(seat) : seat.people).filter(one => !authors.has(one) && !gave.has(one) && !left(one)))]);
    const eligible = new Set(qualified.flat());
    const given = withdrawn ? [] : row.decisions.filter(one => one.round === round && eligible.has(one.by) && !left(one.by)).toSorted((a, b) => compareDecisions(a, b, currentVersion));
    const settles = (one: ReviewDecision, old: ReviewDecision) => one.supersedes.includes(old.id) && one.by === old.by;
    const open = given.filter(old => !given.some(one => settles(one, old)));
    const answers = new Map<string, ReviewDecision>();
    for (const one of open) if (!answers.has(one.by)) answers.set(one.by, one);
    const standing = [...answers.values()], blocks = standing.filter(one => one.kind === "send-back"), approvals = standing.filter(one => one.kind === "approve");
    const sound = approvals.filter(fits), lapsed = approvals.filter(one => !fits(one));
    const needs: SeatNeed[] = seatList.map((seat, at) => ({ id: seat.id, count: seat.count, qualified: qualified[at]! }));
    const soundMatch = matchSeats(needs, sound.map(one => one.by)), allMatch = matchSeats(needs, approvals.map(one => one.by));
    const enough = soundMatch.total > 0 && soundMatch.complete;
    const state: ReviewState = withdrawn ? "withdrawn" : blocks.length ? "sent-back" : enough ? "approved" : allMatch.total > 0 && allMatch.complete ? "changed"
      : latestRequest?.kind === "revise" ? "revised" : "waiting";
    const holding = (state === "sent-back" ? blocks : state === "approved" ? sound : state === "changed" ? lapsed : [])[0] ?? null;
    const matched = new Set(soundMatch.seats.flatMap(one => one.people));
    const approvedVersion = state === "approved"
      ? [...matched].some(person => !sound.find(one => one.by === person)?.version) ? null : sound.find(one => matched.has(one.by) && one.version)?.version ?? null
      : holding?.kind === "approve" ? holding.version || null : null;
    const waiting = state === "waiting" || state === "revised" || state === "changed";
    const everyone = [...eligible], last = (one: string) => answers.get(one) ?? given.find(d => d.by === one) ?? null;
    const people = everyone.map((one): ReviewPerson => {
      const decision = last(one);
      return { person: one, decision, is: !decision ? left(one) ? "left" : "waiting" : decision.kind === "send-back" ? "sent-back" : fits(decision) ? "approved" : "changed" };
    });
    const soundSet = new Set(sound.map(one => one.by));
    const waiters = waiting ? everyone.filter(one => !left(one) && matchSeats(needs, [...soundSet, one]).filled > soundMatch.filled) : [];
    const turn = state === "approved" || state === "withdrawn" ? [] : state === "sent-back" ? team.asker ? [team.asker] : [] : waiters.length ? waiters : team.asker ? [team.asker] : [];
    const seats: ReviewSeatState[] = seatList.map((seat, at) => {
      const filled = soundMatch.seats[at]?.people ?? [], open = seat.count - filled.length;
      return { id: seat.id, role: seat.role, count: seat.count, filled, waiting: open > 0 ? waiters.filter(one => qualified[at]!.includes(one)) : [] };
    });
    return {
      round, authors: authorList, state, holding, others: open.filter(one => answers.get(one.by) !== one), latestRequest, approvedVersion, reason: holding?.reason ?? "", note: latestRequest?.note ?? "",
      waiting, since: !waiting ? null : state === "changed" ? holding?.at ?? null : latestRequest?.at || null, people, turn, rule, seats,
    };
  }

  const whose = (one: ReviewDecision) => team ? one.by : "", every = team?.enough === "every", asked = team ? team.asked : [""];
  const given = withdrawn ? [] : row.decisions.filter(one => one.round === round && (!team || asked.includes(one.by))).toSorted((a, b) => compareDecisions(a, b, currentVersion));
  const settles = (one: ReviewDecision, old: ReviewDecision) => one.supersedes.includes(old.id) && (whose(one) === whose(old) || !every && one.kind === "approve" && old.kind === "send-back");
  const open = given.filter(old => !given.some(one => settles(one, old)));
  const answers = new Map<string, ReviewDecision>();
  for (const one of open) if (!answers.has(whose(one))) answers.set(whose(one), one);

  const standing = [...answers.values()], blocks = standing.filter(one => one.kind === "send-back"), approvals = standing.filter(one => one.kind === "approve");
  const sound = approvals.filter(fits), lapsed = approvals.filter(one => !fits(one) && asked.includes(whose(one)));
  const missing = asked.filter(one => !answers.has(one) && !blocked.has(one)), enough = sound.length > 0 && (!every || !lapsed.length && !missing.length);
  const state: ReviewState = withdrawn ? "withdrawn" : blocks.length ? "sent-back" : enough ? "approved" : lapsed.length && (!every || !missing.length) ? "changed"
    : latestRequest?.kind === "revise" ? "revised" : "waiting";
  const holding = (state === "sent-back" ? blocks : state === "approved" ? sound : state === "changed" ? lapsed : [])[0] ?? null;
  const approvedVersion = state === "approved"
    ? every && sound.some(one => !one.version) ? null : sound.find(one => one.version)?.version ?? null
    : holding?.kind === "approve" ? holding.version || null : null;
  const waiting = state === "waiting" || state === "revised" || state === "changed";

  const last = (one: string) => answers.get(one) ?? given.find(d => d.by === one) ?? null;
  const people = !team ? [] : [...new Set([...asked, ...given.map(whose)])].filter(one => !blocked.has(one) || answers.has(one)).map((one): ReviewPerson => {
    const decision = last(one);
    return { person: one, decision, is: !decision ? left(one) ? "left" : "waiting" : decision.kind === "send-back" ? "sent-back" : fits(decision) ? "approved" : "changed" };
  });
  const called = (state === "changed" ? lapsed.map(whose) : waiting ? [...missing, ...every ? lapsed.map(whose) : []] : []).filter(one => !left(one));
  const turn = !team || state === "approved" || state === "withdrawn" ? [] : called.length ? called : team.asker ? [team.asker] : [];
  return {
    round, authors: authorList, state, holding, others: open.filter(one => answers.get(whose(one)) !== one), latestRequest,
    approvedVersion, reason: holding?.reason ?? "", note: latestRequest?.note ?? "", waiting,
    since: !waiting ? null : state === "changed" ? holding?.at ?? null : latestRequest?.at || null, people, turn, rule, seats: [],
  };
}

/** `writer`: may change the note. Alone one person has every part. */
export type ReviewRole = "asker" | "reviewer" | "writer" | "maintainer";
const anybody = ["writer", "asker", "reviewer", "maintainer"] as const;
/** Who may do what, and when. Buttons, operations and the rule for the records read this one table. `none`: no review yet, or a withdrawn one. */
export const reviewRights = {
  submit: { from: ["none", "waiting", "revised", "sent-back", "changed"], roles: anybody, running: ["asker", "maintainer"], agent: "may" },
  update: { from: ["waiting", "revised", "sent-back", "changed", "approved"], roles: ["asker", "maintainer"], agent: "may" },
  approve: { from: ["none", "waiting", "revised", "sent-back", "changed", "approved"], roles: ["reviewer"], agent: "never" },
  "send-back": { from: ["none", "waiting", "revised", "sent-back", "changed", "approved"], roles: ["reviewer"], agent: "never" },
  "give-back": { from: ["waiting", "revised", "changed"], roles: ["reviewer"], agent: "may" },
  revise: { from: ["sent-back"], roles: ["writer", "asker"], agent: "may" },
  reopen: { from: ["approved", "changed"], roles: anybody, agent: "never" },
  withdraw: { from: ["waiting", "revised", "sent-back", "changed"], roles: ["asker", "maintainer"], agent: "may" },
} as const satisfies Record<string, { readonly from: readonly (Exclude<ReviewState, "withdrawn"> | "none")[]; readonly roles: readonly ReviewRole[]; readonly running?: readonly ReviewRole[]; readonly agent: "may" | "asks" | "never" }>;
export type ReviewAction = keyof typeof reviewRights;
export const reviewActions = Object.keys(reviewRights) as [ReviewAction, ...ReviewAction[]];

export const reviewRefusals = {
  "no-target": { zh: "请指明哪篇笔记或哪条审阅。", en: "Name a note path, file key or review key." },
  "no-note": { zh: "找不到这篇笔记。", en: "This note cannot be found." },
  "no-review": { zh: "这篇笔记还没有审阅记录。", en: "This note has no review yet." },
  "no-reason": { zh: "要求修改时请写明理由。", en: "Say what should change when you request changes." },
  changed: { zh: "你查看之后这篇笔记又改过了，请先看修改内容再决定。", en: "This note changed since you looked at it. Check what changed before deciding." },
  "already-approved": { zh: "当前版本已经通过，无需重复发起；如需再次审阅请由本人重新打开。", en: "This version is already approved. Only a person can reopen an unchanged note." },
  "not-sent-back": { zh: "没有人要求修改这篇笔记，不能标为已修改。", en: "Nobody has requested changes to this note, so it can’t be marked as revised." },
  "not-approved": { zh: "只有已通过的笔记才能重新打开。", en: "Only an approved note can be reopened." },
  deleted: { zh: "这篇笔记已删除，无法继续审阅。", en: "This note has been deleted." },
  "on-its-way": { zh: "这篇笔记还在同步中，请稍后再试。", en: "This note is still syncing. Try again in a moment." },
  folder: { zh: "只能审阅笔记文件，不能审阅文件夹。", en: "Only notes can be reviewed, not folders." },
  unseen: { zh: "你还没有看过这一版，请先打开笔记。", en: "You haven’t seen this version yet. Open the note first." },
  unsaved: { zh: "这篇笔记还有没保存的修改，请稍等再决定。", en: "This note has changes that aren’t saved yet. Wait a moment, then decide." },
  "not-asked": { zh: "这次审阅没有请你参加。", en: "You weren’t asked to review this note." },
  "too-many": { zh: "请减少审阅人数。", en: "Ask fewer reviewers." },
  "past-due": { zh: "请选择今天或之后的日期。", en: "Choose today or a later date." },
  "nobody-asked": { zh: "请选择由谁审阅。", en: "Choose who should review it." },
  "self-review": { zh: "团队审阅不能由发起人自己审阅或通过；请选择其他审阅人。", en: "In a team, the person who asked cannot review or approve their own request; choose other reviewers." },
  "members-unavailable": { zh: "暂时无法读取成员名单，请稍后再试。", en: "The member list is unavailable. Try again in a moment." },
  "unknown-person": { zh: "找不到这位成员，或他已离开团队。", en: "This member can’t be found, or has left the team." },
  "already-asked": { zh: "这篇笔记正在审阅中；要换人、改日期，请找发起审阅的人。", en: "This note is under review already. Whoever asked can change the people and the day." },
  answered: { zh: "已经答复的人不能移除，他的意见保留到下一轮。", en: "Somebody who has answered can’t be taken off. The answer stays until the next round." },
  "too-loose": { zh: "团队要求每个人都通过。", en: "Your team requires everybody’s approval." },
  private: { zh: "私密笔记只留在你这里，不能请别人审阅。", en: "A private note stays with you, so nobody else can review it." },
  "not-yours": { zh: "只有发起审阅的人或维护者可以这样做。", en: "Only whoever asked for the review, or a maintainer, can do that." },
  "seat-role": { zh: "每个席位都要写名称。", en: "Each seat needs a name." },
  "seat-empty": { zh: "每个席位都要指定成员、小组或维护者来担任。", en: "Each seat needs people, a group or the maintainers who may fill it." },
  "unknown-group": { zh: "找不到这个小组。", en: "This group cannot be found." },
  "seats-solo": { zh: "个人工作区不用席位。", en: "Seats are for team reviews." },
} as const satisfies Record<string, Name>;
const refuses = <const K extends keyof typeof reviewRefusals>(...codes: K[]) =>
  Object.fromEntries(codes.map(code => [code, reviewRefusals[code]])) as Pick<typeof reviewRefusals, K>;

const targetFields = { review: maybe(review), file: maybe(fileKey), path: maybe(notePath) };
const seenVersion = maybe(versionDigest, { zh: "看到的是哪一版，来自 review.check 或 review.list；不写就是这台设备上最后显示的那一版", en: "The version that was seen, from review.check or review.list; without it the one that stood on this screen last" });
const askFields = {
  people: maybe(list(person, limits.people, { zh: "请哪些成员审阅（团队中必须指定，且不能是当前轮次的发起人）", en: "Which members should review it (required in a team and never the round’s asker)" })),
  enough: maybe(one(enoughs)), due: maybe(orNull(day({ zh: "希望哪天之前看完；null 去掉日期", en: "The day by which it should be looked at; null takes the day away" }))),
  seats: maybe(list(reviewSeatAsk, limits.seats, { zh: "按席位会签：每个席位写明需要几位，以及哪些成员、哪个小组或维护者可以担任", en: "Sign-off seats: for each, how many people are needed and which members, group or maintainers may fill it" })),
};
const askRefusals = ["nobody-asked", "self-review", "members-unavailable", "unknown-person", "too-loose", "too-many", "past-due", "private", "seat-role", "seat-empty", "unknown-group", "seats-solo"] as const, asks = ["requests", "asked", "enough", "due", "seats", "rule"] as const;
const saysNote = (verb: Name) => (input: { readonly review?: ReviewKey; readonly file?: FileKey; readonly path?: string }, language: Language, nameOf: (key: string) => string): string => {
  const label = input.path ?? (input.file ? nameOf(input.file) : input.review ? nameOf(input.review) : "");
  return label ? `${verb[language]}${language === "zh" ? "：" : ": "}${label}` : verb[language];
};

const writtenReview = shape({ review, file: fileKey, round: whole(1, 100_000), state: one(reviewStates), version: versionDigest });
const decisionSummary = shape({
  id: entryId, round: whole(1, 100_000), kind: decisionKind, version: versionDigest,
  versionAt: whole(0, 10_000_000_000_000), reason: text(limits.reason), by: text(120), at: reviewTime,
});

/** The same in a list, on the page, for an agent and for publishing. */
const howItStands = {
  askedBy: orNull(shape({ person, agent: orNull(text(80)) }), { zh: "谁发起的；独自使用时只写 Agent", en: "Who asked; alone only an agent is named" }),
  people: list(shape({ person, is: one(personStates), at: orNull(moment()), reason: text(limits.reason), version: orNull(versionDigest) }), limits.people + limits.entries, { zh: "请了谁，各自怎么答复；独自使用时为空", en: "Who is asked and what each has answered; empty alone" }),
  turn: list(person, limits.people, { zh: "现在轮到谁", en: "Whose turn it is" }), enough: one(enoughs), due: orNull(day()),
  rule: one(reviewRules, { zh: "按哪条规则判定；旧记录是旧版单人通过", en: "Which rule judges this review; an old record is the earlier single verdict" }),
  seats: list(shape({ id: text(60), role: text(80), count: whole(1, 20), filled: list(person, limits.people), waiting: list(person, limits.people) }), limits.seats, { zh: "每个席位由谁填上、还在等谁", en: "Who fills each seat, and whom it waits for" }),
  can: list(one(reviewActions), reviewActions.length, { zh: "调用者现在可以做什么", en: "What the caller may do now" }),
  seen: maybe(flag({ zh: "调用者在这台设备上看过这一版；没有就是不知道", en: "The caller has had this version on this screen; without it nobody knows" })),
};
export const reviewRow = shape({
  review, file: fileKey, path: orNull(notePath), title: text(limits.title), fileState: one(reviewFileStates),
  state: one(reviewStates), round: whole(1, 100_000), version: orNull(versionDigest), approvedVersion: orNull(versionDigest),
  reason: text(limits.reason), note: text(limits.note), waiting: flag(), since: orNull(moment()),
  others: list(decisionSummary, limits.entries), ...howItStands, revision: text<Revision>(20_000),
});
export type ReviewRow = Of<typeof reviewRow>;

export const reviewCheckOutput = shape({
  exists: flag(), approved: flag(), review: orNull(review), file: orNull(fileKey), path: orNull(notePath),
  title: text(limits.title), fileState: one(reviewFileStates), state: orNull(one(reviewStates)), round: orNull(whole(1, 100_000)),
  currentVersion: orNull(versionDigest), approvedVersion: orNull(versionDigest), reason: text(limits.reason), note: text(limits.note),
  waiting: flag(), since: orNull(moment()), holding: orNull(decisionSummary), others: list(decisionSummary, limits.entries), ...howItStands,
  answered: orNull(versionDigest, { zh: "调用者上次答复的是哪一版；没有答复过，或不知道是哪一版，就是 null", en: "The version that the caller answered last; null when he hasn’t answered, or nobody knows for which one" }),
  textVersion: maybe(versionDigest), changedParts: maybe(list(notePath, limits.parts)), unchecked: maybe(list(notePath, limits.parts)),
  changedProperties: maybe(list(text(limits.path), limits.parts)), onlyProperties: maybe(flag()),
  tooLong: maybe(flag({ zh: "任一版本过长，无法比较全文", en: "One of the versions is too long for a full comparison" })),
  answeredText: maybe(orNull(text(limits.text), { zh: "调用者上次答复时的全文，没有答复过就是通过的那一版；null 表示没有保存", en: "The text that the caller answered last, else the one that was approved; null when none was kept" })), currentText: maybe(orNull(text(limits.text))),
  revision: orNull(text<Revision>(20_000)),
});
export type ReviewCheckOutput = Of<typeof reviewCheckOutput>;

export const approveReview = operation({
  id: "review.approve", feature: "review.approve", does: "write", agent: "never", uses: [files],
  name: { zh: "通过", en: "Approve" },
  what: { zh: "由本人通过他看到的这一版笔记，并保存当时的全文；之后有修改会自动标出。只能由人操作。", en: "Approves the version of a note that the person saw and keeps its text, so later edits show up by themselves. Only a person can do this." },
  input: shape({ ...targetFields, version: seenVersion, reason: maybe(text(limits.reason, { zh: "附注理由（可选）", en: "Optional note" })) }),
  output: writtenReview, writes: [writes(reviews, { create: true, fields: ["file", "decisions"] }), writes(reviewTexts, { create: true })], with: [ensureFile],
  refuses: refuses("no-target", "no-note", "changed", "deleted", "on-its-way", "folder", "unseen", "unsaved", "not-asked", "already-approved", "self-review", "private"),
  says: saysNote({ zh: "通过", en: "Approve" }), replaces: ["personal/orbit-personal/operation/review.approve"],
  example: { input: { path: "Notes/Plan.md" } },
});

export const checkReview = operation({
  id: "review.check", feature: "review.check", does: "read", agent: "may", uses: [files],
  name: { zh: "核验审阅状态", en: "Check review status" },
  what: { zh: "返回一篇笔记当前的审阅状态、轮次、理由、并发结论与版本核验结果，不依赖 Git。", en: "Returns the current review state, round, reason, any competing decision and version verification for a note, without Git." },
  input: shape({ ...targetFields, withText: maybe(flag({ zh: "同时返回调用者上次答复的版本与当前全文，用于对比", en: "Include the text that the caller last answered, or that was approved, and the present one for comparison" })) }),
  output: reviewCheckOutput, refuses: refuses("no-target"), example: { input: { path: "Notes/Plan.md" } },
  replaces: ["personal/orbit-personal/operation/review.get"],
});

export const listReviews = operation({
  id: "review.list", feature: "review.list", does: "read", agent: "may", uses: [files],
  name: { zh: "查询审阅列表", en: "List reviews" },
  what: { zh: "列出正在审阅或已审阅的笔记，默认将等待处理的排在前面。", en: "Lists reviewed notes with their current state, round, reason and whether they wait for you, waiting ones first." },
  input: shape({
    states: maybe(list(one(reviewStates), 10)), waitingOnly: maybe(flag({ zh: "只列出等待你处理的笔记", en: "Only notes waiting for your action" })),
    askedByMe: maybe(flag({ zh: "只列出本轮由我发起的审阅（团队中）", en: "Only reviews I asked for in this round (in a team)" })),
    person: maybe(text<string>(80, { zh: "只列出现在等这位成员处理的审阅（团队中）", en: "Only reviews whose turn it is now for this member (in a team)" })),
    search: maybe(text(200, { zh: "按路径、标题、理由或说明筛选", en: "Filter by path, title, reason or note" })),
    limit: maybe(whole(1, limits.atOnce)), after: maybe(review),
  }),
  output: shape({ reviews: list(reviewRow, limits.atOnce), more: orNull(review) }),
  replaces: ["team/orbit-identity/operation/review.list", "personal/orbit-personal/operation/review.list"],
  example: { input: { waitingOnly: true } },
});

export const openReview = operation({
  id: "review.open", feature: "review.copy-link", does: "read", agent: "may", uses: [files],
  name: { zh: "打开待审阅的笔记", en: "Open note for review" },
  what: { zh: "在新标签页中打开这篇待审阅的笔记；不打开私密或系统路径。", en: "Opens the reviewed note in its own tab without opening private or system paths." },
  input: shape({ path: notePath }),
  output: shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) }),
  refuses: refuses("no-note", "folder"),
  example: { input: { path: "Notes/Plan.md" }, output: { shown: "here" } },
});
export const reviewLink = way("link", openReview, { id: "review.link" });

export const reopenReview = operation({
  id: "review.reopen", feature: "review.reopen", does: "write", agent: "never", uses: [files],
  name: { zh: "重新打开审阅", en: "Reopen review" },
  what: { zh: "由本人将已通过的笔记重新放回待审阅，开启新一轮。", en: "Places an approved note back into review for a new round. Only a person can do this." },
  input: shape({ ...targetFields, ...askFields }), output: writtenReview, writes: [writes(reviews, { fields: asks })],
  refuses: refuses("no-target", "no-note", "no-review", "not-approved", "deleted", "on-its-way", "folder", ...askRefusals),
  says: saysNote({ zh: "重新打开审阅", en: "Reopen review" }), example: { input: { path: "Notes/Plan.md" } },
});

export const reviseReview = operation({
  id: "review.revise", feature: "review.revised", does: "write", agent: "may", uses: [files],
  name: { zh: "标为已修改", en: "Mark revised" },
  what: { zh: "作者或 Agent 按要求改完笔记后，标记已修改并进入下一轮等待复审。", en: "Marks a note as revised after the requested changes were made, so the next round waits for re-review." },
  input: shape({ ...targetFields, note: maybe(text(limits.note, { zh: "说明改了什么（可选）", en: "Optional summary of what changed" })) }),
  output: writtenReview, writes: [writes(reviews, { fields: ["requests"] })],
  refuses: refuses("no-target", "no-note", "no-review", "not-sent-back", "deleted", "on-its-way", "folder"),
  says: saysNote({ zh: "标为已修改", en: "Mark revised" }),
  replaces: ["team/orbit-identity/operation/review.revised", "personal/orbit-personal/operation/review.revised"],
  example: { input: { path: "Notes/Plan.md", note: "Added the missing table" } },
});

export const sendBackReview = operation({
  id: "review.send-back", feature: "review.changes", does: "write", agent: "never", uses: [files],
  name: { zh: "要求修改", en: "Request changes" },
  what: { zh: "由本人对当前版本的笔记提出修改要求并写明理由。只能由人操作。", en: "Requests changes to the current version of a note, with a reason. Only a person can do this." },
  input: shape({ ...targetFields, version: seenVersion, reason: maybe(text(limits.reason, { zh: "需要改什么，为什么（写过评论时可不填）", en: "What should change, and why (optional if you have commented)" })) }),
  output: writtenReview, writes: [writes(reviews, { create: true, fields: ["file", "decisions"] }), writes(reviewTexts, { create: true })], with: [ensureFile],
  refuses: refuses("no-target", "no-note", "no-reason", "changed", "deleted", "on-its-way", "folder", "unseen", "unsaved", "not-asked", "self-review", "private"),
  says: saysNote({ zh: "要求修改", en: "Request changes" }), replaces: ["personal/orbit-personal/operation/review.changes"],
  example: { input: { path: "Notes/Plan.md", reason: "Clarify section 2" } },
});

export const submitReview = operation({
  id: "review.submit", feature: "review.request", does: "write", agent: "may", uses: [files],
  name: { zh: "提交审阅", en: "Submit for review" },
  what: { zh: "将一篇笔记提交审阅；Agent 修改笔记后调用它，让你在页首和列表中看到待审阅状态。", en: "Submits a note for review so it waits for you at the top of the page and in review lists." },
  input: shape({ ...targetFields, ...askFields, note: maybe(text(limits.note, { zh: "修改说明（可选）", en: "Optional note on what changed" })) }),
  output: writtenReview, writes: [writes(reviews, { create: true, fields: ["file", ...asks] })], with: [ensureFile],
  refuses: refuses("no-target", "no-note", "already-approved", "already-asked", "deleted", "on-its-way", "folder", ...askRefusals),
  says: saysNote({ zh: "提交审阅", en: "Submit for review" }),
  replaces: ["team/orbit-identity/operation/review.request", "personal/orbit-personal/operation/review.request"],
  example: { input: { path: "Notes/Plan.md", note: "Drafted the rollout section" } },
});

export const updateReview = operation({
  id: "review.update", feature: "review.new-reviewer", does: "write", agent: "may", when: { workspace: "team" }, uses: [files],
  name: { zh: "调整审阅", en: "Change a review" },
  what: { zh: "加入或移除审阅人，修改日期，或改变几个人通过才算数。已经给出的意见和之前的轮次保留。只有发起人和维护者可以这样做。", en: "Adds or takes off reviewers, changes the day or how many have to approve. Answers and earlier rounds stay. Only whoever asked and maintainers may do it." },
  input: shape({ ...targetFields, people: maybe(shape({ add: maybe(list(person, limits.people)), remove: maybe(list(person, limits.people)) })), enough: askFields.enough, due: askFields.due, seats: askFields.seats }),
  output: writtenReview, writes: [writes(reviews, { fields: ["asked", "enough", "due", "seats", "rule"] })],
  refuses: refuses("no-target", "no-note", "no-review", "answered", "not-yours", ...askRefusals),
  says: saysNote({ zh: "调整审阅", en: "Change the review" }), example: { input: { path: "Notes/Plan.md", due: "2027-01-08" } },
});

export const giveBackReview = operation({
  id: "review.give-back", feature: "review.give-back", does: "write", agent: "may", when: { workspace: "team" }, uses: [files],
  name: { zh: "交还", en: "Give back" },
  what: { zh: "说明这次不能审阅，可撤销。发起人会收到，可以改请别人；其他审阅人不受影响。", en: "Says this reviewer can’t review it this time, with Undo. Whoever asked hears of it and can ask somebody else; the other reviewers go on." },
  input: shape({ ...targetFields, note: maybe(text(limits.note, { zh: "为什么，或建议请谁（可选）", en: "Why, or whom to ask instead (optional)" })) }),
  output: writtenReview, writes: [writes(reviews, { fields: ["asked", "requests"] })],
  refuses: refuses("no-target", "no-note", "no-review", "not-asked", "answered"),
  says: saysNote({ zh: "交还审阅", en: "Give the review back" }), example: { input: { path: "Notes/Plan.md", note: "On holiday until Monday" } },
});

export const withdrawReview = operation({
  id: "review.withdraw", feature: "review.withdraw", does: "write", agent: "may", uses: [files],
  name: { zh: "撤回审阅", en: "Withdraw the review" },
  what: { zh: "不再需要审阅这篇笔记：不再等待任何人。之前的意见和轮次保留。", en: "The note needs no review any more, so it waits for nobody. Answers and earlier rounds stay." },
  input: shape({ ...targetFields, note: maybe(text(limits.note, { zh: "为什么（可选）", en: "Why (optional)" })) }),
  output: writtenReview, writes: [writes(reviews, { fields: ["requests"] })],
  refuses: refuses("no-target", "no-note", "no-review", "not-yours"),
  says: saysNote({ zh: "撤回审阅", en: "Withdraw the review" }), example: { input: { path: "Notes/Plan.md" } },
});

export const keepSeen = operation({
  id: "review.keep-seen", feature: "review.in-order", does: "write", silent: true, agent: "never",
  name: { zh: "记住看过的版本", en: "Remember the version that was shown" },
  what: { zh: "由 Orbit 自己调用：笔记在屏幕上显示时，在这台设备上记下是哪一版。", en: "Called by Orbit itself: notes on this device which version of a note stood on the screen." },
  input: shape({ file: fileKey, version: versionDigest }), writes: [writes(reviewSeen, { create: true, fields: ["person", "version"] })],
});

export const stepKinds = {
  ask: { zh: "请人审阅", en: "Asked" }, revise: { zh: "改好了", en: "Revised" }, reopen: { zh: "重新打开", en: "Reopened" }, withdraw: { zh: "撤回", en: "Withdrawn" }, "give-back": { zh: "交还", en: "Gave it back" },
  people: { zh: "调整了审阅人、日期或规则", en: "Changed the people, the day or the rule" }, approve: { zh: "通过", en: "Approved" }, "send-back": { zh: "要求修改", en: "Requested changes" },
  version: { zh: "修改了笔记", en: "Changed the note" }, file: { zh: "移动、归档或删除", en: "Moved, archived or deleted" }, comment: { zh: "评论", en: "Commented" }, reply: { zh: "回复", en: "Replied" },
} as const satisfies Record<string, Name>;
export type StepKind = keyof typeof stepKinds;
export const reviewStep = shape({
  id: text(400), kind: one(stepKinds), at: orNull(moment()), person: orNull(person), agent: orNull(text(80)), round: whole(0, 100_000, { zh: "第几轮；0 是第一次发起之前", en: "Which round; 0 is before the first request" }),
  words: text(limits.reason), version: orNull(versionDigest), opens: orNull(text<Key>(400, { zh: "打开它，例如某段讨论", en: "What it opens, such as a thread" })),
  counts: flag({ zh: "是否计入现在的结果；之前的轮次和无权给出的意见不计入", en: "Whether it counts for how things stand; earlier rounds and answers that nobody was asked for don’t" }),
});
export type ReviewStep = Of<typeof reviewStep>;
export const listSteps = operation({
  id: "review.list-steps", feature: "review.trajectory", does: "read", agent: "may", uses: [files],
  name: { zh: "查看审阅时间线", en: "List the steps of a review" },
  what: { zh: "按时间列出一篇笔记的审阅经过：发起、答复、笔记的修改，以及其中的评论和回复。看不到的来源会单独说明。", en: "Lists what happened to a note under review in order: requests, answers, changes of the note, comments and replies. A source that can’t be read is named." },
  input: shape({ ...targetFields, kinds: maybe(list(one(stepKinds), 20)), limit: maybe(whole(1, limits.atOnce)), before: maybe(text(400, { zh: "更早的：上一页最后一条的 id", en: "Earlier ones: the id of the last step of the page before" })) }),
  output: shape({ steps: list(reviewStep, limits.atOnce), more: flag(), missing: list(shape({ source: text(100), why: text(2_000) }), 10) }),
  refuses: refuses("no-target", "no-note"), replaces: ["team/orbit-identity/operation/review.timeline"], example: { input: { path: "Notes/Plan.md" } },
});

export const handIn = operation({
  id: "review.hand-in", feature: "review.agent-notice", does: "reach", stays: "here", agent: "may", uses: [files],
  name: { zh: "交付并请人核对", en: "Hand in finished work" },
  what: { zh: "Agent 完成工作后调用一次：用一句话总结，列出要看的笔记、任务和决策。笔记会逐篇提交审阅，没能提交的会说明原因；任务和决策只列出，不改变状态。", en: "Called once by an agent that has finished: one sentence of summary with the notes, tasks and decisions to look at. Each note is submitted for review, and one that couldn’t be says why. Tasks and decisions are only named." },
  input: shape({
    summary: text(200, { zh: "一句话总结", en: "One sentence of summary" }), text: maybe(text(10_000, { zh: "详细说明，Markdown", en: "More about it, in Markdown" })),
    notes: maybe(list(notePath, limits.handedIn)), tasks: maybe(list(key("task"), limits.handedIn)), decisions: maybe(list(key("decision"), limits.handedIn)), people: askFields.people,
  }),
  output: shape({ submitted: list(review, limits.handedIn), skipped: list(shape({ note: notePath, why: text(2_000) }), limits.handedIn), message: orNull(key("message")) }),
  refuses: { empty: { zh: "请写一句总结，并列出要看的内容。", en: "Write one sentence of summary and name what there is to look at." }, ...refuses("members-unavailable", "unknown-person") },
  says: ({ summary }, language) => language === "zh" ? `交付：“${summary}”` : `Hand in: "${summary}"`, saysField: "summary", replaces: ["team/orbit-notify/operation/notify.review", "personal/orbit-notify/operation/notify.review"],
  example: { input: { summary: "The rollout plan is ready", notes: ["Notes/Plan.md"] } },
});

const shownWhere = shape({ shown: one({ here: { zh: "已显示", en: "Shown" }, offered: { zh: "已提示，等本人打开", en: "Offered; the person opens it" } }) });
export const openAsk = operation({
  id: "review.open-new", feature: "review.ask", does: "read", agent: "may", when: { workspace: "team" },
  name: { zh: "请人审阅", en: "Ask for a review" },
  what: { zh: "打开一个小窗口，选择由谁审阅、哪天之前、几个人通过才算数；此时还没有写入任何内容。", en: "Opens a small dialog to choose who reviews the note, by when and how many have to approve. Nothing is written yet." },
  input: shape({ ...targetFields, ...askFields, note: maybe(text(limits.note)) }), output: shownWhere, refuses: refuses("no-target", "no-note", "private"), example: { input: { path: "Notes/Plan.md" } },
});
export const askDialog = dialog({
  id: "review.ask", feature: "review.ask", name: { zh: "请人审阅", en: "Ask for a review" }, icon: "user-round-check", size: "small", when: { workspace: "team" }, input: openAsk.input, main: submitReview,
});
export const openWaiting = operation({
  id: "review.open-list", feature: "review.explorer-list", does: "read", agent: "may",
  name: { zh: "在分栏中查看待审阅的笔记", en: "Show notes to review in the panes" },
  what: { zh: "把分栏视图中的文件列表换成等你审阅的笔记；再按一次换回来。", en: "Shows the notes that wait for you in place of the files of a pane; once more brings the files back." },
  input: shape({}), output: shownWhere, example: { input: {}, output: { shown: "here" } },
});

export const enoughApprovals = setting({
  id: "review.enough", feature: "review.several", at: "team/rules", order: 20, type: one(enoughs), normal: "one", for: "team", level: "main", agent: "asks", when: { workspace: "team" },
  words: [{ zh: "审阅 通过 所有人 几个人 规则", en: "review approval everyone required reviewers" }, { zh: "为什么一个人就能通过", en: "why one person can approve a note" }],
  name: { zh: "多人审阅通过规则", en: "Required approvals" }, what: { zh: "设置请求多位成员审阅时的通过条件：任意一人通过即可，或需要每位审阅人都通过。设为“每个人都要通过”后，发起人不能单方面放宽。", en: "Sets how many reviewers must approve when several members are asked: any one reviewer, or everybody. When set to everybody, the requester cannot lower the requirement." },
  says: { one: { zh: "请了几个人审阅时，{一人通过即可}。", en: "When several people review a note, {one approval is enough}." }, every: { zh: "请了几个人审阅时，{每个人都要通过}。", en: "When several people review a note, {everybody has to approve}." } },
});
export const freeProperties = setting({
  id: "review.free-properties", feature: "review.what-counts", type: list(text(100), 50), normal: ["Status", "Reviewer", "updated", "modified"], for: "team", level: "advanced", agent: "asks", at: "writing/reviews", order: 10,
  words: [{ zh: "审阅 属性 通过 重新审阅", en: "review approval properties status" }, { zh: "改了属性为什么要重新审阅", en: "why changing a property needs another review" }],
  name: { zh: "豁免重审的笔记属性", en: "Review-exempt properties" }, what: { zh: "笔记通过审阅后，若仅修改列表中的属性，原有的通过状态继续有效；其他任何内容或属性修改都会标出。留空则任何属性修改都需要重新审阅。", en: "Changes limited to these properties keep an existing approval valid; any other edit is marked as changed since approval. Leave empty to require re-review after any property edit." },
  says: { none: { zh: "通过之后，{任何属性}有修改都要重新审阅。", en: "After an approval, a change of {any property} needs another look." }, one: { zh: "通过之后，只改了属性{<first>}时不必重新审阅。", en: "After approval, only {<first>} can change without another review." }, some: { zh: "通过之后，只改了{<first> 等 <n> 个属性}时不必重新审阅。", en: "After approval, {<first> and <more|other property|other properties>} can change without another review." } },
});

const of = { of: reviews } as const;
export const reviewChanged = event({
  id: "review.changed", feature: "review.flow", name: { zh: "审阅状态已更新", en: "Review updated" },
  ...of, is: "changed", fields: ["requests", "decisions", "asked", "enough", "seats", "rule", "due"], replaces: ["team/orbit-identity/event/orbit-reviews:changed", "personal/orbit-personal/event/orbit-reviews:changed"],
});
export const reviewCreated = event({ id: "review.created", feature: "review.request", name: { zh: "新建审阅", en: "Review started" }, ...of, is: "created" });

const on = itemKind("review");
export const reviewItem = on.item({
  wide: "changes",
  name: { zh: "审阅", en: "Review" }, icon: "file-check",
  fields: {
    title: on.field(text(limits.title), { name: reviewFields.title, in: "title" }),
    note: on.field(text(limits.note), { name: reviewFields.note, in: "text", shown: "set" }),
    reason: on.field(text(limits.reason), { name: reviewFields.reason, in: "text", shown: "set" }),
    path: on.field(notePath, { name: reviewFields.path, in: "advanced" }),
    round: on.field(whole(1, 100_000), { name: reviewFields.round, in: "advanced" }),
  },
  sentences: [{ words: { zh: "{state}", en: "{state}" } }],
  parts: {
    note: on.part({ name: reviewFields.note, place: "centre", order: 50, as: "text", empty: { zh: "没有说明", en: "No note" } }),
    reason: on.part({ name: reviewFields.reason, place: "centre", order: 60, as: "text", empty: { zh: "没有写理由", en: "No reason given" } }),
    changes: on.part({ name: { zh: "有什么变化", en: "What changed" }, place: "centre", order: 100, as: "own" }),
    people: on.part({ name: { zh: "审阅人", en: "Reviewers" }, for: "team", place: "folded", order: 200, as: "own" }),
    comments: on.part({ name: { zh: "评论", en: "Comments" }, place: "folded", order: 300, as: "own" }),
    history: on.part({ name: { zh: "审阅经过", en: "Course of the review" }, place: "folded", order: 400, tab: tabs.history, as: "own", empty: { zh: "还没有记录", en: "No steps yet" } }),
  },
});

export const toBuild = {} as const;

const metrics: readonly Metric[] = [
  { id: "review.requested", name: { zh: "提交审阅", en: "Review requests" }, unit: units.reviews, how: { zh: "提交审阅的次数，修改后再次提交的也算。", en: "How often a note was submitted for review, also again after changes." } },
  { id: "review.approved", name: { zh: "审阅通过", en: "Approved" }, unit: units.reviews, how: { zh: "通过的审阅，算在通过的那一天。被后来的结论取代的不算。", en: "Reviews that ended with Approve, on that day. One that a later verdict replaced doesn’t count." } },
  { id: "review.sent-back", name: { zh: "要求修改", en: "Changes requested" }, unit: units.reviews, how: { zh: "附理由要求修改的审阅，算在提出要求的那一天。被后来的结论取代的不算。", en: "Reviews that ended with Request changes, on that day. One that a later verdict replaced doesn’t count." } },
  { id: "review.waiting", name: { zh: "待审阅的笔记", en: "Waiting for review" }, unit: units.notes, now: true, how: { zh: "现在等待审阅的笔记，包括修改后等待复审的。", en: "Notes that wait for a review now, also those that wait for another one after changes." } },
];

export const reviewBoardKind: KindData = {
  of: "review",
  name: { zh: "审阅", en: "Reviews" },
  icon: "file-check",
  fields: {
    state: { name: { zh: "状态", en: "State" }, can: ["column", "group", "order", "filter"], width: 140 },
    path: { name: reviewFields.path, can: ["column", "order"], width: 200 },
    turn: { name: { zh: "待处理", en: "Turn" }, for: "team", can: ["column", "group", "filter"], width: 130 },
    can: { name: { zh: "可操作", en: "Actions" }, can: ["column"], width: 160 },
    due: { name: { zh: "截止日期", en: "Due date" }, can: ["column", "order", "filter"], width: 120 },
    since: { name: { zh: "更新时间", en: "Updated" }, can: ["column", "order"], width: 120 },
    waiting: { name: { zh: "待审阅", en: "Needs review" }, can: ["filter"] },
    mine: { name: { zh: "待我审阅", en: "My turn" }, for: "team", can: ["filter"] },
    olderApproved: { name: { zh: "30 天前已通过", en: "Approved over 30d ago" }, can: ["filter"] },
  },
  chips: {
    waiting: { name: { zh: "待审阅", en: "Needs review" }, tone: "warn", filters: { waiting: [true] } },
    mine: { name: { zh: "待我审阅", en: "My turn" }, for: "team", filters: { mine: [true] } },
    approved: { name: { zh: "近 30 天已通过", en: "Approved (30d)" }, filters: { state: ["approved"] } },
  },
  views: {
    list: { layout: "list", group: "state", order: [{ field: "state" }, { field: "since", direction: "desc" }], fields: ["state", "turn", "can", "since"], done: 0 },
    table: { layout: "table", group: "state", order: [{ field: "state" }, { field: "since", direction: "desc" }], fields: ["state", "path", "turn", "due", "can", "since"], done: 0 },
    columns: { layout: "columns", group: "state", order: [{ field: "since", direction: "desc" }], fields: ["turn", "due", "can"], done: "all" },
  },
  states: { done: { olderApproved: [true] }, canceled: { state: ["withdrawn"] } },
};

export const reviewModule = contract({
  id: "review", name: { zh: "审阅", en: "Reviews" },
  what: { zh: "跟踪 Agent 或你修改后的笔记审阅状态，按版本通过、要求修改，并自动发现通过后的变动。", en: "Tracks review rounds on a note by its lasting file key, approves one version, requests changes with a reason, and flags later edits without Git." },
  needs: [detailModule, documentModule, editorModule], uses: [files, noteLinks], collections: [reviews, reviewSeen, reviewTexts], reads: [registeredFiles, threads, comments],
  operations: { approveReview, checkReview, giveBackReview, handIn, importTeam: oldReviewWriter.team, importSolo: oldReviewWriter.solo, keepSeen, listReviews, listSteps, openReview, openWaiting, openAsk, reopenReview, reviseReview, sendBackReview, submitReview, updateReview, withdrawReview },
  settings: [enoughApprovals, freeProperties],
  events: [reviewChanged, reviewCreated],
  gives: [
    command(approveReview, { needs: "note", icon: "check-circle" }),
    askDialog,
    give(boardKinds, { id: "review.board", feature: "board.kinds", data: reviewBoardKind }),
    give(counted, { id: "review.counted", feature: "metrics.personal-reviews", data: { metrics } }),
    give(draftPlaces, { id: "review.draft-place", feature: "editor.find-drafts", data: { module: "review" } }),
    give(items, { id: "review.item", feature: "detail.item", data: reviewItem }),
    give(startsWithOrbit, { id: "review.line", feature: "review.line", data: null }),
    reviewLink,
    give(oldKinds, { id: "review.old", feature: "review.legacy", data: { feature: "review.legacy" } }),
    command(openWaiting, { icon: "list-checks", replaces: ["team/orbit-split-explorer/command/show-review", "personal/orbit-split-explorer/command/show-review"] }),
    command(openAsk, { needs: "note", icon: "user-round-check" }),
    way("menu", openAsk, { at: "file", group: "change", icon: "user-round-check", menuGroup: 2, menuOrder: 35 }),
    give(reference, { id: "review.reference", feature: "lifecycle.reference-registry", data: {} }),
    command(reopenReview, { needs: "note", icon: "rotate-ccw" }),
    command(submitReview, { needs: "note", icon: "file-check" }),
    way("menu", submitReview, { at: "file", group: "change", icon: "file-check", menuGroup: 2, menuOrder: 40 }),
    give(itemRules, { id: "review.talk", feature: "comment.in-item", data: { kind: "review" } }),
    give(ties, { id: "review.ties", feature: "task.prerequisites", data: { kind: "review" } }),
    give(waitingPoint, { id: "review.waiting", feature: "inbox.review-actions", data: {} }),
  ],
  labels: { ...reviewFields, ...reviewStates },
  skill: {
    zh: "修改完笔记请用户审阅时调用 review.submit；一次交付多篇笔记、任务和决策时用 review.hand-in。若用户要求修改，用 review.check 读取理由，修改后再调用 review.revise。用 review.list 查看所有审阅状态。绝不替用户调用 review.approve、review.send-back 或 review.reopen。",
    en: "After editing a note for the user to check, call review.submit; to hand in several notes, tasks and decisions at once, call review.hand-in once. If he requests changes, read the reason with review.check, edit the note, and call review.revise. Use review.list to inspect open reviews. Never attempt review.approve, review.send-back or review.reopen.",
  },
});
