import { activityMain, activityModule, happened, here, limits, listActivity, markSeen, openOnStart, thisDevice, type Happened, type Listed, type Period } from "../../contracts/activity.ts";
import { syncChanged, syncModule, syncStatus } from "../../contracts/sync.ts";
import { implement, Refusal, type Eye, type Name, type Operation, type Stop } from "../../kernel/index.ts";
import { addDays, localDay } from "../../shared/day.ts";
import { foldText } from "../../shared/match/fold.ts";
import { screens, toast } from "../../ui/index.ts";
import { actsSource } from "./acts.ts";
import { Commits } from "./commits.ts";
import { gathered, read, spotOf, weigh, whoOf, type Source } from "./merge.ts";
import { noteDown, NoteLog, notesSource } from "./notes.ts";
import { asksFor, page } from "./page.ts";
import { recordsSource } from "./records.ts";
import { Things } from "./things.ts";

const words = {
  late: { zh: "还在读取", en: "it is still being read" },
  offered: ["Agent 想给你看看动态", "Your agent wants to show you Activity"], open: ["打开动态", "Open Activity"],
} as const;
/** A person sees at once what is there; an agent rather waits for all of it. */
const PATIENCE = { soon: 300, whole: 10_000 }, READING = { soon: 150, whole: 2_000 };
const STARTUP_WAIT = 120_000, STARTUP_ALARM = "activity.startup", STARTUP_CHECK = "activity.startup-check";
/** That a note was moved says little beside its new name, so it is told only to somebody who asks for it. */
const MOVED = "document.moved";
const DAYS: Partial<Record<Period, number>> = { today: 0, week: 6, month: 29 };
const morning = (now: number, days: number): string => new Date(`${addDays(localDay(now), -days)}T00:00:00`).toISOString();

