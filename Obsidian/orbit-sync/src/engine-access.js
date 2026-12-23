"use strict";

const nodePath = require("node:path");
const { randomUUID } = require("node:crypto");
const access = require("../../orbit-collab-core/access");
const { boardPageExempt } = require("../../orbit-core/collab/board-page");
const { parseEditRules } = require("../../orbit-core/collab/team-rules");
const { readRules } = require("../../orbit-core/storage/rule-file");
const { plain } = require("../../orbit-core/storage/open-editor");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { managedPath, noteKind, notePolicy, judgeChange, renameIndex } = require("./access-guard");
const { GitRecords } = require("./git-records");
const { isAway } = require("./half-moves");
const { HeldSince } = require("./held-since");
const { CLOSED, PagePolicies, allowRecordMoves, foreignWriter, guardRecordMove } = require("./page-policies");
const { copyPath, mergeFile } = require("./merge");
const { holdsNothingOf } = require("./note-merge");
const { keptFolder, isProtected, topOf } = require("./protection");
const { mergeCommitsAuthored, loadSigners, verifyCommitSignature, authorityOf, parseLog } = require("./trust");
const {
  chunksOf, catBlobs: gitCatBlobs, lsTreeBlobs, lsTreeNames, pathKey, BLOB_BATCH_BYTES,
  parseStatus, ensureWrite, copyFileSafe, isAncestor, isObj, revParseHead, loginOf, OID_RE,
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

const UNREAD_MERGES = "Orbit Sync cannot read yet which changes are still to be merged, so it commits nothing until it can. Your files stay as they are.";
const TEXT = /\.(?:md|canvas)$/i, ID_FILE = /^[0-9a-f-]{36}$/, HASH_RE = /^[0-9a-f]{40,64}$/;
const MERGE_TRIES = 5, RENAME_MS = 3600000, AUDIT_DELAY_MS = 5000;
const PENDING = "orbit-sync/held-merges.json", AUDIT = "orbit-sync/access-audit.json";
const ASIDE = "orbit-sync/held-aside";
const MAX_LISTED = 200, MAX_CROSSED = 50, MAX_NOTES = 20, BLOB_MAX = 2 * 1048576;
const SPECIAL = new Set(["120000", "160000"]);
const nameOf = p => String(p).split("/").pop();
const changedWhileKeeping = () => new Error("The file changed while it was being kept aside. Try again.");
const sameKeptFile = (a, b) => b.isFile() && a.dev === b.dev && a.ino === b.ino && a.mtimeMs === b.mtimeMs && a.size === b.size;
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

function besideFolder(p, content, login, now) {
  const path = copyPath(p, login, now);
  return { content: null, copies: [{ path, content }], conflicts: [{ kind: "moved", copyPath: path }] };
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

  async holdAccess(stage, candidates, tracked, entries, index) {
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
      const reason = pending.has(p) ? "merge" : this.waitsForNote(p) ? "typing" : "";
      if (reason) held.set(p, { path: p, action: actionOf(p), owners: [], reason, mixed: false });
    }
    if (guard?.unknown) this.holdUnjudged(stage, actionOf, held);
    if (guard?.rules) {
      if (this._lastRulesObj !== guard.rules) { this._lastRulesObj = guard.rules; this._rulesRev = (this._rulesRev || 0) + 1; }
      const admins = Array.isArray(guard.admins) ? guard.admins : [], actor = typeof guard.actor === "string" ? guard.actor : "";
      const ctx = { rules: guard.rules, rulesRevision: this._rulesRev, enforce: true, protection: null, admins };
      const policies = await this.pagePolicies(stage, tracked, { admins, wroteAsAdmin: guard.wroteAsAdmin }), refused = this.pathRefusals(stage, actionOf, guard, held, { policies, tracked });
      if (refused.size) {
        await allowRecordMoves(refused, stage, actionOf, { tracked, actor, engine: this });
        const staged = entries.filter(e => e.from && "RC".includes(e.x)).map(e => ({ from: e.from, to: e.path }));
        for (const [p, e] of await this.judgeRefused(refused, { context: ctx, actor, guard, staged, tracked, policies, index })) held.set(p, e);
        await this.pairMoves(held, stage, actionOf, staged);
      }
    }
    await this.rememberMoves(held);
    const skip = new Set(this.emptied.paths());
    for (const e of held.values()) { skip.add(e.path); if (e.from) skip.add(e.from); }
    const out = stage.filter(p => !skip.has(p)), changed = new Set([...skip, ...candidates.keys(), ...entries.flatMap(e => [e.path, e.from])]);
    await this.followCards(tracked);
    await index.take(out.filter(p => this.heldConflicts.count(p)));
    const { files, waits } = await this.heldConflicts.release(new Set(out.filter(p => !index.left.has(p))), changed);
    for (const p of waits) held.set(p, { path: p, action: actionOf(p), owners: [], reason: "merge", mixed: false });
    if (waits.size) this.dirty = true;
    await this.settleAccess(held);
    return [...out.filter(p => !waits.has(p)), ...files];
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

  async pagePolicies(paths, tracked, { admins, wroteAsAdmin = login => admins.includes(login) }) {
    const pages = paths.filter(p => /\.md$/i.test(p) && !managedPath(p) && tracked.has(p));
    if (!pages.length) return new Map();
    this.policies ||= new PagePolicies({ headBlobs: list => this.headBlobs(list), readBlobs: (list, options) => this.catBlobs(list, options) });
    await this.policies.follow({ tracked, wroteAsAdmin, moves: await this.hooks.moves?.(), pages });
    const texts = await this.catBlobs(pages.map(p => `HEAD:${p}`));
    return new Map(pages.map(p => [p, this.policies.of(p, texts.get(`HEAD:${p}`))]));
  }

  refusalsUntilRead(stage, actionOf, guard, held, { tracked, waitingForMoves = new Set() }) {
    const closed = isClosed => new Map(stage.filter(isClosed).map(p => [p, CLOSED])), isRefused = p => this.hooks.pageRefused?.(p, actionOf(p)) === true;
    const refusals = isClosed => this.pathRefusals(stage, actionOf, guard, held, { policies: closed(isClosed), tracked }), known = refusals(isRefused);
    return new Map([...refusals(p => waitingForMoves.has(p) || isRefused(p))].map(([p, e]) => [p, known.has(p) ? e : { ...e, unjudged: true }]));
  }

  get unjudgedPages() { return new Set([...(this.accessHeld?.values() || [])].filter(e => e.unjudged).map(e => e.path)); }

  pathRefusals(stage, actionOf, guard, held = new Map(), { policies = new Map(), tracked = [] } = {}) {
    const admins = Array.isArray(guard.admins) ? guard.admins : [], actor = typeof guard.actor === "string" ? guard.actor : "";
    const ctx = { rules: guard.rules, enforce: true, protection: null, admins }, refused = new Map();
    for (const p of stage) {
      if (held.has(p) && held.get(p).reason !== "typing") continue;
      const action = actionOf(p), writer = foreignWriter(p, actor), doc = policies.get(p) || null;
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
    return guardRecordMove(refused, stage, actionOf, { tracked, actor });
  }

  async refusedMoves(moves, tracked) {
    const rules = (await this.hooks.protection?.())?.rules, guard = await this.hooks.access?.(), froms = [...moves.keys()];
    if (guard?.unknown) return froms;
    const policies = guard?.rules ? await this.pagePolicies(froms, tracked, { admins: Array.isArray(guard.admins) ? guard.admins : [], wroteAsAdmin: guard.wroteAsAdmin }) : new Map();
    const refused = guard?.rules ? this.pathRefusals([...moves].flat(), p => (moves.has(p) ? "delete" : "create"), guard, new Map(), { policies, tracked }) : policies;
    return froms.filter(from => [from, moves.get(from)].some(p => refused.has(p) || isProtected(p, rules)) || (rules?.topLevel && topOf(from) !== topOf(moves.get(from))));
  }

  async keepSpelling(moves, tracked) {
    const waiting = await this.heldPaths(), froms = [...moves.keys()], refused = await this.refusedMoves(moves, tracked).catch(() => froms);
    const isStill = p => ![waiting, this.unsettled, this.halfMoves.places].some(known => known.has(p)) && !this.emptied.concerns(p) && !this.heldConflicts.waits(p) && !this.heldConflicts.count(p);
    return [...refused, ...froms.filter(p => this.isOwnFile(p) || !isStill(p))];
  }

  isOwnFile(p) { return this.isJudged(p) || inStore(p); }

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

  async judgeRefused(refused, { context, actor, guard, staged, tracked, policies, index }) {
    const head = this.lastTips?.head || await revParseHead(this.git), team = await this.accessContext();
    const renames = `${this.renames.turn}:${staged.length ? JSON.stringify(staged) : ""}`, keys = new Map();
    for (const p of refused.keys()) {
      const stamp = await this.fs.lstat(this.workFile(p)).then(s => `${s.mtimeMs}:${s.ctimeMs}:${s.size}`, () => "-");
      keys.set(p, `${head}\0${guard.key || ""}\0${actor}\0${renames}\0${team.key}\0${stamp}`);
    }
    this.accessVerdicts ||= new Map();
    for (const p of [...this.accessVerdicts.keys()]) if (!refused.has(p)) this.accessVerdicts.delete(p);
    const fresh = [...refused.keys()].filter(p => this.accessVerdicts.get(p)?.key !== keys.get(p));
    const readable = fresh.filter(p => refused.get(p).action !== "create" && TEXT.test(p)), allowed = new Set();
    let blobs = new Map(), now = new Map(), unread = false;
    if (readable.length) {
      try {
        now = await index.take(readable.filter(p => refused.get(p).action === "edit"));
        blobs = await this.catBlobs([...readable.map(p => `${head}:${p}`), ...[...now.values()].filter(Boolean).map(e => e.sha)]);
      }
      catch (err) { unread = true; this._log("warn", "sync.access-read-failed", { count: readable.length, error: errName(err) }); }
    }
    const follows = fresh.some(p => refused.get(p).action === "edit")
      ? renameIndex(this.renamePairs(context, actor, staged), { tracked: this.renameTree(tracked) })
      : null;
    for (const p of fresh) {
      if (unread && readable.includes(p)) continue;
      const item = refused.get(p), before = blobs.get(`${head}:${p}`) || null;
      const after = item.action !== "edit" ? null : now.has(p) ? blobs.get(now.get(p)?.sha) || null : before;
      const verdict = this.verdictOf({ path: p, action: item.action, before, after, actor, context, follows, team, doc: policies.get(p) });
      if (verdict.held) this.accessVerdicts.set(p, { key: keys.get(p), verdict }); else allowed.add(p);
    }
    const out = new Map();
    for (const [p, item] of refused) {
      const entry = this.accessVerdicts.get(p);
      if (!allowed.has(p)) out.set(p, { ...item, mixed: entry?.key === keys.get(p) && Boolean(entry.verdict.mixed) });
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
    for (const [to, from] of this.renames.pages()) if (!seen.has(to)) seen.set(to, from);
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
    await this.loadPending();
    const { added, released } = await (this.heldSince ||= new HeldSince()).update(this, held);
    for (const [p, e] of held) if (this.heldOrphans.has(p)) e.orphan = true;
    this.accessHeld = held;
    let orphans = false;
    for (const p of [...this.heldOrphans.keys()]) if (!held.has(p)) { this.heldOrphans.delete(p); orphans = true; }
    if (orphans) await this.writePending();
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
    if (JSON.stringify(listed) !== JSON.stringify(this.state.heldAccess || []) || total !== (this.state.heldTotal || 0)) this.set({ heldAccess: listed, heldTotal: total });
  }

  heldList() {
    return [...(this.accessHeld?.values() || [])]
      .filter(e => e.reason !== "typing")
      .sort((a, b) => a.since - b.since || a.path.localeCompare(b.path)).slice(0, MAX_LISTED)
      .map(e => ({
        path: e.path, action: e.action, owners: [...(e.owners || [])], since: e.since, reason: e.reason,
        ...(e.from ? { from: e.from } : {}), ...(e.mixed ? { mixed: true } : {}),
        ...(e.guess ? { guess: true } : {}), ...(e.orphan ? { orphan: true } : {}),
        ...(this.heldConflicts.count(e.path) ? { conflicts: this.heldConflicts.count(e.path) } : {}),
      }));
  }

  heldEntry(p) { return [...(this.accessHeld?.values() || [])].find(e => e.path === p || e.from === p) || null; }
  noteAccess(n) {
    const rest = (this.state.accessNotes || []).filter(i => i.path !== n.path || i.kind !== n.kind);
    this.set({ accessNotes: [{ ...n, at: this.clock.now() }, ...rest].slice(0, MAX_NOTES) });
  }
  clearAccessNotes() { this.set({ accessNotes: [] }); return []; }

  noteRenames(pairs) {
    if (!Array.isArray(pairs)) return;
    this.renames.note(pairs, this.clock.now());
    void this.saveRenames();
  }
  noteDeletion(path) { this.renames.noteDeletion(path, this.clock.now()); }
  async saveRenames() {
    if (this.gitDir) await this.renames.save(this).catch(err => this._log("warn", "sync.renames-unsaved", { error: errCode(err) }));
  }

  async placeHere(page, known = page) {
    const to = this.renames.placeOf(page);
    return to && pathKey(to) !== pathKey(known) && !isAway(this, to) && !this.emptied.concerns(page) && await this.fs.lstat(this.workFile(to)).then(st => st.isFile(), () => false) && !(await this.ignoredPaths([to])).size ? to : "";
  }

  renamePairs(ctx, actor, staged = []) {
    if (!actor) return [];
    const last = this.renames.last(this.clock.now() - RENAME_MS), pairs = [...staged];
    for (const [to, report] of last) for (let step = 0, at = report; step < 6 && at; step++, at = last.get(at.from)) pairs.push({ from: at.was, to });
    return pairs.filter(p => { try { return access.can(ctx, actor, "move", p.from, { to: p.to }).ok; } catch { return false; } });
  }

  renameTree(tracked) {
    const committed = [...this.renames.last(this.clock.now() - RENAME_MS).values()].filter(({ was, now }) => tracked.has(now) && !tracked.has(was));
    if (!committed.length) return tracked;
    const tree = new Set(tracked);
    for (const { was, now } of committed) { tree.delete(now); tree.add(was); }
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

  async unsentSettings(paths, before) {
    const own = [], bases = new Map();
    for (const p of paths) if (this.held.has(p) && this.isJudged(p) && await this.hooks.keepsLocal?.(p) !== true) own.push(p);
    const was = own.length ? await this.treeEntries(before, own) : null;
    for (const p of own) {
      const counted = await Promise.resolve(this.hooks.countedVersion?.(p)).catch(() => ({ blob: was.get(p)?.sha || "" }));
      if (counted) bases.set(p, counted.blob);
    }
    return bases;
  }

  async stageHeldForPull(before, target, list) {
    const owner = new Map();
    for (const e of this.accessHeld?.values() || []) {
      if (e.reason === "typing") continue;
      owner.set(e.path, e);
      if (e.from) owner.set(e.from, e);
    }
    const changed = new Set(await list()), touched = [...owner.keys()].filter(p => changed.has(p)), unsent = await this.unsentSettings([...changed].filter(p => !owner.has(p)), before);
    if (!touched.length && !unsent.size) return null;
    const respelt = new Map(), keys = new Map(touched.map(p => [pathKey(p), p]));
    for (const p of changed) { const own = keys.get(pathKey(p)); if (own && own !== p && await this.sameFile(own, p)) respelt.set(own, p); }
    const [status, theirs, bases, pending] = await Promise.all([
      this.statusOf(touched), this.treeEntries(target, [...touched, ...respelt.values()]), this.treeEntries(before, touched), this.loadPending(),
    ]);
    const prep = { paths: [], base: new Map(), from: new Map(), added: [], orphans: [], respelt: [] }, at = this.clock.now();
    const merge = (p, base, from = "") => {
      prep.paths.push(p);
      prep.base.set(p, base);
      if (from) prep.from.set(p, from);
      if (!pending.has(p)) { pending.set(p, { base, at, ...(from ? { from } : {}) }); prep.added.push(p); }
    };
    for (const p of touched) {
      const now = theirs.has(p) ? p : respelt.get(p) || p, e = owner.get(p), st = status.get(p), pulled = theirs.get(now), was = bases.get(p);
      if (!st || (pulled && SPECIAL.has(pulled.mode))) continue;
      if (st.x === "D" || st.y === "D") {
        if (e.action === "move" && !e.guess && e.from === p && pulled && was) {
          if (changed.has(e.path) || pending.has(e.path)) {
            this._log("info", "sync.access-move-source-back", { path: p, to: e.path }, { keep: true });
            continue;
          }
          merge(e.path, was.sha, now);
        } else if ((e.action === "delete" || e.guess) && pulled) this.noteAccess({ path: p, kind: "restored" });
        continue;
      }
      if (!pulled) { if (was && !e.unjudged) prep.orphans.push(p); continue; }
      merge(now, pending.has(p) ? pending.get(p).base : was?.sha || "");
      if (now !== p) prep.respelt.push({ from: p, to: now, waits: pending.get(p) });
    }
    for (const [p, base] of unsent) merge(p, pending.has(p) ? pending.get(p).base : base);
    if (!prep.paths.length && !prep.orphans.length) return null;
    for (const p of prep.orphans) this.heldOrphans.set(p, at);
    for (const { from, to } of prep.respelt) { pending.delete(from); await this.heldConflicts.follow(from, to); }
    if (prep.added.length || prep.orphans.length) await this.writePending();
    return prep;
  }

  async unstageHeld(prep) {
    if (!prep) return;
    for (const p of prep.orphans) this.heldOrphans.delete(p);
    for (const p of prep.added) this.pendingHeld.delete(p);
    for (const { from, to, waits } of prep.respelt) { if (waits) this.pendingHeld.set(from, waits); await this.heldConflicts.follow(to, from); }
    await this.writePending();
  }

  async settleHeld(prep) {
    if (!prep) return;
    const at = this.clock.now();
    for (const p of prep.paths) await this.finishMerge(p, prep.base.get(p) || "", at, prep.from.get(p) || p);
  }

  async finishMerge(p, base, at, page) {
    try {
      const { path, conflicts } = await this.mergeHeld(p, base, at, page);
      await this.dropPending([path]);
      this._log("info", "sync.access-merged", { path, conflicts, ...(page === path ? {} : { from: page }) }, { keep: true });
    } catch (err) { this._log("warn", "sync.access-merge-failed", { path: p, error: errName(err) }); }
  }

  async teamVersion(p) {
    const { blob, commit } = (this.isJudged(p) && await this.hooks.countedVersion?.(p)) || { blob: `HEAD:${p}`, commit: "HEAD" };
    return { theirs: blob ? await this.blobAt(blob) : null, commit };
  }

  async mergeHeld(noted, baseSha, at, page = noted) {
    const { theirs, commit } = await this.teamVersion(page), base = baseSha ? await this.blobAt(baseSha) : null, now = new Date(at);
    let p = noted;
    if (theirs === null) return { path: p, conflicts: 0 };
    for (let i = 0, kept = "[]"; i < MERGE_TRIES; i++) {
      const { conflicts, done, to } = await this.inFileQueue(async () => {
        const to = await this.placeHere(page, p);
        if (to) return { to };
        let ours = null;
        try { ours = await this.fs.readFile(this.workFile(p)); } catch (err) { if (!["ENOENT", "ENOTDIR", "EISDIR"].includes(err?.code)) throw err; if (err.code !== "EISDIR" || base?.equals(theirs)) return { conflicts: [], done: true }; }
        let res = ours ? mergeFile({ path: p, base, ours, theirs, now }) : besideFolder(p, theirs, await this.lastAuthor(page, commit), now);
        if (!ours) this.dirty = true;
        else if (res.copies.length) res = mergeFile({ path: p, base, ours, theirs, theirsLogin: await this.lastAuthor(page, commit), now });
        if (JSON.stringify(res.conflicts) !== kept) return { conflicts: res.conflicts, done: false };
        for (const c of res.copies) await ensureWrite(this.fs, this.workFile(c.path), c.content);
        return { conflicts: res.conflicts, done: res.content === null || res.content.equals(ours) || await this.replaceText(p, ours, res.content) };
      });
      if (to) { await this.followPages(); p = to; continue; }
      if (done) return { path: p, conflicts: conflicts.length };
      const theirsLogin = conflicts.length ? await this.authorAt(page, commit) : "";
      await this.heldConflicts.keep(conflicts.map(conflict => ({ path: p, conflict, theirs, theirsLogin })), at);
      kept = JSON.stringify(conflicts);
    }
    throw new Error("The file changed each time it was merged.");
  }

  async mergeOverwritten(paths, before) {
    const bases = await this.treeEntries(before, paths), pending = await this.loadPending(), at = this.clock.now(), lost = [];
    for (const p of paths) {
      const [disk, ...texts] = await Promise.all([this.fs.readFile(this.workFile(p)).catch(() => null), this.blobAt(`${before}:${p}`), this.blobAt(`HEAD:${p}`)]);
      if (disk && !pending.has(p) && texts.every(Boolean) && holdsNothingOf(...[disk, ...texts].map(text => plain(text.toString("utf8"))))) lost.push(p);
    }
    for (const p of lost) pending.set(p, { base: bases.get(p)?.sha || "", at });
    if (lost.length) await this.writePending();
    for (const p of lost) await this.finishMerge(p, pending.get(p).base, at, p);
    return lost.length > 0;
  }

  waitsForNote(p) { return this.unsavedNotes.has(p) || this.heldConflicts.waits(p) || Boolean(this.hooks.notes?.isHalfWritten?.(p)); }

  async authorAt(p, commit) { return (await this.authorsFor(commit, [p], (await this.hooks.members?.()) || [])).get(p) || ""; }
  async lastAuthor(p, commit = "HEAD") { return this.authorAt(p, commit).catch(() => ""); }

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
        await this.heldConflicts.add(list);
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

  get records() {
    return new GitRecords({ fs: this.fs, at: rel => this._gitRel(rel), now: () => this.clock.now(), log: (...args) => this._log(...args) });
  }
  readJson(rel, parse) { return this.records.read(rel, parse); }
  openJson(rel, parse) { return this.records.open(rel, parse); }
  writeJson(rel, val) { return this.records.write(rel, val); }
  removeJson(rel) { return this.records.remove(rel); }

  async openAccessRecord(rel, kind) {
    const { value, aside } = await this.openJson(rel, v => (isObj(v) ? v : null));
    if (aside) this.set({ accessError: { kind, at: this.clock.now(), file: `.git/${rel}` } });
    return value || {};
  }

  async refreshPending() { if (this.pendingUnsaved) await this.writePending(); else this.pendingHeld = null; }

  async loadPending() {
    if (this.pendingHeld) return this.pendingHeld;
    const v = await this.openAccessRecord(PENDING, "pending").catch(err => { throw new SyncWait(UNREAD_MERGES, `${this._gitRel(PENDING)} (${errCode(err)})`); });
    this.pendingHeld = new Map();
    this.heldAside = new Map();
    this.heldOrphans = new Map();
    this.heldMoves = new Map();
    const fill = (src, dest, parse) => { for (const [k, i] of Object.entries(src || {})) { const val = parse(i); if (val !== null) dest.set(k, val); } };
    fill(v.paths, this.pendingHeld, i => (typeof i?.base === "string"
      ? { base: i.base, at: num(i.at), ...(typeof i.from === "string" && i.from ? { from: i.from } : {}), ...(i.kind === "editor" ? { kind: i.kind } : {}) }
      : null));
    fill(v.aside, this.heldAside, i => (typeof i?.file === "string" && ID_FILE.test(i.file) ? { file: i.file, at: num(i.at) } : null));
    fill(v.orphans, this.heldOrphans, num);
    fill(v.moves, this.heldMoves, i => (typeof i?.from === "string" && i.from ? { from: i.from, at: num(i.at), ...(i.guess ? { guess: true } : {}) } : null));
    return this.pendingHeld;
  }

  async writePending() {
    this.pendingUnsaved = true;
    await this.savePending();
    this.pendingUnsaved = false;
  }

  async savePending() {
    if (!this.pendingHeld?.size && !this.heldAside?.size && !this.heldOrphans?.size && !this.heldMoves?.size) {
      await this.removeJson(PENDING).catch(() => {});
      return;
    }
    await this.writeJson(PENDING, {
      schema: 1, paths: Object.fromEntries(this.pendingHeld || []),
      ...(this.heldAside?.size ? { aside: Object.fromEntries(this.heldAside) } : {}),
      ...(this.heldOrphans?.size ? { orphans: Object.fromEntries(this.heldOrphans) } : {}),
      ...(this.heldMoves?.size ? { moves: Object.fromEntries(this.heldMoves) } : {}),
    });
  }

  async followPages() {
    const pending = await this.loadPending(), moved = [];
    for (const [p, { from: page = p, ...item }] of pending) {
      const to = await this.placeHere(page, p);
      if (to) moved.push({ p, to, item: to === page ? item : { ...item, from: page } });
    }
    for (const { p } of moved) pending.delete(p);
    for (const { to, item } of moved) pending.set(to, item);
    await this.writePending();
    const index = moved.length ? await this.heldConflicts.load() : new Map(), records = moved.map(({ p }) => [...(index.get(p) || [])]);
    for (const [i, { p, to }] of moved.entries()) await this.heldConflicts.follow(p, to, records[i]);
  }

  async followCards(tracked) {
    for (const p of [...(await this.heldConflicts.load()).keys()].filter(name => !tracked.has(name))) {
      const to = this.renames.nextOf(p);
      if (to && (pathKey(to) === pathKey(p) || !await this.lexists(p))) await this.heldConflicts.follow(p, to);
    }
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
    if (!pending.size) return;
    const at = this.clock.now();
    for (const [p, item] of [...pending]) await this.finishMerge(p, item.base, at, item.from || p);
    this.showHeld();
  }

  async _backupKept(p, keptRoot) {
    const file = this.workFile(p), copy = nodePath.join(keptRoot, ...p.split("/"));
    let before;
    try { before = await this.fs.lstat(file); } catch (err) { if (err?.code === "ENOENT") return null; throw err; }
    if (!before.isFile()) return;
    await copyFileSafe(this.fs, file, copy);
    if (sameKeptFile(before, await this.fs.lstat(file))) return { before, copy };
  }

  async replaceKept(p, kept, entry) {
    if (entry && SPECIAL.has(entry.mode)) return false;
    const next = entry ? (await this.git.run(["cat-file", "--filters", `--path=${p}`, entry.sha])).stdout : null;
    const was = kept ? await this.fs.readFile(kept.copy) : null;
    if (kept && !sameKeptFile(kept.before, await this.fs.lstat(this.workFile(p)))) return false;
    if (!await this.replaceText(p, was, next, { kept: kept?.copy, mode: entry?.mode })) return false;
    return Boolean(entry) || !await this.lexists(p);
  }

  async discardHeld(pathArg) {
    const wanted = Array.isArray(pathArg) ? pathArg : [pathArg];
    const result = await this.exclusive(async () => {
      await this.locate();
      await this.assertGoing("Sync is paused; resume it, then discard the change.");
      const entries = [...new Map(wanted.map(p => this.heldEntry(p)).filter(Boolean).map(e => [e.path, e])).values()];
      if (!entries.length) throw new Error("This change is not held.");
      const back = [], remove = [], absent = new Set();
      for (const e of entries) {
        if (e.action === "delete" || e.action === "move") absent.add(e.from || e.path);
        if (e.action === "move") { back.push(e.from); remove.push(e.path); }
        else (e.action === "create" ? remove : back).push(e.path);
      }
      const folder = keptFolder(this.clock.now()), keptRoot = this._gitRel(folder), kept = new Map();
      const all = [...back, ...remove], head = await this.treeEntries("HEAD", all);
      if (back.some(p => !head.has(p)) || remove.some(p => head.has(p))) throw changedWhileKeeping();
      await this.inFileQueue(async () => {
        for (const p of all) {
          const copy = await this._backupKept(p, keptRoot);
          if (copy === undefined || (copy === null) !== absent.has(p)) throw changedWhileKeeping();
          if (copy) kept.set(p, copy);
        }
        for (const p of all) if (!await this.replaceKept(p, kept.get(p), head.get(p))) throw changedWhileKeeping();
      });
      await this.git.chunked(["reset", "-q"], all);
      await this.dropPending(all);
      await this.heldConflicts.drop(all);
      for (const e of entries) {
        this.accessHeld.delete(e.path);
        this.accessVerdicts?.delete(e.path);
        this.heldOrphans?.delete(e.path);
        this.heldMoves?.delete(e.path);
      }
      await this.heldSince?.update(this, this.accessHeld);
      if (this.heldOrphans) await this.writePending();
      this.showHeld();
      const folderStr = kept.size ? `.git/${folder}` : "";
      this._log("info", "sync.access-discarded", {
        count: entries.length, actions: [...new Set(entries.map(e => e.action))],
        kept: kept.size, restored: back.length, removed: remove.length, folder: folderStr,
      }, { keep: true });
      return { path: entries[0].path, action: entries[0].action, count: entries.length, kept: folderStr, restored: back, removed: remove };
    });
    await this.sync("manual");
    return result;
  }

  async keepHeldForPull(paths) {
    const folder = keptFolder(this.clock.now()), keptRoot = this._gitRel(folder);
    const head = await this.treeEntries("HEAD", paths), kept = [];
    await this.loadPending();
    for (const p of paths) {
      const gone = await this.inFileQueue(async () => {
        const copy = await this._backupKept(p, keptRoot);
        return copy && this.replaceKept(p, copy, head.get(p));
      });
      if (!gone) continue;
      for (const e of [...(this.accessHeld?.values() || [])]) if (e.path === p || e.from === p) { this.accessHeld.delete(e.path); this.heldMoves.delete(e.path); }
      this.pendingHeld.delete(p);
      this.heldOrphans.delete(p);
      this.accessVerdicts?.delete(p);
      await this.heldConflicts.drop([p]);
      this.noteAccess({ path: p, kind: "kept", kept: `.git/${folder}` });
      kept.push(p);
    }
    if (kept.length) {
      await this.heldSince?.update(this, this.accessHeld);
      await this.writePending();
      this.showHeld();
      this._log("info", "sync.access-kept-for-pull", { count: kept.length, paths: kept.slice(0, 20), folder: `.git/${folder}` }, { keep: true });
    }
    return kept;
  }

  async loadAudit() {
    if (this.auditState) return this.auditState;
    const v = await this.openAccessRecord(AUDIT, "audit");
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
  AccessPart, SyncStop, SyncWait, SPECIAL, HASH_RE,
  BLOB_BATCH_BYTES, chunksOf,
};
