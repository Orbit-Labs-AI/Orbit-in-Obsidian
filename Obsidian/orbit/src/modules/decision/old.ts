import { decisions, oldDecisionWriter, wordingOf, type Cast, type Option, type Point, type Related } from "../../contracts/decision.ts";
import type { OldKind, OldSource, Reading } from "../../contracts/old-records.ts";
import { priorities, type Priority } from "../../contracts/task.ts";
import { digest, type Day, type OldRecord, type Values } from "../../kernel/index.ts";
import { plain, timeOf, UUID } from "../../shared/old.ts";
import { adminReceipts, login, purges, validAdminReceipt, validEntityId, validId, type AdminReceipt } from "../../shared/old-discussion.ts";
import { histories, oldAuthor, oldVersions, type OldEvent } from "../../shared/old-journal.ts";

const choice = /^Orbit\/data\/choices\/([0-9a-f-]+)\.json$/;
const teamFile = /^(?:Collaboration|Agent\/collaboration)\/(?:team\/)?team\.json$/;
const admin = (path: string, event?: string) => event === "admin:decision" && adminReceipts.test(path);
const flags = /^(?:Collaboration|Agent\/collaboration)\/(?:log\/)?flags\/.+\.json$/;
const unread = { zh: "旧决策或选票不完整，已保留原文供核对。", en: "This decision or ballot is incomplete. Its original text is kept to check." };
const pendingPack = { en: "Part of this decision is missing. Wait for the event pack before importing it.", zh: "这项决策的记录不完整，请等事件包到达后再导入。" };
const holdValues: RecordValues = { question: "", several: false, own: false, majority: false, archived: false, background: "", reason: "", priority: "none", missingPack: true };
const asText = (value: unknown) => typeof value === "string" ? value : "";
const validTime = (value: unknown): value is string => typeof value === "string" && Number.isFinite(timeOf(value));
const latestAt = (list: readonly OldEvent[], fallback: string) =>
  list.reduce((latest, event) => validTime(event.at) && (!validTime(latest) || timeOf(event.at) > timeOf(latest)) ? event.at : latest, fallback);
type Row = Reading<typeof decisions>;
type Snapshot = OldRecord<typeof decisions>;
type RecordValues = Values<typeof decisions>;
type Mark = { at: string; actor: string; flag: string; choice: string; deadline: string };

function problem(path: string, words: string, id?: string): Row {
  return { remark: { is: "decision", says: unread, path, words, ...(id && { id }) }, unread: true };
}

async function definition(value: Record<string, unknown>, source: OldSource, at: string, skipped: string[]): Promise<RecordValues | null> {
  if (!asText(value.title).trim() || !Array.isArray(value.options)) return null;
  const options: Option[] = [], points: Point[] = [];
  for (const raw of value.options) {
    if (!plain(raw) || !asText(raw.id) || !asText(raw.label) || options.some(one => one.id === raw.id)) return null;
    const id = asText(raw.id);
    options.push({ id, words: asText(raw.label) });
    for (const side of ["for", "against"] as const) {
      for (const words of asText(side === "for" ? raw.pros : raw.cons).split(/\r?\n/).filter(Boolean)) {
        points.push({ id: digest(JSON.stringify([id, side, words, points.length])), option: id, side, words });
      }
    }
  }
  const related = new Set<Related>();
  const task = (v: unknown) => { if (typeof v === "string" && UUID.test(v)) related.add(`task:${v}`); };
  const pages = new Set<string>();
  const page = (v: unknown) => { if (typeof v === "string" && v) pages.add(v); };
  task(value.taskId);
  if (plain(value.links)) {
    if (Array.isArray(value.links.tasks)) value.links.tasks.forEach(task);
    if (Array.isArray(value.links.notes)) value.links.notes.forEach(page);
  } else if (Array.isArray(value.links)) for (const link of value.links) {
    if (!plain(link)) continue;
    if (link.kind === "task") task(link.target);
    if (link.kind === "page") page(link.target);
    if (link.kind === "decision" && typeof link.target === "string" && UUID.test(link.target)) related.add(`decision:${link.target}`);
  }
  for (const path of pages) {
    if (!source.private(path)) await source.ensure?.(path, at);
    const key = source.file(path, at);
    if (key && !source.private(path)) related.add(key);
    else skipped.push(path);
  }
  const voters: string[] = [];
  if (Array.isArray(value.eligible)) for (const login of value.eligible) {
    const person = typeof login === "string" && source.person(login);
    if (!person) return null;
    voters.push(person);
  }
  const question = asText(value.title), several = value.mode === "multiple", own = value.allowOther === true;
  const choice = asText(value.chosenId || value.outcome);
  if (choice && !options.some(option => option.id === choice) && !(choice === "other" && own)) return null;
  const priority = asText(value.priority);
  return {
    question, several, own, options, points, voters, related: [...related], majority: false,
    archived: value.status === "archived", background: asText(value.context), reason: asText(value.rationale),
    priority: Object.hasOwn(priorities, priority) ? priority as Priority : "none",
    ...(validTime(value.closesAt) && { closes: value.closesAt }),
    ...(typeof value.quorum === "number" && value.quorum > 0 && { quorum: value.quorum }),
    ...(/^\d{4}-\d\d-\d\d$/.test(asText(value.revisitAt)) && { again: value.revisitAt as Day }),
    ...(choice && { outcome: {
      wording: wordingOf({ question, options, several, own }),
      options: choice === "other" ? [] : [choice], ...(choice === "other" && { words: asText(value.outcomeOtherText) }),
    } }),
  };
}

