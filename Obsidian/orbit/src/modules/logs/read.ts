import { commentModule, comments } from "../../contracts/comment.ts";
import { decisionModule, decisions } from "../../contracts/decision.ts";
import { documentModule, registeredFiles } from "../../contracts/document.ts";
import { entries, memoryModule } from "../../contracts/memory.ts";
import { projectModule, projects } from "../../contracts/project.ts";
import { taskModule, tasks } from "../../contracts/task.ts";
import {
  getRun, incidentDays, incidentKinds, listEntries, logLimits, runOutcomes, runs, runSources,
  type LogEntry, type Past, type RunSource, type RunTrace,
} from "../../contracts/logs.ts";
import { Refusal, undo, type Context, type Day, type Eye, type Item, type Key, type Moment, type Of } from "../../kernel/index.ts";
import { addDays } from "../../shared/day.ts";
import { fileOfPlace } from "../../shared/passage/rules.ts";
import { clip } from "./sanitize.ts";

type Filter = Of<typeof listEntries.input>;
type Page = Of<typeof listEntries.output>;
type Trace = Of<typeof getRun.output>;

const stamp = (entry: LogEntry) => entry.at + "/" + (entry.act ?? ":" + entry.id);
const matches = (row: LogEntry, filter: Filter) =>
  (!filter.kind || row.kind === filter.kind) && (!filter.person || row.by?.person === filter.person) &&
  (!filter.agent || row.by?.agent === filter.agent) && (!filter.before || stamp(row) < filter.before);

