"use strict";

const { Notice, Setting } = require("obsidian");
const { createHash } = require("node:crypto");
const { t, registerCatalogs } = require("../../orbit-core/runtime/i18n");
registerCatalogs([require("../../orbit-core/locales/collab/sync-trust"), require("../../orbit-core/locales/shared/loading")]);
const policy = require("./config-policy");
const { teamFileUnavailable, replaceTeamFile } = require("../../orbit-collab-core/team-file");
const { ensureParentDirs } = require("../../orbit-core/storage/vault-paths");
const { SettingAttempts } = require("./setting-attempts");
const { UndoAttempts } = require("./config-undo");
const { pluginActive } = require("./plugin-active");
const {
  TAKEOVER, PLUGIN_TIMEOUT, pluginCall, readJson, applyCommunityPlugins, applyCorePlugins, applyAppConfig, pluginsSettled,
  unloadBuild, enableBuild, reloadPlugin, pluginBusy, runStartup, restoringLeaves, cancelRestoreLeaves, restoreObsidianGit,
} = require("./config-apply");
const { resolveTop, rootNames, agentFolderOf, TEAM_CONFIG } = require("../../orbit-collab-core/vault-paths");
const { rulesFor, hookScript, HOOK_MARK } = require("./protection");
const { parseProtection, unprovenProtection, protectionInForce, parseEditRules } = require("../../orbit-core/collab/team-rules");
const { fileText, readRules, RuleFile } = require("../../orbit-core/storage/rule-file");
const trust = require("./trust");
const { UNVERIFIABLE_REASONS, OFF_LIST } = trust;
const { KEEP_DAYS, DAY, scrubText } = require("./engine");
const { NOREPLY, OID_RE, isObj, gitShow, isAncestor, revParseHead, bytesForBlob, lfBytes } = require("./git");
const { memberRootOf } = require("./access-guard");
const { HeldConfig, HELD_FILE } = require("./held-config");
const { HeldFiles } = require("./held-files");
const { MaintainerTerms, changesFrom, changesIn } = require("./maintainer-terms");

const READ_RETRY_MS = [60000, 300000, 900000], RELOAD_QUIET_MS = 10000, READ_FAILED = Symbol("read failed");
const SIGNERS_PIN = "orbit-sync/signers-pin.json", STATE_FILE = "config-state.json", LIST_AT_ODDS = "maintainer-list";
const IDLE_MS = 5000, RETRY_MS = 3000, CAPTURE_MS = 2000, ROLE_POLL_MS = 2000, ROLE_WAIT_MS = 120000, GITIGNORE_EVERY_MS = 30000;
const RELOAD_SLOW_MS = 15000, RELOAD_TRIES = 3, RELOAD_LATE_MS = 120000, MAX_ATTEMPTS = 3, GIT_PLUGIN = "obsidian-git";
const ROLLED_BACK = Symbol.for("orbit-sync.rolled-back"), STARTUP_DONE = Symbol.for("orbit-sync.startup-done");
const RELOADING = Symbol.for("orbit-sync.reloading"), HANDOFF = Symbol.for("orbit-sync.config-handoff"), LOADED_AT = Symbol.for("orbit-sync.loaded-at");
const loadedAt = () => (globalThis[LOADED_AT] ||= new Map());
const CONFLICT_COPY = /\(conflict [^()]+ (\d{4})-(\d{2})-(\d{2}) \d{4}\)(?:\.[^/]*)?$/;
const ALWAYS_TOLD = new Set(["app.json", "appearance.json", "hotkeys.json"]), RELOAD_FIRST = ["orbit-identity"];
const CORE_FIELDS = ".view-header-title, .inline-title, .metadata-container, .document-search-container";
const NOTE_TEXT = ".markdown-source-view .cm-content", LIVE_EDITOR = ".orbit-live-editor";
const TRUST_AUTHORITY_NAMES = new Set(["sync.json", "allowed_signers"]);
const SIGNED_TEAM_FILES = new Set([...TRUST_AUTHORITY_NAMES, ...trust.MANIFEST_FILES]);
const MANIFEST_NAMES = new Set(trust.MANIFEST_FILES), SIGNERS_NAMES = new Set(["allowed_signers"]);
const msgOf = e => String(e?.message || e || "");
const timeoutMessage = id => t("{plugin} did not respond; your settings are safe and the other plugins can still update. Restart Obsidian to try again.", { plugin: id });
const errTag = e => String(e?.code || e?.name || "Error");
const changedMeanwhile = p => new Error(t("{path} changed during the save; Orbit kept the new version, so check it before trying again.", { path: p }));
const unsettled = () => Object.assign(new Error(t("this device cannot confirm yet who wrote it")), { code: "UNSETTLED" });
const KEY_FAILS = "Git cannot sign with the key {key} on this device, so changes that need a signature wait here and all others go out without one. Unlock the key, start the SSH agent or password manager that holds it, or correct Git's signing settings; the waiting changes then go out by themselves.";
const HEAD_BOUND = ["headState", "signers", "manifests"], HEAD_TRIES = 3;
const sha1 = s => createHash("sha1").update(s).digest("hex");
const spellingsOf = p => {
  const [top, ...rest] = String(p).split("/");
  return [...new Set([top, top.charAt(0).toUpperCase() + top.slice(1), top.toLowerCase()])].map(n => [n, ...rest].join("/"));
};
const pathsOf = list => (Array.isArray(list) ? list : []).map(e => (typeof e === "string" ? e : e?.path)).filter(p => typeof p === "string");
const emptyState = () => ({ schema: 1, base: {}, reported: {}, maintainers: null, appearance: null });

