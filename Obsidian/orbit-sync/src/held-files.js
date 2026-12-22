"use strict";

const fs = require("node:fs").promises;
const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const { t } = require("../../orbit-core/runtime/i18n");
const policy = require("./config-policy");
const trust = require("./trust");
const { lsTreeBlobs, versionInHistory } = require("./git");
const { mergeFile } = require("./merge");
const { nextStep, standsAt } = require("./held-config");
const { pluginActive } = require("./plugin-active");
const { keptFolder, KEPT_DIR } = require("./protection");

const SCRATCH = "orbit-sync-write-", NOTHING = Buffer.alloc(0), EMPTY_BLOB = trust.gitBlobOid(NOTHING);
const TRIES_PER_SESSION = 3, SELF_WRITE_MS = 3000;
const SHOWN = Object.freeze({
  untrusted: "untrusted configuration rolled back locally",
  manifest: "the team's plugin list names another build",
  unverified: "its author could not be checked yet",
  "load-failed": "its update does not load on this device",
});
const msgOf = e => String(e?.message || e || ""), tagOf = e => String(e?.code || e?.name || "Error");
const isLink = file => fs.lstat(file).then(s => s.isSymbolicLink(), () => false);

async function insideVault(root, folder) {
  const real = await fs.realpath(root);
  for (let at = folder; at.length > root.length; at = nodePath.dirname(at)) {
    try { return (await fs.realpath(at)).startsWith(`${real}${nodePath.sep}`); }
    catch (e) { if (e?.code !== "ENOENT") throw e; if (await isLink(at)) return false; }
  }
  return true;
}

class HeldFiles {
  ownDevice() {
    this.resolveRole();
    return this.role === "unknown" || this.roleAssumed ? null : this.deviceTrusted();
  }
  needsTrust(p) {
    if (typeof p !== "string" || !(p.startsWith(`${this.configDir}/`) || policy.isGitattributes(p))) return false;
    const kind = policy.classify(p, this.configDir);
    return kind ? !(kind.kind === "config" && kind.name === "types.json") : !/\/plugins\/[^/]+\/data\.json$/i.test(p);
  }
  buildOf(p) { const kind = policy.classify(p, this.configDir); return kind?.kind === "build" ? kind.id : ""; }
  buildFiles(id) { return policy.PLUGIN_BUILD.map(name => `${this.pluginDir(id)}/${name}`); }
  runs(id) { return id === this.selfId || pluginActive(this.app, id); }

