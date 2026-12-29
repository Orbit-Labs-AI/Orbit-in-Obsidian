import { act, openItem } from "../../contracts/detail.ts";
import { limits, reports, reportWork, type Found, type WaitingSource } from "../../contracts/inbox.ts";
import { digest, Refusal, type Context, type Key, type Of, type Tx } from "../../kernel/index.ts";

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/gu;
const MAX_REPORTS = 500;

export function cleanSummary(raw: string): string {
  return raw.replace(CONTROL, " ").replace(/\s+/gu, " ").trim().slice(0, 200);
}

function dedupe<T extends string>(items: readonly T[] | undefined, maxLen: number): T[] {
  if (!items?.length) return [];
  const seen = new Set<T>();
  const out: T[] = [];
  for (const raw of items) {
    const clean = raw.replace(CONTROL, " ").trim().slice(0, maxLen) as T;
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 20) break;
  }
  return out;
}

export function reportKeyOf(key: string | undefined, paths: readonly string[], tasks: readonly Key[], summary: string): Key<"report"> {
  const material = key?.trim() ? ["key", key.trim()] : [paths, tasks, summary];
  return `report:${digest(JSON.stringify(material))}`;
}

export function createReport(
  tx: Tx,
  input: Of<typeof reportWork.input>,
  now: number,
): Of<typeof reportWork.output> {
  const summary = cleanSummary(input.summary);
  if (!summary) throw new Refusal("empty", reportWork.refuses.empty);
  const paths = dedupe(input.paths, 1_024);
  const tasks = dedupe(input.tasks, 256);
  const report = reportKeyOf(input.key, paths, tasks, summary);
  if (tx.get(reports, report)) return { report, status: "duplicate" };
  tx.create(reports, {
    summary,
    paths,
    tasks,
    at: new Date(now).toISOString(),
    person: tx.by.person,
    agent: tx.by.agent?.id ?? null,
    model: tx.by.agent?.model ?? null,
  }, { key: report });
  return { report, status: "created" };
}

function clip(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : value;
}

export function waitingReports(context: Context): WaitingSource {
  return {
    read(look) {
      const solo = context.workspace.kind === "solo";
      const me = look.by.person;
      const rows = [...look.all(reports)]
        .filter(row => solo || row.person === me)
        .sort((a, b) => ((a.at ?? "") < (b.at ?? "") ? 1 : (a.at ?? "") > (b.at ?? "") ? -1 : a.report < b.report ? -1 : 1))
        .slice(0, MAX_REPORTS);
      const entries: Found[] = rows.map(row => {
        const firstPath = row.paths[0] ?? null;
        const firstTask = row.tasks[0] ?? null;
        const extraPaths = row.paths.length > 1 ? ` +${row.paths.length - 1}` : "";
        const where = firstPath ? clip(firstPath + extraPaths, limits.title)
          : firstTask ? clip(look.nameOf(firstTask) || firstTask, limits.title) : null;
        const linkParts: string[] = [];
        if (row.paths.length) linkParts.push(...row.paths);
        if (row.tasks.length) linkParts.push(...row.tasks.map(k => look.nameOf(k) || k));
        const line = linkParts.length ? clip(linkParts.join(" · "), limits.line) : null;
        const at = row.at ?? row.$.made.at ?? "";
        return {
          entry: `report/${row.report}`,
          round: at || row.$.revision,
          kind: "message",
          item: firstTask ?? row.report,
          title: clip(row.summary, limits.title),
          line,
          where,
          since: at || null,
          due: null,
          from: { person: row.person, agent: row.agent ?? null, ...(row.model ? { model: row.model } : {}) },
          revision: row.$.revision,
          private: true,
          links: { paths: row.paths, tasks: row.tasks },
        };
      });
      return { entries };
    },
    opens(one) {
      const target = one.links?.tasks[0] ?? one.item;
      return act(openItem, { item: target }, []);
    },
  };
}
