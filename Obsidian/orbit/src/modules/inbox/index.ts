import { clock, countForBoard, inboxModule, inboxView, kinds, limits, reports, SNAPSHOT_VERSION, scrubReports, scrubSnapshots, snapshotOf, snapshots } from "../../contracts/inbox.ts";
import { implement, Refusal, type By } from "../../kernel/index.ts";
import { screens, toast } from "../../ui/index.ts";
import { Entries, inOrder, inProgressOrder, readSettledSnapshots, searched, theClock } from "./entries.ts";
import { createInboxEraseCopy, reportMatches, scrubSnapshotRow, targetIds } from "./erase-copies.ts";
import { applyMarkUpdates, type MarkBatch } from "./marks.ts";
import { takeOverMarks } from "./old.ts";
import { page } from "./page.ts";
import { createReport, waitingReports } from "./reports.ts";

const assertOrbit = (me: string, by: By, words: { readonly zh: string; readonly en: string }) => {
  if (by.agent || by.person !== me) throw new Refusal("not-allowed", words);
};

export default implement(inboxModule, context => {
  const entries = new Entries(context);
  return {
    operations: {
      async listWaiting({ of = "waiting", search, mentions, includeAll = true, limit = limits.page }, eye) {
        const { here, away, progress, missing } = await entries.read(eye, true);
        const counts = { waiting: here.length, unread: here.reduce((sum, one) => sum + Number(!one.read), 0), away: away.length };
        if (of === "progress") {
          const rows = searched(progress, search ?? "");
          return {
            entries: [...rows].sort(inProgressOrder).slice(0, limit),
            all: rows.length,
            missing,
            counts,
          };
        }
        const shown = of === "away" ? away : here;
        const rows = searched(mentions ? shown.filter(one => one.kind === "decide" || one.kind === "mention" && (includeAll || !one.broadcast)) : shown, search ?? "");
        const order = mentions ? (a: typeof rows[number], b: typeof rows[number]) => (a.where ?? "").localeCompare(b.where ?? "") || inOrder(a, b) : inOrder;
        const activeKeys = new Set([...here, ...away].map(one => one.entry));
        const recent = !mentions && of === "away"
          ? readSettledSnapshots(eye, context.workspace.kind).filter(one => !activeKeys.has(one.entry))
          : undefined;
        return {
          entries: [...rows].sort(order).slice(0, limit),
          all: rows.length,
          missing,
          counts,
          ...(recent?.length ? { settled: recent } : {}),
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
      updateEntries: {
        look: (input, eye) => entries.resolveMarks(eye, input),
        do(tx, input, batch: MarkBatch) {
          applyMarkUpdates(tx, batch, input, context.workspace.kind === "solo", context.now());
        },
      },
      reportWork(tx, input) {
        return createReport(tx, input, context.now());
      },
      takeOver: takeOverMarks(context, entries),
      saveSnapshot(tx, { of, entries: rows, all, counts, settled: settledRows }) {
        const workspace = context.workspace.kind, person = workspace === "solo" ? "" : tx.by.person;
        const key = snapshotOf(workspace, tx.by.person, of);
        const existing = tx.get(snapshots, key);
        const values = { version: SNAPSHOT_VERSION, person, workspace, savedAt: tx.now, entries: rows, all, counts, ...(settledRows !== undefined ? { settled: settledRows } : existing?.settled ? { settled: existing.settled } : {}) };
        if (existing) tx.change(snapshots, key, values);
        else tx.create(snapshots, values, { key });
      },
      ring(tx, { at }) {
        if (tx.get(clock, theClock)) tx.change(clock, theClock, { rang: at });
        else tx.create(clock, { rang: at }, { key: theClock });
      },
      scrubSnapshots(tx, { snapshots: ids, targets }) {
        assertOrbit(context.me, tx.by, scrubSnapshots.refuses["not-allowed"]);
        const keys = targetIds(targets);
        let scrubbed = 0;
        if (!keys.size) return { scrubbed };
        for (const id of ids) {
          const row = tx.get(snapshots, id);
          if (!row) continue;
          const next = scrubSnapshotRow(row, keys);
          if (!next.removed) continue;
          scrubbed += next.removed;
          if (!next.entries.length && !next.settled.length) tx.delete(snapshots, id);
          else tx.change(snapshots, id, { entries: next.entries, settled: next.settled, all: next.all, counts: next.counts });
        }
        return { scrubbed };
      },
      scrubReports(tx, { reports: ids, targets }) {
        assertOrbit(context.me, tx.by, scrubReports.refuses["not-allowed"]);
        const keys = targetIds(targets);
        let scrubbed = 0;
        if (!keys.size) return { scrubbed };
        for (const id of ids) {
          const row = tx.get(reports, id);
          if (!row || !reportMatches(row, keys)) continue;
          tx.delete(reports, id);
          scrubbed++;
        }
        return { scrubbed };
      },
      async openInbox(_, { by }) {
        const ui = context.use(screens), open = () => ui.open(inboxView);
        if (!by.agent) { await open(); return { shown: "here" }; }
        toast(ui.here, { key: "inbox.open", text: ["Agent 想给你看看收件箱", "Your agent wants to show you the inbox"], action: { label: ["打开收件箱", "Open the inbox"], onPress: open }, lasting: true, arrives: true });
        return { shown: "offered" };
      },
    },
    gives: {
      "inbox.erase-copies": createInboxEraseCopy(context),
      "inbox.main": page(context),
      "inbox.reports": waitingReports(context),
    },
  };
});
