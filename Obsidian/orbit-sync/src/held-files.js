"use strict";

const fs = require("node:fs").promises;
const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const { t } = require("../../orbit-core/runtime/i18n");
const policy = require("./config-policy");
const trust = require("./trust");
const { lsTreeBlobs, versionInHistory, committedHere, lfBytes } = require("./git");
const { mergeFile } = require("./merge");
const { nextStep, standsAt } = require("./held-config");
const { pluginActive } = require("./plugin-active");
const { keptFolder, KEPT_DIR } = require("./protection");
const { flushFile } = require("../../orbit-core/storage/vault-paths");
const { fileText } = require("../../orbit-core/storage/rule-file");

const SCRATCH = "orbit-sync-write-", NOTHING = Buffer.alloc(0), EMPTY_BLOB = trust.gitBlobOid(NOTHING);
const TRIES_PER_SESSION = 3, SELF_WRITE_MS = 3000, JOINED = new Set(["managed", "config", "snippet"]);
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
  constructor(config) {
    this.config = config;
    this.publishes = new Map();
    this.headBlobMemo = null;
    this.heldSettled = false;
  }
  get held() { return this.config.held; }
  get app() { return this.config.app; }
  get git() { return this.config.git; }
  get plugin() { return this.config.plugin; }
  get adapter() { return this.config.adapter; }
  get configDir() { return this.config.configDir; }
  get selfId() { return this.config.selfId; }
  get problems() { return this.config.problems; }
  get reloads() { return this.config.reloads; }

  ownDevice() {
    this.config.resolveRole();
    return this.config.role === "unknown" || this.config.roleAssumed ? null : this.config.deviceTrusted();
  }
  needsTrust(p) {
    if (typeof p !== "string" || !(p.startsWith(`${this.configDir}/`) || policy.isGitattributes(p))) return false;
    const kind = policy.classify(p, this.configDir);
    return kind ? !(kind.kind === "config" && kind.name === "types.json") : !/\/plugins\/[^/]+\/data\.json$/i.test(p);
  }
  keepsInForce(p, own = this.ownDevice()) { return this.needsTrust(p) || (own !== false && policy.classify(p, this.configDir)?.kind === "managed"); }
  buildOf(p) { const kind = policy.classify(p, this.configDir); return kind?.kind === "build" ? kind.id : ""; }
  buildFiles(id) { return policy.PLUGIN_BUILD.map(name => `${this.config.pluginDir(id)}/${name}`); }
  runs(id) { return id === this.selfId || pluginActive(this.app, id); }

  async blobsIn(tree, paths) {
    const found = await lsTreeBlobs(this.git, tree, paths, { ok: [0] });
    return new Map(paths.map(p => [p, String(found.get(p)?.sha || "").toLowerCase()]));
  }
  async headBlobs(paths) {
    const head = this.config.currentHead(), known = head && this.headBlobMemo?.head === head ? this.headBlobMemo.blobs : new Map(), fresh = paths.filter(p => !known.has(p));
    if (fresh.length) for (const [p, oid] of await this.blobsIn(head || "HEAD", fresh)) known.set(p, oid);
    this.headBlobMemo = { head, blobs: known };
    return known;
  }
  async blobBytes(oid) { return oid === EMPTY_BLOB ? NOTHING : (await this.git.run(["cat-file", "blob", oid], { ok: [0] })).stdout; }
  async keepBlob(p, { disk, link }, head) {
    if (!disk || link || disk === head) return disk;
    return (await this.git.text(["hash-object", "-w", "--stdin"], { input: await this.config._readBytes(p) })).trim().toLowerCase();
  }
  async isOlderVersion(p, oid) {
    return versionInHistory(this.git, this.config.currentHead() || "HEAD", new Map([[p, oid]]));
  }
  async linkText(p) {
    const root = this.git?.cwd;
    try { return root ? await fs.readlink(nodePath.join(root, ...p.split("/"))) : null; } catch { return null; }
  }
  async diskState(p, head) {
    const digest = await this.config.worktreeDigest(p), disk = digest?.blob || "";
    return { disk, atHead: disk === head || (Boolean(head) && digest?.lf === head), link: digest?.link === true };
  }
  async writeFile(p, bytes, expected) {
    const root = this.git?.cwd, engine = this.plugin.engine, gitDir = root && await Promise.resolve(engine?.locate?.()).catch(() => false);
    const written = new Map([[p, bytes === null ? "" : trust.gitBlobOid(bytes)]]);
    this.config.memo.disk.delete(p);
    const changed = () => { engine?.markDirty?.(); return false; };
    if (!root || gitDir === false) {
      const was = await this.config._readBytes(p);
      if (expected !== undefined && expected !== (was ? trust.gitBlobOid(was) : "")) return changed();
      if (bytes) await this.config._writeBytes(p, bytes);
      else if (was) await this.adapter.remove(p);
      return true;
    }
    const target = nodePath.join(root, ...p.split("/")), folder = nodePath.dirname(target);
    const write = async () => {
      if (!await insideVault(root, folder)) throw new Error(t("its folder is a link to a place outside the vault"));
      const scratch = nodePath.join(gitDir || folder, `${SCRATCH}${randomUUID()}`);
      const link = await isLink(target), replace = engine?.replaceText && !link;
      try {
        if (bytes && !replace) {
          const mode = link ? 0o644 : await fs.stat(target).then(s => s.mode & 0o777, () => 0o644);
          await fs.mkdir(folder, { recursive: true });
          await fs.writeFile(scratch, bytes, { mode });
          await flushFile(fs, scratch);
        }
        const was = link ? Buffer.from(await fs.readlink(target)) : await fs.readFile(target).catch(e => { if (e.code !== "ENOENT") throw e; return null; });
        if (expected !== undefined && expected !== (was ? trust.gitBlobOid(was) : "")) return changed();
        engine?.markSelfWrite?.([p], SELF_WRITE_MS, written);
        if (replace) return await engine.replaceText(p, was, bytes) || changed();
        if (bytes) await fs.rename(scratch, target);
        else if (was) await fs.unlink(target);
        return true;
      } finally {
        if (bytes && !replace) await fs.unlink(scratch).catch(() => {});
        this.config.memo.disk.delete(p);
      }
    };
    return engine?.inFileQueue ? engine.inFileQueue(write) : write();
  }
  async putBlob(p, oid, expected) {
    try {
      if (typeof oid !== "string") throw new Error(p);
      const was = expected ?? (await this.diskState(p, oid)).disk;
      if (await this.config.putFile(p, oid ? await this.blobBytes(oid) : null, was) === false) return false;
      this.problems.delete(`restore-${p}`);
      return true;
    } catch (e) {
      this.problems.set(`restore-${p}`, t("Could not put back {path}: {error}", { path: p, error: msgOf(e) }));
      return false;
    }
  }

  refusedBuild(p, entry) { return entry.reason === "untrusted" && !entry.found && !entry.disk && entry.head && this.buildOf(p); }
  async putHeld(p, entry, expected) {
    if (!this.refusedBuild(p, entry)) return this.putBlob(p, entry.disk, expected);
    try {
      const root = this.git.cwd, gitDir = await this.plugin.engine.locate();
      const from = nodePath.join(root, ...p.split("/")), to = nodePath.join(gitDir, keptFolder(Date.now()), ...p.split("/"));
      if (!await insideVault(root, nodePath.dirname(from)) || !await insideVault(gitDir, nodePath.dirname(to))) throw new Error("link");
      await fs.mkdir(nodePath.dirname(to), { recursive: true });
      this.config.memo.disk.delete(p);
      const state = await this.diskState(p, entry.head);
      if (state.disk) {
        if (!state.atHead || await fs.lstat(to).then(() => true, e => e.code !== "ENOENT")) throw new Error("changed");
        this.plugin.engine.markSelfWrite?.([p], SELF_WRITE_MS, new Map([[p, ""]]));
        await fs.rename(from, to);
        this.config.memo.disk.delete(p);
      }
      this.problems.delete(`restore-${p}`);
      return true;
    } catch (e) {
      this.config._log("warn", "sync.config-keep-failed", { path: p, error: tagOf(e) });
      this.problems.set(`restore-${p}`, t("Orbit Sync could not move {path} out of the plugin folder; the file is still there. Ask a maintainer before restarting Obsidian.", { path: p }));
      return false;
    }
  }

  async judgeHead(p, context) {
    if (this.config.syncError?.error === "missing") return { passes: true };
    const hint = await this.config.worktreeDigest(p).catch(() => null);
    const res = await this.config.verifyObsidian(p, { context, checkWorktree: false, hint }), login = res.login || "", listed = !trust.OFF_LIST.has(res.reason);
    if (trust.UNVERIFIABLE_REASONS.has(res.reason)) return { unverifiable: true, reason: "unverified", why: res.reason };
    if (res.trusted || res.deleted || (res.untracked && listed)) return { passes: true };
    const stranger = this.config.rosterKnown() && !this.config.trustedMaintainers().includes(login.toLowerCase()), why = [trust.OTHER_MAINTAINERS, trust.UNSIGNED].find(reason => reason === res.reason);
    return {
      reason: listed ? "untrusted" : "manifest", sha: res.sha || "", login, why, apart: res.apart,
      publish: listed && Boolean(res.sha) && stranger && why !== trust.OTHER_MAINTAINERS && (this.publishes.get(p) || 0) < TRIES_PER_SESSION,
    };
  }
  async countedVersion(p) {
    const own = this.ownDevice();
    if (own === false || !JOINED.has(policy.classify(p, this.configDir)?.kind) || !this.keepsInForce(p, own)) return undefined;
    const verdict = await this.judgeHead(p, this.config._newCtx());
    if (verdict.unverifiable) throw new Error(p);
    const { sha, from = sha } = await this.config.authorship(p), versions = verdict.passes ? await this.headBlobs([p]) : verdict.sha ? await this.blobsIn(verdict.sha, [p]) : null;
    return { blob: versions?.get(p) || "", commit: from || "HEAD" };
  }
  async ownText(p, { head, passes }) {
    const text = await fileText(this.adapter, p).catch(e => { if (passes) throw e; }), arriving = await Promise.resolve(this.plugin.engine?.arriving?.(p, head) ?? []).catch(() => null);
    if (text === undefined || !arriving) return undefined;
    const others = passes ? arriving : [...arriving, (await this.headBlobs([p])).get(p)], bytes = text === null ? null : Buffer.from(text, "utf8");
    return (bytes ? [bytes, lfBytes(bytes)].map(trust.gitBlobOid) : [""]).some(oid => others.includes(oid)) ? undefined : text;
  }
  async isListed(p, oid, context) {
    const facts = trust.manifestFactsOf(await this.config.trustManifests(context), trust.assetOf(p, this.configDir));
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
      if (want === null && head && build && (atHead || !disk) && had !== head && !(atHead && await committedHere(this.git, this.config.currentHead() || "HEAD", p))) want = had;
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
    return { path: p, entry, expected: disk, write: want !== null && want !== disk, login: verdict.login || "", sha: verdict.sha, why: verdict.why, apart: verdict.apart };
  }

  toldKey(p, entry) { return entry.reason === "load-failed" ? `reload-${this.buildOf(p)}` : `${entry.reason === "unverified" ? "unverified" : "untrusted"}-${p}`; }
  tellHeld(p, entry, { login = "", sha = "", why = "", apart, quiet = false } = {}) {
    const id = this.buildOf(p), key = this.toldKey(p, entry);
    const text = {
      untrusted: () => (this.refusedBuild(p, entry)
        ? t("Orbit Sync moved {path} to {folder} so Obsidian will not load the unapproved file.", { path: p, folder: `.git/${KEPT_DIR}/` })
        : this.config.whyRefused(p, login, why) || (entry.found
        ? t("{path} was changed by @{login} and has no version from the maintainers; this device keeps it as it is and neither applies nor shares it.", { path: p, login: login || "?" })
        : (sha
          ? t("{path} was changed by @{login}, who does not maintain the team settings; the maintainers' version was put back.", { path: p, login: login || "?" })
          : t("{path} was changed by @{login}, who does not maintain the team settings; this device keeps the version it had.", { path: p, login: login || "?" })))),
      manifest: () => t("The files of {plugin} differ from the build that the team's plugin list names; this device keeps the build it ran until the two agree.", { plugin: id }),
      unverified: () => (entry.found
        ? t("Orbit Sync could not check who wrote {path}; this device keeps it as it is until it can.", { path: p })
        : t("Orbit Sync could not check who wrote {path}; this device keeps the version it ran before the pull until it can.", { path: p })),
      "load-failed": () => t("{plugin} could not load its update; its previous build runs until the next update arrives.", { plugin: id }),
    }[entry.reason]?.();
    if (!text) return;
    const said = text + this.config.whatContradicts(p, apart);
    this.clearTold(p, key);
    this.problems.set(key, said);
    if (!quiet && ["untrusted", "manifest"].includes(entry.reason)) this.config._notice(entry.reason === "manifest" ? `manifest:${id}` : `untrusted:${p}:${login}`, said);
  }
  clearTold(p, but = "") { for (const key of [`untrusted-${p}`, `unverified-${p}`, `held-${p}`]) if (key !== but) this.problems.delete(key); }

  async keepVersions(plans, { quiet = false } = {}) {
    if (!plans.length) return false;
    let ok = true;
    await this.held.put(plans.map(({ path, entry }) => [path, entry]));
    for (const { path, entry, write, login, sha, why, apart, expected } of plans) {
      if (!write || await this.putHeld(path, entry, expected)) this.tellHeld(path, entry, { login, sha, why, apart, quiet });
      else ok = false;
      if (entry.reason !== "waiting") this.config._log("warn", "sync.config-held", { path, reason: entry.reason, found: Boolean(entry.found), ...(why ? { why } : {}) });
    }
    return ok;
  }
  async takeHead(paths, heads) {
    const done = [];
    if (paths.some(p => typeof heads.get(p) !== "string")) return done;
    for (const p of paths) {
      const entry = this.held.get(p), id = this.buildOf(p);
      if (id && entry && !entry.found && this.runs(id)) this.held.remember(p, entry.disk);
    }
    if (this.held.unsaved) await this.held.save();
    const member = this.ownDevice() === false;
    for (const p of paths) {
      const entry = this.held.get(p), { disk, atHead } = await this.diskState(p, heads.get(p));
      if (atHead || ((member || !entry || disk === entry.disk) && await this.putBlob(p, heads.get(p), disk))) done.push(p);
    }
    await this.letGo(done);
    return done;
  }
  async letGo(paths) {
    for (const p of paths) { this.config.undoAttempts.forget(p); this.clearTold(p); this.problems.delete(`restore-${p}`); }
    await this.held.drop(paths);
  }

  async checkPulled(paths, before, here = new Map()) {
    await this.held.refresh();
    const context = this.config._newCtx(), plans = [], taken = [], behind = new Set(), switched = new Set(), own = this.ownDevice();
    let heads, earlier = new Map(), again = false;
    try {
      heads = await this.headBlobs(paths);
      if (before) earlier = await this.blobsIn(before, paths).catch(() => this.blobsIn(before, paths));
    } catch (e) {
      await this.held.defer([...here.keys()], "");
      await this.held.defer(paths, before);
      this.config.warnOnce("config.tree-unavailable", { error: tagOf(e) });
      this.problem();
      this.plugin.engine?.markDirty?.();
      return paths;
    }
    for (const p of paths) {
      const entry = this.held.get(p), id = this.buildOf(p), verdict = await this.judgeHead(p, context), ran = [entry?.disk, earlier.get(p)].filter(Boolean);
      const head = heads.get(p), state = await this.diskState(p, head);
      if (verdict.passes) {
        const last = entry ? (entry.found ? undefined : entry.disk) : earlier.get(p);
        if (id && last !== undefined && last !== head && this.runs(id)) {
          if (id === this.selfId && (head || p.endsWith("/styles.css"))) {
            plans.push({ path: p, entry: { head, disk: last, reason: "waiting" }, expected: state.disk, write: true });
            continue;
          }
          this.held.remember(p, last);
        }
        if (own === false && !state.atHead) behind.add(p);
        taken.push(p);
        continue;
      }
      if (own !== false && !id && state.disk && !state.atHead && !state.link && !ran.includes(state.disk)) {
        if (!verdict.unverifiable) this.config.reportUntrusted(p, { ...verdict, reason: verdict.why });
        continue;
      }
      const plan = await this.planFor(p, verdict, { head, ...state, ran, had: entry ? entry.disk : here.has(p) ? here.get(p) : earlier.get(p) ?? null, context })
        .catch(() => ({ path: p, entry: { head, disk: state.disk, reason: "unverified", found: true }, write: false }));
      if (!plan) { taken.push(p); continue; }
      plans.push(plan);
      if (id && plan.write && plan.entry.disk && (!this.heldSettled || !ran.includes(plan.entry.disk)) && this.runs(id)) switched.add(id);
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
    if (await this.keepVersions(plans)) for (const id of switched) this.reloads.set(id, { settings: this.reloads.get(id)?.settings || false });
    for (const p of taken) this.clearTold(p);
    const late = taken.filter(p => this.held.has(p) || behind.has(p));
    if (late.length) await this.takeHead(late, await this.headBlobs(late));
    await this.held.checked(paths);
    if (!this.held.pending.size) this.problems.delete("config-record");
    if (again) this.plugin.engine?.markDirty?.();
    return plans.map(plan => plan.path);
  }

  async keepFromUndo(paths) {
    const context = this.config._newCtx(), plans = [], heads = await this.headBlobs(paths);
    for (const p of paths) {
      const verdict = await this.judgeHead(p, context), head = heads.get(p);
      if (verdict.passes || (!verdict.unverifiable && !this.needsTrust(p))) continue;
      const state = await this.diskState(p, head);
      const plan = verdict.unverifiable
        ? { path: p, entry: { head, disk: await this.keepBlob(p, state, head), reason: "unverified", found: true }, write: false, why: verdict.why }
        : await this.planFor(p, verdict, { head, ...state, ran: [state.disk], context });
      if (plan) plans.push(plan);
    }
    await this.keepVersions(plans);
    const written = plans.filter(plan => plan.write).map(plan => plan.path);
    if (written.length) this.config._scheduleBatch(written, false);
    return plans.map(plan => plan.path);
  }

  async adoptOlder(paths) {
    const heads = await this.headBlobs(paths), entries = [];
    for (const p of paths) {
      const { disk, atHead } = await this.diskState(p, heads.get(p));
      if (disk && !atHead && await this.isOlderVersion(p, disk)) entries.push([p, { head: heads.get(p), disk, reason: "unverified" }]);
    }
    return entries;
  }
  async settleLeft() {
    const { left } = this.held, entries = await this.adoptOlder(left), older = new Set(entries.map(([p]) => p)), heads = await this.headBlobs(left);
    for (const p of left) if (!older.has(p)) {
      const { disk, atHead } = await this.diskState(p, heads.get(p));
      if (atHead) entries.push([p, { head: heads.get(p), disk, reason: "unverified", found: true }]);
    }
    await this.held.settleLeft(left, entries);
  }

  async settleHeld({ lent = null, back = null, pulled = false } = {}) {
    await this.held.refresh();
    for (const before of new Set(this.held.pending.values())) {
      const paths = [...this.held.pending].filter(([p, from]) => from === before && !lent?.has(p)).map(([p]) => p);
      if (!paths.length) continue;
      await this.checkPulled(paths, before);
      this.config._scheduleBatch(paths.filter(p => !this.held.pending.has(p)), false);
    }
    if (this.held.left.length) await this.settleLeft();
    const first = !this.heldSettled, paths = this.held.list().map(([p]) => p).filter(p => !lent?.has(p) && !this.held.pending.has(p));
    this.heldSettled = true;
    if (!paths.length) return;
    if (!this.config.sync && !(this.config.syncError?.error === "missing" && this.config.syncMissingHead === this.config.currentHead())) await this.config.readSync();
    const own = this.ownDevice(), app = this.config.apiVersion() || "", context = this.config._newCtx(), heads = await this.headBlobs(paths);
    const wanted = [], plans = [], waiting = [], gone = [], moved = [];
    for (const p of paths) {
      try {
        const entry = this.held.get(p), head = heads.get(p), id = this.buildOf(p), state = await this.diskState(p, head);
        if (p === this.config.appearancePath && this.config.keepsAppearance && !state.atHead && state.disk !== entry.disk && await this.config.captureAppearance()) state.disk = entry.disk;
        const verdict = standsAt(entry, head, app) ? null : await this.judgeHead(p, context);
        const step = nextStep(entry, { head, ...state, own, build: Boolean(id), app, verdict }), said = { login: verdict?.login, sha: verdict?.sha, why: verdict?.why, apart: verdict?.apart, quiet: true };
        if (step === "accept") {
          if (id === this.selfId && !entry.found && entry.disk !== head) waiting.push([p, { head, disk: entry.disk, reason: "waiting" }]);
          else wanted.push(p);
        } else if (step === "restore") {
          const done = !back?.has(p) && entry.reason !== "untrusted" ? this.config.undoAttempts.plan(p, state.disk, entry.disk) : undefined;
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
          const ours = await this.config._readBytes(p), merged = mergeFile({ path: p, base, ours, theirs }).content;
          if (await this.config.putFile(p, merged, ours ? trust.gitBlobOid(ours) : "") !== false) moved.push(p);
        } else if (step === "forget" || (step === "publish" && !pulled)) {
          if (step === "publish") this.publishes.set(p, (this.publishes.get(p) || 0) + 1);
          gone.push(p);
        } else if (!this.problems.has(this.toldKey(p, entry))) this.tellHeld(p, entry, said);
      } catch (e) { this.config.warnOnce("config.held-unsettled", { path: p, error: tagOf(e) }); }
    }
    await this.keepVersions(plans, { quiet: true });
    for (const [p] of waiting) this.clearTold(p);
    await this.held.put(waiting);
    const taken = await this.takeHead(wanted, heads);
    await this.letGo([...gone, ...moved]);
    const changed = [...taken, ...moved, ...waiting.map(([p]) => p), ...plans.filter(plan => plan.write).map(plan => plan.path)];
    if (changed.length) this.config._scheduleBatch(changed, false);
    if (this.waitingFiles().length && !this.reloads.has(this.selfId)) this.reloads.set(this.selfId, { settings: false });
    if (pulled && (changed.length || gone.length)) this.plugin.engine?.markDirty?.();
    if (this.reloads.size) this.config.scheduleReloads();
  }
  problem() {
    this.problems.set("config-record", t("Orbit Sync could not check the saved settings and plugins; your changes stay on this device until it can."));
  }
  deferCommit(paths) {
    this.problem();
    const held = [], stage = [];
    for (const p of paths) (p.startsWith(`${this.configDir}/`) || policy.classify(p, this.configDir) || this.held.shared.has(p) ? held : stage).push(p);
    return { stage, held, revert: [] };
  }
  shownHeld(p) { return { path: p, reason: SHOWN[this.held.get(p)?.reason] || "" }; }
  async settleConfig({ lent = null, back = null } = {}) {
    await this.config.ensureState();
    if (!lent?.size && !back) await this.config.checkTeamFiles();
    for (const key of this.problems.keys()) {
      if (key.startsWith("held-") && !await this.adapter.exists(key.slice(5)).catch(() => true)) this.problems.delete(key);
    }
    try { await this.settleHeld({ lent, back }); } catch (e) { this.config.warnOnce("config.held-unsettled", { error: tagOf(e) }); }
    const kept = new Set([...this.held.entries.keys(), ...this.held.pending.keys(), ...this.held.left]);
    if (this.held.blocked) kept.add(".gitattributes");
    return [...kept].filter(p => !lent?.has(p)).map(p => this.shownHeld(p));
  }
  async settleAtStart() {
    const engine = this.plugin.engine, local = this.plugin.local;
    if (!this.git || typeof engine?.exclusive !== "function" || engine.busy?.() || local?.letObsidianGit || local?.enabled === false) return;
    try {
      await engine.exclusive(async () => {
        await this.config.checkTeamFiles();
        if (this.held.size) await this.settleHeld();
      });
    } catch (e) { this.config.warnOnce("config.held-unsettled", { error: tagOf(e) }); }
  }
  async adoptUnrecorded(changed, entries) {
    if (this.held.known) return [];
    const installing = changed.some(p => this.config.manifestFile(p));
    const deleted = new Set(entries.filter(e => e?.x === "D" || e?.y === "D").map(e => e.path));
    const adopted = await this.adoptOlder(changed.filter(p => this.needsTrust(p) && !deleted.has(p) && !(installing && this.buildOf(p))));
    await this.held.put(adopted);
    if (adopted.length) this.plugin.engine?.markDirty?.();
    return adopted.map(([p]) => p);
  }

  usable(entry) { return !entry.found && entry.reason !== "unverified"; }
  underLock(task) { const engine = this.plugin.engine; return typeof engine?.exclusive === "function" ? engine.exclusive(task) : task(); }
  async restoreTrusted(p, { context = this.config._newCtx() } = {}) {
    try {
      const seen = await this.repairOf(p, context);
      if (typeof seen !== "function") return seen;
      return await this.underLock(async () => {
        await this.held.refresh();
        const now = await this.repairOf(p, this.config._newCtx());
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
    if (verdict.passes) return () => this.putBlob(p, head, state.disk);
    return async () => {
      const plan = await this.planFor(p, verdict, { head, ...state, ran: [state.disk], context });
      if (plan) await this.keepVersions([plan]);
      return !plan?.entry.found && !this.problems.has(`restore-${p}`);
    };
  }

  async canReload(id) {
    if (!this.git) return true;
    try {
      await this.underLock(() => this.held.refresh());
      return !this.buildFiles(id).some(p => this.held.pending.has(p));
    } catch { return false; }
  }
  async inspectBuild(id) {
    await this.held.refresh();
    const paths = this.buildFiles(id), files = [];
    const heads = paths.some(p => this.held.ran.has(p)) ? await this.headBlobs(paths) : null;
    for (const path of paths) {
      if (this.held.pending.has(path)) throw new Error(path);
      this.config.memo.disk.delete(path);
      const head = heads?.get(path);
      files.push({ path, head, ...await this.diskState(path, head) });
    }
    return files;
  }
  async attempt(id) {
    if (!this.git) return;
    let tried;
    try { tried = await this.underLock(() => this.inspectBuild(id)); }
    catch (e) {
      this.config.warnOnce("config.build-waits", { plugin: id, error: tagOf(e) });
      this.plugin.engine?.markDirty?.();
      return false;
    }
    const settle = async action => {
      try {
        return await this.underLock(async () => {
          const now = await this.inspectBuild(id);
          const changed = tried.some(({ head, disk }, i) => head !== now[i].head || disk !== now[i].disk);
          return action(now, changed);
        });
      } catch (e) {
        this.config.warnOnce("config.build-unsettled", { plugin: id, error: tagOf(e) });
        this.plugin.engine?.markDirty?.();
        return false;
      }
    };
    const again = () => this.config._scheduleBatch(tried.map(f => f.path), false);
    return {
      key: tried.map(f => f.disk).join(":"),
      started: () => settle(async (now, changed) => {
        const versions = tried.map(({ path, head, disk, atHead }, i) => {
          const different = disk !== now[i].disk || head !== now[i].head;
          return [path, different ? (atHead ? head : this.held.ran.get(path)) : null];
        });
        await this.held.ranInstead(versions);
        if (changed) again();
      }),
      rollback: () => settle((now, changed) => {
        if (changed) { again(); return false; }
        if (!now.every(f => f.atHead)) return false;
        return this.putBackBuild(id, now);
      }),
      undo: () => settle(async now => {
        const files = now.filter(f => this.held.get(f.path)?.reason === "load-failed");
        if (!files.length || now.some((f, i) => tried[i].head !== f.head) || files.some(f => this.held.get(f.path).disk !== f.disk)) return;
        await this.takeHead(files.map(f => f.path), new Map(files.map(f => [f.path, f.head])));
      }),
    };
  }
  async putBackBuild(id, files) {
    const app = this.config.apiVersion() || "";
    const plans = files.filter(f => this.held.ran.has(f.path) && this.held.ran.get(f.path) !== f.head)
      .map(({ path, head, disk }) => ({
        path, entry: { head, disk: this.held.ran.get(path), reason: "load-failed", ...(app ? { app } : {}) }, expected: disk, write: true,
      }));
    const ok = await this.keepVersions(plans);
    this.config._log("warn", "sync.build-rolled-back", { plugin: id, restored: ok ? plans.length : 0 });
    return ok;
  }

  startedHere(id) {
    return id === this.selfId || !this.buildFiles(id).some(p => this.held.ran.has(p) && this.held.get(p)?.reason !== "load-failed");
  }
  async forgetGone() {
    if (!this.held.ran.size) return;
    await this.underLock(async () => {
      await this.held.refresh();
      const gone = [...this.held.ran.keys()].filter(p => !this.runs(this.buildOf(p)));
      await this.held.ranInstead(gone.map(p => [p, null]));
    });
  }
  waitingFiles() { return this.held.list().filter(([p, entry]) => entry.reason === "waiting" && this.buildOf(p) === this.selfId).map(([p]) => p); }
  async switchOwnBuild() {
    await this.held.refresh();
    const files = this.waitingFiles().sort((a, b) => Number(a.endsWith("/main.js")) - Number(b.endsWith("/main.js")));
    const heads = await this.headBlobs(files), prepared = [];
    for (const p of files) {
      const { head, disk } = this.held.get(p);
      if (heads.get(p) !== head) return false;
      const state = await this.diskState(p, head);
      if (!state.atHead && state.disk !== disk) return false;
      const next = head ? await this.blobBytes(head) : null, previous = disk ? await this.blobBytes(disk) : null;
      prepared.push({ p, head, disk, next, previous, switched: state.atHead });
    }
    const main = prepared.find(({ p }) => p.endsWith("/main.js"))?.next, left = main ? await this.plugin.engine?.unknownTo?.(main) || [] : [];
    if (left.length) {
      this.problems.set("own-build-waits", t(
        "Orbit Sync goes back to an earlier build once these files of the team are on this device: {paths}. Another program may have them open; close them there. Your files are safe.",
        { paths: left.slice(0, 5).join(", ") },
      ));
      return false;
    }
    for (const { p, disk } of prepared) this.held.remember(p, disk);
    if (this.held.unsaved) await this.held.save();
    try {
      for (const item of prepared) {
        if (item.switched) continue;
        if (await this.config.putFile(item.p, item.next, item.disk) === false) throw new Error(item.p);
        item.switched = true;
      }
      await this.letGo(files);
      return true;
    } catch (e) {
      for (const { p, head, previous, switched } of prepared.reverse()) if (switched) {
        try { await this.config.putFile(p, previous, head); }
        catch (restore) { this.config.warnOnce("config.own-restore-failed", { path: p, error: tagOf(restore) }); }
      }
      throw e;
    }
  }
  async takeOwnUpdate() {
    await this.config.ensureState();
    this.problems.delete("own-build-waits");
    if (!this.waitingFiles().length) return true;
    try { return await this.underLock(() => this.switchOwnBuild()); }
    catch (e) {
      this.problem();
      this.config.warnOnce("config.own-update-waits", { error: tagOf(e) });
      return false;
    }
  }
  async lendHeld() {
    await this.config.ensureState();
    if (!this.held.size || typeof this.plugin.engine?.exclusive !== "function") return;
    await this.plugin.engine.exclusive(async () => {
      await this.held.refresh();
      const files = this.held.list().filter(([, entry]) => !entry.found && entry.reason !== "untrusted").map(([p]) => p), heads = await this.headBlobs(files);
      for (const p of files) if ((await this.diskState(p, heads.get(p))).disk === this.held.get(p).disk) await this.putBlob(p, heads.get(p));
    });
  }
}

module.exports = { HeldFiles, SCRATCH };