  async blobsIn(tree, paths) {
    const found = await lsTreeBlobs(this.git, tree, paths);
    return new Map(paths.map(p => [p, String(found.get(p)?.sha || "").toLowerCase()]));
  }
  async headBlobs(paths) {
    const head = this.currentHead(), known = head && this.headBlobMemo?.head === head ? this.headBlobMemo.blobs : new Map(), fresh = paths.filter(p => !known.has(p));
    if (fresh.length) for (const [p, oid] of await this.blobsIn(head || "HEAD", fresh)) known.set(p, oid);
    this.headBlobMemo = { head, blobs: known };
    return known;
  }
  async blobBytes(oid) { return oid === EMPTY_BLOB ? NOTHING : (await this.git.run(["cat-file", "blob", oid], { ok: [0] })).stdout; }
  async keepBlob(p, { disk, link }, head) {
    if (!disk || link || disk === head) return disk;
    return (await this.git.text(["hash-object", "-w", "--stdin"], { input: await this._readBytes(p) })).trim().toLowerCase();
  }
  async isOlderVersion(p, oid) {
    try { return await versionInHistory(this.git, this.currentHead() || "HEAD", new Map([[p, oid]])); } catch { return false; }
  }
  async linkText(p) {
    const root = this.git?.cwd;
    try { return root ? await fs.readlink(nodePath.join(root, ...p.split("/"))) : null; } catch { return null; }
  }
  async diskState(p, head) {
    const digest = await this.worktreeDigest(p), disk = digest?.blob || "";
    return { disk, atHead: disk === head || (Boolean(head) && digest?.lf === head), link: digest?.link === true };
  }
  async putFile(p, bytes) {
    const root = this.git?.cwd || "", gitDir = root ? await this.plugin.engine?.locate?.() : "", target = nodePath.join(root, ...p.split("/")), folder = nodePath.dirname(target);
    this.memo.disk.delete(p);
    this.plugin.engine?.markSelfWrite?.([p], SELF_WRITE_MS, new Map([[p, bytes ? trust.gitBlobOid(bytes) : ""]]));
    if (root && !await insideVault(root, folder)) throw new Error(t("its folder is a link to a place outside the vault"));
    if (root && await isLink(target)) await fs.unlink(target);
    if (!bytes) { if (await this.adapter.exists(p)) await this.adapter.remove(p); return; }
    if (!gitDir) { await this._writeBytes(p, bytes); return; }
    const scratch = nodePath.join(gitDir, `${SCRATCH}${randomUUID()}`);
    try {
      const mode = await fs.stat(target).then(s => s.mode & 0o777, () => 0o644);
      await fs.writeFile(scratch, bytes, { mode });
      await fs.mkdir(folder, { recursive: true });
      await fs.rename(scratch, target);
    } catch {
      await fs.unlink(scratch).catch(() => {});
      await this._writeBytes(p, bytes);
    }
  }
  async putBlob(p, oid) {
    try {
      await this.putFile(p, oid ? await this.blobBytes(oid) : null);
      this.problems.delete(`restore-${p}`);
      return true;
    } catch (e) {
      this.problems.set(`restore-${p}`, t("Could not put back {path}: {error}", { path: p, error: msgOf(e) }));
      return false;
    }
  }

  refusedBuild(p, entry) { return entry.reason === "untrusted" && !entry.found && !entry.disk && entry.head && this.buildOf(p); }
  async putHeld(p, entry) {
    if (!this.refusedBuild(p, entry)) return this.putBlob(p, entry.disk);
    try {
      const root = this.git.cwd, gitDir = await this.plugin.engine.locate();
      const from = nodePath.join(root, ...p.split("/")), to = nodePath.join(gitDir, keptFolder(Date.now()), ...p.split("/"));
      if (!await insideVault(root, nodePath.dirname(from)) || !await insideVault(gitDir, nodePath.dirname(to))) throw new Error("link");
      await fs.mkdir(nodePath.dirname(to), { recursive: true });
      this.memo.disk.delete(p);
      const state = await this.diskState(p, entry.head);
      if (state.disk) {
        if (!state.atHead || await fs.lstat(to).then(() => true, e => e.code !== "ENOENT")) throw new Error("changed");
        this.plugin.engine.markSelfWrite?.([p], SELF_WRITE_MS, new Map([[p, ""]]));
        await fs.rename(from, to);
        this.memo.disk.delete(p);
      }
      this.problems.delete(`restore-${p}`);
      return true;
    } catch (e) {
      this._log("warn", "sync.config-keep-failed", { path: p, error: tagOf(e) });
      this.problems.set(`restore-${p}`, t("Orbit Sync could not move {path} out of the plugin folder; the file is still there. Ask a maintainer before restarting Obsidian.", { path: p }));
      return false;
    }
  }

