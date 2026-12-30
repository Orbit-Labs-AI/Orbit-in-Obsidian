import { calendarMain, type openCalendar } from "../../contracts/calendar.ts";
import { inboxModule, inboxView } from "../../contracts/inbox.ts";
import type { Context, Of } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import type { Dates } from "./dates.ts";

export async function open(context: Context, dates: Dates, offered: boolean, visit?: Of<typeof openCalendar.input>) {
  const ui = context.use(screens);
  const show = async () => {
    if (visit) await ui.open(calendarMain, visit);
    else if (context.isOn(inboxModule)) await ui.open(inboxView);
    else await ui.open(calendarMain, { day: dates.today });
  };
  if (!offered) {
    await show();
    return { shown: "here" as const };
  }
  toast(ui.here, {
    key: visit ? "calendar.open" : "calendar.open-reminders",
    text: visit ? ["Agent 想打开日历", "Your agent wants to open the calendar"] : ["Agent 想给你看看今天的提醒", "Your agent wants to show you today’s reminders"],
    action: { label: ["查看", "Show"], onPress: show }, lasting: true, arrives: true,
  });
  return { shown: "offered" as const };
}
