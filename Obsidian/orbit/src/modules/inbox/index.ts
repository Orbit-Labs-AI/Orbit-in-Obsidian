import { clock, inboxModule, inboxView, kinds, limits, marks, theClock, updateEntries } from "../../contracts/inbox.ts";
import { implement, Refusal } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { Entries, inOrder, markOf, searched } from "./entries.ts";
import { page } from "./page.ts";

const DAY = 86_400_000;

export default implement(inboxModule, context => {
  const entries = new Entries(context);
  return {
    operations: {
      async listWaiting({ of = "waiting", search, limit = limits.page }, eye) {
        const { here, away, missing } = await entries.read(eye), rows = searched(of === "away" ? away : here, search ?? "");
        return {
          entries: [...rows].sort(inOrder).slice(0, limit), all: rows.length, missing,
          counts: { waiting: here.length, unread: here.reduce((sum, one) => sum + Number(!one.read), 0), away: away.length },
        };
      },
      async countWaiting(_, eye) {
        const { here } = await entries.read(eye);
        return { count: here.reduce((sum, one) => sum + Number(kinds[one.kind].calls), 0) };
      },
      updateEntries(tx, { entries: which, set }) {
        if ("until" in set) {
          const ahead = Date.parse(set.until) - context.now();
          if (ahead <= 0 || ahead > limits.laterDays * DAY) throw new Refusal("wrong-time", updateEntries.refuses["wrong-time"]);
        }
        const { person, agent } = tx.by;
        const change = "read" in set ? { read: set.read } : "away" in set ? { away: set.away, until: null } : { until: set.until, away: false, read: false };
        for (const { entry, round } of which) {
          const mark = markOf(person, "read" in set ? agent?.id ?? null : null, entry), kept = tx.get(marks, mark);
          if (!kept) tx.create(marks, { person, round, read: false, away: false, until: null, ...change }, { key: mark });
          else tx.change(marks, mark, kept.round === round ? change : { round, read: false, away: false, until: null, ...change });
        }
      },
      ring(tx, { at }) {
        if (tx.get(clock, theClock)) tx.change(clock, theClock, { rang: at });
        else tx.create(clock, { rang: at }, { key: theClock });
      },
      async openInbox(_, { by }) {
        const ui = context.use(screens), open = () => ui.open(inboxView);
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "inbox.open", text: ["Agent 想给你看看收件箱", "Your agent wants to show you the inbox"], action: { label: ["打开收件箱", "Open the inbox"], onPress: open }, lasting: true });
        return { shown: "offered" };
      },
    },
    gives: { "inbox.main": page(context) },
  };
});
