"use strict";

const { randomUUID } = require("node:crypto");
const { catCheck, isObj, pathKey, rawChanges } = require("./git");
const { knownMoves } = require("./known-moves");
const { HASH_RE, SPECIAL, SyncStop, SyncWait } = require("./engine-access");
const { INDEX } = require("./engine-commit");
const { copyIndex } = require("./commit-index");
const { keptFolder } = require("./protection");
const { oidOf, deletionsFirst } = require("./vault-files");
const { isGone } = require("./replace-file");

const PULL = "orbit-sync/pull.json", SCHEMA = 1, SWAP_PAUSES = [0, 20, 100, 400];
const NOT_HERE_YET = "the team's version could not be saved here yet: another program has the file open, or this device cannot create it; Orbit Sync tries again by itself";
const UNREADABLE = "Orbit Sync cannot read yet which files of a pull are still to come, so it commits nothing until it can. Your files stay as they are.";
const DAMAGED = "The note about an unfinished pull is damaged, so Orbit Sync commits nothing on this device. Your files stay as they are; ask a maintainer to look at the file named below.";
const isEntry = e => e === null || (isObj(e) && /^\d{6}$/.test(e.mode) && HASH_RE.test(e.sha));
const isFile = f => isObj(f) && isEntry(f.was) && isEntry(f.now) && HASH_RE.test(f.before) && (f.seen === undefined || Array.isArray(f.seen)) && (f.landed === undefined || HASH_RE.test(f.landed)) && (f.here == null || HASH_RE.test(f.here));
const hereOf = files => new Map([...files.values()].filter(f => f.here !== undefined).map(f => [f.path, f.here]));
const baseOf = f => f.landed || (oidOf(f.now) === oidOf(f.was) && f.seen?.at(-1)) || (SPECIAL.has(f.was?.mode) ? "" : oidOf(f.was));
const isUnfinished = pull => pull !== null && pull.before !== pull.target;
const listsOf = files => ({
  added: files.filter(f => !f.was && f.now).map(f => f.path), modified: files.filter(f => f.was && f.now).map(f => f.path), deleted: files.filter(f => !f.now).map(f => f.path),
});

function aimedAt(f, now) {
  const seen = [...new Set([...(f.seen || []), oidOf(f.now)])].filter(oid => ![oidOf(f.was), oidOf(now)].includes(oid));
  return { path: f.path, was: f.was, now, before: f.before, ...(seen.length ? { seen } : {}), landed: f.landed, here: f.here };
}

function readPull(value) {
  if (!isObj(value) || value.schema !== SCHEMA || ![value.before, value.target].every(v => HASH_RE.test(v)) || !isObj(value.files)) return null;
  const files = new Map(Object.entries(value.files).map(([path, f]) => [path, { ...f, path }]));
  return [...files.values()].every(isFile) ? { branch: String(value.branch || ""), before: value.before, target: value.target, files } : null;
}

class PullPart {
  async pulledFiles(before, target) {
    return rawChanges(await this.git.fields(["diff", "--raw", "--no-abbrev", "--no-renames", "-z", before, target]));
  }

  async pullRecord() {
    const { value: pull = null, failed, unreadable } = await this.readJson(PULL, readPull);
    if (failed) throw new SyncWait(UNREADABLE, `${this._gitRel(PULL)} (${failed.code || "Error"})`);
    if (unreadable) throw new SyncStop("blocked", DAMAGED, this._gitRel(PULL));
    return pull;
  }

  async loadPull() {
    const pull = await this.pullRecord();
    this.unsettled = new Set(pull?.files.keys());
    return pull;
  }

  async arriving(p, head) {
    await this.locate();
    const pull = await this.pullRecord(), f = pull?.before === head && pull.target !== head && pull.files.get(p);
    return f ? [oidOf(f.now), ...(f.seen || [])] : [];
  }

  async savePull(pull) {
    if (pull.files.size) {
      const files = Object.fromEntries([...pull.files].map(([p, { was, now, seen, before, landed, here }]) => [p, { was, now, before, seen, landed, here }]));
      await this.writeJson(PULL, { schema: SCHEMA, branch: pull.branch, before: pull.before, target: pull.target, files });
    } else await this.removeJson(PULL).catch(() => {});
    this.unsettled = new Set(pull.files.keys());
  }

