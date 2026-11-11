"use strict";

// Commit-time edit rules (Orbit Collab 0.1.0-dev.6), the engine's part. The methods run as methods of the engine
// (engine.js mixes this class in, as it does ProtectPart), so `this` is the SyncEngine. orbit-collab-core/access.js
// answers whether a member may change a path; access-guard.js holds the pure rules for what is never judged and which
// changes are exempt. hooks.access() gives the rules for this device's commit, or null on a maintainer's device, while
// `enforce` is off and without a usable rules file: then nothing here holds anything.
//
// - Hold in place. A change the rules refuse is left out of the commit and nothing else happens to it: the file stays
//   exactly as the member wrote it (modified, untracked or deleted in the working tree), never moved to kept/ and never
//   restored, because the note may be open in an editor. status().heldAccess lists it. Every cycle that looks at the
//   files judges it again, so a grant, `enforce` turned off or an unusable rules file publishes it without any action.
// - Both ends of a move. A held end holds the other end too (paired by a rename this device saw, else by content, else
//   by file name), so a move into a folder the member may not change never publishes the deletion of the source, and
//   a move out of one never publishes a second copy.
// - Pulls keep working. A pull that changes a held file never touches the member's file: the pulled version goes into
//   the index first (Git's two-way merge then keeps that entry and leaves the working file alone), and after the
//   fast-forward the member's text, the version it was based on and the pulled version merge by the rules of any merge
//   (merge.js), written through the editor when the note is open. Where both changed the same words, the member's text
//   stays and a conflict record keeps the other version. The base of an unfinished merge is kept in
//   .git/orbit-sync/held-merges.json, so a merge that a save raced or a quit cut short finishes before the next commit,
//   and its path is never committed meanwhile (publishing it unmerged would undo the pulled change).
// - Two ways out, both a person's choice: 申请编辑 (Identity's request to the owner) and 放弃我的修改 (discardHeld: the
//   member's version goes to .git/orbit-sync/kept/<time>/ first, then the team's version comes back).
// - Older builds. On a maintainer's device each pull's own commits are judged (never the history) and those that
//   crossed the rules are listed in status().crossed for the maintainers to decide on; nothing is ever reverted.
const nodePath = require("node:path");
const access = require("../../orbit-collab-core/access");
const { managedPath, notePolicy, judgeChange, renameIndex } = require("./access-guard");
const { mergeFile } = require("./merge");
const { keptFolder } = require("./protection");
const { loginOf } = require("./login");

// The notes and canvases whose text the guard reads; other files are judged by their path alone.
const TEXT = /\.(?:md|canvas)$/i;
// Renames this device saw are remembered for an hour (the link updates that follow one arrive within seconds), at most
// RENAME_MAX of them.
const RENAME_MS = 3600000, RENAME_MAX = 5000;
const PENDING = "orbit-sync/held-merges.json";
const MAX_LISTED = 200, MAX_CROSSED = 50;
// Symbolic links and submodules never take part in a merge of held files.
const SPECIAL = new Set(["120000", "160000"]);
const nameOf = path => String(path).split("/").pop();

class AccessPart {
  // ---- The commit ----

