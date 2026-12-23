"use strict";

const { execFile } = require("node:child_process");
const { MarkdownView, editorInfoField } = require("obsidian");
const { t } = require("../orbit-core/runtime/i18n");
const { todayIso } = require("../orbit-core/runtime/dates");
const { validLogin } = require("../orbit-core/runtime/login");
const { requestRefusal: refused } = require("../orbit-core/runtime/request-errors");
const { OPEN_NOTE_CHANGED, plain, rewriteNote } = require("../orbit-core/storage/open-editor");
const { gitEnv, resolveGitShim } = require("../orbit-core/node/git-history");
const { frontmatterEnd, textFrontmatterEnd } = require("../orbit-core/markdown/frontmatter");
const { canonicalAuthors, documentOwner } = require("../orbit-core/collab/document-metadata");
const { readDocument } = require("../orbit-core/collab/document-store");
const { archivedPath, hiddenPath, protectedPath, within } = require("../orbit-core/collab/markdown");
const { canEdit } = require("../orbit-core/collab/permissions");
const props = require("../orbit-core/collab/properties");
const { inStore } = require("../orbit-core/collab/store-layout");
const { accessBlocks, excludedFolderOf, hasOwner, isDrawing, loginOf, refusal } = require("./page-people");

const CONTRIBUTION_DELAY = 1500;
const EPISODE_QUIET = 18e5;

const has = (fm, k) => Object.prototype.hasOwnProperty.call(fm, k);
const hasAttribution = fm => ["Author", "orbit_author", "author", "authors"].some(k => has(fm, k));
const managedKind = (fm, p = "") => Boolean(props.boardKindOf(p, fm));
const dateText = v => (v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : String(v ?? ""));
const listOf = v => (Array.isArray(v) ? v : v === undefined || v === null || v === "" ? [] : [v]);
const authorsUnreadable = fm => {
  if (!has(fm, "Author") && (has(fm, "author") || has(fm, "authors"))) return true;
  try { canonicalAuthors(fm); return false; } catch { return true; }
};
const newPage = (properties, actor) => Object.fromEntries(
  Object.entries(props.pageProperties(actor)).filter(([k]) => k === "Author" || !has(properties, k) || (k === "Owner" && !hasOwner(properties))),
);
const plainProps = fm => JSON.stringify(Object.entries(fm || {}).map(([k, v]) => [k, v instanceof Date ? dateText(v) : v]));

function contributedProperties(fm, actor, today, { people = true, path = "" } = {}) {
  if (!fm || typeof fm !== "object" || Array.isArray(fm) || managedKind(fm, path) || isDrawing(path, fm)) return null;
  const next = { ...fm };
  let changed = false;
  if (people && !authorsUnreadable(fm)) {
    const authors = canonicalAuthors(fm);
    if (!authors.includes(actor)) {
      next.Author = [...authors, actor];
      changed = true;
      const owner = documentOwner(fm);
      if (!hasOwner(fm) && owner) next.Owner = owner;
    }
  }
  if (dateText(fm.updated) !== today) { next.updated = today; changed = true; }
  return changed ? props.ordered(next) : null;
}

function revertedFrontmatter(fm, end, applied, actor, nextChar = "") {
  if (!end || !applied) return null;
  const { before, wrote, front } = applied, bare = !front || front === "\uFEFF";
  const asBefore = { to: end + (!bare ? 0 : nextChar === "\r" ? 2 : Number(nextChar === "\n")), insert: front };
  if (plainProps(props.ordered(fm)) === plainProps(wrote)) return asBefore;
  const next = { ...fm };
  let touched = false;
  const hasActor = v => listOf(v).some(x => loginOf(x) === actor);
  if (!hasActor(before.Author) && hasActor(wrote.Author) && hasActor(next.Author)) {
    const rest = listOf(next.Author).filter(v => loginOf(v) !== actor);
    if (!rest.length && !has(before, "Author")) delete next.Author;
    else next.Author = rest;
    touched = true;
  }
  if (has(wrote, "updated") && dateText(wrote.updated) !== dateText(before.updated) && dateText(next.updated) === dateText(wrote.updated)) {
    if (has(before, "updated")) next.updated = dateText(before.updated);
    else delete next.updated;
    touched = true;
  }
  for (const k of ["added", "Owner"]) {
    if (!has(before, k) && has(wrote, k) && has(next, k) && dateText(next[k]) === dateText(wrote[k])) { delete next[k]; touched = true; }
  }
  if (!touched) return null;
  if (!Object.keys(next).length && bare) return asBefore;
  return { patch: Object.fromEntries(["Author", "updated", "added", "Owner"].filter(k => has(fm, k) || has(next, k)).map(k => [k, has(next, k) ? next[k] : undefined])) };
}

