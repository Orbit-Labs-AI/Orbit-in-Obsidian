import { faults, graphLimits, type Fault, type FaultName } from "../../contracts/graph.ts";
import { limits, type TaskKey } from "../../contracts/task.ts";
import type { Name } from "../../kernel/index.ts";
import { daysBetween } from "../../shared/day.ts";
import type { Tie } from "../../shared/graph/map.ts";
import type { Cycle, Issue } from "../../shared/graph/read.ts";
import type { Read } from "./seat.ts";
import { holds, wayOf } from "./ties.ts";

const issueKind: Readonly<Record<Issue["code"], FaultName>> = {
  cycle: "loop",
  dueBeforePrerequisite: "late",
  parentDueBeforePart: "parent-early",
  missing: "missing",
  deleted: "deleted",
  dropped: "canceled",
  missingParent: "missing-parent",
  doneWithOpenParts: "done-with-open",
  droppedWithOpenParts: "canceled-with-open",
  duplicate: "duplicate",
  conflicted: "damaged",
  unknownState: "damaged",
};

export function goneTitles(read: Read): Map<string, string> {
  return new Map(read.gone().map(one => [one.key, one.title]));
}

function titleOf(read: Read, gone: ReadonlyMap<string, string>, key: string): string | undefined {
  return read.title(key) ?? gone.get(key);
}

function namedOf(read: Read, gone: ReadonlyMap<string, string>, key: string) {
  const title = titleOf(read, gone, key);
  return title === undefined ? undefined : { key, title: title.slice(0, limits.title) };
}

function dayGap(read: Read, a: string, b: string | undefined): number | null {
  const first = read.rows.get(a as TaskKey)?.due;
  const second = b ? read.rows.get(b as TaskKey)?.due : undefined;
  if (!first || !second) return null;
  const gap = Math.round(daysBetween(first, second));
  return gap >= 1 ? Math.min(100_000, gap) : null;
}

function dayWords(days: number): Name {
  return { zh: `${days} 天`, en: `${days} ${days === 1 ? "day" : "days"}` };
}

export function cutOf({ path, via }: Pick<Cycle, "path" | "via">, read: Read): Tie | null {
  const choices: Tie[] = [];
  for (let i = 0; i < via.length; i++) {
    const a = path[i]!, b = path[i + 1]!, step = via[i]!;
    const tie: Tie | null = step === "waitsFor"
      ? { kind: "blocks", from: b, to: a }
      : step === "partOf"
        ? { kind: "parent", from: b, to: a }
        : step === "contains"
          ? { kind: "parent", from: a, to: b }
          : null;
    if (!tie || !read.rows.has(tie.to as TaskKey) || read.title(tie.from) === undefined || !holds(tie, read)) continue;
    choices.push(tie);
  }
  choices.sort((a, b) => (a.kind === "blocks" ? 0 : 1) - (b.kind === "blocks" ? 0 : 1)
    || (a.to < b.to ? -1 : a.to > b.to ? 1 : 0)
    || (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  return choices[0] ?? null;
}

export function faultOf(issue: Issue, read: Read, gone: ReadonlyMap<string, string> = goneTitles(read)): Fault | null {
  const is = issueKind[issue.code];
  if (issue.code === "cycle") {
    const seen = new Set<string>(), items: { key: string; title: string }[] = [];
    for (const id of issue.path.slice(0, -1)) {
      if (seen.has(id)) continue;
      seen.add(id);
      const item = namedOf(read, gone, id);
      if (item) items.push(item);
      if (items.length >= graphLimits.named) break;
    }
    if (!items.length) return null;
    return { is, items, days: null, cut: cutOf(issue, read) };
  }
  const first = namedOf(read, gone, issue.id);
  if (!first) return null;
  if (issue.code === "missing" || issue.code === "missingParent") {
    return { is, items: [first], days: null, cut: null };
  }
  if (issue.code === "dueBeforePrerequisite") {
    const second = issue.other ? namedOf(read, gone, issue.other) : undefined;
    const owner = issue.inheritedFrom ?? issue.id;
    const candidate: Tie | null = issue.other && second ? { kind: "blocks", from: issue.other, to: owner } : null;
    return {
      is,
      items: second ? [first, second] : [first],
      days: dayGap(read, issue.id, issue.other),
      cut: candidate && holds(candidate, read) ? candidate : null,
    };
  }
  if (issue.code === "parentDueBeforePart") {
    const second = issue.other ? namedOf(read, gone, issue.other) : undefined;
    const candidate: Tie | null = issue.other && second ? { kind: "parent", from: issue.id, to: issue.other } : null;
    return {
      is,
      items: second ? [first, second] : [first],
      days: dayGap(read, issue.id, issue.other),
      cut: candidate && holds(candidate, read) ? candidate : null,
    };
  }
  if (issue.code === "deleted" || issue.code === "dropped") {
    const second = issue.other ? namedOf(read, gone, issue.other) : undefined;
    const candidate: Tie | null = issue.other && second ? { kind: "blocks", from: issue.other, to: issue.id } : null;
    return {
      is,
      items: second ? [first, second] : [first],
      days: null,
      cut: candidate && holds(candidate, read) ? candidate : null,
    };
  }
  return { is, items: [first], days: null, cut: null };
}

export function faultsOf(issues: readonly Issue[], read: Read, gone: ReadonlyMap<string, string> = goneTitles(read)): Fault[] {
  const result: Fault[] = [];
  for (const issue of issues) {
    const fault = faultOf(issue, read, gone);
    if (fault) result.push(fault);
  }
  return result;
}

export function sayIssue(issue: Issue, read: Read, gone: ReadonlyMap<string, string> = goneTitles(read)): Name {
  const is = issueKind[issue.code], words = faults[is];
  if (issue.code === "cycle") {
    const way = wayOf(issue, read);
    return { zh: words.zh.replace("{path}", () => way.zh), en: words.en.replace("{path}", () => way.en) };
  }
  const other = issue.other ? titleOf(read, gone, issue.other) ?? "" : "";
  const gap = issue.code === "dueBeforePrerequisite" || issue.code === "parentDueBeforePart"
    ? dayGap(read, issue.id, issue.other)
    : null;
  const span = gap === null ? null : dayWords(gap);
  return {
    zh: words.zh.replace("{other}", () => other).replace("{days}", () => span?.zh ?? ""),
    en: words.en.replace("{other}", () => other).replace("{days}", () => span?.en ?? ""),
  };
}
