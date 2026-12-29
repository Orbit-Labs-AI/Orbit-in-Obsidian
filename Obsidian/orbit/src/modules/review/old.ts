import type { OldKind, OldSource, Reading } from "../../contracts/old-records.ts";
import { oldLineIn, oldReviewWriter, reviewKeyOf, reviewLimits, type ReviewDecision, type ReviewRequest, reviews } from "../../contracts/review.ts";
import { digest, type Key } from "../../kernel/index.ts";
import { readYaml } from "../../shared/markdown/yaml-read.ts";
import { plain, timeOf, UUID } from "../../shared/old.ts";
import { histories, oldVersions, type OldEvent } from "../../shared/old-journal.ts";

type Steps = { requests: ReviewRequest[]; decisions: ReviewDecision[] };
const unread = { zh: "旧审阅的笔记、审阅人或结论无法核实，已保留原文。", en: "The note, reviewer or verdict of this old review could not be verified. The original is kept." };
const note = (path: string, event?: string) => !event && /\.md$/i.test(path) && !/^(?:Collaboration|Agent\/collaboration|Orbit\/data)\//i.test(path);
const properties = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;
const date = (value: unknown) => {
  const at = typeof value === "string" ? timeOf(value) : NaN;
  return Number.isFinite(at) ? new Date(at).toISOString() : "";
};
function people(source: OldSource, names: unknown) {
  const list = Array.isArray(names) ? names : typeof names === "string" ? names.split(/[\s、,]+/) : [];
  return [...new Set(list.flatMap(name => typeof name === "string" && name !== "agent" && name.trim() ? source.person(name) ?? [] : []))];
}
function entry(seed: string, round: number, by: string, at: string) {
  return { id: digest(seed), by, at, round, version: "", versionAt: 0 };
}

function journal(source: OldSource, file: Key<"file">, group: OldEvent[], ballots: Map<string, OldEvent[]>): Steps | null {
  const state = oldVersions(group), first = state?.roots[0], root = first?.patch;
  if (!state || state.roots.length !== 1 || state.conflicts.size || !first || !root || group.some(e => !date(e.at)) ||
    typeof root.title !== "string" || !root.title.startsWith("审阅：") || root.allowOther !== false ||
    !Array.isArray(root.options) || root.options.map(o => plain(o) && o.id).join(",") !== "approve,revise" || typeof root.rationale !== "string") return null;
  const link = /^审阅 \[\[([^|\]]+)(?:\|[^\]]*)?\]\](?: · round:(\d+):(pending|revised):\S*)?/.exec(root.rationale);
  if (!link || source.file(link[1]!.replace(/\.md$/i, "") + ".md", first.at) !== file) return null;
  const names = new Set(group.flatMap(e => Array.isArray(e.patch.eligible) ? e.patch.eligible : []));
  let eligible = people(source, root.eligible), round = Number(link[2] ?? 1);
  if (!Number.isSafeInteger(round) || round < 1 || round > 100_000 || !eligible.length) return null;
  const votes = new Map<string, OldEvent[]>();
  for (const name of names) {
    if (typeof name !== "string") continue;
    const person = source.person(name), history = ballots.get(first.entityId + "--" + name);
    if (!person || !history) continue;
    const ballot = oldVersions(history);
    if (!ballot || ballot.conflicts.size || ballot.values.decisionId !== first.entityId ||
      history.some(e => e.actor !== name || !date(e.at) || e.patch.decisionId !== undefined && e.patch.decisionId !== first.entityId)) return null;
    votes.set(person, history.filter(e => e.patch.withdrawn || e.patch.choices).sort((a, b) => timeOf(b.at) - timeOf(a.at) || a.id.localeCompare(b.id)));
  }
  const requests: ReviewRequest[] = [], decisions: ReviewDecision[] = [];
  function answer(by: string, choice: "approve" | "revise", until?: string) {
    const since = requests.at(-1)?.at;
    if (!since || !eligible.includes(by)) return false;
    const vote = votes.get(by)?.find(e => date(e.at) >= since && (!until || date(e.at) <= until));
    if (!vote || vote.patch.withdrawn || !Array.isArray(vote.patch.choices) || vote.patch.choices.length !== 1 || vote.patch.choices[0] !== choice) return false;
    decisions.push({ ...entry(vote.id, round, by, date(vote.at)), kind: choice === "approve" ? "approve" : "send-back", reason: "", supersedes: [] });
    return true;
  }
  function outstanding(until?: string) {
    if (decisions.at(-1)?.round !== round) for (const person of eligible) answer(person, "revise", until);
  }
  const ordered = group.toSorted((a, b) => a === first ? -1 : b === first ? 1 : timeOf(a.at) - timeOf(b.at) || a.id.localeCompare(b.id));
  for (const step of ordered) {
    const at = date(step.at), by = step.actor && source.person(step.actor);
    if (!by) return null;
    if (step !== first && step.patch.status === "open") outstanding(at);
    if (step.patch.eligible !== undefined) eligible = people(source, step.patch.eligible);
    if (step === first || step.patch.status === "open") {
      const prior = decisions.at(-1);
      if (step !== first && prior?.round !== round) continue;
      if (step !== first && ++round > 100_000) return null;
      const revise = step === first ? link[3] === "revised" : prior?.kind === "send-back";
      requests.push({ ...entry(step.id, round, by, at), kind: revise ? "revise" : step === first ? "submit" : "reopen", agent: null, note: "" });
    } else if (step.patch.status === "closed") {
      const choice = step.patch.outcome;
      if (choice !== "approve" && choice !== "revise" || !answer(by, choice, at)) return null;
    }
  }
  outstanding();
  return { requests, decisions };
}