const bodyOf = (text, end) => (end ? text.slice(end).replace(/^\r?\n/, "") : text);
const docBody = doc => bodyOf(doc.toString(), frontmatterEnd(doc));

const typed = tr => ["input", "delete", "undo", "redo", "move"].some(ev => tr.isUserEvent(ev));
const inBody = tr => {
  const end = frontmatterEnd(tr.startState.doc);
  let hit = false;
  tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (end > 0) { if (fromA > end) hit = true; return; }
    if (fromA === 0 && toA === 0 && toB > fromB) {
      const ins = tr.state.doc.sliceString(fromB, toB), end = textFrontmatterEnd(ins);
      if (end && ins.length - end <= 1) return;
    }
    hit = true;
  });
  return hit;
};

const listings = new Map();
const provenanceError = () => new Error(t("Cannot establish local-file provenance; attribution was not written."));
const gitLsFiles = (base, args, maxBuffer, onDone) => {
  execFile(resolveGitShim("git"), ["-C", base, "--literal-pathspecs", "ls-files", ...args], { timeout: 5000, maxBuffer, windowsHide: true, env: gitEnv() }, onDone);
};
function trackedPaths(base) {
  let listing = listings.get(base);
  if (listing) return listing;
  listing = new Promise((resolve, reject) => {
    gitLsFiles(base, ["-z"], 16 * 1024 * 1024, (error, stdout) => {
      if (error) reject(provenanceError());
      else resolve(new Set(String(stdout || "").split("\0").filter(Boolean).map(path => path.normalize("NFC"))));
    });
  }).finally(() => listings.delete(base));
  listings.set(base, listing);
  return listing;
}
const untracked = async (base, path) => !(await trackedPaths(base)).has(String(path ?? "").normalize("NFC"));
function untrackedSingle(base, path) {
  return new Promise((resolve, reject) => {
    gitLsFiles(base, ["--error-unmatch", "--", String(path ?? "")], 8192, err => {
      if (!err) resolve(false);
      else if (err.code === 1) resolve(true);
      else reject(provenanceError());
    });
  });
}

class NoteAttribution {
  constructor({ app, ws, pagePeople, actor, access, isOn, ready, allowed, sectionOf, locationOf, issue, registerEvent, disposed }) {
    Object.assign(this, {
      app, vault: app.vault, ws, pagePeople, actor, access, isOn, ready, allowed, sectionOf, locationOf, issue, registerEvent, disposed,
      localCreates: new Map(), unattributed: new Map(), timers: new Map(), templateWatches: new Map(), contributions: new Map(), episodes: new Map(), started: false,
    });
  }
  start() {
    if (this.started || this.disposed()) return;
    this.started = true;
    const ext = this, { vault } = this;
    this.originalCreate = vault.create;
    this.wrappedCreate = async function (p, data, ...args) {
      const intent = { actor: ext.actor(), file: null, path: p };
      if (!ext.disposed() && ext.allowed(p)) ext.localCreates.set(p, intent);
      try {
        const contents = ext.localCreates.get(p) === intent ? await ext.withCreationProperties(p, data, intent) : data;
        const file = await ext.originalCreate.call(this, p, contents, ...args);
        if (ext.localCreates.get(p) === intent && file.path === p && vault.getAbstractFileByPath(p) === file) {
          intent.file = file;
          if (intent.injected) { ext.watchTemplate(file, intent); void ext.created(file, intent).catch(e => ext.issue("attribution-check", e)); }
          else if (intent.tracked) ext.clearIntent(p);
          else ext.schedule(file);
        } else if (ext.localCreates.get(p) === intent) ext.localCreates.delete(p);
        return file;
      } catch (e) { if (ext.localCreates.get(p) === intent) ext.localCreates.delete(p); throw e; }
    };
    vault.create = this.wrappedCreate;
    this.registerEvent(vault.on("modify", file => {
      if (this.unattributed.has(file)) void this.checkAttribution(file);
    }));
    this.registerEvent(vault.on("rename", (file, old) => {
      if (this.unattributed.has(file)) void this.checkAttribution(file);
      if (hiddenPath(old) && hiddenPath(file.path)) return;
      const intent = this.localCreates.get(old);
      this.clearIntent(old);
      if (intent?.file !== file || !this.allowed(file.path)) return;
      this.localCreates.set(file.path, intent);
      if (intent.original !== undefined) intent.free = untrackedSingle(vault.adapter.getBasePath(), file.path).catch(() => false);
      this.schedule(file);
    }));
    this.registerEvent(vault.on("delete", file => {
      if (this.unattributed.delete(file)) this.showUnattributed();
      if (!hiddenPath(file.path)) { this.clearIntent(file.path); this.episodes.delete(file); }
    }));
  }
  heard(update) {
    const file = update.state.field(editorInfoField, false)?.file;
    if (!file) return;
    let body = false;
    for (const tr of update.transactions) {
      if (!tr.docChanged) continue;
      if (tr.isUserEvent("set")) {
        const ep = this.episodes.get(file);
        if (!ep || ep.ended) continue;
        const other = ep.source.deref() !== update.view;
        if (other && tr.state.doc.eq?.(ep.typed)) continue;
        const next = docBody(tr.state.doc);
        if (other && next === docBody(ep.typed)) continue;
        if (next === docBody(tr.startState.doc)) continue;
        this.externalChange(file, tr.startState.doc);
      } else if (inBody(tr)) {
        if (!typed(tr)) this.externalChange(file, tr.startState.doc);
        else if (update.view.hasFocus) { this.typedChange(file, tr, update.view); body = true; }
      }
    }
    if (body) this.queueContribution(file);
  }