  async closePull(repo, target, left) {
    await this.savePull({ branch: repo.branch, before: target, target, files: new Map(left.map(f => [f.path, f])) });
    this.setSkipped([...this.state.skipped.filter(i => i.reason !== NOT_HERE_YET), ...left.map(f => ({ path: f.path, reason: NOT_HERE_YET }))]);
  }

  async withWaiting(pull) {
    const earlier = [...((await this.loadPull())?.files.values() || [])];
    if (!earlier.length) return pull;
    const rest = await this.treeEntries(pull.target, earlier.map(f => f.path).filter(p => !pull.files.has(p)));
    for (const f of earlier) pull.files.set(f.path, aimedAt(f, pull.files.has(f.path) ? pull.files.get(f.path).now : rest.get(f.path) || null));
    return pull;
  }

  async wantBack(paths) {
    const { repo } = this, { head } = await this.tips(repo), pull = await this.loadPull() || { branch: repo.branch, before: head, target: head, files: new Map() };
    for (const [p, { mode, sha }] of await this.treeEntries(head, paths.filter(path => !pull.files.has(path)))) pull.files.set(p, { path: p, was: { mode, sha }, now: { mode, sha }, before: head });
    await this.savePull(pull);
  }

  async hadHere() { return hereOf((await this.loadPull())?.files || new Map()); }

  async unknownTo(build) { return build.includes(PULL) ? [] : [...(await this.loadPull())?.files.keys() || []]; }

  async mayHaveLanded() {
    try { return isUnfinished(await this.loadPull()); } catch { return true; }
  }

  async heldPaths() { return new Set([...await this.loadPending()].flatMap(([p, i]) => [p, i.from])); }

  async heldAmong(files, ...known) {
    const held = new Set([await this.heldPaths(), ...known].flatMap(paths => [...paths])), names = await this.vaultFiles.otherNames(files);
    return p => held.has(p) || (names.has(p) && held.has(names.get(p)));
  }

  async changedFiles(files) {
    const isHeld = await this.heldAmong(files, this.heldOrphans.keys(), this.unsettled, this.unjudgedPages), free = files.filter(f => !isHeld(f.path));
    const own = await this.vaultFiles.changed(free), lends = await this.lendable(own), gone = await this.vaultFiles.gone(free.filter(f => !this.missing.has(f.path)));
    return [...new Set([...own.keys(), ...gone])].filter(p => !lends.has(p));
  }

  async lendable(own) {
    const lends = new Map(), keeps = async p => (await this.hooks.keepsLocal?.(p)) === true;
    for (const [p, blob] of own) if (blob && this.isJudged(p) && await keeps(p).catch(() => false)) lends.set(p, blob);
    return lends;
  }

  replaceText(p, was, next, options) { return this.vaultFiles.replace(p, was, next, options); }

  async returnTaken() { if (await this.vaultFiles.hasLeftovers()) await this.inFileQueue(() => this.returnTakenNow()); }

  async returnTakenNow() {
    const folder = keptFolder(this.clock.now()), { back, kept } = await this.vaultFiles.returnTaken(this._gitRel(folder));
    for (const p of kept) this.noteAccess({ path: p, kind: "kept", kept: `.git/${folder}` });
    if (!back.length && !kept.length) return;
    this.dirty = true;
    this._log("info", "sync.file-returned", { returned: back.length, kept: kept.length, paths: [...back, ...kept].slice(0, 20) }, { keep: true });
  }

  async landPull(repo, { before, target, files, resumed, here = new Map() }) {
    const landed = await this.withIndexLock(async () => {
      await this.onBranch(repo);
      if ((await this.tips(repo)).head !== before) throw new SyncWait("Waiting for another Git process");
      const pull = resumed || await this.withWaiting({ branch: repo.branch, before, target, files: new Map(files.map(f => [f.path, { ...f, before, here: here.get(f.path) }])) });
      return this.landVersions(repo, pull, { cut: Boolean(resumed), save: !resumed });
    });
    for (const hook of await this.commitHooks(["post-merge"])) await this.runHook(hook, ["0"]).catch(() => {});
    return landed;
  }

