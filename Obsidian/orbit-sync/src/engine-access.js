"use strict";

const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const access = require("../../orbit-collab-core/access");
const { boardPageExempt } = require("../../orbit-core/collab/board-page");
const { parseEditRules } = require("../../orbit-core/collab/team-rules");
const { readRules } = require("../../orbit-core/storage/rule-file");
const { managedPath, noteKind, notePolicy, judgeChange, renameIndex } = require("./access-guard");
const { CLOSED, PagePolicies, foreignWriter } = require("./page-policies");
const { mergeFile } = require("./merge");
const { mergeOpen } = require("./note-merge");
const { keptFolder, isProtected } = require("./protection");
const { mergeCommitsAuthored, loadSigners, verifyCommitSignature, authorityOf, parseLog } = require("./trust");
const {
  chunksOf, catBlobs: gitCatBlobs, lsTreeBlobs, lsTreeNames, BLOB_BATCH_BYTES,
  parseStatus, ensureWrite, copyFileSafe, isAncestor, revParseHead, loginOf, OID_RE, lf,
} = require("./git");

class SyncStop extends Error {
  constructor(state, message, detail = "") { super(message); this.state = state; this.detail = detail; }
}

class SyncWait extends Error {
  constructor(message, detail = "") {
    super(message);
    this.state = "waiting";
    this.detail = detail;
    this.wait = true;
  }
}

const WAITS = "pull";
const TEXT = /\.(?:md|canvas)$/i, ID_FILE = /^[0-9a-f-]{36}$/, HASH_RE = /^[0-9a-f]{40,64}$/;
const RENAME_MS = 3600000, RENAME_MAX = 5000, AUDIT_DELAY_MS = 5000;
const PENDING = "orbit-sync/held-merges.json", AUDIT = "orbit-sync/access-audit.json";
const HELD_CONFLICTS = "orbit-sync/held-conflicts", ASIDE = "orbit-sync/held-aside";
const MAX_LISTED = 200, MAX_CROSSED = 50, MAX_NOTES = 20, BLOB_MAX = 2 * 1048576;
const EDITOR_TRIES = 3, EDITOR_RETRY_MS = 50, EDITOR_BUDGET_MS = 1000, TYPING_LIST_MS = 120000, TYPING_FILE_MS = 600000;
const SPECIAL = new Set(["120000", "160000"]);
const nameOf = p => String(p).split("/").pop();
const toRel = rel => rel.split("/").join(nodePath.sep);
const errName = e => String(e?.name || "Error");
const errCode = e => String(e?.code || e?.name || "Error");
const pushMap = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
const num = v => Number(v) || 0;

function parseDiffFiles(toks) {
  const out = [];
  for (let i = 0; i < toks.length;) {
    const st = toks[i];
    if (/^[RC]\d*$/.test(st)) {
      out.push({ status: st[0], from: toks[i + 1], path: toks[i + 2] });
      i += 3;
    } else {
      out.push({ status: st[0], path: toks[i + 1] });
      i += 2;
    }
  }
  return out;
}

class AccessPart {
  _log(level, event, data, opts) { try { this.log?.[level]?.(event, data, opts); } catch {} }
  _gitRel(rel) { return this.gitFile(toRel(rel)); }

  async _removeWorkFile(p, { ignoreMissing = true } = {}) {
    try { await this.fs.unlink(this.workFile(p)); }
    catch (e) { if (!ignoreMissing || e?.code !== "ENOENT") throw e; }
    await this.removeEmptyParents(p);
  }

  async _pairByHashOrName(added, deleted, { exclude = null, multiName = false } = {}) {
    const [hashes, blobs] = await Promise.all([this.hashFiles(added), this.headBlobs(deleted)]);
    const bySha = new Map(), byName = new Map(), used = new Set(exclude || []), matched = new Set(), found = [];
    for (const p of deleted) {
      const sha = blobs.get(p);
      if (sha) pushMap(bySha, sha, p);
      pushMap(byName, nameOf(p), p);
    }
    const take = (from, to, guess) => {
      used.add(from);
      found.push([from, to, guess]);
    };
    for (const to of added) {
      const from = (bySha.get(hashes.get(to)) || []).find(p => !used.has(p));
      if (from) { take(from, to, false); matched.add(to); }
    }
    for (const to of added) {
      if (matched.has(to)) continue;
      for (const from of byName.get(nameOf(to)) || []) {
        if (used.has(from)) continue;
        take(from, to, true);
        if (!multiName) break;
      }
    }
    return found;
  }

  async holdAccess(stage, candidates, tracked, entries = []) {
    const pending = await this.loadPending();
    this.accessGuardNow = null;
    const guard = this.hooks.access ? await this.hooks.access() : null;
    this.accessGuardNow = guard;
    if (guard?.rules) { this.accessRulesSeen = true; this.lastAccessGuard = guard; }
    if (guard?.readError) {
      const since = this.state.accessError?.kind === "read" ? this.state.accessError.at : this.clock.now();
      this.set({
        accessError: {
          kind: "read", at: since, error: String(guard.readError.error || "Error"),
          file: String(guard.readError.path || ""), kept: Boolean(guard.rules), ...(guard.unknown ? { unknown: true } : {}),
        },
      });
    } else if (this.state.accessError?.kind === "read") this.set({ accessError: null });
    const actionOf = this.actionOf(candidates, tracked), held = new Map();
    for (const p of stage) {
      if (pending.has(p)) {
        held.set(p, { path: p, action: actionOf(p), owners: [], reason: pending.get(p).kind === "editor" ? "typing" : "merge", mixed: false });
      }
    }
    if (guard?.unknown) this.holdUnjudged(stage, actionOf, held);
    if (guard?.rules) {
      if (this._lastRulesObj !== guard.rules) { this._lastRulesObj = guard.rules; this._rulesRev = (this._rulesRev || 0) + 1; }
      const admins = Array.isArray(guard.admins) ? guard.admins : [], actor = typeof guard.actor === "string" ? guard.actor : "";
      const ctx = { rules: guard.rules, rulesRevision: this._rulesRev, enforce: true, protection: null, admins };
      const policies = await this.pagePolicies(stage, tracked, admins), refused = this.pathRefusals(stage, actionOf, guard, held, { tracked, policies });
      if (refused.size) {
        const staged = entries.filter(e => e.from && "RC".includes(e.x)).map(e => ({ from: e.from, to: e.path }));
        for (const [p, e] of await this.judgeRefused(refused, { context: ctx, actor, guard, staged, tracked, policies })) held.set(p, e);
        await this.pairMoves(held, stage, actionOf, staged);
      }
    }
    await this.rememberMoves(held);
    const skip = new Set();
    for (const e of held.values()) { skip.add(e.path); if (e.from) skip.add(e.from); }
    const out = stage.filter(p => !skip.has(p));
    await this.settleAccess(held);
    out.push(...await this.releaseHeldConflicts(new Set(out), skip));
    return out;
  }

  holdUnjudged(stage, actionOf, held, since = this.clock.now()) {
    for (const p of stage) if (!held.has(p) && !managedPath(p)) held.set(p, { path: p, action: actionOf(p), owners: [], reason: "unread", mixed: false, since });
  }

  actionOf(candidates, tracked) {
    return p => {
      const i = candidates.get(p);
      return i && (i.y === "D" || (i.x === "D" && i.y === " ")) ? "delete" : tracked.has(p) ? "edit" : "create";
    };
  }

