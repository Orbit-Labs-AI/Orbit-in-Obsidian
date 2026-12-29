import { calendarModule } from "../../contracts/calendar.ts";
import { implement } from "../../kernel/index.ts";
import { Dates } from "./dates.ts";
import { acknowledge, reminders } from "./reminders.ts";

export default implement(calendarModule, context => {
  const dates = new Dates(context);
  return {
    operations: {
      listDated: (asked, eye) => dates.read(eye, asked),
      listReminders: ({ day }, eye) => reminders(dates, eye, day),
      markRead: (tx, { reminders }) => acknowledge(tx, dates.today, reminders),
    },
  };
});
