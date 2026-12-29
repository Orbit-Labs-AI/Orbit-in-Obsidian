import { clock, countForBoard, inboxModule, inboxView, kinds, limits, SNAPSHOT_VERSION, snapshotOf, snapshots } from "../../contracts/inbox.ts";
import { implement } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { Entries, inOrder, searched, theClock } from "./entries.ts";
import { applyMarkUpdates } from "./marks.ts";
import { page } from "./page.ts";

export default implement(inboxModule, context => {
  const entries = new Entries(context);
  return {
    operations: {
      async listWaiting({ of = "waiting", search, mentions, includeAll = true, limit = limits.page }, eye) {
        const { here, away, missing } = await entries.read(eye), shown = of === "away" ? away : here;
      const rows = searched(mentions ? shown.filter(one => one.kind === "decide" || one.kind === "mention" && (includeAll || !one.broadcast)) : shown, search ?? "");
      const order = mentions ? (a: typeof rows[number], b: typeof rows[number]) => (a.where ?? "").localeCompare(b.where ?? "") || inOrder(a, b) : inOrder;
        return {
          entries: [...rows].sort(order).slice(0, limit), all: rows.length, missing,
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
        applyMarkUpdates(tx, which, set, {
          alone: context.workspace.kind === "solo",
          personal: Boolean(personal),
          now: context.now(),
          maxLaterDays: limits.laterDays,
        });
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