  async judgeHead(p, context) {
    if (this.syncError?.error === "missing") return { passes: true };
    const hint = await this.worktreeDigest(p).catch(() => null);
    const res = await this.verifyObsidian(p, { context, checkWorktree: false, hint }), login = res.login || "", listed = !trust.OFF_LIST.has(res.reason);
    if (trust.UNVERIFIABLE_REASONS.has(res.reason)) return { unverifiable: true, reason: "unverified", why: res.reason };
    if (res.trusted || res.deleted || (res.untracked && listed)) return { passes: true };
    const stranger = this.rosterKnown() && !this.trustedMaintainers().includes(login.toLowerCase());
    return {
      reason: listed ? "untrusted" : "manifest", sha: res.sha || "", login,
      publish: listed && Boolean(res.sha) && stranger && (this.publishes.get(p) || 0) < TRIES_PER_SESSION,
    };
  }
  async isListed(p, oid, context) {
    const facts = trust.manifestFactsOf(await this.trustManifests(context), trust.assetOf(p, this.configDir));
    if (facts.error) throw new Error(facts.error);
    if (!facts.expected.length) return !facts.unlisted;
    return !trust.assetMismatch(facts, trust.sha256(await this.blobBytes(oid)));
  }
  async planFor(p, verdict, { head, disk, atHead, link = false, ran = [], had = null, context }) {
    const attributes = policy.isGitattributes(p), build = Boolean(this.buildOf(p)), changedHere = Boolean(disk) && !atHead && !link;
    let want = null;
    if (verdict.reason === "untrusted") {
      if (verdict.sha) want = (await this.blobsIn(verdict.sha, [p])).get(p);
      if (!want && attributes) want = EMPTY_BLOB;
      if (want === null && head && build && (atHead || !disk) && had !== head) want = had;
      if (want !== null && want !== disk && changedHere && (!want || attributes)) want = null;
    } else {
      const listed = verdict.reason === "manifest";
      for (const oid of ran) if (oid && (!listed || await this.isListed(p, oid, context))) { want = oid; break; }
      if (want === null && listed) for (const oid of await trust.versionsOf(this.git, p, { context })) if (await this.isListed(p, oid, context)) { want = oid; break; }
    }
    if (want === head || (want === null && !head && !disk && verdict.reason === "untrusted")) return null;
    const entry = want === null
      ? { head, disk: build && had === "" ? had : await this.keepBlob(p, { disk, link }, head), reason: verdict.reason, found: true }
      : { head, disk: want, reason: verdict.reason };
    return { path: p, entry, write: want !== null && want !== disk, login: verdict.login || "", sha: verdict.sha, why: verdict.why };
  }

  toldKey(p, entry) { return entry.reason === "load-failed" ? `reload-${this.buildOf(p)}` : `${entry.reason === "unverified" ? "unverified" : "untrusted"}-${p}`; }
  tellHeld(p, entry, { login = "", sha = "", quiet = false } = {}) {
    const id = this.buildOf(p), key = this.toldKey(p, entry);
    const text = {
      untrusted: () => this.refusedBuild(p, entry)
        ? t("Orbit Sync moved {path} to {folder} so Obsidian will not load the unapproved file.", { path: p, folder: `.git/${KEPT_DIR}/` })
        : (entry.found
        ? t("{path} was changed by @{login} and has no version from the maintainers; this device keeps it as it is and neither applies nor shares it.", { path: p, login: login || "?" })
        : (sha
          ? t("{path} was changed by @{login}, who does not maintain the team settings; the maintainers' version was put back.", { path: p, login: login || "?" })
          : t("{path} was changed by @{login}, who does not maintain the team settings; this device keeps the version it had.", { path: p, login: login || "?" }))),
      manifest: () => t("The files of {plugin} differ from the build that the team's plugin list names; this device keeps the build it ran until the two agree.", { plugin: id }),
      unverified: () => (entry.found
        ? t("Orbit Sync could not check who wrote {path}; this device keeps it as it is until it can.", { path: p })
        : t("Orbit Sync could not check who wrote {path}; this device keeps the version it ran before the pull until it can.", { path: p })),
      "load-failed": () => t("{plugin} could not load its update; its previous build runs until the next update arrives.", { plugin: id }),
    }[entry.reason]?.();
    if (!text) return;
    this.clearTold(p, key);
    this.problems.set(key, text);
    if (!quiet && ["untrusted", "manifest"].includes(entry.reason)) this._notice(entry.reason === "manifest" ? `manifest:${id}` : `untrusted:${p}:${login}`, text);
  }
  clearTold(p, but = "") { for (const key of [`untrusted-${p}`, `unverified-${p}`, `held-${p}`]) if (key !== but) this.problems.delete(key); }

