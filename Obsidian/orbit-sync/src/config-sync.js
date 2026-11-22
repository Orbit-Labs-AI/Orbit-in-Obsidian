"use strict";

const { Notice, Setting } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const policy = require("./config-policy");
const { readJson, applyCommunityPlugins, applyCorePlugins, applyAppConfig, reloadPlugin, pluginBusy, runStartup, restoringLeaves, cancelRestoreLeaves } = require("./config-apply");
const { resolveTop, rootNames, agentFolderOf, TEAM_CONFIG } = require("../../orbit-collab-core/vault-paths");
const { parseProtection, rulesFor, hookScript, HOOK_MARK, FALLBACK } = require("./protection");
const access = require("../../orbit-collab-core/access");
const { createHash } = require("node:crypto");
const trust = require("./trust");
const { NOREPLY } = require("./login");
const { TAKEOVER } = require("./takeover");
const { KEEP_DAYS, DAY } = require("./engine-local");
const PROTECTION_RETRY_MS = [60000, 300000, 900000];
const RELOAD_QUIET_MS = 10000;
const { scrubText } = require("./engine");
const READ_FAILED = Symbol("protection read failed");
const ACCESS_LAST = "orbit-sync/access-last.json";
const { memberRootOf } = require("./access-guard");

const STATE_FILE = "config-state.json";
const IDLE_MS = 5000, RETRY_MS = 3000, CAPTURE_MS = 2000, ROLE_POLL_MS = 2000, ROLE_WAIT_MS = 120000, GITIGNORE_EVERY_MS = 30000;
const RELOAD_SLOW_MS = 15000;
const RELOAD_TRIES = 3;
const GIT_PLUGIN = "obsidian-git";
const ROLLED_BACK = Symbol.for("orbit-sync.rolled-back");
const CONFLICT_COPY = /\(conflict [^()]+ (\d{4})-(\d{2})-(\d{2}) \d{4}\)(?:\.[^/]*)?$/;
const MAX_ATTEMPTS = 3;
const ALWAYS_TOLD = new Set(["app.json", "appearance.json", "hotkeys.json"]);
const RELOAD_FIRST = ["orbit-identity"];
const RELOAD_LATE_MS = 120000;
const CORE_FIELDS = ".view-header-title, .inline-title, .metadata-container, .document-search-container";
const NOTE_TEXT = ".markdown-source-view .cm-content";
const STARTUP_DONE = Symbol.for("orbit-sync.startup-done");
const RELOADING = Symbol.for("orbit-sync.reloading");
const HANDOFF = Symbol.for("orbit-sync.config-handoff");
const LOADED_AT = Symbol.for("orbit-sync.loaded-at");
const loadedAt = () => (globalThis[LOADED_AT] ||= new Map());

const TRUST_AUTHORITY_NAMES = new Set(["sync.json", "allowed_signers", "collaboration-plugins.json", "team-plugins.json"]);
const messageOf = error => String(error?.message || error || "");
const pathsOf = entries => (Array.isArray(entries) ? entries : []).map(entry => typeof entry === "string" ? entry : entry?.path).filter(path => typeof path === "string");

