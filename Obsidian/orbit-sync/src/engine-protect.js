"use strict";

// The protection step of a commit (protection.js holds the pure rules): what a member's device does with changes to the
// paths that only the maintainers change. The methods run as methods of the engine (engine.js mixes this class in), so
// `this` is the SyncEngine: its Git, file system, clock, log and state.
const nodePath = require("node:path");
const { isProtected, topOf, keptFolder, KEPT_DIR } = require("./protection");

class ProtectPart {
  // Applies the protection rules to this commit's candidates on a member's device and removes what it handled from them.
  // Changed or deleted files inside a protected path: the member's version goes to .git/orbit-sync/kept/<UTC time>/<path>
  // (never deleted automatically) and the team's version comes back from HEAD. New files there move to the same place. A
  // top-level folder that is gone (deleted or renamed) comes back from HEAD; a copy that a rename left inside another folder
  // moves aside as well. New top-level files and folders stay where they are, uncommitted. A move whose destination is
  // refused is refused as a whole: the source (found by content) comes back from HEAD; when no source matches, every
  // deletion of the cycle is held. guard.hold (the role is not known yet): protected changes are only held, nothing is
  // restored. Returns the held paths as skipped entries. Nothing is restored unless its version was kept first, and a
  // restore that fails holds the path instead of stopping the cycle.
  async protect(candidates, tracked, guard) {
    const rules = guard.rules, restore = [], aside = [], held = [];
    const lower = value => value.toLowerCase(), headTops = new Set([...tracked].map(path => lower(topOf(path))));
    const gone = new Map();
    const topGone = async top => { const key = lower(top); if (!gone.has(key)) gone.set(key, !(await this.exists(this.workFile(top)))); return gone.get(key); };
    const deletedOf = item => item.y === "D" || (item.x === "D" && item.y === " ");
    this.loopHeld ||= new Map(); this.reportedTop ||= new Set();
    const holdReason = guard.reason || "managed by the maintainers";
    // A looping path stays held until HEAD's version of it changes (or the session ends).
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
        if (guard.hold || this.loopHeld.has(path)) held.push({ path, reason: guard.hold ? holdReason : "managed by the maintainers; it keeps changing on this device, so it stays uncommitted" });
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
    // A folder renamed into another folder leaves a copy whose path ends with a restored path: it moves aside too.
    const restoredDeleted = restore.filter(item => item.deleted).map(item => lower(item.path));
    if (restoredDeleted.length) {
      const handled = new Set([...aside, ...held.map(item => item.path)]);
      for (const item of candidates.values()) {
        if (handled.has(item.path) || tracked.has(item.path) || !item.path.includes("/")) continue;
        const path = lower(item.path);
        if (restoredDeleted.some(old => path.endsWith(`/${old}`))) aside.push(item.path);
      }
    }
    // A refused destination is a refused move: its source comes back from HEAD, so the team never loses the note. Only
    // destinations refused for the first time in this cycle pair (a top-level entry reported in an earlier cycle never
    // does); each pairs with a deleted tracked path of the same cycle by content, else by file name. Every other deletion
    // is committed as usual; nothing is held for later.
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
      // Without a content match every deleted source with that file name comes back: restoring one too many is harmless,
      // committing the wrong one loses a note.
      fresh.forEach((path, index) => {
        if (pairs[index]) return;
        for (const source of byName.get(nameOf(path)) || []) if (!settled.has(source)) { settled.add(source); restore.push({ path: source, deleted: true }); }
      });
    }
    const now = this.clock.now(), folder = keptFolder(now);
    if (!restore.length && !aside.length && !held.length) return [];
    const keptRoot = this.gitFile(folder.split("/").join(nodePath.sep));
    const target = path => nodePath.join(keptRoot, ...path.split("/"));
    const kept = [], moved = [], failed = new Map(), copied = new Map(), keptIn = new Map();
    // A kept copy identical to the previous kept copy of that path is not written again; the report names the folder that
    // holds it. Each file is looked at (time and size) before it is hashed and again right before its own checkout.
    this.keptHash ||= new Map();
    // Every path about to be restored, deleted ones too: on a case-insensitive disk a "deleted" path can still find the
    // member's file under another spelling (a staged case-only rename), and the checkout would overwrite it.
    const changedPaths = restore.map(item => item.path), restoredInodes = new Set();
    for (const path of changedPaths) {
      try { const stat = await this.fs.stat(this.workFile(path)); if (!stat.isFile()) continue; copied.set(path, { mtimeMs: stat.mtimeMs, size: stat.size }); if (stat.ino) restoredInodes.add(`${stat.dev}:${stat.ino}`); }
      catch { /* Gone: the checkout brings it back. */ }
    }
    const hashes = copied.size ? await this.hashFiles([...copied.keys()]) : new Map();
    for (const path of [...copied.keys()]) {
      try {
        const sha = hashes.get(path) || "", previous = this.keptHash.get(path);
        if (sha && previous?.sha === sha) keptIn.set(path, previous.folder);
        else {
          await this.fs.mkdir(nodePath.dirname(target(path)), { recursive: true }); await this.fs.copyFile(this.workFile(path), target(path));
          keptIn.set(path, `.git/${folder}`);
          if (sha) this.keptHash.set(path, { sha, folder: `.git/${folder}` });
        }
        kept.push(path);
      } catch (error) { copied.delete(path); if (error?.code !== "ENOENT") failed.set(path, "managed by the maintainers; could not be kept aside"); }
    }
    // File systems without inode numbers (ino 0) never match, so nothing is mistaken for a restored file.
    const sameAsRestored = new Set();
    for (const path of aside) { const stat = await this.fs.stat(this.workFile(path)).catch(() => null); if (stat?.ino && restoredInodes.has(`${stat.dev}:${stat.ino}`)) sameAsRestored.add(path); }
    const wanted = restore.map(item => item.path).filter(path => !failed.has(path));
    for (const path of [...wanted, ...aside]) this.noteRestore(path, now);
    // New files move aside before anything is restored: when a member replaced a protected file by a folder of the same
    // name, the checkout that brings the file back removes that folder, and its files must be in the kept folder by then.
    for (const path of aside) {
      try {
        // The same file as a restored path (another spelling of it, found before anything moved): its version is kept
        // already and the checkout below puts the team's text there; moving it would lose the path the checkout needs.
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
      // Changed since it was looked at: nothing unkept is overwritten; the path waits for the next cycle.
      const before = copied.get(path);
      if (before) {
        let changed = false;
        try { const stat = await this.fs.stat(this.workFile(path)); changed = stat.mtimeMs !== before.mtimeMs || stat.size !== before.size; } catch { changed = false; }
        if (changed) { failed.set(path, "managed by the maintainers; changed while it was kept aside"); continue; }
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
    // Every refused new path leaves the index, also one that was staged and then deleted.
    if (aside.length) { try { await this.git.chunked(["rm", "--cached", "-q", "--ignore-unmatch"], aside); } catch { for (const path of aside) failed.set(path, "managed by the maintainers; could not be kept aside"); } }
    for (const [path, reason] of failed) if (!held.some(item => item.path === path)) held.push({ path, reason });
    for (const path of [...restore.map(item => item.path), ...aside, ...held.map(item => item.path)]) candidates.delete(path);
    // New top-level entries stay and come up again every cycle: each is reported once per session.
    const top = held.filter(item => item.top).map(item => item.path), refusedCount = restoring.length + moved.length;
    const newTop = top.filter(path => !this.reportedTop.has(path));
    if (refusedCount || newTop.length) {
      // The folder that holds this batch's copies (an earlier one when every copy was identical to its last one).
      const folders = new Set([...restoring, ...moved].map(path => keptIn.get(path)).filter(Boolean));
      const reportFolder = folders.size === 1 ? [...folders][0] : folders.size ? `.git/${KEPT_DIR}` : `.git/${folder}`;
      const report = { at: now, folder: reportFolder, restored: restoring, kept, moved, topLevel: top, count: refusedCount + top.length };
      this.stats.kept += refusedCount;
      this.set({ kept: { at: now, folder: report.folder, count: report.count, paths: [...restoring, ...moved, ...top].slice(0, 20) } });
      try {
        if (refusedCount) this.log?.info?.("protect.kept", { count: refusedCount, restored: restoring.length, moved: moved.length, folder: report.folder, paths: [...restoring, ...moved].slice(0, 20) }, { keep: true });
        if (newTop.length) this.log?.info?.("protect.toplevel", { count: top.length, tops: [...new Set(top.map(topOf))].slice(0, 20) }, { keep: true });
      } catch { /* Diagnostics only. */ }
      try { this.hooks.onProtected?.(report); } catch { /* The notice is a courtesy; the files are already safe. */ }
      for (const path of top) this.reportedTop.add(path);
    }
    if (failed.size) { try { this.log?.warn?.("protect.failed", { count: failed.size, paths: [...failed.keys()].slice(0, 20) }); } catch { /* Diagnostics only. */ } }
    return held.map(({ path, reason }) => ({ path, reason }));
  }
  // Convergence guard: a protected file that comes back changed again and again (a plugin or tool rewriting it) is held
  // from the third time in ten minutes on, until HEAD's version of it changes or the session ends.
  noteRestore(path, now) {
    this.restores ||= new Map(); this.loopHeld ||= new Map();
    const times = (this.restores.get(path) || []).filter(at => now - at < 600000);
    times.push(now); this.restores.set(path, times);
    if (times.length >= 3 && !this.loopHeld.has(path)) {
      this.loopHeld.set(path, null);
      try { this.log?.warn?.("protect.loop", { path, count: times.length }); } catch { /* Diagnostics only. */ }
    }
  }
  // Removes the folders a move emptied, from the deepest up; a folder that still holds anything stops it.
  async removeEmptyParents(path) {
    const parts = path.split("/").slice(0, -1);
    while (parts.length) {
      try { await this.fs.rmdir(this.workFile(parts.join("/"))); } catch { return; }
      parts.pop();
    }
  }
}

module.exports = { ProtectPart };
