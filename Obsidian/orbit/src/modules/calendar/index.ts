import { calendarModule, reminderStatus } from "../../contracts/calendar.ts";
import { implement } from "../../kernel/index.ts";
import { Dates } from "./dates.ts";
import { daily } from "./daily.ts";
import { open } from "./shortcut.ts";
import { acknowledge, announceOnce, reminders } from "./reminders.ts";

export default implement(calendarModule, context => {
  const dates = new Dates(context), day = daily(context, dates);
  return {
    alarms: day.arm,
    gives: { [reminderStatus.id]: day.status },
    operations: {
      announce: tx => announceOnce(tx, dates.today),
      openReminders: (_, { by }) => open(context, dates, !!by.agent),
      listDated: (asked, eye) => dates.read(eye, asked),
      listReminders: ({ day }, eye) => reminders(dates, eye, day),
      markRead: (tx, { reminders }) => acknowledge(tx, dates.today, reminders),
    },
  };
});
