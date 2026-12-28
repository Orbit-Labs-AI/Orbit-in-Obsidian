"use strict";

const nodePath = require("node:path");
const { execFile } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const {
  classify, GitError, MAINTENANCE_TIMEOUT_MS, BLOB_BATCH_BYTES: BLOB_READ_BATCH_BYTES,
  chunksOf, catBatch, lsTreeBlobs, parseMergeTree, parseStatus, nameStatus, ensureWrite,
  isAncestor, revParseHead, loginOf, lf, pathKey, bytesForBlob,
} = require("./git");
const { isProtected, topOf, keptFolder, KEPT_DIR } = require("./protection");
const { isGitattributes, classify: teamFile } = require("./config-policy");
const { doubtful, lostFiles } = require("./deletions");
const { mergeFile, conflictsIn, copyPath, isCopyOf, extension } = require("./merge");
const { movesToMerge } = require("./known-moves");
const { HalfMoves, HALF_MOVES } = require("./half-moves");
const { originsOf } = require("./page-ways");
const { Renames, RENAMES } = require("./renames");
const { SCRATCH } = require("./held-files");
const layoutMod = require("../../orbit-collab-core/store-layout");
const { storePath, place, inLayout, inStore, currentLayout } = layoutMod;
const { AGENT_FOLDERS, PRIVATE_FOLDER, TEAM_CONFIG, agentFolderOf } = require("../../orbit-collab-core/vault-paths");
const { AccessPart, SyncStop, SyncWait, SPECIAL, HASH_RE } = require("./engine-access");
const { CommitPart, INDEX, SPELLINGS } = require("./engine-commit");
const { DiskNames } = require("./disk-names");
const { Signing } = require("./signing");
const { BEHIND_LINK, IS_LINK, OWN_REPOSITORY, TOO_LARGE, UNREADABLE } = require("./commit-index");
const { EmptiedFiles, EMPTIED } = require("./emptied-files");
const { HeldConflicts } = require("./held-conflicts");
const { PullPart, NOT_HERE_YET } = require("./engine-pull");
const { VaultFiles } = require("./vault-files");
const { IndexChecks } = require("./index-checks");
const { FoldersOnTheWay } = require("./folders-on-the-way");
const { fileNumber, sameFile, isHalfCopy, removeEmptyFolders } = require("./replace-file");
const { PauseFile, isTaken, takeTurn, vaultLockOf } = require("./holds");

const storeCanon = p => layoutMod.canonicalPath(p), within = (p, f) => layoutMod.within(p, f);
const PAUSE = "orbit-sync.pause", REMOTE_TIP = "orbit-sync/remote-tip";
const MAINTAINED = "orbit-sync/maintenance.json", HELD_DELETES = "orbit-sync/held-deletes.json";
const TRANSPORT_FILE = "orbit-sync/transport.json", MOVES_LOG = "orbit-sync/private-moves.jsonl";
const MAX_EMPTIED = 200, READ_ONLY = { GIT_OPTIONAL_LOCKS: "0" };
const DAY = 24 * 3600000, KEEP_DAYS = 30, STALE_LOCK = 10 * 60000, MIN_GIT = [2, 38];
const BACKOFF = [10000, 30000, 60000, 300000], AUTH_RETRY = 300000, ERROR_RETRY = 60000, PUSH_TRIES = 6;
const DEBOUNCE = 3000, MAX_WAIT = 15000, MAX_BYTES = 50 * 1048576, SIGN_LIMIT_MS = 30000, CAP = 20480, HOT_MS = 3000;
const IDLE_FETCH_MS = 60000, FULL_CHECK_MS = 120000, PAUSE_POLL_MS = 60000, AFTER_PULL_CHECK_MS = 5000;
const HOLD_POLL_MS = 2000, HOLD_WAIT_MS = 30000;
const QUIET_STEPS = [[2 * 60000, 1], [10 * 60000, 2], [30 * 60000, 3], [Infinity, 6]];
const SLOW = { fetch: 5000, push: 5000, merge: 2000, commit: 2000, integrate: 3000, protect: 1000, access: 1000, private: 2000, cycle: 15000 };
const PRIVATE_STEPS = [5 * 60000, 15 * 60000, 60 * 60000, 24 * 60 * 60000];
const FORCED = new Set(["startup", "manual", "resume", "lock removed"]), MANUAL = new Set(["manual", "resume"]);
const PROBE_REASONS = new Set(["timer", "hot"]), UNMERGED = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
const PROACTIVE_AUTH = "http.proactiveAuth=basic", CAP_FIELDS = ["quote", "base", "ours", "theirs"];
const REWRITE_ATTRIBUTES = ["text", "eol", "crlf", "working-tree-encoding", "ident", "filter"];
const LOOP_HOLD_REASON = "managed by the maintainers; it keeps changing on this device, so it stays uncommitted";
const HALF_MOVE = "renamed to a name that is not synced", TIED = "waits for another page that had this name or took it; once that one can be synced, both go out by themselves";
const SIGNING_HELD = "signing is unavailable on this device, so this maintainer change stays here until Git can sign it";
const ATTRIBUTE_REWRITE = "a .gitattributes file in the repository would change this binary file; it stays on this device until .gitattributes is fixed";
const REWRITTEN = "The remote history was rewritten. Orbit Sync does not merge the old history back; ask a maintainer how to move this device to the new history.";
const missingUpstream = repo => new SyncStop("blocked", "The upstream branch is missing, so your changes stay here until a maintainer checks the remote.", `${repo.remote}/${repo.remoteBranch}`);
const UNREAD_EMPTIED = "Orbit Sync cannot read yet which files wait for your decision, so it commits nothing until it can. Your files stay as they are.";
const DECIDE_LATER = "Sync is paused; resume it, then decide about these files.";
const NAME_CLASH = "A pulled change has two names that differ only in letter case or form, which Mac and Windows keep as one, so nothing was pulled. "
  + "A maintainer removes one of the two names with Git; this device then syncs again by itself.";
