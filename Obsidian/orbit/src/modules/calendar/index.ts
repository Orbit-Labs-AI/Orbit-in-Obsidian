import { announced, calendarMain, calendarModule, exportDialog, reminderStatus } from "../../contracts/calendar.ts";
import { implement } from "../../kernel/index.ts";
import { Dates, theRing } from "./dates.ts";
import { daily } from "./daily.ts";
import { calendarExporter } from "./file.ts";
import { calendarPage } from "./page.ts";
import { open } from "./shortcut.ts";
import { acknowledge, announceOnce, reminders } from "./reminders.ts";

export { exportCalendarLine, exportCalendarMore } from "./file.ts";

export default implement(calendarModule, context => {
  const dates = new Dates(context), day = daily(context, dates), exporter = calendarExporter(context, dates);
  return {
    alarms: day.arm,
    gives: { [calendarMain.id]: calendarPage(dates), [reminderStatus.id]: day.status, [exportDialog.id]: exporter.drawDialog },
    operations: {
      announce: tx => announceOnce(tx, dates.today),
      ring(tx, { at }) {
        if (tx.get(announced, theRing)) tx.change(announced, theRing, { rang: at });
        else tx.create(announced, { rang: at }, { key: theRing });
      },
      exportCalendar: exporter.operation,
      openCalendar: (input, { by }) => open(context, dates, !!by.agent, input),
      openReminders: (_, { by }) => open(context, dates, !!by.agent),
      listDated: (asked, eye) => dates.read(eye, asked),
      listReminders: ({ day }, eye) => reminders(dates, eye, day),
      markRead: (tx, { reminders }) => acknowledge(tx, dates.today, reminders),
    },
  };
});
