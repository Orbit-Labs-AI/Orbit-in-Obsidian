"use strict";

// Shared Obsidian configuration through Git (R6). Obsidian's own files (app.json, appearance.json, the enabled plugin
// lists, hotkeys, property types, core plugin settings, themes, snippets and plugin builds) are tracked as they are.
// Plugin settings mix team and device values, so tools/obsidian/sync.json names each plugin's policy and
// tools/obsidian/plugins/<id>.json holds the shared values, merged into each device's data.json. Only the maintainers
// named in sync.json change the team configuration; on other devices a local change to a tracked file is undone and
// the shared state applied again. Everything applies live; a plugin whose build changed reloads when the user is idle.
// Exception: a member's change to appearance.json stays on the device as appearance overrides (config-state.json),
// laid over each team version; it is never committed.
//
// Author guard (trust.js): a change to team configuration counts only when the commits that wrote the file are the
// maintainers' (login from the GitHub noreply address; Identity's members map other addresses). Merge commits never
// count, and a member's change that no maintainer's commit of the file builds on makes the file untrusted. Other devices
// read the last maintainer-written version of the shared files and do not apply other changes live; a maintainer's
// device puts the last maintainer-written version back, as an ordinary synced change, and says so once.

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
// After a failed read of protection.json the next try waits this long (1, 5, then every 15 minutes).
const PROTECTION_RETRY_MS = [60000, 300000, 900000];
// Keep team layout capture quiet while deferred plugin views settle after a reload.
const RELOAD_QUIET_MS = 10000;
const { scrubText } = require("./engine");
// protectionFile() and auditFile() when Git could not read the file (not the same as a missing file).
const READ_FAILED = Symbol("protection read failed");
// The rules this member's device read last, with the commit they came from (device-local, in the Git folder): a Git
// failure at the first read of a session keeps them instead of holding nothing. Only a read that succeeded is kept
// there (a file absent from the maintainers' commit counts: it is "no rules"); a failed read never is.
const ACCESS_LAST = "orbit-sync/access-last.json";
const { memberRootOf } = require("./access-guard");

const STATE_FILE = "config-state.json";
const IDLE_MS = 5000, RETRY_MS = 3000, CAPTURE_MS = 2000, ROLE_POLL_MS = 2000, ROLE_WAIT_MS = 120000, GITIGNORE_EVERY_MS = 30000;
// Reloads that still wait after RELOAD_LATE_MS (a plugin view in front all day) are looked at this often instead of
// every RETRY_MS, and at once when another tab comes to the front.
const RELOAD_SLOW_MS = 15000;
// A plugin whose update did not load is tried this many times before the panel only reports it.
const RELOAD_TRIES = 3;
const GIT_PLUGIN = "obsidian-git";
// Build files that a failed update was rolled back to: they differ from HEAD on purpose and are neither committed nor
// undone until the next update arrives. Shared across Orbit Sync's own reload in this window.
const ROLLED_BACK = Symbol.for("orbit-sync.rolled-back");
// A conflict copy's name: "<name> (conflict <login> <YYYY-MM-DD HHmm>)<ext>" (merge.js copyPath).
const CONFLICT_COPY = /\(conflict [^()]+ (\d{4})-(\d{2})-(\d{2}) \d{4}\)(?:\.[^/]*)?$/;
// Convergence guard: a plugin that rewrites its shared settings on load, or a file that keeps coming back after an
// undo, is left alone after this many attempts until the shared state changes.
const MAX_ATTEMPTS = 3;
// Whole files that hold personal-looking choices (dark mode, fonts, hotkeys): undoing a member's change is always said.
const ALWAYS_TOLD = new Set(["app.json", "appearance.json", "hotkeys.json"]);
// Orbit Identity first: the other Orbit plugins reacquire its API when it reloads.
const RELOAD_FIRST = ["orbit-identity"];
// Reloads that waited this long get their own line in the status panel.
const RELOAD_LATE_MS = 120000;
// Obsidian's own fields, which hold a file name, a property or a search term and never unsaved plugin text (Obsidian
// 1.14 app.js): the tab header title and the inline title (both contenteditable file names, the inline title outside the
// note editor in Reading view), the Properties editor (key inputs, text inputs, contenteditable value and list fields)
// and the in-note find and replace bar. A plugin reload leaves them alone, so they never hold a reload back.
const CORE_FIELDS = ".view-header-title, .inline-title, .metadata-container, .document-search-container";
// A note's own text: the content of a note editor, with the table cells and embeds inside it. Plugin UI that sits in
// the editor's scroller beside the text (the Orbit Comments margin and its composers) is not note text.
const NOTE_TEXT = ".markdown-source-view .cm-content";
// Survives Orbit Sync's own reload in this window, so startup views open once per Obsidian session.
const STARTUP_DONE = Symbol.for("orbit-sync.startup-done");
const RELOADING = Symbol.for("orbit-sync.reloading");
// Pulls that reach an instance already stopped (a cycle overlapping Orbit Sync's own reload) wait here for the next one.
const HANDOFF = Symbol.for("orbit-sync.config-handoff");
// When this window loaded each plugin that Orbit Sync reloaded; plugins loaded at startup count from the window's start.
const LOADED_AT = Symbol.for("orbit-sync.loaded-at");
const loadedAt = () => (globalThis[LOADED_AT] ||= new Map());

const TRUST_AUTHORITY_NAMES = new Set(["sync.json", "allowed_signers", "collaboration-plugins.json", "team-plugins.json"]);
const messageOf = error => String(error?.message || error || "");
const pathsOf = entries => (Array.isArray(entries) ? entries : []).map(entry => typeof entry === "string" ? entry : entry?.path).filter(path => typeof path === "string");