  async keepVersions(plans, { quiet = false } = {}) {
    if (!plans.length) return;
    await this.held.put(plans.map(({ path, entry }) => [path, entry]));
    for (const { path, entry, write, login, sha, why } of plans) {
      if (!write || await this.putHeld(path, entry)) this.tellHeld(path, entry, { login, sha, quiet });
      if (entry.reason !== "waiting") this._log("warn", "sync.config-held", { path, reason: entry.reason, found: Boolean(entry.found), ...(why ? { why } : {}) });
    }
  }
  async takeHead(paths, heads) {
    const done = [];
    for (const p of paths) {
      const entry = this.held.get(p), id = this.buildOf(p);
      if (id && entry && !entry.found && this.runs(id)) this.held.remember(p, entry.disk);
    }
    if (this.held.unsaved) await this.held.save();
    const member = this.ownDevice() === false;
    for (const p of paths) {
      const entry = this.held.get(p), { disk, atHead } = await this.diskState(p, heads.get(p));
      if (atHead || ((member || !entry || disk === entry.disk) && await this.putBlob(p, heads.get(p)))) done.push(p);
    }
    await this.letGo(done);
    return done;
  }
  async letGo(paths) {
    for (const p of paths) { this.undoAttempts.forget(p); this.clearTold(p); this.problems.delete(`restore-${p}`); }
    await this.held.drop(paths);
  }

  async checkPulled(paths, before) {
    await this.held.refresh();
    const context = this._newCtx(), plans = [], taken = [], behind = new Set(), own = this.ownDevice();
    let heads = new Map(), earlier = new Map(), again = false;
    try { heads = await this.headBlobs(paths); } catch {}
    try { if (before) earlier = await this.blobsIn(before, paths); } catch {}
    for (const p of paths) {
      const entry = this.held.get(p), id = this.buildOf(p), verdict = await this.judgeHead(p, context), ran = [entry?.disk, earlier.get(p)].filter(Boolean);
      const state = await this.diskState(p, heads.get(p)).catch(() => ({ disk: "", atHead: true })), head = heads.get(p) ?? state.disk;
      if (verdict.passes) {
        const last = entry ? (entry.found ? "" : entry.disk) : earlier.get(p);
        if (id === this.selfId && last && head && last !== head) { plans.push({ path: p, entry: { head, disk: last, reason: "waiting" }, write: true }); continue; }
        if (id && last && head && this.runs(id)) this.held.remember(p, last);
        if (own === false && !state.atHead) behind.add(p);
        taken.push(p);
        continue;
      }
      const plan = await this.planFor(p, verdict, { head, ...state, ran, had: entry ? entry.disk : earlier.get(p) ?? null, context })
        .catch(() => ({ path: p, entry: { head, disk: state.disk, reason: "unverified", found: true }, write: false }));
      if (!plan) { taken.push(p); continue; }
      plans.push(plan);
      again ||= plan.entry.reason === "unverified" || (own === true && verdict.publish === true);
    }
    const applied = [...taken, ...plans.filter(i => i.entry.reason === "waiting").map(i => i.path)];
    const updated = new Set(applied.filter(p => earlier.has(p) && heads.has(p) && earlier.get(p) !== heads.get(p)).map(p => this.buildOf(p)).filter(Boolean));
    for (const [p, entry] of this.held.list()) {
      if (entry.reason !== "load-failed" || !updated.has(this.buildOf(p)) || paths.includes(p) || !(await this.judgeHead(p, context)).passes) continue;
      if (this.buildOf(p) === this.selfId) plans.push({ path: p, entry: { head: entry.head, disk: entry.disk, reason: "waiting" }, write: false });
      else taken.push(p);
    }
    if (this.held.unsaved) await this.held.save();
    await this.keepVersions(plans);
    for (const p of taken) this.clearTold(p);
    const late = taken.filter(p => this.held.has(p) || behind.has(p));
    if (late.length) await this.takeHead(late, await this.headBlobs(late).catch(() => heads));
    if (again) this.plugin.engine?.markDirty?.();
    return plans.map(plan => plan.path);
  }

