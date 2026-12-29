import { clock, countForBoard, inboxModule, inboxView, kinds, limits, markOf, marks, SNAPSHOT_VERSION, snapshotOf, snapshots, theClock, updateEntries } from "../../contracts/inbox.ts";
import { implement, Refusal } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { Entries, inOrder, searched } from "./entries.ts";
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
      async countPanels(_, eye) {
        const { here } = await entries.read(eye);
        return countForBoard(here);
      },
      updateEntries(tx, { entries: which, set, private: personal }) {
        if ("until" in set) {
          const ahead = Date.parse(set.until) - context.now();
          if (ahead <= 0 || ahead > limits.laterDays * DAY) throw new Refusal("wrong-time", updateEntries.refuses["wrong-time"]);
        }
        const { person, agent } = tx.by, alone = context.workspace.kind === "solo", isPrivate = Boolean(personal);
        for (const { entry, round } of which) {
          const mark = markOf(person, "read" in set ? agent?.id ?? null : null, entry, alone, isPrivate), kept = tx.get(marks, mark);
          const patch = "read" in set
            ? { readMark: { round, on: set.read } }
            : "away" in set
              ? { awayMark: { round, away: set.away, until: null } }
              : { awayMark: { round, away: false, until: set.until }, readMark: { round, on: false } };
          if (!kept) tx.create(marks, { person: alone ? "" : person, ...patch }, { key: mark, ...(isPrivate && { private: true }) });
          else tx.change(marks, mark, patch);
        }
      },
      saveSnapshot(tx, { of, entries: rows, all, counts }) {
        const workspace = context.workspace.kind, person = workspace === "solo" ? "" : tx.by.person;
        const key = snapshotOf(workspace, tx.by.person, of);
        const values = { version: SNAPSHOT_VERSION, person, workspace, savedAt: tx.now, entries: rows, all, counts };
        if (tx.get(snapshots, key)) tx.change(snapshots, key, values);
        else tx.create(snapshots, values, { key });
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
