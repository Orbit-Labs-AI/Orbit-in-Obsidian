import { announce, announced, listReminders, markRead, openReminders, remind, reminded, type Reminding } from "../../contracts/calendar.ts";
import { openItem } from "../../contracts/detail.ts";
import type { Context, Day, Stay, Stop } from "../../kernel/index.ts";
import { addDays } from "../../shared/day.ts";
import { beginningOf } from "../../shared/due.ts";
import { screens, toast } from "../../ui/index.ts";
import type { Dates } from "./dates.ts";
import { message, speaker, totals } from "./reminders.ts";

const unreadWords = (count: number) => count === 1
  ? { zh: "1 条未读提醒", en: "1 unread reminder" }
  : { zh: `${count} 条未读提醒`, en: `${count} unread reminders` };

export function daily(context: Context, dates: Dates) {
  let today: Day | undefined, stop: Stop | undefined, notice: ReturnType<typeof toast> | undefined;
  let person: Stay | undefined, session: AbortSignal | undefined;
  let unread: readonly Reminding[] = [], visible: readonly Reminding[] = [];
  const told = new Set<string>();
  const watches = new Set<() => void>();
  const ui = context.has(screens) ? context.use(screens) : null;
  function status(_: Stay, render: (state: { words: string }) => void) {
    const ui = context.has(screens) ? context.use(screens) : null;
    const refresh = () => render({ words: unread.length ? context.say(unreadWords(unread.length)) : "" });
    const stop = ui ? ui.host.language.subscribe(refresh) : undefined;
    watches.add(refresh);
    refresh();
    return () => { watches.delete(refresh); stop?.(); };
  }
  const count = () => { for (const refresh of watches) refresh(); };
  const withdraw = () => { notice?.close(); notice = undefined; visible = []; };

  function attach(now: AbortSignal) {
    if (context.signal.aborted || now.aborted) return;
    session = now;
    person = undefined;
    now.addEventListener("abort", () => {
      if (session !== now) return;
      session = undefined;
      person = undefined;
      withdraw();
    }, { once: true });
    show();
  }

  function show() {
    if (!today || today !== dates.today || !context.setting(remind) || !unread.length) return withdraw();
    const day = today;
    if (context.own.get(announced, speaker(context.me))?.day !== day && unread.some(one => one.private === false)) {
      context.work.once("announce", "soon", async caller => {
        if (dates.today !== day || !context.setting(remind)) return;
        const rows = unread.filter(one => one.private === false);
        if (!rows.length) return;
        const { out } = await caller.call(announce, {});
        if (out.first) context.emit(reminded, { day, counts: totals(rows), ...(rows.length === 1 && { only: rows[0]!.item }) });
      }, context.own);
    }
    if (!ui || !session) return;
    if (notice?.open) {
      if (visible.length === unread.length && unread.every((row, i) => row.reminder === visible[i]!.reminder && (unread.length > 1 || row.title === visible[i]!.title))) return;
    } else if (unread.every(row => told.has(row.reminder))) return;
    const rows = unread, me = person ??= ui.stay(AbortSignal.any([context.signal, session]));
    visible = rows;
    for (const row of rows) told.add(row.reminder);
    const read = async (event: Event) => {
      if (day === dates.today) await me.call(markRead, { reminders: rows.map(one => one.reminder) }, { press: ui.pressed(event) });
    };
    notice = toast(ui.here, {
      key: "calendar.day", text: message(rows), lasting: true, arrives: true,
      closed: event => { void read(event).catch(error => ui.host.report(error, ui.here)); },
      action: { label: ["查看", "Show"], onPress: async ({ event }) => {
        await read(event);
        if (rows.length === 1) await me.call(openItem, { item: rows[0]!.item });
        else await me.call(openReminders, {});
      } },
    });
  }

  function arm() {
    const day = dates.today;
    if (day !== today) {
      stop?.();
      withdraw();
      told.clear();
      unread = [];
      today = day;
      stop = context.answer(listReminders, { day }, answer => {
        if (answer.day !== today) return;
        unread = answer.reminders.filter(one => !one.read);
        count();
        show();
      });
    }
    context.work.at(beginningOf(addDays(day, 1)), "day", arm, "every-device");
  }

  if (ui) {
    if (ui.whenAttached) context.defer(ui.whenAttached(attach));
    else attach(context.signal);
  }
  context.defer(context.settings([remind], show));
  context.defer(() => { stop?.(); withdraw(); });
  return { arm, status };
}
