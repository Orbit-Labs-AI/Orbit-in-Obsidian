"use strict";

const FILE = "orbit-sync/held-since.json";
const datesOf = value => (value.schema === 1 ? new Map(Object.entries(value.paths || {})) : null);

class HeldSince {
  async update(host, held) {
    const now = host.clock.now();
    if (!this.dates) {
      try { this.dates = (await host.openJson(FILE, datesOf)).value || new Map(); }
      catch (error) {
        for (const [, entry] of held) entry.since ??= now;
        host._log("warn", "sync.access-time-not-read", { error: error?.code || error?.name });
        return { added: [], released: [] };
      }
    }
    const next = new Map(), added = [];
    for (const [path, entry] of held) {
      if (entry.reason === "typing") { entry.since ??= now; continue; }
      const old = this.dates.get(path), { action, from } = entry;
      const same = old?.action === action && old?.from === from && Number.isFinite(old?.since) && old.since >= 0;
      entry.since = same ? old.since : now;
      if (!same) added.push(path);
      next.set(path, { action, ...(from ? { from } : {}), since: entry.since });
    }
    const released = [...this.dates.keys()].filter(p => !next.has(p));
    this.dates = next;
    if (added.length || released.length || this.retry) {
      try {
        await host.writeJson(FILE, { schema: 1, paths: Object.fromEntries(next) });
        this.retry = false;
      } catch (error) {
        this.retry = true;
        host._log("warn", "sync.access-time-not-saved", { error: error?.code || error?.name });
      }
    }
    return { added, released };
  }
}

module.exports = { HeldSince };