  async landVersions(repo, { branch, before, target, files }, { cut, save }) {
    const id = randomUUID(), index = this.gitFile(`${INDEX}${id}`), all = [...files.values()], isHeld = await this.heldAmong(all), free = all.filter(f => !isHeld(f.path)), { vaultFiles } = this;
    const known = new Set(all.filter(f => f.was).map(f => pathKey(f.path))), added = new Set(all.map(f => pathKey(f.path)).filter(key => !known.has(key)));
    const isElsewhere = async page => { const to = await this.placeHere(page); return Boolean(to) && !added.has(pathKey(to)); };
    try {
      await copyIndex(this.fs, this.gitFile("index"), index).catch(err => { if (!isGone(err)) throw err; });
      await this.setIndex(deletionsFirst(all).map(f => [f.path, f.now]), { env: { GIT_INDEX_FILE: index } });
      await vaultFiles.stage(id, index, free.filter(f => f.now));
      const lends = await this.lendable(await vaultFiles.changed(free.filter(f => this.isJudged(f.path))));
      if (save) await this.savePull({ branch, before, target, files });
      await this.expectNotes(free, target);
      this.markSelfWrite(free.map(f => f.path), 3000, new Map(free.map(f => [f.path, oidOf(f.now)])));
      const { mine, waits, lent, codes } = await this.inFileQueue(async () => {
        for (const f of await vaultFiles.pairNames(all.filter(i => isHeld(i.path)))) if (f.from) await vaultFiles.respell(f.from, f.path);
        return vaultFiles.land(id, free, { cut, lends, isElsewhere });
      }), pending = await this.loadPending(), at = this.clock.now();
      for (const p of lent) this.lent.add(p);
      if (waits.length) this._log("info", "sync.pull-waits", { count: waits.length, codes, paths: waits.map(f => f.path).slice(0, 20) }, { keep: true });
      for (const f of mine) if (f.now && !SPECIAL.has(f.now.mode)) pending.set(f.path, { base: baseOf(f), at });
      if (mine.length) await this.followPages();
      await this.noteLanded({ branch, before, target, files }, free, [...mine, ...waits]);
      await this.diskNames.landed(this, all).catch(err => this._log("warn", "sync.disk-names-unread", { error: String(err?.code || err?.name || "Error") }));
      const own = await this.takeAlong(mine.map(f => ({ ...f, base: baseOf(f) })), waits, target);
      await this.swapIndex(index);
      if (target !== before) await this.moveBranch(repo, target, before, "orbit-sync: pull");
      return { mine: own, waits };
    } finally {
      await this.fs.unlink(index).catch(() => {});
      await this.returnTaken().catch(() => {});
      await this.settleNotes();
    }
  }

  async noteLanded(pull, free, others) {
    const elsewhere = new Set(others.map(f => f.path)), landed = free.filter(f => f.now && !SPECIAL.has(f.now.mode) && !elsewhere.has(f.path));
    for (const f of landed) f.landed = f.now.sha;
    if (landed.length) await this.savePull(pull).catch(() => {});
  }

  async placesOf(gone, target) {
    const places = new Map();
    for (const before of new Set(gone.map(f => f.before))) {
      const moves = await knownMoves(this.git, { base: before, side: target, changes: await this.pulledFiles(before, target) });
      for (const f of gone) if (f.before === before) places.set(f.path, moves.get(f.path) || "");
    }
    return places;
  }

  async takeAlong(mine, waits, target) {
    const left = mine.filter(f => f.was && !f.now && !this.emptied.concerns(f.path) && !this.isConfig(f.path));
    if (!left.length) return mine;
    const places = await this.placesOf(left, target), team = await this.treeEntries(target, [...places.values()].filter(Boolean)), pending = await this.loadPending(), own = new Set(mine);
    for (const f of left) {
      const { path: from, base } = f, path = places.get(from), now = team.get(path), known = pending.get(path), here = await this.placeHere(from);
      if (here) { own.delete(f); own.add({ ...f, path: here, page: from, place: path }); continue; }
      if (!now || (known && known.base !== base)) continue;
      if (!known) { pending.set(path, { base, at: this.clock.now() }); await this.writePending(); }
      const records = await this.heldConflicts.follow(from, path), carried = await this.inFileQueue(() => this.vaultFiles.carry(from, path, now.sha)).catch(() => null);
      if (!carried) { await this.heldConflicts.follow(path, from, records); if (!known) await this.dropPending([path]); continue; }
      this.heldOrphans.delete(from);
      own.delete(f);
      own.add({ ...f, path, now });
      if (!carried.gone) waits.push({ ...f, seen: [...(f.seen || []), carried.oid] });
    }
    return [...own];
  }

  async expectNotes(files, target) {
    const { notes } = this.hooks, open = new Set(notes?.paths() || []), gone = files.filter(f => !f.now && open.has(f.path)), places = await this.placesOf(gone, target);
    notes?.expect(new Map(gone.map(f => [f.path, places.get(f.path) || (f.was ? "" : null)])));
  }

