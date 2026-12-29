import type { StateEntry, StateSource } from "../../contracts/logs.ts";
import { storeDiagnostics, storeModule, type StoreInspection } from "../../contracts/store.ts";
import type { Moment, Name } from "../../kernel/index.ts";
import { buildStoreStatus } from "./status.ts";

const seeWhy: Name = { zh: "查看原因", en: "See why" };

/** Records that can't be read or sent stand still; those whose earlier step is on its way are syncing. */
export const storeState = (inspection: StoreInspection, solo: boolean): StateSource => ({
  async read() {
    const { aside, capacity, held, missing } = buildStoreStatus(await inspection.health(), inspection.logStats(), inspection.collections(), solo);
    const stuck = [...aside, ...held, ...capacity.level === "limit" ? [capacity] : []].map(({ summary }) => summary), others = stuck.length - 1;
    const waiting = missing.reduce((sum, one) => sum + Math.max(1, one.waiting), 0), found: StateEntry[] = [];
    const about = { module: storeModule.id, item: null, private: false, action: { label: seeWhy, kind: "open-view", target: storeDiagnostics.id } } as const;
    if (stuck.length) found.push({
      ...about, id: "stuck", bucket: "blocked", title: storeModule.name!, since: null,
      reason: others ? { zh: `${stuck[0]!.zh}另有 ${others} 项。`, en: `${stuck[0]!.en} And ${others} more.` } : stuck[0]!,
    });
    if (waiting) found.push({
      ...about, id: "missing", bucket: "syncing", title: { zh: "其他设备上的修改", en: "Changes from other devices" }, since: missing.map(one => one.since).sort()[0] as Moment,
      reason: {
        zh: `有 ${waiting} 处修改在等它们的上一步，到了会自动继续。`,
        en: `${waiting === 1 ? "One change waits" : `${waiting} changes wait`} for the step before. It goes on by itself once that has arrived.`,
      },
    });
    return found;
  },
});
