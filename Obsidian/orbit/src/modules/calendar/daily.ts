import { announce, announced, listReminders, markRead, remind, reminded, type Reminding } from "../../contracts/calendar.ts";
import { openItem } from "../../contracts/detail.ts";
import { openInbox } from "../../contracts/inbox.ts";
import type { Context, Day, Stop } from "../../kernel/index.ts";
import { addDays } from "../../shared/day.ts";
import { beginningOf } from "../../shared/due.ts";
import { screens, toast } from "../../ui/index.ts";
import type { Dates } from "./dates.ts";
import { message, speaker, totals } from "./reminders.ts";

export function daily(context: Context, dates: Dates) {
  let today: Day | undefined, stop: Stop | undefined, notice: ReturnType<typeof toast> | undefined;
  let unread: readonly Reminding[] = [];
  const told = new Set<string>();
  const withdraw = () => { notice?.close(); notice = undefined; };

  function show() {
    if (!today || today !== dates.today || !context.setting(remind) || !unread.length) return withdraw();
    const shared = unread.filter(one => one.private === false);
    const day = today;
    if (shared.length && context.own.get(announced, speaker(context.me))?.day !== day) {
      context.work.once("announce", "soon", async caller => {
        if (dates.today !== day || !context.setting(remind)) return;
        const rows = unread.filter(one => one.private === false);
        if (!rows.length) return;
        const { out } = await caller.call(announce, {});
        if (out.first) context.emit(reminded, { day, counts: totals(rows), ...(rows.length === 1 && { only: rows[0]!.item }) });
      });
    }
    if (!context.has(screens) || !notice?.open && unread.every(row => told.has(row.reminder))) return;
    const ui = context.use(screens), rows = unread;
    for (const row of rows) told.add(row.reminder);
    const read = async (event: Event) => {
      if (day === dates.today) await context.own.call(markRead, { reminders: rows.map(one => one.reminder) }, { press: ui.pressed(event) });
    };
    notice = toast(ui.here, {
      key: "calendar.day", text: message(rows), lasting: true,
      closed: event => { void read(event).catch(error => ui.host.report(error, ui.here)); },
      action: { label: ["查看", "Show"], onPress: async ({ event }) => {
        await read(event);
        if (rows.length === 1) await context.own.call(openItem, { item: rows[0]!.item });
        else await context.own.call(openInbox, {});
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
        show();
      });
    }
    context.work.at(beginningOf(addDays(day, 1)), "day", arm, "every-device");
  }

  context.settings([remind], show);
  context.defer(withdraw);
  return arm;
}