  // Applies the rules to this commit's paths (after the protected paths, the team settings and the mass-deletion guard,
  // which keep their own rules and come first) and returns the paths to stage. `entries` is the parsed status (staged
  // renames name their source). Costs no Git process while the path rules refuse nothing.
  async holdAccess(stage, candidates, tracked, entries = []) {
    const pending = await this.loadPending();
    let guard = null;
    try { guard = this.hooks.access ? await this.hooks.access() : null; } catch { guard = null; }
    const actionOf = path => {
      const item = candidates.get(path);
      if (item && (item.y === "D" || (item.x === "D" && item.y === " "))) return "delete";
      return tracked.has(path) ? "edit" : "create";
    };
    const held = new Map();
    // A file whose merge with a pull has not finished is never committed, whatever the rules say: its text is still
    // based on the version before the pull, and committing it would undo the pulled change. It waits for the merge.
    for (const path of stage) if (pending.has(path)) held.set(path, { path, action: actionOf(path), owners: [], reason: "merge", mixed: false });
    if (!guard?.rules) { this.settleAccess(held); return stage.filter(path => !held.has(path)); }
    const admins = Array.isArray(guard.admins) ? guard.admins : [], actor = typeof guard.actor === "string" ? guard.actor : "";
    const context = { rules: guard.rules, enforce: true, protection: null, admins };
    // The path rules alone, pure. Without a known account (the first seconds after startup, or a device with none)
    // every change where the rules keep some members out waits: holding it a moment is harmless, publishing it is not.
    const refused = new Map();
    for (const path of stage) {
      if (held.has(path) || managedPath(path)) continue;
      const action = actionOf(path);
      if (actor) {
        const verdict = access.can(context, actor, action, path);
        if (!verdict.ok) refused.set(path, { path, action, owners: verdict.owners, reason: "rules" });
      } else if (access.restricts(guard.rules, path)) {
        const owners = access.effective(guard.rules, path).owners;
        refused.set(path, { path, action, owners: owners.length ? owners : [...admins], reason: "account" });
      }
    }
    if (!refused.size) { this.settleAccess(held); return stage.filter(path => !held.has(path)); }
    // Renames staged by hand (git mv) count like the ones Obsidian reported (noteRenames).
    const staged = entries.filter(entry => entry.from && "RC".includes(entry.x)).map(entry => ({ from: entry.from, to: entry.path }));
    for (const [path, entry] of await this.judgeRefused(refused, { context, actor, guard, staged })) held.set(path, entry);
    await this.pairMoves(held, stage, actionOf, staged);
    const skip = new Set();
    for (const entry of held.values()) { skip.add(entry.path); if (entry.from) skip.add(entry.from); }
    this.settleAccess(held);
    return stage.filter(path => !skip.has(path));
  }
  // The second look at what the path rules refused: the committed note's own policy (a document can add people), and
  // for an edit of a note or canvas the exempt kinds of access-guard.js. HEAD's blobs come in one `git cat-file --batch`;
  // a verdict is reused while HEAD, the rules, the account, the renames and the file's time and size stay the same, so
  // a held change costs nothing more in the cycles after the first. Returns the held entries.
  async judgeRefused(refused, { context, actor, guard, staged }) {
    const head = this.lastTips?.head || (await this.git.trimmed(["rev-parse", "HEAD"]));
    const renames = `${this.renameVersion || 0}:${staged.length ? JSON.stringify(staged) : ""}`;
    const keys = new Map();
    for (const path of refused.keys()) {
      let stamp = "-";
      try { const stat = await this.fs.lstat(this.workFile(path)); stamp = `${stat.mtimeMs}:${stat.size}`; } catch { /* Deleted. */ }
      keys.set(path, `${head}\0${guard.key || ""}\0${actor}\0${renames}\0${stamp}`);
    }
    this.accessVerdicts ||= new Map();
    for (const path of [...this.accessVerdicts.keys()]) if (!refused.has(path)) this.accessVerdicts.delete(path);
    const fresh = [...refused.keys()].filter(path => this.accessVerdicts.get(path)?.key !== keys.get(path));
    const readable = fresh.filter(path => refused.get(path).action !== "create" && TEXT.test(path));
    const blobs = readable.length ? await this.catBlobs(readable.map(path => `${head}:${path}`)) : new Map();
    const follows = renameIndex(fresh.some(path => refused.get(path).action === "edit") ? this.renamePairs(context, actor, staged) : []);
    for (const path of fresh) {
      const item = refused.get(path), before = blobs.get(`${head}:${path}`) || null;
      let verdict = { held: true, mixed: false };
      // The note's own owner and editors, from the committed version: a member who adds themselves in their own copy
      // grants themselves nothing. Asked only after the folder refused, so a note's policy never refuses more here.
      const doc = before && actor && /\.md$/i.test(path) ? notePolicy(before) : null;
      if (doc && access.can(context, actor, item.action, path, { doc }).ok) verdict = { held: false };
      else if (item.action === "edit" && before) {
        let after = null;
        try { after = await this.fs.readFile(this.workFile(path)); } catch { after = null; }
        const judged = after ? judgeChange({ before, after, actor, follows }) : { exempt: false, mixed: false };
        verdict = judged.exempt ? { held: false } : { held: true, mixed: judged.mixed };
      }
      this.accessVerdicts.set(path, { key: keys.get(path), verdict });
    }
    const out = new Map();
    for (const [path, item] of refused) {
      const verdict = this.accessVerdicts.get(path)?.verdict;
      if (verdict?.held !== false) out.set(path, { ...item, mixed: Boolean(verdict?.mixed) });
    }
    return out;
  }
  // A move is held as a whole: a held end holds its other end, and the two become one entry { action: "move", path: <new>,
  // from: <old> }. Ends pair by a rename this device saw, else by content (the new file's blob against HEAD's blob of the
  // deleted one), else by file name; pairing one too many only holds one more change, never loses one.
  async pairMoves(held, stage, actionOf, staged) {
    const creates = [], deletes = [];
    for (const path of stage) {
      if (managedPath(path)) continue;
      const action = actionOf(path);
      if (action === "create") creates.push(path); else if (action === "delete") deletes.push(path);
    }
    if (!creates.length || !deletes.length || ![...creates, ...deletes].some(path => held.has(path))) return;
    const seen = new Map(staged.map(pair => [pair.to, pair.from]));
    for (const [to, item] of this.renames || []) if (!seen.has(to)) seen.set(to, item.from);
    const pairs = [], used = new Set(), take = (from, to) => { pairs.push([from, to]); used.add(from); used.add(to); };
    for (const to of creates) { const from = seen.get(to); if (from && deletes.includes(from) && !used.has(from)) take(from, to); }
    const restCreates = creates.filter(path => !used.has(path)), restDeletes = deletes.filter(path => !used.has(path));
    if (restCreates.length && restDeletes.length && [...restCreates, ...restDeletes].some(path => held.has(path))) {
      const hashes = await this.hashFiles(restCreates), blobs = await this.headBlobs(restDeletes);
      for (const to of restCreates) { const from = restDeletes.find(path => !used.has(path) && blobs.get(path) && blobs.get(path) === hashes.get(to)); if (from) take(from, to); }
      for (const to of restCreates) { if (used.has(to)) continue; const from = restDeletes.find(path => !used.has(path) && nameOf(path) === nameOf(to)); if (from) take(from, to); }
    }
    for (const [from, to] of pairs) {
      const a = held.get(from), b = held.get(to);
      if (!a && !b) continue;
      held.delete(from);
      // `ruled`: the end the rules refused (the new one when both were), which 申请编辑 asks about.
      held.set(to, { path: to, from, ruled: b ? to : from, action: "move", owners: [...new Set([...(a?.owners || []), ...(b?.owners || [])])],
        reason: [a?.reason, b?.reason].includes("account") ? "account" : [a?.reason, b?.reason].includes("merge") ? "merge" : "rules", mixed: false });
    }
  }
  // The new set of held changes: keeps each entry's `since`, updates the status only when the set changed, reports
  // what was newly held (one notice per batch) and what went out or was undone since.
  settleAccess(held) {
    const before = this.accessHeld || new Map(), now = this.clock.now();
    for (const [path, entry] of held) { const old = before.get(path); entry.since = old && old.action === entry.action ? old.since : now; }
    this.accessHeld = held;
    const added = [...held.keys()].filter(path => !before.has(path)), released = [...before.keys()].filter(path => !held.has(path));
    const listed = JSON.stringify(this.heldList());
    if (listed !== JSON.stringify(this.state.heldAccess || [])) this.set({ heldAccess: this.heldList() });
    try {
      if (added.length) this.log?.info?.("sync.access-held", { count: held.size, added: added.length, actions: [...new Set(added.map(path => held.get(path).action))], reasons: [...new Set(added.map(path => held.get(path).reason))], paths: added.slice(0, 20) }, { keep: true });
      if (released.length) this.log?.info?.("sync.access-released", { count: released.length, paths: released.slice(0, 20) }, { keep: true });
    } catch { /* Diagnostics only. */ }
    const fresh = added.filter(path => held.get(path).reason === "rules");
    if (fresh.length) { try { this.hooks.onAccessHeld?.({ count: held.size, added: fresh.length, paths: fresh.slice(0, 5) }); } catch { /* The status keeps the list. */ } }
  }
  heldList() {
    return [...(this.accessHeld?.values() || [])].sort((a, b) => a.since - b.since || a.path.localeCompare(b.path)).slice(0, MAX_LISTED)
      .map(entry => ({ path: entry.path, action: entry.action, owners: [...(entry.owners || [])], since: entry.since, reason: entry.reason,
        ...(entry.from ? { from: entry.from } : {}), ...(entry.mixed ? { mixed: true } : {}) }));
  }
  heldEntry(path) { return [...(this.accessHeld?.values() || [])].find(entry => entry.path === path || entry.from === path) || null; }

