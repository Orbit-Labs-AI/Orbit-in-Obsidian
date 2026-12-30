import type { ReviewCheckOutput } from "../../contracts/review.ts";
import type { Context, Day, Name, Stay } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import type { Names } from "./names.ts";
import { formatDay } from "../../ui/index.ts";

/** Who looks: the same review says something else to whoever asked, to whoever is asked and to everybody else. */
export const lookerOf = (context: Context, stay: Stay, names: Names): Looker => ({ me: stay.me, solo: stay.workspace.kind === "solo", today: localDay(context.now()) as Day, nameOf: person => names.of(person), agentOf: (person, agent) => names.of(person, agent) });

export interface Looker { readonly me: string; readonly solo: boolean; readonly today: Day; nameOf(person: string): Name; agentOf(person: string, agent: string): Name }
export type Standing = Pick<ReviewCheckOutput, "state" | "people" | "turn" | "askedBy" | "due" | "approvedVersion" | "reason"> & { readonly seats?: ReviewCheckOutput["seats"] };
export interface Told { readonly words: Name; readonly with: Readonly<Record<string, string | Name>> }

const SHOWN = 3;
/** A Latin name keeps its distance from the Chinese words around it. */
const apart = (name: string): string => name.replace(/^(?=[!-~])/, " ").replace(/(?<=[!-~])$/, " ");
export function peopleOf(all: readonly string[], { me, nameOf }: Pick<Looker, "me" | "nameOf">): Name {
  const sorted = all.toSorted((a, b) => Number(b === me) - Number(a === me)), shown = sorted.length > SHOWN ? sorted.slice(0, SHOWN - 1) : sorted, more = sorted.length - shown.length;
  const zh = shown.map(one => one === me ? "你" : nameOf(one).zh).join("、"), en = [...shown.map(one => one === me ? "you" : nameOf(one).en), ...more ? [`${more} others`] : []];
  return { zh: more ? `${apart(zh).trimEnd()} 等 ${all.length} 人` : apart(zh), en: en.length > 1 ? `${en.slice(0, -1).join(", ")} and ${en.at(-1)}` : en[0] ?? "" };
}
/** Which seat is filled by whom and which one waits for whom, in one line. */
export function seatsSentence(seats: Standing["seats"] | undefined, looker: Pick<Looker, "me" | "nameOf">): Name | null {
  if (!seats?.length) return null;
  const named = (all: readonly string[]) => { const one = peopleOf(all, looker); return { zh: one.zh.trim(), en: one.en }; };
  const zh = seats.map(seat => {
    const filled = named(seat.filled).zh, waiting = named(seat.waiting).zh;
    if (seat.filled.length >= seat.count) return `${seat.role}：${filled} 已通过`;
    if (seat.filled.length > 0) return waiting ? `${seat.role} ${seat.filled.length}/${seat.count}：${filled} 已通过；等待 ${waiting}` : `${seat.role} ${seat.filled.length}/${seat.count}：${filled} 已通过`;
    return waiting ? `${seat.role}：等待 ${waiting}` : `${seat.role}：等待指派`;
  }).join("；");
  const en = seats.map(seat => {
    const filled = named(seat.filled).en, waiting = named(seat.waiting).en;
    if (seat.filled.length >= seat.count) return `${seat.role}: approved by ${filled}`;
    if (seat.filled.length > 0) return waiting ? `${seat.role} ${seat.filled.length}/${seat.count}: approved by ${filled}; waiting for ${waiting}` : `${seat.role} ${seat.filled.length}/${seat.count}: approved by ${filled}`;
    return waiting ? `${seat.role}: waiting for ${waiting}` : `${seat.role}: waiting for someone`;
  }).join("; ");
  return { zh, en };
}
function askerOf({ askedBy }: Standing, looker: Looker): Name | null {
  if (!askedBy) return null;
  const { person, agent } = askedBy, his = looker.solo || person === looker.me;
  if (agent) {
    const { zh, en } = looker.agentOf(person, agent);
    return his && en === "Agent" ? { zh: "你的 Agent ", en: "Your agent" } : { zh: apart(zh), en };
  }
  return his ? null : peopleOf([person], looker);
}
function dayOf(day: Day, today: Day): Name {
  const [zh, en] = (["zh", "en"] as const).map(language => formatDay(day, language, { base: today, relative: day >= today }));
  return { zh: zh!, en: en!.replace(/^To(?=day$|morrow$)/, "to") };
}

