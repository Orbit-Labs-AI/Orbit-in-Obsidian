"use strict";

const nodePath = require("node:path");
const { KEPT_DIR } = require("./protection");
const { MOVES_LOG } = require("./private-sort");
const { MAINTENANCE_TIMEOUT_MS } = require("./git");

const DAY = 24 * 3600000, MAINTAIN_DELAY_MS = 30000, STALE_MS = 10 * 60000;
const KEEP_DAYS = 30, MOVES_MAX_BYTES = 1048576;
const MAINTAINED = "orbit-sync/maintenance.json", HELD_DELETES = "orbit-sync/held-deletes.json", INDEX = "orbit-sync-index-";

class LocalPart {
  planMaintenance() {
    if (this.stopped || this.maintainTimer || (this.maintainedAt !== undefined && this.clock.now() - this.maintainedAt < DAY)) return;
    this.maintainTimer = this.clock.setTimeout(() => { this.maintainTimer = null; void this.maintain().catch(() => {}); }, MAINTAIN_DELAY_MS);
  }
  async maintain({ force = false } = {}) {
    if (this.stopped || this.running || this.busy() || (!force && this.isActive())) return false;
    await this.locate();
    const file = this.gitFile(MAINTAINED.split("/").join(nodePath.sep));
    if (this.maintainedAt === undefined) {
      try { this.maintainedAt = Number(JSON.parse(await this.fs.readFile(file, "utf8")).at) || 0; } catch { this.maintainedAt = 0; }
    }
    if (!force && this.clock.now() - this.maintainedAt < DAY) return false;
    const budget = Number.isFinite(this.settings?.maintenanceTimeoutMs) && this.settings.maintenanceTimeoutMs > 0
      ? this.settings.maintenanceTimeoutMs : MAINTENANCE_TIMEOUT_MS;
    return this.exclusive(async () => {
      if (this.stopped || await this.pausedUntil() || (await this.heldLocks()).length) return false;
      const started = this.clock.now();
      this.maintainedAt = started;
      try { await this.fs.mkdir(nodePath.dirname(file), { recursive: true }); await this.fs.writeFile(file, JSON.stringify({ at: started }) + "\n"); } catch {}
      let failed = "";
      try {
        await this.git.run(["-c", "gc.autoDetach=false", "-c", "maintenance.autoDetach=false", "maintenance", "run", "--auto", "--quiet"], { timeout: budget });
        if (!this.stopped) await this.git.run(["commit-graph", "write", "--reachable", "--changed-paths"], { timeout: budget });
      } catch (error) { failed = String(error?.code === "TIMEOUT" ? "TIMEOUT" : error?.name || "Error"); }
      try {
        const ms = this.clock.now() - started;
        if (failed) this.log?.warn?.("sync.maintenance-failed", { ms, error: failed }); else this.log?.perf?.("sync.maintenance", ms);
      } catch {}
      return !failed;
    });
  }

  async cleanupLocal({ dryRun = true } = {}) {
    await this.locate();
    const work = async () => {
      const items = [], now = this.clock.now(), fs = this.fs;
      const shown = file => `.git/${nodePath.relative(this.gitDir, file).split(nodePath.sep).join("/")}`;
      const sizeOf = async file => {
        let stat;
        try { stat = await fs.lstat(file); } catch { return 0; }
        if (!stat.isDirectory()) return stat.size;
        let total = 0;
        for (const name of await fs.readdir(file).catch(() => [])) total += await sizeOf(nodePath.join(file, name));
        return total;
      };
      const remove = async (kind, file, bytes, recursive = false) => {
        items.push({ kind, path: shown(file), bytes });
        if (dryRun) return;
        try { if (recursive) await fs.rm(file, { recursive: true, force: true }); else await fs.unlink(file); }
        catch (error) { items.at(-1).error = String(error?.code || "error"); }
      };
      const keptRoot = this.gitFile(KEPT_DIR.split("/").join(nodePath.sep));
      for (const name of await fs.readdir(keptRoot).catch(() => [])) {
        const folder = nodePath.join(keptRoot, name);
        let at = Date.parse(name.replace(/T(\d\d)-(\d\d)-(\d\d)/, "T$1:$2:$3"));
        if (!Number.isFinite(at)) { try { at = (await fs.stat(folder)).mtimeMs; } catch { continue; } }
        const bytes = await sizeOf(folder), empty = !(await fs.readdir(folder).catch(() => [""])).length;
        if (empty || now - at > KEEP_DAYS * DAY) {
          await remove("kept", folder, bytes, true);
          if (!dryRun && !items.at(-1).error) for (const [path, kept] of this.keptHash || []) if (kept?.folder === shown(folder)) this.keptHash.delete(path);
        }
      }
      const moves = this.gitFile(MOVES_LOG.split("/").join(nodePath.sep));
      try {
        const size = (await fs.stat(moves)).size;
        if (size > MOVES_MAX_BYTES) {
          const text = await fs.readFile(moves, "utf8"), lines = text.split("\n").filter(Boolean), keep = [];
          let bytes = 0;
          for (let index = lines.length - 1; index >= 0; index--) { bytes += Buffer.byteLength(lines[index], "utf8") + 1; if (bytes > MOVES_MAX_BYTES) break; keep.unshift(lines[index]); }
          const next = keep.length ? `${keep.join("\n")}\n` : "";
          items.push({ kind: "moves", path: shown(moves), bytes: size - Buffer.byteLength(next, "utf8") });
          if (!dryRun) { const temp = `${moves}.tmp`; await fs.writeFile(temp, next, "utf8"); await fs.rename(temp, moves); }
        }
      } catch {}
      for (const name of (await fs.readdir(this.gitDir).catch(() => [])).filter(item => item.startsWith(INDEX))) {
        const file = this.gitFile(name);
        try { const stat = await fs.stat(file); if (now - stat.mtimeMs > STALE_MS) await remove("index", file, stat.size); } catch {}
      }
      for (const lock of (await this.heldLocks()).filter(item => item.stale)) await remove("lock", lock.file, 0);
      const legacy = this.gitFile(HELD_DELETES.split("/").join(nodePath.sep));
      try { await remove("legacy", legacy, (await fs.stat(legacy)).size); } catch {}
      if (!dryRun && items.some(item => item.kind === "lock") && this.state.staleLock) this.set({ staleLock: false });
      return items;
    };
    return dryRun ? work() : this.exclusive(work);
  }
}

module.exports = { LocalPart, KEEP_DAYS, DAY };