function fromNote(source: OldSource, props: Record<string, unknown>, line: string, asked: string[], legacy: boolean): Steps | null {
  const solo = source.edition === "personal", raw = props.orbit_review;
  const state = solo || legacy ? props.status === "review" && (!raw || raw === "approved") ? "pending" : raw
    : line.includes("已审阅通过") ? "approved" : line.includes("要求修改") ? "changes-requested" : line.includes("已修改") ? "revised" : "pending";
  const round = Number(props.orbit_review_round ?? 1);
  if (!Number.isSafeInteger(round) || round < 1 || round > 100_000) return null;
  if (state === "pending" || state === "revised") {
    return { requests: [{ ...entry("request", round, "", ""), kind: state === "revised" ? "revise" : "submit", note: "", agent: null }], decisions: [] };
  }
  if (state !== "approved" && state !== "changes-requested") return null;
  const actor = / · (\S+) (?:已审阅通过|要求修改)/.exec(line)?.[1];
  const by = solo ? source.person("me") : actor ? source.person(actor) : asked.length === 1 ? asked[0] : null;
  if (!by || !solo && !asked.includes(by)) return null;
  const at = date(props.orbit_reviewed);
  return { requests: [], decisions: [{ ...entry("verdict", round, by, at), kind: state === "approved" ? "approve" : "send-back", reason: "", supersedes: [] }] };
}

export const takeReview: typeof oldReviewWriter.take = (tx, item) => {
  const key = reviews.key.review.check(item.key, "key"), here = tx.visible.get(reviews, key) ?? tx.visible.deleted(reviews, key);
  if (here && (!here.$.made.old || !here.$.last.old)) return "review";
  const values = item.record.values;
  if (!plain(values) || [values.requests, values.decisions].some(steps => !Array.isArray(steps) || steps.some(step => !plain(step) || step.version !== "" || step.versionAt !== 0))) return "review";
  return oldReviewWriter.take(tx, item);
};

export const oldReviews: OldKind<typeof reviews> = {
  feature: "review.legacy", writer: oldReviewWriter,
  accepts: (_, event) => event === "decision",
  inspects: (path, event) => event === "ballot" || note(path, event),
  personalNote: text => {
    const header = properties.exec(text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"))?.[1];
    return !!header && /^(?:orbit_review:|status:.*review)/m.test(header) && !/^(?:orbit_reviewers|Reviewer):/m.test(header);
  },
  async *read(source): AsyncGenerator<Reading<typeof reviews>> {
    const decisions = await histories(source, "decision"), ballots = await histories(source, "ballot");
    for await (const { path, text } of source.files(note)) {
      if (!text.includes("orbit_review") && !text.includes("Agent 撰写") && !(source.edition === "personal" && /^status:.*review/m.test(text))) continue;
      const raw = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), header = properties.exec(raw)?.[1];
      const props = header ? readYaml(header).values : {}, where = oldLineIn(raw), line = where ? raw.slice(where.from, where.to) : "";
      const mine = source.private(path);
      const problem = { private: mine, unread: true, remark: { is: "damaged", says: unread, path, words: text } };
      if (!props) { yield problem; continue; }
      const solo = source.edition === "personal", legacy = props.origin === "agent" && Object.hasOwn(props, "orbit_reviewers");
      if (solo ? !props.orbit_review && props.status !== "review" : !legacy && !line) continue;
      const asked = solo ? [] : people(source, props.Reviewer ?? props.orbit_reviewers);
      const id = /\|orbit-review-([0-9a-f-]+)/i.exec(line)?.[1] ?? (legacy ? props.orbit_review_decision : undefined);
      await source.ensure?.(path, "");
      const file = source.file(path, "");
      if (!file || !solo && !asked.length || asked.length > reviewLimits.people) { yield problem; continue; }
      const steps = id ? typeof id === "string" && UUID.test(id) && journal(source, file, decisions.get(id) ?? [], ballots)
        : fromNote(source, props, line, asked, legacy);
      if (!steps || steps.requests.length > reviewLimits.entries || steps.decisions.length > reviewLimits.entries) { yield problem; continue; }
      const last = [...steps.requests, ...steps.decisions].sort((a, b) => b.at.localeCompare(a.at))[0];
      yield { key: reviewKeyOf(file), private: mine, record: {
        from: source.edition + ":review", place: path, ...(last?.at && { at: last.at }), ...(last?.by && { by: { person: last.by } }),
        values: { file, ...steps, asked, enough: "one" },
      } };
    }
  },
};