  async keepFromUndo(paths) {
    const context = this._newCtx(), plans = [], heads = await this.headBlobs(paths).catch(() => new Map());
    for (const p of paths) {
      const verdict = await this.judgeHead(p, context), head = heads.get(p) ?? "";
      if (verdict.passes || (!verdict.unverifiable && !this.needsTrust(p))) continue;
      const state = await this.diskState(p, head);
      const plan = verdict.unverifiable
        ? { path: p, entry: { head, disk: await this.keepBlob(p, state, head), reason: "unverified", found: true }, write: false, why: verdict.why }
        : await this.planFor(p, verdict, { head, ...state, ran: [state.disk], context });
      if (plan) plans.push(plan);
    }
    await this.keepVersions(plans);
    const written = plans.filter(plan => plan.write).map(plan => plan.path);
    if (written.length) this._scheduleBatch(written, false);
    return plans.map(plan => plan.path);
  }

  async adoptOlder(paths) {
    const heads = await this.headBlobs(paths), entries = [];
    for (const p of paths) {
      const { disk, atHead } = await this.diskState(p, heads.get(p));
      if (disk && !atHead && await this.isOlderVersion(p, disk)) entries.push([p, { head: heads.get(p), disk, reason: "unverified" }]);
    }
    await this.held.put(entries);
    return entries.map(([p]) => p);
  }

