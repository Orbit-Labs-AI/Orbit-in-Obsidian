import { agentModule, BUILT_IN, isActive, requests, stopRequest, type RecordedRun } from "../../contracts/agent.ts";
import { alphainoModule, readingOf, readings } from "../../contracts/alphaino.ts";
import { answers } from "../../contracts/answer.ts";
import {
  logLimits, recordIncident, recordRun, runtimeDiagnostics, stateChanged, type RunSource, type StateEntry, type StateSource,
} from "../../contracts/logs.ts";
import { exchanges, modelModule } from "../../contracts/model.ts";
import { openSync, syncModule, syncPage, syncStatus } from "../../contracts/sync.ts";
import type { Context, Moment } from "../../kernel/index.ts";
import { belongsTo } from "../../shared/model/profiles.ts";
import { clip } from "./sanitize.ts";

const moment = (when: number) => new Date(when).toISOString() as Moment;

function costs(context: Context): RunSource {
  const mine = belongsTo(context);
  return {
    forRun(eye, run, request) {
      if (eye.by.person !== context.me || !eye.readPrivate()) return null;
      const current = context.isOn(agentModule) ? eye.get(requests, request) : undefined;
      if (current && current.run !== run) return null;
      const answer = current && eye.get(answers, request);
      let model: string | null = null, read = 0, reread = 0, written = 0, cacheWrite = 0, costMicros = 0, counted = true;
      if (context.isOn(modelModule)) for (const row of eye.all(exchanges)) {
        if (!mine(row) || row.request !== request || row.pending) continue;
        model = row.model;
        read += row.read;
        reread += row.reread;
        written += row.written;
        cacheWrite += row.cacheWrite;
        costMicros += row.cost;
        counted &&= row.counted;
      }
      return {
        answer: current?.answer ?? answer?.answer ?? null, answerState: answer?.state ?? current?.state ?? null,
        usage: model === null ? null : { model, read, reread, written, cacheWrite, costMicros, counted },
      };
    },
  };
}

function active(context: Context): StateSource {
  return {
    async read(eye) {
      if (eye.by.person !== context.me) return [];
      const items: StateEntry[] = [];
      if (context.isOn(agentModule)) {
        for (const row of eye.all(requests)) if (isActive(row.state) && eye.readPrivate()) items.push({
          id: row.request, module: "agent", bucket: "running", title: agentModule.name, reason: { zh: "Agent 正在处理请求", en: "An agent is handling the request" },
          since: row.$.made.at as Moment ?? null, item: row.on[0] ?? null, private: true,
          action: row.state === "publishing" || !eye.may(stopRequest).yes ? null :
            { kind: "call", target: stopRequest.id, label: stopRequest.name, input: { request: row.request } },
        });
      }
      if (context.isOn(syncModule) && eye.may(syncStatus).yes) {
        const { out } = await context.work.run({ lane: "now", signal: eye.signal }, as => as.call(syncStatus, {}));
        if (out.phase !== "not-set-up" && (out.phase !== "settled" || out.held || out.waiting)) items.push({
          id: "sync", module: "sync", bucket: out.held || ["paused", "stopped", "failed"].includes(out.phase) ? "blocked" : out.phase === "offline" ? "waiting" : "syncing",
          title: syncModule.name, reason: out.says ?? openSync.name, since: out.since, item: null, private: false,
          action: { kind: "open-view", target: syncPage.id, label: openSync.name },
        });
      }
      return items;
    },
  };
}

export function journalSources(context: Context) {
  let counter = 0;
  context.use(runtimeDiagnostics).watch(event => {
    context.work.once("logs.incident." + ++counter, "soon", async as => {
      await as.call(recordIncident, { ...event, message: event.code });
    }, context.own);
  }, context.signal);

  function record({ run, request, question, model, started, ended }: RecordedRun) {
    context.work.once("logs." + run, "now", async as => {
      const current = context.get(requests, request);
      if (current?.run !== run) return;
      const answer = context.get(answers, request), history = context.isOn(alphainoModule) ? context.get(readings, readingOf(request)) : undefined;
      const read = history?.sources.slice(0, logLimits.readRefs).map(one => ({
        at: clip(one.address, logLimits.address), kind: clip(one.address.split(":")[0]!, 40), title: clip(one.title, logLimits.title), private: one.private,
      }));
      const inverse = answer?.inverse;
      const changed = inverse && "act" in inverse ? [{ act: inverse.act, op: "agent.answer", title: "", ...(current.answer && { item: current.answer }) }] : [];
      await as.call(recordRun, {
        run, request, person: context.me, agent: BUILT_IN, started: moment(started), question: clip(question, logLimits.question),
        ...(model && { model: clip(model, 200) }), ...(ended !== undefined && { ended: moment(ended) }),
        outcome: ended === undefined ? "running" : current.state === "answered" ? "answered" : current.state === "stopped" ? "stopped" : "failed",
        ...(current.why && { why: current.why }), ...(read && { read }), changed, private: true,
      });
      context.emit(stateChanged, null);
    }, context.own);
  }
  return { "logs.agent-run": record, "logs.usage": costs(context), "logs.work": active(context) };
}