class ConfigSync {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, sync: null, syncError: null, role: "unknown", roleAssumed: false,
      heldFiles: new HeldFiles(this),
      gitignoreSeen: new Map(), failedPlugins: new Map(), login: null, sharedList: null, appearanceRestored: false, appearanceWrites: null,
      state: emptyState(), problems: new Map(), pending: new Map(), reloads: new Map(), captureTimers: new Map(), timers: new Set(),
      attempts: new SettingAttempts(MAX_ATTEMPTS), told: new Set(), selfWritten: new Map(), fileCache: new Map(), warned: new Set(),
      reloadingNow: false, reloadSettledAt: 0, reloadTimer: null, reloadsSince: 0, buffered: [],
      memo: trust.emptyMemo(), authorityList: null, authorityMemo: null, memoTimer: null, memoDirty: false,
      createdAt: Date.now(), beforeRevert: null, running: false, queue: Promise.resolve(), headTops: null,
      protectionCache: undefined, accessCache: undefined, accessFailed: null, rulesSeen: undefined, rulesTurn: 0, syncStale: false, retries: new Map(), unread: {},
      signersPin: null, signersView: null, trustEpoch: 0, buildsDue: false,
    });
    this.undoAttempts = new UndoAttempts(MAX_ATTEMPTS, this.problems);
  }

  async settleConfig(options) {
    const kept = await this.heldFiles.settleConfig(options);
    if (this.buildsDue && !this.held.blocked) void this.serial(async () => { await this.checkBuilds(); this.scheduleReloads(); }).catch(() => {});
    return kept;
  }
  lendHeld() { return this.heldFiles.lendHeld(); }
  countedVersion(p) { return this.heldFiles.countedVersion(p); }
  takeOwnUpdate() { return this.heldFiles.takeOwnUpdate(); }
  restoreTrusted(p, options) { return this.heldFiles.restoreTrusted(p, options); }
  putFile(p, bytes, expected) { return this.heldFiles.writeFile(p, bytes, expected); }
  putBlob(p, oid) { return this.heldFiles.putBlob(p, oid); }
  get held() {
    return (this._held ||= new HeldConfig({
      shared: (globalThis[ROLLED_BACK] ||= new Set()),
      read: (rel, parse) => this._engJson("openJson", rel, parse), write: (rel, val) => this._engJson("writeJson", rel, val),
      failed: (what, e) => {
        this.heldFiles.problem();
        this.warnOnce(`config.held-${what}-failed`, { file: `.git/${HELD_FILE}`, error: errTag(e) });
      },
      recovered: () => this.problems.delete("config-record"),
      lost: () => { this.memo.checked = ""; this.noteTrustMemo(); },
    }));
  }
  get terms() {
    return (this._terms ||= new MaintainerTerms({
      git: () => this.git, maintainers: () => this.trustedMaintainers(), changed: () => { if (!this.stopped) this.teamSettingsChanged(); },
      failed: e => this.warnOnce("trust.terms-unreadable", { error: errTag(e) }),
    }));
  }
  get log() { return this.plugin.log || null; }
  get rolledBack() { return this.held.shared; }
  get lastInput() { const at = Number(this.plugin?.lastInput); return Number.isFinite(at) ? at : 0; }
  get trustCache() { return (this.memo ||= trust.emptyMemo()).who; }
  set trustCache(m) { (this.memo ||= trust.emptyMemo()).who = m; }
  get textAtCache() { return (this.memo ||= trust.emptyMemo()).texts; }
  get configDir() { return this.app.vault.configDir || ".obsidian"; }
  get adapter() { return this.app.vault.adapter; }
  get selfId() { return this.plugin.manifest?.id || "orbit-sync"; }
  get stateFile() { return `${this.plugin.manifest?.dir || `${this.configDir}/plugins/${this.selfId}`}/${STATE_FILE}`; }
  get git() { const g = this.plugin.engine?.git; return g && typeof g.text === "function" && typeof g.run === "function" ? g : null; }
  get ready() { return this.running && this.role !== "unknown"; }
  get appearancePath() { return `${this.configDir}/appearance.json`; }
  get keepsAppearance() {
    return this.role === "member" && !!this.sync && !!this.plugin.local?.enabled
      && !this.plugin.local?.letObsidianGit && this.plugin.engine?.state?.state !== "unsupported";
  }

  _idApi() { return this.app.plugins?.plugins?.["orbit-identity"]?.api; }
  _log(lvl, ev, data, opts) { try { this.log?.[lvl]?.(ev, data, opts); } catch {} }
  _maint() { return this.maintainersLabel() || t("the maintainers"); }
  _scrubErr(e) { return scrubText(msgOf(e), [[this.adapter?.getBasePath?.(), "<vault>"]]).slice(0, 200); }
  _memoSet(map, key, val, head) { if (this.trustHeadOid === head) { map.set(key, val); this.noteTrustMemo(); } }
  _setProblem(key, text) { if (text) this.problems.set(key, text); else this.problems.delete(key); }
  _setPending(key, text) { if (text) this.pending.set(key, text); else this.pending.delete(key); }
  _notice(key, text, ms = 10000) { if (!this.told.has(key)) { this.told.add(key); new Notice(text, ms); } }
  warnOnce(ev, data) { if (!this.warned.has(ev)) { this.warned.add(ev); this._log("warn", ev, data); } }
  serial(task) {
    const run = this.queue.then(() => (this.running ? task() : undefined));
    this.queue = run.catch(e => console.error("Orbit Sync: team settings", e));
    return run;
  }
  later(fn, ms) { const id = window.setTimeout(() => { this.timers.delete(id); fn(); }, ms); this.timers.add(id); return id; }
  teamPath(file) { return `${resolveTop([...(this.headTops || []), ...rootNames(this.app)], "tools")}/${TEAM_CONFIG}/${file}`; }
  async refreshHeadTops() {
    if (!this.git) return;
    try { this.headTops = await this.git.fields(["ls-tree", "-z", "--name-only", "HEAD"], { ok: [0, 128] }); } catch {}
    this.noteTrustMemo();
  }
  async noteTops(paths) {
    const known = new Set(this.headTops || []);
    if (!this.headTops || (paths || []).some(p => { const top = String(p).split("/")[0]; return agentFolderOf(top) && !known.has(top); })) {
      await this.refreshHeadTops();
    }
  }
  async readCached(p) {
    let st = null;
    try { st = typeof this.adapter.stat === "function" ? await this.adapter.stat(p) : null; } catch {}
    const key = st ? `${st.mtime}:${st.size}` : "", hit = this.fileCache.get(p);
    if (key && hit?.key === key) return hit.value;
    const val = await readJson(this.adapter, p);
    if (key) this.fileCache.set(p, { key, value: val }); else this.fileCache.delete(p);
    return val;
  }
  async _writeBytes(p, buf) {
    await ensureParentDirs(this.adapter, p);
    if (typeof this.adapter.writeBinary === "function") await this.adapter.writeBinary(p, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    else await this.adapter.write(p, buf.toString("utf8"));
  }
  async _readBytes(p) {
    if (!await this.adapter.exists(p)) return null;
    return typeof this.adapter.readBinary === "function" ? Buffer.from(await this.adapter.readBinary(p)) : Buffer.from(await this.adapter.read(p), "utf8");
  }
  async _engJson(method, rel, val) {
    const eng = this.plugin.engine;
    if (typeof eng?.[method] !== "function") return method === "writeJson" ? false : null;
    await eng.locate?.();
    const res = await eng[method](rel, val);
    return method === "writeJson" ? true : res;
  }
  async _readyRole() {
    await this.ensureState();
    if (this.signersPin?.unreadable && !this._waits("pin")) await this.readPinAgain();
    const seen = `${this.git ? await revParseHead(this.git) : ""}:${trust.rosterDigest(this.members())}`;
    if (seen !== this.rulesSeen) {
      this.rulesSeen = seen;
      this.syncStale = true;
      this._forgetRules();
    }
    if (this.syncStale ? !this._waits("sync") : !this.sync && !this.syncError) this.syncStale = !this._tried("sync", await this.readSync() !== false);
    this.resolveRole();
  }
  _forgetRules() { this.rulesTurn = (this.rulesTurn || 0) + 1; }
  _waits(key) { return Date.now() < (this.retries?.get(key)?.at || 0); }
  _tried(key, ok) {
    const retries = (this.retries ||= new Map()), n = (retries.get(key)?.n || 0) + 1;
    if (ok) retries.delete(key); else retries.set(key, { n, at: Date.now() + READ_RETRY_MS[Math.min(n, READ_RETRY_MS.length) - 1] });
    return ok;
  }
  async _hookInfo() {
    const engine = this.plugin.engine;
    if (typeof engine?.configFile !== "function") return null;
    const nodePath = require("node:path"), fs = require("node:fs").promises;
    await engine.locate();
    const file = nodePath.join(nodePath.dirname(await engine.configFile()), "hooks", "pre-commit");
    const cur = await fs.readFile(file, "utf8").catch(() => null);
    return { file, cur, ours: cur !== null && cur.includes(HOOK_MARK), fs, nodePath };
  }

  async _needTops() { if (!this.headTops) await this.refreshHeadTops(); }
  _clearTrust() { this.trustContext = this.authorityMemo = null; }
  _newCtx() { return { signatures: new Map() }; }
  async start() {
    if (this.running) return;
    this.running = true;
    this.rawRef = this.app.vault.on("raw", p => this.onRaw(p));
    this.leafRef = this.app.workspace.on("active-leaf-change", () => {
      if (this.reloads.size && Date.now() - (this.reloadsSince || 0) >= RELOAD_LATE_MS) this.scheduleReloads(true);
    });
    await this.ensureState();
    await this._needTops();
    await this.serial(async () => {
      this.resolveRole();
      if (this.role === "unknown" && !this.identityActive()) await this.loginFromGit();
      await this.readSync();
      this.resolveRole();
      if (this.role === "unknown" && !this.identityActive()) await this.assumeMemberRole({ checkGit: false });
      if (this.ready) await this.begin();
    });
    if (this.role === "unknown" && this.identityActive()) this.waitForRole(Date.now());
  }
  identityActive() { return pluginActive(this.app, "orbit-identity"); }
  rosterKnown() {
    const api = this._idApi();
    if (typeof api?.membersReady === "function") { try { return api.membersReady() === true; } catch { return false; } }
    return !this.identityActive() || this.roster().length > 0 || Date.now() - this.createdAt >= 120000;
  }
  async assumeMemberRole({ checkGit = true } = {}) {
    if (this.role !== "unknown") return;
    if (checkGit) await this.loginFromGit();
    if (this.role === "unknown") {
      this.role = "member";
      this.roleAssumed = true;
      this.problems.set("role", t(
        "No account is known for this device (Orbit Identity gave none, and Git's e-mail is not a GitHub noreply address). The team settings apply; your changes to the team's files stay on this device, uncommitted.",
      ));
      this.teamSettingsChanged();
    }
  }
  async begin() {
    if (this.role === "maintainer" && this.state.appearance) this.state.appearance = null;
    await this.heldFiles.settleAtStart();
    const appChanged = await this.ensureAppearance();
    if (this.sync) await this.applyAll({ startup: true });
    if (appChanged) await this.applyApp();
    await this.flushBuffered();
    await this.checkBuilds();
    this.scheduleReloads();
    await this.saveState();
    await this.updateGitignore(true);
    this.startup();
  }
  stop() {
    this.running = false;
    this.stopped = true;
    if (this.buffered.length) (globalThis[HANDOFF] ||= []).push(...this.buffered.splice(0));
    if (this.rawRef) this.app.vault.offref(this.rawRef);
    if (this.leafRef) this.app.workspace.offref(this.leafRef);
    for (const id of [this.teamTimer, this.memoTimer, ...this.timers, ...this.captureTimers.values()]) window.clearTimeout(id);
    this.memoTimer = this.reloadTimer = null;
    this.timers.clear();
    this.captureTimers.clear();
    this.reloads.clear();
    this.reloadsSince = this.reloadSettledAt = 0;
    this.reloadingNow = false;
    this.pending.delete("reloads");
    this.startupAbort?.abort();
    if (this.memoDirty) void this.saveTrustMemo();
    this.memo = trust.emptyMemo();
    this._clearTrust();
    this.trustHeadOid = "";
    cancelRestoreLeaves(this.app);
  }

  trustedMaintainers() { return (this.authorityList || (Array.isArray(this.state.maintainers) ? this.state.maintainers : [])).map(l => String(l).toLowerCase()); }
  roster() { const m = this._idApi()?.getMembers?.(); return Array.isArray(m) ? m : []; }
  members() { const m = this.roster(); return m.length ? m : this.state.maintainerNames || []; }
  deviceTrusted() { return !!this.login && this.trustedMaintainers().includes(String(this.login).toLowerCase()); }
  tellSigning(failure) {
    const text = failure ? t(KEY_FAILS, { key: failure.key }) : "";
    this._setProblem("signing-key", text);
    if (text) this._notice(`signing-key:${failure.key}`, text, 15000);
  }
  signedOnly(p) { return Boolean(policy.classify(p, this.configDir)) || this.isTrustAuthorityPath(p, SIGNED_TEAM_FILES); }
  signersFile(p) { return this.deviceTrusted() && this.isTrustAuthorityPath(p, SIGNERS_NAMES); }
  async foreignSigners(p, ours, theirs) {
    const signers = this.signersFile(p) ? await this.deviceSigners() : null;
    return Boolean(signers?.active) && (signers.compromised || !await trust.allSigned(this.git, p, `${ours}..${theirs}`, signers, this.members()));
  }
  async signingRequired() {
    if (!this.git || !this.deviceTrusted()) return false;
    try {
      const s = await this.deviceSigners();
      if (!s || s.compromised) { this.signingUnknown = s ? "unreadable" : "no-answer"; return null; }
      this.signingUnknown = "";
      return Boolean(s.active);
    } catch (e) { this.signingUnknown = msgOf(e).slice(0, 200) || "Error"; return null; }
  }
  async deviceSigners() {
    const shared = await this.syncTrustHead(null), auth = await this.trustAuthority(shared);
    if (auth?.error) throw new Error(auth.cause || auth.error);
    const s = await trust.loadSigners(this.git, auth, this.members(), { ...this.trustOptions(), context: shared });
    await this.noteSigners(s);
    return s;
  }
  async readPinAgain() {
    await this.loadSignersPin();
    if (this._tried("pin", !this.signersPin?.unreadable)) this.dropTrustAuthority();
  }
  async loadSignersPin() {
    const before = this.signersPin;
    let read;
    try { read = await this._engJson("readJson", SIGNERS_PIN); } catch { read = { unreadable: true }; }
    if (this.signersPin !== before) return;
    if (!read || read.missing) { this.signersPin = null; return; }
    const v = read.value, pin = !read.unreadable && v?.schema === 1 ? trust.normalizePin(v) : null;
    const cleared = !pin && !read.unreadable && v?.schema === 1 && !v.commit && Array.isArray(v.fingerprints) && !v.fingerprints.length;
    this.signersPin = pin ? { ...pin, how: typeof v.how === "string" ? v.how : "", at: Number(v.at) || 0 } : cleared ? null : { unreadable: true };
    if (!pin && !cleared) this.warnOnce("trust.signers-pin-unreadable", { file: `.git/${SIGNERS_PIN}` });
  }
  async saveSignersPin(pin, how) {
    const rec = { schema: 1, root: pin.root || "", commit: pin.commit || "", fingerprints: [...(pin.fingerprints || [])], how, at: Date.now() };
    const norm = trust.normalizePin(rec);
    this.signersPin = norm ? { ...norm, how, at: rec.at } : null;
    try { await this._engJson("writeJson", SIGNERS_PIN, rec); }
    catch (e) { this.warnOnce("trust.signers-pin-write-failed", { error: errTag(e) }); }
    this._log("info", "sync.signers-pin", { how, root: rec.root.slice(0, 12), commit: rec.commit.slice(0, 12), fingerprints: rec.fingerprints }, { keep: true });
  }
  async noteSigners(signers) {
    if (!isObj(signers)) return;
    if (typeof signers.basis === "string" && signers.basis !== trust.pinKeyOf(trust.normalizePin(this.signersPin))) return;
    this.signersView = signers;
    const pin = signers.pin, prev = this.signersPin;
    if (signers.state === "pinned" && pin?.commit && !prev?.unreadable
      && (prev?.commit !== pin.commit || prev?.root !== pin.root || policy.stable(prev?.fingerprints || []) !== policy.stable(pin.fingerprints))) {
      const how = prev?.commit === pin.commit && prev?.root === pin.root ? prev.how || signers.how : prev?.commit ? "advanced" : signers.how;
      await this.saveSignersPin(pin, how);
    }
    const shown = (signers.candidates || []).map(i => i.fingerprints.join(", ")).filter(Boolean);
    const msgs = {
      ambiguous: t(
        "Several unrelated versions of the team's signers file are in the history and this device has pinned none, so it trusts no maintainer change until you confirm the key your maintainer announced in Orbit Sync's settings ({keys}).",
        { keys: shown.slice(0, 4).join("; ") },
      ),
      unmatched: t(
        "No version of the team's signers file lists the key pinned on this device ({keys}), so it trusts no maintainer change until you confirm one in Orbit Sync's settings.",
        { keys: (prev?.fingerprints || []).join(", ") },
      ),
      missing: t("The version of the team's signers file that this device trusts is not in the history, so it trusts no maintainer change until you confirm the key again in Orbit Sync's settings."),
    };
    this._setProblem("signers", msgs[signers.state] || "");
    const foreign = this.deviceTrusted() ? await this.foreignKeys(signers).catch(() => null) : [];
    if (foreign) this.tellForeignKeys(foreign, signers.path);
    const newest = signers.ignored?.at(-1);
    if (newest) {
      this.warnOnce(`trust.signers-ignored:${newest}`, {
        path: signers.path || this.teamPath("allowed_signers"), count: signers.ignored.length, newest: String(newest).slice(0, 12),
      });
    }
  }
  async foreignKeys({ active, state, path, fingerprints, candidates = [] }) {
    const head = this.currentHead(), listed = active && state === "pinned" && head ? trust.signerFingerprints(await this.textAt(head, path) || "") : [];
    return listed.filter(key => !fingerprints.includes(key)).map(key => ({ key, login: candidates.find(i => i.fingerprints.includes(key))?.login || "?" }));
  }
  tellForeignKeys(keys, path) {
    const text = keys.length && t(
      "{path} holds a key that does not count: {keys}, written by @{login} without a valid signature. Remove its line, or choose Trust this key in Orbit Sync's settings if you know the key. Until then your changes of this file stay on this device.",
      { path, keys: keys.map(i => i.key).join(", "), login: keys[0].login },
    );
    this._setProblem("signers-foreign", text);
    if (text) this._notice(`signers-foreign:${keys.map(i => i.key).join()}`, text);
  }
  async filterSigners(res) {
    const p = res.stage.find(i => this.signersFile(i));
    if (!p) return;
    let reason = "holds a key that does not count";
    try {
      const listed = trust.signerFingerprints((await this._readBytes(p))?.toString("utf8") || "");
      if (!(await this.foreignKeys(await this.deviceSigners())).some(i => listed.includes(i.key))) return;
    } catch (e) {
      reason = "its author could not be checked yet";
      this.warnOnce("trust.signers-unchecked", { error: errTag(e) });
    }
    res.stage = res.stage.filter(i => i !== p);
    res.held.push(p);
    (res.skipped ||= []).push({ path: p, reason });
  }
  async signersStatus() {
    await this.ensureState();
    let s = null, err = "";
    if (this.git) { try { s = await this.deviceSigners(); } catch (e) { err = msgOf(e).slice(0, 200) || "Error"; } }
    const p = this.signersPin;
    const pin = p?.unreadable ? { unreadable: true } : p ? { root: p.root, commit: p.commit, fingerprints: [...p.fingerprints], how: p.how || "", at: p.at || 0 } : null;
    return {
      state: s?.state || (err ? "unreadable" : "inactive"), active: Boolean(s?.active), path: s?.path || this.teamPath("allowed_signers"),
      fingerprints: [...(s?.fingerprints || [])], pin, candidates: (s?.candidates || []).map(i => ({ ...i, fingerprints: [...i.fingerprints] })),
      ignored: s?.ignored?.length || 0, ...(err ? { error: err } : {}),
    };
  }
  async pinSigners(input = {}) {
    const refuse = (msg, code) => Object.assign(new Error(msg), { code });
    if (!this.git) throw refuse(t("Orbit Sync has no Git repository on this device."), "NOT_READY");
    await this.ensureState();
    const raw = Array.isArray(input.fingerprints) ? input.fingerprints : String(input.fingerprint || "").split(/[\s,;]+/);
    const fingerprints = [...new Set(raw.map(trust.normalizeFingerprint).filter(Boolean))].sort(), named = String(input.commit || "").trim();
    if (!named && !fingerprints.length) {
      throw refuse(t("Give the fingerprint your maintainer announced (SHA256:…) or the commit of a version of the signers file."), "INVALID_ARGUMENT");
    }
    let pin = { root: "", commit: "", fingerprints };
    if (named) {
      if (!/^[0-9a-f]{7,40}$/i.test(named)) throw refuse(t("{commit} is no commit name.", { commit: named.slice(0, 60) }), "INVALID_ARGUMENT");
      let commit = "";
      try { commit = (await this.git.text(["rev-parse", "--verify", "--quiet", `${named}^{commit}`], { ok: [0, 1, 128] })).trim().toLowerCase(); } catch {}
      if (!OID_RE.test(commit)) throw refuse(t("{commit} is not in this vault's history.", { commit: named.slice(0, 60) }), "NOT_FOUND");
      const old = this.signersPin?.root || "";
      pin = { root: old && old !== commit && await isAncestor(this.git, old, commit) ? old : commit, commit, fingerprints };
    }
    const before = this.signersPin;
    await this.saveSignersPin(pin, named ? "confirmed" : "advance");
    this.dropTrustAuthority();
    const st = await this.signersStatus();
    if (named && st.state !== "pinned") {
      if (before && !before.unreadable) await this.saveSignersPin(before, before.how || "confirmed");
      else await this.clearSignersPin();
      this.dropTrustAuthority();
      throw refuse(t("{commit} is no version of the team's signers file.", { commit: named.slice(0, 60) }), "INVALID_ARGUMENT");
    }
    this.teamSettingsChanged();
    void this.serial(async () => { this.attempts.clear(); if (this.sync) await this.applyAll({ startup: false }); }).catch(() => {});
    return st;
  }
  async clearSignersPin() {
    this.signersPin = null;
    this.trustEpoch++;
    try { await this._engJson("writeJson", SIGNERS_PIN, { schema: 1, root: "", commit: "", fingerprints: [], how: "cleared", at: Date.now() }); } catch {}
  }
  async afterCommit(staged, detail = {}) {
    for (const p of pathsOf(staged)) this.heldFiles.clearTold(p);
    if (this.ready && pathsOf(staged).some(p => policy.samePath(p, policy.SYNC_FILE))) {
      void this.serial(async () => { await this.readSync(); this.resolveRole(); this.attempts.clear(); if (this.sync) await this.applyAll({ startup: false }); });
    }
    if (!detail?.signed || !this.git || !this.deviceTrusted() || !OID_RE.test(String(detail.after || ""))) return;
    const p = pathsOf(staged).find(i => this.isTrustAuthorityPath(i, SIGNERS_NAMES));
    if (!p) return;
    await this.ensureState();
    if (this.signersPin?.commit || this.signersPin?.unreadable) return;
    let text = "";
    try { text = (await gitShow(this.git, `${detail.after}:${p}`))?.toString("utf8") || ""; } catch {}
    const fps = trust.signerFingerprints(text);
    if (!fps.length || (this.signersPin?.fingerprints?.length && !this.signersPin.fingerprints.every(i => fps.includes(i)))) return;
    const sha = String(detail.after).toLowerCase();
    await this.saveSignersPin({ root: sha, commit: sha, fingerprints: fps }, "activation");
    this.dropTrustAuthority();
  }

  isTrustAuthorityPath(p, names = TRUST_AUTHORITY_NAMES) {
    if (typeof p !== "string" || !p) return false;
    if (names === TRUST_AUTHORITY_NAMES && policy.classify(p, this.configDir)?.file === "sync") return true;
    const m = /^tools\/obsidian\/([^/]+)$/i.exec(p.trim());
    return Boolean(m && names.has(m[1].toLowerCase()));
  }
  manifestFile(p) { return this.isTrustAuthorityPath(p, MANIFEST_NAMES); }
  evictTrust(paths) {
    const named = paths.filter(p => typeof p === "string" && p);
    if (!named.length) return false;
    let evicted = trust.evictPaths(this.memo, named);
    if (this.memo.manifests && named.some(p => this.manifestFile(p))) { this.memo.manifests = null; evicted = true; }
    if (named.some(p => this.isTrustAuthorityPath(p))) { trust.evictAuthority(this.memo); this.authorityMemo = null; this.trustEpoch++; evicted = true; }
    return evicted;
  }
  dropTrustAuthority() { this.trustEpoch++; this.syncStale = true; this.retries?.clear(); this._forgetRules(); trust.evictAuthority(this.memo); this.authorityMemo = this.trustContext = null; this.noteTrustMemo(); }
  invalidateTrust(paths) { this.trustContext = null; this.trustEpoch++; if (!Array.isArray(paths)) this.dropTrustAuthority(); else if (this.evictTrust(paths)) this.noteTrustMemo(); }
  isReloading() {
    return this.reloads.size > 0 || Boolean(this.reloadingNow) || restoringLeaves(this.app)
      || (this.reloadSettledAt > 0 && Date.now() - this.reloadSettledAt < RELOAD_QUIET_MS);
  }
  trustOptions() {
    return {
      pin: this.signersPin || null, configDir: this.configDir,
      signersPaths: [this.teamPath("allowed_signers")],
      manifestPaths: trust.MANIFEST_FILES.map(name => this.teamPath(name)),
    };
  }
  syncPaths() { return spellingsOf(this.teamPath("sync.json")); }
  currentHead() { return this.git ? trust.readHeadOidSync(this.git.cwd) : ""; }

  async syncTrustHead(caller = null) {
    if (!this.git) return null;
    await this.ensureState();
    const roster = trust.rosterDigest(this.members());
    if (roster !== this.memo.roster) {
      if (trust.evictRoster(this.memo)) this.noteTrustMemo();
      this.memo.roster = roster;
      this._clearTrust();
    }
    const now = this.currentHead(), headOid = now && now === this.trustHeadOid ? now : await this.followHead();
    if (this.trustContext?.headOid !== headOid) this.trustContext = { signatures: new Map(), headOid };
    if (caller && caller !== this.trustContext) {
      if (caller.headOid !== headOid) for (const k of HEAD_BOUND) delete caller[k];
      caller.headOid = headOid;
      for (const k of HEAD_BOUND) if (this.trustContext[k] !== undefined) caller[k] = this.trustContext[k];
    }
    return this.trustContext;
  }
  followHead() {
    return (this.following ||= (async () => {
      for (;;) {
        const headOid = await revParseHead(this.git);
        if (!headOid && this.trustHeadOid) this.resetTrustMemo("");
        if (!headOid || headOid === this.trustHeadOid) return headOid;
        await this.advanceTrust(headOid);
      }
    })().finally(() => { this.following = null; }));
  }
  async advanceTrust(headOid) {
    const from = this.trustHeadOid || this.memo.head;
    const attrs = new Set([".gitattributes", ...(this.memo.who?.keys() || []), ...(this.memo.facts?.keys() || []), ...(this.memo.tracked?.keys() || [])].filter(policy.isGitattributes));
    const prefixes = [...new Set([...trust.trustPrefixes(this.trustOptions()), ...attrs])].sort();
    const changed = from ? await trust.changedPaths(this.git, from, headOid, prefixes) : null;
    this.trustDelta = { from, head: headOid, changed };
    if (changed === null) this.resetTrustMemo(headOid);
    else if (changed.size) this.evictTrust([...changed]);
    this.memo.head = this.trustHeadOid = headOid;
    this._clearTrust();
    this.noteTrustMemo();
  }
  resetTrustMemo(headOid) {
    const { texts, disk, roster } = this.memo;
    this.memo = { ...trust.emptyMemo(), head: headOid, texts, disk, roster };
    this.trustHeadOid = headOid;
    this._clearTrust();
    this.noteTrustMemo();
  }
  async trustAuthority(ctx = null) {
    await this.ensureState();
    const shared = ctx || await this.syncTrustHead(null), head = shared?.headOid ?? this.trustHeadOid, roster = this.memo.roster, epoch = this.trustEpoch;
    if (this.authorityMemo?.head === head && this.authorityMemo.roster === roster) return this.authorityMemo.value;
    const chain = await trust.maintainerAuthority(this.git, {
      ...this.trustOptions(), context: shared, syncPaths: this.syncPaths(), members: this.members(), anchor: this.trustedMaintainers(), root: this.state.maintainerRoot,
      parseMaintainers: text => { const p = policy.parseSync(text); return p.error ? null : p.maintainers; },
    });
    if (chain.error) return chain;
    if (shared?.signers) await this.noteSigners(shared.signers);
    const doubtful = (chain.ambiguous || chain.unsettled) && (!chain.roster || this.rosterKnown()), isCut = (doubtful || chain.versions.length > 0) && await this.isShallow();
    if (doubtful) this.warnOnce("trust.genesis-ambiguous", { path: this.teamPath("sync.json") });
    if (epoch !== this.trustEpoch || head !== this.trustHeadOid) return chain;
    this.authorityMemo = { head, roster, value: chain };
    this._setProblem("maintainer-history", doubtful && this.historyProblem(isCut));
    if (chain.versions.length) this.adoptMaintainers(chain.maintainers, chain.versions[0].sha, isCut ? null : changesIn(chain.versions));
    else if (!chain.ambiguous && !chain.unsettled) void this.terms.follow(this.state.maintainerChanges ||= []);
    return chain;
  }
  async isShallow() { return this.git.text(["rev-parse", "--is-shallow-repository"], { ok: [0] }).then(text => text.trim() === "true", () => false); }
  historyProblem(isCut) {
    if (isCut) return t("This vault was cloned without its full history, so this device cannot verify who maintains the team. What the team protects stays here for now and is not lost. Run git fetch --unshallow in the vault's folder, then restart Obsidian.");
    return this.trustedMaintainers().length
      ? t("This device cannot verify the first maintainer list in this history. The previous list is unchanged; ask a maintainer to check the vault history.")
      : t("This device cannot tell from the vault's history who maintains the team. What the team protects and new top-level folders stay here for now and are not lost; your other notes sync. Ask a maintainer to check the vault's history.");
  }
  _isTold(error) { return error?.code === "UNSETTLED" && ["maintainer-history", "signers", "unsaved-protection", "unsaved-access"].some(key => this.problems.has(key)); }
  adoptMaintainers(list, root, changes) {
    const next = [...list], changed = this.authorityList !== null && policy.stable(this.authorityList) !== policy.stable(next);
    this.authorityList = next;
    if (policy.stable(this.memo.maintainers) !== policy.stable(next)) { this.memo.maintainers = next; this.noteTrustMemo(); }
    const names = this.members().filter(m => next.includes(String(m.id).toLowerCase())).map(({ id, label }) => ({ id, label })), st = this.state;
    if (policy.stable([st.maintainers, st.maintainerRoot, st.maintainerNames, st.maintainerChanges]) !== policy.stable([next, root, names, changes])) {
      Object.assign(st, { maintainers: next, maintainerRoot: root, maintainerNames: names, maintainerChanges: changes });
      void this.saveState();
    }
    void this.terms.follow(changes);
    if (changed) { this._forgetRules(); this.auditCache = undefined; this.memo.checked = ""; this.teamSettingsChanged(); }
  }

  async authorship(p, ctx = null, again = false) {
    if (!this.git) return { trusted: false, login: "", sha: null, noGit: true };
    const shared = await this.syncTrustHead(ctx), head = shared?.headOid ?? this.trustHeadOid;
    if (head === this.trustHeadOid && this.trustCache.has(p)) return this.trustCache.get(p);
    const epoch = this.trustEpoch, auth = await this.trustAuthority(shared);
    if (auth.error) throw new Error(auth.cause || "Git could not read the history of the team settings");
    const res = await trust.authorship(this.git, p, auth, this.members(), null, { ...this.trustOptions(), context: shared || ctx });
    if (epoch !== this.trustEpoch) {
      if (again) throw new Error(`The history of ${p} changed twice while it was read.`);
      return this.authorship(p, null, true);
    }
    if (!res.unsettled) this._memoSet(this.trustCache, p, res, head);
    return res;
  }
  async verifyObsidian(p, opts = {}) {
    if (!this.git) return { trusted: false, reason: "no-git", login: "", sha: null, untracked: false };
    for (let tries = 0; tries < HEAD_TRIES; tries++) {
      const res = await this.judgeObsidian(p, opts), now = this.currentHead();
      if (!now || !res.head || now === res.head) return res;
    }
    return { trusted: false, reason: "unreadable", login: "", sha: null, untracked: false };
  }
  async judgeObsidian(p, opts) {
    const unreadable = { trusted: false, reason: "unreadable", login: "", sha: null, untracked: false };
    try {
      const shared = await this.syncTrustHead(opts.context || null);
      const disk = opts.checkWorktree === false ? undefined : await this.worktreeDigest(p), who = await this.authorship(p, shared);
      if (who.unnamed && !this.rosterKnown()) return { ...unreadable, reason: "unnamed" };
      const asset = opts.checkManifest === false ? null : trust.assetOf(p, this.configDir);
      const mf = async () => trust.manifestFactsOf(await this.trustManifests(shared), asset);
      let head = null, manifest = null;
      if (who.untracked) manifest = asset ? await mf() : null;
      else if (who.trusted) { head = await this.headFactsFor(p, shared, disk || opts.hint); manifest = asset && !head.missing ? await mf() : null; }
      return { ...trust.judgeArtifact({ who, head, manifest }, disk, opts), head: shared?.headOid || "" };
    } catch { return unreadable; }
  }
  async headFactsFor(p, ctx, disk) {
    const at = ctx?.headOid ?? this.trustHeadOid, known = at === this.trustHeadOid ? this.memo.facts.get(p) : null;
    if (known?.head) return known.head;
    const head = await trust.headFacts(this.git, p, { context: ctx, diskHint: disk || null });
    this._memoSet(this.memo.facts, p, { head }, at);
    return head;
  }
  async worktreeDigest(p) {
    const link = await this.heldFiles.linkText(p);
    if (link !== null) return { ...trust.digestOf(Buffer.from(link, "utf8")), link: true };
    let st = null;
    if (typeof this.adapter.stat === "function") { try { st = await this.adapter.stat(p); } catch {} }
    const stamp = st && st.type !== "folder" && Number.isFinite(st.mtime) && Number.isFinite(st.size) ? `${st.size}:${st.mtime}` : "";
    const known = stamp ? this.memo.disk.get(p) : null;
    if (known?.stamp === stamp) return { blob: known.blob, sha256: known.sha256, ...(known.lf ? { lf: known.lf } : {}) };
    const bytes = await this._readBytes(p), digest = trust.digestOf(bytes);
    if (bytes?.includes("\r\n")) digest.lf = trust.gitBlobOid(lfBytes(bytes));
    if (digest && stamp) { this.memo.disk.set(p, { stamp, ...digest }); this.noteTrustMemo(); }
    else if (this.memo.disk.delete(p)) this.noteTrustMemo();
    return digest;
  }
  async trustManifests(ctx, again = false) {
    const head = ctx?.headOid ?? this.trustHeadOid;
    if (this.memo.manifests && head === this.trustHeadOid) return this.memo.manifests;
    const epoch = this.trustEpoch, auth = await this.trustAuthority(ctx);
    const unreadable = { byPlugin: new Map(), loaded: [], skipped: [], error: "unreadable", login: "" };
    if (auth.error) return unreadable;
    const res = await trust.loadManifests(this.git, auth, this.members(), { ...this.trustOptions(), context: ctx });
    if (epoch !== this.trustEpoch) return again ? unreadable : this.trustManifests(await this.syncTrustHead(null), true);
    if (!res.error && this.trustHeadOid === head) { this.memo.manifests = res; this.noteTrustMemo(); }
    for (const i of res.skipped || []) {
      this.warnOnce(`trust.manifest-skipped:${i.path}`, { path: i.path, reason: i.reason });
      this.problems.set(`manifest-${i.path}`, t("{path} has no version from the maintainers; Orbit Sync checks plugin files without it.", { path: i.path }));
    }
    return res;
  }
  async trackedUnder(dir, ctx) {
    const head = ctx?.headOid ?? this.trustHeadOid;
    if (head === this.trustHeadOid && this.memo.tracked.has(dir)) return new Set(this.memo.tracked.get(dir));
    const tr = await trust.listHeadPathsUnder(this.git, dir, ctx);
    this._memoSet(this.memo.tracked, dir, [...tr], head);
    return tr;
  }
  noteTrustMemo() {
    this.memoDirty = true;
    if (!this.memoTimer && typeof this.plugin.engine?.writeJson === "function") {
      this.memoTimer = window.setTimeout(() => { this.memoTimer = null; void this.saveTrustMemo(); }, trust.TRUST_MEMO_SAVE_DELAY_MS);
    }
  }
  trustScope() { return `${trust.TRUST_RULES_VERSION}:${this.configDir}`; }
  async saveTrustMemo() {
    if (!this.memoDirty || !this.memo.head || typeof this.plugin.engine?.writeJson !== "function") return false;
    this.memo.headTops = Array.isArray(this.headTops) ? [...this.headTops] : null;
    const val = trust.serializeMemo(this.memo, this.trustScope());
    this.memoDirty = false;
    try { return await this._engJson("writeJson", trust.TRUST_MEMO_FILE, val); }
    catch (e) { this.memoDirty = true; this.warnOnce("trust.memo-write-failed", { error: errTag(e) }); return false; }
  }
  async loadTrustMemo() {
    if (!this.git) return;
    let read = null;
    try { read = await this._engJson("readJson", trust.TRUST_MEMO_FILE); } catch {}
    const memo = trust.restoreMemo(read?.value, this.trustScope());
    if (!memo) return;
    for (const [k, v] of this.memo.texts) if (!memo.texts.has(k)) memo.texts.set(k, v);
    this.memo = memo;
    this.trustHeadOid = "";
    if (Array.isArray(memo.maintainers) && this.authorityList === null) this.authorityList = [...memo.maintainers];
    if (Array.isArray(memo.headTops) && !this.headTops && memo.head === trust.readHeadOidSync(this.git.cwd)) this.headTops = [...memo.headTops];
  }
  async readTeamFile(name) {
    if (name !== "projects.json" && name !== "registries.json") throw new TypeError("Unknown team file");
    for (let tries = 0; this.git && !this.stopped && tries < HEAD_TRIES; tries++) {
      const head = this.currentHead();
      if (!head) break;
      try {
        await this._readyRole();
        const p = this.teamPath(name);
        const local = this.syncError?.error === "missing" && (await this.authorship(this.teamPath("sync.json"))).untracked && !this.trustedMaintainers().length;
        const text = local ? (await this._readBytes(p))?.toString("utf8") ?? null : await this.trustedText(p);
        if (head !== this.currentHead() || head !== this.trustHeadOid) continue;
        if (this.stopped || (!local && !this.sync && !this.trustedMaintainers().length)) break;
        return text;
      } catch (error) {
        if (head !== this.currentHead()) continue;
        this.warnOnce(`trust.team-file-read:${name}`, { path: this.teamPath(name), error: errTag(error) });
        break;
      }
    }
    throw teamFileUnavailable();
  }
  async trustedText(p) {
    for (let tries = 0; this.git && tries < HEAD_TRIES; tries++) {
      const head = this.currentHead(), who = await this.authorship(p), own = this.deviceTrusted();
      if (who.unsettled) throw unsettled();
      if (!own && who.untracked) return null;
      if (!who.trusted) this.reportUntrusted(p, who);
      const text = own ? await this.heldFiles.ownText(p, { head, passes: who.trusted }) : undefined;
      if (text === undefined) return who.sha ? this.textAt(who.sha, p) : null;
      if (this.currentHead() === head) return text;
    }
    if (this.git) throw unsettled();
    return null;
  }
  async textAt(sha, p) {
    const cl = policy.classify(p, this.configDir), k = cl?.kind;
    const canMemo = typeof sha === "string" && OID_RE.test(sha)
      && (k === "config" || k === "theme" || k === "snippet" || (k === "managed" && cl.file !== "access" && cl.file !== "protection"));
    const ck = canMemo ? `${sha.toLowerCase()}\0${p}` : "";
    if (ck && this.textAtCache?.has(ck)) return this.textAtCache.get(ck);
    const val = await trust.textAtCommit(this.git, sha, p);
    if (ck) {
      if (this.textAtCache.size >= 512) this.textAtCache.delete(this.textAtCache.keys().next().value);
      this.textAtCache.set(ck, val);
      this.noteTrustMemo();
    }
    return val;
  }
  async trustedJson(p) { const text = await this.trustedText(p); if (!text) return null; try { return JSON.parse(text); } catch { return undefined; } }

  whyRefused(p, login, reason) {
    if (reason === trust.OTHER_MAINTAINERS) {
      return t("The list of maintainers in {path} does not match the people in charge ({maintainers}). One of them has to save the file with exactly these names; after that, the list can be changed again.", { path: p, maintainers: this._maint() });
    }
    return reason === trust.UNSIGNED
      ? t("A change to {path} in the name of @{login} was not applied: it has no valid signature of that maintainer. Make it again on a maintainer's device.", { path: p, login })
      : "";
  }
  whatContradicts(p, apart) {
    return apart ? ` ${t("Two changes by maintainers contradict each other in {path} ({settings}); one of them is in use. Save the file again if the other one should count.", { path: p, settings: apart.join(", ") || t("the whole file") })}` : "";
  }
  reportUntrusted(p, { login, reason, apart }, key = `untrusted-${p}`) {
    const why = this.whyRefused(p, login, reason)
      || t("A change to {path} by @{login} was not applied: only {maintainers} change the team settings.", { path: p, login: login || "?", maintainers: this._maint() });
    const text = why + this.whatContradicts(p, apart);
    this.problems.set(key, text);
    this._notice(`untrusted:${p}:${login}`, text);
  }

  async readSync() {
    await this.ensureState();
    await this._needTops();
    let p = this.teamPath("sync.json"), text = null, who = null;
    this.problems.delete("sync");
    const unread = e => {
      if (!this._isTold(e)) this.problems.set("sync", t("Could not read {path}: {error}", { path: p, error: msgOf(e) }));
      if (!this.sync) this.syncError = { error: "unreadable" };
      return false;
    };
    const readText = async f => {
      who = this.git ? await this.authorship(f) : null;
      return who && !who.untracked && !who.sha ? null : this.trustedText(f);
    };
    try {
      text = await readText(p);
      if (text == null && this.git) {
        await this.refreshHeadTops();
        const again = this.teamPath("sync.json");
        if (again !== p) { p = again; text = await readText(p); }
      }
      if (this.git && (this.authorityList === null || !this.state.maintainerChanges)) await this.trustAuthority();
    } catch (e) { return unread(e); }
    if (who?.trusted) this.problems.delete(`untrusted-${p}`);
    if (who?.trusted && who.reason) this.reportUntrusted(p, who, LIST_AT_ODDS);
    else this.problems.delete(LIST_AT_ODDS);
    if (text == null && who && !who.untracked && !who.sha) {
      const shallow = await this.isShallow();
      if (shallow) this.invalidateTrust([p]);
      if (who.unsettled) return unread(unsettled());
      if (!shallow) this.reportUntrusted(p, who);
      this.problems.set("sync", shallow
        ? t("This shallow clone lacks the history to verify {path}; your settings are unchanged. Run git fetch --unshallow and restart Obsidian.", { path: p })
        : t("{path} has no version from the maintainers; the team settings are not applied until a maintainer commits it.", { path: p }));
      if (!this.sync) this.syncError = { error: "untrusted" };
      return;
    }
    if (text == null) { this.sync = null; this.syncError = { error: "missing" }; this.syncMissingHead = this.currentHead(); return; }
    const parsed = policy.parseSync(text);
    if (parsed.error) {
      this.sync = null;
      this.syncError = parsed;
      if (parsed.error === "invalid") {
        this.problems.set("sync", t("{path} is invalid ({detail}); team settings are not applied until it is fixed.", { path: p, detail: parsed.detail }));
      }
      return;
    }
    if (policy.stable(this.sync) !== policy.stable(parsed)) this.teamSettingsChanged();
    this.sync = parsed;
    this.syncError = null;
  }

  resolveRole() {
    const api = this._idApi(), login = (typeof api?.getActor === "function" ? api.getActor() : null) || this.login;
    this.login = login || null;
    const before = this.role;
    if (login) {
      this.role = this.trustedMaintainers().includes(String(login).toLowerCase()) ? "maintainer" : "member";
      this.roleAssumed = false;
      this.problems.delete("role");
    } else if (this.role !== "member") this.role = "unknown";
    if (before !== this.role) this.teamSettingsChanged();
  }
  teamSettings(id) {
    const e = policy.policyOf(this.sync, id), managed = Boolean(this.sync) && e.policy !== "local";
    return {
      managed, editable: !managed || this.role === "maintainer", maintainers: this.trustedMaintainers(),
      local: [...(e.local || [])], policy: e.policy, ...(e.policy === "keys" ? { keys: [...(e.keys || [])] } : {}),
    };
  }
  teamSettingsChanged() {
    window.clearTimeout(this.teamTimer);
    this.teamTimer = window.setTimeout(() => { try { this.app.workspace.trigger("orbit-sync:team-settings"); } catch {} }, 50);
  }
  waitForRole(since) {
    this.later(() => {
      if (!this.running) return;
      this.resolveRole();
      if (this.role === "unknown" && this.identityActive() && Date.now() - since < ROLE_WAIT_MS) { this.waitForRole(since); return; }
      void this.serial(async () => { await this.assumeMemberRole(); await this.begin(); });
    }, ROLE_POLL_MS);
  }
  async loginFromGit() {
    if (!this.git) return;
    try {
      const m = NOREPLY.exec((await this.git.text(["config", "user.email"], { ok: [0, 1] })).trim());
      if (m) { this.login = m[1].toLowerCase(); this.resolveRole(); }
    } catch {}
  }
  wroteAsMaintainer(login, line) { return this.terms.wrote(login, line); }
  maintainersLabel() { return this.trustedMaintainers().map(l => `@${l}`).join(", "); }

  get ruleFiles() {
    return (this._ruleFiles ||= {
      protection: this._ruleFile("protection", parseProtection),
      access: this._ruleFile("access", text => this._parseAccess(text)),
    });
  }
  _ruleFile(name, parse) {
    const path = () => this.teamPath(`${name}.json`), copy = `orbit-sync/${name}-last.json`;
    return new RuleFile({
      parse,
      read: use => readRules(() => this.trustedText(path()), use),
      kept: async () => {
        const v = (await this._engJson("readJson", copy))?.value;
        return v?.schema === 1 && (v.text === null || typeof v.text === "string") ? { text: v.text } : null;
      },
      keep: async text => {
        if (this.deviceTrusted()) return false;
        const sha = await this.authorship(path()).then(who => who?.sha || "", () => "");
        return this._engJson("writeJson", copy, { schema: 1, sha, text, at: Date.now() });
      },
      older: async use => {
        if (!this.git) throw new Error("Orbit Sync has no Git repository on this device.");
        const shared = await this.syncTrustHead(null), auth = await this.trustAuthority(shared);
        if (auth.error) throw new Error(auth.cause || auth.error);
        return trust.newestUsable(this.git, path(), auth, this.members(), { ...this.trustOptions(), context: shared }, use);
      },
    });
  }
  async _rules(name, { patient = false } = {}) {
    await this._needTops();
    const slot = `${name}Cache`, path = this.teamPath(`${name}.json`), before = this[slot], own = this.deviceTrusted();
    const disk = own ? await Promise.resolve(this.adapter.stat(path)).then(st => (st ? `${st.mtime}:${st.size}` : "none"), () => "none") : "";
    const stamp = `${this.rulesTurn || 0}:${disk}`;
    if (before?.stamp === stamp) return before;
    if (patient && this._waits(name)) return this.unread[name];
    let who, unsaved = null;
    try { who = await this.authorship(path); unsaved = await this._unsavedText(path, who); } catch (error) { who = { error }; }
    const version = who.error || who.unsettled || (who.trusted && own) ? "" : `${who.sha || ""}:${who.trusted}:${unsaved === null ? "" : sha1(unsaved)}`;
    if (version && before?.version === version) return (this[slot] = { ...before, stamp });
    if (!who.error) this._tellUnsaved(name, path, unsaved);
    const failure = who.error || (unsaved === null ? null : unsettled());
    const read = await this.ruleFiles[name].load(failure ? use => readRules(() => { throw failure; }, use) : undefined), isUnread = read.state === "unusable" && read.text === null;
    const committed = isUnread && !read.value ? await this._committedRules(name, path, who, unsaved) : {};
    const answer = { ...read, ...committed, path, stamp, version, unread: isUnread && !committed.state };
    this[slot] = answer.unread ? undefined : answer;
    if (answer.unread) (this.unread ||= {})[name] = answer;
    if (patient) this._tried(name, !answer.unread || unsaved !== null);
    return answer;
  }

  async _unsavedText(path, who) {
    if (!this.git || who.sha || who.untracked || who.unsettled) return null;
    const { isLate, versions } = await this.trustAuthority();
    return isLate ? trust.textAtCommit(this.git, versions[0].sha, path) : null;
  }
  _tellUnsaved(name, path, text) {
    this._showProblem(`unsaved-${name}`, text === null ? "" : t("No maintainer has saved {path} yet, so it can only protect more, not less. What it holds back stays on this device and is not lost. One of the maintainers ({maintainers}) has to change something in the file, such as an empty line, and save it.", { path, maintainers: this._maint() }));
  }
  async _committedRules(name, path, who, unsaved) {
    if (unsaved === null && !(who.unsettled && (await this.trustAuthority()).unsettled)) return {};
    const read = await readRules(async () => unsaved ?? await trust.textAtCommit(this.git, "HEAD", path), name === "protection" ? unprovenProtection : text => this._parseAccess(text));
    return read.state === "unusable" ? { error: read.error } : { ...read, isUnproven: read.value !== null };
  }

  async protection() {
    await this._readyRole();
    if (this.role === "maintainer") { void this.syncHook(null); return null; }
    const read = await this.protectionFile(), rules = rulesFor(protectionInForce(read), this.login);
    if (read.state === "unusable") return { rules, hold: true, reason: "protection rules could not be read; held for safety" };
    if (read.isUnproven) return { rules, hold: true, reason: this.problems.has("unsaved-protection") ? "held until a maintainer has saved the protection rules" : "held until this device can verify who maintains the team" };
    this._followHook(rules);
    return rules ? { rules, hold: this.role !== "member" || this.roleAssumed } : null;
  }
  async privateFolder() {
    await this._readyRole();
    const { value, state, isUnproven } = await this.protectionFile();
    return isUnproven ? null : value ? value.privateFolder : state === "missing" ? "" : null;
  }
  async protectionFile() {
    const read = await this._rules("protection", { patient: true }), { path, value, error } = read;
    if (read === this.protectionShown) return read;
    this.protectionShown = read;
    let problem = "";
    if (read.unread) {
      this.warnOnce("protect.unreadable", { path, error: this._scrubErr(error) });
      if (this.role !== "maintainer" && !this._isTold(error)) problem = t("The protection rules ({path}) could not be read; changes to the agent folders wait until they can be read.", { path });
    } else if (read.state === "unusable") {
      this.warnOnce(`protect.${error.newer ? "newer" : "invalid"}`, { path, detail: msgOf(error), schema: error.newer });
      problem = t("The protection rules ({path}) are damaged or come from a newer version. Until a maintainer repairs the file, members' changes to protected files wait on their devices.", { path });
    } else {
      if (read.state === "missing") this.warnOnce("protect.missing", { path });
      this._followHook(rulesFor(value, this.login));
    }
    this._showProblem("protection", problem);
    return read;
  }
  _followHook(rules) { if (this.role === "member" && !this.roleAssumed) void this.syncHook(rules); }
  _showProblem(key, text) {
    if ((this.problems.get(key) || "") === text) return;
    this._setProblem(key, text);
    this.plugin.render?.();
  }

  _accessGuard(st, extra = null) {
    const actor = this.role === "member" && !this.roleAssumed && this.login ? String(this.login).toLowerCase() : "";
    return { rules: st.rules, admins: this.trustedMaintainers(), wroteAsAdmin: (login, line) => this.wroteAsMaintainer(login, line), actor, key: st.key, ...extra };
  }
  async _parseAccess(text) {
    const { enforce, rules } = parseEditRules(text, { privateFolder: (await this.privateFolder()) || "" });
    return { enforce, rules, key: sha1(text) };
  }
  async access() {
    await this._readyRole();
    const lines = this.terms.follow(this.state.maintainerChanges);
    if (this.role === "maintainer") {
      if ((await this.trustAuthority().catch(() => null))?.isLate) await this._rules("access");
      return null;
    }
    const st = await this.accessFile(), failed = this.accessFailed ? { readError: { ...this.accessFailed } } : null;
    if (failed?.readError.unknown) return { rules: null, unknown: true, ...failed };
    await lines;
    return !st?.enforce ? (failed ? { rules: null, ...failed } : null) : this._accessGuard(st, failed);
  }
  async accessAudit() {
    await this._readyRole();
    if (this.role === "unknown") return { pending: true };
    if (this.role !== "maintainer" || this.roleAssumed) return null;
    const p = this.teamPath("access.json");
    let who;
    try { who = await this.authorship(p); } catch { return { pending: true }; }
    if (who.unsettled) return { pending: true };
    if (who.untracked || !who.sha) return { enforce: false, admins: this.trustedMaintainers() };
    const st = await this.auditFile(who);
    if (st === READ_FAILED) return { pending: true };
    let auth = null, signers = null;
    try { auth = await this.trustAuthority(); } catch {}
    try { signers = await this.deviceSigners(); } catch {}
    const usable = Boolean(auth) && !auth.error && typeof auth.allows === "function";
    return {
      path: p, admins: this.trustedMaintainers(), authority: usable ? auth : null,
      signers: signers || { active: true, compromised: true, text: "", roots: [] },
      enforce: Boolean(st?.enforce), rules: st?.rules || null, key: st?.key || "",
    };
  }
  async auditFile(knownWho = null) {
    if (!this.git) return null;
    await this._needTops();
    const p = this.teamPath("access.json");
    let who = knownWho;
    if (!who) { try { who = await this.authorship(p); } catch { return READ_FAILED; } }
    if (who.untracked || !who.sha) return null;
    if (this.auditCache?.sha === who.sha) return this.auditCache.value;
    const read = await readRules(() => this.textAt(who.sha, p), text => this._parseAccess(text));
    if (read.state === "unusable" && read.text === null) return READ_FAILED;
    return (this.auditCache = { sha: who.sha, value: read.value }).value;
  }
  async memberRoot() {
    const turn = this.rulesTurn;
    if (this.memberRootCache?.turn === turn) return this.memberRootCache.value;
    let shared;
    try { shared = await this.trustedJson(this.teamPath("plugins/orbit-identity.json")); } catch { return this.memberRootCache?.value ?? ""; }
    return (this.memberRootCache = { turn, value: memberRootOf(isObj(shared) ? shared : null) }).value;
  }
  async accessFile() {
    const read = await this._rules("access"), { path, value, error } = read;
    let problem = "";
    if (read.unread) {
      this.warnOnce("access.unreadable", { path, error: this._scrubErr(error) });
      problem = this._isTold(error) ? "" : read.known
        ? t("The edit rules ({path}) could not be read; Orbit Sync keeps the rules it read last until they can be read.", { path })
        : t("The edit rules ({path}) could not be read, and this device does not know them yet. Your changes wait here and are not lost; they sync once the rules can be read.", { path });
    } else if (read.state === "unusable") {
      this.warnOnce("access.invalid-file", { path, reasons: (error.errors || [{ reason: "json" }]).map(i => i.reason).slice(0, 5) });
      problem = value
        ? t("The edit rules ({path}) are damaged or come from a newer version; until a maintainer repairs the file, Orbit Sync keeps the rules it read last.", { path })
        : t("The edit rules ({path}) are invalid; until they are fixed, Orbit Sync holds no change for them.", { path });
    }
    this.accessFailed = read.unread
      ? { error: error?.code === "TIMEOUT" ? "timeout" : String(error?.name || "Error"), path, at: this.accessFailed?.at || Date.now(), ...(read.known ? {} : { unknown: true }) }
      : null;
    this.accessSeen = Boolean(value?.enforce);
    this._setProblem("access", problem);
    const shown = JSON.stringify([problem, value?.key || ""]);
    if (shown !== this.accessShown) { this.accessShown = shown; this.plugin.render?.(); }
    return value;
  }
  async accessFallback() {
    await this.ensureState();
    this.resolveRole();
    if (this.role === "maintainer") return null;
    const last = await this.ruleFiles.access.lastKnown();
    return !last ? { rules: null, unknown: true } : last.value?.enforce ? this._accessGuard(last.value) : null;
  }
  accessStatus() { return { enforce: Boolean(this.accessSeen), problem: this.problems.get("access") || "" }; }

  async syncHook(rules) {
    const wanted = Boolean(rules?.gitHook) && this.role === "member";
    if (wanted && !this.rosterKnown()) return;
    const want = wanted ? hookScript(rules, this.trustedMaintainers(), this.members()) : "";
    if (this.hookKey === want || this.hookBusy || !this.git) return;
    this.hookBusy = true;
    try {
      const info = await this._hookInfo();
      if (!info) return;
      if ((await this.git.text(["config", "--get", "core.hooksPath"], { ok: [0, 1] })).trim()) {
        if (want) this.warnOnce("protect.hook-skipped", { reason: "core.hooksPath is set" });
        this.hookKey = want;
        return;
      }
      if (!want) { if (info.ours) await info.fs.unlink(info.file); this.hookKey = want; return; }
      if (info.cur !== null && !info.ours) { this.warnOnce("protect.hook-skipped", { reason: "another pre-commit hook exists" }); this.hookKey = want; return; }
      if (info.cur !== want) {
        await info.fs.mkdir(info.nodePath.dirname(info.file), { recursive: true });
        await info.fs.writeFile(info.file, want, { mode: 0o755 });
        await info.fs.chmod(info.file, 0o755).catch(() => {});
        this._log("info", "protect.hook-installed", { rules: rules.paths.length }, { keep: true });
      }
      this.hookKey = want;
    } catch (e) { this.warnOnce("protect.hook-failed", { error: this._scrubErr(e) }); }
    finally { this.hookBusy = false; }
  }
  async removeHook() {
    try {
      const info = await this._hookInfo();
      if (!info?.ours) return false;
      await info.fs.unlink(info.file);
      this.hookKey = undefined;
      return true;
    } catch { return false; }
  }

  async buildCandidate(p, blobs) {
    let data = await this._readBytes(p);
    if (data?.includes(13) && this.plugin.engine?.hashFiles) {
      const id = (await this.plugin.engine.hashFiles([p])).get(p);
      data = id && bytesForBlob(data, id);
      if (!data) throw new Error("The staged plugin file changed");
    }
    blobs.set(p, data ? trust.gitBlobOid(data) : "");
    return data;
  }
  async proposedManifests(paths, blobs, ctx) {
    if (!paths.length) return this.trustManifests(ctx);
    const byPlugin = new Map();
    for (const p of this.trustOptions().manifestPaths) {
      let text;
      if (paths.includes(p)) text = (await this.buildCandidate(p, blobs))?.toString("utf8");
      else {
        const who = await this.authorship(p, ctx);
        if (!who.sha) continue;
        text = await this.textAt(who.sha, p);
      }
      if (text == null) continue;
      const parsed = JSON.parse(text);
      if (!isObj(parsed)) throw new Error("Invalid team plugin manifest");
      trust.addManifest(byPlugin, p, null, parsed);
    }
    if (blobs.size !== paths.length) throw new Error("The manifest path changed");
    return { byPlugin };
  }
  async filterBuilds(res, enabled) {
    for (const key of this.problems.keys()) if (key.startsWith("publish-build:")) this.problems.delete(key);
    const { changedBuilds, checkBuilds } = require("./config-publish");
    const groups = changedBuilds(res, this.configDir, enabled), history = this.buildHistory;
    this.buildHistory = new Map();
    if (!groups.length) return;
    const paths = res.stage.filter(p => this.manifestFile(p)), listings = new Map();
    let plan;
    try {
      const ctx = await this.syncTrustHead(), head = this.trustHeadOid;
      if (!head || !this.deviceTrusted()) throw new Error("Cannot verify a maintainer build");
      const manifests = await this.proposedManifests(paths, listings, ctx);
      const checked = await checkBuilds(groups, manifests, {
        git: this.git, head, listings, history, next: this.buildHistory,
        read: (p, blobs) => this.buildCandidate(p, blobs),
        currentManifests: () => this.trustManifests(ctx),
        committed: p => this.headFactsFor(p, ctx),
        verify: p => this.verifyObsidian(p, { context: ctx, checkWorktree: false }),
      });
      if (this.currentHead() !== head || this.trustHeadOid !== head) throw new Error("The commit changed");
      plan = checked;
    } catch (e) { this.warnOnce("trust.build-check-failed", { error: errTag(e) }); }
    const blocked = plan?.blocked || new Set([...paths, ...groups.flatMap(g => g.paths)]);
    for (const { id } of plan?.held || groups) {
      this.problems.set(`publish-build:${id}`, plan
        ? t("{plugin} was updated on this device but does not match the team manifest; update the manifest before sharing the build.", { plugin: id })
        : t("Orbit Sync could not check {plugin} against the team manifest; the update stays on this device until it can.", { plugin: id }));
    }
    if (plan?.outdated.length) {
      res.checkedReverts = plan.outdated;
      for (const { blobs } of plan.outdated) res.revert.push(...blobs.keys());
    }
    res.stage = res.stage.filter(p => !blocked.has(p) && !res.revert.includes(p));
    res.held.push(...blocked);
    if (plan?.approvals.length) res.checkedGroups = plan.approvals;
    for (const path of blocked) (res.skipped ||= []).push({ path, reason: "plugin update waiting for the team manifest" });
  }

  async filterCommit(entries, opts = {}) {
    const list = Array.isArray(entries) ? entries : [];
    await this.ensureState();
    if (!this.sync && !(this.syncError?.error === "missing" && this.syncMissingHead && this.syncMissingHead === this.currentHead())) await this.readSync();
    this.resolveRole();
    if (this.held.blocked) return this.heldFiles.deferCommit(pathsOf(list));
    for (const key of this.problems.keys()) if (key.startsWith("held-")) this.problems.delete(key);
    const free = p => !this.held.shared.has(p);
    if (!this.sync && this.syncError?.error === "missing") return { stage: pathsOf(list).filter(free), revert: [], held: pathsOf(list).filter(p => !free(p)) };
    await this.noteTops(pathsOf(list));
    const read = await this.readCached(`${this.configDir}/community-plugins.json`);
    if (Array.isArray(read)) this.sharedList = read;
    const base = { configDir: this.configDir, enabled: new Set(this.sharedList || []), untracked: opts?.untracked || null, self: this.selfId, hold: this.held.shared };
    if (this.role === "unknown" || this.roleAssumed) {
      const res = policy.filterPaths(list, { ...base, maintainer: true }), shared = p => !!policy.classify(p, this.configDir);
      return { stage: res.stage.filter(p => !shared(p)), revert: [], held: [...res.held, ...res.stage.filter(shared)] };
    }
    const maintainer = this.sync ? this.role === "maintainer" : this.deviceTrusted();
    const res = policy.filterPaths(list, { ...base, maintainer });
    let kept;
    try {
      kept = await this.heldFiles.adoptUnrecorded(maintainer ? res.stage : res.revert.filter(p => this.heldFiles.buildOf(p)), list);
      if (!maintainer) kept.push(...await this.heldFiles.keepFromUndo(res.revert.filter(p => !kept.includes(p))));
      if (!this.held.known) await this.held.save();
      if (!this.held.pending.size) this.problems.delete("config-record");
    } catch (e) {
      this.warnOnce("config.commit-waits", { error: errTag(e) });
      return this.heldFiles.deferCommit(pathsOf(list));
    }
    if (kept.length) {
      for (const key of ["stage", "revert"]) res[key] = res[key].filter(p => !kept.includes(p));
      res.held.push(...kept);
      res.skipped = kept.map(p => this.heldFiles.shownHeld(p));
    }
    if (maintainer && this.ready) {
      const lists = [`${this.configDir}/community-plugins.json`, `${this.configDir}/appearance.json`];
      void this.serial(() => this.updateGitignore(list.some(e => lists.includes(typeof e === "string" ? e : e?.path))));
    }
    if (this.ready && (this.buffered.length || globalThis[HANDOFF]?.length)) void this.serial(() => this.flushBuffered());
    const signing = opts?.signing;
    const unsigned = maintainer && signing && !signing.usable ? res.stage.filter(p => (signing.required !== false && this.signedOnly(p)) || this.signersFile(p)) : [];
    if (unsigned.length) {
      res.stage = res.stage.filter(p => !unsigned.includes(p));
      res.held.push(...unsigned);
      this._setProblem("signing", signing.failing
        ? ""
        : signing.required === null
          ? t(
            "Orbit Sync could not tell whether the team requires signed maintainer commits ({error}), and Git on this device cannot sign, so changes to the team settings and plugins stay here until it can tell or sign.",
            { error: this.signingUnknown || "unknown" },
          )
          : signing.required
            ? t("The team requires signed maintainer commits and Git on this device has no SSH signing key, so changes to the team settings and plugins stay here until one is configured.")
            : t("The team's signers file is shared only in a signed commit and Git on this device has no SSH signing key, so it stays here until one is configured."));
    } else if (!signing || signing.usable || signing.required === false) this.problems.delete("signing");
    for (const p of res.held) {
      const entry = this.held.get(p);
      if (entry?.reason === "unverified") this.heldFiles.tellHeld(p, entry, { quiet: true });
      if (policy.classify(p, this.configDir)?.kind === "managed") {
        this.problems.set(`held-${p}`, t("{path} stays on this device: only {maintainers} change the team settings.", { path: p, maintainers: this._maint() }));
      }
    }
    if (maintainer) await this.filterBuilds(res, base.enabled.add(this.selfId));
    if (maintainer) await this.filterSigners(res);
    if (maintainer && res.stage.includes(this.appearancePath)) {
      await this.ensureState();
      if (this.state.appearance && await this.suspendAppearance({ clear: true })) res.stage = res.stage.filter(p => p !== this.appearancePath);
    }
    if (!maintainer && this.keepsAppearance && res.revert.includes(this.appearancePath) && await this.captureAppearance() === "kept") {
      res.revert = res.revert.filter(p => p !== this.appearancePath);
      res.held.push(this.appearancePath);
    }
    const heads = res.revert.length && this.git ? await this.heldFiles.headBlobs(res.revert) : new Map();
    const builds = new Map((res.checkedReverts || []).flatMap(({ id, blobs }) => [...blobs.keys()].map(p => [p, id])));
    this.beforeRevert = new Map();
    for (const p of res.revert) {
      const disk = await this.worktreeDigest(p), done = this.undoAttempts.plan(p, disk?.blob || "", heads.get(p) || "");
      if (!done) { res.held.push(p); continue; }
      const plugin = builds.get(p), text = !plugin && !disk?.link && p.endsWith(".json") ? await this.adapter.read(p).catch(() => null) : null;
      this.beforeRevert.set(p, { plugin, text, done });
    }
    res.revert = [...this.beforeRevert.keys()];
    return res;
  }

  async afterRevert(paths) {
    if (!Array.isArray(paths) || !paths.length) return;
    await this.ensureState();
    for (const p of paths) {
      const { plugin, text, done } = this.beforeRevert?.get(p) || {};
      this.beforeRevert?.delete(p);
      done?.();
      if (plugin) {
        this._notice(`restored-build:${plugin}`, t("Orbit Sync restored {plugin} to the build in the team manifest; to use an older build, update the manifest along with the files.", { plugin }), 8000);
      } else if (!this.told.has(p) && await this.userChange(p, text)) {
        this._notice(p, t("Team settings are managed by {maintainers}; your change to {file} was undone.", { maintainers: this._maint(), file: p.split("/").pop() }), 8000);
      }
    }
    this.invalidateTrust(paths);
    this._scheduleBatch(paths, true);
  }
  _scheduleBatch(paths, reverted) {
    if (this.running && this.role === "unknown") this.resolveRole();
    if (!this.running && this.stopped) { (globalThis[HANDOFF] ||= []).push({ paths, reverted }); return; }
    if (!this.ready) { this.buffered.push({ paths, reverted }); return; }
    void this.serial(async () => {
      await this.flushBuffered();
      let list = paths;
      if (!reverted && (paths.includes(this.appearancePath) || this.appearanceRestored)) {
        this.appearanceRestored = false;
        if (await this.ensureAppearance() && !list.includes(this.appearancePath)) list = [...list, this.appearancePath];
      }
      await this.applyPaths(list, { reverted });
    }).catch(e => { this.plugin.lastError = msgOf(e); this.plugin.render?.(); });
  }
  async userChange(p, text) {
    if (text == null) return !p.endsWith(".json");
    let mine, shared;
    try { mine = JSON.parse(text); shared = JSON.parse(await this.adapter.read(p)); } catch { return true; }
    if (ALWAYS_TOLD.has(p.split("/").pop()) || !isObj(shared) || !isObj(mine)) return !policy.same(mine, shared);
    return Object.keys(shared).some(k => !policy.same(mine[k], shared[k]));
  }

  noteChecked(head) {
    if (!head || this.held.unsaved || head !== this.currentHead()) return;
    this.memo.checked = head;
    this.problems.delete("team-check");
    this.noteTrustMemo();
  }
  async checkTeamFiles() {
    const now = this.currentHead();
    if (!this.git || (now && (this.memo.checked === now || (this.syncError?.error === "missing" && this.syncMissingHead === now)))) return;
    try {
      const context = await this.syncTrustHead(), head = context?.headOid, before = this.memo.checked;
      if (!head || before === head) return;
      const delta = this.trustDelta;
      const changed = before && delta?.from === before && delta.head === head ? delta.changed : null;
      if (!this.sync || !changed || [...changed].some(p => policy.samePath(p, policy.SYNC_FILE))) await this.readSync();
      if (this.syncError?.error === "missing") return;
      const files = changed || await trust.configHistory(this.git, context, this.trustOptions());
      await this.held.refresh();
      const own = this.heldFiles.ownDevice(), paths = [...files].filter(p => this.heldFiles.keepsInForce(p, own) && !this.held.has(p) && !this.held.pending.has(p)), clean = [];
      if (paths.length) {
        const authority = await this.trustAuthority(context);
        if (authority.error || authority.ambiguous || !authority.maintainers.length || (authority.roster && !this.rosterKnown())) return;
        const heads = await this.heldFiles.headBlobs(paths);
        for (const p of paths) if ((await this.heldFiles.diskState(p, heads.get(p))).atHead) clean.push(p);
      }
      if (this.currentHead() !== head) return;
      if (clean.length) await this.heldFiles.checkPulled(clean, before, await this.plugin.engine.hadHere?.());
      this.noteChecked(head);
    } catch (e) {
      this.problems.set("team-check", t("Could not check who changed {path}: {error}", { path: this.configDir, error: this._scrubErr(e) }));
      this.warnOnce("config.team-check-failed", { error: errTag(e) });
    }
  }
  async verifyPulledObsidian(paths, before = "", here = new Map()) {
    if (!Array.isArray(paths) || !paths.length) return [];
    await this.ensureState();
    this.invalidateTrust(paths);
    const head = this.currentHead(), inForce = list => { const own = this.heldFiles.ownDevice(); return [...list].filter(p => this.heldFiles.keepsInForce(p, own)); };
    let kept = [];
    if (this.git && inForce(paths).length) {
      if ((!this.sync && !this.syncError) || paths.some(p => policy.classify(p, this.configDir)?.file === "sync")) await this.readSync();
      if (this.syncError?.error !== "missing") kept = await this.heldFiles.checkPulled(inForce(paths), before, here);
    }
    const covered = new Set(paths), delta = this.trustDelta;
    if (before && before === this.memo.checked && delta?.from === before && delta.head === head && delta.changed
      && this.syncError?.error !== "missing" && inForce(delta.changed).every(p => covered.has(p))) this.noteChecked(head);
    this.verifiedPull = { head, paths: covered };
    return kept;
  }
  pullVerified(paths) { const last = this.verifiedPull; return Boolean(last) && last.head === this.currentHead() && paths.every(p => last.paths.has(p)); }

  async verifyPluginBuild(id, ctx = null) {
    if (!this.git) return { ok: false, reason: "no-git", login: "", unverifiable: true };
    await this.ensureState();
    if (this.held.blocked || this.heldFiles.buildFiles(id).some(p => this.held.pending.has(p))) return { ok: false, reason: "unreadable", login: "", unverifiable: true };
    if (!this.sync && !this.syncError) await this.readSync();
    try {
      const shared = await this.syncTrustHead(ctx), context = shared || ctx || { signatures: new Map() }, dir = this.pluginDir(id);
      const manifests = await this.trustManifests(context);
      if (manifests.error) return { ok: false, reason: manifests.error, login: manifests.login || "", unverifiable: true };
      const names = new Set(policy.PLUGIN_BUILD);
      for (const r of manifests.byPlugin.get(id) || []) for (const n of Object.keys(r.assets || {})) names.add(n);
      const tracked = await this.trackedUnder(dir, context);
      let ok = true, failReason = "", failLogin = "", seenAny = false;
      for (const name of names) {
        const fp = `${dir}/${name}`, inHead = tracked.has(fp), kept = this.held.get(fp);
        if (!kept && !inHead && !await this.adapter.exists(fp)) continue;
        seenAny = true;
        if (kept && this.heldFiles.refusedBuild(fp, kept) && await this.adapter.exists(fp)) return { ok: false, reason: kept.reason, login: "" };
        if (kept?.reason === "unverified") return { ok: false, reason: "unreadable", login: "", unverifiable: true };
        const res = kept
          ? { trusted: this.heldFiles.usable(kept), reason: kept.reason, login: "" }
          : await this.verifyObsidian(fp, { context, checkWorktree: !this.deviceTrusted() });
        if (UNVERIFIABLE_REASONS.has(res.reason)) return { ok: false, reason: res.reason, login: "", unverifiable: true };
        if (res.trusted || res.deleted || (res.untracked && !inHead && !manifests.byPlugin.has(id))) { if (!kept) this.heldFiles.clearTold(fp); continue; }
        if (!kept && await this.restoreTrusted(fp, { context })) continue;
        ok = false;
        if (!failReason) { failReason = res.reason; failLogin = res.login; }
      }
      return !seenAny ? { ok: true, missing: true } : ok ? { ok: true } : { ok: false, reason: failReason, login: failLogin };
    } catch (e) {
      this.warnOnce(`trust.build-unverified:${id}`, { plugin: id, error: String(e?.name || "Error") });
      return { ok: false, reason: "unreadable", login: "", unverifiable: true };
    }
  }

  async afterIntegrate(changed, before = "") {
    const paths = Array.isArray(changed) ? changed : Array.isArray(changed?.changed) ? changed.changed : [];
    if (!paths.length) return;
    await this.ensureState();
    const verified = this.pullVerified(paths);
    this.verifiedPull = null;
    if (!verified) this.invalidateTrust(paths);
    await this.noteTops(paths);
    if (!verified) await this.verifyPulledObsidian(paths, before);
    if (this.git) await this.heldFiles.settleHeld({ pulled: true }).catch(e => this.warnOnce("config.held-unsettled", { error: errTag(e) }));
    this._scheduleBatch(paths, false);
  }

  async headAppearance() {
    if (!this.git) return null;
    try {
      const raw = await this.teamAppearance(), val = raw == null ? null : JSON.parse(raw);
      return isObj(val) ? val : null;
    } catch { return null; }
  }
  async teamAppearance() {
    const kept = this.held.get(this.appearancePath), oid = this.currentHead();
    if (kept && !kept.found) return kept.disk ? (await this.heldFiles.blobBytes(kept.disk)).toString("utf8") : null;
    return oid ? this.textAt(oid, this.appearancePath) : this.git.text(["show", `HEAD:${this.appearancePath}`], { ok: [0] });
  }
  async captureAppearance() {
    await this.ensureState();
    if (this.appearanceResetting) return "kept";
    const team = await this.headAppearance();
    if (!team) return false;
    let mine;
    try { mine = JSON.parse(await this.adapter.read(this.appearancePath)); } catch { return false; }
    if (!isObj(mine)) return false;
    const next = policy.appearanceOverrides(mine, team);
    if (policy.stable(next) !== policy.stable(this.state.appearance)) {
      this.state.appearance = next;
      await this.saveState();
      this.teamSettingsChanged();
      this.plugin.render?.();
    }
    if (next && !this.state.reported["appearance-kept"]) {
      this.state.reported["appearance-kept"] = Date.now();
      await this.saveState();
      new Notice(t("Your appearance change stays on this device; the team's appearance still applies to everything else. Orbit Sync settings can reset it."), 10000);
    }
    return next ? "kept" : "none";
  }
  async keepsLocal(p) {
    await this.ensureState();
    const kept = this.held.get(p);
    if (kept && (await this.heldFiles.diskState(p, kept.head).catch(() => null))?.disk === kept.disk) return true;
    if (p !== this.appearancePath || !this.keepsAppearance || !this.git || !await this.captureAppearance()) return false;
    this.appearanceRestored = true;
    return true;
  }
  async ensureAppearance() {
    const ov = this.keepsAppearance ? policy.normalizeAppearance(this.state.appearance) : null;
    if (!ov) return false;
    const team = await this.headAppearance();
    if (!team) return false;
    const next = policy.applyAppearance(team, ov), disk = await readJson(this.adapter, this.appearancePath);
    if (disk !== undefined && disk !== null && policy.same(disk, next)) { this.problems.delete("appearance-loop"); return false; }
    const key = policy.stable(team);
    if (this.appearanceWrites?.team !== key) this.appearanceWrites = { team: key, count: 0 };
    if (++this.appearanceWrites.count > MAX_ATTEMPTS) {
      this.problems.set("appearance-loop", t("{path} keeps changing on this device; Orbit Sync stopped writing your appearance changes until the team's appearance changes.", { path: this.appearancePath }));
      return false;
    }
    try { await this.writeJson(this.appearancePath, next); return true; }
    catch (e) { this.problems.set("appearance-write", t("Could not update {path}: {error}", { path: this.appearancePath, error: msgOf(e) })); return false; }
  }
  async _writeHeadAppearance(recordProblem) {
    if (!this.git) return false;
    try {
      const team = await this.teamAppearance();
      if (team == null) throw new Error(`git show HEAD:${this.appearancePath} failed`);
      const disk = recordProblem ? null : await this.adapter.read(this.appearancePath).catch(() => null);
      if (disk === team) return false;
      await this.putText(this.appearancePath, team);
      return true;
    } catch (e) {
      if (recordProblem) this.problems.set("appearance-write", t("Could not put back {path}: {error}", { path: this.appearancePath, error: msgOf(e) }));
      return null;
    }
  }
  async suspendAppearance({ clear = false } = {}) {
    await this.ensureState();
    if (!this.state.appearance || !this.git) return false;
    const wrote = await this._writeHeadAppearance(false);
    if (wrote === null) return false;
    if (clear) { this.state.appearance = this.appearanceWrites = null; await this.saveState(); }
    if (wrote && this.running) void this.serial(() => this.applyApp());
    return wrote;
  }
  async resetAppearance() {
    this.appearanceResetting = true;
    try {
      this.state.appearance = this.appearanceWrites = null;
      this.problems.delete("appearance-loop");
      this.problems.delete("appearance-write");
      await this.saveState();
      await this._writeHeadAppearance(true);
      await this.applyApp();
      this.teamSettingsChanged();
    } finally { this.appearanceResetting = false; }
  }
  appearanceSummary() {
    const v = policy.normalizeAppearance(this.state.appearance);
    if (!v) return t("This device follows the team's appearance.");
    const parts = [];
    if (v.added.length) parts.push(t("snippets turned on: {names}", { names: v.added.join(", ") }));
    if (v.removed.length) parts.push(t("snippets turned off: {names}", { names: v.removed.join(", ") }));
    const keys = [...Object.keys(v.set), ...v.unset];
    if (keys.length) parts.push(t("own values for: {keys}", { keys: keys.join(", ") }));
    return t("This device keeps its own appearance changes ({changes}); the team's appearance applies to everything else.", { changes: parts.join("; ") });
  }

  async flushBuffered() {
    const handed = globalThis[HANDOFF] || [];
    delete globalThis[HANDOFF];
    const items = [...handed, ...this.buffered.splice(0)];
    if (!items.length) return;
    await this.applyPaths([...new Set(items.flatMap(i => i.paths))], { reverted: false });
  }
  async applyPaths(paths, opts) {
    const relevant = Array.isArray(paths) ? paths.filter(p => policy.classify(p, this.configDir)).length : 0;
    if (!relevant) return;
    const span = this.log?.span?.("sync.config-apply", { paths: relevant });
    try { return await this.applyPathsTimed(paths, opts); } finally { span?.end?.(); }
  }
  async applyPathsTimed(paths, { reverted }) {
    let items = paths.map(p => ({ path: p, kind: policy.classify(p, this.configDir) })).filter(i => i.kind);
    if (!items.length) return;
    const ctx = this._newCtx();
    if (this.git) {
      const kept = [];
      for (const item of items) {
        if (this.held.blocked || this.held.pending.has(item.path)) continue;
        const held = this.held.get(item.path);
        if (held || (item.kind.kind === "config" && item.kind.name === "types.json")) {
          if (!held || (item.kind.kind === "build" ? held.reason === "waiting" : !held.found)) kept.push(item);
          continue;
        }
        let who;
        try {
          who = item.kind.kind === "managed"
            ? await this.authorship(item.path, ctx)
            : await this.verifyObsidian(item.path, {
              context: ctx,
              allowWorktreeOverride: (this.keepsAppearance && item.path === this.appearancePath) || (this.deviceTrusted() && item.kind.kind !== "build"),
            });
        } catch (e) { this.problems.set(`author-${item.path}`, t("Could not check who changed {path}: {error}", { path: item.path, error: msgOf(e) })); continue; }
        this.problems.delete(`author-${item.path}`);
        if (who.trusted || who.deleted) { this.heldFiles.clearTold(item.path); kept.push(item); continue; }
        if (item.kind.kind === "managed") {
          if (!this.deviceTrusted() || await this.restoreTrusted(item.path, { context: ctx })) kept.push(item);
        } else if (!who.untracked || OFF_LIST.has(who.reason)) {
          if (await this.restoreTrusted(item.path, { context: ctx }) && !(item.kind.kind === "build" && this.held.has(item.path))) kept.push(item);
        } else kept.push(item);
      }
      items = kept;
    }
    const has = fn => items.some(i => fn(i.kind));
    if (has(k => k.kind === "managed" && k.file === "sync")) {
      await this.readSync();
      this.resolveRole();
      this.attempts.clear();
      if (this.sync) await this.applyAll({ startup: false });
    }
    if (has(k => k.kind === "managed" && k.file === "layout")) this.plugin.layoutSync?.teamChanged?.();
    const fresh = new Set();
    if (this.sync) {
      const names = new Set(items.filter(i => i.kind.kind === "config").map(i => i.kind.name));
      if (names.has("community-plugins.json")) for (const id of await this.applyCommunity()) fresh.add(id);
      if (names.has("core-plugins.json")) await this.applyCore();
      if (names.has("app.json") || names.has("appearance.json")) await this.applyApp();
      for (const id of new Set(items.filter(i => i.kind.kind === "managed" && i.kind.file === "plugin").map(i => i.kind.id))) {
        await this.applySettings(id, { reverted });
      }
    }
    for (const id of new Set(items.filter(i => i.kind.kind === "build").map(i => i.kind.id))) {
      if (!fresh.has(id)) for (const l of await this.onBuildChanged(id)) fresh.add(l);
    }
    this.scheduleReloads();
    await this.saveState();
  }
  async applyAll({ startup }) {
    await this.applyCommunity();
    await this.applyCore();
    if (!startup) await this.applyApp();
    for (const id of Object.keys(this.sync.plugins)) await this.applySettings(id, { reverted: false });
    this.scheduleReloads();
    await this.saveState();
  }
  async checkBuilds() {
    const plugins = this.app.plugins;
    this.buildsDue = Boolean(this.held.blocked);
    if (this.buildsDue || typeof plugins?.loadManifests !== "function") return;
    try { await plugins.loadManifests(); } catch { return; }
    await this.heldFiles.forgetGone().catch(e => this.warnOnce("config.held-unsettled", { error: errTag(e) }));
    const started = Math.floor(globalThis.performance?.timeOrigin || 0), ctx = this._newCtx();
    for (const [id, inst] of Object.entries(plugins.plugins || {})) {
      let changed = Boolean(plugins.manifests?.[id]?.version && inst?.manifest?.version && plugins.manifests[id].version !== inst.manifest.version);
      if (!changed && id !== this.selfId && started && typeof this.adapter.stat === "function") {
        const since = loadedAt().get(id) || started;
        try { const st = await this.adapter.stat(`${this.pluginDir(id)}/main.js`); changed = Boolean(st && st.mtime > since + 2000); } catch {}
      }
      if (!changed && this.heldFiles.startedHere(id)) continue;
      if ((await this.verifyPluginBuild(id, ctx)).ok) this.reloads.set(id, { settings: this.reloads.get(id)?.settings || false });
    }
  }
  async _verifyConfig(p, key, ctx, allowWt, read = false) {
    try {
      if (this.git && !this.held.has(p)) {
        const c = await this.verifyObsidian(p, { context: ctx, allowWorktreeOverride: allowWt });
        if (c.trusted || c.deleted || c.untracked) this.heldFiles.clearTold(p);
        else await this.restoreTrusted(p, { context: ctx });
      }
      const val = read ? await this.trustedJson(p) : true;
      this.problems.delete(key);
      return { ok: true, val };
    } catch (e) {
      this.problems.set(key, t("Could not check who changed {path}: {error}", { path: p, error: msgOf(e) }));
      return { ok: false, val: null };
    }
  }
  async applyCommunity() {
    const ctx = this._newCtx();
    const { ok, val: list } = await this._verifyConfig(`${this.configDir}/community-plugins.json`, "plugins-unverified", ctx, this.deviceTrusted(), true);
    if (!ok || !Array.isArray(list)) return [];
    const wanted = list.filter(id => typeof id === "string");
    this.sharedList = wanted;
    const verify = async () => {
      const verified = new Set();
      for (const id of wanted) if ((await this.verifyPluginBuild(id, ctx)).ok) verified.add(id);
      return verified;
    };
    const res = await applyCommunityPlugins(this.app, wanted, {
      apiVersion: this.apiVersion(), self: this.selfId, failed: this.failedPlugins, verify, signal: this.plugin.unloading?.signal,
      capture: id => this.heldFiles.attempt(id),
    });
    for (const id of res.enabled) { loadedAt().set(id, Date.now()); this.problems.delete(`reload-${id}`); }
    for (const id of res.rolledBack) this._notice(`rolled-back:${id}`, t("{plugin} could not load its update; its previous build runs until the next update arrives.", { plugin: id }));
    const old = res.skipped.filter(i => i.reason === "version");
    if (old.length) {
      const text = old.map(i => t("Update Obsidian to {version} to use {plugin}.", { version: i.version, plugin: i.name })).join(" ");
      this.problems.set("plugins-version", text);
      const k = old.map(i => `${i.id}@${i.version}`).join(",");
      if (!this.state.reported[k]) { this.state.reported[k] = Date.now(); new Notice(text, 10000); }
    } else this.problems.delete("plugins-version");
    const idsOf = r => res.skipped.filter(i => i.reason === r).map(i => i.id).join(", ");
    this._setPending("plugins-missing", idsOf("missing") && t("Waiting for the files of {plugins}; they turn on when they arrive.", { plugins: idsOf("missing") }));
    this._setProblem("plugins-unverified", idsOf("unverified") && t("{plugins} could not be verified and stay off on this device until they can.", { plugins: idsOf("unverified") }));
    const failed = res.failed.filter(i => i.error !== "timeout");
    this._setProblem("plugins-failed", failed.length && t("Could not turn on {plugins}.", { plugins: failed.map(i => i.id).join(", ") }));
    for (const item of res.failed) if (item.error === "timeout") this.pluginTimeout(item.id, item.pending);
    if (res.enabled.includes(GIT_PLUGIN)) await this.retakeObsidianGit();
    return res.enabled;
  }
  async applyCore() {
    const { ok, val } = await this._verifyConfig(`${this.configDir}/core-plugins.json`, "core-unverified", this._newCtx(), this.deviceTrusted(), true);
    if (ok && val) await applyCorePlugins(this.app, val);
  }
  async applyApp() {
    const ctx = this._newCtx();
    for (const name of ["app.json", "appearance.json"]) {
      const allowWt = this.deviceTrusted() || (this.keepsAppearance && name === "appearance.json");
      if (!(await this._verifyConfig(`${this.configDir}/${name}`, `app-unverified-${name}`, ctx, allowWt)).ok) return;
    }
    this._setPending("app", (await applyAppConfig(this.app)).includes("config") ? "" : t("Restart Obsidian to apply the shared app and appearance settings."));
  }
  apiVersion() { try { return require("obsidian").apiVersion || null; } catch { return null; } }
  async isInstalled(id) { return Boolean(this.app.plugins?.manifests?.[id]) || this.adapter.exists(`${this.pluginDir(id)}/manifest.json`); }
  pluginDir(id) { return this.app.plugins?.manifests?.[id]?.dir || `${this.configDir}/plugins/${id}`; }

  async settingsFor(id) {
    const entry = policy.policyOf(this.sync, id), sharedPath = this.teamPath(`plugins/${id}.json`), localPath = `${this.pluginDir(id)}/data.json`;
    let shared;
    try { shared = await this.trustedJson(sharedPath); } catch (e) { return { error: t("Could not check who changed {path}: {error}", { path: sharedPath, error: msgOf(e) }) }; }
    const local = await readJson(this.adapter, localPath);
    if (shared === undefined) return { error: t("{path} is not valid JSON; the shared settings of {plugin} are not applied.", { path: sharedPath, plugin: id }) };
    if (local === undefined) return { error: t("This device's settings file of {plugin} is not valid JSON; it was left as it is.", { plugin: id }) };
    if (shared !== null && !isObj(shared)) return { error: t("{path} must contain a settings object; Orbit Sync left both files unchanged.", { path: sharedPath }) };
    if (local !== null && !isObj(local)) return { error: t("{path} must contain a settings object; Orbit Sync left both files unchanged.", { path: localPath }) };
    const absent = this.role === "maintainer" && !await this.isInstalled(id);
    if (local === null || absent) delete this.state.base[id];
    const plan = value => this.mergeSettings(id, entry, value, shared, absent);
    return { sharedPath, localPath, shared, absent, plan, ...plan(local) };
  }
  mergeSettings(id, entry, local, shared, absent) {
    const localView = policy.project(local, entry), remoteView = shared ? policy.project(shared, entry) : null;
    const publishing = this.role === "maintainer" && entry.policy !== "local" && !absent, base = absent ? policy.scrub(localView).value : this.state.base[id];
    let agreed = remoteView, sharedNext = null, removed = [];
    if (publishing) {
      ({ value: agreed, removed } = policy.scrub(remoteView ? policy.threeWay(local && base, localView, remoteView) : localView));
      removed = [...new Set([...policy.scrub(localView).removed, ...removed])];
    } else if (remoteView && entry.policy !== "local") ({ value: agreed, removed } = policy.scrub(remoteView));
    const next = agreed || Object.keys(entry.defaults || {}).length ? policy.merge(local, agreed || {}, entry, agreed && base) : local;
    const attempts = this.attempts.plan(id, { local, merged: next, remote: publishing && remoteView, agreed });
    if (publishing && (Object.keys(agreed).length || (remoteView && !removed.length)) && !policy.same(agreed, remoteView)) {
      sharedNext = policy.merge(shared, agreed, { ...entry, defaults: {} }, remoteView);
    }
    const merged = this.guardObsidianGit(id, next);
    return { local, localView, remoteView, agreed, sharedNext, merged, removed, attempts, changed: !!merged && !policy.same(merged, local || {}) };
  }
  guardObsidianGit(id, merged) {
    if (id !== GIT_PLUGIN || !isObj(merged) || !this.plugin.syncsDevice?.()) return merged;
    const set = Object.keys(TAKEOVER).filter(k => merged[k] !== undefined);
    if (set.every(k => merged[k] === TAKEOVER[k])) return merged;
    void Promise.resolve(this.plugin.rememberObsidianGit?.(Object.fromEntries(set.map(k => [k, merged[k]])))).catch(() => {});
    return { ...merged, ...TAKEOVER };
  }
  async retakeObsidianGit() { try { await this.plugin.retakeObsidianGit?.(); } catch (e) { this.warnOnce("takeover.failed", { error: scrubText(msgOf(e)).slice(0, 200) }); } }
  pluginAnswered(id, text = timeoutMessage(id)) {
    const key = `reload-${id}`;
    if (!this.running || this.problems.get(key) !== text) return;
    this.problems.delete(key);
    this.plugin.render?.();
  }
  pluginTimeout(id, pending) {
    const text = timeoutMessage(id);
    pending?.then(result => {
      if (result === false || (!this.app.plugins?.plugins?.[id] && this.sharedList?.includes(id) !== false)) return;
      this.pluginAnswered(id, text);
    }).catch(() => {});
    this.problems.set(`reload-${id}`, text);
    this._notice(`timeout:${id}`, text);
    this._log("warn", "sync.plugin-timeout", { plugin: id });
  }
  async applySettings(id, { reverted = false } = {}) {
    const entry = policy.policyOf(this.sync, id);
    if (entry.policy === "local" && !Object.keys(entry.defaults || {}).length) return;
    const res = await this.settingsFor(id);
    if (res.error) { this.problems.set(`settings-${id}`, res.error); return; }
    this.problems.delete(`settings-${id}`);
    const base = this.state.base[id], plugin = this.app.plugins?.plugins?.[id];
    if (res.changed && plugin && typeof plugin.onExternalSettingsChange !== "function") this.reloads.set(id, { settings: true });
    else {
      try { await this.writeMergedSettings(id, res); }
      catch (e) {
        this.problems.set(`settings-${id}`, t("Could not update {path}: {error}", { path: res.localPath, error: this._scrubErr(e) }));
        return;
      }
      if (!res.changed) return;
      if (plugin) {
        try {
          await pluginCall(this.app, id, () => plugin.onExternalSettingsChange(), this.plugin.unloading?.signal);
          this.pluginAnswered(id);
        } catch (e) {
          if (e?.code === PLUGIN_TIMEOUT) { if (this.running) this.pluginTimeout(id, e.pending); }
          else console.error("Orbit Sync: plugin settings", id, e);
        }
      }
      if (id === GIT_PLUGIN) await this.retakeObsidianGit();
    }
    const agreed = res.agreed || {}, drifted = this.role === "member" && base && !policy.same(policy.threeWay(base, res.localView, agreed), agreed);
    if (drifted && !reverted) {
      this._notice(`settings:${id}`, t("Team settings are managed by {maintainers}; your change to {file} was undone.", { maintainers: this._maint(), file: id }), 8000);
    }
  }
  async onBuildChanged(id) {
    if (!(await this.verifyPluginBuild(id)).ok) return [];
    const plugins = this.app.plugins;
    await plugins?.loadManifests?.();
    if (plugins?.plugins?.[id]) { this.reloads.set(id, { settings: this.reloads.get(id)?.settings || false }); return []; }
    return this.sync && Array.isArray(this.sharedList) && this.sharedList.includes(id) ? this.applyCommunity() : [];
  }
  onRaw(p) {
    if (!this.ready || !this.sync || typeof p !== "string") return;
    const pre = `${this.configDir}/plugins/`;
    if (!p.startsWith(pre) || !/\/(?:data|manifest)\.json$/.test(p)) return;
    const dir = p.slice(0, p.lastIndexOf("/")), id = Object.values(this.app.plugins?.manifests || {}).find(m => m.dir === dir)?.id || dir.slice(pre.length);
    if (policy.policyOf(this.sync, id).policy === "local") return;
    window.clearTimeout(this.captureTimers.get(p));
    this.captureTimers.set(p, window.setTimeout(() => {
      this.captureTimers.delete(p);
      void this.serial(async () => { if (await this.ownWrite(p)) return; await this.applySettings(id); this.scheduleReloads(); await this.saveState(); });
    }, CAPTURE_MS));
  }

  inputDocuments() { return this.plugin.inputDocuments || require("./input-windows").inputDocuments(this.app); }
  hasDrafts(docs = this.inputDocuments()) {
    for (const doc of docs) for (const el of doc.querySelectorAll?.("textarea, input[type=text], [contenteditable=true]") || []) {
      const text = el.tagName === "TEXTAREA" || el.tagName === "INPUT" ? el.value : el.textContent;
      if (text && String(text).trim() && (el.closest?.(LIVE_EDITOR) || !el.closest?.(`${NOTE_TEXT}, ${CORE_FIELDS}`))) return true;
    }
    return false;
  }
  idle(id) {
    if (Date.now() - this.lastInput < IDLE_MS) return false;
    const docs = this.inputDocuments();
    for (const doc of docs) {
      if (doc.querySelector?.(".modal-container, .menu, .suggestion-container, .orbit-ui-overlay, .orbit-ui-toast:not([data-lasting])")) return false;
      const act = doc.activeElement;
      if (!act || act === doc.body) continue;
      if (act.matches?.("input, textarea, select")) return false;
      if (act.isContentEditable && (act.closest?.(LIVE_EDITOR) || act.closest?.(".workspace-leaf-content")?.getAttribute("data-type") !== "markdown")) return false;
    }
    if (this.hasDrafts(docs) || (id && pluginBusy(this.app, id))) return false;
    const eng = typeof this.plugin.api?.status === "function" ? this.plugin.api.status() : null;
    return !(eng && (eng.state === "syncing" || eng.running === true || eng.holds?.some(hold => !hold.dead)));
  }
  scheduleReloads(soon = false) {
    const had = this.pending.has("reloads");
    if (!this.reloads.size) { this.reloadsSince = 0; this.pending.delete("reloads"); }
    else {
      this.reloadsSince ||= Date.now();
      if (Date.now() - this.reloadsSince >= RELOAD_LATE_MS) {
        this.pending.set("reloads", t("Updated {plugins} load at the next pause or when Obsidian restarts.", { plugins: [...this.reloads.keys()].join(", ") }));
      }
    }
    if (had !== this.pending.has("reloads")) this.plugin.render?.();
    if (!this.running || !this.reloads.size) return;
    if (this.reloadTimer) { if (!soon) return; window.clearTimeout(this.reloadTimer); this.timers.delete(this.reloadTimer); this.reloadTimer = null; }
    const late = !soon && this.reloadsSince && Date.now() - this.reloadsSince >= RELOAD_LATE_MS;
    this.reloadTimer = this.later(() => { this.reloadTimer = null; void this.runReloads(); }, late ? RELOAD_SLOW_MS : RETRY_MS);
  }
  async runReloads() {
    if (!this.running || !this.reloads.size || this.reloadingNow) return;
    if (!this.idle(null)) { this.scheduleReloads(); return; }
    const rank = id => (id === this.selfId ? 1000 : RELOAD_FIRST.includes(id) ? RELOAD_FIRST.indexOf(id) : 100);
    const ids = [...this.reloads.keys()].sort((a, b) => rank(a) - rank(b));
    if (ids.length === 1 && ids[0] === this.selfId) { this.reloadSelf(); return; }
    const id = ids.find(i => i !== this.selfId && !pluginBusy(this.app, i));
    if (!id) { this.scheduleReloads(); return; }
    const job = this.reloads.get(id);
    this.reloads.delete(id);
    this.reloadingNow = true;
    try {
      await this.serial(async () => {
        if (!this.idle(id) || !await this.heldFiles.canReload(id)) { this.reloads.set(id, job); return; }
        const tell = text => { this.problems.set(`reload-${id}`, text); this._notice(`reload:${id}:${text}`, text); };
        if (job.lost) {
          const wanted = this.sharedList ? this.sharedList.includes(id) : this.app.plugins?.enabledPlugins?.has(id);
          if (!wanted) { this.problems.delete(`reload-${id}`); return; }
          if (this.git && !(await this.verifyPluginBuild(id)).ok) return;
        }
        let res;
        try {
          const apply = async () => { await this.writeMergedSettings(id, await this.settingsFor(id)); await this.saveState(); };
          res = await reloadPlugin(this.app, id, job.settings ? apply : null, {
            busy: () => !this.idle(id), capture: plugin => this.heldFiles.attempt(plugin),
            resume: job.lost, signal: this.plugin.unloading?.signal,
          });
        } catch (e) {
          if (e?.code === PLUGIN_TIMEOUT) { if (this.running) this.pluginTimeout(id, e.pending); return; }
          res = { reloaded: Boolean(this.app.plugins?.plugins?.[id]), error: msgOf(e) };
        }
        if (res.error === "gone") { if (this.sharedList?.includes(id)) await this.applyCommunity(); return; }
        if (res.error === "busy") { this.reloads.set(id, job); return; }
        loadedAt().set(id, Date.now());
        if (!this.running) return;
        this._log("info", "sync.plugin-reload", {
          plugin: id, reloaded: Boolean(res.reloaded), rolledBack: Boolean(res.rolledBack),
          error: res.error || undefined, between: res.betweenError ? true : undefined,
        }, { keep: !res.reloaded || Boolean(res.rolledBack) });
        if (id === GIT_PLUGIN && res.reloaded) await this.retakeObsidianGit();
        if (res.reloaded && !res.rolledBack && !res.betweenError) { this.problems.delete(`reload-${id}`); return; }
        if (res.reloaded && res.rolledBack) { tell(t("{plugin} could not load its update; its previous build runs until the next update arrives.", { plugin: id })); return; }
        if ((job.tries || 0) + 1 < RELOAD_TRIES) this.reloads.set(id, { settings: job.settings, tries: (job.tries || 0) + 1, lost: res.lost || job.lost });
        tell(t("Could not reload {plugin}: {error}", { plugin: id, error: res.betweenError || res.error || "load" }));
      });
    } finally { this.reloadingNow = false; this.reloadSettledAt = Date.now(); }
    this.scheduleReloads();
  }
  async writeMergedSettings(id, res) {
    if (res.error) throw new Error(res.error);
    const { localPath, sharedPath } = res;
    if (res.changed) {
      const update = text => {
        let local;
        try { local = !text && res.local === null ? null : JSON.parse(text); }
        catch { throw new Error(t("This device's settings file of {plugin} is not valid JSON; it was left as it is.", { plugin: id })); }
        if (local !== null && !isObj(local)) throw new Error(t("{path} must contain a settings object; Orbit Sync left both files unchanged.", { path: localPath }));
        if (!policy.same(local, res.local)) Object.assign(res, res.plan(local));
        return res.changed ? policy.formatJson(res.merged, false) : text;
      };
      await this.changeText(localPath, update);
      if (res.changed) { res.attempts.applied(); this.selfWritten.set(localPath, policy.formatJson(res.merged, false)); }
    }
    this._setProblem(`unsafe-${id}`, res.removed.length && t("Not shared from {plugin}: {keys} look like a device path or a secret.", { plugin: id, keys: res.removed.join(", ") }));
    this._setProblem(`converge-${id}`, res.attempts.held.length && t("{plugin} keeps changing {keys} back, so these values stay on this device; a maintainer can list device settings under local in sync.json.", { plugin: id, keys: res.attempts.held.join(", ") }));
    if (res.sharedNext) {
      const check = () => { if (!this.running || this.role !== "maintainer" || this.teamPath(`plugins/${id}.json`) !== sharedPath) throw teamFileUnavailable(); };
      const matches = (text, before) => { try { return policy.same(JSON.parse(text), before); } catch { return false; } };
      try { await replaceTeamFile(this.adapter, sharedPath, res.shared, policy.formatJson(res.sharedNext), { matches, check }); }
      catch (e) {
        if (res.changed && res.remoteView) this.state.base[id] = policy.scrub(res.remoteView).value;
        this.problems.set(`settings-${id}`, e?.code === "NOT_READY" ? e.message : t("Could not update {path}: {error}", { path: sharedPath, error: this._scrubErr(e) }));
        return;
      }
      res.attempts.published();
    }
    if (res.agreed && !res.absent) this.state.base[id] = res.agreed;
  }
  reloadSelf() {
    this.reloads.delete(this.selfId);
    this.reloadingNow = true;
    void this.saveState().finally(() => { window.setTimeout(() => { void this.restartSelf().finally(() => { this.reloadingNow = false; }); }, 50); });
  }
  async restartSelf() {
    const app = this.app, id = this.selfId;
    const failed = t("Orbit Sync could not restart after an update; Obsidian Git syncs this device again. Restart Obsidian.");
    const attempt = await this.takeOwnUpdate() ? await this.heldFiles.attempt(id) : false;
    if (this.plugin.unloading?.signal.aborted) return;
    if (attempt === false) {
      if (this.running) { this.reloads.set(id, { settings: false }); this.scheduleReloads(); }
      return;
    }
    loadedAt().set(id, Date.now());
    let ok = false, rolledBack = false;
    try {
      globalThis[RELOADING] = Date.now();
      await unloadBuild(app, id);
      await app.plugins.loadManifests?.();
      ({ ok, rolledBack } = await enableBuild(app, id, { attempt }));
    } catch (e) {
      if (e?.code === PLUGIN_TIMEOUT) { delete globalThis[RELOADING]; this.pluginTimeout(id, e.pending); return; }
      console.error("Orbit Sync: reload", e);
    }
    if (rolledBack) new Notice(t("{plugin} could not load its update; its previous build runs until the next update arrives.", { plugin: id }), 10000);
    delete globalThis[RELOADING];
    if (ok) return;
    try { await restoreObsidianGit(app); } catch (e) { console.error("Orbit Sync: restoring Obsidian Git", e); }
    new Notice(failed, 0);
  }

  async finishOwnUpdate() {
    if (loadedAt().has(this.selfId) || !this.heldFiles.waitingFiles().length) return false;
    if (!await pluginsSettled(this.app.plugins) || !await this.takeOwnUpdate()) {
      this.reloads.set(this.selfId, { settings: false });
      return false;
    }
    this.reloadSelf();
    return true;
  }

  startup() {
    if (!this.running || this.startupAbort) return;
    if (globalThis[STARTUP_DONE]) { void Promise.resolve().then(() => this.plugin.layoutSync?.refreshTeam?.()).catch(e => console.error("Orbit Sync: layout", e)); return; }
    const values = {};
    if (this.login) { values.login = this.login; const label = this.members().find(m => m.id === this.login)?.label; if (label) values.alias = label; }
    const run = async () => {
      if (!this.running || globalThis[STARTUP_DONE]) return;
      globalThis[STARTUP_DONE] = true;
      try { await this.plugin.layoutSync?.startup?.(); } catch (e) { console.error("Orbit Sync: layout", e); }
      if (this.running && this.sync?.startup?.length) await runStartup(this.app, policy.resolveStartup(this.sync.startup, values));
    };
    this.startupAbort = new AbortController();
    let sched = null;
    try {
      sched = require("../../orbit-core/runtime/startup").startupScheduler(this.app)
        .schedule(run, { priority: "idle", label: "sync:startup-views", signal: this.startupAbort.signal });
    } catch {}
    if (sched) sched.catch(e => { if (e?.name !== "AbortError") console.error("Orbit Sync: startup views", e); });
    else this.later(() => { void run(); }, 1500);
  }
  async updateGitignore(now = false) {
    if (!this.running || this.role !== "maintainer" || !this.sync || (!now && Date.now() - (this.gitignoreAt || 0) < GITIGNORE_EVERY_MS)) return false;
    this.gitignoreAt = Date.now();
    try {
      const dir = this.configDir;
      const [plugins, app] = await Promise.all([this.readCached(`${dir}/community-plugins.json`), this.readCached(`${dir}/appearance.json`)]);
      const block = policy.gitignoreBlock({
        configDir: dir, plugins: [...(Array.isArray(plugins) ? plugins : []), this.selfId],
        theme: typeof app?.cssTheme === "string" ? app.cssTheme : "", snippets: Array.isArray(app?.enabledCssSnippets) ? app.enabledCssSnippets : [],
      });
      const text = await this.adapter.exists(".gitignore") ? await this.adapter.read(".gitignore") : null;
      const cur = (text ?? "").replace(/\r\n/g, "\n"), next = policy.withGitignoreBlock(cur, block, dir);
      if (next === cur) { this.problems.delete("gitignore"); return false; }
      const old = policy.splitGitignore(cur, dir).block, times = old ? (this.gitignoreSeen.get(old) || 0) + 1 : 0;
      if (old) this.gitignoreSeen.set(old, times);
      if (times > 2) {
        this.problems.set("gitignore", t("Another device keeps rewriting Orbit Sync's block in .gitignore; update Orbit Sync on every maintainer device."));
        this.warnOnce("gitignore.contested", { times });
        return false;
      }
      this.problems.delete("gitignore");
      await replaceTeamFile(this.adapter, ".gitignore", text, next, {
        check: () => { if (!this.running || this.role !== "maintainer" || !this.sync) throw teamFileUnavailable(); },
      });
      this.plugin.engine?.touch();
      return true;
    } catch (e) {
      this.problems.set("gitignore", e?.code === "NOT_READY" ? e.message : t("Could not update {path}: {error}", { path: ".gitignore", error: msgOf(e) }));
      return false;
    }
  }
  async cleanup({ dryRun = true } = {}) {
    const items = [], now = Date.now();
    try {
      if (this.role !== "unknown" && !this.roleAssumed) {
        const info = await this._hookInfo(), read = info?.ours ? await this.protectionFile() : null;
        const wanted = this.role === "member" && this.plugin.syncsDevice?.() && read?.value?.gitHook;
        if (info?.ours && read.state !== "unusable" && !wanted) {
          items.push({ kind: "hook", path: ".git/hooks/pre-commit", bytes: Buffer.byteLength(info.cur, "utf8") });
          if (!dryRun) await this.removeHook();
        }
      }
    } catch {}
    const walk = async (folder, depth) => {
      const listed = await this.adapter.list(folder).catch(() => null);
      if (!listed) return;
      for (const p of listed.files || []) {
        const m = CONFLICT_COPY.exec(p);
        if (!m || now - Date.parse(`${m[1]}-${m[2]}-${m[3]}T00:00:00`) <= KEEP_DAYS * DAY) continue;
        const bytes = await this.adapter.stat(p).then(s => s?.size || 0, () => 0);
        items.push({ kind: "copy", path: p, bytes });
        if (!dryRun) { try { await this.adapter.remove(p); } catch (e) { items.at(-1).error = String(e?.code || "error"); } }
      }
      if (depth < 4) for (const next of listed.folders || []) if (!next.endsWith("/node_modules")) await walk(next, depth + 1);
    };
    await walk(this.configDir, 0);
    if (this.sync) {
      await this.ensureState();
      const gone = Object.keys(this.state.base || {}).filter(id => !this.sync.plugins[id]);
      for (const id of gone) {
        items.push({ kind: "base", path: `${this.stateFile}#base.${id}`, bytes: Buffer.byteLength(JSON.stringify(this.state.base[id]) || "", "utf8") });
        if (!dryRun) delete this.state.base[id];
      }
      if (!dryRun && gone.length) await this.saveState();
    }
    return items;
  }

  async ensureState() {
    this.stateLoading ||= (async () => {
      const [st] = await Promise.all([this.loadState(), this.loadTrustMemo().then(() => this.held.open()), this.loadSignersPin()]);
      this.state = st;
      void this.terms.follow(st.maintainerChanges);
    })();
    await this.stateLoading;
  }
  async prepare() { await this.ensureState(); }
  async loadState() {
    const v = await readJson(this.adapter, this.stateFile);
    return v?.schema === 1
      ? { schema: 1, base: v.base || {}, reported: v.reported || {}, maintainers: Array.isArray(v.maintainers) ? v.maintainers : null,
        maintainerRoot: OID_RE.test(v.maintainerRoot || "") ? v.maintainerRoot.toLowerCase() : "",
        maintainerNames: Array.isArray(v.maintainerNames) ? v.maintainerNames.filter(m => typeof m?.id === "string") : [], maintainerChanges: changesFrom(v.maintainerChanges), appearance: policy.normalizeAppearance(v.appearance) }
      : emptyState();
  }
  async saveState() { try { await this.writeJson(this.stateFile, this.state); } catch (e) { console.error("Orbit Sync: state", e); } }
  async writeJson(p, val) {
    const text = policy.formatJson(val, !p.startsWith(`${this.configDir}/`));
    try { if (await this.adapter.exists(p) && await this.adapter.read(p) === text) return; } catch {}
    await this.putText(p, text);
    if (p.endsWith("/data.json")) this.selfWritten.set(p, text);
  }
  async putText(p, text) { if (await this.putFile(p, Buffer.from(text, "utf8")) === false) throw changedMeanwhile(p); }
  async changeText(p, change) {
    for (let left = MAX_ATTEMPTS; left > 0; left--) {
      const bytes = await this._readBytes(p), text = bytes ? bytes.toString("utf8") : "", next = change(text);
      if (next === text || await this.putFile(p, Buffer.from(next, "utf8"), bytes ? trust.gitBlobOid(bytes) : "") !== false) return;
    }
    throw changedMeanwhile(p);
  }
  async ownWrite(p) {
    const text = this.selfWritten.get(p);
    if (text === undefined) return false;
    if (await this.adapter.read(p).catch(() => null) === text) return true;
    this.selfWritten.delete(p);
    return false;
  }

  status() {
    const problems = [...this.problems.values()], pending = [...this.pending.values()];
    if (this.reloads.size && !this.pending.has("reloads")) {
      pending.push(t("Reloading {plugins} when you pause.", { plugins: [...this.reloads.keys()].join(", ") }));
    }
    if (!this.running) return { state: "off", message: t("Team settings are not running."), problems, pending };
    if (this.syncError?.error === "missing") {
      return { state: "off", message: t("This vault shares no Obsidian settings ({path} is missing).", { path: this.teamPath("sync.json") }), problems, pending };
    }
    if (this.syncError?.error === "newer") {
      return { state: "update-needed", message: t("Update Orbit Sync to read the team settings (format {schema}).", { schema: this.syncError.schema }), problems, pending };
    }
    if (this.syncError) return { state: "problem", message: problems[0] || t("The team settings cannot be read."), problems, pending };
    const message = this.role === "maintainer"
      ? t("You maintain the team settings: changes on this device are shared.")
      : this.role === "member"
        ? t("This device follows the team settings managed by {maintainers}.", { maintainers: this._maint() })
        : t("Waiting for Orbit Identity before applying team settings.");
    return { state: problems.length ? "problem" : pending.length ? "pending" : "ok", message, problems, pending };
  }
  renderSettings(containerEl) {
    const sec = containerEl.createDiv({ cls: "orbit-sync-config" });
    const row = (name, desc) => { const s = new Setting(sec).setName(name); return desc ? s.setDesc(desc) : s; };
    const render = () => {
      sec.empty();
      row(t("Team settings")).setHeading();
      const st = this.status();
      row(st.message, t(
        "Obsidian settings, plugin settings, the sidebar layout, themes, snippets, enabled plugins and plugin builds come from Git. Identity and device bindings stay on this device; read marks and open tabs follow your account.",
      ));
      for (const text of [...st.problems, ...st.pending]) sec.createEl("p", { text, cls: "setting-item-description orbit-sync-config-note" });
      this.renderSigners(sec, render, row);
      if (!this.sync) return;
      const btnRow = (name, desc, label, fn, off = false) => row(name, desc).addButton(b => b.setButtonText(label).setDisabled(off).onClick(() => this.settingsAction(b, render, fn)));
      btnRow(t("Apply team settings now"), t("Applies the shared settings again without restarting Obsidian."), t("Apply"), () => this.serial(() => {
        this.attempts.clear();
        this.failedPlugins.clear();
        return this.applyAll({ startup: false });
      }));
      if (this.keepsAppearance) {
        btnRow(t("Appearance"), this.appearanceSummary(), t("Use the team's appearance"), () => this.serial(() => this.resetAppearance()), !policy.normalizeAppearance(this.state.appearance));
      }
      if (this.role === "maintainer") {
        btnRow(t("Share this device's plugin settings now"), t("Writes the shared part of each plugin's settings to {path}.", { path: this.teamPath("plugins") }), t("Share"), () => this.serial(async () => {
          for (const id of Object.keys(this.sync.plugins)) await this.applySettings(id);
          await this.saveState();
        }));
      }
    };
    render();
  }
  renderSigners(sec, render, row = (n, d) => { const s = new Setting(sec).setName(n); return d ? s.setDesc(d) : s; }) {
    const view = this.signersView, pin = this.signersPin;
    if (!view?.path && !pin) return;
    row(t("Maintainer key")).setHeading();
    const howMap = {
      "first-use": t("trusted on first use"), activation: t("pinned at the activation"),
      advance: t("pinned in advance"), confirmed: t("confirmed by hand"), advanced: t("moved along signed changes"),
    };
    const name = pin?.unreadable
      ? t("This device's pin cannot be read.")
      : pin?.commit
        ? t("Pinned on this device: {keys} (version {commit}, {how}).", { keys: pin.fingerprints.join(", ") || "-", commit: pin.commit.slice(0, 12), how: howMap[pin.how] || t("pinned") })
        : pin?.fingerprints?.length
          ? t("Pinned in advance on this device: {keys}.", { keys: pin.fingerprints.join(", ") })
          : t("This device has pinned no maintainer key yet.");
    row(name, t("Compare it with the fingerprint your maintainer announced. A change of the signers file counts on this device only when a key of the pinned version signs it."));
    const pinWith = input => this.pinSigners(input).catch(e => { new Notice(msgOf(e), 10000); });
    for (const i of view?.candidates || []) {
      const desc = t("Version {commit} by {author}, {date}. Trust it only if this is the fingerprint your maintainer announced.", {
        commit: i.commit.slice(0, 12), author: i.author || i.login || "?", date: String(i.date || "").slice(0, 10),
      });
      row(i.fingerprints.join(", ") || t("no key"), desc).addButton(b => b.setButtonText(t("Trust this key")).onClick(() => this.settingsAction(b, render, () => pinWith({ commit: i.commit }))));
    }
    let typed = "";
    row(t("Pin a fingerprint in advance"), t("Enter the fingerprint your maintainer announced (SHA256:…); this device then trusts only the versions of the signers file that it proves."))
      .addText(x => x.setPlaceholder("SHA256:…").onChange(v => { typed = v; }))
      .addButton(b => b.setButtonText(t("Pin")).onClick(() => this.settingsAction(b, render, () => pinWith({ fingerprint: typed }))));
  }
  settingsAction(btn, render, action) {
    return require("../../orbit-core/ui/loading").runBusy(btn.buttonEl, () => action(), { deadlineMs: 120000 })
      .catch(e => console.error("Orbit Sync: team settings", e)).finally(render);
  }
}

module.exports = { ConfigSync };