  // ---- Renames ----

  // Renames Obsidian reported on this device ([[from, to]] vault paths of files; the plugin lists a renamed folder's
  // files): a link that changes from one name to the other in a note the member may not edit is the link update
  // Obsidian made, and goes out with the rename.
  noteRenames(pairs) {
    if (!Array.isArray(pairs) || !pairs.length) return;
    this.renames ||= new Map();
    const at = this.clock.now();
    for (const pair of pairs) {
      const [from, to] = Array.isArray(pair) ? pair : [pair?.from, pair?.to];
      if (typeof from !== "string" || typeof to !== "string" || !from || !to || from === to) continue;
      this.renames.delete(to); this.renames.set(to, { from, at });
    }
    while (this.renames.size > RENAME_MAX) this.renames.delete(this.renames.keys().next().value);
    this.renameVersion = (this.renameVersion || 0) + 1;
  }
  // The renames whose link updates are exempt: seen in the last hour (a chain A → B → C also as A → C, since a note may
  // still name A) or staged in this commit, and only those the member may make at both ends. A rename the rules refuse
  // is held itself, and the links that follow it stay held with it.
  renamePairs(context, actor, staged = []) {
    if (!actor) return [];
    const now = this.clock.now(), pairs = [...staged];
    for (const [to, item] of [...(this.renames || [])]) {
      if (now - item.at > RENAME_MS) { this.renames.delete(to); continue; }
      let from = item.from;
      for (let step = 0; step < 6 && from; step++) { pairs.push({ from, to }); from = this.renames.get(from)?.from; }
    }
    return pairs.filter(pair => { try { return access.can(context, actor, "move", pair.from, { to: pair.to }).ok; } catch { return false; } });
  }

