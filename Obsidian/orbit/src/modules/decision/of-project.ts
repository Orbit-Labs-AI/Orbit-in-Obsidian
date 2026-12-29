import { decisions, standing, turned } from "../../contracts/decision.ts";
import type { PartCode, Row } from "../../contracts/detail.ts";
import { identityChanged } from "../../contracts/identity.ts";
import type { ProjectKey } from "../../contracts/project.ts";
import { deletedPlaces, tasks, type DeletedPlace, type Task } from "../../contracts/task.ts";
import type { Context, Day, Key, Name, Stay, Stop } from "../../kernel/index.ts";
import { localDay } from "../../shared/day.ts";
import { TaskIndex } from "../../shared/tasks.ts";
import { poll, type Who } from "./poll.ts";
import { answer, links } from "./read.ts";

const until = { zh: "{day}截止", en: "due {day}" }, chosen = { zh: "{answer}", en: "{answer}" };

function words(open: number, made: number): Name | null {
  if (!open) return made ? { zh: `${made} 个决策已定`, en: made === 1 ? "1 decision made" : `${made} decisions made` } : null;
  const first = { zh: `${open} 个决策待定`, en: open === 1 ? "1 decision to make" : `${open} decisions to make` };
  return made ? { zh: `${first.zh}、${made} 个已定`, en: `${first.en}, ${made} made` } : first;
}

/** What the tasks of a project wait for or relate to, whichever of the two names the other. */
export function ofProject(context: Context, who?: Who): PartCode {
  const team = context.workspace.kind === "team";
  const read = (project: ProjectKey, stay: Stay, gone: ReadonlyMap<string, DeletedPlace>) => {
    const index = new TaskIndex<Task, DeletedPlace>(stay.all(tasks), { today: localDay(context.now()), deleted: key => gone.get(key) }), named = new Set<string>(), all = [...stay.all(decisions)], replaced = links(all);
    for (const { key, prerequisites, related } of index.rows.values()) if (index.project(key) === project) for (const one of [key, ...prerequisites, ...related]) named.add(one);
    return all.filter(row => !row.archived && !replaced.has(row.key) && (named.has(row.key) || row.related.some(key => named.has(key)))).map(row => {
      const current = team ? poll(row, stay, context.now(), who) : null, outcome = current ? current.outcome : standing(row), closes = current?.closes ?? row.closes;
      return { row, outcome, day: closes ? localDay(closes) as Day : null };
    }).sort((a, b) => Number(!!a.outcome) - Number(!!b.outcome) || (a.day ?? "~").localeCompare(b.day ?? "~") || (a.row.key < b.row.key ? -1 : 1));
  };
  type Found = ReturnType<typeof read>;
  interface Reading { readonly hear: Set<(found: Found) => void>; found: Found | null; stop: Stop }
  const readings = new WeakMap<Stay, Map<Key, Reading>>();
  /** Rows and words of one page come from one reading, once for all that changes in one go. */
  const followed = (item: Key, stay: Stay, show: (found: Found) => void): Stop => {
    const all = readings.get(stay) ?? new Map<Key, Reading>();
    readings.set(stay, all);
    let reading = all.get(item);
    if (reading) { reading.hear.add(show); if (reading.found) show(reading.found); }
    else {
      const made: Reading = { hear: new Set([show]), found: null, stop: () => {} };
      let gone: ReadonlyMap<string, DeletedPlace> = new Map(), queued = false;
      const tell = () => {
        if (queued) return;
        queued = true;
        void Promise.resolve().then(() => {
          queued = false;
          if (!made.hear.size || stay.signal.aborted) return;
          made.found = read(item as ProjectKey, stay, gone);
          for (const one of [...made.hear]) one(made.found);
        });
      };
      stay.on(turned, tell);
      stay.on(identityChanged, tell);
      const stop = [stay.live(decisions, {}, tell), stay.live(tasks, {}, tell), stay.answer(deletedPlaces, {}, ({ places }) => {
        const next = new Map(places.map(one => [one.key, one]));
        if (next.size || gone.size) { gone = next; tell(); }
      })];
      made.stop = () => { for (const end of stop) end(); };
      all.set(item, reading = made);
    }
    return () => {
      if (!reading.hear.delete(show) || reading.hear.size) return;
      reading.stop();
      all.delete(item);
    };
  };
  const line = ({ row, outcome, day }: Found[number]): Row => ({
    key: row.key, title: row.question, item: { key: row.key, title: row.question, revision: row.$.revision }, mark: outcome ? "done" : "todo",
    ...outcome ? { under: { words: chosen, with: { answer: answer(row, outcome).join(context.say({ zh: "、", en: ", " })) } } } : day && { under: { words: until, with: { day: { day } } } },
  });
  return {
    rows: (item, stay, show) => followed(item, stay, found => { show(found.map(line)); }),
    says: (item, stay, show) => followed(item, stay, found => { const made = found.filter(one => one.outcome).length; show(words(found.length - made, made)); }),
  };
}