class ConfigSync {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.sync = null;
    this.syncError = null;
    this.role = "unknown";
    this.roleAssumed = false;
    this.buildBefore = new Map();
    this.rolledBack = (globalThis[ROLLED_BACK] ||= new Set());
    this.gitignoreSeen = new Map();
    this.login = null;
    this.sharedList = null;
    this.failedPlugins = new Map();
    this.state = { schema: 1, base: {}, reported: {}, maintainers: null, appearance: null };
    this.appearanceRestored = false;
    this.appearanceWrites = null;
    this.problems = new Map();
    this.pending = new Map();
    this.reloads = new Map();
    this.reloadingNow = false;
    this.reloadSettledAt = 0;
    this.captureTimers = new Map();
    this.timers = new Set();
    this.reloadTimer = null;
    this.reloadsSince = 0;
    this.buffered = [];
    this.attempts = new Map();
    this.reverts = new Map();
    this.holdRevert = new Set();
    this.told = new Set();
    this.trustCache = new Map();
    this.trustAuthorityKey = "";
    this.beforeRevert = null;
    this.lastInput = 0;
    this.running = false;
    this.queue = Promise.resolve();
    this.headTops = null;
    this.fileCache = new Map();
    this.protectionCache = undefined;
    this.accessCache = undefined;
    this.accessFailed = null;
    this.warned = new Set();
  }
  get log() { return this.plugin.log || null; }

  teamPath(file) { return `${resolveTop([...(this.headTops || []), ...rootNames(this.app)], "tools")}/${TEAM_CONFIG}/${file}`; }
  async refreshHeadTops() {
    if (!this.git) return;
    try { this.headTops = await this.git.fields(["ls-tree", "-z", "--name-only", "HEAD"], { ok: [0, 128] }); } catch {}
  }
  async noteTops(paths) {
    const known = new Set(this.headTops || []);
    if (!this.headTops || (paths || []).some(path => { const top = String(path).split("/")[0]; return agentFolderOf(top) && !known.has(top); })) await this.refreshHeadTops();
  }
  async readCached(path) {
    let stat = null;
    try { stat = typeof this.adapter.stat === "function" ? await this.adapter.stat(path) : null; } catch { stat = null; }
    const key = stat ? `${stat.mtime}:${stat.size}` : "", hit = this.fileCache.get(path);
    if (key && hit && hit.key === key) return hit.value;
    const value = await readJson(this.adapter, path);
    if (key) this.fileCache.set(path, { key, value }); else this.fileCache.delete(path);
    return value;
  }
  warnOnce(event, data) {
    if (this.warned.has(event)) return;
    this.warned.add(event);
    try { this.log?.warn?.(event, data); } catch {}
  }

  get configDir() { return this.app.vault.configDir || ".obsidian"; }
  get adapter() { return this.app.vault.adapter; }
  get selfId() { return this.plugin.manifest?.id || "orbit-sync"; }
  get stateFile() { return `${this.plugin.manifest?.dir || `${this.configDir}/plugins/${this.selfId}`}/${STATE_FILE}`; }
  get git() { const git = this.plugin.engine?.git; return git && typeof git.text === "function" && typeof git.run === "function" ? git : null; }
  get ready() { return this.running && this.role !== "unknown"; }
  get appearancePath() { return `${this.configDir}/appearance.json`; }
  get keepsAppearance() { return this.role === "member" && !!this.sync && !!this.plugin.local?.enabled && !this.plugin.local?.letObsidianGit && this.plugin.engine?.state?.state !== "unsupported"; }

  serial(task) {
    const run = this.queue.then(() => this.running ? task() : undefined);
    this.queue = run.catch(error => console.error("Orbit Sync: team settings", error));
    return run;
  }
  later(fn, ms) {
    const id = window.setTimeout(() => { this.timers.delete(id); fn(); }, ms);
    this.timers.add(id);
    return id;
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.onInput = () => { this.lastInput = Date.now(); };
    for (const name of ["keydown", "pointerdown", "wheel"]) window.addEventListener(name, this.onInput, true);
    this.rawRef = this.app.vault.on("raw", path => this.onRaw(path));
    this.leafRef = this.app.workspace.on("active-leaf-change", () => { if (this.reloads.size && Date.now() - (this.reloadsSince || 0) >= RELOAD_LATE_MS) this.scheduleReloads(true); });
    await this.ensureState();
    await this.refreshHeadTops();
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

  identityActive() {
    const plugins = this.app?.plugins;
    if (!plugins) return false;
    if (plugins.plugins?.["orbit-identity"]) return true;
    return plugins.enabledPlugins instanceof Set && plugins.enabledPlugins.has("orbit-identity");
  }

  async assumeMemberRole({ checkGit = true } = {}) {
    if (this.role !== "unknown") return;
    if (checkGit) await this.loginFromGit();
    if (this.role === "unknown") {
      this.role = "member"; this.roleAssumed = true;
      this.problems.set("role", t("No account is known for this device (Orbit Identity gave none, and Git's e-mail is not a GitHub noreply address). The team settings apply; your changes to the team's files stay on this device, uncommitted."));
      this.teamSettingsChanged();
    }
  }

  async begin() {
    if (this.role === "maintainer" && this.state.appearance) this.state.appearance = null;
    const appearance = await this.ensureAppearance();
    if (this.sync) await this.applyAll({ startup: true });
    if (appearance) await this.applyApp();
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
    if (this.onInput) for (const name of ["keydown", "pointerdown", "wheel"]) window.removeEventListener(name, this.onInput, true);
    if (this.rawRef) this.app.vault.offref(this.rawRef);
    if (this.leafRef) this.app.workspace.offref(this.leafRef);
    window.clearTimeout(this.teamTimer);
    for (const id of this.timers) window.clearTimeout(id);
    for (const id of this.captureTimers.values()) window.clearTimeout(id);
    this.timers.clear(); this.captureTimers.clear(); this.reloads.clear();
    this.reloadTimer = null; this.reloadsSince = 0; this.reloadingNow = false; this.reloadSettledAt = 0;
    this.pending.delete("reloads");
    this.trustCache.clear();
    this.textAtCache?.clear();
    this.trustContext = null;
    this.trustHeadOid = "";
    this.trustAuthorityKey = "";
    cancelRestoreLeaves(this.app);
  }

  trustedMaintainers() {
    const list = this.sync?.maintainers?.length ? this.sync.maintainers : (this.state.maintainers?.length ? this.state.maintainers : []);
    return list.map(login => String(login).toLowerCase());
  }
  members() {
    const members = this.app.plugins?.plugins?.["orbit-identity"]?.api?.getMembers?.();
    return Array.isArray(members) ? members : [];
  }
  deviceTrusted() { return !!this.login && this.trustedMaintainers().includes(String(this.login).toLowerCase()); }

  invalidateTrust(paths) {
    this.trustContext = null;
    this.trustHeadOid = "";
    this.textAtCache?.clear();
    if (!this.trustCache.size) return;
    if (!Array.isArray(paths)) { this.trustCache.clear(); return; }
    if (!paths.length) return;
    const lowered = new Set();
    for (const path of paths) {
      if (typeof path !== "string" || !path) continue;
      if (policy.classify(path, this.configDir)?.file === "sync") { this.trustCache.clear(); return; }
      const match = /^tools\/obsidian\/([^/]+)$/i.exec(path.trim());
      if (match && TRUST_AUTHORITY_NAMES.has(match[1].toLowerCase())) { this.trustCache.clear(); return; }
      this.trustCache.delete(path);
      lowered.add(path.toLowerCase());
    }
    for (const key of this.trustCache.keys()) {
      if (lowered.has(key.toLowerCase())) this.trustCache.delete(key);
    }
  }

  isReloading() {
    return this.reloads.size > 0
      || Boolean(this.reloadingNow)
      || restoringLeaves(this.app)
      || (this.reloadSettledAt > 0 && Date.now() - this.reloadSettledAt < RELOAD_QUIET_MS);
  }

  async syncTrustHead(callerContext = null) {
    if (!this.git) return null;
    const maintainers = this.trustedMaintainers(), members = this.members();
    const authKey = `${maintainers.join(",")}\0${JSON.stringify(members)}`;
    if (this.trustAuthorityKey && this.trustAuthorityKey !== authKey) {
      this.trustCache.clear();
      this.trustContext = null;
      this.trustHeadOid = "";
    }
    this.trustAuthorityKey = authKey;
    if (callerContext && callerContext._syncedHead && this.trustContext) return this.trustContext;
    let headOid = callerContext?.headOid || trust.readHeadOidSync(this.git.cwd);
    if (!headOid) {
      try {
        const out = (await this.git.text(["rev-parse", "--verify", "HEAD"], { ok: [0, 128] })).trim();
        if (/^[0-9a-f]{40}$/i.test(out)) headOid = out.toLowerCase();
      } catch { headOid = ""; }
    }
    if (headOid) {
      if (this.trustHeadOid && this.trustHeadOid !== headOid) {
        this.trustCache.clear();
        this.trustContext = null;
      }
      this.trustHeadOid = headOid;
    } else if (this.trustHeadOid) {
      this.trustCache.clear();
      this.trustContext = null;
      this.trustHeadOid = "";
    }
    if (!this.trustContext) this.trustContext = { signatures: new Map(), headOid };
    else if (headOid) this.trustContext.headOid = headOid;
    if (callerContext) {
      callerContext._syncedHead = true;
      callerContext.headOid = this.trustContext.headOid;
      if (this.trustContext.headState !== undefined) callerContext.headState = this.trustContext.headState;
      if (this.trustContext.signers !== undefined) callerContext.signers = this.trustContext.signers;
      if (this.trustContext.manifests !== undefined) callerContext.manifests = this.trustContext.manifests;
    }
    return this.trustContext;
  }

  async authorship(path, context = null) {
    if (!this.git) return { trusted: false, login: "", sha: null, noGit: true };
    const maintainers = this.trustedMaintainers(), members = this.members();
    const authKey = `${maintainers.join(",")}\0${JSON.stringify(members)}`;
    if (this.trustAuthorityKey && this.trustAuthorityKey !== authKey) {
      this.trustCache.clear();
      this.trustContext = null;
      this.trustHeadOid = "";
    }
    this.trustAuthorityKey = authKey;
    if (this.trustCache.has(path)) return this.trustCache.get(path);
    const shared = await this.syncTrustHead(context);
    if (this.trustCache.has(path)) return this.trustCache.get(path);
    const result = await trust.authorship(this.git, path, maintainers, members, null, {
      configDir: this.configDir,
      signersPaths: [this.teamPath("allowed_signers")],
      manifestPaths: [this.teamPath("collaboration-plugins.json"), this.teamPath("team-plugins.json")],
      context: shared || context,
    });
    this.trustCache.set(path, result);
    return result;
  }
  async verifyObsidian(path, options = {}) {
    if (!this.git) return { trusted: false, reason: "no-git", login: "", sha: null, untracked: false };
    const shared = await this.syncTrustHead(options.context || null);
    return trust.verifyObsidianArtifact(this.git, path, this.trustedMaintainers(), this.members(), {
      configDir: this.configDir,
      manifestPaths: [this.teamPath("collaboration-plugins.json"), this.teamPath("team-plugins.json")],
      signersPaths: [this.teamPath("allowed_signers")],
      readWorktree: async item => {
        if (!(await this.adapter.exists(item))) return null;
        if (typeof this.adapter.readBinary === "function") return Buffer.from(await this.adapter.readBinary(item));
        return Buffer.from(await this.adapter.read(item), "utf8");
      },
      ...options,
      context: shared || options.context,
    });
  }
  async trustedText(path) {
    if (!this.git) return null;
    const who = await this.authorship(path);
    if (this.deviceTrusted()) {
      if (!who.trusted) {
        this.reportUntrusted(path, who.login, false);
        return who.sha ? this.textAt(who.sha, path) : null;
      }
      return (await this.adapter.exists(path)) ? this.adapter.read(path) : null;
    }
    if (who.untracked) return null;
    if (!who.trusted) this.reportUntrusted(path, who.login, false);
    if (!who.sha) return null;
    return this.textAt(who.sha, path);
  }
  async textAt(sha, path) {
    const classified = policy.classify(path, this.configDir);
    const classifiedKind = classified?.kind;
    const canMemo = typeof sha === "string" && /^[0-9a-f]{40}$/i.test(sha)
      && (classifiedKind === "config" || classifiedKind === "theme" || classifiedKind === "snippet"
        || (classifiedKind === "managed" && classified.file !== "access" && classified.file !== "protection"));
    const cacheKey = canMemo ? `${sha.toLowerCase()}\0${path}` : "";
    if (cacheKey && this.textAtCache?.has(cacheKey)) return this.textAtCache.get(cacheKey);
    let value;
    try { value = (await this.git.run(["show", `${sha}:${path}`], { ok: [0] })).stdout.toString("utf8"); }
    catch (error) {
      let listed = null;
      try { listed = await this.git.text(["ls-tree", "-z", "--name-only", sha, "--", path], { ok: [0] }); } catch {}
      if (listed === "") value = null;
      else throw error;
    }
    if (cacheKey) {
      this.textAtCache ||= new Map();
      if (this.textAtCache.size >= 512) this.textAtCache.delete(this.textAtCache.keys().next().value);
      this.textAtCache.set(cacheKey, value);
    }
    return value;
  }
  async trustedJson(path) {
    const text = await this.trustedText(path);
    if (text == null) return null;
    try { return JSON.parse(text); } catch { return undefined; }
  }
  async restoreTrusted(path, login, { keepLocal = !this.deviceTrusted(), reason = "", context = null } = {}) {
    const who = await this.authorship(path, context);
    const badManifest = reason === "manifest-mismatch" || reason === "unlisted-asset" || reason === "untrusted-manifest";
    try {
      let restoreSha = !badManifest ? who.sha : null;
      if (badManifest && this.git) {
        const part = policy.classify(path, this.configDir);
        const before = part?.kind === "build" ? this.buildBefore.get(part.id) : null;
        if (before) {
          const check = await trust.loadManifests(this.git, this.trustedMaintainers(), this.members(), {
            manifestPaths: [this.teamPath("collaboration-plugins.json"), this.teamPath("team-plugins.json")],
            signersPaths: [this.teamPath("allowed_signers")],
            context,
          });
          const records = !check.error ? check.byPlugin.get(part.id) : null;
          const rel = path.slice(`${this.configDir}/plugins/${part.id}/`.length);
          const expected = records?.map(item => item.assets?.[rel]).filter(v => typeof v === "string" && v) || [];
          const res = await this.git.run(["show", `${before}:${path}`], { ok: [0, 128] });
          if (res.code === 0 && (!expected.length || expected.every(hex => hex.toLowerCase() === trust.sha256(res.stdout)))) {
            restoreSha = before;
          }
        }
      }
      if (restoreSha) {
        const result = await this.git.run(["show", `${restoreSha}:${path}`], { ok: [0, 128] });
        if (result.code === 0) {
          const buffer = result.stdout.buffer.slice(result.stdout.byteOffset, result.stdout.byteOffset + result.stdout.byteLength);
          if (typeof this.adapter.writeBinary === "function") await this.adapter.writeBinary(path, buffer); else await this.adapter.write(path, result.stdout.toString("utf8"));
        } else if (await this.adapter.exists(path)) {
          await this.adapter.remove(path);
        }
      } else if (await this.adapter.exists(path)) {
        await this.adapter.remove(path);
      }
      if (keepLocal || !this.deviceTrusted() || badManifest) this.rolledBack.add(path);
      this.trustCache.delete(path);
      this.reportUntrusted(path, login, true);
      return true;
    } catch (error) {
      this.problems.set(`restore-${path}`, t("Could not put back {path}: {error}", { path, error: messageOf(error) }));
      return false;
    }
  }
  reportUntrusted(path, login, restored) {
    const key = `untrusted:${path}:${login}`;
    const text = restored ? t("{path} was changed by @{login}, who does not maintain the team settings; the maintainers' version was put back.", { path, login: login || "?" })
      : t("A change to {path} by @{login} was not applied: only {maintainers} change the team settings.", { path, login: login || "?", maintainers: this.maintainersLabel() || t("the maintainers") });
    this.problems.set(`untrusted-${path}`, text);
    if (!this.told.has(key)) { this.told.add(key); new Notice(text, 10000); }
  }

  async readSync() {
    if (!this.headTops) await this.refreshHeadTops();
    let path = this.teamPath("sync.json");
    this.problems.delete("sync");
    let text = null;
    const readText = file => (Array.isArray(this.state.maintainers) ? this.trustedText(file) : (this.git ? this.textAt("HEAD", file) : null));
    try {
      text = await readText(path);
      if (text == null && this.git) { await this.refreshHeadTops(); const again = this.teamPath("sync.json"); if (again !== path) { path = again; text = await readText(path); } }
    }
    catch (error) {
      this.problems.set("sync", t("Could not read {path}: {error}", { path, error: messageOf(error) }));
      if (!this.sync) this.syncError = { error: "unreadable" };
      return;
    }
    if (text == null) { this.sync = null; this.syncError = { error: "missing" }; return; }
    const parsed = policy.parseSync(text);
    if (parsed.error) {
      this.sync = null; this.syncError = parsed;
      if (parsed.error === "invalid") this.problems.set("sync", t("{path} is invalid ({detail}); team settings are not applied until it is fixed.", { path, detail: parsed.detail }));
      return;
    }
    if (policy.stable(this.sync) !== policy.stable(parsed)) this.teamSettingsChanged();
    this.sync = parsed; this.syncError = null;
    if (policy.stable(this.state.maintainers) !== policy.stable(parsed.maintainers)) { this.state.maintainers = parsed.maintainers; this.trustCache.clear(); this.protectionCache = undefined; this.accessCache = undefined; this.auditCache = undefined; this.memberRootCache = undefined; }
  }

  resolveRole() {
    const api = this.app.plugins?.plugins?.["orbit-identity"]?.api;
    const login = (typeof api?.getActor === "function" ? api.getActor() : null) || this.login;
    this.login = login || null;
    const maintainers = this.sync?.maintainers || this.trustedMaintainers(), before = this.role;
    if (login) { this.role = maintainers.includes(String(login).toLowerCase()) ? "maintainer" : "member"; this.roleAssumed = false; this.problems.delete("role"); }
    else if (this.role !== "member") this.role = "unknown";
    if (before !== this.role) this.teamSettingsChanged();
  }

  teamSettings(id) {
    const entry = policy.policyOf(this.sync, id), managed = Boolean(this.sync) && entry.policy !== "local";
    return { managed, editable: !managed || this.role === "maintainer", maintainers: [...(this.sync?.maintainers || this.trustedMaintainers())],
      local: [...(entry.local || [])], policy: entry.policy, ...(entry.policy === "keys" ? { keys: [...(entry.keys || [])] } : {}) };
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
      void this.serial(async () => {
        await this.assumeMemberRole();
        await this.begin();
      });
    }, ROLE_POLL_MS);
  }

  async loginFromGit() {
    if (!this.git) return;
    try {
      const email = (await this.git.text(["config", "user.email"], { ok: [0, 1] })).trim();
      const match = NOREPLY.exec(email);
      if (!match) return;
      this.login = match[1].toLowerCase();
      this.resolveRole();
    } catch {}
  }

  maintainersLabel() {
    return (this.sync?.maintainers || this.trustedMaintainers()).map(login => `@${login}`).join(", ");
  }

  async protection() {
    if (!this.sync && !this.syncError) await this.readSync();
    this.resolveRole();
    if (this.role === "maintainer") { void this.syncHook(null); return null; }
    const parsed = await this.protectionFile();
    if (parsed === READ_FAILED) {
      return { rules: rulesFor(this.lastProtection || FALLBACK, this.login), hold: true, reason: "protection rules could not be read; held for safety" };
    }
    const rules = parsed ? rulesFor(parsed, this.login) : null;
    if (this.role === "member" && !this.roleAssumed) void this.syncHook(rules);
    return rules ? { rules, hold: this.role !== "member" || this.roleAssumed } : null;
  }
  async privateFolder() {
    if (!this.sync && !this.syncError) await this.readSync();
    this.resolveRole();
    const parsed = await this.protectionFile();
    if (!parsed || parsed === READ_FAILED) return "";
    if (parsed.privateFolderInvalid) { this.warnOnce("private.invalid", { path: this.teamPath("protection.json") }); return ""; }
    return parsed.privateFolder || "";
  }
  async protectionFile() {
    if (this.protectionCache !== undefined) return this.protectionCache;
    if (this.protectionRetryAt && Date.now() < this.protectionRetryAt) return READ_FAILED;
    if (!this.headTops) await this.refreshHeadTops();
    const path = this.teamPath("protection.json");
    let text;
    try { text = await this.trustedText(path); }
    catch (error) {
      this.warnOnce("protect.unreadable", { path, error: scrubText(messageOf(error), [[this.adapter?.getBasePath?.(), "<vault>"]]).slice(0, 200) });
      this.protectionFailures = (this.protectionFailures || 0) + 1;
      this.protectionRetryAt = Date.now() + PROTECTION_RETRY_MS[Math.min(this.protectionFailures, PROTECTION_RETRY_MS.length) - 1];
      if (this.role !== "maintainer") this.problems.set("protection", t("The protection rules ({path}) could not be read; changes to the agent folders wait until they can be read.", { path }));
      this.plugin.render?.();
      return READ_FAILED;
    }
    if (this.protectionFailures) { this.protectionFailures = 0; this.protectionRetryAt = 0; this.problems.delete("protection"); this.plugin.render?.(); }
    if (text == null) { this.protectionCache = null; this.warnOnce("protect.missing", { path }); return null; }
    const parsed = parseProtection(text);
    if (parsed.error) {
      this.protectionCache = null;
      this.warnOnce(`protect.${parsed.error}`, { path, detail: parsed.detail || "", schema: parsed.schema || undefined });
      return null;
    }
    this.protectionCache = parsed; this.lastProtection = parsed;
    return parsed;
  }

  async access() {
    if (!this.sync && !this.syncError) await this.readSync();
    this.resolveRole();
    if (this.role === "maintainer") return null;
    const state = await this.accessFile();
    const failed = this.accessFailed ? { readError: { ...this.accessFailed } } : null;
    if (!state?.enforce) return failed ? { rules: null, ...failed } : null;
    return { rules: state.rules, admins: this.maintainerList(), actor: this.role === "member" && !this.roleAssumed && this.login ? String(this.login).toLowerCase() : "", key: state.key, ...failed };
  }
  async accessAudit() {
    if (!this.sync && !this.syncError) await this.readSync();
    this.resolveRole();
    if (this.role === "unknown") return { pending: true };
    if (this.role !== "maintainer" || this.roleAssumed) return null;
    const path = this.teamPath("access.json");
    let who;
    try { who = await this.authorship(path); } catch { return { pending: true }; }
    if (who.untracked || !who.sha) return { enforce: false, admins: this.maintainerList() };
    const state = await this.auditFile();
    if (state === READ_FAILED) return { pending: true };
    return { path, admins: this.maintainerList(), enforce: Boolean(state?.enforce), rules: state?.rules || null, key: state?.key || "" };
  }
  async auditFile() {
    if (!this.git) return null;
    if (!this.headTops) await this.refreshHeadTops();
    const path = this.teamPath("access.json");
    let who;
    try { who = await this.authorship(path); } catch { return READ_FAILED; }
    if (who.untracked || !who.sha) return null;
    if (this.auditCache?.sha === who.sha) return this.auditCache.value;
    let text;
    try { text = await this.textAt(who.sha, path); } catch { return READ_FAILED; }
    const parsed = text == null ? null : access.parseAccess(text, { privateFolder: await this.privateFolder() });
    const value = !parsed || parsed.errors.some(item => item.path === "") ? null : { enforce: parsed.enforce, rules: parsed.rules, key: createHash("sha1").update(text).digest("hex") };
    this.auditCache = { sha: who.sha, value };
    return value;
  }
  async memberRoot() {
    if (this.memberRootCache !== undefined) return this.memberRootCache;
    let shared;
    try { shared = await this.trustedJson(this.teamPath("plugins/orbit-identity.json")); } catch { return ""; }
    this.memberRootCache = memberRootOf(shared && typeof shared === "object" ? shared : null);
    return this.memberRootCache;
  }
  maintainerList() { return [...(this.sync?.maintainers || this.trustedMaintainers())].map(login => String(login).toLowerCase()); }
  async accessFile() {
    if (!this.headTops) await this.refreshHeadTops();
    const path = this.teamPath("access.json"), trusted = this.deviceTrusted();
    let stamp = trusted ? "trusted:" : "member";
    if (trusted) { try { const stat = await this.adapter.stat(path); stamp += stat ? `${stat.mtime}:${stat.size}` : "none"; } catch { stamp += "none"; } }
    const cached = this.accessCache;
    if (cached && cached.stamp === stamp) return cached.value;
    let text;
    try { text = await this.trustedText(path); }
    catch (error) {
      this.warnOnce("access.unreadable", { path, error: scrubText(messageOf(error), [[this.adapter?.getBasePath?.(), "<vault>"]]).slice(0, 200) });
      const last = this.lastAccess || await this.lastAccessOnDevice();
      const problem = last ? t("The edit rules ({path}) could not be read; Orbit Sync keeps the rules it read last until they can be read.", { path })
        : t("The edit rules ({path}) could not be read; until they can, Orbit Sync holds no change for them.", { path });
      this.problems.set("access", problem);
      this.accessCache = undefined;
      this.accessFailed = { error: error?.code === "TIMEOUT" ? "timeout" : String(error?.name || "Error"), path, at: this.accessFailed?.at || Date.now() };
      this.accessSeen = Boolean(last?.value?.enforce);
      this.plugin.render?.();
      return last ? last.value : null;
    }
    this.accessFailed = null;
    let value = null, problem = "";
    if (text != null) {
      const parsed = access.parseAccess(text, { privateFolder: await this.privateFolder() });
      if (parsed.errors.some(item => item.path === "")) {
        problem = t("The edit rules ({path}) are invalid; until they are fixed, Orbit Sync holds no change for them.", { path });
        this.warnOnce("access.invalid-file", { path, reasons: parsed.errors.map(item => item.reason).slice(0, 5) });
      } else value = { enforce: parsed.enforce, rules: parsed.rules, key: createHash("sha1").update(text).digest("hex") };
    }
    if (problem) this.problems.set("access", problem); else this.problems.delete("access");
    const changed = !cached || cached.value?.key !== value?.key || (cached.problem || "") !== problem;
    this.accessCache = { stamp, value, problem };
    this.lastAccess = { value };
    if (!trusted) await this.keepAccessOnDevice(text);
    this.accessSeen = Boolean(value?.enforce);
    if (changed) this.plugin.render?.();
    return value;
  }
  async keepAccessOnDevice(text) {
    const engine = this.plugin.engine;
    if (typeof engine?.writeJson !== "function") return;
    const key = text == null ? "" : createHash("sha1").update(text).digest("hex");
    if (this.accessKept === key) return;
    let sha = "";
    try { sha = (await this.authorship(this.teamPath("access.json")))?.sha || ""; } catch { sha = ""; }
    try { await engine.writeJson(ACCESS_LAST, { schema: 1, sha, text: text ?? null, at: Date.now() }); this.accessKept = key; } catch {}
  }
  async lastAccessOnDevice() {
    const engine = this.plugin.engine;
    if (typeof engine?.readJson !== "function") return null;
    let kept = null;
    try { kept = (await engine.readJson(ACCESS_LAST))?.value || null; } catch { kept = null; }
    if (!kept || kept.schema !== 1 || !Object.hasOwn(kept, "text")) return null;
    if (typeof kept.text !== "string") return { value: null, device: true };
    const parsed = access.parseAccess(kept.text, { privateFolder: await this.privateFolder() });
    if (parsed.errors.some(item => item.path === "")) return { value: null, device: true };
    return { value: { enforce: parsed.enforce, rules: parsed.rules, key: createHash("sha1").update(kept.text).digest("hex") }, device: true };
  }
  async accessFallback() {
    this.resolveRole();
    if (this.role === "maintainer") return null;
    const last = this.lastAccess || await this.lastAccessOnDevice();
    if (!last?.value?.enforce) return null;
    return { rules: last.value.rules, admins: this.maintainerList(), actor: this.role === "member" && !this.roleAssumed && this.login ? String(this.login).toLowerCase() : "", key: last.value.key };
  }
  accessStatus() { return { enforce: Boolean(this.accessSeen), problem: this.problems.get("access") || "" }; }

  async syncHook(rules) {
    const maintainers = this.sync?.maintainers || this.trustedMaintainers();
    const want = rules?.gitHook && this.role === "member" ? hookScript(rules, maintainers, this.members()) : "";
    if (this.hookKey === want || this.hookBusy) return;
    const git = this.git, engine = this.plugin.engine;
    if (!git || typeof engine?.configFile !== "function") return;
    this.hookBusy = true;
    try {
      const fs = require("node:fs").promises, nodePath = require("node:path");
      await engine.locate();
      const hooksPath = (await git.text(["config", "--get", "core.hooksPath"], { ok: [0, 1] })).trim();
      if (hooksPath) { if (want) this.warnOnce("protect.hook-skipped", { reason: "core.hooksPath is set" }); this.hookKey = want; return; }
      const file = nodePath.join(nodePath.dirname(await engine.configFile()), "hooks", "pre-commit");
      let current = null;
      try { current = await fs.readFile(file, "utf8"); } catch { current = null; }
      const ours = current !== null && current.includes(HOOK_MARK);
      if (!want) { if (ours) await fs.unlink(file); this.hookKey = want; return; }
      if (current !== null && !ours) { this.warnOnce("protect.hook-skipped", { reason: "another pre-commit hook exists" }); this.hookKey = want; return; }
      if (current !== want) {
        await fs.mkdir(nodePath.dirname(file), { recursive: true });
        await fs.writeFile(file, want, { mode: 0o755 });
        await fs.chmod(file, 0o755).catch(() => {});
        try { this.log?.info?.("protect.hook-installed", { rules: rules.paths.length }, { keep: true }); } catch {}
      }
      this.hookKey = want;
    } catch (error) {
      this.warnOnce("protect.hook-failed", { error: scrubText(messageOf(error), [[this.adapter?.getBasePath?.(), "<vault>"]]).slice(0, 200) });
    } finally { this.hookBusy = false; }
  }

  async removeHook() {
    const engine = this.plugin.engine;
    if (typeof engine?.configFile !== "function") return false;
    try {
      const fs = require("node:fs").promises, nodePath = require("node:path");
      await engine.locate();
      const file = nodePath.join(nodePath.dirname(await engine.configFile()), "hooks", "pre-commit");
      const current = await fs.readFile(file, "utf8").catch(() => null);
      if (current === null || !current.includes(HOOK_MARK)) return false;
      await fs.unlink(file);
      this.hookKey = undefined;
      return true;
    } catch { return false; }
  }

  async filterCommit(entries, options = {}) {
    const list = Array.isArray(entries) ? entries : [];
    if (!this.sync) await this.readSync();
    this.resolveRole();
    if (!this.sync && this.syncError?.error === "missing") return { stage: pathsOf(list), revert: [], held: [] };
    await this.noteTops(pathsOf(list));
    const read = await this.readCached(`${this.configDir}/community-plugins.json`);
    if (Array.isArray(read)) this.sharedList = read;
    const base = { configDir: this.configDir, enabled: new Set(this.sharedList || []), untracked: options?.untracked || null, self: this.selfId, holdRevert: this.holdRevert, hold: this.rolledBack };
    if (this.role === "unknown" || this.roleAssumed) {
      const result = policy.filterPaths(list, { ...base, maintainer: true });
      const shared = path => !!policy.classify(path, this.configDir);
      return { stage: result.stage.filter(path => !shared(path)), revert: [], held: [...result.held, ...result.stage.filter(shared)] };
    }
    const maintainer = this.sync ? this.role === "maintainer" : this.deviceTrusted();
    const result = policy.filterPaths(list, { ...base, maintainer });
    if (maintainer && this.ready) {
      const lists = [`${this.configDir}/community-plugins.json`, `${this.configDir}/appearance.json`];
      const now = list.some(entry => lists.includes(typeof entry === "string" ? entry : entry?.path));
      void this.serial(() => this.updateGitignore(now));
    }
    if (this.ready && (this.buffered.length || globalThis[HANDOFF]?.length)) void this.serial(() => this.flushBuffered());
    if (maintainer && this.ready && result.stage.some(path => policy.samePath(path, policy.SYNC_FILE))) {
      void this.serial(async () => { await this.readSync(); this.resolveRole(); this.attempts.clear(); if (this.sync) await this.applyAll({ startup: false }); });
    }
    for (const path of result.held) {
      if (policy.classify(path, this.configDir)?.kind === "managed") this.problems.set(`held-${path}`, t("{path} stays on this device: only {maintainers} change the team settings.", { path, maintainers: this.maintainersLabel() || t("the maintainers") }));
    }
    if (maintainer && result.stage.includes(this.appearancePath)) {
      await this.ensureState();
      if (this.state.appearance && await this.suspendAppearance({ clear: true })) result.stage = result.stage.filter(path => path !== this.appearancePath);
    }
    if (!maintainer && this.keepsAppearance && result.revert.includes(this.appearancePath) && await this.captureAppearance() === "kept") {
      result.revert = result.revert.filter(path => path !== this.appearancePath);
      result.held.push(this.appearancePath);
    }
    for (const path of result.revert) {
      const count = (this.reverts.get(path) || 0) + 1;
      this.reverts.set(path, count);
      if (count >= MAX_ATTEMPTS) { this.holdRevert.add(path); this.problems.set(`loop-${path}`, t("{path} keeps changing on this device; Orbit Sync stopped undoing it. Restart Obsidian.", { path })); }
    }
    this.beforeRevert = new Map();
    for (const path of result.revert) {
      if (!path.endsWith(".json")) { this.beforeRevert.set(path, null); continue; }
      try { this.beforeRevert.set(path, await this.adapter.read(path)); } catch { this.beforeRevert.set(path, null); }
    }
    return result;
  }

  async afterRevert(paths) {
    if (!Array.isArray(paths) || !paths.length) return;
    const before = this.beforeRevert || new Map();
    this.beforeRevert = null;
    for (const path of paths) {
      if (this.told.has(path) || !(await this.userChange(path, before.get(path)))) continue;
      this.told.add(path);
      new Notice(t("Team settings are managed by {maintainers}; your change to {file} was undone.", { maintainers: this.maintainersLabel() || t("the maintainers"), file: path.split("/").pop() }), 8000);
    }
    this.invalidateTrust(paths);
    if (this.running && this.role === "unknown") this.resolveRole();
    if (!this.running && this.stopped) { (globalThis[HANDOFF] ||= []).push({ paths, reverted: true }); return; }
    if (!this.ready) { this.buffered.push({ paths, reverted: true }); return; }
    void this.serial(async () => { await this.flushBuffered(); await this.applyPaths(paths, { reverted: true }); }).catch(error => { this.plugin.lastError = messageOf(error); this.plugin.render?.(); });
  }

  async userChange(path, text) {
    if (text == null) return !path.endsWith(".json");
    let mine, shared;
    try { mine = JSON.parse(text); shared = JSON.parse(await this.adapter.read(path)); } catch { return true; }
    if (ALWAYS_TOLD.has(path.split("/").pop())) return !policy.same(mine, shared);
    if (!shared || typeof shared !== "object" || Array.isArray(shared) || !mine || typeof mine !== "object" || Array.isArray(mine)) return !policy.same(mine, shared);
    return Object.keys(shared).some(key => !policy.same(mine[key], shared[key]));
  }

  async verifyPulledObsidian(paths, before = "") {
    if (!Array.isArray(paths) || !paths.length) return [];
    this.invalidateTrust(paths);
    const hasConfigPaths = paths.some(p => typeof p === "string" && p.startsWith(`${this.configDir}/`));
    if (!hasConfigPaths) return [];
    if (this.git) {
      await this.ensureState();
      if ((!this.sync && !this.syncError) || paths.some(p => policy.classify(p, this.configDir)?.file === "sync")) {
        await this.readSync();
      }
    }
    const context = { signatures: new Map() };
    const rolled = [];
    for (const path of paths) {
      if (typeof path !== "string" || !path.startsWith(`${this.configDir}/`)) continue;
      const kind = policy.classify(path, this.configDir);
      if (kind?.kind === "build" && before && !this.buildBefore.has(kind.id)) this.buildBefore.set(kind.id, before);
      if (kind?.kind === "config" && kind.name === "types.json") continue;
      if (!kind && /\/plugins\/[^/]+\/data\.json$/i.test(path)) continue;
      this.rolledBack.delete(path);
      if (!this.git) continue;
      const res = await this.verifyObsidian(path, {
        context,
        allowWorktreeOverride: this.keepsAppearance && path === this.appearancePath,
      });
      if (!res.trusted && !res.deleted && (!res.untracked || res.reason === "manifest-mismatch" || res.reason === "unlisted-asset")) {
        await this.restoreTrusted(path, res.login, {
          keepLocal: !this.deviceTrusted(),
          reason: res.reason,
          context,
        });
        rolled.push(path);
      }
    }
    return rolled;
  }

  async verifyPluginBuild(id, context = null) {
    if (!this.git) return { ok: false, reason: "no-git", login: "" };
    await this.ensureState();
    if (!this.sync && !this.syncError) await this.readSync();
    const shared = await this.syncTrustHead(context);
    const ctx = shared || context || { signatures: new Map() };
    const dir = this.pluginDir(id);
    const manifests = await trust.loadManifests(this.git, this.trustedMaintainers(), this.members(), {
      manifestPaths: [this.teamPath("collaboration-plugins.json"), this.teamPath("team-plugins.json")],
      signersPaths: [this.teamPath("allowed_signers")],
      context: ctx,
    });
    if (manifests.error) return { ok: false, reason: manifests.error, login: manifests.login || "" };
    const assetNames = new Set(policy.PLUGIN_BUILD);
    for (const record of manifests.byPlugin.get(id) || []) {
      for (const name of Object.keys(record.assets || {})) assetNames.add(name);
    }
    const tracked = await trust.listHeadPathsUnder(this.git, dir, ctx);
    let ok = true, failReason = "", failLogin = "", seenAny = false;
    for (const name of assetNames) {
      const filePath = `${dir}/${name}`;
      const onDisk = await this.adapter.exists(filePath);
      const inHead = tracked.has(filePath);
      if (!onDisk && !inHead) continue;
      seenAny = true;
      const res = await this.verifyObsidian(filePath, { context: ctx, checkWorktree: true });
      if (!res.trusted && !res.deleted) {
        if (res.untracked && !inHead && !manifests.byPlugin.has(id)) continue;
        await this.restoreTrusted(filePath, res.login, { keepLocal: !this.deviceTrusted(), reason: res.reason, context: ctx });
        ok = false;
        if (!failReason) { failReason = res.reason; failLogin = res.login; }
      }
    }
    if (!seenAny) return { ok: true, missing: true };
    return ok ? { ok: true } : { ok: false, reason: failReason, login: failLogin };
  }

  async afterIntegrate(changed, before = "") {
    const paths = Array.isArray(changed) ? changed : Array.isArray(changed?.changed) ? changed.changed : [];
    if (!paths.length) return;
    this.invalidateTrust(paths);
    await this.noteTops(paths);
    if (paths.some(path => ["protection", "sync"].includes(policy.classify(path, this.configDir)?.file))) this.protectionCache = undefined;
    if (paths.some(path => ["access", "sync"].includes(policy.classify(path, this.configDir)?.file))) this.accessCache = undefined;
    if (paths.some(path => /(?:^|\/)plugins\/orbit-identity\.json$/i.test(path) || policy.classify(path, this.configDir)?.file === "sync")) this.memberRootCache = undefined;
    for (const path of paths) {
      const kind = policy.classify(path, this.configDir);
      if (!kind) continue;
      if (kind.kind === "build" && before && !this.buildBefore.has(kind.id)) this.buildBefore.set(kind.id, before);
      if (kind.kind !== "managed") this.rolledBack.delete(path);
    }
    await this.verifyPulledObsidian(paths, before);
    if (this.running && this.role === "unknown") this.resolveRole();
    if (!this.running && this.stopped) { (globalThis[HANDOFF] ||= []).push({ paths, reverted: false }); return; }
    if (!this.ready) { this.buffered.push({ paths, reverted: false }); return; }
    void this.serial(async () => {
      await this.flushBuffered();
      let list = paths;
      if (paths.includes(this.appearancePath) || this.appearanceRestored) {
        this.appearanceRestored = false;
        if (await this.ensureAppearance() && !list.includes(this.appearancePath)) list = [...list, this.appearancePath];
      }
      await this.applyPaths(list, { reverted: false });
    }).catch(error => { this.plugin.lastError = messageOf(error); this.plugin.render?.(); });
  }

  async headAppearance() {
    if (!this.git) return null;
    try {
      const headOid = trust.readHeadOidSync(this.git.cwd);
      const raw = headOid
        ? await this.textAt(headOid, this.appearancePath)
        : await this.git.text(["show", `HEAD:${this.appearancePath}`], { ok: [0] });
      if (raw == null) return null;
      const value = JSON.parse(raw);
      return value && typeof value === "object" && !Array.isArray(value) ? value : null;
    } catch { return null; }
  }
  async captureAppearance() {
    await this.ensureState();
    if (this.appearanceResetting) return "kept";
    const team = await this.headAppearance();
    if (!team) return false;
    let mine;
    try { mine = JSON.parse(await this.adapter.read(this.appearancePath)); } catch { return false; }
    if (!mine || typeof mine !== "object" || Array.isArray(mine)) return false;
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
  async keepsLocal(path) {
    if (this.rolledBack.has(path)) return true;
    if (path !== this.appearancePath || !this.keepsAppearance || !this.git) return false;
    if (!(await this.captureAppearance())) return false;
    this.appearanceRestored = true;
    return true;
  }
  async ensureAppearance() {
    const overrides = this.keepsAppearance ? policy.normalizeAppearance(this.state.appearance) : null;
    if (!overrides) return false;
    const team = await this.headAppearance();
    if (!team) return false;
    const next = policy.applyAppearance(team, overrides), disk = await readJson(this.adapter, this.appearancePath);
    if (disk !== undefined && disk !== null && policy.same(disk, next)) { this.problems.delete("appearance-loop"); return false; }
    const key = policy.stable(team);
    if (this.appearanceWrites?.team !== key) this.appearanceWrites = { team: key, count: 0 };
    if (++this.appearanceWrites.count > MAX_ATTEMPTS) {
      this.problems.set("appearance-loop", t("{path} keeps changing on this device; Orbit Sync stopped writing your appearance changes until the team's appearance changes.", { path: this.appearancePath }));
      return false;
    }
    try { await this.writeJson(this.appearancePath, next); return true; }
    catch (error) { this.problems.set("appearance-write", t("Could not update {path}: {error}", { path: this.appearancePath, error: messageOf(error) })); return false; }
  }
  async resetAppearance() {
    this.appearanceResetting = true;
    try { await this.resetTeamAppearance(); } finally { this.appearanceResetting = false; }
  }
  async suspendAppearance({ clear = false } = {}) {
    await this.ensureState();
    if (!this.state.appearance || !this.git) return false;
    let wrote = false;
    try {
      const team = await this.git.text(["show", `HEAD:${this.appearancePath}`], { ok: [0] }), disk = await this.adapter.read(this.appearancePath).catch(() => null);
      if (disk !== team) { await this.adapter.write(this.appearancePath, team); wrote = true; }
    } catch { return false; }
    if (clear) { this.state.appearance = null; this.appearanceWrites = null; await this.saveState(); }
    if (wrote && this.running) void this.serial(() => this.applyApp());
    return wrote;
  }
  async resetTeamAppearance() {
    this.state.appearance = null;
    this.appearanceWrites = null;
    this.problems.delete("appearance-loop"); this.problems.delete("appearance-write");
    await this.saveState();
    if (this.git) {
      try { await this.adapter.write(this.appearancePath, await this.git.text(["show", `HEAD:${this.appearancePath}`], { ok: [0] })); }
      catch (error) { this.problems.set("appearance-write", t("Could not put back {path}: {error}", { path: this.appearancePath, error: messageOf(error) })); }
    }
    await this.applyApp();
    this.teamSettingsChanged();
  }
  appearanceSummary() {
    const value = policy.normalizeAppearance(this.state.appearance);
    if (!value) return t("This device follows the team's appearance.");
    const parts = [];
    if (value.added.length) parts.push(t("snippets turned on: {names}", { names: value.added.join(", ") }));
    if (value.removed.length) parts.push(t("snippets turned off: {names}", { names: value.removed.join(", ") }));
    const keys = [...Object.keys(value.set), ...value.unset];
    if (keys.length) parts.push(t("own values for: {keys}", { keys: keys.join(", ") }));
    return t("This device keeps its own appearance changes ({changes}); the team's appearance applies to everything else.", { changes: parts.join("; ") });
  }

  async flushBuffered() {
    const handed = globalThis[HANDOFF] || [];
    delete globalThis[HANDOFF];
    const items = [...handed, ...this.buffered.splice(0)];
    if (!items.length) return;
    const reverted = new Set(items.filter(item => item.reverted).flatMap(item => item.paths));
    await this.applyPaths([...new Set(items.flatMap(item => item.paths))], { reverted: false, revertedPaths: reverted });
  }

  async applyPaths(paths, options) {
    const relevant = Array.isArray(paths) ? paths.filter(path => policy.classify(path, this.configDir)).length : 0;
    if (!relevant) return;
    const span = this.log?.span?.("sync.config-apply", { paths: relevant });
    try { return await this.applyPathsTimed(paths, options); } finally { span?.end?.(); }
  }
  async applyPathsTimed(paths, { reverted, revertedPaths = null }) {
    let items = paths.map(path => ({ path, kind: policy.classify(path, this.configDir) })).filter(item => item.kind);
    if (!items.length) return;
    const context = { signatures: new Map() };
    if (this.git) {
      const kept = [];
      for (const item of items) {
        if (item.kind.kind === "config" && item.kind.name === "types.json") { kept.push(item); continue; }
        if (reverted && item.kind.kind !== "build") { kept.push(item); continue; }
        if (revertedPaths?.has(item.path) && item.kind.kind !== "build") { kept.push(item); continue; }
        let who;
        try {
          who = item.kind.kind === "managed"
            ? await this.authorship(item.path, context)
            : await this.verifyObsidian(item.path, {
                context,
                allowWorktreeOverride: (this.keepsAppearance && item.path === this.appearancePath) || (this.deviceTrusted() && item.kind.kind !== "build"),
              });
        } catch (error) {
          this.problems.set(`author-${item.path}`, t("Could not check who changed {path}: {error}", { path: item.path, error: messageOf(error) }));
          continue;
        }
        this.problems.delete(`author-${item.path}`);
        if (who.trusted || who.deleted) { kept.push(item); continue; }
        if (item.kind.kind === "managed") {
          if (this.deviceTrusted()) { if (await this.restoreTrusted(item.path, who.login, { context })) kept.push(item); }
          else kept.push(item);
        } else if (!who.untracked || who.reason === "manifest-mismatch" || who.reason === "unlisted-asset") {
          const restored = await this.restoreTrusted(item.path, who.login, { keepLocal: !this.deviceTrusted(), reason: who.reason || "", context });
          if (restored && this.deviceTrusted() && who.reason !== "manifest-mismatch" && who.reason !== "unlisted-asset" && who.reason !== "untrusted-manifest") {
            kept.push(item);
          } else if (restored && item.kind.kind === "config") {
            kept.push(item);
          }
        } else {
          kept.push(item);
        }
      }
      items = kept;
    }
    const has = test => items.some(item => test(item.kind));
    if (has(kind => kind.kind === "managed" && kind.file === "sync")) {
      await this.readSync();
      this.resolveRole();
      this.attempts.clear();
      if (this.sync) await this.applyAll({ startup: false });
    }
    if (has(kind => kind.kind === "managed" && kind.file === "layout")) this.plugin.layoutSync?.teamChanged?.();
    const fresh = new Set();
    if (this.sync) {
      const names = new Set(items.filter(item => item.kind.kind === "config").map(item => item.kind.name));
      if (names.has("community-plugins.json")) for (const id of await this.applyCommunity()) fresh.add(id);
      if (names.has("core-plugins.json")) await this.applyCore();
      if (names.has("app.json") || names.has("appearance.json")) await this.applyApp();
      for (const id of new Set(items.filter(item => item.kind.kind === "managed" && item.kind.file === "plugin").map(item => item.kind.id))) {
        this.attempts.delete(id);
        await this.applySettings(id, { reverted });
      }
    }
    for (const id of new Set(items.filter(item => item.kind.kind === "build").map(item => item.kind.id))) if (!fresh.has(id)) for (const loaded of await this.onBuildChanged(id)) fresh.add(loaded);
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
    if (typeof plugins?.loadManifests !== "function") return;
    try { await plugins.loadManifests(); } catch { return; }
    const started = Math.floor(globalThis.performance?.timeOrigin || 0);
    const context = { signatures: new Map() };
    for (const [id, instance] of Object.entries(plugins.plugins || {})) {
      const disk = plugins.manifests?.[id]?.version, running = instance?.manifest?.version;
      let changed = !!(disk && running && disk !== running);
      if (!changed && id !== this.selfId && started && typeof this.adapter.stat === "function") {
        const since = loadedAt().get(id) || started;
        try { const stat = await this.adapter.stat(`${this.pluginDir(id)}/main.js`); changed = !!stat && stat.mtime > since + 2000; } catch {}
      }
      if (!changed) continue;
      const verified = await this.verifyPluginBuild(id, context);
      if (!verified.ok) continue;
      this.reloads.set(id, { settings: this.reloads.get(id)?.settings || false });
    }
  }

  async applyCommunity() {
    const context = { signatures: new Map() };
    const path = `${this.configDir}/community-plugins.json`;
    if (this.git) {
      const check = await this.verifyObsidian(path, { context, allowWorktreeOverride: this.deviceTrusted() });
      if (!check.trusted && !check.deleted && !check.untracked) {
        await this.restoreTrusted(path, check.login, { keepLocal: !this.deviceTrusted(), reason: check.reason, context });
      }
    }
    const list = await this.trustedJson(path);
    if (!Array.isArray(list)) return [];
    const verifiedList = [];
    for (const id of list) {
      if (typeof id !== "string") continue;
      const check = await this.verifyPluginBuild(id, context);
      if (check.ok) verifiedList.push(id);
    }
    this.sharedList = verifiedList;
    const result = await applyCommunityPlugins(this.app, verifiedList, { apiVersion: this.apiVersion(), self: this.selfId, failed: this.failedPlugins });
    for (const id of result.enabled) loadedAt().set(id, Date.now());
    const old = result.skipped.filter(item => item.reason === "version");
    if (old.length) {
      const text = old.map(item => t("Update Obsidian to {version} to use {plugin}.", { version: item.version, plugin: item.name })).join(" ");
      this.problems.set("plugins-version", text);
      const key = old.map(item => `${item.id}@${item.version}`).join(",");
      if (!this.state.reported[key]) { this.state.reported[key] = Date.now(); new Notice(text, 10000); }
    } else this.problems.delete("plugins-version");
    const missing = result.skipped.filter(item => item.reason === "missing").map(item => item.id);
    if (missing.length) this.pending.set("plugins-missing", t("Waiting for the files of {plugins}; they turn on when they arrive.", { plugins: missing.join(", ") }));
    else this.pending.delete("plugins-missing");
    if (result.failed.length) this.problems.set("plugins-failed", t("Could not turn on {plugins}.", { plugins: result.failed.map(item => item.id).join(", ") }));
    else this.problems.delete("plugins-failed");
    if (result.enabled.includes(GIT_PLUGIN)) await this.retakeObsidianGit();
    return result.enabled;
  }

  async applyCore() {
    const context = { signatures: new Map() };
    const path = `${this.configDir}/core-plugins.json`;
    if (this.git) {
      const check = await this.verifyObsidian(path, { context, allowWorktreeOverride: this.deviceTrusted() });
      if (!check.trusted && !check.deleted && !check.untracked) {
        await this.restoreTrusted(path, check.login, { keepLocal: !this.deviceTrusted(), reason: check.reason, context });
      }
    }
    const value = await this.trustedJson(path);
    if (value) await applyCorePlugins(this.app, value);
  }

  async applyApp() {
    const context = { signatures: new Map() };
    if (this.git) {
      for (const name of ["app.json", "appearance.json"]) {
        const path = `${this.configDir}/${name}`;
        const allowWorktreeOverride = this.deviceTrusted() || (this.keepsAppearance && name === "appearance.json");
        const check = await this.verifyObsidian(path, { context, allowWorktreeOverride });
        if (!check.trusted && !check.deleted && !check.untracked) {
          await this.restoreTrusted(path, check.login, { keepLocal: !this.deviceTrusted(), reason: check.reason, context });
        }
      }
    }
    const applied = await applyAppConfig(this.app);
    if (applied.includes("config")) this.pending.delete("app");
    else this.pending.set("app", t("Restart Obsidian to apply the shared app and appearance settings."));
  }

  apiVersion() {
    try { return require("obsidian").apiVersion || null; } catch { return null; }
  }

  pluginDir(id) {
    return this.app.plugins?.manifests?.[id]?.dir || `${this.configDir}/plugins/${id}`;
  }

  async settingsFor(id) {
    const entry = policy.policyOf(this.sync, id);
    const sharedPath = this.teamPath(`plugins/${id}.json`), localPath = `${this.pluginDir(id)}/data.json`;
    let shared;
    try { shared = await this.trustedJson(sharedPath); }
    catch (error) { return { error: t("Could not check who changed {path}: {error}", { path: sharedPath, error: messageOf(error) }) }; }
    const local = await readJson(this.adapter, localPath);
    if (shared === undefined) return { error: t("{path} is not valid JSON; the shared settings of {plugin} are not applied.", { path: sharedPath, plugin: id }) };
    if (local === undefined) return { error: t("This device's settings file of {plugin} is not valid JSON; it was left as it is.", { plugin: id }) };
    const localView = policy.project(local, entry), remoteView = shared ? policy.project(shared, entry) : null;
    let agreed = remoteView, sharedNext = null, removed = [];
    if (this.role === "maintainer" && entry.policy !== "local") {
      const chosen = remoteView ? policy.threeWay(this.state.base[id], localView, remoteView, true) : localView;
      ({ value: agreed, removed } = policy.scrub(chosen));
      if (Object.keys(agreed).length && !policy.same(agreed, remoteView)) {
        const kept = Object.fromEntries(Object.entries(shared || {}).filter(([key]) => !(key in (remoteView || {}))));
        sharedNext = { ...kept, ...agreed };
      }
    } else if (remoteView && entry.policy !== "local") {
      ({ value: agreed, removed } = policy.scrub(remoteView));
    }
    const merged = this.guardObsidianGit(id, agreed || Object.keys(entry.defaults || {}).length ? policy.merge(local, agreed || {}, entry) : local);
    return { entry, sharedPath, localPath, local, localView, agreed, sharedNext, merged, removed };
  }
  guardObsidianGit(id, merged) {
    if (id !== GIT_PLUGIN || !merged || typeof merged !== "object" || !this.plugin.syncsDevice?.()) return merged;
    const set = Object.keys(TAKEOVER).filter(key => merged[key] !== undefined);
    if (set.every(key => merged[key] === TAKEOVER[key])) return merged;
    void Promise.resolve(this.plugin.rememberObsidianGit?.(Object.fromEntries(set.map(key => [key, merged[key]])))).catch(() => {});
    return { ...merged, ...TAKEOVER };
  }
  async retakeObsidianGit() {
    try { await this.plugin.retakeObsidianGit?.(); } catch (error) { this.warnOnce("takeover.failed", { error: scrubText(messageOf(error)).slice(0, 200) }); }
  }

  async applySettings(id, { reverted = false } = {}) {
    const entry = policy.policyOf(this.sync, id);
    if (entry.policy === "local" && !Object.keys(entry.defaults || {}).length) return;
    const result = await this.settingsFor(id);
    if (result.error) { this.problems.set(`settings-${id}`, result.error); return; }
    this.problems.delete(`settings-${id}`);
    if (result.removed.length) this.problems.set(`unsafe-${id}`, t("Not shared from {plugin}: {keys} look like a device path or a secret.", { plugin: id, keys: result.removed.join(", ") }));
    else this.problems.delete(`unsafe-${id}`);
    if (result.sharedNext) await this.writeJson(result.sharedPath, result.sharedNext);
    const base = this.state.base[id];
    if (result.agreed) this.state.base[id] = result.agreed;
    if (!result.merged || policy.same(result.merged, result.local || {})) { this.attempts.delete(id); this.problems.delete(`converge-${id}`); return; }
    const tries = (this.attempts.get(id) || 0) + 1;
    this.attempts.set(id, tries);
    if (tries > MAX_ATTEMPTS) {
      this.reloads.delete(id);
      this.problems.set(`converge-${id}`, t("{plugin} keeps changing its shared settings back; Orbit Sync stopped applying them until the shared settings change.", { plugin: id }));
      return;
    }
    const drifted = this.role === "member" && base && !policy.same(result.localView, base) && !policy.same(result.localView, result.agreed);
    const plugin = this.app.plugins?.plugins?.[id];
    if (plugin && typeof plugin.onExternalSettingsChange !== "function") this.reloads.set(id, { settings: true });
    else {
      await this.writeJson(result.localPath, result.merged);
      if (plugin) { try { await plugin.onExternalSettingsChange(); } catch (error) { console.error(`Orbit Sync: ${id} settings`, error); } }
      if (id === GIT_PLUGIN) await this.retakeObsidianGit();
    }
    if (drifted && !reverted && !this.told.has(`settings:${id}`)) {
      this.told.add(`settings:${id}`);
      new Notice(t("Team settings are managed by {maintainers}; your change to {file} was undone.", { maintainers: this.maintainersLabel() || t("the maintainers"), file: id }), 8000);
    }
  }

  async onBuildChanged(id) {
    const check = await this.verifyPluginBuild(id);
    if (!check.ok) return [];
    const plugins = this.app.plugins;
    if (typeof plugins?.loadManifests === "function") await plugins.loadManifests();
    if (plugins?.plugins?.[id]) { this.reloads.set(id, { settings: this.reloads.get(id)?.settings || false }); return []; }
    return this.sync && Array.isArray(this.sharedList) && this.sharedList.includes(id) ? this.applyCommunity() : [];
  }

  onRaw(path) {
    if (!this.ready || !this.sync || typeof path !== "string") return;
    const prefix = `${this.configDir}/plugins/`;
    if (!path.startsWith(prefix) || !path.endsWith("/data.json")) return;
    const dir = path.slice(0, -"/data.json".length);
    const id = Object.values(this.app.plugins?.manifests || {}).find(manifest => manifest.dir === dir)?.id || dir.slice(prefix.length);
    if (policy.policyOf(this.sync, id).policy === "local") return;
    window.clearTimeout(this.captureTimers.get(id));
    this.captureTimers.set(id, window.setTimeout(() => {
      this.captureTimers.delete(id);
      void this.serial(async () => { await this.applySettings(id); this.scheduleReloads(); await this.saveState(); });
    }, CAPTURE_MS));
  }

  hasDrafts() {
    for (const element of document.querySelectorAll?.("textarea, input[type=text], [contenteditable=true]") || []) {
      const text = element.tagName === "TEXTAREA" || element.tagName === "INPUT" ? element.value : element.textContent;
      if (!text || !String(text).trim()) continue;
      if (!element.closest?.(`${NOTE_TEXT}, ${CORE_FIELDS}`)) return true;
    }
    return false;
  }

  idle(id) {
    if (Date.now() - this.lastInput < IDLE_MS) return false;
    if (document.querySelector(".modal-container, .menu, .suggestion-container")) return false;
    const active = document.activeElement;
    if (active && active !== document.body) {
      if (active.matches?.("input, textarea, select")) return false;
      if (active.isContentEditable && active.closest?.(".workspace-leaf-content")?.getAttribute("data-type") !== "markdown") return false;
    }
    if (this.hasDrafts()) return false;
    if (id && pluginBusy(this.app, id)) return false;
    const engine = typeof this.plugin.api?.status === "function" ? this.plugin.api.status() : null;
    return !(engine && (engine.state === "syncing" || engine.syncing === true || engine.busy === true || engine.running === true));
  }

  scheduleReloads(soon = false) {
    this.noteWaitingReloads();
    if (!this.running || !this.reloads.size) return;
    if (this.reloadTimer) { if (!soon) return; window.clearTimeout(this.reloadTimer); this.timers.delete(this.reloadTimer); this.reloadTimer = null; }
    const late = !soon && this.reloadsSince && Date.now() - this.reloadsSince >= RELOAD_LATE_MS;
    this.reloadTimer = this.later(() => { this.reloadTimer = null; void this.runReloads(); }, late ? RELOAD_SLOW_MS : RETRY_MS);
  }

  noteWaitingReloads() {
    const had = this.pending.has("reloads");
    if (!this.reloads.size) { this.reloadsSince = 0; this.pending.delete("reloads"); }
    else {
      this.reloadsSince ||= Date.now();
      if (Date.now() - this.reloadsSince >= RELOAD_LATE_MS) this.pending.set("reloads", t("Updated {plugins} load at the next pause or when Obsidian restarts.", { plugins: [...this.reloads.keys()].join(", ") }));
    }
    if (had !== this.pending.has("reloads")) this.plugin.render?.();
  }

  async runReloads() {
    if (!this.running || !this.reloads.size) return;
    if (!this.idle(null)) { this.scheduleReloads(); return; }
    const ids = [...this.reloads.keys()].sort((a, b) => this.rank(a) - this.rank(b));
    if (ids.length === 1 && ids[0] === this.selfId) { this.reloadSelf(); return; }
    const id = ids.find(item => item !== this.selfId && !pluginBusy(this.app, item));
    if (!id) { this.scheduleReloads(); return; }
    const job = this.reloads.get(id);
    this.reloads.delete(id);
    this.reloadingNow = true;
    try {
      await this.serial(async () => {
        if (!this.idle(id)) { this.reloads.set(id, job); return; }
        const tell = text => { this.problems.set(`reload-${id}`, text); if (!this.told.has(`reload:${id}:${text}`)) { this.told.add(`reload:${id}:${text}`); new Notice(text, 10000); } };
        let result;
        try { result = await reloadPlugin(this.app, id, job.settings ? () => this.writeMergedSettings(id) : null, { rollback: () => this.rollbackBuild(id) }); }
        catch (error) { result = { reloaded: Boolean(this.app.plugins?.plugins?.[id]), error: messageOf(error) }; }
        loadedAt().set(id, Date.now());
        try { this.log?.info?.("sync.plugin-reload", { plugin: id, reloaded: Boolean(result.reloaded), rolledBack: Boolean(result.rolledBack), error: result.error || undefined, between: result.betweenError ? true : undefined }, { keep: !result.reloaded || Boolean(result.rolledBack) }); } catch {}
        if (id === GIT_PLUGIN && result.reloaded) await this.retakeObsidianGit();
        if (result.reloaded && !result.rolledBack && !result.betweenError) { this.problems.delete(`reload-${id}`); this.buildBefore.delete(id); return; }
        if (result.reloaded && result.rolledBack) { tell(t("{plugin} could not load its update; its previous build runs until the next update arrives.", { plugin: id })); return; }
        const tries = (job.tries || 0) + 1;
        if (tries < RELOAD_TRIES) this.reloads.set(id, { settings: job.settings, tries });
        tell(t("Could not reload {plugin}: {error}", { plugin: id, error: result.betweenError || result.error || "load" }));
      });
    } finally {
      this.reloadingNow = false;
      this.reloadSettledAt = Date.now();
    }
    this.scheduleReloads();
  }
  async rollbackBuild(id) {
    const before = this.buildBefore.get(id), git = this.git;
    if (!before || !git) return false;
    const dir = this.pluginDir(id);
    let main = false;
    for (const name of policy.PLUGIN_BUILD) {
      const path = `${dir}/${name}`;
      const result = await git.run(["show", `${before}:${path}`], { ok: [0, 128] });
      if (result.code !== 0) continue;
      const bytes = result.stdout, buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      if (typeof this.adapter.writeBinary === "function") await this.adapter.writeBinary(path, buffer); else await this.adapter.write(path, bytes.toString("utf8"));
      this.rolledBack.add(path);
      if (name === "main.js") main = true;
    }
    try { this.log?.warn?.("sync.build-rolled-back", { plugin: id, restored: main }); } catch {}
    return main;
  }
  rank(id) {
    if (id === this.selfId) return 1000;
    const index = RELOAD_FIRST.indexOf(id);
    return index >= 0 ? index : 100;
  }

  async writeMergedSettings(id) {
    const result = await this.settingsFor(id);
    if (result.error || !result.merged || policy.same(result.merged, result.local || {})) return;
    await this.writeJson(result.localPath, result.merged);
  }

  reloadSelf() {
    const app = this.app, id = this.selfId;
    this.reloads.delete(id);
    const failed = t("Orbit Sync could not restart after an update; Obsidian Git syncs this device again. Restart Obsidian.");
    void this.saveState().finally(() => {
      window.setTimeout(async () => {
        let ok = false;
        try {
          globalThis[RELOADING] = Date.now();
          await app.plugins.disablePlugin(id);
          if (typeof app.plugins.loadManifests === "function") await app.plugins.loadManifests();
          ok = await app.plugins.enablePlugin(id);
        } catch (error) { console.error("Orbit Sync: reload", error); ok = false; }
        if (!ok) {
          try {
            if (await this.rollbackBuild(id)) {
              if (typeof app.plugins.loadManifests === "function") await app.plugins.loadManifests();
              ok = Boolean(await app.plugins.enablePlugin(id));
              if (ok) new Notice(t("{plugin} could not load its update; its previous build runs until the next update arrives.", { plugin: id }), 10000);
            }
          } catch (error) { console.error("Orbit Sync: rollback", error); ok = false; }
        }
        delete globalThis[RELOADING];
        if (ok) return;
        try { await require("./takeover").restoreObsidianGit(app); } catch (error) { console.error("Orbit Sync: restoring Obsidian Git", error); }
        new Notice(failed, 0);
      }, 50);
    });
  }

  startup() {
    if (globalThis[STARTUP_DONE] || !this.running) return;
    globalThis[STARTUP_DONE] = true;
    const values = {};
    if (this.login) {
      values.login = this.login;
      const label = this.members().find(member => member.id === this.login)?.label;
      if (label) values.alias = label;
    }
    this.later(() => {
      if (!this.running) return;
      void (async () => {
        try { await this.plugin.layoutSync?.startup?.(); } catch (error) { console.error("Orbit Sync: layout", error); }
        if (this.running && this.sync?.startup?.length) await runStartup(this.app, policy.resolveStartup(this.sync.startup, values));
      })();
    }, 1500);
  }

  async updateGitignore(now = false) {
    if (!this.running || this.role !== "maintainer" || !this.sync) return false;
    if (!now && Date.now() - (this.gitignoreAt || 0) < GITIGNORE_EVERY_MS) return false;
    this.gitignoreAt = Date.now();
    try {
      const dir = this.configDir, path = ".gitignore";
      const text = (await this.adapter.exists(path)) ? await this.adapter.read(path) : "";
      const plugins = await this.readCached(`${dir}/community-plugins.json`), appearance = await this.readCached(`${dir}/appearance.json`);
      const block = policy.gitignoreBlock({ configDir: dir, plugins: [...(Array.isArray(plugins) ? plugins : []), this.selfId],
        theme: typeof appearance?.cssTheme === "string" ? appearance.cssTheme : "", snippets: Array.isArray(appearance?.enabledCssSnippets) ? appearance.enabledCssSnippets : [] });
      const current = text.replace(/\r\n/g, "\n"), next = policy.withGitignoreBlock(current, block, dir);
      if (next === current) { this.problems.delete("gitignore"); return false; }
      const old = policy.splitGitignore(current, dir).block, times = old ? (this.gitignoreSeen.get(old) || 0) + 1 : 0;
      if (old) this.gitignoreSeen.set(old, times);
      if (times > 2) {
        this.problems.set("gitignore", t("Another device keeps rewriting Orbit Sync's block in .gitignore; update Orbit Sync on every maintainer device."));
        this.warnOnce("gitignore.contested", { times });
        return false;
      }
      this.problems.delete("gitignore");
      await this.adapter.write(path, next);
      this.plugin.engine?.touch();
      return true;
    } catch (error) {
      this.problems.set("gitignore", t("Could not update {path}: {error}", { path: ".gitignore", error: messageOf(error) }));
      return false;
    }
  }

  async cleanup({ dryRun = true } = {}) {
    const items = [], now = Date.now();
    try {
      const engine = this.plugin.engine;
      if (typeof engine?.configFile === "function" && this.role !== "unknown" && !this.roleAssumed) {
        const fs = require("node:fs").promises, nodePath = require("node:path");
        await engine.locate();
        const file = nodePath.join(nodePath.dirname(await engine.configFile()), "hooks", "pre-commit");
        const current = await fs.readFile(file, "utf8").catch(() => null), parsed = await this.protectionFile();
        const wanted = this.role === "member" && this.plugin.syncsDevice?.() && parsed && parsed !== READ_FAILED && parsed.gitHook;
        if (current !== null && current.includes(HOOK_MARK) && parsed !== READ_FAILED && !wanted) {
          items.push({ kind: "hook", path: ".git/hooks/pre-commit", bytes: Buffer.byteLength(current, "utf8") });
          if (!dryRun) await this.removeHook();
        }
      }
    } catch {}
    const walk = async (folder, depth) => {
      let listed;
      try { listed = await this.adapter.list(folder); } catch { return; }
      for (const path of listed.files || []) {
        const match = CONFLICT_COPY.exec(path);
        if (!match || now - Date.parse(`${match[1]}-${match[2]}-${match[3]}T00:00:00`) <= KEEP_DAYS * DAY) continue;
        let bytes = 0;
        try { bytes = (await this.adapter.stat(path))?.size || 0; } catch { bytes = 0; }
        items.push({ kind: "copy", path, bytes });
        if (!dryRun) { try { await this.adapter.remove(path); } catch (error) { items.at(-1).error = String(error?.code || "error"); } }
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
    this.stateLoading ||= (async () => { this.state = await this.loadState(); })();
    await this.stateLoading;
  }
  async loadState() {
    const value = await readJson(this.adapter, this.stateFile);
    return value && value.schema === 1 ? { schema: 1, base: value.base || {}, reported: value.reported || {}, maintainers: Array.isArray(value.maintainers) ? value.maintainers : null,
      appearance: policy.normalizeAppearance(value.appearance) }
      : { schema: 1, base: {}, reported: {}, maintainers: null, appearance: null };
  }
  async saveState() {
    try { await this.writeJson(this.stateFile, this.state); } catch (error) { console.error("Orbit Sync: state", error); }
  }
  async writeJson(path, value) {
    const text = policy.formatJson(value, !path.startsWith(`${this.configDir}/`));
    try { if (await this.adapter.exists(path) && await this.adapter.read(path) === text) return; } catch {}
    const folder = path.split("/").slice(0, -1).join("/");
    if (folder && !(await this.adapter.exists(folder))) await this.adapter.mkdir(folder);
    await this.adapter.write(path, text);
  }

  status() {
    const problems = [...this.problems.values()], pending = [...this.pending.values()];
    if (this.reloads.size && !this.pending.has("reloads")) pending.push(t("Reloading {plugins} when you pause.", { plugins: [...this.reloads.keys()].join(", ") }));
    if (!this.running) return { state: "off", message: t("Team settings are not running."), problems, pending };
    if (this.syncError?.error === "missing") return { state: "off", message: t("This vault shares no Obsidian settings ({path} is missing).", { path: this.teamPath("sync.json") }), problems, pending };
    if (this.syncError?.error === "newer") return { state: "update-needed", message: t("Update Orbit Sync to read the team settings (format {schema}).", { schema: this.syncError.schema }), problems, pending };
    if (this.syncError) return { state: "problem", message: problems[0] || t("The team settings cannot be read."), problems, pending };
    const message = this.role === "maintainer" ? t("You maintain the team settings: changes on this device are shared.")
      : this.role === "member" ? t("This device follows the team settings managed by {maintainers}.", { maintainers: this.maintainersLabel() || t("the maintainers") })
        : t("Waiting for Orbit Identity before applying team settings.");
    return { state: problems.length ? "problem" : pending.length ? "pending" : "ok", message, problems, pending };
  }

  renderSettings(containerEl) {
    const section = containerEl.createDiv({ cls: "orbit-sync-config" });
    const render = () => {
      section.empty();
      new Setting(section).setName(t("Team settings")).setHeading();
      const status = this.status();
      new Setting(section).setName(status.message)
        .setDesc(t("Obsidian settings, plugin settings, the sidebar layout, themes, snippets, enabled plugins and plugin builds come from Git. Identity and device bindings stay on this device; read marks and open tabs follow your account."));
      for (const text of [...status.problems, ...status.pending]) section.createEl("p", { text, cls: "setting-item-description orbit-sync-config-note" });
      if (!this.sync) return;
      new Setting(section).setName(t("Apply team settings now")).setDesc(t("Applies the shared settings again without restarting Obsidian."))
        .addButton(button => button.setButtonText(t("Apply")).onClick(async () => {
          button.setDisabled(true);
          this.attempts.clear();
          try { await this.serial(() => this.applyAll({ startup: false })); } finally { render(); }
        }));
      if (this.keepsAppearance) {
        const own = !!policy.normalizeAppearance(this.state.appearance);
        new Setting(section).setName(t("Appearance")).setDesc(this.appearanceSummary())
          .addButton(button => button.setButtonText(t("Use the team's appearance")).setDisabled(!own).onClick(async () => {
            button.setDisabled(true);
            try { await this.serial(() => this.resetAppearance()); } finally { render(); }
          }));
      }
      if (this.role !== "maintainer") return;
      new Setting(section).setName(t("Share this device's plugin settings now")).setDesc(t("Writes the shared part of each plugin's settings to {path}.", { path: this.teamPath("plugins") }))
        .addButton(button => button.setButtonText(t("Share")).onClick(async () => {
          button.setDisabled(true);
          try { await this.serial(async () => { for (const id of Object.keys(this.sync.plugins)) await this.applySettings(id); await this.saveState(); }); } finally { render(); }
        }));
    };
    render();
  }
}

module.exports = { ConfigSync };
