"use strict";

const { blobOid, catCheck, chunksOf, classify, ensureWrite, pathKey, rawChanges } = require("./git");
const { HASH_RE, SPECIAL, SyncWait, WAITS } = require("./engine-access");
const { copyPath } = require("./merge");
const { keptFolder } = require("./protection");

const PULL = "orbit-sync/pull.json", GITLINK = "160000", MISSING = new Set(["ENOENT", "ENOTDIR"]);
const NOT_HERE_YET = "the team's version could not be saved here yet: another program has the file open, or this device cannot create it; Orbit Sync tries again by itself";
const CLOCK_SLACK_MS = 2000, END_BYTES = 64;
const isLink = f => [f.was, f.now].some(e => e?.mode === GITLINK);

function beginsLike(whole, part) {
  if (part.length > whole.length) return false;
  for (let i = 0; i < part.length; i++) if (part[i] && part[i] !== whole[i]) return false;
  return true;
}

const holdsEndOf = (text, version) => Boolean(version?.length) && text.includes(version.subarray(-END_BYTES));

class PullPart {
  async pulledFiles(before, target) {
    return rawChanges(await this.git.fields(["diff", "--raw", "--no-abbrev", "--no-renames", "-z", before, target]));
  }

  replaceText(p, was, next, options) { return this.vaultFiles.replace(p, was, next, options); }

  async returnTaken() {
    const folder = keptFolder(this.clock.now()), { back, kept } = await this.vaultFiles.returnTaken(this._gitRel(folder));
    for (const p of kept) this.noteAccess({ path: p, kind: "kept", kept: `.git/${folder}` });
    if (!back.length && !kept.length) return;
    this.dirty = true;
    this._log("info", "sync.file-returned", { returned: back.length, kept: kept.length, paths: [...back, ...kept].slice(0, 20) }, { keep: true });
  }

  closePull() { return this.fs.unlink(this._gitRel(PULL)).catch(() => {}); }

  async openPull(repo) {
    let text, pull = null;
    try { text = await this.fs.readFile(this._gitRel(PULL), "utf8"); } catch (err) { if (MISSING.has(err?.code)) return null; throw err; }
    try { pull = JSON.parse(text); } catch {}
    const { head } = await this.tips(repo), ends = [pull?.before, pull?.target];
    const known = ends.every(v => HASH_RE.test(v)) && (await catCheck(this.git, ends)).slice(0, 2).every(line => / commit /.test(line));
    if (head && known && !(await this.leadsTo(pull.target, head))) return { ...pull, head };
    await this.closePull();
    return null;
  }

  async leadsTo(a, b) { return (await this.git.run(["merge-base", "--is-ancestor", a, b], { ok: [0, 1] })).code === 0; }

  async finishPull(repo) {
    const pull = await this.openPull(repo);
    if (!pull) return;
    const goesOn = pull.branch === repo.branch && pull.head === pull.before;
    this.working();
    this._log("info", goesOn ? "sync.pull-resumed" : "sync.pull-taken-back", { before: pull.before, target: pull.target }, { keep: true });
    await this.step("integrate", () => (goesOn ? this.integrate(repo, 0, pull) : this.takeBackPull(pull)));
  }

  async landPull(repo, { before, target, files, resumed }) {
    if (!resumed) {
      const pending = await this.loadPending(), waiting = files.filter(f => pending.get(f.path)?.kind === WAITS);
      if (waiting.length) await this.setIndex(waiting.map(f => [f.path, f.now]));
      await this.onBranch(repo);
      await ensureWrite(this.fs, this._gitRel(PULL), JSON.stringify({ schema: 1, branch: repo.branch, before, target, at: this.clock.now() }), { flush: true });
      const failure = await this.git.run(["merge", "--ff-only", "--no-autostash", "--quiet", target]).then(() => null, err => err);
      const { head } = failure ? await this.tips(repo) : { head: target };
      if (head === target) {
        await this.closePull();
        return this.onceMoved(async () => this.settleFiles(await this.notRemoved(files), before));
      }
      const kind = classify(failure.stderr || failure.message);
      if (kind === "dirty" || kind === "locked") { await this.closePull(); throw failure; }
      if (head !== before) throw new SyncWait("Waiting for another Git process");
      if (failure.code === "TIMEOUT" || kind === "reflock") throw failure;
      this._log("warn", "sync.pull-cut-off", { files: files.length, exit: failure.code ?? null }, { keep: true });
    }
    return this.settleFiles(files, before, async () => {
      await this.setIndex(files.map(f => [f.path, f.now]));
      await this.moveBranch(repo, target, before, "orbit-sync: finish a pull");
      await this.closePull();
    });
  }