export default implement(activityModule, context => {
  const things = new Things(context);
  let sources: readonly Source[] = [], turns = 0, log: NoteLog | undefined;
  let startupDone = false, startupReady = false, startupForced = false, startupChecking = false, startupRetry = false, opened = false;
  let syncState: string = "off";
  context.items(happened, all => { sources = all; });
  context.defer(() => {
    context.work.forget("activity.closed");
    context.work.forget(STARTUP_ALARM);
    context.work.forget(STARTUP_CHECK);
  });

  const finishStartup = () => {
    startupDone = true;
    context.work.forget(STARTUP_ALARM);
    context.work.forget(STARTUP_CHECK);
  };
  const readOnce = <I, O>(operation: Operation<I, O>, input: I): Promise<O | undefined> => new Promise((resolve, reject) => {
    if (context.signal.aborted) { resolve(undefined); return; }
    let done = false, stop: Stop | undefined;
    const finish = (run: () => void) => {
      if (done) return;
      done = true;
      context.signal.removeEventListener("abort", onAbort);
      stop?.();
      run();
    };
    const onAbort = () => finish(() => resolve(undefined));
    context.signal.addEventListener("abort", onAbort, { once: true });
    stop = context.answer(operation, input, out => finish(() => resolve(out)), error => finish(() => reject(error)));
    if (done) stop();
  });
  const syncSettled = async (): Promise<boolean> => {
    if (startupForced || syncState === "off" || syncState === "failed") return true;
    if (syncState === "starting") return false;
    try {
      const out = await readOnce(syncStatus, {});
      return !out || out.phase !== "working";
    } catch (error) {
      if (context.signal.aborted) return false;
      return error instanceof Refusal && (error.reason === "off" || error.reason === "failed" || error.reason === "unknown");
    }
  };
  const tryStartup = async (): Promise<void> => {
    if (startupDone || context.signal.aborted) return;
    if (startupChecking) { startupRetry = true; return; }
    if (!context.setting(openOnStart) || !context.has(screens)) { finishStartup(); return; }
    const ui = context.use(screens);
    if (opened || ui.visible?.(activityMain)) { finishStartup(); return; }
    startupChecking = true;
    try {
      if (!(await syncSettled())) return;
      if (context.signal.aborted || startupDone || !context.setting(openOnStart)) { finishStartup(); return; }
      if (opened || ui.visible?.(activityMain)) { finishStartup(); return; }
      const out = await readOnce(listActivity, { ...asksFor({ period: "fresh" }, context.workspace.kind === "team"), git: false, limit: 1 });
      if (!out) return;
      finishStartup();
      if (!context.signal.aborted && !opened && !ui.visible?.(activityMain) && context.setting(openOnStart) && out.lines.length > 0) {
        opened = true;
        await ui.open(activityMain, { period: "fresh" });
      }
    } catch {
      if (context.signal.aborted) finishStartup();
    } finally {
      startupChecking = false;
      if (startupRetry && !startupDone && !context.signal.aborted) {
        startupRetry = false;
        context.work.once(STARTUP_CHECK, "soon", () => tryStartup());
      }
    }
  };
  const scheduleStartupCheck = () => {
    if (startupReady && !startupDone) context.work.once(STARTUP_CHECK, "soon", () => tryStartup());
  };
  context.modules(all => {
    const found = all.find(one => one.of.id === syncModule.id);
    syncState = found ? found.state : "off";
    if (syncState !== "starting") scheduleStartupCheck();
  });
  context.hear(syncChanged, scheduleStartupCheck);

  const fitting = (eye: Eye, { period, who, what, where, search, concerns, own }: { readonly [K in "period" | "who" | "what" | "where" | "search" | "concerns" | "own"]?: unknown }) => {
    const people = who as readonly string[] | undefined, kinds = what as readonly string[] | undefined, place = where as string | undefined, asked = foldText(search as string ?? "").trim();
    const byHand = (one: Happened) => Boolean(one.by && !one.by.agent && things.isMine(one.by.person)), by = (one: Happened) => (id: string): boolean => id === "me" ? byHand(one) : id === "mine" ? one.from === "mine" : id === "agents" ? Boolean(one.by?.agent)
      : id === "others" ? one.from === "others" : id === "outside" ? one.from === "outside" : id === whoOf(one);
    const holds = (one: Happened) => [one.title, one.under, one.path, one.says.zh, one.says.en, one.by?.agent, one.by && eye.nameOf(one.by.person)].some(part => part && foldText(part).includes(asked));
    return (one: Listed): boolean => (period !== "fresh" || one.fresh) && (!concerns || one.concerns) && (own !== false || !byHand(one)) && (!people?.length || people.some(by(one)))
      && (kinds?.length ? kinds.some(id => id === one.event || one.event !== MOVED && one.event.startsWith(`${id}.`)) : one.event !== MOVED)
      && (!place || one.place === place || one.item === place || one.path === place || Boolean(one.place?.startsWith(`${place}/`))) && (!asked || holds(one));
  };

  return {
    /** Also called when the computer wakes; a second log would count every change twice. */
    alarms: () => {
      if (log) return;
      const mine = log = new NoteLog(context, things);
      context.work.once("activity.closed", "idle", async () => {
        await mine.catchUp();
        startupReady = true;
        if (!context.setting(openOnStart)) { finishStartup(); return; }
        await tryStartup();
        if (!startupDone && !context.signal.aborted) {
          context.work.after(STARTUP_WAIT, STARTUP_ALARM, async () => { startupForced = true; await tryStartup(); });
        }
      });
    },
    operations: {
      noteChanged(tx, input) { noteDown(tx, input, tx.now); },
      async listActivity({ record, since, before, limit = limits.page, each, soon, git, ...filters }, eye) {
        await things.ready();
        const arrived = eye.by.agent ? "" : (await eye.past({ most: 1, acts: [] })).arrived;
        const kept = eye.get(here, thisDevice), days = DAYS[filters.period ?? "all"], until = [since, days === undefined ? undefined : morning(context.now(), days)].filter(one => one !== undefined && one !== null).sort().at(-1) ?? null;
        const pace = soon ? "soon" : "whole", who = new Map<string, NonNullable<Happened["by"]>>(), what = new Map<string, Name>(), now = Math.floor(context.now());
        const round = async (git: boolean) => {
          const began = context.now(), alarm = `activity.late.${++turns}`, { promise: late, resolve } = Promise.withResolvers<void>();
          context.work.after(PATIENCE[pace], alarm, async () => { resolve(); });
          try {
            return await read(sources, eye, {
              before: before ? spotOf(before) : null, limit, late, fits: fitting(eye, filters), slow: context.say(words.late),
              ask: { until, record: record ?? null, git, visit: kept?.visited ? { arrived: kept.arrived ?? "", at: kept.visited } : null },
              met: one => { if (one.by) who.set(whoOf(one), one.by); what.set(one.event, one.says); },
              spent: () => context.now() - began >= READING[pace],
              why: error => error instanceof Refusal ? context.say(error.says) : String(error),
            });
          } finally { context.work.forget(alarm); }
        };
        let found = await round(git ?? Boolean(eye.by.agent));
        // Git would have said who it was. Without it stands what this device has noted itself.
        const stuck = found.missing.filter(one => one.source === "activity.commits");
        if (stuck.length) { const rest = await round(false); found = { ...rest, missing: [...stuck, ...rest.missing] }; }
        const lines = each ? found.lines : gathered(found.lines, weigh(things.events, eye)).map(({ parts: _, key: __, ...line }) => line);
        return { ...found, lines, arrived, partial: found.since !== null && Date.parse(found.since) >= now, who: [...who].map(([id, by]) => ({ id, ...by })), what: [...what].map(([event, name]) => ({ event, name })) };
      },
      markSeen(tx, { arrived }) {
        if (tx.by.agent) throw new Refusal("not-looked", markSeen.refuses["not-looked"]);
        const seen = { arrived, visited: tx.now };
        if (tx.get(here, thisDevice)) tx.change(here, thisDevice, seen);
        else tx.create(here, seen, { key: thisDevice });
      },
      async openActivity(filters, { by }) {
        const ui = context.use(screens), open = () => { opened = true; return ui.open(activityMain, filters); };
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "activity.open", text: words.offered, action: { label: words.open, onPress: open }, lasting: true });
        return { shown: "offered" };
      },
    },
    gives: { "activity.acts": actsSource(things, context.device), "activity.commits": new Commits(context, things), "activity.notes": notesSource(context, things), "activity.records": recordsSource(context, things), "activity.main": page(context, things, () => { opened = true; }) },
  };
});