  async settleNotes() {
    try {
      const gone = await this.hooks.notes?.settle() || [], back = gone.filter(i => !i.to && !i.failed);
      if (!gone.length) return;
      this.dirty = this.changedDuring = true;
      this._log("info", "sync.open-notes-gone", { moved: gone.filter(i => i.to).length, back: back.length, failed: gone.filter(i => i.failed).length, paths: gone.map(i => i.path).slice(0, 20) }, { keep: true });
      await this.noteLeftByTeam(back.filter(i => i.deleted));
    } catch (err) { this.hookFailed("notes", err); }
  }

  async swapIndex(index) {
    for (const [i, pause] of SWAP_PAUSES.entries()) {
      if (pause) await this.sleep(pause);
      try { await this.fs.rename(index, this.gitFile("index")); return; }
      catch (err) { if (i === SWAP_PAUSES.length - 1 || !["EPERM", "EACCES", "EBUSY"].includes(err?.code)) throw err; }
    }
  }

  async finishPull(repo) {
    const pull = await this.loadPull();
    if (!isUnfinished(pull)) return;
    this.dirty = true;
    if (pull.branch !== repo.branch || (await this.tips(repo)).head !== pull.before || !/ commit /.test((await catCheck(this.git, [pull.target]))[0])) return;
    this.working();
    this._log("info", "sync.pull-resumed", { before: pull.before, target: pull.target, files: pull.files.size }, { keep: true });
    await this.step("integrate", () => this.integrate(repo, 0, pull));
  }

  async settleMine(mine) {
    const special = mine.filter(f => SPECIAL.has(f.now?.mode)).map(f => f.path), gone = mine.filter(f => f.was && !f.now);
    if (special.length) await this.keepHeldForPull(special);
    for (const { path } of gone) if (this.heldOrphans.has(path)) this.noteAccess({ path, kind: "orphan" });
    await this.noteLeftByTeam(gone);
    return mine.filter(f => f.now && !SPECIAL.has(f.now.mode));
  }

  async landLate() {
    const pull = await this.loadPull(), { repo } = this;
    if (!pull) return [];
    const { mine, waits, head, files } = await this.withIndexLock(async () => {
      await this.onBranch(repo);
      const { head } = await this.tips(repo), goals = await this.treeEntries(head, [...pull.files.keys()]);
      const files = new Map([...pull.files].map(([p, f]) => [p, aimedAt(f, goals.get(p) || null)]));
      return { head, files, ...await this.landVersions(repo, { ...pull, before: head, target: head, files }, { cut: isUnfinished(pull), save: false }) };
    });
    await this.settleMine(mine);
    const left = new Map(waits.map(f => [f.path, f])), landed = [...files.values()].filter(f => !left.has(f.path));
    for (const before of new Set(landed.map(f => f.before))) {
      let here = landed.filter(f => f.before === before);
      try { await this.verifyPulledObsidian(here.map(f => f.path), before, hereOf(files)); }
      catch (err) {
        for (const f of here) if (this.isJudged(f.path)) left.set(f.path, f);
        here = here.filter(f => !left.has(f.path));
        this._log("warn", "sync.pull-unchecked", { error: String(err?.name || "Error"), count: left.size }, { keep: true });
      }
      if (!here.length) continue;
      const lists = listsOf(here), changed = here.map(f => f.path);
      await this.hooks.afterIntegrate?.({ changed, before, after: head, ...lists, git: this.git });
      this.announce("pulled", { before: head, after: head, target: head, ...lists, changed, failed: false, at: this.clock.now() });
    }
    await this.closePull(repo, head, [...left.values()]);
    const own = new Set(mine.map(f => f.path));
    return [...files.keys()].filter(p => !left.has(p) && !own.has(p));
  }

  async noteLeftByTeam(files) {
    if (!files.length) return;
    const { lower } = await this.trackedFiles(this.repo), theirs = Buffer.alloc(0), list = [];
    for (const { path, page = path, place = "" } of files.filter(f => !lower.has(pathKey(f.path)))) {
      const conflict = place ? { kind: "special", base: page, ours: path, theirs: place } : { kind: "deleted", deletedBy: "theirs" };
      list.push({ path, conflict, theirs, ...(page === path ? {} : { theirsLogin: await this.lastAuthor(place || page) }) });
    }
    await this.recordEditorConflicts(list, this.clock.now());
  }
}

module.exports = { PullPart, NOT_HERE_YET };