async function personal(source: OldSource, path: string, text: string, skipped: string[]): Promise<Row> {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return problem(path, text); }
  if (!plain(raw) || raw.schema !== 1 || typeof raw.id !== "string" || !UUID.test(raw.id) || raw.id !== choice.exec(path)?.[1] ||
    !validTime(raw.createdAt) || !validTime(raw.updatedAt) || raw.status === "settled" && !raw.chosenId) return problem(path, text);
  const values = await definition(raw, source, raw.createdAt, skipped);
  if (!values) return problem(path, text);
  const person = source.person("me"), by = person ? { by: { person } } : {};
  return { key: `decision:${raw.id}`, record: {
    from: "personal:choice", place: path, ...by, at: raw.updatedAt, made: { ...by, at: raw.createdAt }, values,
    ...(typeof raw.rev === "number" && raw.rev > 0 && { rev: raw.rev }),
  }, ...(raw.deleted === true && { deletedAt: raw.updatedAt }) };
}

function ballot(source: OldSource, id: string, group: OldEvent[], values: RecordValues, since: number) {
  const state = oldVersions(group), head = state?.heads[0], v = state?.values;
  if (!head || !v || state!.conflicts.size || !head.actor || v.decisionId !== id || !Array.isArray(v.choices) ||
    group.some(e => e.entityId !== id + "--" + e.actor || e.actor !== head.actor || !validTime(e.at))) return;
  const person = source.person(head.actor);
  if (!person || values.voters?.length && !values.voters.includes(person)) return;
  const options = v.withdrawn ? [] : v.choices.filter(c => c !== "other");
  if (options.some(id => !values.options?.some(one => one.id === id))) return;
  const cast: Cast = {
    at: head.at, options, labels: options.map(id => values.options!.find(o => o.id === id)!.words),
    wording: timeOf(head.at) < since ? "earlier" : wordingOf({ ...values, options: values.options ?? [] }),
    ...(v.choices.includes("other") && !v.withdrawn && { words: asText(v.otherText) }),
  };
  return { person, cast, head };
}