  async pagePolicies(paths, tracked, admins) {
    const pages = paths.filter(p => /\.md$/i.test(p) && !managedPath(p) && tracked.has(p));
    if (!pages.length) return new Map();
    this.policies ||= new PagePolicies({ headBlobs: list => this.headBlobs(list), readBlobs: (list, options) => this.catBlobs(list, options) });
    await this.policies.follow({ tracked, admins, moves: await this.hooks.moves?.() });
    const texts = await this.catBlobs(pages.map(p => `HEAD:${p}`));
    return new Map(pages.map(p => [p, this.policies.of(p, texts.get(`HEAD:${p}`))]));
  }

  policiesOnDevice(paths, actionOf) {
    return new Map(paths.filter(p => this.hooks.pageRefused?.(p, actionOf(p)) === true).map(p => [p, CLOSED]));
  }

  pathRefusals(stage, actionOf, guard, held = new Map(), { tracked = null, policies = new Map() } = {}) {
    const admins = Array.isArray(guard.admins) ? guard.admins : [], actor = typeof guard.actor === "string" ? guard.actor : "";
    const ctx = { rules: guard.rules, enforce: true, protection: null, admins }, refused = new Map();
    for (const p of stage) {
      if (held.has(p) && held.get(p).reason !== "typing") continue;
      const action = actionOf(p), writer = foreignWriter(p, actor, tracked), doc = policies.get(p) || null;
      if (writer) refused.set(p, { path: p, action, owners: [writer], reason: actor ? "rules" : "account" });
      if (writer || managedPath(p)) continue;
      if (actor) {
        const v = access.can(ctx, actor, action, p, { doc });
        if (!v.ok) refused.set(p, { path: p, action, owners: v.owners, reason: "rules" });
      } else if (access.restricts(guard.rules, p) || (doc && doc.permission !== "team")) {
        const owners = access.effective(guard.rules, p).owners;
        refused.set(p, { path: p, action, owners: owners.length ? owners : doc?.owner ? [doc.owner] : [...admins], reason: "account" });
      }
    }
    return refused;
  }

  async refusalAt(p, action) {
    const waiting = { reason: "loading", owners: [], pending: true };
    try {
      const protection = await this.hooks.protection?.(), guard = await this.hooks.access?.();
      if (isProtected(p, protection?.rules)) return protection.hold ? waiting : { reason: "protected", owners: [], pending: false };
      const refused = guard?.rules ? this.pathRefusals([p], () => action, guard).get(p) : null;
      if (!refused) return null;
      const context = { rules: guard.rules, enforce: true, protection: null, admins: guard.admins }, team = await this.accessContext();
      const before = await this.blobAt(`HEAD:${p}`), doc = before && /\.md$/i.test(p) ? this.policies?.of(p, before) : undefined;
      const { held } = this.verdictOf({ path: p, action, before, after: null, actor: guard.actor, context, follows: null, team, doc });
      return held ? { reason: guard.actor ? "folder" : "unknown", owners: refused.owners, pending: !guard.actor } : null;
    } catch { return waiting; }
  }

  async rememberMoves(held) {
    await this.loadPending();
    const now = new Map();
    for (const e of held.values()) {
      if (e.action !== "move" || !e.from) continue;
      const old = this.heldMoves.get(e.path);
      now.set(e.path, { from: e.from, at: old?.from === e.from ? old.at : this.clock.now(), ...(e.guess ? { guess: true } : {}) });
    }
    if (JSON.stringify([...now]) === JSON.stringify([...this.heldMoves])) return;
    this.heldMoves = now;
    await this.writePending();
  }

  async judgeRefused(refused, { context, actor, guard, staged, tracked, policies }) {
    const head = this.lastTips?.head || await revParseHead(this.git), team = await this.accessContext();
    const renames = `${this.renameVersion || 0}:${staged.length ? JSON.stringify(staged) : ""}`, keys = new Map();
    for (const p of refused.keys()) {
      const stamp = await this.fs.lstat(this.workFile(p)).then(s => `${s.mtimeMs}:${s.ctimeMs}:${s.size}`, () => "-");
      keys.set(p, `${head}\0${guard.key || ""}\0${actor}\0${renames}\0${team.key}\0${stamp}`);
    }
    this.accessVerdicts ||= new Map();
    for (const p of [...this.accessVerdicts.keys()]) if (!refused.has(p)) this.accessVerdicts.delete(p);
    const fresh = [...refused.keys()].filter(p => this.accessVerdicts.get(p)?.key !== keys.get(p));
    const readable = fresh.filter(p => refused.get(p).action !== "create" && TEXT.test(p));
    let blobs = new Map(), unread = false;
    if (readable.length) {
      try { blobs = await this.catBlobs(readable.map(p => `${head}:${p}`)); }
      catch (err) { unread = true; this._log("warn", "sync.access-read-failed", { count: readable.length, error: errName(err) }); }
    }
    const follows = fresh.some(p => refused.get(p).action === "edit")
      ? renameIndex(this.renamePairs(context, actor, staged), { tracked: this.renameTree(tracked) })
      : null;
    for (const p of fresh) {
      if (unread && readable.includes(p)) continue;
      const item = refused.get(p), before = blobs.get(`${head}:${p}`) || null;
      const after = item.action === "edit" && before ? await this.readBounded(p) : null;
      const verdict = this.verdictOf({ path: p, action: item.action, before, after, actor, context, follows, team, doc: policies.get(p) });
      this.accessVerdicts.set(p, { key: keys.get(p), verdict });
    }
    const out = new Map();
    for (const [p, item] of refused) {
      const entry = this.accessVerdicts.get(p), v = entry?.key === keys.get(p) ? entry.verdict : null;
      if (v?.held !== false) out.set(p, { ...item, mixed: Boolean(v?.mixed) });
    }
    return out;
  }

  verdictOf({ path, action, before, after, actor, context, follows, team, doc = before && /\.md$/i.test(path) ? notePolicy(before) : null }) {
    const asked = doc && actor ? access.can(context, actor, action, path, { doc }) : null;
    if (asked?.ok || (asked?.reason !== "document" && boardPageExempt(path, action, actor, team, page => noteKind(before, page)))) return { held: false };
    if (action === "edit" && before && after) {
      const j = judgeChange({
        before, after, actor, follows, members: team.memberSet,
        decisionOf: team.decisionOf, requester: team.requesterOf, path, admins: context?.admins,
      });
      return j.exempt ? { held: false } : { held: true, mixed: j.mixed };
    }
    return { held: true, mixed: false };
  }

  async accessContext() {
    let v = null;
    try { v = this.hooks.accessContext ? await this.hooks.accessContext() : null; } catch {}
    const members = Array.isArray(v?.members) ? v.members : [];
    return {
      memberRoot: typeof v?.memberRoot === "string" ? v.memberRoot : "",
      members,
      memberSet: new Set(members.map(m => m?.id).filter(id => typeof id === "string" && id)),
      decisionOf: typeof v?.decisionOf === "function" ? v.decisionOf : null,
      requesterOf: typeof v?.requesterOf === "function" ? v.requesterOf : "",
      key: typeof v?.key === "string" ? v.key : "",
    };
  }

  async readBounded(p) {
    try {
      const s = await this.fs.lstat(this.workFile(p));
      return s.isFile() && s.size <= BLOB_MAX ? await this.fs.readFile(this.workFile(p)) : null;
    } catch { return null; }
  }