  // ---- Git reads ----

  // Blobs by revision spec ("<commit>:<path>") in one `git cat-file --batch`: Map spec → Buffer; missing ones are left
  // out. A spec with a line break cannot travel on the batch's input and is read on its own.
  async catBlobs(specs) {
    const out = new Map(), list = [...new Set(specs)].filter(spec => !/[\r\n]/.test(spec));
    for (const spec of specs) if (/[\r\n]/.test(spec)) { const blob = await this.blobAt(spec); if (blob !== null) out.set(spec, blob); }
    if (!list.length) return out;
    const { stdout } = await this.git.run(["cat-file", "--batch"], { input: Buffer.from(list.map(spec => `${spec}\n`).join(""), "utf8") });
    let at = 0;
    for (const spec of list) {
      const end = stdout.indexOf(10, at);
      if (end < 0) break;
      const match = /^[0-9a-f]+ (\w+) (\d+)$/.exec(stdout.subarray(at, end).toString("utf8"));
      at = end + 1;
      if (!match) continue; // "<spec> missing"
      const size = Number(match[2]);
      if (match[1] === "blob") out.set(spec, Buffer.from(stdout.subarray(at, at + size)));
      at += size + 1;
    }
    return out;
  }
  // A tree's entries for some paths: Map path → { mode, sha }.
  async treeEntries(tree, paths) {
    const out = new Map();
    for (let index = 0; index < paths.length; index += 200) {
      const text = await this.git.text(["ls-tree", "-z", tree, "--", ...paths.slice(index, index + 200)], { ok: [0, 128] });
      for (const entry of text.split("\0")) { const match = /^(\d+) blob ([0-9a-f]+)\t([\s\S]+)$/.exec(entry); if (match) out.set(match[3], { mode: match[1], sha: match[2] }); }
    }
    return out;
  }

  // ---- A pull that changes a held file ----

