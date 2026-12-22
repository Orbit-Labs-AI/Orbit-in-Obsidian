"use strict";

const FILE = "orbit-sync/held-since.json";

class HeldSince {
  async update(host, held) {
    const now = host.clock.now();
    if (!this.dates) {
      const { value } = await host.readJson(FILE).catch(() => ({}));
      this.dates = new Map(Object.entries(value?.schema === 1 ? value.paths || {} : {}));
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
        await host.writeJson(FILE, { schema: 1, paths: Object.fromEntries(next) }, { flush: true });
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
