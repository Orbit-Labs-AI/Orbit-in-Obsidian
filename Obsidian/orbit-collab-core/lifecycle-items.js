"use strict";

const { stableId } = require("./markdown");
const { T, chk } = require("./lifecycle-records");
const { t } = require("../orbit-core/runtime/i18n");
const { keyOf: ik } = require("./lifecycle-steps");

const ownRecord = (op, i) => stableId(`orbit-lifecycle\0${op.id}\0${ik(i)}`);
const archiveRef = r => r?.history?.findLast(e => e.patch?.archived !== undefined)?.id || (r?.heads?.length ? stableId(JSON.stringify([...r.heads].sort())) : "");
const STEP_DO = {
  flag: async (api, i, { own, isWritten, sure }) => {
    if (isWritten) return own;
    const r = api.get("decision", i.id);
    if (!r || r.archived) return null;
    sure();
    await api.archive("decision", i.id, { expectedHeads: r.heads, flag: own, beforeWrite: sure });
    return own;
  },
  field: async (api, i, { own, sure }) => {
    const r = api.get("task", i.id);
    if (archiveRef(r) === own) return own;
    if (!r || r.values?.archived === true) return null;
    sure();
    await api.mutate("task", i.id, { archived: true }, { expectedHeads: r.heads, beforeWrite: sure, event: own });
    return archiveRef(api.get("task", i.id));
  },
  purge: async (api, i, { own, isWritten, sure }) => {
    if (isWritten) return own;
    const r = api.hidden(i.kind, i.id) ? null : api.get(i.kind, i.id);
    if (!r) return null;
    sure();
    await api.purge(i.kind, i.id, { expectedHeads: r.heads, receipt: own, beforeWrite: sure });
    return own;
  },
  promote: async (_api, i, { workspace }) => (workspace.promotedTask(i.id) || workspace.get(i.id) ? (await workspace.promote(i.id, {})).id : null),
};
const STEP_UNDO = {
  flag: async (api, i, isOwn) => { const flag = i.ref || T(api.get("decision", i.id)?.archived?.flag); if (isOwn(flag)) await api.unarchive("decision", i.id, { flag }); },
  field: async (api, i) => {
    const r = api.get("task", i.id);
    requireReadable(r ? 0 : 1);
    if (r.values?.archived === true && (!i.ref || i.ref === archiveRef(r))) await api.mutate("task", i.id, { archived: false }, { expectedHeads: r.heads });
  },
  purge: async (api, i, isOwn) => { if (isOwn(i.ref)) await api.restore(i.ref); },
};

const requireReadable = count => chk(!count, t("{count} record(s) to bring back cannot be read on this device; Orbit tries again once they can be read.", { count }));

async function readForUndo(api, items) {
  const cold = i => api?.isCold?.(i.kind, i.id);
  const packed = items.filter(i => i.done && STEP_UNDO[i.step] && cold(i));
  for (let n = 0; n < packed.length; n += 1000) {
    const batch = packed.slice(n, n + 1000);
    try { await api.thaw({ keys: batch.map(i => i.kind + "/" + i.id) }); }
    catch { requireReadable(batch.length); }
    requireReadable(batch.filter(cold).length);
  }
}

module.exports = { STEP_DO, STEP_UNDO, ownRecord, readForUndo, requireReadable };