  // Before the fast-forward: each held file that the pull changes and that still differs from HEAD gets the pulled
  // version in the index. Git's two-way merge then keeps that entry and never writes the file (the index already holds
  // the target's version), so the member's text is not touched; a file the pull deletes is left to the existing rule
  // for held files (setAside keeps it as a conflict copy). The base each merge starts from is saved first. `list()` gives
  // the paths the fast-forward changes (asked once per pull). Returns { paths, base } or null.
  async stageHeldForPull(before, target, list) {
    if (!this.accessHeld?.size) return null;
    const mine = new Set();
    for (const entry of this.accessHeld.values()) { mine.add(entry.path); if (entry.from) mine.add(entry.from); }
    const changed = new Set(await list()), touched = [...mine].filter(path => changed.has(path));
    if (!touched.length) return null;
    // A held file that is clean again (the member undid the change) takes the pulled version as usual, and a held
    // deletion lets the pull bring the file back.
    const dirty = new Set(), fields = (await this.git.text(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...touched])).split("\0");
    for (let index = 0; index < fields.length; index++) {
      const field = fields[index];
      if (field.length < 4) continue;
      if ("RC".includes(field[0]) || "RC".includes(field[1])) index++;
      if (field[0] !== "D" && field[1] !== "D") dirty.add(field.slice(3));
    }
    const candidates = touched.filter(path => dirty.has(path));
    if (!candidates.length) return null;
    const theirs = await this.treeEntries(target, candidates), bases = await this.treeEntries(before, candidates), pending = await this.loadPending();
    const paths = candidates.filter(path => theirs.has(path) && !SPECIAL.has(theirs.get(path).mode));
    if (!paths.length) return null;
    // An unfinished earlier merge keeps its own base: the file is still based on that version.
    const prep = { paths, base: new Map(paths.map(path => [path, pending.has(path) ? pending.get(path).base : bases.get(path)?.sha || ""])), added: [] };
    for (const path of paths) if (!pending.has(path)) { pending.set(path, { base: prep.base.get(path), at: this.clock.now() }); prep.added.push(path); }
    await this.writePending();
    await this.git.run(["update-index", "-z", "--index-info"], { input: Buffer.from(paths.map(path => `${theirs.get(path).mode} ${theirs.get(path).sha}\t${path}\0`).join(""), "utf8") });
    return prep;
  }
  // The fast-forward failed: the index goes back to HEAD for those paths, and the merges this attempt registered go
  // (HEAD did not move). A merge an earlier pull left unfinished keeps waiting: that file is still based on its base.
  async unstageHeld(prep) {
    if (!prep) return;
    try { await this.git.chunked(["reset", "-q"], prep.paths); } catch { /* commitLocal unstages a held path that stays staged. */ }
    await this.dropPending(prep.added || []);
  }
  // After the fast-forward: each prepared file merges (mergeHeld); conflicts become records like any merge's.
  async settleHeld(prep, session) {
    if (!prep?.paths?.length) return;
    const at = this.clock.now(), records = [];
    for (const path of prep.paths) {
      try {
        const outcome = await this.mergeHeld(path, prep.base.get(path) || "", session, at);
        records.push(...outcome.records);
        if (outcome.done) await this.dropPending([path]);
        try { this.log?.info?.("sync.access-merged", { path, done: outcome.done, conflicts: outcome.records.length }, { keep: true }); } catch { /* Diagnostics only. */ }
      } catch (error) {
        try { this.log?.warn?.("sync.access-merge-failed", { path, error: String(error?.name || "Error") }); } catch { /* Diagnostics only. */ }
      }
    }
    if (records.length) await this.recordEditorConflicts(records, at);
  }
  // One held file after a pull: base = the version the member's change started from, theirs = HEAD's (the pulled
  // version), ours = the member's file and, when the note is open, each text the editor saved since the pull began and
  // its text now. Returns { done, records }: done false when the file changed between the read and the write (the
  // next cycle merges again from the same base). A file the member removed meanwhile has nothing left to merge.
  async mergeHeld(path, baseSha, session, at) {
    const file = this.workFile(path);
    let disk = null, stat = null;
    try { stat = await this.fs.stat(file); disk = await this.fs.readFile(file); } catch { disk = null; }
    if (disk === null) return { done: true, records: [] };
    const theirs = await this.blobAt(`HEAD:${path}`);
    if (theirs === null) return { done: true, records: [] };
    const base = baseSha ? await this.blobAt(baseSha) : null;
    const open = session?.paths?.includes?.(path) ? await session.read(path) : null;
    if (open && typeof open.text === "string") return this.mergeHeldEditor(path, { disk, base, theirs, open, session, at });
    let result = mergeFile({ path, base, ours: disk, theirs, now: new Date(at) });
    if (result.copies.length) result = mergeFile({ path, base, ours: disk, theirs, theirsLogin: await this.lastAuthor(path), now: new Date(at) });
    if (result.content === null) return { done: true, records: [] };
    const records = result.conflicts.map(conflict => ({ path, conflict, theirs }));
    const now = await this.fs.stat(file).catch(() => null);
    if (!now || now.mtimeMs !== stat.mtimeMs || now.size !== stat.size) return { done: false, records: [] };
    // A drawing or binary file stays as the member has it; the pulled version becomes a copy beside it, as in any merge.
    for (const copy of result.copies) { await this.fs.mkdir(nodePath.dirname(this.workFile(copy.path)), { recursive: true }); await this.fs.writeFile(this.workFile(copy.path), copy.content); }
    if (!result.content.equals(disk)) await this.fs.writeFile(file, result.content);
    return { done: true, records };
  }
  // The same merge for an open note, on LF text as the editor holds it, written through the editor (settleEditors' rule).
  async mergeHeldEditor(path, { disk, base, theirs, open, session, at }) {
    const lf = text => String(text).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"), buffer = text => Buffer.from(text, "utf8");
    const baseText = base === null ? null : lf(base.toString("utf8")), theirsText = lf(theirs.toString("utf8")), diskText = lf(disk.toString("utf8"));
    // An editor that has not taken in the file yet still shows the older text, which adds nothing to the merge.
    const texts = [diskText, ...(Array.isArray(open.seen) ? open.seen : []).map(lf), lf(open.text)];
    let merged = theirsText, conflicts = [];
    for (const text of texts) {
      if (text === merged || text === baseText) continue;
      const result = mergeFile({ path, base: baseText === null ? null : buffer(baseText), ours: buffer(text), theirs: buffer(merged), now: new Date(at) });
      // A drawing or a file that is not text is never merged in an editor: it stays as the member has it.
      if (result.copies.length || result.content === null) return { done: true, records: [] };
      merged = lf(result.content.toString("utf8")); conflicts = result.conflicts;
    }
    const records = conflicts.map(conflict => ({ path, conflict, theirs }));
    if (merged === diskText && merged === lf(open.text)) return { done: true, records };
    if (!(await session.write(path, merged))) return { done: false, records: [] };
    return { done: true, records };
  }
  async lastAuthor(path) {
    try {
      const [email, name] = (await this.git.text(["log", "-1", "--format=%ae%x00%an", "HEAD", "--", path], { ok: [0, 128] })).trim().split("\0");
      return loginOf(email, name, (await this.hooks.members?.()) || []);
    } catch { return ""; }
  }
  // .git/orbit-sync/held-merges.json: { schema: 1, paths: { <path>: { base, at } } } for the merges a pull started.
  async loadPending() {
    if (this.pendingHeld) return this.pendingHeld;
    this.pendingHeld = new Map();
    try {
      const value = JSON.parse(await this.fs.readFile(this.gitFile(PENDING.split("/").join(nodePath.sep)), "utf8"));
      for (const [path, item] of Object.entries(value?.paths || {})) if (typeof item?.base === "string") this.pendingHeld.set(path, { base: item.base, at: Number(item.at) || 0 });
    } catch { /* None. */ }
    return this.pendingHeld;
  }
  async writePending() {
    const file = this.gitFile(PENDING.split("/").join(nodePath.sep));
    if (!this.pendingHeld?.size) { await this.fs.unlink(file).catch(() => {}); return; }
    await this.fs.mkdir(nodePath.dirname(file), { recursive: true });
    await this.fs.writeFile(file, `${JSON.stringify({ schema: 1, paths: Object.fromEntries(this.pendingHeld) }, null, 2)}\n`);
  }
  async dropPending(paths) {
    const pending = await this.loadPending();
    let changed = false;
    for (const path of paths) changed = pending.delete(path) || changed;
    if (changed) await this.writePending();
  }
  // A merge a pull started and could not finish (a save raced it, Obsidian quit): finished at the start of the next
  // commit step, against the base it started from, before anything looks at the file.
  async settlePending() {
    const pending = await this.loadPending();
    if (!pending.size) return;
    const at = this.clock.now(), records = [];
    let changed = false;
    for (const [path, item] of [...pending]) {
      try { const outcome = await this.mergeHeld(path, item.base, null, at); records.push(...outcome.records); if (outcome.done) { pending.delete(path); changed = true; } }
      catch (error) { try { this.log?.warn?.("sync.access-merge-failed", { path, error: String(error?.name || "Error") }); } catch { /* Diagnostics only. */ } }
    }
    if (changed) await this.writePending();
    if (records.length) await this.recordEditorConflicts(records, at);
  }

  // ---- The two ways out ----

  // 放弃我的修改 (and 恢复文件 for a held deletion): the held change at `path` (either end of a move) is undone on this
  // device. Every file of the change that exists is copied to .git/orbit-sync/kept/<UTC time>/<path> first, and nothing
  // is restored or removed unless its copy is there and the file did not change while it was copied; then the team's
  // version comes back from HEAD (an edit, a deletion, the source of a move) and a new file goes (a creation, the new
  // end of a move). Returns { path, action, kept, restored, removed }.
  async discardHeld(path) {
    const result = await this.exclusive(async () => {
      await this.locate();
      if (await this.pausedUntil()) throw new Error("Sync is paused; resume it, then discard the change.");
      const entry = this.heldEntry(path);
      if (!entry) throw new Error("This change is not held.");
      const restore = entry.action === "move" ? [entry.from] : entry.action === "create" ? [] : [entry.path];
      const remove = entry.action === "move" || entry.action === "create" ? [entry.path] : [];
      const now = this.clock.now(), folder = keptFolder(now), keptRoot = this.gitFile(folder.split("/").join(nodePath.sep));
      const kept = [];
      for (const item of [...restore, ...remove]) {
        const file = this.workFile(item);
        let before;
        try { before = await this.fs.stat(file); } catch { continue; }
        if (!before.isFile()) continue;
        const copy = nodePath.join(keptRoot, ...item.split("/"));
        await this.fs.mkdir(nodePath.dirname(copy), { recursive: true });
        await this.fs.copyFile(file, copy);
        const after = await this.fs.stat(file);
        if (after.mtimeMs !== before.mtimeMs || after.size !== before.size) throw new Error("The file changed while it was being kept aside. Try again.");
        kept.push(item);
      }
      const inHead = new Set(restore.length ? await this.git.fields(["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", ...restore], { ok: [0, 128] }) : []);
      const back = restore.filter(item => inHead.has(item));
      if (back.length) await this.git.chunked(["checkout", "HEAD"], back);
      for (const item of remove) {
        try { await this.fs.unlink(this.workFile(item)); } catch (error) { if (error?.code !== "ENOENT") throw error; }
        await this.removeEmptyParents(item);
      }
      if (remove.length) await this.git.chunked(["rm", "--cached", "-q", "--ignore-unmatch"], remove);
      await this.dropPending([...restore, ...remove]);
      this.accessHeld.delete(entry.path);
      this.accessVerdicts?.delete(entry.path);
      this.set({ heldAccess: this.heldList() });
      try { this.log?.info?.("sync.access-discarded", { action: entry.action, kept: kept.length, restored: back.length, removed: remove.length, folder: kept.length ? `.git/${folder}` : "" }, { keep: true }); } catch { /* Diagnostics only. */ }
      return { path: entry.path, action: entry.action, kept: kept.length ? `.git/${folder}` : "", restored: back, removed: remove };
    });
    await this.sync("manual");
    return result;
  }

  // ---- What older builds pushed (maintainers' devices) ----

  // After a pull on a maintainer's device while the team enforces the rules (hooks.accessAudit), the pulled non-merge
  // commits of members are judged like a member's commit here (one `git log`, and HEAD's parent blobs only for notes the
  // path rules refuse). Those that crossed the rules join status().crossed, newest first, at most 50: devices on older
  // builds, and commits made with Git by hand, publish without the check. Nothing is reverted; the maintainers decide.
  async checkCrossed(before) {
    let guard = null;
    try { guard = this.hooks.accessAudit ? await this.hooks.accessAudit() : null; } catch { guard = null; }
    if (!guard?.rules) return;
    const admins = Array.isArray(guard.admins) ? guard.admins : [], context = { rules: guard.rules, enforce: true, protection: null, admins };
    const text = await this.git.text(["log", "-z", "--no-merges", "-n", "50", "-M", "--name-status", "--format=%x1e%H%x1f%ae%x1f%an%x1f%ct%x1f", `${before}..HEAD`], { ok: [0, 128] });
    const members = (await this.hooks.members?.()) || [], commits = [], renames = [];
    for (const record of text.split("\x1e")) {
      const fields = record.split("\x1f");
      if (fields.length < 5) continue;
      const [sha, email, name, time] = fields, tokens = fields.slice(4).join("\x1f").split("\0").map(item => item.replace(/^\n+/, "")).filter(Boolean), files = [];
      for (let index = 0; index < tokens.length;) {
        const status = tokens[index];
        if (/^[RC]\d*$/.test(status)) { files.push({ status: status[0], from: tokens[index + 1], path: tokens[index + 2] }); if (status[0] === "R") renames.push({ from: tokens[index + 1], to: tokens[index + 2] }); index += 3; }
        else { files.push({ status: status[0], path: tokens[index + 1] }); index += 2; }
      }
      commits.push({ sha, login: loginOf(email, name, members, { strict: true }), name, at: (Number(time) || 0) * 1000, files });
    }
    const candidates = [];
    for (const commit of commits) {
      if (commit.login && admins.includes(commit.login)) continue;
      for (const file of commit.files) {
        const ends = file.status === "R" ? [[file.from, "delete"], [file.path, "create"]] : [[file.path, file.status === "A" || file.status === "C" ? "create" : file.status === "D" ? "delete" : "edit"]];
        for (const [path, action] of ends) {
          if (!path || managedPath(path)) continue;
          const ok = commit.login ? access.can(context, commit.login, action, path).ok : !access.restricts(guard.rules, path);
          if (!ok) candidates.push({ commit: commit.sha, login: commit.login, author: commit.login || commit.name || "?", at: commit.at, path, action });
        }
      }
    }
    if (!candidates.length) return;
    // The same second look as on a member's device: the note's own policy before the commit, and the exempt kinds.
    const notes = candidates.filter(item => item.action !== "create" && TEXT.test(item.path));
    const blobs = notes.length ? await this.catBlobs(notes.flatMap(item => [`${item.commit}^:${item.path}`, ...(item.action === "edit" ? [`${item.commit}:${item.path}`] : [])])) : new Map();
    const follows = renameIndex(renames), found = [];
    for (const item of candidates) {
      const was = blobs.get(`${item.commit}^:${item.path}`) || null;
      const doc = was && item.login && /\.md$/i.test(item.path) ? notePolicy(was) : null;
      if (doc && access.can(context, item.login, item.action, item.path, { doc }).ok) continue;
      if (item.action === "edit" && was) { const now = blobs.get(`${item.commit}:${item.path}`) || null; if (now && judgeChange({ before: was, after: now, actor: item.login, follows }).exempt) continue; }
      found.push({ commit: item.commit, author: item.author, path: item.path, action: item.action, at: item.at });
    }
    if (!found.length) return;
    const keys = new Set(found.map(item => `${item.commit}\0${item.path}`));
    this.set({ crossed: [...found, ...(this.state.crossed || []).filter(item => !keys.has(`${item.commit}\0${item.path}`))].slice(0, MAX_CROSSED) });
    try { this.log?.info?.("sync.access-crossed", { count: found.length, commits: [...new Set(found.map(item => item.commit.slice(0, 12)))].slice(0, 20), paths: found.map(item => item.path).slice(0, 20) }, { keep: true }); } catch { /* Diagnostics only. */ }
  }
  // 知道了: the maintainers have seen the list.
  clearCrossed() { this.set({ crossed: [] }); return []; }
}

module.exports = { AccessPart, PENDING };