  schedule(file) {
    if (!file || this.disposed()) return;
    const p = file.path;
    clearTimeout(this.timers.get(p));
    this.timers.set(p, setTimeout(() => {
      this.timers.delete(p);
      void this.attribute(file).then(() => this.issue("attribution-check", null), e => this.issue("attribution-check", e));
    }, 1500));
  }
  clearIntent(p) { clearTimeout(this.timers.get(p)); this.timers.delete(p); this.localCreates.delete(p); }
  needsAttribution(fm, p, section) {
    return !managedKind(fm, p) && !isDrawing(p, fm) && !this.ws.personalPaths?.has(p) && (section === "agent" ? !fm.added || !fm.updated : !hasAttribution(fm));
  }
  async checkAttribution(file, text) {
    if (this.disposed()) return;
    if (!this.allowed(file.path)) { if (this.unattributed.delete(file)) this.showUnattributed(); return; }
    const check = {};
    this.unattributed.set(file, check);
    let read;
    try { read = props.parse(text ?? await this.vault.read(file)); } catch {}
    if (this.disposed() || this.unattributed.get(file) !== check) return;
    const p = file.path;
    if (this.vault.getAbstractFileByPath(p) !== file || (read && !read.refused && !this.needsAttribution(read.frontmatter, p, this.sectionOf(p)))) this.unattributed.delete(file);
    this.showUnattributed();
  }
  showUnattributed() {
    const paths = [...this.unattributed.keys()].map(file => file.path).reverse();
    if (!paths.length) { this.issue("attribution", null); return; }
    this.issue("attribution", new Error(paths.length === 1
      ? t("Orbit could not add properties to {path} in time. Your note is safe; add the properties by hand.", { path: paths[0] })
      : t("Orbit could not add properties to these notes in time: {paths}. Your notes are safe; add the properties by hand.", { paths: paths.join(", ") })));
  }
  async attribute(file) {
    const p = file.path, intent = this.localCreates.get(p);
    let retry = false;
    if (!intent) return;
    const current = () => !this.disposed() && this.isOn()
      && intent.file === file && this.localCreates.get(p) === intent && file.path === p
      && this.vault.getAbstractFileByPath(p) === file && this.allowed(p) && this.actor() === intent.actor;
    const defer = () => {
      if (!current()) return;
      intent.waitAttempts = (intent.waitAttempts || 0) + 1;
      if (intent.waitAttempts > 10) return this.checkAttribution(file);
      retry = true;
      this.schedule(file);
    };
    try {
      if (!current()) return;
      if (!this.ready()) return defer();
      const actor = intent.actor;
      if (!validLogin(actor)) throw new Error(t("New-note attribution requires an identified creator."));
      if (!this.creationTarget(p, actor)) return;
      const section = this.sectionOf(p);
      if (!section) return defer();
      const v = this.access()?.can?.("edit", p, { actor });
      if (v && !v.ok) { if (v.reason === "loading") defer(); return; }
      const cm = this.editorFor(file)?.editor?.cm;
      if (cm?.composing || cm?.compositionStarted || this.editingProperties(file)) return defer();
      const adapter = this.vault.adapter;
      if (await adapter.exists(".git/index.lock")) return defer();
      const text = await this.vault.read(file);
      const ep = this.episodes.get(file);
      const same = plain(text) === plain(intent.original)
        || (ep && !ep.ended && ep.actor === actor && docBody(ep.typed) === plain(bodyOf(text, textFrontmatterEnd(text))));
      const base = adapter.getBasePath(), seen = intent.original !== undefined, unmoved = (intent.path || p) === p;
      const local = seen && same && (unmoved || await intent.free);
      const unclaimed = local || (await untracked(base, p) && (seen || unmoved || await untrackedSingle(base, intent.path)));
      if (!current()) return;
      if (!unclaimed) return this.checkAttribution(file, text);
      const written = await this.pagePeople.rewrite(file, (fm, saved) => {
        if (!current() || plain(saved) !== plain(text) || !this.ready() || this.sectionOf(p) !== section) throw new Error(t("The created note or identity changed before attribution."));
        if (!this.needsAttribution(fm, p, section)) return null;
        this.pagePeople.assertNoteEdit({ file, path: p, actor }, fm);
        const dates = Object.fromEntries(["added", "updated"].filter(k => !fm[k]).map(k => [k, todayIso()]));
        return section === "agent" ? dates : { ...newPage(fm, actor), ...dates };
      });
      if (written && section !== "agent") await this.ws.audit({ action: "new-note-attribution", actor, path: p, after: { Author: [...written.frontmatter.Author], Owner: documentOwner(written.frontmatter) } });
    } finally { if (!retry && this.localCreates.get(p) === intent) this.clearIntent(p); }
  }
  async withCreationProperties(p, data, intent) {
    try {
      if (typeof data !== "string" || !this.creationTarget(p, intent.actor)) return data;
      const adapter = this.vault.adapter, base = adapter.getBasePath?.();
      if (!base) return data;
      if (!await untrackedSingle(base, p)) { intent.tracked = true; return data; }
      intent.original = data;
      if (await adapter.exists(".git/index.lock") || !this.creationTarget(p, intent.actor)) return data;
      if (!this.ready() || /^(?:\uFEFF)?---\r?\n/.test(data) || (!data.trim() && this.templaterRuns(p))) return data;
      if (accessBlocks(this.access()?.can?.("create", p, { actor: intent.actor }))) return data;
      const date = todayIso(), section = this.sectionOf(p);
      if (!section) return data;
      const under = fields => `${props.serialize({ added: date, updated: date, ...fields })}${data.replace(/^\uFEFF/, "")}`;
      if (section === "agent") { intent.injected = { agent: true }; return under({}); }
      intent.injected = props.pageProperties(intent.actor);
      return under(intent.injected);
    } catch { return data; }
  }
  creationTarget(p, actor) {
    return !this.disposed() && this.isOn()
      && validLogin(actor) && this.actor() === actor && this.allowed(p) && !isDrawing(p) && !this.ws.personalPaths?.has(p);
  }
  templaterRuns(p) {
    const s = this.app.plugins?.plugins?.["templater-obsidian"]?.settings;
    if (!s?.trigger_on_file_creation) return false;
    const folders = s.enable_folder_templates !== false ? s.folder_templates || [] : [];
    if (folders.some(e => e?.template && (!e.folder || e.folder === "/" || within(p, e.folder)))) return true;
    return (s.enable_file_templates ? s.file_templates || [] : []).some(e => {
      try { return Boolean(e?.template) && new RegExp(e.regex).test(p); } catch { return false; }
    });
  }
  watchTemplate(file, intent) {
    this.templateWatches.get(file.path)?.();
    let ref = null, timer = null;
    const stop = () => {
      if (ref) this.vault.offref?.(ref);
      ref = null;
      clearTimeout(timer);
      if (this.templateWatches.get(file.path) === stop) this.templateWatches.delete(file.path);
    };
    ref = this.vault.on?.("modify", changed => {
      if (changed === file) { stop(); void this.restoreCreation(file, intent).catch(e => this.issue("attribution-check", e)); }
    });
    timer = setTimeout(stop, 5000);
    timer?.unref?.();
    this.templateWatches.set(file.path, stop);
  }
  async restoreCreation(file, intent) {
    const actor = intent.actor, agent = Boolean(intent.injected?.agent), p = file.path;
    const cur = () => !this.disposed() && this.actor() === actor && file.path === p && this.vault.getAbstractFileByPath(p) === file && this.allowed(p);
    const lost = fm => !managedKind(fm, p) && (!has(fm, "added") || !has(fm, "updated") || (!agent && !hasAttribution(fm)));
    if (!cur()) return;
    const read = props.parse(await this.vault.read(file));
    if (read.refused || !lost(read.frontmatter) || !cur()) return;
    this.ws.assertWrite();
    await this.pagePeople.rewrite(file, fm => {
      if (!cur() || !lost(fm) || this.sectionOf(p) !== (agent ? "agent" : "human")) return null;
      this.pagePeople.assertNoteEdit({ file, path: p, actor }, fm);
      const date = todayIso(), patch = {};
      if (!agent && !hasAttribution(fm)) { patch.Author = [actor]; if (!hasOwner(fm)) patch.Owner = actor; }
      if (!has(fm, "added")) patch.added = date;
      if (!has(fm, "updated")) patch.updated = date;
      return patch;
    });
  }
  async created(file, intent) {
    this.clearIntent(file.path);
    if (!intent.injected.agent) await this.ws.audit({ action: "new-note-attribution", actor: intent.actor, path: file.path, after: intent.injected });
    this.issue("attribution-check", null);
  }