  async pairMoves(held, stage, actionOf, staged) {
    const creates = [], deletes = [];
    for (const p of stage) {
      if (managedPath(p)) continue;
      const a = actionOf(p);
      if (a === "create") creates.push(p); else if (a === "delete") deletes.push(p);
    }
    if (!creates.length || !deletes.length || ![...creates, ...deletes].some(p => held.has(p))) return;
    const seen = new Map(), guessed = new Set();
    for (const [to, i] of this.heldMoves || []) { seen.set(to, i.from); if (i.guess) guessed.add(to); }
    for (const pair of staged) if (!seen.has(pair.to)) seen.set(pair.to, pair.from);
    for (const [to, i] of this.renames || []) if (!seen.has(to)) seen.set(to, i.from);
    const pairs = [], used = new Set(), deleting = new Set(deletes);
    const take = (from, to, guess) => { pairs.push([from, to, guess]); used.add(from); used.add(to); };
    for (const to of creates) {
      const from = seen.get(to);
      if (from && deleting.has(from) && !used.has(from)) take(from, to, guessed.has(to) && this.heldMoves.get(to)?.from === from);
    }
    const rC = creates.filter(p => !used.has(p)), rD = deletes.filter(p => !used.has(p));
    if (rC.length && rD.length && [...rC, ...rD].some(p => held.has(p))) {
      const stamps = await Promise.all(rC.map(p => this.fs.lstat(this.workFile(p)).then(s => `${s.mtimeMs}:${s.size}`, () => "-")));
      const key = JSON.stringify([this.lastTips?.head || "", rC, rD, stamps]);
      if (this.pairCache?.key !== key) this.pairCache = { key, pairs: await this._pairByHashOrName(rC, rD) };
      for (const [from, to, guess] of this.pairCache.pairs) if (!used.has(from) && !used.has(to)) take(from, to, guess);
    }
    for (const [from, to, guess] of pairs) {
      const a = held.get(from), b = held.get(to);
      if (!a && !b) continue;
      held.delete(from);
      const rs = [a?.reason, b?.reason];
      held.set(to, {
        path: to, from, ruled: b ? to : from, action: "move",
        owners: [...new Set([...(a?.owners || []), ...(b?.owners || [])])],
        reason: rs.includes("account") ? "account" : rs.includes("merge") ? "merge" : "rules",
        mixed: false, ...(guess ? { guess: true } : {}),
      });
    }
  }

  async settleAccess(held) {
    const before = this.accessHeld || new Map(), now = this.clock.now();
    await this.loadPending();
    for (const [p, e] of held) {
      const old = before.get(p);
      e.since = old?.action === e.action ? old.since : now;
      if (this.heldOrphans.has(p)) e.orphan = true;
    }
    this.accessHeld = held;
    let orphans = false;
    for (const p of [...this.heldOrphans.keys()]) if (!held.has(p)) { this.heldOrphans.delete(p); orphans = true; }
    if (orphans) await this.writePending();
    const added = [...held.keys()].filter(p => !before.has(p)), released = [...before.keys()].filter(p => !held.has(p));
    this.showHeld();
    if (added.length) {
      this._log("info", "sync.access-held", {
        count: held.size, added: added.length, actions: [...new Set(added.map(p => held.get(p).action))],
        reasons: [...new Set(added.map(p => held.get(p).reason))], paths: added.slice(0, 20),
      }, { keep: true });
    }
    if (released.length) this._log("info", "sync.access-released", { count: released.length, paths: released.slice(0, 20) }, { keep: true });
    const fresh = added.filter(p => held.get(p).reason === "rules");
    if (fresh.length) { try { this.hooks.onAccessHeld?.({ count: held.size, added: fresh.length, paths: fresh.slice(0, 5) }); } catch {} }
  }

  showHeld() {
    const listed = this.heldList(), total = [...(this.accessHeld?.values() || [])].filter(e => e.reason !== "typing").length;
    const now = this.clock.now();
    const waiting = [...(this.pendingHeld || [])]
      .filter(([, i]) => i.kind === "editor" && now - i.at >= TYPING_LIST_MS)
      .map(([p, i]) => ({ path: p, since: i.at })).sort((a, b) => a.since - b.since).slice(0, MAX_LISTED);
    const same = JSON.stringify(listed) === JSON.stringify(this.state.heldAccess || [])
      && total === (this.state.heldTotal || 0)
      && JSON.stringify(waiting) === JSON.stringify(this.state.waitingMerge || []);
    if (!same) this.set({ heldAccess: listed, heldTotal: total, waitingMerge: waiting });
  }

  heldList() {
    const counts = this.heldConflictIndex || new Map();
    return [...(this.accessHeld?.values() || [])]
      .filter(e => e.reason !== "typing")
      .sort((a, b) => a.since - b.since || a.path.localeCompare(b.path)).slice(0, MAX_LISTED)
      .map(e => ({
        path: e.path, action: e.action, owners: [...(e.owners || [])], since: e.since, reason: e.reason,
        ...(e.from ? { from: e.from } : {}), ...(e.mixed ? { mixed: true } : {}),
        ...(e.guess ? { guess: true } : {}), ...(e.orphan ? { orphan: true } : {}),
        ...(counts.get(e.path)?.length ? { conflicts: counts.get(e.path).length } : {}),
      }));
  }

  heldEntry(p) { return [...(this.accessHeld?.values() || [])].find(e => e.path === p || e.from === p) || null; }
  noteAccess(n) {
    const rest = (this.state.accessNotes || []).filter(i => i.path !== n.path || i.kind !== n.kind);
    this.set({ accessNotes: [{ ...n, at: this.clock.now() }, ...rest].slice(0, MAX_NOTES) });
  }
  clearAccessNotes() { this.set({ accessNotes: [] }); return []; }

  noteRenames(pairs) {
    if (!Array.isArray(pairs) || !pairs.length) return;
    this.renames ||= new Map();
    const at = this.clock.now();
    for (const pair of pairs) {
      const [from, to] = Array.isArray(pair) ? pair : [pair?.from, pair?.to];
      if (typeof from !== "string" || typeof to !== "string" || !from || !to || from === to) continue;
      this.renames.delete(to);
      this.renames.set(to, { from, at });
    }
    while (this.renames.size > RENAME_MAX) this.renames.delete(this.renames.keys().next().value);
    this.renameVersion = (this.renameVersion || 0) + 1;
  }

  renamePairs(ctx, actor, staged = []) {
    if (!actor) return [];
    const now = this.clock.now(), pairs = [...staged];
    for (const [to, item] of [...(this.renames || [])]) {
      if (now - item.at > RENAME_MS) { this.renames.delete(to); continue; }
      for (let step = 0, from = item.from; step < 6 && from; step++, from = this.renames.get(from)?.from) pairs.push({ from, to });
    }
    return pairs.filter(p => { try { return access.can(ctx, actor, "move", p.from, { to: p.to }).ok; } catch { return false; } });
  }

  renameTree(tracked) {
    const committed = [...(this.renames || [])].filter(([to, i]) => tracked.has(to) && !tracked.has(i.from));
    if (!committed.length) return tracked;
    const tree = new Set(tracked);
    for (const [to, i] of committed) { tree.delete(to); tree.add(i.from); }
    return tree;
  }

  catBlobs(specs, opts) { return gitCatBlobs(this.git, specs, opts); }
  treeEntries(tree, paths) { return lsTreeBlobs(this.git, tree, paths); }

