import { calendarModule } from "../../contracts/calendar.ts";
import { implement } from "../../kernel/index.ts";
import { Dates } from "./dates.ts";
import { daily } from "./daily.ts";
import { acknowledge, announceOnce, reminders } from "./reminders.ts";

export default implement(calendarModule, context => {
  const dates = new Dates(context);
  return {
    alarms: daily(context, dates),
    operations: {
      announce: tx => announceOnce(tx, dates.today),
      listDated: (asked, eye) => dates.read(eye, asked),
      listReminders: ({ day }, eye) => reminders(dates, eye, day),
      markRead: (tx, { reminders }) => acknowledge(tx, dates.today, reminders),
    },
  };
});
