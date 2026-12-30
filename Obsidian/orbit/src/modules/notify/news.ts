import { activityModule, happened, limits, listActivity, type Listed } from "../../contracts/activity.ts";
import { reminded } from "../../contracts/calendar.ts";
import { turned } from "../../contracts/decision.ts";
import { identityChanged } from "../../contracts/identity.ts";
import { decisions, edits, tasks, type Matter } from "../../contracts/notify.ts";
import { digest, type Context, type Setting, type Stop, type Watch } from "../../kernel/index.ts";
import { addDays, localDay } from "../../shared/day.ts";

/** This is read again after each act, so it reaches back only as far as something may still have to be told. What came in later than that is marked in Activity. */
const DAYS = 3;

function kindOf({ event, source }: Listed, tells?: Setting<boolean>) {
  const owner = event.split(".")[0];
  if (owner === "review" || owner === "comment" || event === "decision.vote-cast") return;
  if (source === "activity.notes" || source === "activity.commits") return edits;
  if (source !== "activity.acts" && source !== "activity.records") return tells;
  if (owner === "task") return tasks;
  if (owner === "decision") return decisions;
  if (owner === "document") return edits;
}

export function news(context: Watch, row: Listed, tells?: Setting<boolean>) {
  const kind = kindOf(row, tells), { by, item, source, at, path, title } = row;
  if (!kind || !row.concerns || by?.person === context.me && !by.agent) return null;
  if (context.workspace.kind === "solo" && (kind === decisions || by && by.person !== context.me)) return null;
  if (!by && row.from === "here" && source !== "decision.happened") return null;
  return {
    matter: `matter:${digest(JSON.stringify(["news", row.line, at]))}`, source, kind, item,
    group: digest(JSON.stringify([item ?? path, by?.person, by?.agent])), single: false,
    ...(by?.agent && { agent: digest(JSON.stringify([by.person, by.agent])), report: row.event === "task.finished" }),
    title, says: context.say(row.says), words: title, private: row.private !== false, from: at,
  } satisfies Matter;
}

export function followNews(context: Context, changed: () => void) {
  const settings = new Map<string, Setting<boolean> | undefined>();
  let stop: Stop | undefined, rows: readonly Listed[] = [], seen: string[] = [];
  const read = () => {
    stop?.();
    stop = undefined;
    if (!context.isOn(activityModule)) {
      rows = [];
      seen = [];
      return;
    }
    stop = context.answer(listActivity, { concerns: true, since: new Date(`${addDays(localDay(context.now()), -DAYS)}T00:00:00`).toISOString(), limit: limits.most }, answer => {
      rows = answer.lines;
      const missing = new Set(answer.missing.map(row => row.source));
      seen = [...settings.keys()].filter(id => !missing.has(id));
      changed();
    });
  };
  context.defer(context.items(happened, items => {
    settings.clear();
    for (const item of items) settings.set(item.id, item.data.tells);
  }));
  context.defer(context.modules(() => { if (context.isOn(activityModule) !== !!stop) read(); }));
  context.hear(turned, read);
  context.hear(reminded, read);
  context.hear(identityChanged, read);
  return () => ({
    sources: seen,
    matters: rows.flatMap(row => {
      const one = news(context, row, settings.get(row.source));
      return one ? [one] : [];
    }),
  });
}