const waits = {
  asked: [{ zh: "{who}请你审阅。", en: "{who} asks you to review this." }, { zh: "{who}请你审阅，{day}截止。", en: "{who} asks you to review this by {day}." }],
  again: [{ zh: "{who}已修改，请你再看一次。", en: "{who} has revised this and asks you to look again." }, { zh: "{who}已修改，请你再看一次，{day}截止。", en: "{who} has revised this and asks you to look again by {day}." }],
  mine: [{ zh: "等你审阅。", en: "Waiting for your review." }, { zh: "等你审阅，{day}截止。", en: "Waiting for your review by {day}." }],
  mineAgain: [{ zh: "已修改，等你再看一次。", en: "Revised, waiting for you to look again." }, { zh: "已修改，等你再看一次，{day}截止。", en: "Revised, waiting for you to look again by {day}." }],
  others: [{ zh: "等待{people}审阅。", en: "Waiting for {people} to review this." }, { zh: "等待{people}审阅，{day}截止。", en: "Waiting for {people} to review this by {day}." }],
  partly: [{ zh: "等待{people}审阅，已由{done}通过。", en: "Waiting for {people}, approved by {done}." }, { zh: "等待{people}审阅，{day}截止，已由{done}通过。", en: "Waiting for {people} by {day}, approved by {done}." }],
} as const satisfies Record<string, readonly [without: Name, by: Name]>;
const says = {
  nobody: { zh: "没有人可以审阅了，请另请一位。", en: "Nobody is left to review this. Ask somebody else." },
  nobodyElse: { zh: "没有人可以审阅了，等{who}另请一位。", en: "Nobody is left to review this until {who} asks somebody else." },
  back: { zh: "{who}要求修改。", en: "Changes requested by {who}." }, backFor: { zh: "{who}要求修改，等{turn}处理。", en: "Changes requested by {who}, waiting for {turn}." },
  backWhy: { zh: "{who}要求修改：{reason}", en: "Changes requested by {who}: {reason}" }, backForWhy: { zh: "{who}要求修改，等{turn}处理：{reason}", en: "Changes requested by {who}, waiting for {turn}: {reason}" },
  approved: { zh: "{who}已通过。", en: "Approved by {who}." }, before: { zh: "{who}在旧版 Orbit 中通过，没有记下是哪一版。", en: "Approved by {who} in an older Orbit, which didn’t note the version." },
  changed: { zh: "{who}通过之后，笔记有修改。", en: "Approved by {who}, changed since." },
} as const satisfies Record<string, Name>;

/** One sentence: how the review stands and whose turn it is, for the one who looks. Where the reason stands below it in full, it isn't said twice. */
export function toldOf(now: Standing, looker: Looker, { reason: why = true }: { readonly reason?: boolean } = {}): Told | null {
  const { state, turn } = now, { me, solo } = looker, named = (all: readonly string[]) => peopleOf(all, looker);
  const who = (is: Standing["people"][number]["is"]) => solo ? [me] : now.people.filter(one => one.is === is).map(one => one.person);
  if (!state || state === "withdrawn") return null;
  if (state === "approved") return { words: now.approvedVersion ? says.approved : says.before, with: { who: named(who("approved")) } };
  if (state === "changed") return { words: says.changed, with: { who: named(who("changed")) } };
  if (state === "sent-back") {
    const by = who("sent-back"), reason = !why || by.length > 1 ? "" : now.reason.trim(), whose = turn.length > 0;
    return { words: reason ? whose ? says.backForWhy : says.backWhy : whose ? says.backFor : says.back, with: { who: named(by), turn: named(turn), reason } };
  }
  const own = now.people.find(one => one.person === me), asked = askerOf(now, looker), day = now.due;
  const wait = (which: keyof typeof waits, values: Told["with"]): Told => ({ words: waits[which][day ? 1 : 0], with: { ...values, ...day && { day: dayOf(day, looker.today) } } });
  if (solo || turn.includes(me) && (own?.is === "waiting" || own?.is === "changed")) {
    const again = state === "revised" || own?.is === "changed";
    return asked && own?.is !== "changed" ? wait(again ? "again" : "asked", { who: asked }) : wait(again ? "mineAgain" : "mine", {});
  }
  if (!turn.some(one => now.people.some(({ person, is }) => person === one && is !== "left"))) return turn.includes(me) ? { words: says.nobody, with: {} } : { words: says.nobodyElse, with: { who: named(turn) } };
  const done = who("approved");
  return done.length ? wait("partly", { people: named(turn), done: named(done) }) : wait("others", { people: named(turn) });
}

/** The day alone, for a row that already names who asks and what for. */
export const dueToldOf = (due: Day | null, { today }: Pick<Looker, "today">): Told | null => due ? { words: { zh: "{day}截止。", en: "Due {day}." }, with: { day: dayOf(due, today) } } : null;

export function shortToldOf(now: Standing, looker: Looker): Told | null {
  const { state, turn } = now, { me, solo } = looker, named = (all: readonly string[]) => peopleOf(all, looker);
  const who = (is: Standing["people"][number]["is"]) => solo ? [me] : now.people.filter(one => one.is === is).map(one => one.person);
  if (!state || state === "withdrawn") return null;
  if (state === "sent-back") return { words: { zh: "{who}要求修改", en: "{who} asks for changes" }, with: { who: named(who("sent-back")) } };
  if (state === "approved") return { words: { zh: "{who}已通过", en: "Approved by {who}" }, with: { who: named(who("approved")) } };
  if (state === "changed") return { words: { zh: "通过后有修改", en: "Changed since approval" }, with: {} };
  if (solo || turn.includes(me)) return { words: { zh: "等你审阅", en: "Waiting for you" }, with: {} };
  if (!turn.length) return { words: { zh: "需另请审阅人", en: "Needs a reviewer" }, with: {} };
  return { words: { zh: "等{people}审阅", en: "Waiting for {people}" }, with: { people: named(turn) } };
}