export const oldDecisions: OldKind<typeof decisions> = {
  feature: "decision.record", writer: oldDecisionWriter,
  accepts: (path, event) => event === "decision" || event === "ballot" || choice.test(path) || flags.test(path) || purges.test(path) || admin(path, event),
  inspects: path => teamFile.test(path),
  async *read(source) {
    let breaker = "";
    const marks = new Map<string, Mark[]>(), skipped: string[] = [];
    const receipts = new Map<string, AdminReceipt & { path: string; words: string }>();
    const removed = new Map<string, { at: string; actor: string; path: string; words: string }>();
    function *missingLinks() {
      for (const path of skipped.splice(0)) yield { private: true, waiting: true, remark: { is: "link", path, says: { zh: "决策已保留，但不能附上这篇笔记的链接。", en: "This note could not be linked to the earlier decision." } } };
    }
    for await (const { path, text } of source.files((path, event) => admin(path, event) || !event && (choice.test(path) || flags.test(path) || teamFile.test(path) || purges.test(path)))) {
      if (choice.test(path)) { yield await personal(source, path, text, skipped); yield* missingLinks(); continue; }
      let f: unknown;
      try { f = JSON.parse(text); } catch { yield problem(path, text); continue; }
      if (adminReceipts.test(path)) {
        if (!validAdminReceipt(f, "decision") || !path.endsWith("/" + f.event + ".json")) { yield problem(path, text); continue; }
        receipts.set(f.event, { ...f, path, words: text });
        continue;
      }
      if (purges.test(path)) {
        if (!plain(f) || f.schema !== 1 || !validId(f.id) || !path.endsWith("/" + f.id + ".json") || !login(f.actor) ||
          !validTime(f.at) || !Array.isArray(f.entities) || !f.entities.length ||
          !f.entities.every(entry => Array.isArray(entry) && entry.length === 2 && validEntityId(entry[0], entry[1]))) {
          yield problem(path, text); continue;
        }
        for (const [kind, id] of f.entities) if (kind === "decision") {
          const older = removed.get(id);
          if (!older || timeOf(older.at) < timeOf(f.at)) removed.set(id, { path, words: text, at: f.at, actor: f.actor });
        }
        continue;
      }
      if (teamFile.test(path)) {
        if (plain(f) && f.schema === 1 && typeof f.tieBreaker === "string") breaker = f.tieBreaker;
        else yield problem(path, text);
        continue;
      }
      if (!plain(f) || f.schema !== 1 || !Array.isArray(f.entities) || !validTime(f.at) || typeof f.actor !== "string") {
        yield problem(path, text); continue;
      }
      for (const entry of f.entities) {
        if (!Array.isArray(entry) || entry[0] !== "decision" || typeof entry[1] !== "string") continue;
        const list = marks.get(entry[1]) ?? [];
        list.push({ at: f.at, actor: f.actor, flag: asText(f.flag), choice: asText(f.choice), deadline: asText(f.deadline) });
        marks.set(entry[1], list);
      }
    }
    const votes = new Map<string, OldEvent[][]>();
    for (const [key, group] of await histories(source, "ballot")) {
      const id = key.split("--")[0]!, list = votes.get(id) ?? [];
      list.push(group);
      votes.set(id, list);
    }
    for (const [id, events] of await histories(source, "decision")) {
      const state = oldVersions(events), first = state?.roots[0], last = state?.heads[0];
      const original = () => problem(events[0]!.path, events.map(e => e.text).join("\n"), id);
      if (!first || !last || !state || !UUID.test(id) || state.roots.length !== 1 || state.conflicts.size ||
        !first.actor || !source.person(first.actor) || !validTime(first.at) || !validTime(last.at)) { yield original(); continue; }
      const flagsOf = (marks.get(id) ?? []).sort((a, b) => timeOf(a.at) - timeOf(b.at));
      const archived = flagsOf.some(f => f.flag === "archived");
      const extension = flagsOf.findLast(f => f.flag === "extension" && validTime(f.deadline));
      const input = state.values, closed = input.status === "closed";
      const data = await definition(input, source, first.at, skipped);
      yield* missingLinks();
      if (!data || (closed && !data.outcome)) { yield original(); continue; }
      const { outcome, ...body } = data;
      const values: RecordValues = {
        ...body, archived, ...(extension && { closes: extension.deadline }),
        ...(!closed && input.status === "open" && { asked: first.at }),
      };
      const delegated = new Map<string, string>();
      for (const event of events) {
        const mark = receipts.get(event.id);
        if (mark && event.parents.length && mark.entityId === id && mark.at === event.at && mark.owner === event.actor &&
          mark.owner === first.patch.owner && mark.owner === first.actor && source.person(mark.admin)) {
          delegated.set(event.id, mark.admin);
          receipts.delete(event.id);
        }
      }
      const signed = (event: OldEvent) => delegated.has(event.id) ? { ...event, actor: delegated.get(event.id)! } : event;
      const since = events.reduce((at, e) => ["title", "options", "mode", "allowOther"].some(name => name in e.patch)
        ? Math.max(at, timeOf(e.at)) : at, 0);
      const tie = flagsOf.findLast(f => f.flag === "tiebreak");
      const tiePerson = !closed && tie ? source.person(tie.actor) : null;
      const validTie = Boolean(tie && tiePerson && tie.actor === (breaker || first.actor) && timeOf(tie.at) > since &&
        values.options?.some(option => option.id === tie.choice));
      const holdMissingPack = Boolean(
        source.incompleteJournal && !closed && !validTie && input.status === "open" && !outcome
        && values.closes && source.now && timeOf(values.closes) <= source.now(),
      );
      const recordValues: RecordValues = holdMissingPack ? { ...values, missingPack: true } : values;
      const snapshot = { from: "team:decision", place: first.path, made: oldAuthor(source, first) };
      const recordAt = latestAt(events, last.at);
      const record: Snapshot = { ...snapshot, ...oldAuthor(source, signed(last)), ...(validTime(recordAt) && timeOf(recordAt) > 0 && { at: recordAt }), rev: 1, values: recordValues };
      const also: Snapshot[] = [];
      const ballots: Record<string, readonly Cast[]> = Object.create(null);
      for (const group of (votes.get(id) ?? []).sort((a, b) => a[0]!.entityId.localeCompare(b[0]!.entityId))) {
        const vote = ballot(source, id, group, values, since);
        if (!vote) { yield problem(group[0]!.path, group.map(e => e.text).join("\n"), id); continue; }
        ballots[vote.person] = [vote.cast];
        const voteAt = latestAt(group, vote.head.at);
        also.push({ ...snapshot, ...oldAuthor(source, vote.head), ...(validTime(voteAt) && timeOf(voteAt) > 0 && { at: voteAt }), rev: also.length + 2, values: { ...recordValues, ballots: { ...ballots } } });
      }
      if (closed && outcome) {
        const closer = events.findLast(e => e.patch.outcome === input.outcome);
        if (!closer?.actor || !source.person(closer.actor)) { yield original(); continue; }
        const closedAt = latestAt(events.filter(e => Boolean(e.patch.outcome)), closer.at);
        also.push({ ...snapshot, ...oldAuthor(source, signed(closer)), ...(validTime(closedAt) && timeOf(closedAt) > 0 && { at: closedAt }), rev: also.length + 2, values: { ...recordValues, ballots, outcome } });
      }
      if (!closed && tie) {
        if (validTie && tiePerson) {
          also.push({ ...snapshot, by: { person: tiePerson }, at: tie.at, rev: also.length + 2, values: {
            ...recordValues, ballots, tieBreaker: tiePerson, outcome: { options: [tie.choice], tie: true, wording: wordingOf({ ...values, options: values.options ?? [] }) },
          } });
        } else yield original();
      }
      const purge = removed.get(id);
      const safe = purge && purge.actor === first.actor && timeOf(purge.at) >= timeOf(last.at);
      if (safe) removed.delete(id);
      if (holdMissingPack) yield { waiting: true, remark: { is: "missing-pack", says: pendingPack, field: "decision", id, path: last.path, words: last.text } };
      yield { key: `decision:${id}`, record, also, ...(safe && { deletedAt: purge.at, deletedRev: also.length + 2 }) };
      votes.delete(id);
    }
    for (const [id, place] of source.pendingDecisions ?? []) {
      votes.delete(id);
      if (!UUID.test(id)) continue;
      const key = `decision:${id}` as const;
      if (!source.imported?.(key)) continue;
      yield { key, hold: true, record: { from: "team:decision", place, values: holdValues } };
    }
    for (const receipt of [...receipts.values(), ...removed.values()]) yield problem(receipt.path, receipt.words);
    for (const [id, groups] of votes) for (const group of groups) yield problem(group[0]!.path, group.map(e => e.text).join("\n"), id);
  },
};