  async takeBackPull({ before, target }) {
    const files = (await this.pulledFiles(before, target)).entries.filter(f => !isLink(f));
    const heads = await this.treeEntries("HEAD", files.map(f => f.path));
    const back = files.map(f => ({ path: f.path, was: f.now, now: heads.get(f.path) || null, pulled: f.now }));
    await this.settleFiles(back, before, () => this.setIndex(back.map(f => [f.path, f.now])));
    await this.closePull();
  }

  async unlockCutPull(locks) {
    const { value: pull } = await this.readJson(PULL);
    if (!(pull?.at > 0) || locks.some(l => this.clock.now() - l.age < pull.at - CLOCK_SLACK_MS)) return false;
    let running = null;
    try { running = await this.git.running(this.root); } catch {}
    if (running !== false) return false;
    for (const l of locks) await this.fs.unlink(l.file).catch(() => {});
    this._log("info", "sync.pull-lock-removed", { count: locks.length }, { keep: true });
    return true;
  }

  async sameFile(a, b) {
    try { const [x, y] = await Promise.all([this.fs.stat(this.workFile(a)), this.fs.stat(this.workFile(b))]); return x.ino === y.ino && x.dev === y.dev; }
    catch { return false; }
  }

  async pairNames(files) {
    const gone = new Map(files.filter(f => !f.now).map(f => [pathKey(f.path), f])), out = new Map(files.map(f => [f.path, f]));
    for (const f of files) {
      const old = f.now && !f.was ? gone.get(pathKey(f.path)) : null;
      if (old && await this.sameFile(f.path, old.path)) { out.delete(old.path); out.set(f.path, { ...f, was: old.was }); }
    }
    return [...out.values()];
  }

  async notRemoved(files) {
    const there = new Set();
    for (const f of files) if (!f.now && await this.lexists(f.path)) there.add(f.path);
    return there.size ? (await this.pairNames(files)).filter(f => there.has(f.path)) : [];
  }

  async diskOids(paths) {
    const out = new Map(), files = [];
    await Promise.all(paths.map(async p => {
      try {
        const st = await this.fs.lstat(this.workFile(p));
        if (st.isSymbolicLink()) out.set(p, blobOid(Buffer.from(await this.fs.readlink(this.workFile(p))), this.lastTips.head.length));
        else if (st.isFile()) files.push(p);
        else out.set(p, "");
      } catch (err) { out.set(p, MISSING.has(err?.code) ? "" : null); }
    }));
    const hashes = await this.hashFiles(files);
    for (const p of files) out.set(p, hashes.get(p) || null);
    return out;
  }

  async judgeFiles(files, pending) {
    const held = new Set([...pending].filter(([, i]) => i.kind !== WAITS).flatMap(([p, i]) => [p, i.from]));
    const list = (await this.pairNames(files)).filter(f => !held.has(f.path) && !isLink(f));
    const oids = await this.diskOids(list.map(f => f.path)), left = [], mine = [];
    for (const f of list) {
      const base = pending.get(f.path)?.base ?? f.was?.sha ?? "", goal = f.now?.sha ?? "", oid = oids.get(f.path);
      if (oid === goal && goal !== base) continue;
      if (!oid || oid === base) { left.push({ ...f, base }); continue; }
      if ([f.was, f.now].some(e => SPECIAL.has(e?.mode))) continue;
      const pulled = "pulled" in f ? f.pulled : f.now, text = await this.fs.readFile(this.workFile(f.path)).catch(() => null);
      if (!text) { left.push({ ...f, base }); continue; }
      const whole = await this.fileOf(f.path, pulled);
      if (whole?.equals(text) && pulled.sha === goal) continue;
      let replace = (whole && beginsLike(whole, text)) || await this.keptOnPurpose(f.path);
      if (!replace && whole && !holdsEndOf(text, whole)) {
        const others = await Promise.all([f.was, f.now].map(e => (e?.sha === pulled.sha ? null : this.fileOf(f.path, e))));
        if (!others.some(version => holdsEndOf(text, version))) { await this.copyBeside(f.path, text); replace = true; }
      }
      if (replace) left.push({ ...f, base: await this.hashBlob(f.path, text) });
      else mine.push({ ...f, base });
    }
    return { left, mine };
  }