const SEED = [/^Agent\/collaboration\/(?:(?:[^/]+\/)?README\.md|tasks\.base)$/, /^collaboration\/(?:(?:[^/]+\/){0,2}README\.md|records\/tasks\.base)$/];
const DIAGNOSTICS = /^(?:collaboration\/log|Agent\/collaboration)\/diagnostics\/\d{4}-\d{2}\/[^/]+\.jsonl$/;
const CATALOG = /^(?:collaboration|Agent\/collaboration)\/catalog\.json$/;
const LAZY = /^(?:collaboration\/(?:state\/(?:accounts|devices|anchors|index|boards)|log\/(?:history|diagnostics|explorer))|Agent\/collaboration\/(?:accounts|devices|anchors|index|history|boards|explorer-history))\//;
const DEVICE_FILE = /^(?:collaboration\/(?:state\/boards|log\/explorer)|Agent\/collaboration\/(?:boards|explorer-history))\/(?:[^/]+\/)*(?:[^/]*--)?([0-9a-f][0-9a-f-]{5,35})\.jsonl$/i;
const ACCOUNT_STATE = /^(?:collaboration\/state\/accounts|Agent\/collaboration\/accounts)\//;
const RECORD = /^(?:collaboration\/(?:log\/(?:events|purged|flags|admin|documents)|records\/releases|state\/conflicts)|Agent\/collaboration\/(?:events|purged|flags|admin|documents|releases|conflicts))\//;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;
const EXECUTABLE = /\.(exe|dll|msi|dmg|pkg|so|dylib)$/i, APP_BUNDLE = /(^|\/)[^/]+\.app\/Contents\//i;
const PRIVATE_UNKNOWN = "waits until Orbit Sync can read which folder is private";
const FOLDER_REASONS = new Set(["new top-level entry; only the maintainers add these", "inside a new hidden folder", "inside the private folder", PRIVATE_UNKNOWN, BEHIND_LINK]);
const IGNORED_IN_NAMES = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/gu, SHORT_NAME = /^([^~.\s]{1,6})~\d{1,6}(?:\.[^.]{0,3})?$/u;
const BINARY_EXTENSIONS = new Set(
  "pdf png jpg jpeg gif webp bmp ico heic tif tiff zip gz 7z rar doc docx xls xlsx ppt pptx key pages numbers epub mp3 m4a wav ogg mp4 mov webm psd ai sketch fig ttf otf woff woff2".split(" "),
);
const SYSTEM_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini", "icon\r"]), SYSTEM_FOLDER = "__pycache__";
const EDITOR_FILE = /^(?:~\$.*|\.~lock\..*#|.*\.(?:swp|swo|swx|tmp))$/i, SECRET_FILE = /^(?:\.env(?:\..+)?|.+\.(?:pem|key))$/i;
const PRIVATE_HIDDEN = new Set([".private-originals"]);
const DEPENDENCIES = new Set("node_modules bower_components jspm_packages vendor venv virtualenv target dist build out pods carthage".split(" "));
const ENV_MARKERS = new Set([".git", "pyvenv.cfg", "cachedir.tag", "cargo.toml"]);
const STOPS = [
  ["rebase-merge", "A rebase is in progress. Finish or abort it, then sync again."],
  ["rebase-apply", "A rebase is in progress. Finish or abort it, then sync again."],
  ["CHERRY_PICK_HEAD", "A cherry-pick is in progress. Finish or abort it, then sync again."],
  ["REVERT_HEAD", "A revert is in progress. Finish or abort it, then sync again."],
  ["BISECT_LOG", "A bisect is in progress. Run git bisect reset, then sync again."],
];
const FAIL_MAP = {
  auth: ["auth", "Sign in to GitHub again", AUTH_RETRY],
  unavailable: ["unavailable", "Git unavailable", AUTH_RETRY],
  missing: ["error", "Orbit Sync could not find a local file and will retry.", ERROR_RETRY],
  locked: ["waiting", "Waiting for another Git process", 2000],
  reflock: ["waiting", "Waiting for another Git process", 2000],
  hostkey: ["auth", "The Git server's SSH host key could not be verified", AUTH_RETRY],
  timeout: ["error", "A Git command took too long and was stopped", ERROR_RETRY],
};

const nfc = v => String(v).normalize("NFC");
const blockedPart = p => DEPENDENCIES.has(p.toLowerCase()) || (p.startsWith(".") && !PRIVATE_HIDDEN.has(p));
const entryName = x => (typeof x === "string" ? x : x.name);
const isProtectedDir = dir => String(dir).replace(/\/+$/, "").split("/").filter(Boolean).some(blockedPart);
const hasEnvMarker = names => Array.isArray(names) && names.some(n => ENV_MARKERS.has(String(n).toLowerCase()));
const isZip = b => Boolean(b) && b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const topLevelNames = (names, pf) => {
  const own = pathKey(pf);
  return names.filter(n => typeof n === "string" && n && !n.startsWith(".") && n.toLowerCase() !== "archive" && pathKey(n) !== own);
};
const topmost = folders => {
  const s = new Set(folders);
  return folders.filter(f => !s.has(f.slice(0, Math.max(0, f.lastIndexOf("/"))))).sort();
};

function kindOf(p) {
  if (String(p).endsWith("/")) return "stay";
  const parts = String(p).split("/"), name = parts.pop(), lower = name.toLowerCase();
  if (parts.some(blockedPart)) return "stay";
  if (parts.includes(SYSTEM_FOLDER) || SYSTEM_NAMES.has(lower) || lower.endsWith(".pyc")) return "system";
  if (p === "conflict-files-obsidian-git.md" || EDITOR_FILE.test(name)) return "stay";
  if (SECRET_FILE.test(name) && lower !== ".env.example") return "secret";
  return name.startsWith(".") && !PRIVATE_HIDDEN.has(name) ? "stay" : "move";
}

function companionLocked(fileName, siblingNames) {
  const lower = String(fileName).toLowerCase(), dot = lower.lastIndexOf("."), ext = dot > 0 ? lower.slice(dot) : "";
  for (const raw of siblingNames || []) {
    const s = String(raw).toLowerCase();
    if (s === `.~lock.${lower}#` || s === `.${lower}.swp` || s === `.${lower}.swo` || s === `.${lower}.swx`) return true;
    if (s.startsWith("~$")) {
      const rest = s.slice(2);
      if (rest === lower || (ext && rest.endsWith(ext) && rest.length >= ext.length + 3 && lower.endsWith(rest))) return true;
    }
  }
  return false;
}

async function destination(p, pf, taken) {
  const rel = String(p).replace(/\/$/, ""), cut = rel.lastIndexOf("/");
  const folder = cut >= 0 ? rel.slice(0, cut) : "", name = rel.slice(cut + 1), dot = name.lastIndexOf(".");
  const [stem, suffix] = p.endsWith("/") || name.startsWith(".") || dot <= 0 ? [name, ""] : [name.slice(0, dot), name.slice(dot)];
  const base = folder ? `${pf}/${folder}/` : `${pf}/`;
  for (let n = 1; n < 10000; n++) {
    const c = base + (n === 1 ? name : `${stem} (${n})${suffix}`);
    if (!(await taken(c))) return c;
  }
  throw Object.assign(new Error("no free name"), { code: "ENAMES" });
}

function candidateFolders(paths) {
  const folders = new Set();
  for (const p of paths) {
    const parts = String(p).replace(/\/$/, "").split("/");
    if (!String(p).endsWith("/")) parts.pop();
    for (let d = 1; d <= parts.length; d++) folders.add(parts.slice(0, d).join("/"));
  }
  const depth = f => f.split("/").length;
  return [...folders].sort((a, b) => depth(b) - depth(a) || (a < b ? -1 : a > b ? 1 : 0));
}

const awakeMs = () => (typeof process?.hrtime?.bigint === "function" ? Number(process.hrtime.bigint() / 1000000n) : Date.now());
const homeDir = () => { try { return require("node:os").homedir(); } catch { return ""; } };
const scrubCredentials = t => String(t || "").replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1***@");
function scrubText(t, roots = []) {
  let v = scrubCredentials(t);
  for (const [r, label] of roots) {
    if (!r || r.length < 2) continue;
    for (const f of new Set([r, r.replace(/\\/g, "/")])) v = v.split(f).join(label);
  }
  return v.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>").slice(0, 2000);
}
const diagnosticsPath = p => DIAGNOSTICS.test(storeCanon(p));
const deviceFile = p => (DEVICE_FILE.exec(storeCanon(p))?.[1] || "").toLowerCase();
const storeStateWaitMs = p => (diagnosticsPath(p) ? 4 * 3600000 : ACCOUNT_STATE.test(storeCanon(p)) ? 600000 : LAZY.test(storeCanon(p)) ? 60000 : 0);
const DERIVED = (p, base = undefined) => {
  const c = storeCanon(p);
  return diagnosticsPath(p)
    || [1, 2].some(l => ((within(p, storePath(l, "index")) || within(p, storePath(l, "anchors"))) && c.endsWith(".json")) || storeCanon(storePath(l, "members")) === c)
    || CATALOG.test(c) || (base === null && SEED.some(re => re.test(c))) || (currentLayout() === 2 && inLayout(c, 1));
};
const inConfig = (p, configDir) => p.toLowerCase().startsWith(`${String(configDir || ".obsidian").replace(/\/+$/, "").toLowerCase()}/`);
const deletedOf = item => item.y === "D" || (item.x === "D" && item.y === " ");
const fileMode = m => (/^100(644|755)$/.test(m) ? m : "100644");
const capText = v => (Buffer.byteLength(v || "", "utf8") > CAP ? null : v || "");
const addFolders = (p, map) => {
  const pts = p.split("/");
  for (let i = 1; i < pts.length; i++) { const pre = pts.slice(0, i).join("/"), k = pathKey(pre); if (!map.has(k)) map.set(k, pre); }
};

function unionLines(mine, other) {
  const toLines = b => (b ? b.toString("utf8") : "").split("\n").filter(Boolean);
  const out = [...toLines(mine)], seen = new Set(out);
  for (const l of toLines(other)) if (!seen.has(l)) { seen.add(l); out.push(l); }
  return Buffer.from(out.length ? `${out.join("\n")}\n` : "", "utf8");
}

function unsharedName(p, trackedDots) {
  const parts = p.split("/");
  if (parts.length > 1 && parts[0].startsWith(".") && !trackedDots.has(parts[0])) return "inside a new hidden folder";
  return EXECUTABLE.test(p) || APP_BUNDLE.test(p) ? "executable program" : "";
}

function invalidName(p) {
  for (const part of p.split("/")) {
    if (/[<>:"\\|?*\u0000-\u001f]/.test(part)) return "name has characters Windows does not allow";
    if (/[. ]$/.test(part)) return "name ends with a dot or space";
    if (RESERVED.test(part)) return "name is reserved on Windows";
  }
  return "";
}

function collapseSkipped(items) {
  const out = [], folders = new Map();
  for (const item of items) {
    const slash = item.path.indexOf("/");
    if (slash < 0 || !FOLDER_REASONS.has(item.reason)) { out.push({ path: item.path, reason: item.reason }); continue; }
    const key = `${item.reason}\0${item.path.slice(0, slash)}`;
    if (folders.has(key)) folders.get(key).count += 1;
    else { const e = { path: item.path.slice(0, slash + 1), reason: item.reason, count: 1 }; folders.set(key, e); out.push(e); }
  }
  return out;
}

const setValue = v => v !== undefined && v !== "unspecified" && v !== "unset";
function rewritesBinary(a) {
  if (setValue(a["working-tree-encoding"]) || setValue(a.filter) || a.ident === "set" || a.text === "set") return true;
  if (a.text !== undefined && a.text !== "unspecified") return false;
  return ["lf", "crlf"].includes(a.eol) || ["set", "input"].includes(a.crlf);
}

const nameKey = name => String(name).normalize("NFC").replace(IGNORED_IN_NAMES, "").toLowerCase().replace(/[. ]+$/u, "");
function shortNameTwin(name, siblings) {
  const m = SHORT_NAME.exec(name);
  if (!m) return "";
  const head = m[1].toLowerCase().slice(0, 2);
  for (const other of siblings || []) {
    const stem = nameKey(other).replace(/^\.+/u, "").replace(/[\s.+,;=[\]]/gu, "");
    if (other !== name && stem.length > 2 && stem.slice(0, 2) === head) return other;
  }
  return "";
}

function pathClashes(listed, changed, configDir = ".obsidian") {
  const spellings = new Map(), children = new Map(), priorFolders = new Set(), changedSet = new Set(changed), clashes = [];
  const config = nameKey(configDir), team = `${nameKey(AGENT_FOLDERS.tools[0])}/${nameKey(TEAM_CONFIG)}`;
  const guarded = k => [config, team].some(f => k === f || k.startsWith(`${f}/`));
  const note = (m, k, v) => { let s = m.get(k); if (!s) m.set(k, (s = new Set())); s.add(v); };
  const walk = (p, visit) => {
    let exact = "", key = "";
    for (const seg of String(p).split("/")) {
      const parent = exact, parentKey = key;
      exact = parent ? `${parent}/${seg}` : seg;
      key = key ? `${key}/${nameKey(seg)}` : nameKey(seg);
      if (visit({ parent, parentKey, seg, exact, key }) === false) return;
    }
  };
  for (const p of listed) if (!changedSet.has(p)) walk(p, ({ exact }) => { if (exact !== p) priorFolders.add(exact); });
  for (const p of [configDir, ...listed, ...changed]) walk(p, ({ parent, seg, exact, key }) => { note(spellings, key, exact); note(children, parent, seg); });
  for (const p of changed) {
    let hit = "", folderHit = "";
    walk(p, ({ parent, parentKey, seg, exact, key }) => {
      const spelled = [...spellings.get(key)].find(o => o !== exact) || "", short = shortNameTwin(seg, children.get(parent));
      const shortKey = short ? (parentKey ? `${parentKey}/${nameKey(short)}` : nameKey(short)) : "";
      const primary = spelled && (exact === p || guarded(key))
        ? spelled
        : short && (guarded(key) || guarded(shortKey)) ? (parent ? `${parent}/${short}` : short) : "";
      if (primary) { hit = primary; return false; }
      if (!folderHit && spelled && !priorFolders.has(exact)) folderHit = spelled;
    });
    if (hit || folderHit) clashes.push({ path: p, with: hit || folderHit });
  }
  return clashes;
}

const versionAtLeast = (t, [maj, min]) => {
  const m = /(\d+)\.(\d+)/.exec(String(t || ""));
  return Boolean(m) && (Number(m[1]) > maj || (Number(m[1]) === maj && Number(m[2]) >= min));
};

let cachedLsof = null;
function runLsof(args) {
  const cands = cachedLsof ? [cachedLsof] : (process.platform === "darwin" ? ["/usr/sbin/lsof", "lsof"] : ["lsof"]);
  return new Promise(resolve => {
    const next = i => {
      const bin = cands[i];
      if (!bin) return resolve("");
      execFile(bin, args, { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
        if (err?.code === "ENOENT") return next(i + 1);
        cachedLsof = bin;
        resolve(String(out || ""));
      });
    };
    next(0);
  });
}

async function runAll(steps) {
  const failures = [];
  for (const step of steps) { try { await step(); } catch (err) { failures.push(err); } }
  if (failures.length) throw failures[0];
}

class SyncEngine {
  constructor({ git, fs, root, clock = {}, hooks = {}, settings = {} }) {
    const c = {
      now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id),
      random: Math.random, monotonic: clock.now && !clock.monotonic ? clock.now : awakeMs, ...clock,
    };
    const s = { fetchMs: 10000, conflictFolder: () => place("conflicts"), maxBytes: MAX_BYTES, signLimitMs: SIGN_LIMIT_MS, derived: DERIVED, ...settings };
    Object.assign(this, {
      git, fs, root, hooks, clock: c, settings: s, log: s.log || null, phase: "", lastFailure: "",
      state: {
        state: "idle", message: "", detail: "", at: 0, ahead: 0, behind: 0, skipped: [], setAside: [], kept: null,
        heldDeletes: null, heldEmptied: null, heldAccess: [], heldTotal: 0, accessNotes: [], accessError: null,
        crossed: [], privateSort: null, paused: null, holds: [], next: 0, branch: "", upstream: "", staleLock: false,
      },
      held: new Set(), accessHeld: new Map(), privateLogged: new Set(), privateNames: new Set([pathKey(PRIVATE_FOLDER)]),
      heldDeletions: new Set(), deleteGrant: new Set(), selfWritten: new Map(), lent: new Set(), unsettled: new Set(), missing: new Set(), unspelt: [],
      storeStateSince: new Map(), deliveries: new Map(), namedEdits: new Set(), indexChecks: new IndexChecks(), failedHooks: new Set(),
      privateDue: true, privateSeen: "", privateRetryAt: 0, privateFailures: 0,
      failures: 0, running: null, again: false, stopped: true,
      timer: null, touchTimer: null, firstTouch: 0, dirty: true, lastFull: 0, lazyTimer: null, changedDuring: false,
      windowOpen: false, windowRecordsOnly: false, touchFast: false, fastCommits: [],
      writeSeq: 0, commitSeq: 0, pullSeq: 0, unsavedNotes: new Set(), regularCheckAt: 0, teamActiveUntil: 0, lastFailureAt: 0,
      cyclePhases: {}, remoteProbe: null, probeLive: false, lastFetch: null, fetchFallbackMs: 0,
      countsKey: "", countsValue: null, upstreamCache: null, gitCfgCache: null, cycleToken: 0,
      lastTips: { head: "", remote: "" }, lastActivity: c.now(), deleteCheck: null, selfWriteExpiry: Infinity, composeSince: 0,
      signing: new Signing(this.signingDesk()), heldConflicts: new HeldConflicts(this.conflictDesk()), emptied: new EmptiedFiles(), halfMoves: new HalfMoves(), renames: new Renames(), diskNames: new DiskNames(),
    });
    this.resetStats();
  }

  signingDesk() {
    const engine = this;
    return {
      get git() { return engine.git; },
      get clock() { return engine.clock; },
      get limitMs() { return engine.settings.signLimitMs; },
      config: () => this.readGitConfig(),
      required: () => this.hooks.signingRequired?.(),
      record: (...args) => this.record(...args),
      tell: failure => this.announce("onSigning", failure),
    };
  }

  conflictDesk() {
    const engine = this;
    return {
      get fs() { return engine.fs; },
      get clock() { return engine.clock; },
      log: (...args) => this._log(...args),
      folder: async () => { await this.locate(); return this._gitRel("orbit-sync/held-conflicts"); },
      describe: (conflicts, at) => this.conflictItems(conflicts, at),
      itemOf: (p, conflict, at) => this.makeConflictItem(p, conflict, at, "", ""),
      teamVersion: p => this.blobAt(`HEAD:${p}`),
      sign: async (item, team) => this.capConflictItem(Object.assign(item, { oursLogin: await this.localLogin(), theirsLogin: await this.lastAuthor(item.path) }), team, item.at),
      publish: async items => {
        const written = await this.writeConflicts(items);
        this.stats.conflicts += items.length;
        if (items.length) this.announce("onConflicts", items.map(({ item }) => item));
        return written;
      },
      withdraw: async files => {
        for (const p of files) await this.fs.unlink(this.workFile(p)).catch(() => {});
        this.announce("onConflicts", []);
      },
      keepVersion: (folder, p, text) => ensureWrite(this.fs, nodePath.join(this._gitRel(folder), ...p.split("/")), text, { flush: true }),
      keptAside: (p, folder) => { this.announce("logPages", { level: "info", event: "sync.editor-kept", paths: [p], data: { folder }, options: { keep: true } }); this.announce("onEditorKept", { path: p, folder }); },
      sortSoon: sort => { this.dirty = true; void this.exclusive(sort).catch(() => {}); },
      changed: () => this.showHeld(),
    };
  }

  resetStats() {
    this.stats = {
      since: this.clock.now(), cycles: 0, git: 0, commits: 0, files: 0, lazyDeferred: 0, statusSkipped: 0,
      fetches: 0, pulls: 0, merges: 0, pushes: 0, conflicts: 0, kept: 0, errors: 0, phases: {},
    };
  }
  countGit() { this.stats.git += 1; }
  status() {
    const s = this.state, clone = a => (a || []).map(i => ({ ...i }));
    return {
      ...s, skipped: [...s.skipped], setAside: [...s.setAside],
      heldAccess: s.heldAccess.map(i => ({ ...i, owners: [...i.owners] })),
      accessNotes: clone(s.accessNotes), accessError: s.accessError ? { ...s.accessError } : null,
      crossed: clone(s.crossed), nameClashes: clone(s.nameClashes), holds: clone(s.holds),
      running: Boolean(this.running),
    };
  }
  set(patch) {
    if (typeof patch.detail === "string" && patch.detail) patch = { ...patch, detail: scrubCredentials(patch.detail) };
    if (patch.state && patch.state !== "blocked" && patch.state !== "syncing" && patch.nameClashes === undefined && this.state.nameClashes?.length) {
      patch = { ...patch, nameClashes: [] };
    }
    const same = Object.keys(patch).every(k => Object.is(this.state[k], patch[k])
      || (Array.isArray(patch[k]) && !patch[k].length && Array.isArray(this.state[k]) && !this.state[k].length));
    if (same) return;
    Object.assign(this.state, patch);
    try { this.hooks.onStatus?.(this.status()); } catch {}
  }
  activity() { this.lastActivity = this.clock.now(); }
  privatePath(p) { return typeof p === "string" && this.privateNames.has(pathKey(p.split("/")[0])); }
  async readPrivateNames() {
    let folder = null;
    try { folder = this.hooks.privateFolder ? await this.hooks.privateFolder() : ""; } catch {}
    this.privateUnknown = typeof folder !== "string";
    if (!this.privateUnknown) this.privateNames = new Set([PRIVATE_FOLDER, folder].filter(Boolean).map(pathKey));
    return folder || "";
  }
  sleep(ms) { return new Promise(r => this.clock.setTimeout(r, ms)); }
  get stopped() { return Boolean(this.retired || this.resting); }
  set stopped(value) { this.resting = value; }
  start() { this.stopped = false; return this.sync("startup"); }
  retire() {
    this.retired = true;
    this.stop();
    return Promise.resolve(this.running).then(() => {}, () => {});
  }
  checkRetired() { if (this.retired) throw new SyncStop("retired", ""); }
  stop() {
    this.stopped = true;
    for (const k of ["timer", "touchTimer", "lazyTimer", "maintainTimer"]) { this.clock.clearTimeout(this[k]); this[k] = null; }
    this.gitCfgCache = null;
    this.cycleToken = 0;
    this.summary(true);
  }
  schedule(delay, reason = "timer") {
    if (this.stopped) return;
    this.clock.clearTimeout(this.timer);
    this.state.next = this.clock.now() + delay;
    this.timer = this.clock.setTimeout(() => { this.timer = null; void this.sync(reason); }, delay);
  }
  reconnect(reason = "online") { if (!this.stopped) { if (this.running) void this.sync(reason); else this.schedule(0, reason); } }
  teamActive() { if (this.clock.now() < this.teamActiveUntil) return true; try { return this.hooks.teamActive?.() === true; } catch { return false; } }
  working() { if (this.state.state !== "syncing") this.set({ state: "syncing" }); }
  trackingTip() { return this.lastTips.remote; }
  async askRemoteHead() {
    const repo = this.repo;
    if (typeof this.hooks.remoteHead !== "function" || !repo?.url || !repo.remoteBranch) { this.probeLive = false; return; }
    let timer = null, ans = null;
    try {
      ans = await Promise.race([
        Promise.resolve().then(() => this.hooks.remoteHead({ url: repo.url, branch: repo.remoteBranch })),
        new Promise(r => { timer = this.clock.setTimeout(() => r(null), 3000); }),
      ]);
    } catch {} finally { this.clock.clearTimeout(timer); }
    const sha = typeof ans?.sha === "string" ? ans.sha.toLowerCase() : "";
    this.probeLive = HASH_RE.test(sha);
    if (this.probeLive) this.remoteProbe = { sha };
  }
  needsFetch(repo, reason, { ahead, behind }) {
    const probe = this.remoteProbe, last = this.lastFetch;
    this.remoteProbe = null;
    if (!this.lastTips.remote || !last || last.empty || last.tracking !== repo.tracking || last.url !== repo.url) return true;
    if (ahead && !behind) return false;
    return !(probe && PROBE_REASONS.has(reason) && this.clock.now() - last.at < this.fetchFallbackMs && probe.sha === this.lastTips.remote.toLowerCase());
  }
  delivery(p) { return this.deliveries.get(String(p || ""))?.state || "local"; }
  setDelivery(p, state, seq) {
    this.deliveries.delete(p);
    this.deliveries.set(p, { state, seq });
    while (this.deliveries.size > 2048) this.deliveries.delete(this.deliveries.keys().next().value);
  }
  noteCommitted(paths) {
    this.hooks.removals?.forget(paths);
    for (const p of paths) { const e = this.deliveries.get(p); if (!e || e.seq <= this.commitSeq) this.setDelivery(p, "committed", e?.seq || 0); }
  }
  notePushed({ paths: outgoing, before, after }) {
    const paths = new Set(outgoing.filter(p => this.deliveries.get(p)?.state !== "local"));
    for (const [p, e] of this.deliveries) if (e.state === "committed") paths.add(p);
    for (const p of paths) this.setDelivery(p, "pushed", this.deliveries.get(p)?.seq || 0);
    this.announce("pushed", { paths: [...paths], before, after, at: this.clock.now() });
  }
  announce(hook, detail) {
    try { this.hooks[hook]?.(detail); } catch (err) { this.hookFailed(hook, err); }
  }
  hookFailed(hook, err) {
    if (this.failedHooks.has(hook)) return;
    this.failedHooks.add(hook);
    this._log("warn", "sync.hook-failed", { hook, error: String(err?.name || "Error") });
  }
  wake(reason = "focus") {
    if (this.stopped || this.running || ["offline", "auth", "unsupported", "error", "paused"].includes(this.state.state)) return;
    this.activity();
    if (!this.state.next || this.state.next - this.clock.now() > this.settings.fetchMs) this.schedule(0, reason);
  }
  markSelfWrite(paths, ttlMs = 2000, oids = null) {
    if (!Array.isArray(paths) || !paths.length) return;
    const until = this.clock.now() + ttlMs;
    for (const p of paths) if (typeof p === "string" && p) this.selfWritten.set(p, { until, oid: oids?.get(p) });
    this.selfWriteExpiry = Math.min(this.selfWriteExpiry, until);
  }
  isSelfWrite(p) {
    if (!p || !this.selfWritten.size) return false;
    const now = this.clock.now();
    if (now >= this.selfWriteExpiry) {
      let next = Infinity;
      for (const [k, { until }] of this.selfWritten) if (until <= now) this.selfWritten.delete(k); else next = Math.min(next, until);
      this.selfWriteExpiry = next;
    }
    return (this.selfWritten.get(p)?.until || 0) > now;
  }
  async holdsSelfWrite(p) {
    const { oid } = this.selfWritten.get(p);
    if (oid === undefined) return false;
    await Promise.resolve(this.running).catch(() => {});
    const data = await this.readBounded(p);
    if (!data) return oid === "" && !await this.lexists(p);
    return Boolean(bytesForBlob(data, oid));
  }
  onEdit(p, act) {
    if (this.privatePath(p)) return;
    if (!this.isSelfWrite(p)) act(); else void this.holdsSelfWrite(p).then(own => { if (!own) act(); });
  }
  markDirty(p = "") { this.onEdit(p, () => this.noteEdit(p, true)); }
  isActive() { try { return this.hooks.active ? this.hooks.active() !== false : true; } catch { return true; } }
  idleDelay(active = this.isActive()) {
    const base = active ? this.settings.fetchMs : Math.max(this.settings.fetchMs, this.settings.idleFetchMs ?? IDLE_FETCH_MS);
    const factor = QUIET_STEPS.find(([limit]) => this.clock.now() - this.lastActivity < limit)[1];
    return factor === 1 ? base : Math.max(base, Math.min(base * factor, active ? 60000 : 300000));
  }
  clearLazy() {
    this.storeStateSince.clear();
    this.clock.clearTimeout(this.lazyTimer);
    this.lazyTimer = null;
  }
  touch(p = "") { if (!layoutMod.temporaryPath(p)) this.onEdit(p, () => this.noteEdit(p)); }
  noteEdit(p, raw = false) {
    this.dirty = true;
    if (p) { this.namedEdits.add(p); this.setDelivery(p, "local", ++this.writeSeq); }
    if (raw) return;
    if (p && !this.isOwnFile(p)) this.diskNames.note(p);
    const waitMs = storeStateWaitMs(p);
    if (!waitMs) {
      this.activity();
      if (p && this.state.state === "synced") this.working();
    }
    if (this.stopped || this.parked()) return;
    if (waitMs) { if (!this.storeStateSince.has(waitMs)) this.storeStateSince.set(waitMs, this.clock.now()); this.armStoreState(); return; }
    const rec = RECORD.test(storeCanon(p));
    this.windowRecordsOnly = this.windowOpen ? this.windowRecordsOnly && rec : rec;
    this.windowOpen = true;
    this.armCommit();
  }
  parked() {
    if (this.state.state === "offline") return this.clock.now() - this.lastFailureAt < 15000;
    return ["auth", "unsupported", "error", "paused"].includes(this.state.state);
  }
  armCommit() {
    const now = this.clock.now();
    if (!this.touchTimer) this.firstTouch = now;
    else if (this.touchFast && this.windowRecordsOnly) return;
    this.clock.clearTimeout(this.touchTimer);
    this.fastCommits = this.fastCommits.filter(at => now - at < 60000);
    const fast = this.windowRecordsOnly && this.fastCommits.length < 4;
    this.touchFast = fast;
    const delay = fast ? 400 : Math.max(0, Math.min(DEBOUNCE, this.firstTouch + MAX_WAIT - now));
    this.touchTimer = this.clock.setTimeout(() => { this.touchTimer = null; if (fast) this.fastCommits.push(this.clock.now()); void this.sync("change"); }, delay);
  }
  storeStateDue() { let d = Infinity; for (const [w, s] of this.storeStateSince) d = Math.min(d, s + w); return d; }
  armStoreState(now = this.clock.now()) {
    this.clock.clearTimeout(this.lazyTimer);
    this.lazyTimer = null;
    const due = this.storeStateDue();
    if (Number.isFinite(due)) {
      this.lazyTimer = this.clock.setTimeout(() => { this.lazyTimer = null; this.dirty = true; void this.sync("store-state"); }, Math.max(0, due - now) + 50);
    }
  }
  sync(reason = "manual") {
    if (this.stopped) return Promise.resolve(this.status());
    if (this.running) {
      if (reason === "change") this.changedDuring = true;
      else { this.again = true; if (reason !== "hot") this.againFull = true; if (FORCED.has(reason)) this.againForced = reason; }
      return this.running;
    }
    if (FORCED.has(reason) || reason === "focus") this.activity();
    this.clock.clearTimeout(this.timer);
    this.timer = null;
    if (reason === "change") { this.clock.clearTimeout(this.touchTimer); this.touchTimer = null; }
    this.running = (async () => {
      let delay = this.settings.fetchMs, next = reason, nextReason = "timer";
      const pullsBefore = this.pullSeq;
      try {
        this.remoteProbe = null;
        if (PROBE_REASONS.has(reason)) await this.askRemoteHead();
        if (!this.stopped) {
          do {
            this.again = this.againFull = false;
            this.againForced = "";
            delay = await this.cycle(next);
            if (this.againFull) next = this.againForced || "change";
          } while (this.again && !this.stopped);
        }
      } finally { this.running = null; }
      if (delay === this.settings.fetchMs && (this.state.state === "synced" || (this.state.state === "waiting" && !this.state.message))) {
        const active = this.isActive(), now = this.clock.now();
        delay = this.idleDelay(active);
        if (active && this.teamActive()) delay = Math.min(delay, 5000);
        if (this.pullSeq !== pullsBefore) { this.regularCheckAt = now + delay; delay = Math.min(delay, AFTER_PULL_CHECK_MS); }
        else if (this.regularCheckAt > now) delay = Math.min(delay, this.regularCheckAt - now);
        if (active && this.settings.fetchMs > HOT_MS) { try { if (this.hooks.hot?.()) { delay = HOT_MS; nextReason = "hot"; } } catch {} }
        this.fetchFallbackMs = delay;
        if (this.probeLive) delay = Math.min(delay, active ? 2000 : 15000);
        if (!active) this.planMaintenance();
      }
      const waits = this.changedDuring && this.dirty && !this.stopped && !this.parked();
      this.changedDuring = false;
      this.schedule(delay, waits && nextReason === "hot" ? "change" : nextReason);
      if (waits) this.armCommit();
      return this.status();
    })();
    return this.running;
  }

  get vaultLock() { return (this._vaultLock ||= vaultLockOf(this)); }
  async exclusive(action, { waitMs = Infinity, lockMs = Math.min(waitMs, HOLD_WAIT_MS) } = {}) {
    const done = await takeTurn(this.root, this.clock, waitMs);
    if (!done) throw new SyncWait("Orbit Sync has not finished its current step.");
    let unlock = null;
    try {
      try { await this.locate(); } catch {}
      if (this.gitDir) unlock = await this.takeVault(lockMs);
      return await action();
    } finally {
      await unlock?.();
      done();
    }
  }
  async takeVault(waitMs) {
    let unlock = null;
    try { unlock = await this.vaultLock.take(waitMs); }
    catch (err) { throw new SyncStop("error", "Orbit Sync cannot write into the vault's Git folder.", `${this.vaultLock.file} (${err?.code || "Error"})`); }
    if (!unlock) throw new SyncWait("Another Obsidian is syncing this vault; this one waits for it.");
    return unlock;
  }
  busy() { return isTaken(this.root); }
  idle() { return this.exclusive(() => {}, { lockMs: Infinity }).catch(() => {}); }

  rmCached(paths) { return this.git.chunked(["rm", "--cached", "-q", "--ignore-unmatch"], paths); }
  inFileQueue(work) { return this.git?.land ? this.git.land(work) : work(); }
  setSkipped(skipped) { this.set({ skipped: collapseSkipped([...this.unspelt, ...skipped.filter(i => !SPELLINGS.has(i.reason))]) }); }
  get vaultFiles() {
    return new VaultFiles({ fs: this.fs, git: this.git, clock: this.clock, root: this.root, gitDir: this.gitDir, inConfig: p => inConfig(p, this.settings.configDir) });
  }
  sameFile(a, b) { return sameFile(this.fs, this.workFile(a), this.workFile(b)); }
  gitFile(name) { return nodePath.join(this.gitDir, name); }
  workFile(p) { return nodePath.join(this.root, ...p.split("/")); }
  exists(file) { return this.fs.stat(file).then(() => true, () => false); }
  lexists(p) { return this.fs.lstat(this.workFile(p)).then(() => true, e => !["ENOENT", "ENOTDIR"].includes(e?.code)); }
  diffNames(a, b) { return this.git.fields(["diff", "--name-only", "--no-renames", "-z", a, b]); }
  async readHead(p, len) {
    let h = null;
    try {
      h = await this.fs.open(this.workFile(p), "r");
      const buf = Buffer.alloc(len), { bytesRead } = await h.read(buf, 0, len, 0);
      return buf.subarray(0, bytesRead);
    } catch { return null; }
    finally { await h?.close?.().catch(() => {}); }
  }
  get pauses() {
    return (this._pauses ||= new PauseFile({ fs: this.fs, clock: this.clock, file: this.gitFile(PAUSE), log: (...record) => this._log(...record) }));
  }
  async halted() {
    if (!this.gitDir) return null;
    try { return await this.pauses.look(); }
    catch (err) { throw new SyncWait("The pause file of Orbit Sync cannot be read, so sync waits until it can.", `${this.gitFile(PAUSE)} (${err?.code || "Error"})`); }
  }
  showHalt(halt) {
    const kept = key => (JSON.stringify(halt[key]) === JSON.stringify(this.state[key]) ? this.state[key] : halt[key]);
    this.set({ paused: kept("paused"), holds: kept("holds"), ...(this.state.state === "unsupported" ? {} : { state: "paused", message: "Paused" }) });
  }
  async pause(ms = 0, by = "") {
    await this.locate();
    const at = this.clock.now();
    await this.pauses.pause({ until: ms > 0 ? at + ms : 0, by, at });
    if (this.busy()) this.set({ state: "busy", message: "Finishing the current step before pausing" });
    await this.exclusive(() => {}, { lockMs: Infinity });
    await this.lookAgain();
  }
  async resume({ sync = true } = {}) {
    await this.locate();
    await this.pauses.resume();
    return await this.lookAgain() && sync ? this.sync("resume") : this.status();
  }
  async hold(reason, { operationId = "" } = {}) {
    await this.locate();
    const token = await this.pauses.hold({ reason, operationId });
    let ending = null;
    try { await this.exclusive(() => {}, { waitMs: HOLD_WAIT_MS }); }
    catch (err) { await this.pauses.withdraw(token); await this.carryOn(); throw err; }
    const show = () => this.lookAgain().catch(() => {});
    await show();
    return {
      release: () => (ending ||= this.pauses.release(token).then(() => this.carryOn())),
      leave: () => { this.pauses.leave(token); return show(); },
    };
  }
  async releaseHold(operationId) {
    await this.locate();
    await this.pauses.releaseOperation(operationId);
    await this.carryOn();
  }
  async lookAgain() {
    const halt = await this.halted();
    if (halt) { this.showHalt(halt); return false; }
    this.set({ paused: null, holds: [], ...(["paused", "busy"].includes(this.state.state) ? { state: "idle", message: "" } : {}) });
    return true;
  }
  async carryOn() {
    try { if (await this.lookAgain() && !this.stopped) void this.sync("resume"); } catch {}
  }
  async checkPause() { const halt = await this.halted(); if (halt) { this.showHalt(halt); throw new SyncStop("paused", "Paused"); } }
  async assertGoing(whilePaused = "") {
    const halt = await this.halted();
    if (halt?.holds.some(h => !h.dead)) throw new Error("Orbit is changing files right now. Try again in a moment.");
    if (halt && whilePaused) throw new Error(whilePaused);
  }
  async unlessAsked(run) {
    const stop = new AbortController();
    let timer = null;
    const look = () => {
      timer = this.clock.setTimeout(async () => {
        if (await this.halted().then(Boolean, () => false)) stop.abort();
        else if (timer !== null) look();
      }, HOLD_POLL_MS);
    };
    look();
    try { return await run(stop.signal); }
    catch (err) {
      if (!stop.signal.aborted) throw err;
      await this.checkPause();
      throw new SyncWait("Waiting for another Git process");
    } finally { this.clock.clearTimeout(timer); timer = null; }
  }
  async locate() { if (!this.gitDir) this.gitDir = (await this.git.trimmed(["rev-parse", "--absolute-git-dir"])).replace(/\//g, nodePath.sep); return this.gitDir; }
  async checkGit() {
    if (this.gitVersion === undefined) this.gitVersion = (await this.git.trimmed(["version"])).replace(/^git version\s*/, "");
    return { version: this.gitVersion, supported: versionAtLeast(this.gitVersion, MIN_GIT) };
  }
  async lockFiles(repo = this.repo) {
    const c = await this.commonDir(), ref = n => `${nodePath.join(c, ...n.split("/"))}.lock`;
    return [this.gitFile("index.lock"), this.gitFile("HEAD.lock"), nodePath.join(c, "packed-refs.lock"), ...(repo ? [ref(`refs/heads/${repo.branch}`), ref(repo.tracking)] : [])];
  }
  async heldLocks(repo = this.repo) {
    const found = [];
    for (const file of await this.lockFiles(repo)) {
      try { found.push({ file, age: this.clock.now() - (await this.fs.stat(file)).mtimeMs }); } catch {}
    }
    if (found.some(i => i.age >= STALE_LOCK)) {
      let busy = null;
      try { busy = typeof this.git.running === "function" ? await this.git.running(this.root) : null; } catch {}
      for (const i of found) i.stale = i.age >= STALE_LOCK && busy !== true;
    }
    return found;
  }
  async waitForLocks(repo = null) {
    for (let w = 0; ; w++) {
      const locks = await this.heldLocks(repo);
      if (!locks.length) return true;
      if (await this.dropOwnLock(locks)) continue;
      if (locks.some(i => i.stale)) {
        this.set({ state: "blocked", message: "A stale Git lock stops sync", detail: locks.filter(i => i.stale).map(i => i.file).join("\n"), staleLock: true });
        return false;
      }
      if (w >= 5) { this.set({ state: "waiting", message: "Waiting for another Git process", detail: "" }); return false; }
      await this.sleep(1000);
    }
  }
  removeStaleLock() {
    return this.exclusive(async () => {
      await this.locate();
      const locks = await this.heldLocks();
      if (!locks.length) { this.set({ staleLock: false }); return false; }
      if (locks.some(i => i.age < STALE_LOCK)) throw new Error("The Git lock is recent; another Git process may still be running.");
      if (locks.some(i => !i.stale)) throw new Error("A Git process is still running in this vault; the lock was not removed.");
      for (const i of locks) await this.fs.unlink(i.file).catch(() => {});
      this._log("info", "sync.lock-removed", { count: locks.length, names: locks.map(i => nodePath.basename(i.file)) }, { keep: true });
      this.set({ staleLock: false });
      return true;
    }).finally(() => { void this.sync("lock removed"); });
  }

  async cycle(reason) {
    try { return await this.exclusive(() => this.cycleLocked(reason), { lockMs: 0 }); }
    catch (err) { return this.fail(err); }
  }
  async step(name, work, data = null) {
    const before = this.phase, started = this.clock.now(), awakeAt = this.clock.monotonic();
    this.phase = name;
    try { return await work(); }
    catch (err) { if (err && typeof err === "object" && !err.phase) { try { err.phase = name; } catch {} } throw err; }
    finally {
      const ms = this.clock.now() - started;
      if (ms - (this.clock.monotonic() - awakeAt) < 60000) {
        const e = (this.stats.phases[name] ||= { n: 0, total: 0, max: 0 });
        e.n++; e.total += ms; e.max = Math.max(e.max, ms);
        this.cyclePhases[name] = (this.cyclePhases[name] || 0) + ms;
        if (ms >= (SLOW[name] ?? Infinity)) { try { this.log?.perf?.(`sync.${name}`, ms, data ? data() : undefined); } catch {} }
      }
      this.phase = before;
    }
  }
  async cycleLocked(reason) {
    const started = this.clock.now(), awakeAt = this.clock.monotonic(), gitBefore = this.stats.git;
    this.stats.cycles++; this.cycleToken++; this.cyclePhases = {};
    try {
      const repo = await this.preflight();
      if (!repo) return this.state.state === "paused" ? this.pauseDelay() : this.state.state === "waiting" ? 2000 : ERROR_RETRY;
      this.state.reason = reason;
      await this.returnTaken();
      await this.refreshPending();
      await this.loadRecords();
      await this.finishPull(repo);
      const full = this.clock.now() - this.lastFull >= FULL_CHECK_MS || (reason !== "hot" && (this.dirty || FORCED.has(reason)));
      const commitStep = async flush => {
        this.checkRetired();
        await this.meetNotes(); await this.onBranch(repo);
        try { await this.step("commit", () => this.commitLocal(repo, { flush })); } catch (err) { this.dirty = true; throw err; }
      };
      if (full) await commitStep(MANUAL.has(reason));
      else if (reason !== "hot") this.stats.statusSkipped++;
      let pushes = 0, dirty = 0, pushed = false, aside = [], counts = await this.counts(repo);
      let fetchNow = this.needsFetch(repo, reason, counts);
      for (;;) {
        await this.checkPause();
        if (fetchNow) { fetchNow = false; await this.step("fetch", () => this.fetch(repo)); counts = await this.counts(repo); }
        await this.guardRemote(repo, this.lastTips.remote);
        let { ahead, behind } = counts;
        if (behind) {
          this.working();
          try { await this.step("integrate", () => this.integrate(repo, ahead, null, dirty < 3, aside)); }
          catch (err) {
            if (!err?.commitFirst || dirty++ >= 3) throw err;
            this.checkRetired();
            if (err.changed) aside = [...aside, ...await this.setAside(err.changed)];
            await commitStep(true); counts = await this.counts(repo); continue;
          }
          counts = await this.counts(repo); ({ ahead, behind } = counts);
        }
        this.set({ ahead, behind });
        if (!ahead) break;
        await this.checkPause(); await this.onBranch(repo);
        const outgoing = await this.preparePush(repo);
        this.working();
        try {
          await this.step("push", () => this.transfer(repo, outgoing.args));
          this.stats.pushes++; pushed = true; this.activity(); this.notePushed(outgoing); break;
        } catch (err) {
          if (classify(`${err.stderr || err.message}\n${err.stdout || ""}`) === "rejected" && ++pushes < PUSH_TRIES) {
            fetchNow = true;
            if (pushes > 1) await this.sleep(300 + Math.floor(this.clock.random() * 1200));
            continue;
          }
          throw err;
        }
      }
      if (pushed) { counts = await this.counts(repo); await this.guardRemote(repo, this.lastTips.remote); }
      if (reason !== "hot") await this.sortPrivateStep(reason, repo);
      if (this.auditDue && this.clock.now() >= (this.auditAfter || 0)) {
        try { await this.checkCrossed(""); } catch (err) { this._log("warn", "sync.access-audit-failed", { error: String(err?.name || "Error") }); }
      }
      this.failures = 0; this.lastFailure = "";
      if (!counts.ahead && !counts.behind) {
        for (const [p, e] of this.deliveries) if (e.state === "committed") this.setDelivery(p, "pushed", e.seq);
      }
      const late = this.writeSeq > this.commitSeq && [...this.namedEdits].some(p => !storeStateWaitMs(p));
      const pending = late || [...this.accessHeld].some(([p, e]) => e.reason === "typing" && this.deliveries.get(p)?.state === "local");
      this.set({ state: pending ? "waiting" : "synced", message: "", detail: "", at: pending ? this.state.at : this.clock.now(), ...counts });
      return this.settings.fetchMs;
    } catch (err) { return await this.fail(err); }
    finally {
      if (this.lent.size) { const back = this.lent; this.lent = new Set(); await this.keptConfig(back); }
      const ms = this.clock.now() - started, slept = ms - (this.clock.monotonic() - awakeAt) >= 60000, gitCount = this.stats.git - gitBefore;
      if (ms >= SLOW.cycle && !slept) { try { this.log?.perf?.("sync.cycle", ms, { reason, git: gitCount, state: this.state.state }); } catch {} }
      this.state.lastCycle = { reason, at: started, ms: slept ? null : ms, git: gitCount, state: this.state.state, phases: { ...this.cyclePhases } };
      this.summary(false);
    }
  }
  pauseDelay() {
    if (this.state.holds.some(h => !(h.operationId && h.dead))) return HOLD_POLL_MS;
    const u = Number(this.state.paused?.until) || 0;
    return u ? Math.max(1000, Math.min(PAUSE_POLL_MS, u - this.clock.now())) : PAUSE_POLL_MS;
  }
  summary(final) {
    if (!this.log || (!final && this.clock.now() - this.stats.since < 30 * 60000) || !this.stats.cycles) return;
    const min = Math.max(1, (this.clock.now() - this.stats.since) / 60000), s = this.stats, phases = {};
    for (const [n, e] of Object.entries(s.phases)) phases[n] = { n: e.n, avg: Math.round(e.total / Math.max(1, e.n)), max: Math.round(e.max) };
    try {
      this.deviceRecord("sync.summary", {
        minutes: Math.round(min), cycles: s.cycles, git: s.git, gitPerMinute: Math.round(s.git / min * 10) / 10,
        commits: s.commits, files: s.files, lazyDeferred: s.lazyDeferred, statusSkipped: s.statusSkipped,
        fetches: s.fetches, pulls: s.pulls, merges: s.merges, pushes: s.pushes, conflicts: s.conflicts, kept: s.kept, errors: s.errors, phases,
      });
    } catch {}
    this.resetStats();
  }
  async fail(err) {
    if (err?.state === "retired") return 0;
    if (err?.wait) { this.set({ state: "waiting", message: err.message, detail: err.detail || "" }); return 3000; }
    let ahead = this.state.ahead;
    try { if (this.repo && err?.state !== "paused") ahead = (await this.counts(this.repo)).ahead; } catch {}
    if (err instanceof SyncStop) {
      this.set({ state: err.state, message: err.message, detail: err.detail, nameClashes: err.clashes || [], ahead });
      if (err.state !== "paused") this.record("sync.stopped", { state: err.state, message: err.message, phase: this.phase });
      return err.state === "paused" ? this.pauseDelay() : ERROR_RETRY;
    }
    this.lastFailureAt = this.clock.now();
    let kind = err?.code === "ENOENT" ? (err instanceof GitError ? "unavailable" : "missing") : classify(err?.stderr || err?.message);
    if (err?.code === "TIMEOUT") kind = ["fetch", "push", "ls-remote"].includes(err.args?.[0]) ? "offline" : "timeout";
    const detail = String(err?.message || err).slice(0, 2000);
    this.stats.errors++;
    this.record("sync.error", { kind: kind || "error", phase: err?.phase || this.phase || "cycle", exit: err?.code ?? null, args: Array.isArray(err?.args) ? err.args.slice(0, 3).join(" ") : "" }, err);
    if (kind === "offline") {
      const d = BACKOFF[Math.min(this.failures++, BACKOFF.length - 1)];
      this.set({ state: "offline", message: "Offline", detail, ahead });
      return this.isActive() ? Math.min(d, 60000) : d;
    }
    const [st, msg, delay] = FAIL_MAP[kind] || ["error", "Sync failed", ERROR_RETRY];
    this.set({ state: st, message: msg, detail, ...(st === "waiting" || st === "unavailable" ? {} : { ahead }) });
    return delay;
  }
  record(event, data, err = null) {
    if (!this.log) return;
    const key = `${event}:${data?.kind || data?.state || ""}:${data?.phase || ""}:${String(err?.message || data?.message || "").slice(0, 120)}`;
    if (key === this.lastFailure) return;
    this.lastFailure = key;
    try {
      const roots = [[this.root, "<vault>"], [this.gitDir, "<git>"], [homeDir(), "~"]], sc = v => scrubText(v, roots);
      if (err) {
        const f = { name: String(err?.name || "Error"), message: sc(err?.message || err), code: err?.code ?? undefined };
        const d = { ...data, args: sc(data?.args || ""), stderr: sc(err?.stderr || "").slice(0, 300) };
        if (data?.kind === "offline") this.deviceRecord(event, { ...d, error: f }); else this.log.error?.(event, f, d);
      } else this.log.warn?.(event, { ...data, message: data?.message === undefined ? undefined : sc(data.message) });
    } catch {}
  }
  deviceRecord(event, data) { this.log?.info?.(event, data, { keep: "local" }); }

  async preflight() {
    const stop = (message, detail = "", extra = {}) => { this.set({ state: "blocked", message, detail, ...extra }); return null; };
    try { await this.locate(); } catch (err) { if (err?.code === "ENOENT") throw err; return stop("This vault is not a Git repository", String(err.message || "")); }
    const git = await this.checkGit();
    if (!git.supported) { this.set({ state: "unsupported", message: "Update Git to 2.38 or newer to use Orbit Sync", detail: `git ${git.version}` }); return null; }
    const halt = await this.halted();
    if (halt) { this.showHalt(halt); return null; }
    if (this.state.paused || this.state.holds.length) this.set({ paused: null, holds: [] });
    for (const [n, m] of STOPS) if (await this.exists(this.gitFile(n))) return stop(m);
    await this.cleanIndexes();
    if (await this.exists(this.gitFile("MERGE_HEAD"))) return stop("A merge is in progress outside Orbit Sync. Finish or abort it, then sync again.");
    const branch = await this.currentBranch();
    if (!branch) return stop("No branch is checked out");
    if (this.settings.branch && branch !== this.settings.branch) {
      return stop("Another branch is checked out. Orbit Sync syncs only its own branch on this device; switch back to sync.", `${this.settings.branch} → ${branch}`, { branch });
    }
    const { remote, merge, https, url } = await this.upstreamOf(branch);
    if (!remote || remote === "." || !merge.startsWith("refs/heads/")) return stop("The branch has no upstream branch", branch);
    const remoteBranch = merge.slice("refs/heads/".length), tracking = `refs/remotes/${remote}/${remoteBranch}`;
    if (this.settings.upstream && `${remote}/${remoteBranch}` !== this.settings.upstream) {
      return stop(
        "The branch's upstream changed. Orbit Sync syncs only with the upstream it started with on this device; set it back, or clear the synced branch in the settings to accept the new one.",
        `${this.settings.upstream} → ${remote}/${remoteBranch}`,
        { branch },
      );
    }
    const repo = { branch, remote, remoteBranch, tracking, https, url };
    if (!await this.waitForLocks(repo)) return null;
    if (this.state.staleLock) this.set({ staleLock: false });
    this.repo = repo;
    this.set({ branch, upstream: `${remote}/${remoteBranch}` });
    return repo;
  }

  async currentBranch() {
    try {
      const t = await this.fs.readFile(this.gitFile("HEAD"), "utf8"), m = /^ref: refs\/heads\/(.+?)\s*$/.exec(t);
      if (m && m[1] !== ".invalid") return m[1];
      if (HASH_RE.test(t.trim())) return "";
    } catch {}
    const ref = await this.git.trimmed(["symbolic-ref", "-q", "HEAD"], { ok: [0, 1] });
    return ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : "";
  }
  async configFile() {
    if (this.configPath) return this.configPath;
    let dir = this.gitDir;
    try { const c = (await this.fs.readFile(this.gitFile("commondir"), "utf8")).trim(); if (c) dir = nodePath.resolve(this.gitDir, c); } catch {}
    return (this.configPath = nodePath.join(dir, "config"));
  }
  async commonDir() { return nodePath.dirname(await this.configFile()); }
  async configStamp() { try { const s = await this.fs.stat(await this.configFile()); return `${s.mtimeMs}:${s.size}`; } catch { return ""; } }
  async upstreamOf(branch) {
    const stamp = await this.configStamp(), cached = this.upstreamCache;
    if (stamp && cached && cached.branch === branch && cached.stamp === stamp) return cached;
    const esc = branch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const lines = (await this.git.text(["config", "--get-regexp", `^branch\\.${esc}\\.(remote|merge)$|^remote\\..*\\.(url|pushurl)$`], { ok: [0, 1] })).split(/\r?\n/).filter(Boolean);
    let remote = "", merge = "";
    const urls = new Map(), fetchUrls = new Map();
    for (const l of lines) {
      const sp = l.indexOf(" ");
      if (sp < 0) continue;
      const k = l.slice(0, sp), v = l.slice(sp + 1).trim();
      if (k === `branch.${branch}.remote`) remote = v;
      else if (k === `branch.${branch}.merge`) merge = v;
      else if (k.startsWith("remote.")) {
        const n = k.slice(7, k.lastIndexOf("."));
        urls.set(n, [...(urls.get(n) || []), v]);
        if (k.endsWith(".url") && !fetchUrls.has(n)) fetchUrls.set(n, v);
      }
    }
    const rUrls = urls.get(remote) || [];
    const res = { branch, stamp, remote, merge, url: fetchUrls.get(remote) || "", https: rUrls.length > 0 && rUrls.every(u => /^https:\/\//i.test(u)) };
    this.upstreamCache = stamp ? res : null;
    return res;
  }
  async refTip(name) {
    const c = await this.commonDir();
    try { const t = (await this.fs.readFile(nodePath.join(c, ...name.split("/")), "utf8")).trim(); return HASH_RE.test(t) ? t : null; }
    catch (e) { if (!["ENOENT", "ENOTDIR", "EISDIR"].includes(e?.code)) return null; }
    const file = nodePath.join(c, "packed-refs");
    let st;
    try { st = await this.fs.stat(file); } catch (e) { return e?.code === "ENOENT" ? "" : null; }
    const stamp = `${st.mtimeMs}:${st.size}`;
    if (this.packedRefs?.stamp !== stamp) {
      const refs = new Map();
      try { for (const l of (await this.fs.readFile(file, "utf8")).split("\n")) { const m = /^([0-9a-f]{40,64}) (\S.*)$/.exec(l); if (m) refs.set(m[2], m[1]); } } catch { return null; }
      this.packedRefs = { stamp, refs };
    }
    return this.packedRefs.refs.get(name) || "";
  }
  async tips(repo) {
    const local = `refs/heads/${repo.branch}`;
    let head = await this.refTip(local), remote = head ? await this.refTip(repo.tracking) : null;
    if (!head || remote === null) {
      const rows = (await this.git.text(["for-each-ref", "--format=%(objectname) %(refname)", local, repo.tracking])).split("\n").filter(Boolean).map(r => r.split(" "));
      head = rows.find(([, r]) => r === local)?.[0] || "";
      remote = rows.find(([, r]) => r === repo.tracking)?.[0] || "";
    }
    return (this.lastTips = { head, remote });
  }
  async guardRemote(repo, tip) {
    if (!tip) return;
    const key = `${repo.tracking}\0${repo.url || ""}\0${await this.configStamp()}`;
    if (this.remoteSeenKey !== key) {
      const saved = await this.records.text(REMOTE_TIP).catch(err => { throw new SyncWait("Waiting for another Git process", `${this._gitRel(REMOTE_TIP)} (${err?.code || "Error"})`); });
      const [ref, sha, url] = (saved || "").trim().split(" "), known = ref === repo.tracking && HASH_RE.test(sha || "") && (!url || !repo.url || url === repo.url);
      Object.assign(this, { remoteSeenKey: key, remoteSeen: known ? sha : "" });
    }
    const seen = this.remoteSeen;
    if (seen === tip) return;
    if (seen && tip !== this.lastTips.head && !(await isAncestor(this.git, seen, tip)) && await isAncestor(this.git, seen, this.lastTips.head)) {
      throw new SyncStop("blocked", REWRITTEN, `${repo.remote}/${repo.remoteBranch}`);
    }
    this.remoteSeen = tip;
    await this.records.put(REMOTE_TIP, `${repo.tracking} ${tip}${repo.url ? ` ${repo.url}` : ""}\n`).catch(() => {});
  }
  async onBranch(repo) {
    const b = await this.currentBranch();
    if (b !== repo.branch) throw new SyncStop("blocked", "The checked-out branch changed during sync", `${repo.branch} → ${b || "HEAD"}`);
  }
  async cleanIndexes() {
    if (this.cleaned) return;
    this.cleaned = true;
    for (const n of (await this.fs.readdir(this.gitDir).catch(() => [])).filter(x => x.startsWith(INDEX) || x.startsWith(SCRATCH))) {
      try { if (this.clock.now() - (await this.fs.stat(this.gitFile(n))).mtimeMs > STALE_LOCK) await this.fs.unlink(this.gitFile(n)); } catch {}
    }
  }
  async preparePush(repo) {
    const { head, remote } = this.lastTips, target = `refs/heads/${repo.remoteBranch}`, args = ["push", "--porcelain"];
    if (remote) {
      if (!await isAncestor(this.git, remote, head)) throw new SyncStop("blocked", "Sync could not verify that the push preserves the team’s history, so your changes stay here until a maintainer checks the repository.", `${repo.remote}/${repo.remoteBranch}`);
      args.push(`--force-with-lease=${target}:${remote}`);
    } else if (!this.lastFetch?.empty) throw missingUpstream(repo);
    args.push("--", repo.remote, `${head}^{commit}:${target}`);
    const out = remote
      ? nameStatus(await this.git.fields(["diff", "--name-status", "--no-renames", "-z", remote, head]))
      : { paths: await this.git.fields(["ls-tree", "-r", "-z", "--name-only", head]) };
    const bad = (out.added || out.paths).filter(invalidName);
    if (bad.length) throw new SyncStop("blocked", "A commit to push has a file name that Windows cannot use. Rename the file, then sync again.", bad.slice(0, 20).join("\n"));
    return { args, paths: out.paths, before: remote, after: head };
  }
  async readGitConfig() {
    const stamp = await this.git.identityStamp?.(this.fs) || "", cached = this.gitCfgCache;
    if (cached && (stamp ? cached.stamp === stamp : this.cycleToken > 0 && cached.cycle === this.cycleToken)) return cached.cfg;
    const cfg = {}, raw = await this.git.text(["config", "--get-regexp", "^(user\\.(email|name|signingkey)|gpg\\.(format|program|(openpgp|x509|ssh)\\.program|ssh\\.defaultkeycommand)|commit\\.gpgsign|core\\.hookspath|hook\\..+\\.(event|command))$"], { ok: [0, 1] });
    for (const l of raw.split(/\r?\n/)) { const sp = l.indexOf(" "); if (sp > 0) cfg[l.slice(0, sp).toLowerCase()] = l.slice(sp + 1).trim(); }
    if (stamp || this.cycleToken > 0) this.gitCfgCache = { cycle: this.cycleToken, stamp, cfg };
    return cfg;
  }
  async localLogin() {
    const cfg = await this.readGitConfig();
    return loginOf(cfg["user.email"] || "", cfg["user.name"] || "", (await this.hooks.members?.()) || []);
  }

  async setAside(paths) {
    const waiting = new Map(this.emptied.paths().map(p => [p.toLowerCase(), p])), named = paths.map(p => waiting.get(p.toLowerCase()) || p), acc = new Map(), typing = new Set();
    for (const e of this.accessHeld?.values() || []) {
      for (const p of [e.path, e.from].filter(Boolean)) if (e.reason === "typing") typing.add(p); else acc.set(p.toLowerCase(), p);
    }
    for (const p of named) if (this.emptied.has(p) && !await this.emptied.isWrittenIn(this, p)) acc.set(p.toLowerCase(), p);
    const blocked = [...new Set(named.map(p => acc.get(p.toLowerCase())).filter(Boolean))], free = named.filter(p => !acc.has(p.toLowerCase()) && !typing.has(p));
    if (blocked.length) await this.keepHeldForPull(blocked);
    if (!free.length) return [];
    const { tracked } = await this.trackedFiles(this.repo), inHead = new Set(free.filter(p => tracked.has(p)));
    const unknown = free.filter(p => !this.held.has(p) && !inHead.has(p)), ignored = unknown.length ? await this.ignoredPaths(unknown) : new Set();
    if (ignored.size) await this.keepHeldForPull(unknown.filter(p => ignored.has(nfc(p))));
    const isTeamFolder = p => [...tracked].some(f => f.startsWith(`${p}/`)), ours = free.filter(p => this.held.has(p) && !isTeamFolder(p));
    const login = await this.localLogin(), now = new Date(this.clock.now()), moved = [];
    for (const p of ours) {
      let copy = copyPath(p, login, now);
      for (let n = 2; await this.lexists(copy); n++) copy = copyPath(p, `${login} ${n}`, now);
      const theirs = inHead.has(p) ? (await this.git.run(["cat-file", "--filters", `HEAD:${p}`])).stdout : null;
      if (!await this.inFileQueue(() => this.vaultFiles.makeWay(p, copy, theirs))) continue;
      this.held.delete(p);
      moved.push({ path: p, copy });
    }
    if (moved.length) {
      const restored = moved.map(i => i.path).filter(p => inHead.has(p)), told = moved.filter(i => !this.isConfig(i.path) && !inStore(i.path));
      this.set({ setAside: [...this.state.setAside, ...moved].slice(-50) });
      if (told.length) this.announce("onSetAside", told);
      if (restored.length) await this.hooks.afterRevert?.(restored);
    }
    return moved;
  }

  async counts(repo) {
    const { head, remote } = await this.tips(repo), key = `${head}..${remote}`;
    if (head && key === this.countsKey && this.countsValue) return { ...this.countsValue };
    let val;
    if (!remote) val = { ahead: head ? Number(await this.git.trimmed(["rev-list", "--count", head])) : 0, behind: 0 };
    else if (head === remote) val = { ahead: 0, behind: 0 };
    else { const [ahead, behind] = (await this.git.trimmed(["rev-list", "--left-right", "--count", `${head}...${remote}`])).split(/\s+/).map(Number); val = { ahead, behind }; }
    this.countsKey = head ? key : "";
    this.countsValue = val;
    return { ...val };
  }
  async proactiveAuthAllowed() {
    return (this.proactiveAuth ??= (await this.readJson(TRANSPORT_FILE)).value?.proactiveAuth !== false);
  }
  async dropProactiveAuth() {
    if (this.proactiveAuth === false) return;
    this.proactiveAuth = false;
    await this.writeJson(TRANSPORT_FILE, { proactiveAuth: false, at: this.clock.now() }).catch(() => {});
    try { this.deviceRecord("sync.proactive-auth-off", {}); } catch {}
  }
  async transfer(repo, args) {
    const cfg = ["http.lowSpeedLimit=1000", "http.lowSpeedTime=20"];
    if (repo?.https && await this.proactiveAuthAllowed()) cfg.push(PROACTIVE_AUTH);
    const run = config => this.unlessAsked(signal => this.git.run(args, { timeout: 120000, config, signal }));
    try { return await run(cfg); }
    catch (err) {
      if (!cfg.includes(PROACTIVE_AUTH) || classify(err?.stderr || err?.message) !== "auth") throw err;
      let res;
      try { res = await run(cfg.filter(x => x !== PROACTIVE_AUTH)); }
      catch (r) { if (classify(`${r?.stderr || r?.message}\n${r?.stdout || ""}`) === "rejected") await this.dropProactiveAuth(); throw r; }
      await this.dropProactiveAuth();
      return res;
    }
  }
  async confirmEmptyRemote(repo) {
    if (this.lastTips.remote || this.remoteSeen) throw missingUpstream(repo);
    const saved = await this.fs.stat(this._gitRel(REMOTE_TIP)).catch(err => {
      if (err?.code !== "ENOENT") throw err;
      return null;
    });
    if (saved) throw missingUpstream(repo);
    const refs = await this.transfer(repo, ["ls-remote", "--refs", repo.remote]);
    if (refs.stdout.length) throw missingUpstream(repo);
  }
  async fetch(repo) {
    this.stats.fetches++;
    this.lastFetch = null;
    if (!this.remoteSeen) await this.guardRemote(repo, this.lastTips.remote);
    let empty = false;
    try {
      await this.transfer(repo, ["fetch", "--no-tags", "--no-auto-maintenance", "--no-write-fetch-head", repo.remote, `refs/heads/${repo.remoteBranch}:${repo.tracking}`]);
    } catch (err) {
      if (/^ ?! \[rejected\].*\(non-fast-forward\)/m.test(err?.stderr || "")) throw new SyncStop("blocked", REWRITTEN, `${repo.remote}/${repo.remoteBranch}`);
      if (err?.code !== 128 || !err.stderr?.split(/\r?\n/).includes(`fatal: couldn't find remote ref refs/heads/${repo.remoteBranch}`)) throw err;
      await this.confirmEmptyRemote(repo);
      empty = true;
    }
    this.lastFetch = { tracking: repo.tracking, url: repo.url, at: this.clock.now(), empty };
  }

  async commitLocal(repo, options) {
    const named = this.namedEdits;
    for (const item of this.state.skipped) if (item.reason === UNREADABLE) named.add(item.path);
    this.namedEdits = new Set();
    try { return await this.withCommitIndex(index => this.commitThrough(index, repo, options, named)); }
    catch (err) { for (const p of named) this.namedEdits.add(p); throw err; }
    finally { this.renames.endStep(); }
  }
  async commitThrough(index, repo, { flush = false } = {}, notices) {
    this.dirty = this.unsavedNotes.size > 0; this.lastFull = this.clock.now(); this.windowOpen = this.windowRecordsOnly = false; this.commitSeq = this.writeSeq; this.heldConflicts.beginStep();
    await this.readPrivateNames();
    await this.settleNotes();
    await this.settlePending();
    await this.heldConflicts.sort();
    if (!this.auditState) await this.loadAudit().catch(() => {});
    const respelt = await this.commitSpelling(repo), kept = await this.keptConfig(), { turn } = this.renames;
    const entries = parseStatus(await this.git.text(["status", "--porcelain=v1", "-z", "--untracked-files=all"]));
    await this.indexChecks.check(this, index, entries, notices);
    const listed = new Set(entries.map(e => e.path));
    this.noteCommitted(respelt.filter(p => !listed.has(p)));
    this.missing = new Set(entries.flatMap(e => [...(deletedOf(e) ? [e.path] : []), ...(e.from ? [e.from] : [])]));
    this.hooks.removals?.settle([...this.missing]);
    if (!entries.length) {
      this.setSkipped([]);
      if (this.state.heldDeletes) this.set({ heldDeletes: null });
      this.held = new Set(); this.heldDeletions = new Set(); this.deleteGrant = new Set(); this.deleteCheck = null;
      this.clearLazy();
      await this.holdEmptied([]);
      await this.halfMoves.end(this, []);
      try { await this.hooks.access?.(); } catch (err) { this.hookFailed("access", err); }
      await this.settleAccess(new Map());
      await this.heldConflicts.release(new Set(), new Set());
      if (this.renames.isOpen) { const { head: parent, tracked } = await this.trackedFiles(repo); this.renames.carriedOut({}, { parent, turn, tracked, waits: () => false }); }
      await this.saveRenames();
      return 0;
    }
    const unmerged = entries.filter(e => UNMERGED.has(e.x + e.y));
    if (unmerged.length) {
      throw new SyncStop("blocked", "Git's index has unmerged files (for example after git stash pop). Resolve them with Git, then sync again.", unmerged.slice(0, 20).map(e => e.path).join("\n"));
    }
    const { head: parent, tracked, lower: lowerHead, dotFolders } = await this.trackedFiles(repo);
    const lowerNew = new Map(), lower = { get: k => lowerNew.get(k) ?? lowerHead.get(k), set: (k, v) => lowerNew.set(k, v) };
    let folders = null;
    const folderMap = () => (folders ||= this.foldersOf(tracked));
    const tops = this.privateUnknown ? new Set([...tracked].map(p => pathKey(topOf(p)))) : null, leaving = this.missing;
    const caseVariant = new Set(), lowerKept = new Set(entries.filter(e => !deletedOf(e)).map(e => pathKey(e.path)));
    for (const p of leaving) if (lowerKept.has(pathKey(p)) && !entries.some(e => e.path === p && !deletedOf(e))) caseVariant.add(p);
    for (const e of entries) {
      if (!"ARC?".includes(e.x) || tracked.has(e.path) || !e.path.includes("/")) continue;
      const sp = this.spellFolders(e.path, folderMap());
      if (sp === e.path) continue;
      const a = e.path.split("/"), b = sp.split("/");
      for (let i = 0; i < a.length - 1; i++) {
        if (a[i] === b[i]) continue;
        const old = `${b.slice(0, i + 1).join("/")}/`, under = [...tracked].filter(f => f.startsWith(old));
        if (under.length && under.every(f => leaving.has(f))) {
          const np = a.slice(0, i + 1).join("/");
          folders.set(pathKey(np), np);
        } else break;
      }
    }
    this.renames.spell({ tracked, lower: lowerHead, spellFolders: p => this.spellFolders(p, folderMap()) });
    const candidates = new Map(), skipped = [], temporary = new Set();
    for (const entry of entries) {
      if ((layoutMod.temporaryPath(entry.path) || isHalfCopy(entry.path)) && !(tracked.has(entry.path) && deletedOf(entry))) {
        temporary.add(entry.path);
        if (entry.from) temporary.add(entry.from);
        continue;
      }
      for (const item of [{ path: entry.path, x: entry.x, y: entry.y }, ...(entry.from ? [{ path: entry.from, x: "D", y: " " }] : [])]) {
        let p = item.path;
        if (candidates.has(p)) continue;
        if (p.endsWith("/")) {
          skipped.push({ path: p, reason: this.privatePath(p) ? "inside the private folder" : OWN_REPOSITORY });
          continue;
        }
        const added = !tracked.has(p) && item.x !== "D", deleted = deletedOf(item);
        let reason = this.privatePath(p) ? "inside the private folder"
          : this.unsettled.has(p) ? NOT_HERE_YET
            : !added ? "" : invalidName(p) || unsharedName(p, dotFolders) || (tops && p.includes("/") && !tops.has(pathKey(topOf(p))) ? PRIVATE_UNKNOWN : "");
        if (!reason && added && p.includes("/")) {
          const sp = this.spellFolders(p, folderMap());
          if (sp !== p) {
            if (!candidates.has(sp) && await this.sameFile(p, sp)) {
              let unstaged = true;
              if (item.x !== "?") { try { await this.git.run(["rm", "--cached", "-q", "--ignore-unmatch", "--", p]); } catch { unstaged = false; } }
              if (unstaged) { p = sp; caseVariant.delete(sp); }
              else reason = "could not be staged under the folder's spelling; tried again at the next sync";
            } else reason = "folder name differs from an existing folder only in letter case";
          }
          if (!reason) addFolders(p, folders);
        }
        if (!reason && added) {
          const k = pathKey(p), other = lower.get(k);
          if (other && other !== p && !leaving.has(other)) reason = "name differs from another file only in letter case";
          else lower.set(k, p);
        }
        if (!reason && !deleted) {
          try { const st = await this.fs.lstat(this.workFile(p)); reason = st.isSymbolicLink() ? IS_LINK : st.size > this.settings.maxBytes ? TOO_LARGE : ""; } catch {}
        }
        if (reason) skipped.push({ path: p, reason });
        else candidates.set(p, { path: p, x: item.x, y: item.y, status: item.x + item.y, untracked: item.x === "?" });
      }
    }
    const keptHere = kept.filter(i => candidates.delete(i.path));
    skipped.push(...keptHere.filter(i => i.reason));
    let guard = null;
    try { guard = await this.hooks.protection?.(); }
    catch (err) {
      this.record("sync.protection-unavailable", {}, err);
      throw new SyncWait("Orbit Sync could not check the protection rules, so your changes stay here until it can.");
    }
    if (guard?.rules && candidates.size) skipped.push(...await this.step("protect", () => this.protect(candidates, tracked, guard)));
    this.setSkipped(skipped);
    const list = [...candidates.values()], signing = await this.signing.mode();
    const filtered = this.hooks.filterCommit
      ? await this.hooks.filterCommit(list, { signing: { required: signing.required, usable: signing.usable, failing: signing.ssh && signing.failing } })
      : { stage: list.map(i => i.path), revert: [] };
    const named = items => (items || []).map(i => (typeof i === "string" ? i : i?.path)).filter(p => candidates.has(p));
    let reverting = named(filtered?.revert), revert = [];
    const removedAttrs = [];
    if (reverting.length) await this.inFileQueue(async () => {
      if (filtered.checkedReverts) reverting = await this.recheckReverts(reverting, parent, filtered.checkedReverts);
      const attrs = reverting.filter(isGitattributes);
      revert = reverting.filter(p => tracked.has(p) && !isGitattributes(p));
      if (revert.length) {
        this.markSelfWrite(revert, 2000, await this.headBlobs(revert));
        const { undone, waits } = await this.undoEdits(revert, filtered.checkedReverts ? parent : "HEAD");
        revert = undone;
        for (const path of waits) skipped.push({ path, reason: NOT_HERE_YET });
        if (waits.length) this.setSkipped(skipped);
      }
      if (attrs.length) {
        const keptRoot = this._gitRel(keptFolder(this.clock.now())), entries = parent ? await this.treeEntries(parent, attrs) : new Map();
        const restored = [];
        for (const p of attrs) {
          const entry = entries.get(p);
          try {
            const copy = await this._backupKept(p, keptRoot);
            if (copy !== undefined && Boolean(entry) === tracked.has(p) && (copy === null) === deletedOf(candidates.get(p))
              && await this.replaceKept(p, copy, entry)) {
              if (entry) restored.push(p); else removedAttrs.push(p);
              continue;
            }
            skipped.push({ path: p, reason: "managed by the maintainers; changed while it was kept aside" });
          } catch { skipped.push({ path: p, reason: "managed by the maintainers; could not be kept aside" }); }
        }
        if (restored.length) {
          await this.setIndex(restored.map(p => [p, entries.get(p)]));
          this.markSelfWrite(restored, 2000, new Map(restored.map(p => [p, entries.get(p).sha])));
          revert.push(...restored);
        }
        this.setSkipped(skipped);
      }
    });
    if (revert.length) await this.hooks.afterRevert?.(revert);
    if (removedAttrs.length) { this.markSelfWrite(removedAttrs, 2000, new Map(removedAttrs.map(p => [p, ""]))); await this.hooks.afterRevert?.(removedAttrs); }
    const unstage = reverting.filter(p => !tracked.has(p));
    if (unstage.length) await this.rmCached(unstage);
    if (filtered?.skipped?.length) { skipped.push(...filtered.skipped); this.setSkipped(skipped); }
    let stage = named(filtered?.stage).filter(p => !reverting.includes(p));
    const stageMap = new Map(stage.map(p => [p, candidates.get(p)]));
    const rewritten = new Set(await this.attributeRewrites(stageMap, tracked));
    if (rewritten.size) {
      stage = stage.filter(p => !rewritten.has(p));
      for (const p of rewritten) skipped.push({ path: p, reason: ATTRIBUTE_REWRITE });
      this.setSkipped(skipped);
    }
    const needsSigning = p => (signing.required !== false && this.hooks.signedOnly?.(p) === true) || this.hooks.signersFile?.(p) === true;
    const holdUnsigned = (paths, addHeld) => {
      for (const p of paths) { if (addHeld) this.held.add(p); skipped.push({ path: p, reason: SIGNING_HELD }); }
      this.setSkipped(skipped);
    };
    if (!signing.usable) {
      const unsigned = stage.filter(needsSigning);
      if (unsigned.length) { stage = stage.filter(p => !unsigned.includes(p)); holdUnsigned(unsigned, false); }
    }
    const stagedByHand = new Set(entries.filter(e => e.x !== " " && e.x !== "?").flatMap(e => [e.path, e.from].filter(Boolean)));
    index.begin({ parent, staged: stagedByHand, deleted: new Set(list.filter(deletedOf).map(i => i.path)), leaving: caseVariant });
    const changed = entries.filter(e => tracked.has(e.path) && !deletedOf(e)).map(e => e.path), going = new Set(stage);
    const pages = new Map([...this.renames.pages()].filter(([p, from]) => tracked.has(from) && (p === from || pathKey(p) !== pathKey(from)))), renamed = stage.filter(p => pages.has(p) && !tracked.has(p) && !deletedOf(candidates.get(p)));
    const { unread, left } = await this.holdEmptied([...changed.filter(p => going.has(p)), ...renamed], { later: changed.filter(p => !going.has(p)), pages });
    if (unread.size) { for (const p of unread) skipped.push({ path: p, reason: UNREADABLE }); this.setSkipped(skipped); }
    stage = stage.filter(p => !unread.has(p) && !left.includes(p) && !this.emptied.concerns(p));
    const told = () => new Map([...this.renames.pagesSince(turn), ...entries.filter(e => e.from && e.x === "R").map(e => [e.path, e.from])]);
    const waiting = taken => [...new Set([...skipped.map(i => i.path), ...candidates.keys(), ...this.renames.movedSince(turn, p => taken.get(p))])].filter(p => !tracked.has(p) && !taken.get(p) && !p.endsWith("/"));
    const movesOf = (gone, taken) => ({ gone, told: told(), waiting: waiting(taken), sent: new Map([...taken].filter(([p, entry]) => entry && !tracked.has(p)).map(([p, entry]) => [p, entry.sha])) });
    stage = await this.holdDeletions(stage, candidates, tracked, index, movesOf);
    stage = await this.accessStep(stage, candidates, tracked, entries, index);
    let deferred = new Set();
    if (stage.length && stage.every(p => storeStateWaitMs(p) > 0) && !revert.length && !flush) {
      const now = this.clock.now(), present = new Set(stage.map(storeStateWaitMs));
      for (const w of [...this.storeStateSince.keys()]) if (!present.has(w)) this.storeStateSince.delete(w);
      for (const w of present) if (!this.storeStateSince.has(w)) this.storeStateSince.set(w, now);
      if (now < this.storeStateDue()) { deferred = new Set(stage); stage = []; this.stats.lazyDeferred++; this.armStoreState(now); }
    }
    if (stage.length) this.clearLazy();
    const now = await index.take(stage), barred = [...index.left].filter(([, reason]) => reason).map(([path, reason]) => ({ path, reason }));
    if (barred.length) { skipped.push(...barred); this.setSkipped(skipped); }
    const inStage = new Set(stage), here = [...candidates.keys()].filter(p => tracked.has(p) && !deletedOf(candidates.get(p))), stays = [...skipped.map(i => i.path), ...candidates.keys(), ...waiting(now)].filter(p => index.left.has(p) || !inStage.has(p));
    const { half, tied } = await this.halfMoves.find(this, { ...movesOf(stage.filter(p => now.get(p) === null), now), changed: here, going: stage.filter(p => now.has(p)), stays, tracked });
    await this.halfMoves.end(this, waiting(now));
    if (skipped.some(i => i.reason === UNREADABLE)) this.dirty = true;
    if (half.size || tied.length) {
      const left = new Set([...half, ...tied]);
      stage = stage.filter(p => !left.has(p));
      skipped.push(...[...half].map(path => ({ path, reason: HALF_MOVE })), ...tied.map(path => ({ path, reason: TIED })));
      this.setSkipped(skipped);
    }
    const staging = new Set(stage.filter(p => !index.left.get(p)));
    this.held = new Set([...skipped, ...keptHere].map(i => i.path).concat(list.map(i => i.path).filter(p => !staging.has(p) && !reverting.includes(p) && !deferred.has(p))));
    const unstaged = [...stagedByHand].filter(p => this.held.has(p) || temporary.has(p) || (staging.has(p) && !now.has(p) && !index.left.has(p)));
    if (unstaged.length) await this.git.chunked(["reset", "-q"], unstaged);
    const settleRenames = async made => {
      const sent = new Set(made?.paths), unsent = new Set([...skipped.map(i => i.path), ...candidates.keys()].filter(p => !sent.has(p)));
      this.renames.carriedOut(made || {}, { parent, turn, tracked, waits: p => unsent.has(p) });
      await this.saveRenames();
    };
    if (!stage.some(p => now.has(p))) { await settleRenames(null); return 0; }
    this.working();
    const made = await this.commitChecked(repo, index, stage, { signing, needsSigning, holdUnsigned, groups: filtered?.checkedGroups, pages: this.movedPages(turn) });
    await settleRenames(made);
    if (!made) return 0;
    this.noteCommitted(made.paths);
    await this.noteMade(repo, parent, made, made.named);
    return made.named.length;
  }
  async noteMade(repo, parent, made, written) {
    await this.tips(repo);
    try {
      this.hooks.afterCommit?.(written, {
        before: parent, after: made.commit, added: made.added, modified: made.modified, deleted: made.deleted, at: this.clock.now(), signed: made.signed,
      });
    } catch {}
    this.stats.commits++; this.stats.files += made.named.length; this.activity();
  }

  async attributeRewrites(candidates, tracked) {
    if (!candidates.size || ![...tracked, ...candidates.keys()].some(isGitattributes)) return [];
    const binary = [];
    for (const item of candidates.values()) {
      if (!deletedOf(item) && (BINARY_EXTENSIONS.has(extension(item.path)) || Boolean((await this.readHead(item.path, 8000))?.includes(0)))) binary.push(item.path);
    }
    if (!binary.length) return [];
    const fields = await this.git.fields(["check-attr", "-z", "--stdin", ...REWRITE_ATTRIBUTES], { input: Buffer.from(binary.map(p => `${p}\0`).join(""), "utf8") });
    const found = new Map();
    for (let i = 0; i + 2 < fields.length; i += 3) { const [p, n, v] = fields.slice(i, i + 3); if (!found.has(p)) found.set(p, {}); found.get(p)[n] = v; }
    const held = binary.filter(p => rewritesBinary(found.get(p) || {}));
    if (held.length) this._log("warn", "sync.attributes-rewrite-held", { count: held.length, paths: held.slice(0, 20) });
    return held;
  }
  async keptConfig(back = null) {
    try { return (await this.hooks.settleConfig?.({ lent: this.lent, back })) || []; }
    catch (err) { this._log("warn", "sync.config-unsettled", { error: String(err?.name || "Error") }); return []; }
  }
  async trackedFiles(repo) {
    const head = repo ? (await this.tips(repo)).head : "";
    if (head && this.trackedCache?.head === head) return this.trackedCache;
    let tracked = null;
    if (head && this.trackedCache?.head) {
      const diff = await this.git.run(["diff-tree", "--no-commit-id", "--name-status", "-r", "-z", "--no-renames", this.trackedCache.head, head], { ok: [0, 128] });
      if (diff.code === 0) {
        tracked = new Set(this.trackedCache.tracked);
        const toks = diff.stdout.toString("utf8").split("\0").filter(Boolean);
        for (let i = 0; i + 1 < toks.length; i += 2) { if (toks[i][0] === "A") tracked.add(toks[i + 1]); else if (toks[i][0] === "D") tracked.delete(toks[i + 1]); }
      }
    }
    if (!tracked) tracked = new Set(await this.git.fields(["ls-tree", "-r", "-z", "--name-only", head || "HEAD"], { ok: head ? [0] : [0, 128] }));
    const lower = new Map(), dotFolders = new Set();
    for (const p of tracked) { lower.set(pathKey(p), p); const s = p.indexOf("/"); if (s > 0 && p[0] === ".") dotFolders.add(p.slice(0, s)); }
    const val = { head, tracked, lower, dotFolders };
    this.trackedCache = head ? val : null;
    return val;
  }
  async accessStep(stage, candidates, tracked, entries, index) {
    try {
      const out = await this.step("access", () => this.holdAccess(stage, candidates, tracked, entries, index), () => ({ held: this.accessHeld?.size || 0 }));
      if (this.state.accessError?.kind === "step") this.set({ accessError: null });
      return out;
    } catch (err) {
      this._log("error", "sync.access-failed", err, { phase: "access", rulesSeen: Boolean(this.accessRulesSeen) });
      let guard = this.accessGuardNow?.rules ? this.accessGuardNow : this.lastAccessGuard?.rules ? this.lastAccessGuard : null;
      if (!guard) { try { guard = (await this.hooks.accessFallback?.()) || null; } catch {} }
      const staging = new Set(stage), actionOf = this.actionOf(candidates, tracked), now = this.clock.now(), held = new Map();
      for (const p of this.pendingHeld?.keys() || []) if (staging.has(p)) held.set(p, { path: p, action: actionOf(p), owners: [], reason: "merge", mixed: false, since: now });
      for (const p of stage) if (!held.has(p) && this.waitsForNote(p)) held.set(p, { path: p, action: actionOf(p), owners: [], reason: "typing", mixed: false, since: now });
      for (const e of this.accessHeld?.values() || []) if ((staging.has(e.path) || (e.from && staging.has(e.from))) && !held.has(e.path)) held.set(e.path, e);
      if (guard?.unknown) this.holdUnjudged(stage, actionOf, held, now);
      if (guard?.rules) {
        try { for (const [p, e] of this.refusalsUntilRead(stage, actionOf, guard, held, { tracked, waitingForMoves: err?.waitingForMoves })) held.set(p, { ...e, mixed: false, since: this.accessHeld?.get(p)?.since || now }); }
        catch { for (const p of stage) if (!held.has(p)) held.set(p, { path: p, action: actionOf(p), owners: [], reason: "rules", mixed: false, since: now }); }
        await this.holdWays(held, stage, actionOf, []).catch(() => {});
        for (const e of held.values()) e.since ??= now;
      }
      this.set({ accessError: { kind: "step", at: now, error: String(err?.name || "Error"), kept: Boolean(guard?.rules) } });
      this.accessHeld = held;
      try { this.showHeld(); } catch {}
      const skip = new Set();
      for (const e of held.values()) { skip.add(e.path); if (e.from) skip.add(e.from); }
      return stage.filter(p => !skip.has(p) && !this.heldConflicts.count(p));
    }
  }
  async holdDeletions(stage, candidates, tracked, index, movesOf) {
    const gone = stage.filter(p => tracked.has(p) && deletedOf(candidates.get(p))), doubted = doubtful(gone);
    if (!doubted.length) this.deleteCheck = null;
    else {
      const now = await index.take(stage.filter(p => !deletedOf(candidates.get(p)) && !this.waitsForNote(p))), written = new Map([...now].flatMap(([p, e]) => (e ? [[p, e.sha]] : [])));
      const seen = movesOf(gone, now), half = await this.halfMoves.pair(this, seen), deleted = gone.filter(p => inStore(p) || !half.has(p));
      const moves = new Map([...seen.sent.keys()].filter(p => seen.told.has(p)).map(p => [seen.told.get(p), p]));
      const key = JSON.stringify([this.lastTips.head, deleted, [...half], [...moves], [...written], this.hooks.removals?.noted(doubted)]);
      if (this.deleteCheck?.key !== key) this.deleteCheck = { key, lost: await lostFiles(this, { deleted, half, moves, written, tracked }) };
    }
    const lost = this.deleteCheck?.lost || [], waiting = doubtful(lost.filter(p => !this.deleteGrant.has(p)));
    if (!waiting.length) {
      if (this.state.heldDeletes) this.set({ heldDeletes: null });
      this.heldDeletions = new Set();
      if (!lost.length) this.deleteGrant = new Set();
      return stage;
    }
    const first = !this.state.heldDeletes, count = waiting.length, records = waiting.filter(inStore).length;
    this.heldDeletions = new Set(waiting);
    this.set({ heldDeletes: { at: this.state.heldDeletes?.at || this.clock.now(), count, records, paths: waiting.slice(0, 20) } });
    if (first) {
      this._log("warn", "sync.deletions-held", { count, records, deleted: gone.length, folders: [...new Set(waiting.map(p => p.split("/")[0]))].slice(0, 20) });
      try { this.hooks.onDeletionsHeld?.({ count, records }); } catch {}
    }
    return stage.filter(p => !this.heldDeletions.has(p));
  }
  confirmDeletions() {
    for (const p of this.heldDeletions) this.deleteGrant.add(p);
    this.deleteCheck = null;
    this._log("info", "sync.deletions-confirmed", { count: this.heldDeletions.size }, { keep: true });
    return this.sync("manual");
  }
  async restoreDeletions() {
    const restored = await this.exclusive(async () => {
      await this.locate();
      await this.assertGoing("Sync is paused; resume it, then restore the files.");
      const missing = new Set();
      for (const p of this.heldDeletions) if (!await this.lexists(p)) missing.add(p);
      if (missing.size) await this.wantBack([...missing]);
      const count = missing.size && (await this.landLate()).filter(p => missing.has(p)).length;
      this.deleteCheck = null;
      this._log("info", "sync.deletions-restored", { count }, { keep: true });
      return count;
    });
    await this.sync("manual");
    return restored;
  }

  async loadRecords() {
    for (const [record, file] of [[this.emptied, EMPTIED], [this.halfMoves, HALF_MOVES], [this.renames, RENAMES]]) await record.load(this).catch(err => { throw new SyncWait(UNREAD_EMPTIED, `${this._gitRel(file)} (${err?.code || "Error"})`); });
  }
  async holdEmptied(paths, options) {
    const { fresh, unread, left } = await this.emptied.hold(this, paths, options), files = this.emptied.list(), shown = files.slice(0, MAX_EMPTIED);
    if (JSON.stringify(shown) !== JSON.stringify(this.state.heldEmptied?.files || [])) this.set({ heldEmptied: files.length ? { count: files.length, files: shown } : null });
    if (fresh.length) {
      this._log("warn", "sync.files-emptied", { count: fresh.length, paths: fresh.slice(0, 20) }, { keep: true });
      this.announce("onEmptied", { count: fresh.length, paths: fresh });
    }
    if (left.length) await this.keepHeldForPull(left);
    return { unread, left };
  }
  async restoreEmptied(paths = this.emptied.paths()) {
    const restored = await this.exclusive(async () => {
      await this.locate();
      await this.assertGoing(DECIDE_LATER);
      const keptRoot = this._gitRel(keptFolder(this.clock.now())), names = new Map(paths.map(p => [p, this.emptied.teamNameOf(p)])), head = await this.treeEntries("HEAD", [...names.values()]), done = [];
      await this.inFileQueue(async () => {
        for (const p of paths) {
          try {
            const kept = await this._backupKept(p, keptRoot), entry = head.get(names.get(p));
            if (kept !== undefined && entry && await this.replaceKept(p, kept, entry)) done.push(p);
          } catch (err) { this._log("warn", "sync.emptied-kept-waiting", { path: p, error: String(err?.code || err?.name || "Error") }); }
        }
        const same = done.filter(p => names.get(p) === p);
        if (same.length) await this.setIndex(same.map(p => [p, head.get(p)]));
      });
      await this.emptied.settle(this, done);
      this._log("info", "sync.emptied-restored", { count: done.length, paths: done.slice(0, 20) }, { keep: true });
      return done.length;
    });
    await this.sync("manual");
    if (restored < paths.length) throw new Error("Some of these files changed just now or are open in another program, so they still wait. Try again in a moment.");
    return restored;
  }
  async publishEmptied(paths) {
    await this.exclusive(async () => {
      await this.locate();
      await this.assertGoing(DECIDE_LATER);
      await this.emptied.publish(this, paths);
      this._log("info", "sync.emptied-published", { count: paths.length, paths: paths.slice(0, 20) }, { keep: true });
    });
    return this.sync("manual");
  }

  foldersOf(tracked) {
    const folders = new Map();
    for (const p of tracked) addFolders(p, folders);
    return folders;
  }
  spellFolders(p, folders) {
    const parts = p.split("/"), name = parts.pop(), out = [];
    for (const part of parts) { const k = folders.get(pathKey([...out, part].join("/"))); out.push(k ? k.split("/").pop() : part); }
    return [...out, name].join("/");
  }
  async headBlobs(paths) {
    const out = new Map();
    for (const [p, e] of await lsTreeBlobs(this.git, "HEAD", paths)) out.set(p, e.sha);
    return out;
  }
  async hashFiles(paths, index) {
    const out = new Map(), odd = paths.filter(p => /[\r\n]/.test(p)), list = paths.filter(p => !odd.includes(p));
    if (!paths.length) return out;
    const batch = async files => {
      try {
        const shas = (await this.git.text(["hash-object", "--stdin-paths"], { input: Buffer.from(files.map(p => `${p}\n`).join(""), "utf8") })).split("\n").filter(Boolean);
        if (shas.length === files.length) files.forEach((p, i) => out.set(p, shas[i]));
      } catch {}
    };
    if (list.length) await batch(list);
    if (index && list.length && !out.size) {
      const refused = await index.unreadable(list);
      if (refused.size && refused.size < list.length) await batch(list.filter(p => !refused.has(p)));
    }
    for (const p of out.size || index ? odd : paths) { try { out.set(p, (await this.git.trimmed(["hash-object", "--", p])) || ""); } catch {} }
    return out;
  }

  async integrate(...args) {
    let release = null, changed = [];
    try { release = await this.hooks.holdRenames?.(); } catch (err) { this.hookFailed("holdRenames", err); }
    try { return (changed = await this.integrateNow(...args)); }
    finally { void release?.(changed); }
  }
  async integrateNow(repo, ahead, resumed = null, mayCommit = false, aside = []) {
    const before = resumed?.before || this.lastTips.head || await revParseHead(this.git);
    let target = resumed?.target || this.lastTips.remote || repo.tracking;
    if (ahead) { target = await this.step("merge", () => this.mergeInMemory(repo, before), () => this.mergeTiming); this.stats.merges++; }
    const targetCommit = resumed || ahead ? target : this.lastTips.remote || target;
    await this.checkPause(); await this.onBranch(repo);
    let delta = null;
    const pullDelta = () => (delta ||= this.pulledFiles(before, target));
    const list = async () => (await pullDelta()).paths;
    const incoming = await pullDelta(), clashes = await this.pullClashes(repo, incoming);
    if (clashes.length) {
      const named = clashes.slice(0, 20).map(i => ({ path: i.path, with: i.with }));
      this._log("warn", "sync.pull-name-clash", { count: clashes.length, paths: named.flatMap(i => [i.path, i.with]) });
      throw Object.assign(new SyncStop("blocked", NAME_CLASH, named.map(i => `${i.path} ↔ ${i.with}`).join("\n")), { clashes: named });
    }
    const typing = await this.composeWait(list);
    if (typing) throw new SyncWait("The team changed a note you are typing in: it syncs as soon as the input method has finished.", typing.join("\n"));
    let held = await this.stageHeldForPull(before, target, list), announced = null, waits = [], here;
    const lost = this.hooks.turnsLost?.();
    const written = new Map(incoming.entries.map(f => [f.path, f.now?.sha || ""]));
    try {
      const planned = await pullDelta(), changed = mayCommit ? await this.changedFiles(planned.entries) : [];
      if (changed.length) throw Object.assign(new Error("Files of this pull changed since the last commit."), { commitFirst: true, changed });
      here = await (resumed ? this.hadHere() : this.settingsBefore(planned.added, aside));
      this.markSelfWrite(planned.paths, 3000, written);
      announced = { before, target: targetCommit, added: planned.added, modified: planned.modified, deleted: planned.deleted };
      this.announce("pulling", announced);
      const landed = await this.landPull(repo, { before, target, files: incoming.entries, resumed, here }), own = await this.settleMine(landed.mine);
      waits = landed.waits;
      if (waits.length) this.dirty = true;
      if (own.length) held ||= { paths: [], base: new Map(), from: new Map(), added: [], orphans: [] };
      for (const f of own) { held.paths.push(f.path); held.base.set(f.path, f.base); }
    } catch (err) {
      if (announced) this.announce("pulled", { ...announced, after: before, added: [], modified: [], deleted: [], changed: [], failed: true, unfinished: await this.mayHaveLanded(), at: this.clock.now() });
      if (err?.code === "TIMEOUT") this._log("warn", "sync.merge-timeout", { before, target });
      await this.unstageHeld(held);
      throw err;
    }
    this.stats.pulls++; this.pullSeq++; this.activity(); this.teamActiveUntil = this.clock.now() + 2 * 60000;
    const pull = await pullDelta(), changed = pull.paths;
    const after = targetCommit;
    try { await this.tips(repo); } catch {}
    this.markSelfWrite(changed, 2000, written);
    try {
      await runAll([
        async () => {
          const kept = await this.verifyPulledObsidian(changed, before, here);
          await this.dropSpareCopies(aside.filter(i => kept.includes(i.path)));
        },
        () => this.settleHeld(held),
        () => this.meetPulledNotes(changed, before, lost !== undefined && this.hooks.turnsLost() === lost),
      ]);
      if (changed.length) {
        if (this.privateSeen && (!this.privateDue || this.privateRetryAt) && pull.deleted.length) { this.privateDue = true; this.privateRetryAt = 0; }
        await this.hooks.afterIntegrate?.({ changed, before, after, added: pull.added, modified: pull.modified, deleted: pull.deleted, git: this.git });
        if (changed.some(p => [1, 2].some(l => within(p, storePath(l, "conflicts"))))) this.hooks.onConflicts?.();
        if (this.accessHeld?.size && changed.some(p => /(?:^|\/)obsidian\/(?:access|sync)\.json$/i.test(p))) this.dirty = true;
        try { await this.noteAudit(before); } catch (err) { this._log("warn", "sync.access-audit-failed", { error: String(err?.name || "Error") }); }
      }
      await this.closePull(repo, target, waits);
    } finally {
      this.announce("pulled", { before, after, target: targetCommit, added: pull.added, modified: pull.modified, deleted: pull.deleted, changed, failed: false, at: this.clock.now() });
    }
    await this.onBranch(repo);
    return changed;
  }
  async pullClashes(repo, incoming) {
    const changed = [...incoming.added, ...incoming.modified];
    if (!changed.length) return [];
    const { tracked } = await this.trackedFiles(repo);
    const gone = new Set(incoming.deleted), tops = new Set(changed.map(p => nameKey(p.split("/")[0]))), listed = new Set();
    for (const p of tracked) {
      if (gone.has(p)) continue;
      const s = p.indexOf("/");
      listed.add(s < 0 || tops.has(nameKey(p.slice(0, s))) ? p : p.slice(0, s));
    }
    return pathClashes([...listed], changed, this.settings.configDir || ".obsidian");
  }
  isConfig(p) { return inConfig(p, this.settings.configDir) || isGitattributes(p); }
  isJudged(p) { return this.isConfig(p) || Boolean(teamFile(p, this.settings.configDir)); }
  async settingsBefore(added, aside) {
    const here = new Map(), copies = new Map(aside.map(i => [i.path, i.copy]));
    for (const p of added.filter(i => this.isConfig(i))) {
      const left = copies.has(p) || await this.lexists(p) ? "" : await this.leftAside(p);
      if (left) { copies.set(p, left); aside.push({ path: p, copy: left }); }
      try { here.set(p, await this.git.trimmed(["hash-object", "-w", "--stdin"], { input: await this.fs.readFile(this.workFile(copies.get(p) || p)) })); }
      catch (err) { if (!["ENOENT", "ENOTDIR"].includes(err?.code)) here.set(p, null); }
    }
    return here;
  }
  async leftAside(p) {
    const folder = p.slice(0, p.lastIndexOf("/") + 1), names = await this.fs.readdir(this.workFile(folder)).catch(() => []), copies = names.map(name => folder + name).filter(copy => isCopyOf(copy, p)).sort();
    return copies.length && !await this.git.trimmed(["log", "-1", "--format=%H", "HEAD", "--", p]) ? copies.at(-1) : "";
  }
  async dropSpareCopies(aside) {
    for (const { path: p, copy } of aside) {
      const [own, spare] = await Promise.all([p, copy].map(i => this.fs.readFile(this.workFile(i)).catch(() => null)));
      if (!own || !spare?.equals(own) || !await this.fs.unlink(this.workFile(copy)).then(() => true, () => false)) continue;
      this.set({ setAside: this.state.setAside.filter(i => i.copy !== copy) });
    }
  }
  async verifyPulledObsidian(changed, before, here = new Map()) {
    if (!changed.some(p => this.isJudged(p)) || !this.hooks.verifyObsidian) return [];
    const res = await this.hooks.verifyObsidian({ changed, before, here, git: this.git });
    const raw = Array.isArray(res) ? res : (res?.rolledBack || res?.untrusted || []);
    const rolled = raw.map(i => (typeof i === "string" ? i : i?.path)).filter(Boolean);
    for (const p of rolled) this.held.add(p);
    return rolled;
  }
  async composeWait(list) {
    const composing = this.hooks.notes?.composing() || [], pulled = new Set(composing.length ? await list() : []);
    for (const p of this.heldMoveTargets(pulled)) pulled.add(p);
    const paths = composing.filter(p => pulled.has(p)), now = this.clock.now();
    if (!paths.length) { this.composeSince = 0; return null; }
    if (!this.composeSince) this.composeSince = now;
    if (now - this.composeSince < 10000) return paths;
    this._log("info", "sync.compose-wait-over", { waited: now - this.composeSince, notes: paths.length });
    this.composeSince = 0;
    return null;
  }
  async meetNotes() {
    const met = await this.hooks.saveEditors?.(), { saved = [], failed = [] } = met || {};
    this.unsavedNotes = new Set(failed);
    if (saved.length) {
      for (const p of saved) this.namedEdits.add(p);
      this.dirty = this.changedDuring = true;
    }
    if (failed.length) { this.dirty = true; this.announce("logPages", { level: "warn", event: "sync.notes-unsaved", paths: failed }); }
  }
  async meetPulledNotes(changed, before, alone) {
    await this.meetNotes();
    if (alone) return;
    const pulled = new Set(changed), open = (this.hooks.notes?.paths() || []).filter(p => pulled.has(p));
    if (open.length && await this.mergeOverwritten(open, before)) await this.meetNotes();
  }
  async recordEditorConflicts(list, at) {
    try { await this.heldConflicts.keep(list, at); } catch (err) { this._log("warn", "sync.editor-conflict-failed", { error: String(err?.name || "Error") }); }
  }
  async _authorLine(rev, p = "", ...flags) { return (await this.git.text(["log", "-1", ...flags, "--format=%ae%x00%an", rev, ...(p ? ["--", p] : [])], { ok: [0, 128] })).trim(); }
  async authorsFor(rev, paths, members = []) {
    const out = new Map(), uniq = [...new Set(paths.filter(Boolean))];
    if (!uniq.length) return out;
    const headLine = await this._authorLine(rev), fallback = loginOf(...headLine.split("\0"), members);
    if (uniq.length === 1) { out.set(uniq[0], loginOf(...((await this._authorLine(rev, uniq[0])) || headLine).split("\0"), members)); return out; }
    const missing = new Set(uniq);
    for (const batch of chunksOf(uniq)) {
      const raw = await this.git.text(["log", "-z", "-n", "500", "--format=%x1e%ae%x1f%an%x1f", "--name-only", rev, "--", ...batch], { ok: [0, 128] });
      for (const rec of raw.split("\x1e")) {
        const f = rec.split("\x1f");
        if (f.length < 3) continue;
        const login = loginOf(f[0], f[1], members);
        for (const file of f.slice(2).join("\x1f").split("\0").map(s => s.replace(/^\n+/, "")).filter(Boolean)) if (missing.delete(file)) out.set(file, login);
        if (!missing.size) break;
      }
      if (!missing.size) break;
    }
    for (const file of missing) { const line = await this._authorLine(rev, file); out.set(file, line ? loginOf(...line.split("\0"), members) : fallback); }
    return out;
  }
  readBlobs(shas) {
    const uniq = [...new Set(shas.filter(s => typeof s === "string" && HASH_RE.test(s)))];
    if (!uniq.length) return Promise.resolve(new Map());
    return this.catBlobs(uniq, {
      maxBytes: Number.isFinite(this.settings?.maxBytes) ? this.settings.maxBytes : MAX_BYTES,
      batchBytes: Number.isFinite(this.settings?.blobBatchBytes) ? this.settings.blobBatchBytes : BLOB_READ_BATCH_BYTES,
    });
  }
  makeConflictItem(p, c, at, oursLogin, theirsLogin, extra = {}) {
    return {
      schema: 1, id: randomUUID(), path: p, kind: c.kind, at, line: c.line || 0, from: c.from || 0, to: c.to || 0,
      quote: c.quote || "", prefix: c.prefix || "", suffix: c.suffix || "", base: c.base || "", ours: c.ours || "", theirs: c.theirs || "",
      oursLogin, theirsLogin, copyPath: c.copyPath || "",
      ...(c.pointer !== undefined ? { pointer: c.pointer } : {}), ...(c.deletedBy ? { deletedBy: c.deletedBy } : {}), ...extra,
    };
  }
  async addedIn(files) {
    const log = await this.git.text(["log", "--no-show-signature", "--full-history", "-m", "--topo-order", "--diff-filter=A", "--name-only", "-z", "--format=%x01%H %P%x01", "HEAD", "--", ...files], { env: READ_ONLY });
    const added = new Map(), parts = log.split("\x01");
    for (let i = 1; i < parts.length; i += 2) {
      const [sha, ...parents] = parts[i].split(" ").filter(Boolean);
      for (const name of parts[i + 1].split("\0").map(part => part.trim()).filter(Boolean)) added.set(nodePath.posix.basename(name), { sha, parents });
    }
    return added;
  }
  async changedSince(records, p, was = p) {
    const env = READ_ONLY, { sha: first, parents } = [...(await this.addedIn(records)).values()].at(-1) || {};
    if (!first) return null;
    if (!parents.length) {
      const raw = await this.git.text(["cat-file", "commit", first], { env });
      if (!/^tree [0-9a-f]+\nauthor /.test(raw)) return null;
    }
    return (await this.git.run(["diff", "--quiet", "--no-ext-diff", was === p ? first : `${first}:${was}`, "--", p], { env, ok: [0, 1] })).code === 1;
  }
  capConflictItem(item, theirs, at) {
    if (!CAP_FIELDS.some(k => capText(item[k]) === null)) return false;
    if (!item.copyPath) item.copyPath = copyPath(item.path, item.theirsLogin, new Date(at));
    for (const k of CAP_FIELDS) item[k] = capText(item[k]) ?? "";
    return Boolean(theirs);
  }
  async conflictItems(list, at) {
    const members = (await this.hooks.members?.()) || [], oursLogin = await this.localLogin(), items = [];
    const authors = await this.authorsFor("HEAD", list.filter(e => e.theirsLogin === undefined).map(e => e.path), members), byPath = new Map(), theirsOf = e => e.theirsLogin ?? (authors.get(e.path) || "");
    for (const e of list) { if (!byPath.has(e.path)) byPath.set(e.path, []); byPath.get(e.path).push(e); }
    for (const [p, entries] of byPath) {
      const limit = Math.min(entries.length, 100);
      for (let i = 0; i < limit; i++) {
        const { conflict: c, theirs } = entries[i], logins = [oursLogin, theirsOf(entries[i])], item = this.makeConflictItem(p, c, at, ...(c.kind === "moved" ? logins.reverse() : logins));
        items.push({ item, copy: this.capConflictItem(item, theirs, at) ? theirs : null });
      }
      if (entries.length > limit) {
        const first = entries[limit], tl = theirsOf(first);
        const item = this.makeConflictItem(p, { kind: "text", line: first.conflict.line, from: first.conflict.from, to: first.conflict.to, copyPath: copyPath(p, tl, new Date(at)) }, at, oursLogin, tl);
        items.push({ item, copy: first.theirs });
      }
    }
    return items;
  }
  async writeConflicts(items) {
    if (!items.length) return [];
    let folder = typeof this.settings.conflictFolder === "function" ? this.settings.conflictFolder() : this.settings.conflictFolder;
    folder = await this.spellIn("HEAD", folder);
    await this.fs.mkdir(this.workFile(folder), { recursive: true });
    const written = [];
    for (const { item, copy } of items) {
      if (item.copyPath && copy) { await ensureWrite(this.fs, this.workFile(item.copyPath), copy); written.push(item.copyPath); }
      await this.fs.writeFile(this.workFile(`${folder}/${item.id}.json`), `${JSON.stringify(item, null, 2)}\n`);
      written.push(`${folder}/${item.id}.json`);
    }
    return written;
  }

  async mergeInMemory(repo, before) {
    const timing = (this.mergeTiming = { tree: 0, resolve: 0, index: 0, verify: 0, paths: 0 });
    let mark = this.clock.now();
    const lap = n => { const now = this.clock.now(); timing[n] = now - mark; mark = now; };
    const theirs = this.lastTips.remote || await this.git.trimmed(["rev-parse", repo.tracking]);
    const mergeBase = await this.git.trimmed(["merge-base", before, theirs], { ok: [0, 1] });
    if (!mergeBase) throw new SyncStop("blocked", "Sync found no shared history with the team repository; your notes are safe here, so clone the repository into a new folder and copy your changes there.", `${repo.remote}/${repo.remoteBranch}`);
    const { atFork, newNames, respelt, withNames } = require("./letter-case"), [mine, other] = await atFork(this, mergeBase, before, theirs);
    const res = await this.git.run(["-c", "merge.renames=false", "merge-tree", "--write-tree", "-z", "--messages", mine.side, other.side], { ok: [0, 1] });
    const { sign } = await this.signing.mode(), { tree, stages, joined } = parseMergeTree(res.stdout.toString("utf8")), moves = await movesToMerge(this.git, { base: mergeBase, ours: mine, theirs: other, told: this.renames }), names = await newNames(mine, other);
    return this.withPrivateIndex(tree, async env => {
      const touched = new Set();
      lap("tree");
      const aside = [new Map(), new Map()], pending = new Map(), diffs = { ours: new Set(mine.changes.paths), theirs: other.changes.paths }, zero = "0".repeat(before.length), write = (p, e) => { pending.set(p, e); touched.add(p); };
      await this.resolve({
        stages, moves, joined, ours: mine.side, theirs: other.side, mergeBase, touched, tree, diffs, nameNow: p => respelt(p, names), putAside: (rev, p, copy) => aside[rev === mine.side ? 0 : 1].set(p, copy),
        put: async (p, c, m) => write(p, `${fileMode(m)} ${await this.hashBlob(p, c)}`),
        putEntry: async (p, m, s) => write(p, `${m} ${s}`),
        drop: async p => write(p, `0 ${zero}`),
      });
      timing.paths = pending.size; lap("resolve");
      if (pending.size) await this.git.run(["update-index", "-z", "--index-info"], { env, input: Buffer.from([...pending].map(([p, e]) => `${e}\t${p}\0`).join(""), "utf8") });
      const joinedTree = await this.git.trimmed(["write-tree"], { env }), respelled = names.size ? await withNames(this, joinedTree, names) : null, merged = respelled?.tree || joinedTree;
      lap("index");
      await this.verifyMerge({ merged, before, theirs, changed: new Set([...mine.paths, ...other.paths, ...touched, ...(respelled?.paths || [])]) });
      lap("verify");
      const { parents, sign: signs } = await require("./merge-names").parentsOf(this, [mine, other], { merged, names, aside, sign }), parts = [merged, ...parents.flatMap(parent => ["-p", parent]), "-m", `Merge remote-tracking branch '${repo.remote}/${repo.remoteBranch}' into ${repo.branch}`];
      const { commit, signed } = await this.signing.commit(parts, { sign: signs });
      return sign && !signed && [...touched].some(p => this.hooks.signersFile?.(p) === true) ? this.mergeInMemory(repo, before) : commit;
    });
  }
  async verifyMerge({ merged, before, theirs, changed }) {
    const stray = [...await this.diffNames(before, merged), ...await this.diffNames(theirs, merged)].filter(p => !changed.has(p));
    if (stray.length) throw new Error(`The merge check failed; nothing was changed. Unexpected paths: ${[...new Set(stray)].slice(0, 5).join(", ")}`);
  }
  async blobAt(spec) {
    if (!/[\r\n]/.test(spec)) return (await catBatch(this.git, [spec])).get(spec) ?? null;
    const r = await this.git.run(["cat-file", "blob", spec], { ok: [0, 128] });
    return r.code === 0 ? r.stdout : null;
  }
  async present(rev, p) { return (await this.git.run(["cat-file", "-e", `${rev}:${p}`], { ok: [0, 1, 128] })).code === 0; }
  async storeMarker(rev) {
    const m = layoutMod.markerPath(), rest = m.slice(m.indexOf("/"));
    for (const top of AGENT_FOLDERS.store) if (await this.present(rev, `${top}${rest}`)) return true;
    return false;
  }
  async spellIn(treeish, folder) {
    if (!agentFolderOf(folder)) return folder;
    const [top, ...rest] = folder.split("/"), names = await this.git.fields(["ls-tree", "-z", "--name-only", treeish], { ok: [0, 128] });
    const found = names.find(n => n.toLowerCase() === top.toLowerCase());
    return found ? [found, ...rest].join("/") : folder;
  }
  async hashBlob(p, content) { return (await this.git.text(["hash-object", "-w", "--stdin", `--path=${p}`], { input: content })).trim(); }

  async resolve({ stages, moves, joined, ours, theirs, mergeBase, touched, tree, diffs, put, putEntry, drop, nameNow = p => p, putAside = () => {} }) {
    const members = (await this.hooks.members?.()) || [], records = [], at = this.clock.now();
    const allShas = [], paths = [...stages.keys()], settled = new Set(moves.flatMap(move => Object.values(move)).filter(Boolean));
    for (const [p, e] of stages) if (!settled.has(p)) for (const k of [1, 2, 3]) if (e[k]?.sha) allShas.push(e[k].sha);
    const [blobCache, authOurs, authTheirs] = await Promise.all([
      allShas.length ? this.readBlobs(allShas) : new Map(), this.authorsFor(ours, paths, members), this.authorsFor(theirs, paths, members),
    ]);
    const authorCache = new Map([[ours, authOurs], [theirs, authTheirs]]);
    const author = async (rev, p) => {
      const m = authorCache.get(rev);
      if (m?.has(p)) return m.get(p);
      const login = loginOf(...((await this._authorLine(rev, p)) || (await this._authorLine(rev))).split("\0"), members);
      m?.set(p, login);
      return login;
    };
    const record = async (p, c) => { const item = this.makeConflictItem(p, c, at, await author(ours, c.oursPath || p), await author(theirs, c.theirsPath || p)); records.push(item); return item; };
    const newerSide = async p => {
      const t = async r => Number((await this.git.text(["log", "-1", "--format=%ct", r, "--", p], { ok: [0, 128] })).trim()) || 0;
      return (await t(theirs)) > (await t(ours)) ? "theirs" : "ours";
    };
    const [markerOurs, markerTheirs] = await Promise.all([this.storeMarker(ours), this.storeMarker(theirs)]), moved = markerOurs || markerTheirs;
    const derived = (p, b) => { try { return (moved && inLayout(storeCanon(p), 1)) || Boolean(this.settings.derived?.(p, b)); } catch { return false; } };
    const isNote = p => /\.md$/i.test(p), lists = [], written = new Map(), write = async (p, content, mode) => { written.set(p, content); await put(p, content, mode); };
    const settle = async (p, conflicts, other, names) => {
      for (const c of conflicts) {
        const item = await record(p, { ...c, ...names }), hadCopy = Boolean(item.copyPath);
        if (other && this.capConflictItem(item, other, at) && !hadCopy) await put(item.copyPath, other, "100644");
      }
    };
    const merge = async (p, base, mine, other, mode, names = {}) => {
      if (diagnosticsPath(p)) { if (mine === null && other === null) await drop(p); else await put(p, unionLines(mine, other), mode); return; }
      const isUnsigned = Boolean(this.signing.failure) && this.hooks.signersFile?.(p) === true;
      if (base && mine && other && (isUnsigned || await this.hooks.foreignSigners?.(p, ours, theirs))) {
        const [before, own, team] = [base, mine, other].map(blob => lf(blob.toString("utf8")));
        await put(p, mine, mode);
        await settle(p, conflictsIn(own, [{ kind: "text", from: 0, to: own.length, base: before, ours: own, theirs: team }]), other, names);
        return;
      }
      let res = mergeFile({ path: p, base, ours: mine, theirs: other, now: new Date(at) });
      const settled = !res.conflicts.length && !res.copies.length;
      if (!settled && !derived(p, base)) {
        const tl = await author(theirs, names.theirsPath || p);
        if (res.copies.length) res = mergeFile({ path: p, base, ours: mine, theirs: other, theirsLogin: tl, now: new Date(at) });
      }
      if (!settled && derived(p, base)) { const k = (await newerSide(p)) === "theirs" ? other : mine; if (k === null) await drop(p); else await put(p, k, mode); return; }
      if (res.content === null) await drop(p); else await write(p, res.content, mode);
      for (const c of res.copies) await put(c.path, c.content, "100644");
      await settle(p, res.conflicts, other, names);
      lists.push({ path: p, base, ours: mine, theirs: other });
    };
    let ids = null;
    const deviceSide = async (p, dev) => {
      if (!ids) { try { ids = new Set(((await this.hooks.devices?.()) || []).filter(i => typeof i === "string" && i).map(i => i.toLowerCase())); } catch { ids = new Set(); } }
      return ids.has(dev) ? "ours" : [...ids].some(i => (i.length === 36) === (dev.length === 36)) ? "theirs" : newerSide(p);
    };
    const blob = async e => (!e ? null : blobCache.get(e.sha) ?? (await this.git.run(["cat-file", "blob", e.sha])).stdout);
    const keepOne = async (p, { base, mine, other }, names) => {
      const keep = mine || other;
      if (markerOurs !== markerTheirs && inLayout(storeCanon(p), 2) && (mine ? markerOurs : markerTheirs)) return drop(p);
      await putEntry(p, fileMode(keep.mode), keep.sha);
      if (!derived(p)) await record(p, { kind: "deleted", deletedBy: mine ? "theirs" : "ours", ...names });
      if (isNote(p)) { written.set(p, await blob(keep)); lists.push({ path: p, base, ours: await blob(mine), theirs: await blob(other) }); }
    };
    if (moves.length) {
      const [left, right] = await Promise.all([this.treeEntries(ours, [...settled]), this.treeEntries(theirs, [...settled])]);
      const spareName = async (p, login) => {
        let copy = copyPath(p, login, new Date(at));
        for (let n = 2; touched.has(copy) || await this.present(tree, copy); n++) copy = copyPath(p, `${login}-${n}`, new Date(at));
        return copy;
      };
      const collision = async (p, extra, rev) => {
        if (!extra) return;
        if (!extra.mode.startsWith("100")) throw new SyncStop("blocked", "Orbit Sync could not verify both renamed files, so neither version was replaced.");
        const copy = await spareName(p, await author(rev, p));
        await putEntry(copy, extra.mode, extra.sha);
        putAside(rev, p, copy);
        const item = await record(p, { kind: "binary", copyPath: copy });
        if (rev === ours) [item.oursLogin, item.theirsLogin] = [item.theirsLogin, item.oursLogin];
      };
      const remover = async (rev, p) => { const line = await this._authorLine(`${mergeBase}..${rev}`, p, "--diff-filter=D"); if (line) authorCache.get(rev).set(p, loginOf(...line.split("\0"), members)); };
      for (const r of moves) {
        const names = { oursPath: r.ours || r.base, theirsPath: r.theirs || r.base }, a = r.ours !== null && left.get(names.oursPath), b = r.theirs !== null && right.get(names.theirsPath);
        const base = await this.blobAt(`${mergeBase}:${r.base}`), next = [r.ours !== "" && left.get(r.base), r.theirs !== "" && right.get(r.base)].filter(Boolean);
        if (next.length > 1) await merge(r.base, null, await blob(next[0]), await blob(next[1]), next[0].mode); else if (next.length) await putEntry(r.base, next[0].mode, next[0].sha); else await drop(r.base);
        if (!a && !b) continue;
        const respelled = [r.ours, r.theirs].filter(p => p && next.length && pathKey(p) === pathKey(r.base)), [toOurs, toTheirs] = [r.ours, r.theirs].map(p => (respelled.includes(p) ? "" : p));
        for (const p of respelled) await drop(p);
        const target = toOurs || toTheirs || await spareName(r.base, await author(a ? ours : theirs, r.base));
        if (r.ours === null || r.theirs === null) await remover(r.ours === null ? ours : theirs, r.base);
        if (!toOurs || !toTheirs || toOurs === toTheirs) {
          const dev = deviceFile(target), keep = dev && ((await deviceSide(target, dev)) === "ours" ? a : b);
          if (dev) await (keep ? putEntry(target, keep.mode, keep.sha) : drop(target));
          else if (a && b) await merge(target, base, await blob(a), await blob(b), a.mode, names);
          else await keepOne(target, { base, mine: a, other: b }, toOurs || toTheirs ? names : { ...names, base: r.base });
          if (!toOurs) await collision(target, left.get(target), ours); else if (!toTheirs) await collision(target, right.get(target), theirs);
          continue;
        }
        await putEntry(r.ours, a.mode, a.sha);
        await putEntry(r.theirs, b.mode, b.sha);
        await collision(r.ours, right.get(r.ours), theirs);
        await collision(r.theirs, left.get(r.theirs), ours);
        if (![r.base, r.ours, r.theirs].some(p => derived(p) || diagnosticsPath(p) || deviceFile(p))) {
          await record(r.ours, { kind: "special", ...r, theirsPath: r.theirs });
          if (isNote(r.ours) && isNote(r.theirs)) {
            const mine = await blob(a), other = await blob(b);
            written.set(r.ours, mine).set(r.theirs, other);
            lists.push({ path: r.theirs, base, ours: null, theirs: other, twin: true });
          }
        }
      }
    }
    for (const [p, e] of stages) {
      if (settled.has(p)) continue;
      const [base, mine, other] = [e[1], e[2], e[3]], dev = deviceFile(p);
      if (dev && ![base, mine, other].some(i => i && SPECIAL.has(i.mode))) {
        const keep = (await deviceSide(p, dev)) === "ours" ? mine : other;
        if (keep) await putEntry(p, fileMode(keep.mode), keep.sha); else await drop(p);
        continue;
      }
      if ([base, mine, other].some(i => i && SPECIAL.has(i.mode))) {
        const keep = mine || other;
        if (keep) await putEntry(p, keep.mode, keep.sha); else await drop(p);
        await record(p, { kind: "special" });
        continue;
      }
      const aside = /^(.*[^/])~[^/~]+$/.exec(p);
      if (aside && !(mine && other) && !(await this.present(ours, p)) && !(await this.present(theirs, p))) {
        const keep = mine || other, orig = aside[1], copy = copyPath(orig, await author(mine ? ours : theirs, orig), new Date(at));
        await drop(p); await putEntry(copy, fileMode(keep.mode), keep.sha); touched.add(orig);
        putAside(mine ? ours : theirs, orig, copy);
        const item = await record(orig, { kind: "moved", copyPath: copy });
        if (!mine) [item.oursLogin, item.theirsLogin] = [item.theirsLogin, item.oursLogin];
        continue;
      }
      if (base && !mine !== !other) { await keepOne(p, { base: await blob(base), mine, other }); continue; }
      await merge(p, await blob(base), await blob(mine), await blob(other), (mine || other || base).mode);
    }
    for (const p of diffs.theirs) {
      const dev = diffs.ours.has(p) && !stages.has(p) && !settled.has(p) && deviceFile(p);
      if (!dev) continue;
      const keep = await this.blobAt(`${(await deviceSide(p, dev)) === "ours" ? ours : theirs}:${p}`);
      if (keep === null) await drop(p); else await put(p, keep, "100644");
    }
    const byGit = joined.filter(p => !deviceFile(p) && !settled.has(p)), again = byGit.length ? await require("./joined-files").filesToMergeAgain(this.git, { paths: byGit, tree, mergeBase, ours, theirs }) : [];
    for (const f of again) await merge(f.path, f.base, f.ours, f.theirs, "100644");
    for (const p of byGit.filter(name => this.hooks.signersFile?.(name))) {
      const specs = [mergeBase, ours, theirs].map(rev => `${rev}:${p}`), blobs = await this.catBlobs(specs);
      await merge(p, ...specs.map(spec => blobs.get(spec) || null), "100644");
    }
    for (const p of byGit) {
      if (touched.has(p) || extension(p) !== "md") continue;
      const specs = [mergeBase, ours, theirs].map(rev => `${rev}:${p}`), blobs = await this.catBlobs(specs);
      const texts = specs.map(spec => blobs.get(spec));
      if (texts.every(b => b && !b.includes(0)) && require("./text-merge").crossesSection(texts.map(b => lf(b.toString("utf8"))))) {
        const entry = (await this.treeEntries(tree, [p])).get(p);
        if (entry?.mode.startsWith("100")) await merge(p, ...texts, entry.mode);
      }
    }
    if (tree && lists.some(({ base }) => base?.includes("<!-- orbit-tasks:"))) {
      const revs = { ours, theirs }, changed = side => [...diffs[side]], maxBytes = MAX_BYTES;
      await require("./moved-tasks").rejoinMovedTasks(lists, {
        records, settle, changed, put: (p, content) => write(p, content, "100644"), read: async p => (written.has(p) ? written.get(p) : this.blobAt(`${tree}:${p}`)),
        blobs: async (side, names) => new Map([...await this.catBlobs(names.map(name => `${revs[side]}:${name}`), { maxBytes })].map(([spec, content]) => [spec.slice(revs[side].length + 1), content])),
        drop: async p => { await drop(p); written.set(p, null); records.splice(0, records.length, ...records.filter(item => item.path !== p)); },
      });
    }
    let folder = typeof this.settings.conflictFolder === "function" ? this.settings.conflictFolder() : this.settings.conflictFolder;
    if (records.length && tree) folder = await this.spellIn(tree, folder);
    for (const item of records) {
      for (const field of ["path", "copyPath", ...(item.kind === "special" ? ["base", "ours", "theirs"] : [])]) item[field] = nameNow(item[field]);
      await put(`${folder}/${item.id}.json`, Buffer.from(`${JSON.stringify(item, null, 2)}\n`, "utf8"), "100644");
    }
    if (records.length) {
      this.stats.conflicts += records.length;
      this._log("info", "sync.conflict", { count: records.length, items: records.slice(0, 20).map(i => ({ path: i.path, kind: i.kind })) }, { keep: true });
      this.hooks.onConflicts?.(records);
    }
    return records;
  }

  planMaintenance() {
    if (this.stopped || this.maintainTimer || (this.maintainedAt !== undefined && this.clock.now() - this.maintainedAt < DAY)) return;
    this.maintainTimer = this.clock.setTimeout(() => { this.maintainTimer = null; void this.maintain().catch(() => {}); }, 30000);
  }
  async maintain({ force = false } = {}) {
    if (this.stopped || this.running || this.busy() || (!force && this.isActive())) return false;
    await this.locate();
    this.maintainedAt ??= Number((await this.readJson(MAINTAINED)).value?.at) || 0;
    if (!force && this.clock.now() - this.maintainedAt < DAY) return false;
    const budget = Number.isFinite(this.settings?.maintenanceTimeoutMs) && this.settings.maintenanceTimeoutMs > 0 ? this.settings.maintenanceTimeoutMs : MAINTENANCE_TIMEOUT_MS;
    return this.exclusive(async () => {
      if (this.stopped || await this.halted() || (await this.heldLocks()).length) return false;
      const started = this.clock.now();
      this.maintainedAt = started;
      await this.writeJson(MAINTAINED, { at: started }).catch(() => {});
      let failed = "";
      try {
        await this.git.run(["-c", "gc.autoDetach=false", "-c", "maintenance.autoDetach=false", "maintenance", "run", "--auto", "--quiet"], { timeout: budget });
        if (!this.stopped) await this.git.run(["commit-graph", "write", "--reachable", "--changed-paths"], { timeout: budget });
      } catch (err) { failed = String(err?.code === "TIMEOUT" ? "TIMEOUT" : err?.name || "Error"); }
      const ms = this.clock.now() - started;
      try { if (failed) this.log?.warn?.("sync.maintenance-failed", { ms, error: failed }); else this.log?.perf?.("sync.maintenance", ms); } catch {}
      return !failed;
    });
  }
  async cleanupLocal({ dryRun = true } = {}) {
    await this.locate();
    const work = async () => {
      const items = [], now = this.clock.now(), fs = this.fs;
      const shown = f => `.git/${nodePath.relative(this.gitDir, f).split(nodePath.sep).join("/")}`;
      const sizeOf = async f => {
        let st;
        try { st = await fs.lstat(f); } catch { return 0; }
        if (!st.isDirectory()) return st.size;
        let tot = 0;
        for (const n of await fs.readdir(f).catch(() => [])) tot += await sizeOf(nodePath.join(f, n));
        return tot;
      };
      const rm = async (kind, f, bytes, rec = false) => {
        items.push({ kind, path: shown(f), bytes });
        if (dryRun) return;
        try { if (rec) await fs.rm(f, { recursive: true, force: true }); else await fs.unlink(f); }
        catch (err) { items.at(-1).error = String(err?.code || "error"); }
      };
      const keptRoot = this._gitRel(KEPT_DIR);
      for (const n of await fs.readdir(keptRoot).catch(() => [])) {
        const dir = nodePath.join(keptRoot, n);
        let at = Date.parse(n.replace(/T(\d\d)-(\d\d)-(\d\d)/, "T$1:$2:$3"));
        if (!Number.isFinite(at)) { try { at = (await fs.stat(dir)).mtimeMs; } catch { continue; } }
        const bytes = await sizeOf(dir), empty = !(await fs.readdir(dir).catch(() => [""])).length;
        if (empty || now - at > KEEP_DAYS * DAY) {
          await rm("kept", dir, bytes, true);
          if (!dryRun && !items.at(-1).error) for (const [p, k] of this.keptHash || []) if (k?.folder === shown(dir)) this.keptHash.delete(p);
        }
      }
      const moves = this._gitRel(MOVES_LOG);
      try {
        const size = (await fs.stat(moves)).size;
        if (size > 1048576) {
          const lines = (await fs.readFile(moves, "utf8")).split("\n").filter(Boolean), keep = [];
          let b = 0;
          for (let i = lines.length - 1; i >= 0; i--) { b += Buffer.byteLength(lines[i], "utf8") + 1; if (b > 1048576) break; keep.unshift(lines[i]); }
          const next = keep.length ? `${keep.join("\n")}\n` : "";
          items.push({ kind: "moves", path: shown(moves), bytes: size - Buffer.byteLength(next, "utf8") });
          if (!dryRun) { await fs.writeFile(`${moves}.tmp`, next, "utf8"); await fs.rename(`${moves}.tmp`, moves); }
        }
      } catch {}
      for (const n of (await fs.readdir(this.gitDir).catch(() => [])).filter(i => i.startsWith(INDEX))) {
        const f = this.gitFile(n);
        try { const st = await fs.stat(f); if (now - st.mtimeMs > STALE_LOCK) await rm("index", f, st.size); } catch {}
      }
      for (const l of (await this.heldLocks()).filter(i => i.stale)) await rm("lock", l.file, 0);
      const legacy = this._gitRel(HELD_DELETES);
      try { await rm("legacy", legacy, (await fs.stat(legacy)).size); } catch {}
      if (!dryRun && items.some(i => i.kind === "lock") && this.state.staleLock) this.set({ staleLock: false });
      return items;
    };
    return dryRun ? work() : this.exclusive(work);
  }

  async protect(candidates, tracked, guard) {
    const rules = guard.rules, restore = [], aside = [], held = [], maintMsg = s => `managed by the maintainers; ${s}`;
    const low = v => v.toLowerCase(), headTops = new Set([...tracked].map(p => low(topOf(p)))), gone = new Map();
    const topGone = async top => { const k = low(top); if (!gone.has(k)) gone.set(k, !await this.exists(this.workFile(top))); return gone.get(k); };
    this.loopHeld ||= new Map(); this.reportedTop ||= new Set();
    const holdReason = guard.reason || "managed by the maintainers";
    const loopPaths = [...candidates.keys()].filter(p => this.loopHeld.has(p));
    if (loopPaths.length) {
      const blobs = await this.headBlobs(loopPaths);
      for (const p of loopPaths) {
        const now = blobs.get(p) || "", stored = this.loopHeld.get(p);
        if (stored === null) this.loopHeld.set(p, now);
        else if (stored !== now) { this.loopHeld.delete(p); this.restores?.delete(p); }
      }
    }
    for (const item of candidates.values()) {
      const p = item.path, inHead = tracked.has(p), del = deletedOf(item);
      if (isProtected(p, rules)) {
        if (guard.hold || this.loopHeld.has(p)) held.push({ path: p, reason: guard.hold ? holdReason : LOOP_HOLD_REASON });
        else if (inHead) restore.push({ path: p, deleted: del });
        else aside.push(p);
        continue;
      }
      if (!rules.topLevel) continue;
      const top = topOf(p);
      if (!inHead && !headTops.has(low(top))) held.push({ path: p, reason: "new top-level entry; only the maintainers add these", top: true });
      else if (inHead && del && p.includes("/") && await topGone(top)) {
        if (guard.hold) held.push({ path: p, reason: holdReason }); else restore.push({ path: p, deleted: true, folder: top });
      }
    }
    const restDel = restore.filter(i => i.deleted).map(i => low(i.path));
    if (restDel.length) {
      const handled = new Set([...aside, ...held.map(i => i.path)]);
      for (const i of candidates.values()) if (!handled.has(i.path) && !tracked.has(i.path) && i.path.includes("/") && restDel.some(o => low(i.path).endsWith(`/${o}`))) aside.push(i.path);
    }
    const fresh = [...aside, ...held.filter(i => i.top && !this.reportedTop.has(i.path)).map(i => i.path)].filter(p => candidates.get(p) && !deletedOf(candidates.get(p)));
    const settled = new Set([...restore.map(i => i.path), ...held.map(i => i.path), ...aside]);
    const sources = [...candidates.values()].filter(i => tracked.has(i.path) && deletedOf(i) && !settled.has(i.path)).map(i => i.path);
    const replaced = restore.filter(i => !i.deleted).map(i => i.path);
    if ((fresh.length || replaced.length) && sources.length && !guard.hold) {
      const told = this.renames.pages(), origins = replaced.length ? await originsOf(this, replaced, [...sources, ...replaced]) : new Map();
      const places = await this.halfMoves.pair(this, { gone: sources, waiting: fresh, told }), alike = await this._pairByHashOrName(fresh, sources, { exclude: settled, multiName: true });
      const back = new Set([...places.keys(), ...alike.map(([src]) => src), ...replaced.map(p => told.get(p)), ...origins.values()]);
      for (const src of sources) if (back.has(src)) { settled.add(src); restore.push({ path: src, deleted: true }); }
    }
    const now = this.clock.now(), folder = keptFolder(now);
    if (!restore.length && !aside.length && !held.length) return [];
    const keptRoot = this._gitRel(folder), target = p => nodePath.join(keptRoot, ...p.split("/"));
    const kept = [], moved = [], failed = new Map(), copied = new Map(), keptIn = new Map(), snapshots = new Map(), restInos = new Set();
    this.keptHash ||= new Map();
    for (const i of restore) {
      try {
        const st = await this.fs.lstat(this.workFile(i.path));
        if (i.deleted && st.isDirectory()) continue;
        if (!st.isFile() || i.deleted) { failed.set(i.path, maintMsg("changed while it was kept aside")); continue; }
        restInos.add(await fileNumber(this.fs, this.workFile(i.path)));
        copied.set(i.path, st);
      } catch { if (!i.deleted) failed.set(i.path, maintMsg("could not be kept aside")); }
    }
    const [hashes, entries] = await Promise.all([this.hashFiles([...copied.keys()]), this.treeEntries("HEAD", restore.map(i => i.path))]);
    const heads = new Map([...entries].map(([p, entry]) => [p, entry.sha]));
    const delSet = new Set(restore.filter(i => i.deleted).map(i => i.path));
    const repeated = new Set([...copied.keys()].filter(p => !delSet.has(p) && this.restoredBefore(p, hashes.get(p), heads.get(p))));
    for (const p of repeated) {
      copied.delete(p); held.push({ path: p, reason: LOOP_HOLD_REASON }); this.loopHeld.set(p, heads.get(p));
      this._log("warn", "protect.loop", { path: p, count: (this.restores?.get(p) || []).filter(at => now - at < 600000).length, same: true });
    }
    for (const p of [...copied.keys()]) {
      try {
        const sha = hashes.get(p) || "", prev = this.keptHash.get(p);
        if (sha && prev?.sha === sha && await this.keptCopyIntact(prev)) {
          snapshots.set(p, { before: copied.get(p), copy: prev.file });
          keptIn.set(p, prev.folder);
        } else {
          const snapshot = await this._backupKept(p, keptRoot);
          if (!snapshot) { failed.set(p, maintMsg("changed while it was kept aside")); continue; }
          snapshots.set(p, snapshot);
          keptIn.set(p, `.git/${folder}`);
          if (sha) this.keptHash.set(p, { sha, folder: `.git/${folder}`, file: snapshot.copy, size: snapshot.before.size }); else this.keptHash.delete(p);
        }
        kept.push(p);
      } catch { copied.delete(p); failed.set(p, maintMsg("could not be kept aside")); }
    }
    const sameIno = new Set();
    for (const p of aside) { const number = await fileNumber(this.fs, this.workFile(p)).catch(() => ""); if (number && restInos.has(number)) sameIno.add(p); }
    const wanted = restore.map(i => i.path).filter(p => !failed.has(p) && !repeated.has(p)), missing = wanted.filter(p => delSet.has(p)), changed = wanted.filter(p => !delSet.has(p));
    for (const p of [...wanted, ...aside]) this.noteRestore(p, now);
    if (missing.length) await this.wantBack(missing);
    for (const p of aside) {
      if (sameIno.has(p)) continue;
      try {
        await this.fs.mkdir(nodePath.dirname(target(p)), { recursive: true });
        await this.moveFile(this.workFile(p), target(p), { anyErr: true });
        moved.push(p); keptIn.set(p, `.git/${folder}`); await this.removeEmptyParents(p);
      } catch (err) { if (err?.code !== "ENOENT") failed.set(p, maintMsg("could not be kept aside")); }
    }
    const landed = new Set(missing.length ? await this.landLate().catch(err => { this._log("warn", "protect.restore-waits", { count: missing.length, error: String(err?.code || err?.name || "Error") }); return []; }) : []);
    const restoring = missing.filter(p => landed.has(p));
    for (const p of missing) if (!landed.has(p)) failed.set(p, this.unsettled.has(p) ? NOT_HERE_YET : maintMsg("changed while it was kept aside"));
    if (changed.length) await this.inFileQueue(async () => {
      for (const p of changed) {
        const snapshot = snapshots.get(p) || null, entry = entries.get(p);
        try {
          if (entry && await this.replaceKept(p, snapshot, entry)) restoring.push(p);
          else {
            this.keptHash.delete(p);
            failed.set(p, maintMsg("changed while it was kept aside"));
          }
        } catch { failed.set(p, maintMsg("could not be restored (locked or read-only)")); }
      }
      if (restoring.length) await this.setIndex(restoring.map(p => [p, entries.get(p)]));
    });
    for (const p of restoring) { const e = this.keptHash.get(p); if (e && copied.has(p) && e.sha === hashes.get(p)) e.head = heads.get(p) || ""; }
    if (aside.length) { try { await this.rmCached(aside); } catch { for (const p of aside) failed.set(p, maintMsg("could not be kept aside")); } }
    for (const [p, r] of failed) if (!held.some(i => i.path === p)) held.push({ path: p, reason: r });
    for (const p of [...restore.map(i => i.path), ...aside, ...held.map(i => i.path)]) candidates.delete(p);
    const top = held.filter(i => i.top).map(i => i.path), refused = restoring.length + moved.length, newTop = top.filter(p => !this.reportedTop.has(p));
    if (refused || newTop.length) {
      const folders = new Set([...restoring, ...moved].map(p => keptIn.get(p)).filter(Boolean));
      const reportFolder = folders.size === 1 ? [...folders][0] : folders.size ? `.git/${KEPT_DIR}` : `.git/${folder}`;
      const report = { at: now, folder: reportFolder, restored: restoring, kept, moved, topLevel: top, count: refused + top.length };
      this.stats.kept += refused;
      this.set({ kept: { at: now, folder: report.folder, count: report.count, paths: [...restoring, ...moved, ...top].slice(0, 20) } });
      if (refused) this._log("info", "protect.kept", { count: refused, restored: restoring.length, moved: moved.length, folder: report.folder, paths: [...restoring, ...moved].slice(0, 20) }, { keep: true });
      if (newTop.length) this._log("info", "protect.toplevel", { count: top.length, tops: [...new Set(top.map(topOf))].slice(0, 20) }, { keep: true });
      try { this.hooks.onProtected?.(report); } catch {}
      for (const p of top) this.reportedTop.add(p);
    }
    if (failed.size) this._log("warn", "protect.failed", { count: failed.size, paths: [...failed.keys()].slice(0, 20) });
    return held.map(({ path: p, reason }) => ({ path: p, reason }));
  }
  noteRestore(p, now) {
    this.restores ||= new Map(); this.loopHeld ||= new Map();
    const times = (this.restores.get(p) || []).filter(at => now - at < 600000);
    times.push(now);
    this.restores.set(p, times);
    if (times.length >= 3 && !this.loopHeld.has(p)) { this.loopHeld.set(p, null); this._log("warn", "protect.loop", { path: p, count: times.length }); }
  }
  restoredBefore(p, sha, head) { const e = this.keptHash?.get(p); return Boolean(sha && head && e?.head) && e.sha === sha && e.head === head; }
  async keptCopyIntact(e) { if (!e?.file) return false; try { const s = await this.fs.stat(e.file); return s.isFile() && s.size === e.size; } catch { return false; } }
  removeEmptyParents(p) { return removeEmptyFolders(this.fs, this.root, p); }

  async sortPrivateStep(reason, repo = null) {
    const folder = await this.readPrivateNames();
    if (!folder) { this.privateDue = false; this.privateSeen = ""; this.privateFailures = 0; return null; }
    if (folder !== this.privateSeen) { this.privateDue = true; this.privateRetryAt = 0; this.privateFailures = 0; }
    if (reason !== "manual" && (!this.privateDue || this.clock.now() < this.privateRetryAt)) return null;
    await this.checkPause();
    if (repo) await this.onBranch(repo);
    let res;
    try { res = await this.step("private", () => this.sortPrivate(folder)); }
    catch (err) {
      const code = String(err?.code || err?.name || "error").slice(0, 40);
      res = { at: this.clock.now(), folder, moved: 0, removed: 0, secrets: 0, waiting: 0, failed: 1, errors: { [code]: 1 } };
      this.set({ privateSort: { ...res, errors: undefined, error: code } });
    }
    this.privateSeen = folder;
    if (res.failed) {
      this.privateFailures++; this.privateDue = true;
      this.privateRetryAt = this.clock.now() + PRIVATE_STEPS[Math.min(this.privateFailures, PRIVATE_STEPS.length) - 1];
      if (res.waiting) this.privateRetryAt = Math.min(this.privateRetryAt, this.clock.now() + 5 * 60000);
      const sig = Object.keys(res.errors || {}).sort().join(",");
      if (!this.privateLogged.has(sig)) {
        this.privateLogged.add(sig);
        this._log("warn", "private.failed", { failed: res.failed, errors: res.errors || {}, moved: res.moved, removed: res.removed, retryMinutes: Math.round((this.privateRetryAt - this.clock.now()) / 60000) });
      }
    } else { this.privateFailures = 0; this.privateDue = Boolean(res.waiting); this.privateRetryAt = res.waiting ? this.clock.now() + 5 * 60000 : 0; }
    return res;
  }
  async sortPrivate(folder) {
    const started = this.clock.now();
    try { if (!(await this.fs.lstat(this.workFile(folder))).isDirectory()) throw Object.assign(new Error("not a folder"), { code: "PRIVATE_NOT_FOLDER" }); } catch (e) { if (e?.code !== "ENOENT") throw e; }
    const rootDev = (await this.fs.stat(this.root)).dev, tops = topLevelNames(await this.fs.readdir(this.root), folder);
    const dirCache = new Map(), markerCache = new Map();
    const listed = tops.length ? await this.listIgnored(tops, { dirCache, markerCache }) : [];
    const dirNames = async rel => {
      const k = rel || ".";
      if (dirCache.has(k)) return dirCache.get(k);
      const names = await this.fs.readdir(k === "." ? this.root : this.workFile(k), { withFileTypes: true }).then(es => es.map(entryName), () => []);
      dirCache.set(k, names);
      return names;
    };
    const ancMarker = async rel => {
      const parts = String(rel).split("/"); parts.pop();
      for (let i = 1; i <= parts.length; i++) {
        const d = parts.slice(0, i).join("/"), k = pathKey(d);
        if (!markerCache.has(k)) markerCache.set(k, hasEnvMarker(await dirNames(d)));
        if (markerCache.get(k)) return true;
      }
      return false;
    };
    const kinds = new Map();
    for (const p of new Set(listed)) {
      let k = kindOf(p);
      if (k === "move" && await ancMarker(p)) k = "stay";
      if (k === "secret" && /\.key$/i.test(p) && await this.keynoteFile(p)) k = "move";
      kinds.set(p, k);
    }
    let open = new Set();
    try { open = new Set(((await this.hooks.openPaths?.()) || []).map(pathKey)); } catch {}
    const isOpen = p => { const k = pathKey(p); return open.has(k) || [...open].some(i => i.startsWith(`${k}/`)); };
    const moved = [], errors = {}, planned = new Set(), cands = [], plan = [];
    let waiting = 0, failed = 0;
    const fail = e => { failed++; const c = String(e?.code || "error").slice(0, 40); errors[c] = (errors[c] || 0) + 1; };
    const taken = async c => planned.has(pathKey(c)) || this.lexists(c);
    for (const [p, k] of kinds) {
      if (k !== "move") continue;
      if (isOpen(p)) { waiting++; continue; }
      const s = p.lastIndexOf("/");
      if (companionLocked(s >= 0 ? p.slice(s + 1) : p, await dirNames(s >= 0 ? p.slice(0, s) : "."))) { waiting++; continue; }
      let st;
      try { st = await this.fs.lstat(this.workFile(p)); } catch (e) { fail(e); continue; }
      if (st.dev !== rootDev) { kinds.set(p, "stay"); continue; }
      cands.push(p);
    }
    const extOpen = cands.length ? await this.externalOpenPaths(cands) : new Set();
    for (const p of cands) {
      if (extOpen.has(pathKey(p))) { waiting++; continue; }
      try { const target = await destination(p, folder, taken); planned.add(pathKey(target)); plan.push({ path: p, target }); } catch (e) { fail(e); }
    }
    const ignoredTargets = plan.length ? await this.ignoredPaths(plan.map(i => i.target)) : new Set();
    for (const { path: p, target } of plan) {
      try {
        if (!ignoredTargets.has(nfc(target))) throw Object.assign(new Error("not ignored"), { code: "UNIGNORED" });
        await this.fs.mkdir(nodePath.dirname(this.workFile(target)), { recursive: true });
        if (await this.lexists(target)) throw Object.assign(new Error("taken"), { code: "EEXIST" });
        await this.fs.rename(this.workFile(p), this.workFile(target));
        moved.push({ from: p, to: target });
      } catch (e) {
        if (e?.code === "EBUSY" || e?.code === "ETXTBSY" || (process.platform === "win32" && (e?.code === "EACCES" || e?.code === "EPERM"))) waiting++;
        else fail(e);
      }
    }
    const byName = new Map([...kinds].map(([p, k]) => [nfc(p.replace(/\/$/, "")), k]));
    const order = candidateFolders([...kinds.keys()]), verdict = new Map();
    for (const item of order) {
      let es;
      try {
        if ((await this.fs.lstat(this.workFile(item))).dev !== rootDev) { verdict.set(nfc(item), false); continue; }
        es = await this.fs.readdir(this.workFile(item), { withFileTypes: true });
      } catch { verdict.set(nfc(item), false); continue; }
      verdict.set(nfc(item), es.every(e => { const r = nfc(`${item}/${e.name}`); return e.isDirectory() ? verdict.get(r) === true : byName.get(r) === "system"; }));
    }
    const removable = order.filter(i => verdict.get(nfc(i)) === true), refused = [];
    for (const item of removable) {
      if (refused.some(o => o.startsWith(`${item}/`))) { refused.push(item); continue; }
      try {
        for (const e of await this.fs.readdir(this.workFile(item), { withFileTypes: true })) {
          if (e.isDirectory()) continue;
          if (byName.get(nfc(`${item}/${e.name}`)) !== "system") throw Object.assign(new Error("changed"), { code: "ENOTEMPTY" });
          await this.fs.unlink(nodePath.join(this.workFile(item), e.name));
        }
        await this.fs.rmdir(this.workFile(item));
      } catch (e) { refused.push(item); fail(e); }
    }
    const removed = topmost(removable.filter(i => !refused.includes(i))), secrets = [...kinds.values()].filter(k => k === "secret").length;
    const res = { at: started, folder, moved: moved.length, removed: removed.length, secrets, waiting, failed };
    this.set({ privateSort: res });
    if (moved.length || removed.length) {
      await this.recordPrivate(started, moved, removed);
      this._log("info", "private.sorted", { moved: moved.length, removed: removed.length, secrets, waiting, failed }, { keep: true });
    }
    if (moved.length || removed.length || secrets) { try { this.hooks.onPrivateSorted?.({ ...res }); } catch {} }
    return { ...res, errors };
  }
  async listIgnored(tops, { dirCache = new Map(), markerCache = new Map() } = {}) {
    const listed = await this.git.fields(["-c", "core.excludesFile=", "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory", "--", ...tops]);
    const results = [], seenDirs = new Set();
    for (const e of listed) {
      if (!e) continue;
      if (!e.endsWith("/")) { results.push(e); continue; }
      const dir = e.slice(0, -1);
      if (isProtectedDir(dir)) { results.push(e); continue; }
      const queue = [dir], files = [];
      while (queue.length && files.length + results.length < 50000) {
        const d = queue.shift(), k = pathKey(d);
        if (seenDirs.has(k)) continue;
        seenDirs.add(k);
        if (isProtectedDir(d)) { results.push(`${d}/`); continue; }
        let st, es;
        try {
          st = await this.fs.lstat(this.workFile(d));
          if (!st.isDirectory() || st.isSymbolicLink()) { results.push(d); continue; }
          es = await this.fs.readdir(this.workFile(d), { withFileTypes: true });
        } catch { results.push(`${d}/`); continue; }
        const names = es.map(entryName);
        dirCache.set(d, names);
        const hit = hasEnvMarker(names); markerCache.set(k, hit);
        if (hit) { results.push(`${d}/`); continue; }
        for (const x of es) {
          const name = entryName(x), rel = `${d}/${name}`;
          if (typeof x !== "string" && x.isSymbolicLink?.()) { results.push(rel); continue; }
          if (typeof x !== "string" && x.isDirectory?.()) {
            if (name === SYSTEM_FOLDER || PRIVATE_HIDDEN.has(name) || (!name.startsWith(".") && !isProtectedDir(rel))) queue.push(rel);
            else results.push(`${rel}/`);
          } else files.push(rel);
        }
      }
      for (const d of queue) results.push(`${d}/`);
      const tr = new Set();
      for (let i = 0; i < files.length; i += 200) for (const p of await this.git.fields(["ls-files", "-z", "--cached", "--", ...files.slice(i, i + 200)])) tr.add(nfc(p));
      for (const f of files) if (!tr.has(nfc(f))) results.push(f);
    }
    return results;
  }
  async externalOpenPaths(rels) {
    if (typeof this.hooks.externalOpenPaths === "function") {
      try { return new Set(((await this.hooks.externalOpenPaths(rels)) || []).map(pathKey)); } catch { return new Set(); }
    }
    if (process.platform === "win32" || !rels.length) return new Set();
    const absToRel = new Map(), absPaths = [];
    for (const rel of rels) {
      const w = this.workFile(rel), real = typeof this.fs.realpath === "function" ? await this.fs.realpath(w).catch(() => w) : w;
      absToRel.set(w, rel); absToRel.set(real, rel); absPaths.push(real);
    }
    const out = new Set();
    for (let i = 0; i < absPaths.length; i += 80) {
      for (const l of (await runLsof(["-w", "-n", "-P", "-F", "n", "--", ...absPaths.slice(i, i + 80)])).split("\n")) {
        if (l.startsWith("n")) { const rel = absToRel.get(l.slice(1)); if (rel) out.add(pathKey(rel)); }
      }
    }
    return out;
  }
  async ignoredPaths(paths) {
    const batch = async list => {
      if (!list.length) return new Set();
      const r = await this.git.run(["-c", "core.excludesFile=", "check-ignore", "-z", "--stdin"], { input: list.map(p => `./${p}\0`).join(""), ok: [0, 1], literal: false });
      return new Set(r.stdout.toString("utf8").split("\0").filter(Boolean).map(p => nfc(p.replace(/^\.\//, ""))));
    };
    try { return await batch(paths); } catch (e) { if (e?.code !== 128) throw e; }
    const folders = new FoldersOnTheWay(this), rest = [];
    for (const p of paths) if (!(await folders.obstacle(p).catch(() => null))?.isLink) rest.push(p);
    try { return await batch(rest); } catch (e) { if (e?.code !== 128) throw e; }
    const ignored = new Set();
    for (const p of rest) if ((await this.git.run(["-c", "core.excludesFile=", "check-ignore", "-q", "--", `./${p}`], { ok: [0, 1, 128], literal: false })).code === 0) ignored.add(nfc(p));
    return ignored;
  }
  async keynoteFile(p) {
    try {
      const st = await this.fs.lstat(this.workFile(p));
      if (!st.isFile()) return false;
      return st.size >= 65536 || isZip(await this.readHead(p, 4));
    } catch { return false; }
  }
  async recordPrivate(at, moved, removed) {
    if (!this.gitDir) return;
    const when = new Date(at).toISOString();
    const lines = [...moved.map(i => JSON.stringify({ at: when, from: i.from, to: i.to })), ...removed.map(f => JSON.stringify({ at: when, removed: f }))];
    try { const f = this._gitRel(MOVES_LOG); await this.fs.mkdir(nodePath.dirname(f), { recursive: true }); await this.fs.appendFile(f, `${lines.join("\n")}\n`, "utf8"); } catch {}
  }
}

for (const part of [AccessPart, CommitPart, PullPart]) {
  for (const name of Object.getOwnPropertyNames(part.prototype)) {
    if (name !== "constructor") Object.defineProperty(SyncEngine.prototype, name, Object.getOwnPropertyDescriptor(part.prototype, name));
  }
}

module.exports = {
  SyncEngine, SyncStop, pathClashes, scrubText, scrubCredentials, parseStatus, loginOf,
  PAUSE, HOT_MS, DERIVED, AFTER_PULL_CHECK_MS, BLOB_READ_BATCH_BYTES, KEEP_DAYS, DAY,
  kindOf, isProtectedDir, hasEnvMarker, companionLocked,
};
