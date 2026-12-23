"use strict";

const RENAME_WAIT_MS = 10000, HOLD_LIMIT_MS = 30000, INDEX_BATCH = 50;
const listed = p => typeof p === "string" && p !== "" && !p.split("/").some(part => part.startsWith("."));

function createLanding(app, { logger = null, clock = globalThis } = {}) {
  const reported = new Set(), holds = new Set();
  let overtaken = null, lost = 0;
  const report = (event, data = {}) => {
    if (reported.has(event)) return;
    reported.add(event);
    logger?.warn?.(event, data);
  };

  const saveNow = owner => { try { return owner?.requestSaveConfig?.run?.(); } catch { return undefined; } };

  function write(work) {
    const saves = [app.vault, app.internalPlugins, app.plugins].map(saveNow).filter(Boolean);
    return saves.length ? Promise.allSettled(saves).then(() => takeTurn(work)) : takeTurn(work);
  }

  function takeTurn(work) {
    const { adapter } = app.vault;
    if (typeof adapter?.queue !== "function") {
      report("sync.file-queue-missing");
      lost++;
      return Promise.resolve().then(work);
    }
    return new Promise((resolve, reject) => {
      let begun = false;
      const run = () => {
        begun = true;
        const done = Promise.resolve().then(work);
        done.then(resolve, reject);
        return done.catch(() => {});
      };
      Promise.resolve(adapter.queue(run)).catch(error => {
        report("sync.file-queue-given-up", { error: error?.message || "Error" });
        lost++;
        if (!begun) void run();
      });
    });
  }

  async function showPulled(paths, stopped) {
    const { adapter } = app.vault, shown = [...new Set(paths || [])].filter(listed);
    if (typeof adapter?.reconcileInternalFile !== "function") return;
    for (let at = 0; at < shown.length && !stopped(); at += INDEX_BATCH) {
      await write(async () => { for (const p of shown.slice(at, at + INDEX_BATCH)) { try { await adapter.reconcileInternalFile(p); } catch {} } });
    }
  }

  async function holdRenames() {
    const renames = app.fileManager?.updateQueue;
    if (typeof renames?.queue !== "function") {
      report("sync.rename-queue-missing");
      return async () => {};
    }
    if (overtaken) return async () => {};
    let end, begin;
    const over = new Promise(resolve => { end = resolve; }), turn = new Promise(resolve => { begin = resolve; });
    const hold = { ended: false, timer: null, end() { hold.ended = true; clock.clearTimeout(hold.timer); holds.delete(hold); end(); } };
    holds.add(hold);
    Promise.resolve(renames.queue(() => { if (overtaken === hold) overtaken = null; begin(true); return over; })).catch(() => {});
    const mine = await Promise.race([turn, over, new Promise(resolve => { hold.timer = clock.setTimeout(() => resolve(false), RENAME_WAIT_MS); })]);
    clock.clearTimeout(hold.timer);
    if (mine !== true) {
      if (!hold.ended) {
        overtaken = hold;
        logger?.info?.("sync.rename-wait-over", { ms: RENAME_WAIT_MS });
      }
      hold.end();
      return async () => {};
    }
    hold.timer = clock.setTimeout(() => hold.end(), HOLD_LIMIT_MS);
    return async paths => { try { await showPulled(paths, () => hold.ended); } finally { hold.end(); } };
  }

  return { write, holdRenames, turnsLost: () => lost, dispose() { for (const hold of [...holds]) hold.end(); } };
}

module.exports = { createLanding };