  async settleHeld({ lent = null, back = null, pulled = false } = {}) {
    await this.held.refresh();
    if (this.held.left.length) {
      const left = this.held.left.splice(0), adopted = await this.adoptOlder(left);
      for (const p of left) if (!adopted.includes(p)) this.held.shared.delete(p);
    }
    const first = !this.heldSettled, paths = this.held.list().map(([p]) => p).filter(p => !lent?.has(p));
    this.heldSettled = true;
    if (!paths.length) return;
    if (!this.sync && !(this.syncError?.error === "missing" && this.syncMissingHead === this.currentHead())) await this.readSync();
    const own = this.ownDevice(), app = this.apiVersion() || "", context = this._newCtx(), heads = await this.headBlobs(paths);
    const wanted = [], plans = [], waiting = [], gone = [], moved = [];
    for (const p of paths) {
      try {
        const entry = this.held.get(p), head = heads.get(p), id = this.buildOf(p), state = await this.diskState(p, head);
        if (p === this.appearancePath && this.keepsAppearance && !state.atHead && state.disk !== entry.disk && await this.captureAppearance()) state.disk = entry.disk;
        const verdict = standsAt(entry, head, app) ? null : await this.judgeHead(p, context);
        const step = nextStep(entry, { head, ...state, own, build: Boolean(id), app, verdict }), said = { login: verdict?.login, sha: verdict?.sha, quiet: true };
        if (step === "accept") {
          if (id === this.selfId && !entry.found && entry.disk !== head) waiting.push([p, { head, disk: entry.disk, reason: "waiting" }]);
          else wanted.push(p);
        } else if (step === "restore") {
          const done = !back?.has(p) && entry.reason !== "untrusted" ? this.undoAttempts.plan(p, state.disk, entry.disk) : undefined;
          if (done !== null && await this.putHeld(p, entry, state.disk)) {
            done?.();
            if (!this.problems.has(this.toldKey(p, entry))) this.tellHeld(p, entry, said);
            if (first && id && this.app.plugins?.plugins?.[id]) this.reloads.set(id, { settings: this.reloads.get(id)?.settings || false });
          }
        } else if (step === "judge") {
          const plan = await this.planFor(p, verdict, { head, ...state, ran: [entry.disk], had: entry.disk, context });
          if (plan) plans.push(plan); else wanted.push(p);
        } else if (step === "merge") {
          const [base, theirs] = await Promise.all([entry.disk, head].map(oid => (oid ? this.blobBytes(oid) : null)));
          await this.putFile(p, mergeFile({ path: p, base, ours: await this._readBytes(p), theirs }).content);
          moved.push(p);
        } else if (step === "forget" || (step === "publish" && !pulled)) {
          if (step === "publish") this.publishes.set(p, (this.publishes.get(p) || 0) + 1);
          gone.push(p);
        } else if (!this.problems.has(this.toldKey(p, entry))) this.tellHeld(p, entry, said);
      } catch (e) { this.warnOnce("config.held-unsettled", { path: p, error: tagOf(e) }); }
    }
    await this.keepVersions(plans, { quiet: true });
    for (const [p] of waiting) this.clearTold(p);
    await this.held.put(waiting);
    const taken = await this.takeHead(wanted, heads);
    await this.letGo([...gone, ...moved]);
    const changed = [...taken, ...moved, ...waiting.map(([p]) => p), ...plans.filter(plan => plan.write).map(plan => plan.path)];
    if (changed.length) this._scheduleBatch(changed, false);
    if (pulled && (changed.length || gone.length)) this.plugin.engine?.markDirty?.();
    if (this.reloads.size) this.scheduleReloads();
  }
  shownHeld(p) { return { path: p, reason: SHOWN[this.held.get(p)?.reason] || "" }; }
  async settleConfig({ lent = null, back = null } = {}) {
    await this.ensureState();
    if (!lent?.size && !back) await this.checkTeamFiles();
    for (const key of this.problems.keys()) {
      if (key.startsWith("held-") && !await this.adapter.exists(key.slice(5)).catch(() => true)) this.problems.delete(key);
    }
    try { await this.settleHeld({ lent, back }); } catch (e) { this.warnOnce("config.held-unsettled", { error: tagOf(e) }); }
    return this.held.list().filter(([p]) => !lent?.has(p)).map(([p]) => this.shownHeld(p));
  }
  async settleAtStart() {
    const engine = this.plugin.engine, local = this.plugin.local;
    if (!this.git || typeof engine?.exclusive !== "function" || engine.busy?.() || local?.letObsidianGit || local?.enabled === false) return;
    try {
      await engine.exclusive(async () => {
        await this.checkTeamFiles();
        if (this.held.size) await this.settleHeld();
      });
    } catch (e) { this.warnOnce("config.held-unsettled", { error: tagOf(e) }); }
  }
  async adoptFromEarlierBuild(stage, entries) {
    if (this.held.known || stage.some(p => this.manifestFile(p))) return [];
    const deleted = new Set(entries.filter(e => e?.x === "D" || e?.y === "D").map(e => e.path));
    return this.adoptOlder(stage.filter(p => this.buildOf(p) && !deleted.has(p)));
  }

