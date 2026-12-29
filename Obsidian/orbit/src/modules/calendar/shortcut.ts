import { calendarMain } from "../../contracts/calendar.ts";
import { inboxModule, inboxView } from "../../contracts/inbox.ts";
import type { Context } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import type { Dates } from "./dates.ts";

export async function open(context: Context, dates: Dates, offered: boolean) {
  const ui = context.use(screens);
  const show = async () => {
    if (context.isOn(inboxModule)) await ui.open(inboxView);
    else await ui.open(calendarMain, { day: dates.today });
  };
  if (!offered) {
    await show();
    return { shown: "here" as const };
  }
  toast(ui.here, {
    key: "calendar.open", text: ["Agent 想给你看看今天的提醒", "Your agent wants to show you today’s reminders"],
    action: { label: ["查看", "Show"], onPress: show }, lasting: true,
  });
  return { shown: "offered" as const };
}
