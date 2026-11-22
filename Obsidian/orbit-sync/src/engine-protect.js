"use strict";

const nodePath = require("node:path");
const { isProtected, topOf, keptFolder, KEPT_DIR } = require("./protection");

const PROTECT_LOOP_WINDOW_MS = 600000;
const PROTECT_LOOP_RESTORES = 3;
const LOOP_HOLD_REASON = "managed by the maintainers; it keeps changing on this device, so it stays uncommitted";

class ProtectPart {
  async protect(candidates, tracked, guard) {
    const rules = guard.rules, restore = [], aside = [], held = [];
    const lower = value => value.toLowerCase(), headTops = new Set([...tracked].map(path => lower(topOf(path))));
    const gone = new Map();
    const topGone = async top => { const key = lower(top); if (!gone.has(key)) gone.set(key, !(await this.exists(this.workFile(top)))); return gone.get(key); };
    const deletedOf = item => item.y === "D" || (item.x === "D" && item.y === " ");
    this.loopHeld ||= new Map(); this.reportedTop ||= new Set();
    const holdReason = guard.reason || "managed by the maintainers";
    const loopPaths = [...candidates.keys()].filter(path => this.loopHeld.has(path));
    if (loopPaths.length) {
      const blobs = await this.headBlobs(loopPaths);
      for (const path of loopPaths) {
        const now = blobs.get(path) || "", stored = this.loopHeld.get(path);
        if (stored === null) this.loopHeld.set(path, now);
        else if (stored !== now) { this.loopHeld.delete(path); this.restores?.delete(path); }
      }
    }
    for (const item of candidates.values()) {
      const path = item.path, inHead = tracked.has(path), deleted = deletedOf(item);
      if (isProtected(path, rules)) {
        if (guard.hold || this.loopHeld.has(path)) held.push({ path, reason: guard.hold ? holdReason : LOOP_HOLD_REASON });
        else if (inHead) restore.push({ path, deleted });
        else aside.push(path);
        continue;
      }
      if (!rules.topLevel) continue;
      const top = topOf(path);
      if (!inHead && !headTops.has(lower(top))) held.push({ path, reason: "new top-level entry; only the maintainers add these", top: true });
      else if (inHead && deleted && path.includes("/") && await topGone(top)) {
        if (guard.hold) held.push({ path, reason: holdReason }); else restore.push({ path, deleted: true, folder: top });
      }
    }
    const restoredDeleted = restore.filter(item => item.deleted).map(item => lower(item.path));
    if (restoredDeleted.length) {
      const handled = new Set([...aside, ...held.map(item => item.path)]);
      for (const item of candidates.values()) {
        if (handled.has(item.path) || tracked.has(item.path) || !item.path.includes("/")) continue;
        const path = lower(item.path);
        if (restoredDeleted.some(old => path.endsWith(`/${old}`))) aside.push(item.path);
      }
    }
    const fresh = [...aside, ...held.filter(item => item.top && !this.reportedTop.has(item.path)).map(item => item.path)].filter(path => { const item = candidates.get(path); return item && !deletedOf(item); });
    const settled = new Set([...restore.map(item => item.path), ...held.map(item => item.path), ...aside]);
    const sources = [...candidates.values()].filter(item => tracked.has(item.path) && deletedOf(item) && !settled.has(item.path)).map(item => item.path);
    if (fresh.length && sources.length && !guard.hold) {
      const hashes = await this.hashFiles(fresh), blobs = await this.headBlobs(sources), bySha = new Map(), byName = new Map();
      const nameOf = path => path.split("/").pop();
      for (const path of sources) {
        const sha = blobs.get(path); if (sha) bySha.set(sha, [...(bySha.get(sha) || []), path]);
        byName.set(nameOf(path), [...(byName.get(nameOf(path)) || []), path]);
      }
      const take = list => { while (list?.length) { const path = list.shift(); if (!settled.has(path)) return path; } return ""; };
      const pairs = [];
      for (const path of fresh) { const source = take(bySha.get(hashes.get(path) || "")); if (source) { settled.add(source); pairs.push(source); } else pairs.push(null); }
      for (const source of pairs) if (source) restore.push({ path: source, deleted: true });
      fresh.forEach((path, index) => {
        if (pairs[index]) return;
        for (const source of byName.get(nameOf(path)) || []) if (!settled.has(source)) { settled.add(source); restore.push({ path: source, deleted: true }); }
      });
    }
    const now = this.clock.now(), folder = keptFolder(now);
    if (!restore.length && !aside.length && !held.length) return [];
    const keptRoot = this.gitFile(folder.split("/").join(nodePath.sep));
    const target = path => nodePath.join(keptRoot, ...path.split("/"));
    const kept = [], moved = [], failed = new Map(), copied = new Map(), keptIn = new Map(), copiedNow = new Set();
    this.keptHash ||= new Map();
    const changedPaths = restore.map(item => item.path), restoredInodes = new Set();
    for (const path of changedPaths) {
      try { const stat = await this.fs.stat(this.workFile(path)); if (!stat.isFile()) continue; copied.set(path, { mtimeMs: stat.mtimeMs, size: stat.size }); if (stat.ino) restoredInodes.add(`${stat.dev}:${stat.ino}`); }
      catch {}
    }
    const hashes = copied.size ? await this.hashFiles([...copied.keys()]) : new Map();
    const heads = copied.size ? await this.headBlobs([...copied.keys()]) : new Map();
    const deletedRestores = new Set(restore.filter(item => item.deleted).map(item => item.path));
    const repeated = new Set([...copied.keys()].filter(path => !deletedRestores.has(path) && this.restoredBefore(path, hashes.get(path), heads.get(path))));
    for (const path of repeated) {
      copied.delete(path);
      held.push({ path, reason: LOOP_HOLD_REASON });
      this.loopHeld.set(path, heads.get(path));
      const count = (this.restores?.get(path) || []).filter(at => now - at < PROTECT_LOOP_WINDOW_MS).length;
      try { this.log?.warn?.("protect.loop", { path, count, same: true }); } catch {}
    }
    for (const path of [...copied.keys()]) {
      try {
        const sha = hashes.get(path) || "", previous = this.keptHash.get(path);
        if (sha && previous?.sha === sha && await this.keptCopyIntact(previous)) keptIn.set(path, previous.folder);
        else {
          await this.fs.mkdir(nodePath.dirname(target(path)), { recursive: true }); await this.fs.copyFile(this.workFile(path), target(path));
          keptIn.set(path, `.git/${folder}`);
          copiedNow.add(path);
          if (sha) this.keptHash.set(path, { sha, folder: `.git/${folder}`, file: target(path), size: copied.get(path).size });
          else this.keptHash.delete(path);
        }
        kept.push(path);
      } catch (error) { copied.delete(path); if (error?.code !== "ENOENT") failed.set(path, "managed by the maintainers; could not be kept aside"); }
    }
    const sameAsRestored = new Set();
    for (const path of aside) { const stat = await this.fs.stat(this.workFile(path)).catch(() => null); if (stat?.ino && restoredInodes.has(`${stat.dev}:${stat.ino}`)) sameAsRestored.add(path); }
    const wanted = restore.map(item => item.path).filter(path => !failed.has(path) && !repeated.has(path));
    for (const path of [...wanted, ...aside]) this.noteRestore(path, now);
    for (const path of aside) {
      try {
        if (sameAsRestored.has(path)) continue;
        await this.fs.mkdir(nodePath.dirname(target(path)), { recursive: true });
        try { await this.fs.rename(this.workFile(path), target(path)); }
        catch { await this.fs.copyFile(this.workFile(path), target(path)); await this.fs.unlink(this.workFile(path)); }
        moved.push(path); keptIn.set(path, `.git/${folder}`);
        await this.removeEmptyParents(path);
      } catch (error) { if (error?.code !== "ENOENT") failed.set(path, "managed by the maintainers; could not be kept aside"); }
    }
    const restoring = [], checkoutReady = [];
    for (const path of wanted) {
      const before = copied.get(path);
      if (before) {
        let changed = false;
        try { const stat = await this.fs.stat(this.workFile(path)); changed = stat.mtimeMs !== before.mtimeMs || stat.size !== before.size; } catch { changed = false; }
        if (changed) { if (copiedNow.has(path)) this.keptHash.delete(path); failed.set(path, "managed by the maintainers; changed while it was kept aside"); continue; }
      }
      checkoutReady.push(path);
    }
    if (checkoutReady.length === 1) {
      try { await this.git.run(["checkout", "HEAD", "--", checkoutReady[0]]); restoring.push(checkoutReady[0]); }
      catch { failed.set(checkoutReady[0], "managed by the maintainers; could not be restored (locked or read-only)"); }
    } else if (checkoutReady.length > 1) {
      try {
        await this.git.chunked(["checkout", "HEAD"], checkoutReady);
        restoring.push(...checkoutReady);
      } catch {
        for (const path of checkoutReady) {
          try { await this.git.run(["checkout", "HEAD", "--", path]); restoring.push(path); }
          catch { failed.set(path, "managed by the maintainers; could not be restored (locked or read-only)"); }
        }
      }
    }
    for (const path of restoring) {
      const entry = this.keptHash.get(path);
      if (entry && copied.has(path) && entry.sha === hashes.get(path)) entry.head = heads.get(path) || "";
    }
    if (aside.length) { try { await this.git.chunked(["rm", "--cached", "-q", "--ignore-unmatch"], aside); } catch { for (const path of aside) failed.set(path, "managed by the maintainers; could not be kept aside"); } }
    for (const [path, reason] of failed) if (!held.some(item => item.path === path)) held.push({ path, reason });
    for (const path of [...restore.map(item => item.path), ...aside, ...held.map(item => item.path)]) candidates.delete(path);
    const top = held.filter(item => item.top).map(item => item.path), refusedCount = restoring.length + moved.length;
    const newTop = top.filter(path => !this.reportedTop.has(path));
    if (refusedCount || newTop.length) {
      const folders = new Set([...restoring, ...moved].map(path => keptIn.get(path)).filter(Boolean));
      const reportFolder = folders.size === 1 ? [...folders][0] : folders.size ? `.git/${KEPT_DIR}` : `.git/${folder}`;
      const report = { at: now, folder: reportFolder, restored: restoring, kept, moved, topLevel: top, count: refusedCount + top.length };
      this.stats.kept += refusedCount;
      this.set({ kept: { at: now, folder: report.folder, count: report.count, paths: [...restoring, ...moved, ...top].slice(0, 20) } });
      try {
        if (refusedCount) this.log?.info?.("protect.kept", { count: refusedCount, restored: restoring.length, moved: moved.length, folder: report.folder, paths: [...restoring, ...moved].slice(0, 20) }, { keep: true });
        if (newTop.length) this.log?.info?.("protect.toplevel", { count: top.length, tops: [...new Set(top.map(topOf))].slice(0, 20) }, { keep: true });
      } catch {}
      try { this.hooks.onProtected?.(report); } catch {}
      for (const path of top) this.reportedTop.add(path);
    }
    if (failed.size) { try { this.log?.warn?.("protect.failed", { count: failed.size, paths: [...failed.keys()].slice(0, 20) }); } catch {} }
    return held.map(({ path, reason }) => ({ path, reason }));
  }
  noteRestore(path, now) {
    this.restores ||= new Map(); this.loopHeld ||= new Map();
    const times = (this.restores.get(path) || []).filter(at => now - at < PROTECT_LOOP_WINDOW_MS);
    times.push(now); this.restores.set(path, times);
    if (times.length >= PROTECT_LOOP_RESTORES && !this.loopHeld.has(path)) {
      this.loopHeld.set(path, null);
      try { this.log?.warn?.("protect.loop", { path, count: times.length }); } catch {}
    }
  }
  restoredBefore(path, sha, head) {
    const entry = this.keptHash?.get(path);
    return Boolean(sha && head && entry?.head) && entry.sha === sha && entry.head === head;
  }
  async keptCopyIntact(entry) {
    if (!entry?.file) return false;
    try { const stat = await this.fs.stat(entry.file); return stat.isFile() && stat.size === entry.size; } catch { return false; }
  }
  async removeEmptyParents(path) {
    const parts = path.split("/").slice(0, -1);
    while (parts.length) {
      try { await this.fs.rmdir(this.workFile(parts.join("/"))); } catch { return; }
      parts.pop();
    }
  }
}

module.exports = { ProtectPart, PROTECT_LOOP_WINDOW_MS, PROTECT_LOOP_RESTORES, LOOP_HOLD_REASON };