export function journal(context: Context) {
  const ready = Promise.withResolvers<void>();
  let enrichers: readonly Item<unknown, RunSource>[] = [];
  context.defer(() => ready.resolve());
  context.defer(context.items(runSources, items => { enrichers = items; ready.resolve(); }));

  const today = () => new Date(context.now()).toISOString().slice(0, 10) as Day;
  function accessible(eye: Eye, at: string): boolean {
    if (at.startsWith("file:") && context.isOn(documentModule)) return !!eye.get(registeredFiles, fileOfPlace(at));
    if (at.startsWith("task:") && context.isOn(taskModule)) return !!eye.get(tasks, at as Key<"task">);
    if (at.startsWith("memory:") && context.isOn(memoryModule)) return !!eye.get(entries, at as Key<"memory">);
    if (at.startsWith("decision:") && context.isOn(decisionModule)) return !!eye.get(decisions, at as Key<"decision">);
    if (at.startsWith("comment:") && context.isOn(commentModule)) return !!eye.get(comments, at as Key<"comment">);
    if (at.startsWith("project:") && context.isOn(projectModule)) return !!eye.get(projects, at as Key<"project">);
    return !eye.by.agent || eye.readPrivate();
  }

  function visible(eye: Eye, row: RunTrace): boolean {
    return eye.by.person === context.me && row.person === context.me && row.day >= addDays(today(), 1 - logLimits.runDays)
      && (!row.private && !row.read.some(one => one.private) || eye.readPrivate())
      && row.read.every(one => accessible(eye, one.at)) && row.changed.every(one => !one.item || accessible(eye, one.item));
  }

  async function detail({ run, request }: Of<typeof getRun.input>, eye: Eye): Promise<Trace> {
    const missing = () => new Refusal("not-found", getRun.refuses["not-found"]);
    if (eye.by.person !== context.me) throw missing();
    const row = run ? eye.get(runs, run) : request && [...eye.all(runs)].find(one => one.request === request);
    if (!row || request && row.request !== request || !visible(eye, row)) throw missing();
    const { started, ended, outcome, why, person, agent, model, question, read, changed, steps } = row;
    const out: Trace = {
      run: row.run, request: row.request, person, agent, started, ended, outcome, why, model, question, read, changed, steps,
      private: row.private, durationMs: ended ? Math.max(0, Date.parse(ended) - Date.parse(started)) : null,
      answer: null, answerState: null, usage: null,
    };
    await ready.promise;
    let answer = out;
    for (const source of enrichers) {
      const extra = await (source.code ?? await source.load()).forRun(eye, row.run, row.request);
      if (extra) answer = { ...answer, answer: extra.answer ?? answer.answer, answerState: extra.answerState ?? extra.state ?? answer.answerState, usage: extra.usage ?? answer.usage };
    }
    if (eye.get(runs, row.run)?.$.revision !== row.$.revision || !visible(eye, row)) throw missing();
    return answer;
  }

  async function list(filter: Filter, eye: Eye & Partial<Past>): Promise<Page> {
    const { day = today(), item, limit = logLimits.page } = filter;
    const found: LogEntry[] = [], days = new Set<Day>(), missing: Page["missing"][number][] = [];
    let droppedOnDay = 0;
    if (eye.by.person !== context.me) return { day, entries: [], next: null, daysAvailable: [], droppedOnDay, incomplete: false, missing };
    for (const bucket of eye.all(incidentDays)) {
      for (const [key, incident] of Object.entries(bucket.entries)) {
        if (incident.private && !eye.readPrivate() || item && incident.item !== item || incident.item && !accessible(eye, incident.item)) continue;
        days.add(bucket.date);
        if (bucket.date !== day) continue;
        const line: LogEntry = {
          id: "incident:" + key, at: incident.at, kind: "failed", source: "incident", where: incident.where, op: incident.op ?? null,
          by: incident.person ? { person: incident.person, agent: incident.agent ?? null } : null, title: incidentKinds[incident.kind],
          reason: incident.message, item: incident.item ?? null, act: null, canUndo: false, run: null, private: incident.private,
        };
        if (matches(line, filter)) found.push(line);
      }
      if (bucket.date === day && !eye.by.agent && !item && !filter.agent && !filter.person && (!filter.kind || filter.kind === "failed")) droppedOnDay = bucket.dropped;
    }
    for (const row of eye.all(runs)) {
      if (!visible(eye, row) || item && !row.read.some(ref => ref.at === item) && !row.changed.some(ref => ref.item === item)) continue;
      days.add(row.day);
      if (row.day !== day) continue;
      const line: LogEntry = {
        id: row.run, at: row.started, kind: row.outcome === "failed" ? "failed" : "agent", source: "run",
        by: { person: row.person, agent: row.agent }, where: "agent", op: null, title: runOutcomes[row.outcome], reason: row.why,
        item: item ?? null, act: null, canUndo: false, run: row.run, private: row.private,
      };
      if (matches(line, filter)) found.push(line);
    }
    if (filter.kind !== "failed") {
      if (!eye.past) missing.push({ source: "history", why: context.say({ zh: "工作空间历史记录不可用", en: "Workspace history is unavailable" }) });
      else {
        let before: string | null = filter.before ?? day + "Z", count = 0;
        while (before && count <= limit) {
          eye.signal.throwIfAborted();
          const part: Awaited<ReturnType<Past["past"]>> = await eye.past({ until: day, before, most: 100, ...(item && { records: [item] }) });
          for (const { act, happened } of part.acts) {
            const owner = act.by.person === context.me;
            const kind = owner && act.by.agent ? "agent" : owner && act.device === context.device ? "mine" : "incoming";
            const op = clip(act.op, logLimits.op);
            const line: LogEntry = {
              id: "act:" + act.act, at: act.at as Moment, kind, source: "act", by: { person: act.by.person, agent: act.by.agent?.id ?? null },
              op, where: op.split(".")[0]!, title: happened[0]?.event.name ?? { zh: op, en: op }, reason: null,
              item: item ?? (act.do[0]?.id as Key | undefined) ?? null, act: act.act, canUndo: owner && !act.undoes && eye.may(undo).yes,
              run: null, private: !!act.solo,
            };
            if (matches(line, filter)) { found.push(line); count++; days.add(day); }
          }
          before = part.next;
        }
      }
    }
    found.sort((a, b) => stamp(a) < stamp(b) ? 1 : stamp(a) > stamp(b) ? -1 : 0);
    const entries = found.slice(0, limit);
    return { day, entries, next: found.length > limit ? stamp(entries.at(-1)!) : null, daysAvailable: [...days].sort().reverse().slice(0, 366), droppedOnDay, incomplete: missing.length > 0, missing };
  }

  return { listEntries: list, getRun: detail };
}

export type Journal = ReturnType<typeof journal>;