  contributionTarget(file, actor) {
    if (this.disposed() || !this.ready() || !this.isOn() || !validLogin(actor) || this.actor() !== actor) return null;
    if (!file || file.extension !== "md" || this.vault.getAbstractFileByPath(file.path) !== file || !this.allowed(file.path)) return null;
    const p = file.path;
    if (inStore(p) || protectedPath(p) || isDrawing(p) || archivedPath(p, this.app) || this.ws.personalPaths?.has(p) || this.pagePeople.templatePath(p)) return null;
    if (accessBlocks(this.access()?.can?.("edit", p, { actor }))) return null;
    const section = this.sectionOf(p);
    if (!section) return null;
    return section === "agent" || excludedFolderOf(this.ws.scope?.excludedFolders, p) ? "dates" : "people";
  }
  typedChange(file, tr, view) {
    const now = Date.now(), actor = this.actor();
    let ep = this.episodes.get(file);
    if (!ep || ep.actor !== actor || ep.ended || (now - ep.last >= EPISODE_QUIET && !this.contributions.has(file.path))) {
      ep = { actor, baseline: docBody(tr.startState.doc), applied: null, ended: false };
      this.episodes.set(file, ep);
    }
    ep.last = now;
    ep.typed = tr.state.doc;
    if (ep.source?.deref() !== view) ep.source = new WeakRef(view);
  }
  externalChange(file, startDoc) {
    const ep = this.episodes.get(file);
    if (!ep || ep.ended) return;
    if (!this.contributions.has(file.path)) { this.episodes.delete(file); return; }
    ep.ended = true;
    ep.changed = docBody(startDoc) !== ep.baseline;
  }
  closeEpisodes() {
    if (!this.episodes.size) return;
    const open = new Set(this.mdLeaves().map(l => l.view?.file).filter(Boolean));
    for (const f of [...this.episodes.keys()]) if (!open.has(f) && !this.contributions.has(f.path)) this.episodes.delete(f);
  }
  queueContribution(file, delay = CONTRIBUTION_DELAY, attempt = 0) {
    if (this.disposed() || !file) return;
    const p = file.path;
    clearTimeout(this.contributions.get(p));
    const timer = setTimeout(() => {
      this.contributions.delete(p);
      void this.contribute(file, attempt).then(() => this.issue("contributors", null), e => this.issue("contributors", e));
    }, delay);
    timer?.unref?.();
    this.contributions.set(p, timer);
  }
  async settleContribution(file) {
    if (!this.contributions.has(file.path)) return;
    clearTimeout(this.contributions.get(file.path));
    this.contributions.delete(file.path);
    await this.contribute(file);
  }
  editingProperties(file) {
    const active = this.app.workspace.containerEl?.ownerDocument?.activeElement;
    if (!active) return false;
    for (const l of this.mdLeaves()) {
      if (l.view?.file === file && [...(l.view.containerEl?.querySelectorAll?.(".metadata-container") || [])].some(p => p.contains(active))) return true;
    }
    return Boolean(active.closest?.(".suggestion-container, .metadata-property")) && this.app.workspace.getActiveFile?.() === file;
  }
  editorFor(file) {
    const views = this.mdLeaves().map(l => l.view).filter(v => v?.file === file && v.editor?.cm?.state && v.getMode?.() !== "preview");
    const active = this.app.workspace.getActiveViewOfType?.(MarkdownView);
    return views.find(v => v === active) || views[0] || null;
  }
  async contribute(file, attempt = 0) {
    if (this.access()?.ready) await this.access().ready();
    const actor = this.actor(), ep = this.episodes.get(file), mode = this.contributionTarget(file, actor);
    if (!ep) return;
    const finish = () => { if ((ep.ended || !this.editorFor(file)) && this.episodes.get(file) === ep && !this.contributions.has(file.path)) this.episodes.delete(file); };
    if (this.localCreates.get(file.path)?.file === file) return;
    if (!mode || ep.actor !== actor) { this.episodes.delete(file); return; }
    if (this.editingProperties(file)) { if (attempt < 60) this.queueContribution(file, 2000, attempt + 1); else finish(); return; }
    const today = todayIso(), cm = this.editorFor(file)?.editor?.cm, p = file.path;
    const opts = { people: mode === "people", path: p }, section = this.sectionOf(p), location = this.locationOf(p);
    let problem = null;
    const canonical = (text, patch) => { const r = props.plan(text, { section, location, path: p, patch }); if (r.refused) { problem = refusal(p, r.refused); return null; } return r; };
    const decide = text => {
      if (file.path !== p || this.episodes.get(file) !== ep || this.contributionTarget(file, actor) !== mode) return null;
      const read = props.parse(text), end = read.span?.to || 0;
      if (read.refused) { problem = refusal(p, read.refused); return null; }
      const fm = read.frontmatter, body = plain(bodyOf(text, end));
      if (!ep.ended && body !== docBody(ep.typed)) throw refused(t(OPEN_NOTE_CHANGED), "CONFLICT");
      const changed = ep.ended ? ep.changed : body !== ep.baseline;
      const doc = readDocument(this.app, p, fm);
      if (!canEdit(doc, actor) || accessBlocks(this.access()?.can?.("edit", p, { actor, doc }))) return null;
      if (!changed) {
        const rev = revertedFrontmatter(fm, end, ep.applied, actor, text[end] || "");
        if (!rev) return ep.applied ? { revert: true } : null;
        if (!rev.patch) return { ...rev, revert: true };
        const r = canonical(text, rev.patch);
        return r && { to: r.to, insert: r.insert, revert: true };
      }
      if (mode === "dates" && !end) return null;
      if (opts.people && authorsUnreadable(fm)) {
        problem = new Error(
          t("Orbit set today's date in {path} but did not add you to its Author property: that property holds something other than GitHub logins. Fix it by hand.", { path: p }),
        );
      }
      const next = contributedProperties(fm, actor, today, opts);
      if (!next) return null;
      const patch = Object.fromEntries(["Author", "updated", "Owner"].filter(k => has(next, k) && JSON.stringify(next[k]) !== JSON.stringify(fm[k])).map(k => [k, next[k]]));
      const r = canonical(text, patch);
      return r && { to: r.to, insert: r.insert, next: r.frontmatter, front: text.slice(0, r.to), before: fm };
    };
    const record = step => { ep.applied = step.revert ? null : ep.applied ? { ...ep.applied, wrote: step.next } : { actor, front: step.front, before: step.before, wrote: step.next }; };
    if (cm) {
      const end = frontmatterEnd(cm.state.doc);
      if (cm.composing || cm.compositionStarted || cm.state.selection.ranges.some(r => end && r.from <= end)) { if (attempt < 20) this.queueContribution(file, 1000, attempt + 1); return; }
    }
    try {
      const first = decide(cm ? cm.state.doc.toString() : await this.vault.read(file));
      if (first?.insert !== undefined) {
        let done = null;
        await rewriteNote(this.app, file, text => {
          done = decide(text);
          if (done?.insert === undefined) return text;
          this.ws.assertWrite();
          return done.insert + text.slice(done.to);
        });
        if (done) record(done);
      } else if (first) record(first);
    } finally { finish(); }
    if (problem) throw problem;
  }
  mdLeaves() { return this.app.workspace.getLeavesOfType?.("markdown") || []; }
  busy() { return this.contributions.size > 0; }
  dispose() {
    for (const timer of [...this.timers.values(), ...this.contributions.values()]) clearTimeout(timer);
    this.contributions.clear();
    for (const stop of [...this.templateWatches.values()]) stop();
    if (this.vault.create === this.wrappedCreate) this.vault.create = this.originalCreate;
    this.localCreates.clear();
    this.unattributed.clear();
  }
}

module.exports = { NoteAttribution };