  async fileOf(p, entry) { return entry ? (await this.git.run(["cat-file", "--filters", `--path=${p}`, entry.sha])).stdout : null; }

  async copyBeside(p, text) {
    const copy = copyPath(p, await this.localLogin(), new Date(this.clock.now()));
    await this.fs.writeFile(this.workFile(copy), text);
    this.set({ setAside: [...this.state.setAside, { path: p, copy }].slice(-50) });
  }

  async keptOnPurpose(p) { try { return (await this.hooks.keepsLocal?.(p)) === true; } catch { return false; } }

  async settleFiles(files, before, move = null) {
    if (!files.length && !move) return [];
    const pending = await this.loadPending(), at = this.clock.now(), { left, mine } = await this.judgeFiles(files, pending);
    for (const f of left) pending.set(f.path, { at, before, ...pending.get(f.path), base: f.base, kind: WAITS });
    for (const f of mine) if (f.now) pending.set(f.path, { base: f.base, at });
    if (left.length || mine.length) await this.writePending();
    await move?.();
    await this.onceMoved(async () => this.dropPending(await this.landWaiting()));
    if ([...pending.values()].some(i => i.kind === WAITS)) this.dirty = true;
    return mine;
  }

  async onceMoved(work) {
    try { return await work(); }
    catch (err) { this.dirty = true; this._log("warn", "sync.pull-landing-failed", { error: String(err?.name || "Error"), exit: err?.code ?? null }, { keep: true }); return []; }
  }

  async landWaiting() {
    const pending = await this.loadPending(), done = [], kept = [];
    let left = [...pending].filter(([, i]) => i.kind === WAITS).map(([p]) => p);
    if (!left.length) return done;
    const { lower } = await this.trackedFiles(this.repo), inFileQueue = this.git.land ?? (work => work());
    await inFileQueue(async () => {
      for (const tried of [false, true]) {
        const heads = await this.treeEntries("HEAD", left), oids = await this.diskOids(left), write = [], remove = [], unread = [];
        for (const p of left) {
          const { base, at } = pending.get(p), goal = heads.get(p)?.sha || "", oid = oids.get(p);
          if (oid === goal && (tried || goal !== base)) done.push(p);
          else if (oid === null) unread.push(p);
          else if (oid && oid !== base) { if (goal) pending.set(p, { base, at }); else { done.push(p); kept.push(p); } }
          else if (goal) write.push(p);
          else if (lower.has(pathKey(p))) done.push(p);
          else remove.push(p);
        }
        left = [...write, ...remove, ...unread];
        if (tried || !left.length) return;
        this.markSelfWrite([...write, ...remove], 2000, new Map([...write, ...remove].map(p => [p, heads.get(p)?.sha || ""])));
        for (const batch of chunksOf(write)) await this.git.run(["checkout", "HEAD", "--", ...batch], { queued: true }).catch(() => {});
        for (const p of remove) await this._removeWorkFile(p).catch(() => {});
      }
    });
    await this.writePending();
    if (kept.length) await this.noteDeletedByTeam(kept);
    return done;
  }

  async landLate() {
    const landed = await this.landWaiting(), pending = await this.loadPending(), { head } = this.lastTips;
    for (const before of new Set(landed.map(p => pending.get(p).before || ""))) {
      const paths = landed.filter(p => (pending.get(p)?.before || "") === before), lists = { added: [], modified: paths, deleted: [] };
      await this.verifyPulledObsidian(paths, before);
      await this.hooks.afterIntegrate?.({ changed: paths, before, after: head, ...lists, git: this.git });
      this.announce("pulled", { before: head, after: head, target: head, ...lists, changed: paths, failed: false, at: this.clock.now() });
      await this.dropPending(paths);
    }
  }

  async noteDeletedByTeam(paths) {
    const { lower } = await this.trackedFiles(this.repo), conflict = { kind: "deleted", deletedBy: "theirs" }, list = paths.filter(p => !lower.has(pathKey(p)));
    await this.recordEditorConflicts(list.map(p => ({ path: p, conflict, theirs: Buffer.alloc(0), theirsPath: p })), this.clock.now());
  }
}

module.exports = { PullPart, NOT_HERE_YET };