  usable(entry) { return !entry.found && entry.reason !== "unverified"; }
  underLock(task) { const engine = this.plugin.engine; return typeof engine?.exclusive === "function" ? engine.exclusive(task) : task(); }
  async restoreTrusted(p, { context = this._newCtx() } = {}) {
    try {
      const seen = await this.repairOf(p, context);
      if (typeof seen !== "function") return seen;
      return await this.underLock(async () => {
        await this.held.refresh();
        const now = await this.repairOf(p, this._newCtx());
        return typeof now === "function" ? now() : now;
      });
    } catch (e) {
      this.problems.set(`restore-${p}`, t("Could not put back {path}: {error}", { path: p, error: msgOf(e) }));
      return false;
    }
  }
  async repairOf(p, context) {
    const kept = this.held.get(p), own = this.ownDevice();
    if (kept) return this.usable(kept);
    const verdict = await this.judgeHead(p, context);
    if (verdict.unverifiable) { this.tellHeld(p, { reason: "unverified", found: true }); return false; }
    const head = (await this.headBlobs([p])).get(p), state = await this.diskState(p, head);
    if (state.atHead ? verdict.passes : own !== false && !state.link) return state.atHead || own === true;
    if (verdict.passes) return () => this.putBlob(p, head);
    return async () => {
      const plan = await this.planFor(p, verdict, { head, ...state, ran: [state.disk], context });
      if (plan) await this.keepVersions([plan]);
      return !plan?.entry.found && !this.problems.has(`restore-${p}`);
    };
  }

  async rollbackBuild(id) {
    if (!this.git) return false;
    try { return await this.underLock(() => this.putBackBuild(id)); } catch { return this.putBackBuild(id); }
  }
  async putBackBuild(id) {
    await this.held.refresh();
    const files = this.buildFiles(id).filter(p => this.held.ran.has(p)), app = this.apiVersion() || "";
    if (!files.length) return false;
    const heads = await this.headBlobs(files);
    const plans = files.map(p => ({ path: p, entry: { head: heads.get(p), disk: this.held.ran.get(p), reason: "load-failed", ...(app ? { app } : {}) }, write: true }))
      .filter(i => i.entry.disk !== i.entry.head);
    await this.keepVersions(plans);
    this._log("warn", "sync.build-rolled-back", { plugin: id, restored: plans.length });
    return plans.length > 0 && plans.every(i => !this.problems.has(`restore-${i.path}`));
  }
  async undoRollback(id) {
    await this.underLock(async () => {
      const files = this.held.list().filter(([p, entry]) => entry.reason === "load-failed" && this.buildOf(p) === id).map(([p]) => p);
      if (files.length) await this.takeHead(files, await this.headBlobs(files));
    });
  }

  async startedHere(id) {
    if (id === this.selfId || !this.buildFiles(id).some(p => this.held.ran.has(p))) return true;
    const css = await this.adapter.read(`${this.pluginDir(id)}/styles.css`).catch(() => "");
    return Boolean(css) && [...(globalThis.document?.head?.querySelectorAll?.("style") || [])].some(el => el.textContent === css);
  }
  async forgetGone() {
    const gone = [...this.held.ran.keys()].filter(p => !this.runs(this.buildOf(p)));
    if (gone.length) await this.held.forgetRan(gone);
  }
  waitingFiles() { return this.held.list().filter(([, entry]) => entry.reason === "waiting").map(([p]) => p); }
  async takeOwnUpdate() {
    await this.ensureState();
    if (!this.waitingFiles().length) return true;
    try {
      return await this.plugin.engine.exclusive(async () => {
        await this.held.refresh();
        const files = this.waitingFiles(), heads = await this.headBlobs(files);
        return files.every(p => heads.get(p) === this.held.get(p).head) && (await this.takeHead(files, heads)).length === files.length;
      });
    } catch (e) { this.warnOnce("config.own-update-waits", { error: tagOf(e) }); return false; }
  }
  async lendHeld() {
    await this.ensureState();
    if (!this.held.size || typeof this.plugin.engine?.exclusive !== "function") return;
    await this.plugin.engine.exclusive(async () => {
      await this.held.refresh();
      const files = this.held.list().filter(([, entry]) => !entry.found && entry.reason !== "untrusted").map(([p]) => p), heads = await this.headBlobs(files);
      for (const p of files) if ((await this.diskState(p, heads.get(p))).disk === this.held.get(p).disk) await this.putBlob(p, heads.get(p));
    });
  }
}

module.exports = { HeldFiles, SCRATCH };