class ConfigSync {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.sync = null;           // Parsed sync.json, or null.
    this.syncError = null;      // { error: "missing" | "invalid" | "newer", … }
    this.role = "unknown";      // "maintainer" | "member" | "unknown" (Orbit Identity has no actor yet).
    this.roleAssumed = false;   // "member" only because no account could be found (waitForRole): nothing is ever undone.
    this.buildBefore = new Map(); // plugin ID → the commit before the pull that changed its build (for a rollback)
    this.rolledBack = (globalThis[ROLLED_BACK] ||= new Set());
    this.gitignoreSeen = new Map(); // block text this device replaced → how often, this session
    this.login = null;
    this.sharedList = null;     // community-plugins.json as last read.
    this.failedPlugins = new Map();
    this.state = { schema: 1, base: {}, reported: {}, maintainers: null, appearance: null };
    this.appearanceRestored = false; // the engine put appearance.json back to HEAD for a pull (keepsLocal)
    this.appearanceWrites = null;   // { team, count }: effective appearance writes for one team version
    this.problems = new Map();  // key → translated message
    this.pending = new Map();
    this.reloads = new Map();   // plugin ID → { settings: boolean }
    this.reloadingNow = false;
    this.reloadSettledAt = 0;
    this.captureTimers = new Map();
    this.timers = new Set();
    this.reloadTimer = null;
    this.reloadsSince = 0;      // when the waiting reloads started waiting
    this.buffered = [];         // [{ paths, reverted }] that arrived before start or while the role was unknown
    this.attempts = new Map();  // plugin ID → settings applies without a shared change
    this.reverts = new Map();   // path → undo count this session
    this.holdRevert = new Set();
    this.told = new Set();      // what was announced this session
    this.trustCache = new Map();
    this.trustAuthorityKey = "";
    this.beforeRevert = null;
    this.lastInput = 0;
    this.running = false;
    this.queue = Promise.resolve();
    this.headTops = null;       // HEAD's top-level names (the spelling Git commands need), refreshed when they change
    this.fileCache = new Map(); // path → { key: mtime and size, value }: configuration files are parsed again only after a change
    this.protectionCache = undefined; // parsed protection.json, null without one; undefined: read it next time
    this.accessCache = undefined; // { stamp, value, problem }: access.json as this device may believe it; undefined: read it next time
    this.accessFailed = null;     // { error, path, at } while the last read of access.json failed (access() hands it to the engine)
    this.warned = new Set();
  }
  get log() { return this.plugin.log || null; }

  // ---- Paths: <tools>/obsidian as Git and this vault spell it ----

  // A file in the team configuration folder, spelled as HEAD spells the tools folder (Git commands need the exact name),
  // else as the disk does (Tools/ or tools/; vault-paths.js), else the current name. Never a second folder that differs
  // only in case.
  teamPath(file) { return `${resolveTop([...(this.headTops || []), ...rootNames(this.app)], "tools")}/${TEAM_CONFIG}/${file}`; }
  async refreshHeadTops() {
    if (!this.git) return;
    try { this.headTops = await this.git.fields(["ls-tree", "-z", "--name-only", "HEAD"], { ok: [0, 128] }); } catch { /* Keep the last names. */ }
  }
  // Paths whose first segment is an agent folder in a spelling HEAD did not have: the cached names are read again.
  async noteTops(paths) {
    const known = new Set(this.headTops || []);
    if (!this.headTops || (paths || []).some(path => { const top = String(path).split("/")[0]; return agentFolderOf(top) && !known.has(top); })) await this.refreshHeadTops();
  }
  // A JSON file of the configuration folder, parsed again only when its modification time or size changed.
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
    try { this.log?.warn?.(event, data); } catch { /* Diagnostics only. */ }
  }

  get configDir() { return this.app.vault.configDir || ".obsidian"; }
  get adapter() { return this.app.vault.adapter; }
  get selfId() { return this.plugin.manifest?.id || "orbit-sync"; }
  get stateFile() { return `${this.plugin.manifest?.dir || `${this.configDir}/plugins/${this.selfId}`}/${STATE_FILE}`; }
  // The engine's Git (run/text through execFile); null while the engine is off, and then the author guard is off too.
  get git() { const git = this.plugin.engine?.git; return git && typeof git.text === "function" && typeof git.run === "function" ? git : null; }
  get ready() { return this.running && this.role !== "unknown"; }
  get appearancePath() { return `${this.configDir}/appearance.json`; }
  // A member device with a managed description keeps its own appearance changes (appearance overrides).
  // Only while Orbit Sync commits for this device: Obsidian Git would commit the effective file as the team's.
  get keepsAppearance() { return this.role === "member" && !!this.sync && !!this.plugin.local?.enabled && !this.plugin.local?.letObsidianGit && this.plugin.engine?.state?.state !== "unsupported"; }

  // Serializes every apply, capture and reload so two never touch the same files at once.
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
    // A plugin whose view was in front held its reload back: when another tab comes to the front it can go.
    this.leafRef = this.app.workspace.on("active-leaf-change", () => { if (this.reloads.size && Date.now() - (this.reloadsSince || 0) >= RELOAD_LATE_MS) this.scheduleReloads(true); });
    await this.ensureState();
    await this.refreshHeadTops();
    await this.serial(async () => {
      // The login first: a maintainer's device reads its own working copy of the description.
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

  // Everything that needs the role: the full apply, what arrived meanwhile, builds that changed under running plugins,
  // and the startup views.
  async begin() {
    // A maintainer's appearance is the team's: overrides kept while this device was a member's no longer apply.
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
    // What this instance buffered goes to the next one (Orbit Sync's own reload).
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

  // ---- Trust: who may change team configuration ----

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

  // { trusted, login, sha, untracked }: whether the committed content of a path is the maintainers' (trust.js: DAG +
  // allowed_signers), and the last maintainer commit of it. Cached until the next pull or undo.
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
  // The text of a shared file this device may use: never reads untrusted disk without Git, and checks authorship first.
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
  // `path` in commit `sha` as text, or null when Git's own answer is that the commit has no such path (ls-tree lists
  // nothing for it). Every other failure throws. The Git wrapper never returns output that was cut short: a kill, a
  // timeout or a full buffer rejects.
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
      try { listed = await this.git.text(["ls-tree", "-z", "--name-only", sha, "--", path], { ok: [0] }); } catch { /* The read failed; the first error says why. */ }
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
  // Puts back the last verified maintainer version on disk (or removes an untrusted file with no safe history). On
  // member devices (or when HEAD itself holds an invalid manifest artifact), keeps the rollback local via this.rolledBack
  // so protected paths are never committed, pushed, or reverted back to the untrusted HEAD.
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

  // ---- Shared description and role ----

  async readSync() {
    // Git commands need HEAD's spelling of the tools folder: read it first, so a renamed folder never reads as "missing"
    // (which would share every Obsidian file).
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
      // Fail closed: keep the last description read this session, else treat it as unreadable (never as missing).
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
    // A maintainer-written description names the maintainers that later changes are checked against.
    if (policy.stable(this.state.maintainers) !== policy.stable(parsed.maintainers)) { this.state.maintainers = parsed.maintainers; this.trustCache.clear(); this.protectionCache = undefined; this.accessCache = undefined; this.auditCache = undefined; this.memberRootCache = undefined; }
  }

  resolveRole() {
    const api = this.app.plugins?.plugins?.["orbit-identity"]?.api;
    // While Orbit Identity reloads its API is gone for a moment: keep the login already known.
    const login = (typeof api?.getActor === "function" ? api.getActor() : null) || this.login;
    this.login = login || null;
    const maintainers = this.sync?.maintainers || this.trustedMaintainers(), before = this.role;
    if (login) { this.role = maintainers.includes(String(login).toLowerCase()) ? "maintainer" : "member"; this.roleAssumed = false; this.problems.delete("role"); }
    else if (this.role !== "member") this.role = "unknown";
    if (before !== this.role) this.teamSettingsChanged();
  }

  // ---- What the team manages (api.teamSettings) ----

  // { managed, editable, maintainers, local } for one plugin: managed = sync.json gives it a shared policy; editable =
  // this device may change those settings (a maintainer, or the plugin is not managed); local = the key paths that stay
  // on each device. Plugins keep a member's view-option clicks in memory instead of saving them.
  teamSettings(id) {
    const entry = policy.policyOf(this.sync, id), managed = Boolean(this.sync) && entry.policy !== "local";
    return { managed, editable: !managed || this.role === "maintainer", maintainers: [...(this.sync?.maintainers || this.trustedMaintainers())],
      local: [...(entry.local || [])], policy: entry.policy, ...(entry.policy === "keys" ? { keys: [...(entry.keys || [])] } : {}) };
  }
  teamSettingsChanged() {
    window.clearTimeout(this.teamTimer);
    this.teamTimer = window.setTimeout(() => { try { this.app.workspace.trigger("orbit-sync:team-settings"); } catch { /* Nobody listens. */ } }, 50);
  }

  // Orbit Identity names the actor after its first Git check. Until then nothing under the shared patterns is committed
  // or undone; without an actor after two minutes this device follows the team settings as a member. That role is only
  // assumed (roleAssumed): the device may be a maintainer's whose account could not be found, so the team settings apply
  // to it, but its own changes to team files and to protected paths are held and never undone or restored.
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

  // Without an Identity actor: the GitHub noreply address in this repository's Git configuration names the login.
  async loginFromGit() {
    if (!this.git) return;
    try {
      const email = (await this.git.text(["config", "user.email"], { ok: [0, 1] })).trim();
      const match = NOREPLY.exec(email);
      if (!match) return;
      this.login = match[1].toLowerCase();
      this.resolveRole();
    } catch { /* Stays unknown; the caller falls back to member. */ }
  }

  maintainersLabel() {
    return (this.sync?.maintainers || this.trustedMaintainers()).map(login => `@${login}`).join(", ");
  }

  // ---- Protected paths (protection.js) ----

  // The rules for this device's next commit: null on a maintainer's device or without a usable protection.json (no
  // protection, a diagnostics warning). { rules, hold: true } while the role is not known yet: protected changes are then
  // held, never restored. Read through trustedText, so only a maintainer's version of the file counts.
  async protection() {
    if (!this.sync && !this.syncError) await this.readSync();
    this.resolveRole();
    if (this.role === "maintainer") { void this.syncHook(null); return null; }
    const parsed = await this.protectionFile();
    // The file could not be read (a Git failure): fail closed. The last rules read this session hold their paths; with
    // none read yet, every change waits for the next cycle.
    if (parsed === READ_FAILED) {
      return { rules: rulesFor(this.lastProtection || FALLBACK, this.login), hold: true, reason: "protection rules could not be read; held for safety" };
    }
    const rules = parsed ? rulesFor(parsed, this.login) : null;
    if (this.role === "member" && !this.roleAssumed) void this.syncHook(rules);
    // Held, never restored, while the role is unknown or only assumed.
    return rules ? { rules, hold: this.role !== "member" || this.roleAssumed } : null;
  }
  // The vault's private top-level folder from protection.json (`privateFolder`), on every device and role, or "" without
  // a usable file: Orbit Sync moves the files that Git ignores into it (engine.js sortPrivate).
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
    // A failed read is not tried again before its backoff ends.
    if (this.protectionRetryAt && Date.now() < this.protectionRetryAt) return READ_FAILED;
    if (!this.headTops) await this.refreshHeadTops();
    const path = this.teamPath("protection.json");
    let text;
    try { text = await this.trustedText(path); }
    catch (error) {
      this.warnOnce("protect.unreadable", { path, error: scrubText(messageOf(error), [[this.adapter?.getBasePath?.(), "<vault>"]]).slice(0, 200) });
      this.protectionFailures = (this.protectionFailures || 0) + 1;
      this.protectionRetryAt = Date.now() + PROTECTION_RETRY_MS[Math.min(this.protectionFailures, PROTECTION_RETRY_MS.length) - 1];
      // Only members' changes wait; a maintainer's device reads the file for the private folder alone.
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

  // ---- Edit rules (access.json; Orbit Collab 0.1.0-dev.6) ----

  // The rules for this device's next commit (engine-access.js holdAccess): { rules, admins, actor, key }, or null when
  // nothing is held for them: on a maintainer's device (the trust list that decides who changes team files), while
  // `enforce` is off, and without a usable file. A missing file means no rules; an unreadable or invalid one fails open
  // with a status problem that names it, never closed: a broken rules file must not stop the team's sync. `actor` is ""
  // while the device's account is not known (the engine then holds a change only where the rules keep some members out).
  // After a failed read the answer carries `readError` ({ error, path, at }; with `rules: null` when no rules were read
  // before): the rules decided by accessFile stay in force, and the engine names the failure (accessError "read").
  async access() {
    if (!this.sync && !this.syncError) await this.readSync();
    this.resolveRole();
    if (this.role === "maintainer") return null;
    const state = await this.accessFile();
    const failed = this.accessFailed ? { readError: { ...this.accessFailed } } : null;
    if (!state?.enforce) return failed ? { rules: null, ...failed } : null;
    return { rules: state.rules, admins: this.maintainerList(), actor: this.role === "member" && !this.roleAssumed && this.login ? String(this.login).toLowerCase() : "", key: state.key, ...failed };
  }
  // For the audit of pulled commits on a maintainer's device (engine-access.js checkCrossed): null on a member's device
  // (or one whose role is only assumed), { pending: true } while the role is not known yet or Git could not tell which
  // version is the maintainers' (the audit waits and keeps its cursor), { enforce: false, admins } while no maintainer
  // ever committed the file, else { path, admins, enforce, rules, key }: the engine judges each commit by the
  // maintainers' version among its ancestors (rulesByCommit), and enforce/rules are the current one. Only maintainers'
  // commits of access.json count (trust.js), as on members' devices: a member's version that a pull just wrote into this
  // device's working copy never judges.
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
    // Absent from the maintainers' last commit of it (they deleted it): no rules, not a failed read that keeps the audit
    // waiting.
    let text;
    try { text = await this.textAt(who.sha, path); } catch { return READ_FAILED; }
    const parsed = text == null ? null : access.parseAccess(text, { privateFolder: await this.privateFolder() });
    const value = !parsed || parsed.errors.some(item => item.path === "") ? null : { enforce: parsed.enforce, rules: parsed.rules, key: createHash("sha1").update(text).digest("hex") };
    this.auditCache = { sha: who.sha, value };
    return value;
  }
  // The team's member root for the Board's pages (access-guard.js boardPage): Identity's shared `memberRoot` setting as
  // the maintainers last committed it (plugins/orbit-identity.json, read like every shared settings file), checked as
  // member-folders.js layoutOf checks it; "" while Git cannot tell (the Board's pages are then judged like any note).
  async memberRoot() {
    if (this.memberRootCache !== undefined) return this.memberRootCache;
    let shared;
    try { shared = await this.trustedJson(this.teamPath("plugins/orbit-identity.json")); } catch { return ""; }
    this.memberRootCache = memberRootOf(shared && typeof shared === "object" ? shared : null);
    return this.memberRootCache;
  }
  maintainerList() { return [...(this.sync?.maintainers || this.trustedMaintainers())].map(login => String(login).toLowerCase()); }
  // access.json as this device may believe it, parsed once per change: { enforce, rules, key } or null. On a member's
  // device that is the version the last maintainer commit wrote (trustedText reads it from Git with `git show`), never
  // the working copy: editing the local file grants nothing, and a member's commit of it counts for nothing either. The
  // parse is kept until a pull changes the file or the maintainers change (afterIntegrate, readSync). A maintainer's
  // device reads its own working copy (what Identity just wrote there) and parses it again when its time or size changes.
  // A failed read (any Git failure; trustedText tells it apart from a file absent in the maintainers' commit) says
  // nothing about the file: the rules read last in this session stay in force (as protection() keeps its last rules),
  // else the ones kept on this device; nothing is stored, the failure is named (accessFailed, which access() hands to
  // the engine), and the next commit step reads again. Only without any rules read yet does nothing get held; a missing
  // or invalid file fails open.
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
      // A file-level error (not JSON, another schema, a bad `enforce` or `rules`, too large, too many rules) leaves no
      // rules; one invalid rule is only skipped (Identity reports those).
      if (parsed.errors.some(item => item.path === "")) {
        problem = t("The edit rules ({path}) are invalid; until they are fixed, Orbit Sync holds no change for them.", { path });
        this.warnOnce("access.invalid-file", { path, reasons: parsed.errors.map(item => item.reason).slice(0, 5) });
      } else value = { enforce: parsed.enforce, rules: parsed.rules, key: createHash("sha1").update(text).digest("hex") };
    }
    if (problem) this.problems.set("access", problem); else this.problems.delete("access");
    const changed = !cached || cached.value?.key !== value?.key || (cached.problem || "") !== problem;
    this.accessCache = { stamp, value, problem };
    // What a later Git failure keeps, in this session and on this device (a missing or invalid file is kept as "no rules").
    this.lastAccess = { value };
    if (!trusted) await this.keepAccessOnDevice(text);
    this.accessSeen = Boolean(value?.enforce);
    if (changed) this.plugin.render?.();
    return value;
  }
  // The rules text this member's device read last, with the maintainers' commit it came from, in
  // .git/orbit-sync/access-last.json (written through the engine's atomic writer, only when it changed).
  async keepAccessOnDevice(text) {
    const engine = this.plugin.engine;
    if (typeof engine?.writeJson !== "function") return;
    const key = text == null ? "" : createHash("sha1").update(text).digest("hex");
    if (this.accessKept === key) return;
    let sha = "";
    try { sha = (await this.authorship(this.teamPath("access.json")))?.sha || ""; } catch { sha = ""; }
    try { await engine.writeJson(ACCESS_LAST, { schema: 1, sha, text: text ?? null, at: Date.now() }); this.accessKept = key; } catch { /* Kept at the next read. */ }
  }
  // The rules kept on this device by keepAccessOnDevice, parsed: { value, device: true }, or null without any.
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
  // For the engine's error path (engine.js accessStep): the rules this device read last, in this session or kept on the
  // device, without any Git process; null on a maintainer's device, while they are not enforced, or without any.
  async accessFallback() {
    this.resolveRole();
    if (this.role === "maintainer") return null;
    const last = this.lastAccess || await this.lastAccessOnDevice();
    if (!last?.value?.enforce) return null;
    return { rules: last.value.rules, admins: this.maintainerList(), actor: this.role === "member" && !this.roleAssumed && this.login ? String(this.login).toLowerCase() : "", key: last.value.key };
  }
  // For the status: whether the team enforces the rules as this device last read them (a pull that changes the file is
  // read at the next commit step), and why not when the file cannot be used.
  accessStatus() { return { enforce: Boolean(this.accessSeen), problem: this.problems.get("access") || "" }; }

  // The managed pre-commit hook (protection.json gitHook, members' devices only): installed, rewritten or removed so that
  // agents committing with Git meet the same rule. An existing hook of someone else and core.hooksPath are respected: the
  // hook is then not installed (a diagnostics warning), never overwritten.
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
        try { this.log?.info?.("protect.hook-installed", { rules: rules.paths.length }, { keep: true }); } catch { /* Diagnostics only. */ }
      }
      this.hookKey = want;
    } catch (error) {
      this.warnOnce("protect.hook-failed", { error: scrubText(messageOf(error), [[this.adapter?.getBasePath?.(), "<vault>"]]).slice(0, 200) });
    } finally { this.hookBusy = false; }
  }

  // Removes Orbit Sync's managed pre-commit hook (only ours, by its mark): Obsidian Git takes the device back, or Orbit
  // Sync is turned off for good. Works after stop(), with the engine's Git folder.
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

  // ---- Engine hooks ----

  // entries: plain paths or porcelain entries { path, x, y, untracked }; options.untracked: a Set for plain paths.
  // Returns { stage, revert, held }. The engine may call this before start(): the description is read on demand. Fails
  // closed: only a vault without sync.json stages shared configuration freely; with an unreadable or newer description
  // the last known maintainers decide.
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
    // A plugin, theme or snippet turned on here: the managed .gitignore block names it before the next cycle.
    if (maintainer && this.ready) {
      const lists = [`${this.configDir}/community-plugins.json`, `${this.configDir}/appearance.json`];
      const now = list.some(entry => lists.includes(typeof entry === "string" ? entry : entry?.path));
      void this.serial(() => this.updateGitignore(now));
    }
    if (this.ready && (this.buffered.length || globalThis[HANDOFF]?.length)) void this.serial(() => this.flushBuffered());
    // A maintainer's own change to the description takes effect on this device too.
    if (maintainer && this.ready && result.stage.some(path => policy.samePath(path, policy.SYNC_FILE))) {
      void this.serial(async () => { await this.readSync(); this.resolveRole(); this.attempts.clear(); if (this.sync) await this.applyAll({ startup: false }); });
    }
    // A member's new shared settings file stays on the device; say so instead of holding it silently.
    for (const path of result.held) {
      if (policy.classify(path, this.configDir)?.kind === "managed") this.problems.set(`held-${path}`, t("{path} stays on this device: only {maintainers} change the team settings.", { path, maintainers: this.maintainersLabel() || t("the maintainers") }));
    }
    // A member's appearance change stays on this device as overrides instead of being undone (formatting only, or an
    // unreadable file: undone as before).
    if (maintainer && result.stage.includes(this.appearancePath)) {
      await this.ensureState();
      // A device promoted to maintainer still holds its member overrides on disk: the team's file comes back, nothing
      // of the member's own appearance becomes the team's.
      if (this.state.appearance && await this.suspendAppearance({ clear: true })) result.stage = result.stage.filter(path => path !== this.appearancePath);
    }
    if (!maintainer && this.keepsAppearance && result.revert.includes(this.appearancePath) && await this.captureAppearance() === "kept") {
      result.revert = result.revert.filter(path => path !== this.appearancePath);
      result.held.push(this.appearancePath);
    }
    // Convergence guard: a path undone again and again is held from now on, and reported.
    for (const path of result.revert) {
      const count = (this.reverts.get(path) || 0) + 1;
      this.reverts.set(path, count);
      if (count >= MAX_ATTEMPTS) { this.holdRevert.add(path); this.problems.set(`loop-${path}`, t("{path} keeps changing on this device; Orbit Sync stopped undoing it. Restart Obsidian.", { path })); }
    }
    // The text before the undo tells a real change from Obsidian rewriting a file it reads.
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
    // Applied on this object's own queue, not inside the commit step that called (see afterIntegrate).
    void this.serial(async () => { await this.flushBuffered(); await this.applyPaths(paths, { reverted: true }); }).catch(error => { this.plugin.lastError = messageOf(error); this.plugin.render?.(); });
  }

  // Whether undoing a file discarded something the user did. app.json, appearance.json and hotkeys.json: any difference
  // in content. Other files: a value the shared file holds was changed or removed (added keys and formatting are
  // Obsidian's own normalization).
  async userChange(path, text) {
    if (text == null) return !path.endsWith(".json");
    let mine, shared;
    try { mine = JSON.parse(text); shared = JSON.parse(await this.adapter.read(path)); } catch { return true; }
    if (ALWAYS_TOLD.has(path.split("/").pop())) return !policy.same(mine, shared);
    if (!shared || typeof shared !== "object" || Array.isArray(shared) || !mine || typeof mine !== "object" || Array.isArray(mine)) return !policy.same(mine, shared);
    return Object.keys(shared).some(key => !policy.same(mine[key], shared[key]));
  }

  // Synchronous trust verification + local disk rollback of pulled `.obsidian/` artifacts BEFORE loading/activating plugins.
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

  // changed: an array of paths, or the engine's { changed, … } record; before: the commit before the pull. The engine
  // calls this inside its cycle, under the vault lock: only what the next commit needs happens here (the trust and rule
  // caches are dropped, and pulled `.obsidian/` artifacts are verified and rolled back synchronously before activation).
  // Applying the pulled settings waits on this object's own queue, so slow plugin reloads do not hold the Git lock.
  async afterIntegrate(changed, before = "") {
    const paths = Array.isArray(changed) ? changed : Array.isArray(changed?.changed) ? changed.changed : [];
    if (!paths.length) return;
    this.invalidateTrust(paths);
    await this.noteTops(paths);
    // A pulled protection.json (or sync.json, which names the maintainers) is read again at the next commit, and so is a
    // pulled access.json: the edit rules are parsed once per change of the file.
    if (paths.some(path => ["protection", "sync"].includes(policy.classify(path, this.configDir)?.file))) this.protectionCache = undefined;
    if (paths.some(path => ["access", "sync"].includes(policy.classify(path, this.configDir)?.file))) this.accessCache = undefined;
    // The member root comes from Identity's shared settings (memberRoot); the audit's rules from the maintainers' last
    // commit of access.json, keyed by that commit.
    if (paths.some(path => /(?:^|\/)plugins\/orbit-identity\.json$/i.test(path) || policy.classify(path, this.configDir)?.file === "sync")) this.memberRootCache = undefined;
    // The commit that still had a plugin's previous build, should the new one not load (rollbackBuild).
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
      // A pulled team appearance (or one the engine put back for the pull) gets this device's overrides again.
      let list = paths;
      if (paths.includes(this.appearancePath) || this.appearanceRestored) {
        this.appearanceRestored = false;
        if (await this.ensureAppearance() && !list.includes(this.appearancePath)) list = [...list, this.appearancePath];
      }
      await this.applyPaths(list, { reverted: false });
    }).catch(error => { this.plugin.lastError = messageOf(error); this.plugin.render?.(); });
  }

  // ---- A member's own appearance (appearance overrides) ----

  // The committed appearance.json (HEAD), parsed; null when there is no Git, no such file or no valid object.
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
  // Reads this device's appearance.json against HEAD and keeps the difference as this device's overrides. Returns
  // false when either file cannot be read (the caller keeps the old behavior), "kept" or "none" (no difference in
  // content: the overrides are cleared).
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
    // Said once per device, in place of the undo notice.
    if (next && !this.state.reported["appearance-kept"]) {
      this.state.reported["appearance-kept"] = Date.now();
      await this.saveState();
      new Notice(t("Your appearance change stays on this device; the team's appearance still applies to everything else. Orbit Sync settings can reset it."), 10000);
    }
    return next ? "kept" : "none";
  }
  // Engine hook (setAside): a pull changes appearance.json while this member device holds it. The overrides are read
  // again from the file first, so a change made since the commit step is kept; then the engine may put HEAD back
  // without a conflict copy, and afterIntegrate writes the effective file.
  async keepsLocal(path) {
    // A build file a failed update was rolled back to is kept in Git's history: the pull simply replaces it.
    if (this.rolledBack.has(path)) return true;
    if (path !== this.appearancePath || !this.keepsAppearance || !this.git) return false;
    if (!(await this.captureAppearance())) return false;
    this.appearanceRestored = true;
    return true;
  }
  // Writes the effective appearance (HEAD with this device's overrides) when the file on disk differs in content.
  // Returns whether it wrote. Convergence guard: at most MAX_ATTEMPTS writes per team version.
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
  // "Use the team's appearance": drops the overrides and puts the committed file back.
  async resetAppearance() {
    this.appearanceResetting = true;
    try { await this.resetTeamAppearance(); } finally { this.appearanceResetting = false; }
  }
  // Puts the committed appearance.json back on disk when this device's overrides changed it, and applies it. clear: the
  // overrides are dropped too (a maintainer's device); otherwise they stay stored and come back when Orbit Sync commits
  // for this member device again (Obsidian Git, Orbit Sync off). Returns whether the file was put back.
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
  // The settings row's text: whether this device follows the team's appearance or which changes it keeps.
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

  // ---- Applying ----

  async applyPaths(paths, options) {
    // Timed only when a pulled path is team configuration (most pulls carry none).
    const relevant = Array.isArray(paths) ? paths.filter(path => policy.classify(path, this.configDir)).length : 0;
    if (!relevant) return;
    const span = this.log?.span?.("sync.config-apply", { paths: relevant });
    try { return await this.applyPathsTimed(paths, options); } finally { span?.end?.(); }
  }
  async applyPathsTimed(paths, { reverted, revertedPaths = null }) {
    let items = paths.map(path => ({ path, kind: policy.classify(path, this.configDir) })).filter(item => item.kind);
    if (!items.length) return;
    const context = { signatures: new Map() };
    // Author & manifest guard on pulled changes (reverted paths re-verify manifests on builds too).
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
    // Plugins this apply turned on already run their new build: their build paths do not queue a reload on top.
    const fresh = new Set();
    if (this.sync) {
      const names = new Set(items.filter(item => item.kind.kind === "config").map(item => item.kind.name));
      if (names.has("community-plugins.json")) for (const id of await this.applyCommunity()) fresh.add(id);
      if (names.has("core-plugins.json")) await this.applyCore();
      if (names.has("app.json") || names.has("appearance.json")) await this.applyApp();
      // Themes, snippet CSS, hotkeys, property types and core plugin settings: Obsidian reloads them itself when the
      // file changes on disk. The list of enabled snippets is in appearance.json, handled above.
      for (const id of new Set(items.filter(item => item.kind.kind === "managed" && item.kind.file === "plugin").map(item => item.kind.id))) {
        this.attempts.delete(id);
        await this.applySettings(id, { reverted });
      }
    }
    // Builds reload even when the description cannot be read: a newer format usually ships with a newer Orbit Sync.
    for (const id of new Set(items.filter(item => item.kind.kind === "build").map(item => item.kind.id))) if (!fresh.has(id)) for (const loaded of await this.onBuildChanged(id)) fresh.add(loaded);
    this.scheduleReloads();
    await this.saveState();
  }

  async applyAll({ startup }) {
    await this.applyCommunity();
    await this.applyCore();
    // At start Obsidian has just read app.json and appearance.json itself; pulls of the first cycle come through the
    // buffer with their paths.
    if (!startup) await this.applyApp();
    for (const id of Object.keys(this.sync.plugins)) await this.applySettings(id, { reverted: false });
    this.scheduleReloads();
    await this.saveState();
  }

  // Plugins whose build on disk differs from the running one (pulled before this plugin started) reload, after verifying trust.
  async checkBuilds() {
    const plugins = this.app.plugins;
    if (typeof plugins?.loadManifests !== "function") return;
    try { await plugins.loadManifests(); } catch { return; }
    // Every Orbit build carries the same version, so the build's modification time decides: newer than when this window
    // loaded the plugin (its start, or Orbit Sync's last reload of it) means it changed underneath.
    const started = Math.floor(globalThis.performance?.timeOrigin || 0);
    const context = { signatures: new Map() };
    for (const [id, instance] of Object.entries(plugins.plugins || {})) {
      const disk = plugins.manifests?.[id]?.version, running = instance?.manifest?.version;
      let changed = !!(disk && running && disk !== running);
      if (!changed && id !== this.selfId && started && typeof this.adapter.stat === "function") {
        const since = loadedAt().get(id) || started;
        try { const stat = await this.adapter.stat(`${this.pluginDir(id)}/main.js`); changed = !!stat && stat.mtime > since + 2000; } catch { /* Missing build: nothing to reload. */ }
      }
      if (!changed) continue;
      const verified = await this.verifyPluginBuild(id, context);
      if (!verified.ok) continue;
      this.reloads.set(id, { settings: this.reloads.get(id)?.settings || false });
    }
  }

  // Returns the IDs of the plugins it turned on (never reads untrusted disk config or unverified plugin builds).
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
      // Reported once per plugin version, not at every start.
      const key = old.map(item => `${item.id}@${item.version}`).join(",");
      if (!this.state.reported[key]) { this.state.reported[key] = Date.now(); new Notice(text, 10000); }
    } else this.problems.delete("plugins-version");
    const missing = result.skipped.filter(item => item.reason === "missing").map(item => item.id);
    if (missing.length) this.pending.set("plugins-missing", t("Waiting for the files of {plugins}; they turn on when they arrive.", { plugins: missing.join(", ") }));
    else this.pending.delete("plugins-missing");
    if (result.failed.length) this.problems.set("plugins-failed", t("Could not turn on {plugins}.", { plugins: result.failed.map(item => item.id).join(", ") }));
    else this.problems.delete("plugins-failed");
    // Obsidian Git loads with the settings in its data.json: its timers go off again while Orbit Sync syncs the device.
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

  // The agreed shared values of a plugin and its merged data.json. On a maintainer's device this device's changes since
  // the last agreed state win and are written to the shared file; elsewhere the maintainers' shared file wins.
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
        // Keys of the shared file outside the policy (defaults for devices without Orbit Sync) stay as they are.
        const kept = Object.fromEntries(Object.entries(shared || {}).filter(([key]) => !(key in (remoteView || {}))));
        sharedNext = { ...kept, ...agreed };
      }
    } else if (remoteView && entry.policy !== "local") {
      ({ value: agreed, removed } = policy.scrub(remoteView));
    }
    const merged = this.guardObsidianGit(id, agreed || Object.keys(entry.defaults || {}).length ? policy.merge(local, agreed || {}, entry) : local);
    return { entry, sharedPath, localPath, local, localView, agreed, sharedNext, merged, removed };
  }
  // D2. While Orbit Sync syncs this device, Obsidian Git's own timers stay off whatever the shared settings or their
  // defaults say: two syncers on one repository would commit, pull and merge beside each other, and Obsidian Git merges
  // in the working tree, with conflict markers. The values the team would have set are remembered as Obsidian Git's own
  // (device.json), for the day the device is handed back to it.
  guardObsidianGit(id, merged) {
    if (id !== GIT_PLUGIN || !merged || typeof merged !== "object" || !this.plugin.syncsDevice?.()) return merged;
    const set = Object.keys(TAKEOVER).filter(key => merged[key] !== undefined);
    if (set.every(key => merged[key] === TAKEOVER[key])) return merged;
    void Promise.resolve(this.plugin.rememberObsidianGit?.(Object.fromEntries(set.map(key => [key, merged[key]])))).catch(() => {});
    return { ...merged, ...TAKEOVER };
  }
  // After Obsidian Git's settings were written or the plugin was loaded: the takeover runs again (it does nothing when
  // the timers are off already). Covers an apply that came before this session's takeover had finished.
  async retakeObsidianGit() {
    try { await this.plugin.retakeObsidianGit?.(); } catch (error) { this.warnOnce("takeover.failed", { error: scrubText(messageOf(error)).slice(0, 200) }); }
  }

  // Applies one plugin's shared settings. A running plugin without onExternalSettingsChange gets them at its next idle
  // reload, written while it is unloaded, so its in-memory settings never overwrite the merge.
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
    // Convergence guard: the plugin keeps writing other values back.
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
      // Told directly: whether Obsidian reports a write made by this same app is not relied on. Plugins reload idempotently.
      if (plugin) { try { await plugin.onExternalSettingsChange(); } catch (error) { console.error(`Orbit Sync: ${id} settings`, error); } }
      if (id === GIT_PLUGIN) await this.retakeObsidianGit();
    }
    if (drifted && !reverted && !this.told.has(`settings:${id}`)) {
      this.told.add(`settings:${id}`);
      new Notice(t("Team settings are managed by {maintainers}; your change to {file} was undone.", { maintainers: this.maintainersLabel() || t("the maintainers"), file: id }), 8000);
    }
  }

  // A plugin's build changed on disk: verify trust and manifest hashes before queueing reload or enabling.
  async onBuildChanged(id) {
    const check = await this.verifyPluginBuild(id);
    if (!check.ok) return [];
    const plugins = this.app.plugins;
    if (typeof plugins?.loadManifests === "function") await plugins.loadManifests();
    if (plugins?.plugins?.[id]) { this.reloads.set(id, { settings: this.reloads.get(id)?.settings || false }); return []; }
    return this.sync && Array.isArray(this.sharedList) && this.sharedList.includes(id) ? this.applyCommunity() : [];
  }

  // ---- Raw file events: maintainer capture and member drift of plugin settings ----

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

  // ---- Reloads at idle moments ----

  // Unsaved text outside a note's own editor and Obsidian's own fields: comment composers, task editors, form fields.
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
      // A paused note editor is safe to reload around; an editor inside a plugin view (task details, comment composer)
      // is not.
      if (active.isContentEditable && active.closest?.(".workspace-leaf-content")?.getAttribute("data-type") !== "markdown") return false;
    }
    if (this.hasDrafts()) return false;
    // A plugin whose view is in front or holds unsaved work (an Excalidraw drawing before its autosave) waits.
    if (id && pluginBusy(this.app, id)) return false;
    // Never in the middle of a sync cycle.
    const engine = typeof this.plugin.api?.status === "function" ? this.plugin.api.status() : null;
    return !(engine && (engine.state === "syncing" || engine.syncing === true || engine.busy === true || engine.running === true));
  }

  // The idle check walks the document (hasDrafts), so it backs off: every RETRY_MS at first, every RELOAD_SLOW_MS once a
  // reload has waited RELOAD_LATE_MS. `soon`: something changed that may free a waiting reload (another tab in front).
  scheduleReloads(soon = false) {
    this.noteWaitingReloads();
    if (!this.running || !this.reloads.size) return;
    if (this.reloadTimer) { if (!soon) return; window.clearTimeout(this.reloadTimer); this.timers.delete(this.reloadTimer); this.reloadTimer = null; }
    const late = !soon && this.reloadsSince && Date.now() - this.reloadsSince >= RELOAD_LATE_MS;
    this.reloadTimer = this.later(() => { this.reloadTimer = null; void this.runReloads(); }, late ? RELOAD_SLOW_MS : RETRY_MS);
  }

  // After RELOAD_LATE_MS the status panel names the waiting plugins; the line goes once they have loaded.
  noteWaitingReloads() {
    const had = this.pending.has("reloads");
    if (!this.reloads.size) { this.reloadsSince = 0; this.pending.delete("reloads"); }
    else {
      this.reloadsSince ||= Date.now();
      if (Date.now() - this.reloadsSince >= RELOAD_LATE_MS) this.pending.set("reloads", t("Updated {plugins} load at the next pause or when Obsidian restarts.", { plugins: [...this.reloads.keys()].join(", ") }));
    }
    if (had !== this.pending.has("reloads")) this.plugin.render?.();
  }

  // Reloads the first plugin in rank order that is not busy, so a plugin whose view stays in front holds back only its
  // own reload. Orbit Sync reloads itself after every other plugin.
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
        // The idle check above ran before this reload waited its turn in the queue: once more, right before it unloads.
        if (!this.idle(id)) { this.reloads.set(id, job); return; }
        const tell = text => { this.problems.set(`reload-${id}`, text); if (!this.told.has(`reload:${id}:${text}`)) { this.told.add(`reload:${id}:${text}`); new Notice(text, 10000); } };
        let result;
        try { result = await reloadPlugin(this.app, id, job.settings ? () => this.writeMergedSettings(id) : null, { rollback: () => this.rollbackBuild(id) }); }
        catch (error) { result = { reloaded: Boolean(this.app.plugins?.plugins?.[id]), error: messageOf(error) }; }
        loadedAt().set(id, Date.now());
        try { this.log?.info?.("sync.plugin-reload", { plugin: id, reloaded: Boolean(result.reloaded), rolledBack: Boolean(result.rolledBack), error: result.error || undefined, between: result.betweenError ? true : undefined }, { keep: !result.reloaded || Boolean(result.rolledBack) }); } catch { /* Diagnostics only. */ }
        if (id === GIT_PLUGIN && result.reloaded) await this.retakeObsidianGit();
        if (result.reloaded && !result.rolledBack && !result.betweenError) { this.problems.delete(`reload-${id}`); this.buildBefore.delete(id); return; }
        if (result.reloaded && result.rolledBack) { tell(t("{plugin} could not load its update; its previous build runs until the next update arrives.", { plugin: id })); return; }
        // Loaded, but its merged settings could not be written; or not loaded at all. Either way it is tried again.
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
  // Puts back the build files (main.js, manifest.json, styles.css) a plugin had before the pull that updated it, from
  // Git's history. Returns whether main.js was put back. The files then differ from HEAD on purpose: `rolledBack` keeps
  // them out of commits and undos (filterPaths hold) until a pull brings the next build.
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
    try { this.log?.warn?.("sync.build-rolled-back", { plugin: id, restored: main }); } catch { /* Diagnostics only. */ }
    return main;
  }
  rank(id) {
    if (id === this.selfId) return 1000;
    const index = RELOAD_FIRST.indexOf(id);
    return index >= 0 ? index : 100;
  }

  // Runs between unload and load of a reload: the plugin cannot overwrite the file meanwhile.
  async writeMergedSettings(id) {
    const result = await this.settingsFor(id);
    if (result.error || !result.merged || policy.same(result.merged, result.local || {})) return;
    await this.writeJson(result.localPath, result.merged);
  }

  // Orbit Sync reloads itself last, from a timer that holds only `app`: this instance is unloaded on the way. The marker
  // tells onunload that this is a planned reload (Obsidian Git keeps its timers off). If the new build does not load,
  // Obsidian Git syncs this device again and the user is told.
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
        // The new build did not load: the previous build files come back from Git's history and load instead.
        if (!ok) {
          try {
            if (await this.rollbackBuild(id)) {
              if (typeof app.plugins.loadManifests === "function") await app.plugins.loadManifests();
              ok = Boolean(await app.plugins.enablePlugin(id));
              if (ok) new Notice(t("{plugin} could not load its update; its previous build runs until the next update arrives.", { plugin: id }), 10000);
            }
          } catch (error) { console.error("Orbit Sync: rollback", error); ok = false; }
        }
        // The marker covers only this reload: a later "turn off" by the user must hand the device back to Obsidian Git.
        delete globalThis[RELOADING];
        if (ok) return;
        try { await require("./takeover").restoreObsidianGit(app); } catch (error) { console.error("Orbit Sync: restoring Obsidian Git", error); }
        new Notice(failed, 0);
      }, 50);
    });
  }

  // ---- Identity-based startup ----

  startup() {
    if (globalThis[STARTUP_DONE] || !this.running) return;
    globalThis[STARTUP_DONE] = true;
    const values = {};
    if (this.login) {
      values.login = this.login;
      const label = this.members().find(member => member.id === this.login)?.label;
      if (label) values.alias = label;
    }
    // Plugins that load after this one register their views a moment later.
    // The team layout and this account's tabs first (layout-sync.js), so the startup views see the final layout.
    this.later(() => {
      if (!this.running) return;
      void (async () => {
        try { await this.plugin.layoutSync?.startup?.(); } catch (error) { console.error("Orbit Sync: layout", error); }
        if (this.running && this.sync?.startup?.length) await runStartup(this.app, policy.resolveStartup(this.sync.startup, values));
      })();
    }, 1500);
  }

  // ---- The managed .gitignore block (maintainer devices) ----

  // Keeps the block of .gitignore that ignores the configuration folder and names its shared files
  // (config-policy.gitignoreBlock): the five shared config files, the enabled plugins' builds, the theme and the enabled
  // snippets. Lines outside the block are never changed. Only on a maintainer's device with sync.json, at most every
  // 30 s unless `now`; the block's change is an ordinary synced commit.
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
      // Another maintainer device on an older build writes the block its own way and would trade commits with this one
      // all day: a block that this device already replaced twice in this session is left as it is.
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

  // ---- Cleanup (the command and sync.cleanup; the Git folder's part is engine-local.js) ----

  // What the settings sync left on this device and no longer needs: [{ kind, path, bytes }], removed unless dryRun.
  // hook: the managed pre-commit hook where the rules no longer ask for one (a maintainer's device, gitHook off, Orbit
  // Sync not syncing the device); nothing is judged while the role or the rules are unknown. copy: conflict copies under
  // the configuration folder older than KEEP_DAYS (a held settings file that a pull replaced; nothing shows them).
  // base: the agreed settings of plugins that left sync.json, in config-state.json.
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
    } catch { /* The hook stays; syncHook keeps it current. */ }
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

  // ---- State and status ----

  // The device state, read once. The engine's first cycle (filterCommit, keepsLocal) runs before start(): an appearance
  // capture there must not save the constructor's empty state over config-state.json.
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
  // Writes only when the content differs, so Git and Obsidian see no change for an identical apply. Files in the
  // configuration folder are written like Obsidian writes them (no final newline), shared files like the repository's.
  async writeJson(path, value) {
    const text = policy.formatJson(value, !path.startsWith(`${this.configDir}/`));
    try { if (await this.adapter.exists(path) && await this.adapter.read(path) === text) return; } catch { /* Write below. */ }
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