  async statusOf(paths) {
    const out = new Map();
    for (const batch of chunksOf(paths)) {
      const raw = await this.git.text(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...batch]);
      for (const e of parseStatus(raw)) out.set(e.path, { x: e.x, y: e.y });
    }
    return out;
  }

  heldMoveTargets(changed) {
    return [...(this.accessHeld?.values() || [])]
      .filter(e => e.action === "move" && e.from && changed.has(e.from) && !changed.has(e.path)).map(e => e.path);
  }

  async stageHeldForPull(before, target, list) {
    if (!this.accessHeld?.size) return null;
    const owner = new Map();
    for (const e of this.accessHeld.values()) {
      if (e.reason === "typing") continue;
      owner.set(e.path, e);
      if (e.from) owner.set(e.from, e);
    }
    const changed = new Set(await list()), touched = [...owner.keys()].filter(p => changed.has(p));
    if (!touched.length) return null;
    const [status, theirs, bases, pending] = await Promise.all([
      this.statusOf(touched), this.treeEntries(target, touched), this.treeEntries(before, touched), this.loadPending(),
    ]);
    const prep = { paths: [], base: new Map(), from: new Map(), added: [], sources: [], aside: [] }, at = this.clock.now();
    const merge = (p, base, from = "") => {
      prep.paths.push(p);
      prep.base.set(p, base);
      if (from) prep.from.set(p, from);
      if (!pending.has(p)) { pending.set(p, { base, at, ...(from ? { from } : {}) }); prep.added.push(p); }
    };
    for (const p of touched) {
      const e = owner.get(p), st = status.get(p), pulled = theirs.get(p), was = bases.get(p);
      if (!st || (pulled && SPECIAL.has(pulled.mode))) continue;
      if (st.x === "D" || st.y === "D") {
        if (e.action === "move" && e.from === p && pulled && was) {
          if (changed.has(e.path) || pending.has(e.path)) {
            this._log("info", "sync.access-move-source-back", { path: p, to: e.path }, { keep: true });
            continue;
          }
          prep.sources.push({ path: p, mode: pulled.mode, sha: pulled.sha });
          merge(e.path, was.sha, p);
        } else if (e.action === "delete" && pulled) this.noteAccess({ path: p, kind: "restored" });
        continue;
      }
      if (!pulled) { if (was) prep.aside.push(p); continue; }
      merge(p, pending.has(p) ? pending.get(p).base : was?.sha || "");
    }
    if (!prep.paths.length && !prep.sources.length && !prep.aside.length) return null;
    if (prep.added.length) await this.writePending();
    const index = [...prep.paths.filter(p => !prep.from.has(p)).map(p => [p, theirs.get(p)]), ...prep.sources.map(i => [i.path, i])];
    if (index.length) {
      await this.git.run(["update-index", "-z", "--index-info"], { input: Buffer.from(index.map(([p, i]) => `${i.mode} ${i.sha}\t${p}\0`).join(""), "utf8") });
    }
    if (prep.aside.length) {
      try { await this.putAside(prep); } catch (err) { await this.unstageHeld(prep).catch(() => {}); throw err; }
    }
    return prep;
  }

  async unstageHeld(prep) {
    if (!prep) return;
    const paths = [...prep.paths.filter(p => !prep.from.has(p)), ...prep.sources.map(i => i.path)];
    if (paths.length) { try { await this.git.chunked(["reset", "-q"], paths); } catch {} }
    await this.dropPending(prep.added || []);
    if (prep.aside?.length) await this.restoreAside(prep.aside, { pulled: false });
  }

  async settleHeld(prep, session) {
    if (!prep) return;
    if (prep.aside?.length) await this.restoreAside(prep.aside, { pulled: true });
    if (!prep.paths.length) return;
    const at = this.clock.now(), records = [];
    for (const p of prep.paths) {
      try {
        const res = await this.mergeHeld(p, prep.base.get(p) || "", session, at, prep.from.get(p) || p);
        records.push(...res.records);
        if (res.done) await this.dropPending([p]);
        this._log("info", "sync.access-merged", {
          path: p, done: res.done, conflicts: res.records.length, ...(prep.from.has(p) ? { from: prep.from.get(p) } : {}),
        }, { keep: true });
      } catch (err) { this._log("warn", "sync.access-merge-failed", { path: p, error: errName(err) }); }
    }
    if (records.length) await this.recordEditorConflicts(records, at, { local: true });
  }

  async mergeHeld(p, baseSha, session, at, theirsPath = p, { deadline = Infinity, settle = false } = {}) {
    const file = this.workFile(p), theirs = await this.blobAt(`HEAD:${theirsPath}`);
    if (theirs === null) return { done: true, records: [] };
    const base = baseSha ? await this.blobAt(baseSha) : null;
    if (session?.paths?.includes?.(p)) {
      const res = await this.mergeHeldEditor(p, { base, theirs, theirsPath, session, at, deadline });
      if (res) return res;
    }
    let disk = null, stat = null;
    try { stat = await this.fs.stat(file); disk = await this.fs.readFile(file); }
    catch (err) { if (!["ENOENT", "ENOTDIR", "EISDIR"].includes(err?.code)) return { done: false, records: [] }; }
    if (disk === null) return { done: true, records: [] };
    let res = mergeFile({ path: p, base, ours: disk, theirs, now: new Date(at) });
    if (res.copies.length) res = mergeFile({ path: p, base, ours: disk, theirs, theirsLogin: await this.lastAuthor(theirsPath), now: new Date(at) });
    if (res.content === null) return { done: true, records: [] };
    const records = res.conflicts.map(conflict => ({ path: p, conflict, theirs, theirsPath }));
    const changes = !res.content.equals(disk);
    const written = await this.inFileQueue(async () => {
      const now = await this.fs.stat(file).catch(() => null);
      if (!now || now.mtimeMs !== stat.mtimeMs || now.size !== stat.size) return false;
      for (const c of res.copies) await ensureWrite(this.fs, this.workFile(c.path), c.content);
      if (changes) await this.fs.writeFile(file, res.content);
      return true;
    });
    return written && !(settle && changes) ? { done: true, records } : { done: false, records: [] };
  }

  async mergeHeldEditor(p, { base, theirs, theirsPath, session, at, deadline = Infinity }) {
    const baseText = base === null ? null : lf(base.toString("utf8")), theirsText = lf(theirs.toString("utf8"));
    for (let i = 0; i < EDITOR_TRIES; i++) {
      if (i) { if (this.clock.now() >= deadline) break; await this.sleep(EDITOR_RETRY_MS); }
      let disk;
      try { disk = await this.fs.readFile(this.workFile(p)); } catch { return { done: true, records: [] }; }
      const diskText = lf(disk.toString("utf8")), open = await session.read(p, diskText);
      if (!open || typeof open.text !== "string") return null;
      const editorText = lf(open.text);
      const out = this.mergeOpen({
        path: p, baseText, theirsText, disk: diskText, saves: Array.isArray(open.seen) ? open.seen : [],
        editor: editorText, editorBase: typeof open.base === "string" ? lf(open.base) : null, at,
      });
      if (!out) return { done: true, records: [] };
      const records = out.conflicts.map(conflict => ({ path: p, conflict, theirs, theirsPath }));
      if (out.text === diskText && out.text === editorText) return { done: true, records };
      let written;
      try { written = await session.write(p, out.text, editorText, diskText); } catch { written = "changed"; }
      if (written === "changed") continue;
      return written ? { done: true, records } : { done: false, records: [] };
    }
    this._log("info", "sync.editor-merge-deferred", { path: p, tries: EDITOR_TRIES, held: true }, { keep: true });
    return { done: false, records: [] };
  }

  async deferEditorMerge(p, before) {
    const pending = await this.loadPending();
    if (pending.has(p)) return;
    pending.set(p, { base: (await this.treeEntries(before, [p])).get(p)?.sha || "", at: this.clock.now(), kind: "editor" });
    await this.writePending();
    this._log("info", "sync.editor-merge-deferred", { path: p, tries: EDITOR_TRIES }, { keep: true });
  }

  async settleDeferredForPull(list, session) {
    const pending = await this.loadPending(), deferred = [...pending].filter(([, i]) => i.kind === "editor");
    if (!deferred.length) return;
    const changed = new Set(await list()), touched = deferred.filter(([p]) => changed.has(p));
    if (!touched.length) return;
    const at = this.clock.now(), deadline = at + EDITOR_BUDGET_MS, records = [];
    let left = 0;
    for (const [p, item] of touched) {
      const late = at - item.at >= TYPING_FILE_MS;
      const res = await this.mergeHeld(p, item.base, late ? null : session, at, p, { deadline, settle: late });
      records.push(...res.records);
      if (res.done) pending.delete(p); else left++;
    }
    await this.writePending();
    if (records.length) await this.recordEditorConflicts(records, at, { local: true });
    this._log("info", "sync.editor-merge-before-pull", { count: touched.length, merged: touched.length - left }, { keep: true });
    if (left) {
      throw new SyncWait(
        "A note you are typing in was changed again by the team; it merges and syncs as soon as you pause typing.",
        touched.map(([p]) => p).join("\n"),
      );
    }
    throw Object.assign(new Error("A merged note is committed before the pull."), { commitFirst: true });
  }

  async mergeDeferred(p) {
    const res = await this.exclusive(async () => {
      await this.locate();
      const pending = await this.loadPending(), item = pending.get(p);
      if (!item || item.kind !== "editor") throw new Error("This note does not wait for a merge.");
      const at = this.clock.now(), session = await this.openEditors("", "", async () => [p]);
      let out;
      try { out = await this.mergeHeld(p, item.base, session, at, p, { deadline: at + EDITOR_BUDGET_MS }); }
      finally { try { session?.close?.(); } catch {} }
      if (!out.done) {
        out = await this.mergeHeld(p, item.base, null, at, p, { settle: true });
        if (!out.done) item.at = Math.min(item.at, at - TYPING_FILE_MS);
      }
      if (out.records.length) await this.recordEditorConflicts(out.records, at, { local: true });
      if (out.done) pending.delete(p);
      await this.writePending();
      this.showHeld();
      this._log("info", "sync.editor-merge-now", { path: p, done: out.done }, { keep: true });
      return { path: p, merged: out.done };
    });
    await this.sync("manual");
    return res;
  }

  mergeOpen(texts) { return mergeOpen(texts); }

  async noteEditorMerge(p, conflicts, other) {
    this.dirty = true;
    const clashes = conflicts.filter(c => c.theirs);
    if (!clashes.length) return;
    await this.exclusive(async () => {
      await this.locate();
      const head = await this.blobAt(`HEAD:${p}`), team = head === null ? "" : lf(head.toString("utf8")), at = this.clock.now();
      const shared = clashes.filter(c => team.includes(c.theirs));
      if (shared.length) await this.recordEditorConflicts(shared.map(conflict => ({ path: p, conflict, theirs: head, theirsPath: p })), at);
      if (shared.length === clashes.length) return;
      const folder = keptFolder(at);
      await ensureWrite(this.fs, nodePath.join(this._gitRel(folder), ...p.split("/")), other);
      this._log("info", "sync.editor-kept", { path: p, folder: `.git/${folder}` }, { keep: true });
      this.hooks.onEditorKept?.({ path: p, folder: `.git/${folder}` });
    });
  }

  async lastAuthor(p) {
    try { return (await this.authorsFor("HEAD", [p], (await this.hooks.members?.()) || [])).get(p) || ""; }
    catch { return ""; }
  }

  async putAside(prep) {
    const dir = this._gitRel(ASIDE), now = this.clock.now();
    const planned = prep.aside.map(p => ({ path: p, id: randomUUID() })), moved = [];
    for (const i of planned) this.heldAside.set(i.path, { file: i.id, at: now });
    await this.writePending();
    await this.fs.mkdir(dir, { recursive: true });
    for (const i of planned) {
      try { await this.moveFile(this.workFile(i.path), nodePath.join(dir, i.id)); moved.push(i); }
      catch (err) { this.heldAside.delete(i.path); this._log("warn", "sync.access-aside-failed", { path: i.path, error: errCode(err) }); }
    }
    if (moved.length !== planned.length) await this.writePending();
    prep.aside = moved;
    if (moved.length) this._log("info", "sync.access-aside", { count: moved.length, paths: moved.map(i => i.path).slice(0, 20) }, { keep: true });
  }

  async restoreAside(items, { pulled }) {
    const dir = this._gitRel(ASIDE), now = this.clock.now(), orphans = [];
    for (const { path: p, id } of items) {
      const stored = nodePath.join(dir, id), file = this.workFile(p);
      try {
        if (await this.fs.lstat(file).then(() => true, () => false)) {
          const folder = keptFolder(now), kept = nodePath.join(this._gitRel(folder), ...p.split("/"));
          await this.fs.mkdir(nodePath.dirname(kept), { recursive: true });
          await this.moveFile(stored, kept);
          this.noteAccess({ path: p, kind: "kept", kept: `.git/${folder}` });
        } else {
          await this.fs.mkdir(nodePath.dirname(file), { recursive: true });
          await this.moveFile(stored, file);
          if (pulled) { this.heldOrphans.set(p, now); this.noteAccess({ path: p, kind: "orphan" }); orphans.push(p); }
        }
        this.heldAside.delete(p);
      } catch (err) { this._log("warn", "sync.access-restore-failed", { path: p, error: errCode(err) }); }
    }
    await this.writePending();
    if (orphans.length) {
      try {
        const oursLogin = await this.localLogin(), list = [];
        for (const p of orphans) list.push({ item: this.makeConflictItem(p, { kind: "deleted", deletedBy: "theirs" }, now, oursLogin, await this.lastAuthor(p)), copy: null });
        await this.keepHeldConflicts(list);
      } catch (err) { this._log("warn", "sync.access-orphan-record-failed", { count: orphans.length, error: errName(err) }); }
    }
  }

  async moveFile(from, to, { anyErr = false } = {}) {
    try { await this.fs.rename(from, to); }
    catch (err) {
      if (!anyErr && err?.code !== "EXDEV") throw err;
      const before = await this.fs.stat(from);
      await this.fs.copyFile(from, to);
      if (!anyErr && (await this.fs.stat(to)).size !== before.size) throw new Error("The copy is incomplete.");
      await this.fs.unlink(from);
    }
  }

  async writeJson(rel, val, opts) {
    const file = this._gitRel(rel), tmp = `${file}.tmp`;
    await ensureWrite(this.fs, tmp, `${JSON.stringify(val, null, 2)}\n`, opts);
    await this.fs.rename(tmp, file);
  }

  async readJson(rel) {
    let text;
    try { text = await this.fs.readFile(this._gitRel(rel), "utf8"); } catch (e) { return e?.code === "ENOENT" ? { missing: true } : { unreadable: true }; }
    try { return { value: JSON.parse(text) }; } catch { return { unreadable: true }; }
  }

  async keepUnreadable(rel, kind) {
    const file = this._gitRel(rel), stamp = new Date(this.clock.now()).toISOString().replace(/:/g, "-");
    await this.fs.rename(file, `${file}.unreadable-${stamp}`).catch(() => {});
    this.set({ accessError: { kind, at: this.clock.now(), file: `.git/${rel}` } });
    this._log("warn", "sync.access-file-unreadable", { file: `.git/${rel}` });
  }

  async loadPending() {
    if (this.pendingHeld) return this.pendingHeld;
    this.pendingHeld = new Map();
    this.heldAside = new Map();
    this.heldOrphans = new Map();
    this.heldMoves = new Map();
    const read = await this.readJson(PENDING);
    if (read.unreadable) await this.keepUnreadable(PENDING, "pending");
    const v = read.value || {};
    const fill = (src, dest, parse) => { for (const [k, i] of Object.entries(src || {})) { const val = parse(i); if (val !== null) dest.set(k, val); } };
    fill(v.paths, this.pendingHeld, i => (typeof i?.base === "string"
      ? { base: i.base, at: num(i.at), ...(typeof i.from === "string" && i.from ? { from: i.from } : {}), ...(["editor", WAITS].includes(i.kind) ? { kind: i.kind } : {}), ...(HASH_RE.test(i.before) ? { before: i.before } : {}) }
      : null));
    fill(v.aside, this.heldAside, i => (typeof i?.file === "string" && ID_FILE.test(i.file) ? { file: i.file, at: num(i.at) } : null));
    fill(v.orphans, this.heldOrphans, num);
    fill(v.moves, this.heldMoves, i => (typeof i?.from === "string" && i.from ? { from: i.from, at: num(i.at), ...(i.guess ? { guess: true } : {}) } : null));
    return this.pendingHeld;
  }

  async writePending() {
    if (!this.pendingHeld?.size && !this.heldAside?.size && !this.heldOrphans?.size && !this.heldMoves?.size) {
      await this.fs.unlink(this._gitRel(PENDING)).catch(() => {});
      return;
    }
    await this.writeJson(PENDING, {
      schema: 1, paths: Object.fromEntries(this.pendingHeld || []),
      ...(this.heldAside?.size ? { aside: Object.fromEntries(this.heldAside) } : {}),
      ...(this.heldOrphans?.size ? { orphans: Object.fromEntries(this.heldOrphans) } : {}),
      ...(this.heldMoves?.size ? { moves: Object.fromEntries(this.heldMoves) } : {}),
    }, { flush: true });
  }

  async dropPending(paths) {
    const pending = await this.loadPending();
    let changed = false;
    for (const p of paths) changed = pending.delete(p) || changed;
    if (changed) await this.writePending();
  }

  async settlePending() {
    const pending = await this.loadPending();
    if (this.heldAside.size) {
      const items = [...this.heldAside].map(([p, i]) => ({ path: p, id: i.file }));
      const inHead = await lsTreeNames(this.git, "HEAD", items.map(i => i.path));
      const kept = items.filter(i => inHead.has(i.path)), gone = items.filter(i => !inHead.has(i.path));
      if (kept.length) await this.restoreAside(kept, { pulled: false });
      if (gone.length) await this.restoreAside(gone, { pulled: true });
    }
    await this.landLate();
    if (![...pending.values()].some(i => i.kind !== WAITS)) return;
    const at = this.clock.now(), deadline = at + EDITOR_BUDGET_MS, records = [];
    const late = i => i.kind === "editor" && at - i.at >= TYPING_FILE_MS;
    const session = await this.openEditors("", "", async () => [...pending].filter(([, i]) => i.kind !== WAITS && !late(i)).map(([p]) => p));
    let changed = false;
    try {
      for (const [p, item] of [...pending]) {
        if (item.kind === WAITS) continue;
        try {
          const res = await this.mergeHeld(p, item.base, late(item) ? null : session, at, item.from || p, { deadline, settle: late(item) });
          records.push(...res.records);
          if (res.done) { pending.delete(p); changed = true; }
        } catch (err) { this._log("warn", "sync.access-merge-failed", { path: p, error: errName(err) }); }
      }
    } finally { try { session?.close?.(); } catch {} }
    if (changed) await this.writePending();
    if (records.length) await this.recordEditorConflicts(records, at, { local: true });
    this.showHeld();
  }

  async heldConflicts() {
    if (this.heldConflictIndex) return this.heldConflictIndex;
    const index = new Map(), dir = this._gitRel(HELD_CONFLICTS);
    for (const name of await this.fs.readdir(dir).catch(() => [])) {
      const m = /^([0-9a-f-]{36})\.json$/.exec(name);
      if (!m) continue;
      try {
        const item = JSON.parse(await this.fs.readFile(nodePath.join(dir, name), "utf8"));
        if (typeof item?.path === "string") pushMap(index, item.path, m[1]);
      } catch {}
    }
    return (this.heldConflictIndex = index);
  }

  async keepHeldConflicts(items) {
    const index = await this.heldConflicts(), dir = this._gitRel(HELD_CONFLICTS);
    await this.fs.mkdir(dir, { recursive: true });
    for (const { item, copy } of items) {
      if (copy) await this.fs.writeFile(nodePath.join(dir, `${item.id}.copy`), copy);
      await this.writeJson(`${HELD_CONFLICTS}/${item.id}.json`, item);
      pushMap(index, item.path, item.id);
    }
    this.showHeld();
  }

  async _unlinkIds(dir, ids) {
    for (const id of ids) {
      await this.fs.unlink(nodePath.join(dir, `${id}.json`)).catch(() => {});
      await this.fs.unlink(nodePath.join(dir, `${id}.copy`)).catch(() => {});
    }
  }

  async releaseHeldConflicts(staging, skip) {
    const index = await this.heldConflicts();
    if (!index.size) return [];
    const dir = this._gitRel(HELD_CONFLICTS), out = [];
    let changed = false;
    for (const [p, ids] of [...index]) {
      if (skip.has(p)) continue;
      if (staging.has(p)) {
        const items = [];
        for (const id of ids) {
          try {
            const item = JSON.parse(await this.fs.readFile(nodePath.join(dir, `${id}.json`), "utf8"));
            const copy = item.copyPath ? await this.fs.readFile(nodePath.join(dir, `${id}.copy`)).catch(() => null) : null;
            items.push({ item, copy });
          } catch {}
        }
        try { out.push(...await this.writeConflicts(items)); }
        catch (err) { this._log("warn", "sync.access-conflict-release-failed", { path: p, error: errName(err) }); continue; }
        if (items.length) {
          this._log("info", "sync.conflict", { count: items.length, held: "released", items: items.map(e => ({ path: e.item.path, kind: e.item.kind })) }, { keep: true });
          try { this.hooks.onConflicts?.(items.map(e => e.item)); } catch {}
        }
      }
      await this._unlinkIds(dir, ids);
      index.delete(p);
      changed = true;
    }
    if (changed) this.showHeld();
    return out;
  }

  async dropHeldConflicts(paths) {
    const index = await this.heldConflicts(), dir = this._gitRel(HELD_CONFLICTS);
    for (const p of paths) { await this._unlinkIds(dir, index.get(p) || []); index.delete(p); }
  }

  async _backupKept(p, keptRoot, { useLstat = false, throwOnChange = false } = {}) {
    const file = this.workFile(p), statFn = useLstat ? "lstat" : "stat";
    let before;
    try { before = await this.fs[statFn](file); } catch { return "skip"; }
    if (!before.isFile()) return "skip";
    await copyFileSafe(this.fs, file, nodePath.join(keptRoot, ...p.split("/")));
    const after = await this.fs[statFn](file);
    if (after.mtimeMs !== before.mtimeMs || after.size !== before.size) {
      if (throwOnChange) throw new Error("The file changed while it was being kept aside. Try again.");
      return "changed";
    }
    return "ok";
  }

  async discardHeld(pathArg) {
    const wanted = Array.isArray(pathArg) ? pathArg : [pathArg];
    const result = await this.exclusive(async () => {
      await this.locate();
      if (await this.pausedUntil()) throw new Error("Sync is paused; resume it, then discard the change.");
      const entries = [...new Map(wanted.map(p => this.heldEntry(p)).filter(Boolean).map(e => [e.path, e])).values()];
      if (!entries.length) throw new Error("This change is not held.");
      const restore = [], remove = [];
      for (const e of entries) {
        if (e.action === "move") { restore.push(e.from); remove.push(e.path); }
        else (e.action === "create" ? remove : restore).push(e.path);
      }
      const folder = keptFolder(this.clock.now()), keptRoot = this._gitRel(folder), kept = [];
      const inHead = await lsTreeNames(this.git, "HEAD", restore), back = restore.filter(i => inHead.has(i));
      await this.inFileQueue(async () => {
        for (const item of [...restore, ...remove]) if (await this._backupKept(item, keptRoot, { throwOnChange: true }) === "ok") kept.push(item);
        if (back.length) await this.checkoutHead(back, { queued: true });
        for (const item of remove) await this._removeWorkFile(item);
      });
      if (remove.length) await this.git.chunked(["rm", "--cached", "-q", "--ignore-unmatch"], remove);
      const all = [...restore, ...remove];
      await this.dropPending(all);
      await this.dropHeldConflicts(all);
      for (const e of entries) {
        this.accessHeld.delete(e.path);
        this.accessVerdicts?.delete(e.path);
        this.heldOrphans?.delete(e.path);
        this.heldMoves?.delete(e.path);
      }
      if (this.heldOrphans) await this.writePending();
      this.showHeld();
      const folderStr = kept.length ? `.git/${folder}` : "";
      this._log("info", "sync.access-discarded", {
        count: entries.length, actions: [...new Set(entries.map(e => e.action))],
        kept: kept.length, restored: back.length, removed: remove.length, folder: folderStr,
      }, { keep: true });
      return { path: entries[0].path, action: entries[0].action, count: entries.length, kept: folderStr, restored: back, removed: remove };
    });
    await this.sync("manual");
    return result;
  }

  async keepHeldForPull(paths) {
    const folder = keptFolder(this.clock.now()), keptRoot = this._gitRel(folder);
    const inHead = await lsTreeNames(this.git, "HEAD", paths), kept = [];
    await this.loadPending();
    for (const p of paths) {
      const gone = await this.inFileQueue(async () => {
        if (await this._backupKept(p, keptRoot, { useLstat: true }) !== "ok") return false;
        if (inHead.has(p)) await this.git.run(["checkout", "HEAD", "--", p], { queued: true });
        else await this._removeWorkFile(p, { ignoreMissing: false });
        return true;
      });
      if (!gone) continue;
      for (const e of [...(this.accessHeld?.values() || [])]) if (e.path === p || e.from === p) { this.accessHeld.delete(e.path); this.heldMoves.delete(e.path); }
      this.pendingHeld.delete(p);
      this.heldOrphans.delete(p);
      this.accessVerdicts?.delete(p);
      await this.dropHeldConflicts([p]);
      this.noteAccess({ path: p, kind: "kept", kept: `.git/${folder}` });
      kept.push(p);
    }
    if (kept.length) {
      await this.writePending();
      this.showHeld();
      this._log("info", "sync.access-kept-for-pull", { count: kept.length, paths: kept.slice(0, 20), folder: `.git/${folder}` }, { keep: true });
    }
    return kept;
  }

  async loadAudit() {
    if (this.auditState) return this.auditState;
    const read = await this.readJson(AUDIT);
    if (read.unreadable) await this.keepUnreadable(AUDIT, "audit");
    const v = read.value || {};
    this.auditState = {
      cursor: typeof v.cursor === "string" && HASH_RE.test(v.cursor) ? v.cursor : "",
      crossed: Array.isArray(v.crossed) ? v.crossed.filter(i => i && typeof i.commit === "string" && typeof i.path === "string").slice(0, MAX_CROSSED) : [],
    };
    if (this.auditState.crossed.length && !(this.state.crossed || []).length) this.set({ crossed: this.auditState.crossed.map(i => ({ ...i })) });
    return this.auditState;
  }
  writeAudit() { return this.writeJson(AUDIT, { schema: 1, cursor: this.auditState.cursor, crossed: this.auditState.crossed }); }
  async _auditGuard() { try { return this.hooks.accessAudit ? await this.hooks.accessAudit() : null; } catch { return { pending: true }; } }

  async noteAudit(before) {
    if (!await this._auditGuard()) return;
    const st = await this.loadAudit();
    if (!st.cursor && before) { st.cursor = before; await this.writeAudit(); }
    this.auditDue = true;
    this.auditAfter = this.clock.now() + (Number.isFinite(this.settings.auditDelayMs) ? this.settings.auditDelayMs : AUDIT_DELAY_MS);
  }

  async checkCrossed(before = "") {
    const guard = await this._auditGuard();
    if (!guard) { this.auditDue = false; return; }
    const st = await this.loadAudit();
    if (guard.pending) { this.auditDue = true; if (!st.cursor && before) { st.cursor = before; await this.writeAudit(); } return; }
    const head = await revParseHead(this.git);
    let from = st.cursor || before;
    if (from && from !== before && from !== head && !(await isAncestor(this.git, from, head))) from = before;
    this.auditDue = false;
    if (!(guard.path || (guard.rules && guard.enforce !== false && !guard.off)) || !from || from === head) {
      if (st.cursor !== head) { st.cursor = head; await this.writeAudit(); }
      return;
    }
    const found = await this.auditRange(from, head, guard);
    st.cursor = head;
    if (found.length) {
      const keys = new Set(found.map(i => `${i.commit}\0${i.path}`));
      st.crossed = [...found, ...st.crossed.filter(i => !keys.has(`${i.commit}\0${i.path}`))].slice(0, MAX_CROSSED);
      this.set({ crossed: st.crossed.map(i => ({ ...i })) });
      this._log("info", "sync.access-crossed", {
        count: found.length, commits: [...new Set(found.map(i => i.commit.slice(0, 12)))].slice(0, 20), paths: found.map(i => i.path).slice(0, 20),
      }, { keep: true });
    }
    await this.writeAudit();
  }

  async rulesByCommit(shas, head, guard) {
    const out = new Map();
    if (!guard.path) {
      const val = guard.rules && guard.enforce !== false && !guard.off ? { rules: guard.rules } : null;
      for (const s of shas) out.set(s, val);
      return out;
    }
    const admins = Array.isArray(guard.admins) ? guard.admins : [], members = (await this.hooks.members?.()) || [];
    const authority = authorityOf(typeof guard.authority?.allows === "function" ? guard.authority : admins);
    const raw = await this.git.text(["log", "--full-history", "--format=%H%x00%P%x00%ae%x00%an", head, "--", guard.path], { ok: [0, 128] });
    const adminCands = parseLog(raw, members).filter(c => authority.allows(c));
    const mergeAuth = await mergeCommitsAuthored(this.git, guard.path, adminCands.filter(c => c.parents.length > 1));
    const signers = guard.signers && typeof guard.signers === "object"
      ? guard.signers
      : await loadSigners(this.git, authority, members, { signersPaths: [guard.path.replace(/[^/]+$/, "allowed_signers")] });
    const roots = Array.isArray(signers.roots) ? signers.roots.filter(r => OID_RE.test(String(r))) : [];
    const before = async sha => roots.length > 0 && (await Promise.all(roots.map(r => isAncestor(this.git, sha, r)))).every(Boolean);
    const versions = [];
    for (const c of adminCands) {
      if (c.parents.length > 1 && !mergeAuth.has(c.sha)) continue;
      if (signers.active && !(await before(c.sha)) && !(await verifyCommitSignature(this.git, c.sha, signers, null, null, c))) continue;
      versions.push(c.sha);
    }
    const left = new Set(shas);
    for (const [i, v] of versions.entries()) {
      if (!left.size) break;
      const below = new Set((await this.git.text(["rev-list", "--ancestry-path", `${v}..${head}`], { ok: [0, 128] })).split("\n").filter(Boolean));
      let rules;
      for (const usable of versions.slice(i)) if ((rules = await this.rulesIn(usable, guard.path)) !== undefined) break;
      for (const s of [...left]) if (below.has(s)) { out.set(s, rules || null); left.delete(s); }
    }
    for (const s of left) out.set(s, null);
    return out;
  }

  async rulesIn(sha, p) {
    this.auditRules ||= new Map();
    if (this.auditRules.has(sha)) return this.auditRules.get(sha);
    const privateFolder = (await Promise.resolve().then(() => this.hooks.privateFolder?.()).catch(() => "")) || "";
    const read = await readRules(async () => (await this.blobAt(`${sha}:${p}`))?.toString("utf8") ?? null, text => parseEditRules(text, { privateFolder }));
    if (read.state === "unusable" && read.text === null) throw read.error;
    const val = read.state === "unusable" ? undefined : read.value?.enforce ? { rules: read.value.rules } : null;
    this.auditRules.set(sha, val);
    return val;
  }

  async auditRange(from, head, guard) {
    const admins = Array.isArray(guard.admins) ? guard.admins : [], members = (await this.hooks.members?.()) || [], commits = [];
    const text = await this.git.text(
      ["log", "-z", "--cc", "-M", "--name-status", "--format=%x1e%H%x1f%P%x1f%ae%x1f%an%x1f%ct%x1f", `${from}..${head}`],
      { ok: [0, 128] },
    );
    for (const rec of text.split("\x1e")) {
      const f = rec.split("\x1f");
      if (f.length < 6) continue;
      const [sha, pStr, email, name, time] = f, parents = pStr ? pStr.split(" ").filter(Boolean) : [];
      const files = parseDiffFiles(f.slice(5).join("\x1f").split("\0").map(s => s.replace(/^\n+/, "")).filter(Boolean));
      const login = loginOf(email, name, members, { strict: true });
      if (parents.length > 1 && !(login && admins.includes(login))) {
        const seen = new Set(files.map(x => x.path)), branchChanged = new Set();
        const baseOut = (await this.git.trimmed(["merge-base", "--octopus", ...parents], { ok: [0, 1] })) || "";
        for (const par of parents.slice(1)) {
          const base = baseOut || (await this.git.trimmed(["merge-base", parents[0], par], { ok: [0, 1] })) || "";
          if (base) for (const t of await this.git.fields(["diff", "-z", "--name-only", base, par], { ok: [0, 128] })) branchChanged.add(t);
        }
        const firstToks = (await this.git.text(["diff-tree", "-r", "-z", "-M", "--name-status", parents[0], sha], { ok: [0, 128] })).split("\0").filter(Boolean);
        for (const e of parseDiffFiles(firstToks)) if (!seen.has(e.path) && !branchChanged.has(e.path)) { seen.add(e.path); files.push(e); }
      }
      commits.push({ sha, parents, login, name, at: num(time) * 1000, files });
    }
    const authored = commits.filter(c => !(c.login && admins.includes(c.login)));
    if (!authored.length) return [];
    const ruled = await this.rulesByCommit(authored.map(c => c.sha), head, guard), candidates = [];
    for (const c of authored) {
      const rules = ruled.get(c.sha);
      if (!rules) continue;
      const ctx = (c.context = { rules: rules.rules, enforce: true, protection: null, admins });
      for (const file of c.files) {
        const ends = file.status === "R"
          ? [[file.from, "delete"], [file.path, "create"]]
          : [[file.path, file.status === "A" || file.status === "C" ? "create" : file.status === "D" ? "delete" : "edit"]];
        for (const [p, action] of ends) {
          if (!p || managedPath(p)) continue;
          const ok = c.login ? access.can(ctx, c.login, action, p).ok : !access.restricts(rules.rules, p);
          if (!ok) candidates.push({ commit: c, login: c.login, author: c.login || c.name || "?", at: c.at, path: p, action });
        }
      }
    }
    if (!candidates.length) return [];
    const team = await this.accessContext(), notes = candidates.filter(i => i.action !== "create" && TEXT.test(i.path));
    const specs = notes.flatMap(i => [`${i.commit.sha}^:${i.path}`, ...(i.action === "edit" ? [`${i.commit.sha}:${i.path}`] : [])]);
    const blobs = specs.length ? await this.catBlobs(specs) : new Map(), trees = new Map(), found = [];
    for (const item of candidates) {
      const was = blobs.get(`${item.commit.sha}^:${item.path}`) || null;
      const now = item.action === "edit" ? blobs.get(`${item.commit.sha}:${item.path}`) || null : null;
      let follows = null;
      if (item.action === "edit" && was && now && item.login) {
        const toPairs = c => c.files.filter(x => x.status === "R").map(x => ({ from: x.from, to: x.path }));
        const older = commits.slice(commits.indexOf(item.commit) + 1).filter(c => c.login === item.login).flatMap(toPairs);
        const renames = [...toPairs(item.commit), ...older].filter(pair => {
          try { return access.can(item.commit.context, item.login, "move", pair.from, { to: pair.to }).ok; } catch { return false; }
        });
        if (renames.length) {
          if (!trees.has(item.commit.sha)) {
            const tree = new Set(await this.git.fields(["ls-tree", "-r", "-z", "--name-only", `${item.commit.sha}^`], { ok: [0, 128] }));
            for (const pair of older) if (tree.has(pair.to) && !tree.has(pair.from)) { tree.delete(pair.to); tree.add(pair.from); }
            trees.set(item.commit.sha, tree);
          }
          follows = renameIndex(renames, { tracked: trees.get(item.commit.sha) });
        }
      }
      const v = item.login
        ? this.verdictOf({ path: item.path, action: item.action, before: was, after: now, actor: item.login, context: item.commit.context, follows, team })
        : null;
      if (v?.held === false) continue;
      found.push({ commit: item.commit.sha, author: item.author, path: item.path, action: item.action, at: item.at });
    }
    return found;
  }

  async clearCrossed() {
    this.set({ crossed: [] });
    const st = await this.loadAudit();
    st.crossed = [];
    await this.writeAudit();
    return [];
  }
}

module.exports = {
  AccessPart, SyncStop, SyncWait, WAITS, SPECIAL, HASH_RE,
  EDITOR_TRIES, EDITOR_RETRY_MS, EDITOR_BUDGET_MS, TYPING_LIST_MS, TYPING_FILE_MS,
  BLOB_BATCH_BYTES, chunksOf,
};
