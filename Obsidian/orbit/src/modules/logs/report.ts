import { exportReport, logLimits } from "../../contracts/logs.ts";
import { Refusal, type Context, type Eye, type Of } from "../../kernel/index.ts";
import { stripSecrets } from "../../shared/secret.ts";
import type { Journal } from "./read.ts";
import type { createStateHandlers } from "./state.ts";

const encoder = new TextEncoder();
const home = /(?:[a-z]:[\\/]Users[\\/]|\/(?:Users|home)\/)[^\\/\s"']+/giu;
const path = /(?:[a-z]:[\\/]|[~.]{0,2}[\\/]|[^\s"'/\\]+[\\/])[^\s"']+/giu;

export function reporter(context: Context, journal: Journal, state: ReturnType<typeof createStateHandlers>) {
  return async (input: Of<typeof exportReport.input>, eye: Eye): Promise<Of<typeof exportReport.output>> => {
    const { includeNames: names = false, includeContents: contents = false, includeState, runs = [], ...filter } = input;
    const owner = eye.by.person === context.me;
    if ((!owner || eye.by.agent) && (names || contents)) throw new Refusal("agent-unredacted", exportReport.refuses["agent-unredacted"]);
    const counts = { entries: 0, runs: 0, state: 0 }, lines: string[] = [];
    let bytes = 0, full = false;
    function append(kind: keyof typeof counts, fields: object) {
      const line = JSON.stringify(fields, (_, value: unknown) => {
        if (typeof value !== "string") return value;
        const safe = stripSecrets(value).replace(home, "~");
        return names ? safe : safe.replace(path, "[path]");
      });
      const length = encoder.encode(line).length + Number(lines.length > 0);
      if (bytes + length > logLimits.reportBytes) { full = true; return; }
      bytes += length;
      lines.push(line);
      counts[kind]++;
    }
    if (owner) {
      for (const run of new Set(runs)) {
        if (full) break;
        try {
          const one = await journal.getRun({ run }, eye);
          append("runs", {
            started: one.started, outcome: one.outcome, durationMs: one.durationMs, steps: one.steps, read: one.read.length, changed: one.changed.length,
            ...(names && { run, person: one.person, agent: one.agent, model: one.model, sources: one.read.map(ref => ref.title), items: one.changed.map(ref => ref.title) }),
            ...(contents && { question: one.question, why: one.why }),
          });
        } catch (error) {
          if (!(error instanceof Refusal) || error.code !== "not-found") throw error;
        }
      }
      if (!full && includeState) {
        const current = await state.getState({}, eye);
        for (const one of current.items) {
          append("state", { bucket: one.bucket, since: one.since,
            ...(names && { module: one.module, item: one.item, title: context.say(one.title) }),
            ...(contents && { reason: context.say(one.reason) }),
          });
          if (full) break;
        }
      }
      let before: string | null = null;
      do {
        const page: Awaited<ReturnType<Journal["listEntries"]>> = await journal.listEntries({ ...filter, limit: logLimits.pageMax, ...(before && { before }) }, eye);
        for (const one of page.entries) {
          append("entries", { at: one.at, kind: one.kind, source: one.source,
            ...(names && { by: one.by, item: one.item, op: one.op, where: one.where, title: context.say(one.title) }),
            ...(contents && { reason: one.reason }),
          });
          if (full) break;
        }
        before = page.next;
      } while (before && !full);
    }
    return { text: lines.join("\n"), bytes, counts, redacted: { names: !names, contents: !contents } };
  };
}
