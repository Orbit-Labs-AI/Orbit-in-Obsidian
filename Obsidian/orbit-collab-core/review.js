"use strict";
const { createHash } = require("node:crypto");
const { TFile, parseYaml, Notice } = require("obsidian");
const { rewriteNote, hasUnsavedText, plain } = require("../orbit-core/storage/open-editor");
const { archivedPath, splitFrontmatter } = require("./markdown");
const { newId } = require("../orbit-core/runtime/ids");
const { canEdit } = require("./permissions");
const { readDocument } = require("../orbit-core/collab/document-store");
const props = require("./properties");
let _gitHist = null;
const gitHist = () => (_gitHist ||= require("./git-history"));
const { t } = require("../orbit-core/runtime/i18n");
const { ACCOUNT_CHANGED, isReviewDecision } = require("../orbit-core/collab/core-constants");
const {
  reviewState, reviewersOf, legacyReview, legacyPatch, readCallout, reviewRequester, missingReviewer, replay,
  PENDING_CALLOUT, reviewAttachment, staleBanner, unboundReview, canRequestReview, waitsFor, canStepReview, bannerLine, planReview, MOVES, VERDICTS, OPTIONS, HELD_VERDICT_TEXT,
} = require("./review-state");
const { heldBallotsOf } = require("../orbit-core/collab/decisions-tally");

function calloutOf(text) {
  const callout = readCallout(text), fm = !callout?.decisionId && text.includes("orbit_review_decision") ? props.parse(text).frontmatter : null;
  return legacyReview(fm) && fm.orbit_review_decision ? { ...callout, decisionId: fm.orbit_review_decision } : callout;
}
function wordsBelow(text) {
  const line = readCallout(text)?.line;
  return text.slice(props.span(text)?.to || 0).split(/\r?\n/).filter(row => row.trim() && row !== line).join("\n");
}
const titleOf = p => String(p).split("/").at(-1).replace(/\.md$/i, "");
const refusal = (text, code) => Object.assign(new Error(text), { code });
const digest = s => createHash("sha256").update(plain(s)).digest("hex");
const isReviewCandidate = fm => reviewersOf(fm).length > 0;
const { heirOf, startedAt, pageOfReview, vacatedAt } = require("./review-pages");
class ReviewRefusal extends Error { constructor(text) { super(text); this.memberMessage = text; } }
const notReady = error => (error instanceof ReviewRefusal && error.code === "CONFLICT" ? error : Object.assign(error instanceof ReviewRefusal ? error : new Error(t("The review could not be verified. Try again when Orbit Identity is ready.")), { code: "NOT_READY" }));
const unclearPage = () => Object.assign(new ReviewRefusal(t("Orbit cannot tell whether this is still the page that was approved, because its history says that it was deleted. Request the review again.")), { code: "CONFLICT" });
const propsRefusal = (path, refused) => new ReviewRefusal(
  t("The properties of {path} were left as they are because of {reason}. Fix them by hand.", {
    path, reason: t(props.REFUSALS[refused] || props.REFUSALS.syntax),
  }),
);
let _docAst = null;
const cmpTime = (a, b) => (_docAst ||= require("../orbit-core/markdown/doc-ast")).compareIsoTime(a, b);
const RETRY_MS = 60000;
const CHOICES = Object.freeze({ approved: "approve", "changes-requested": "revise" });
const newestValue = list => list.reduce((a, b) => ((cmpTime(b.at, a.at) || (b.event > a.event ? 1 : -1)) > 0 ? b : a)).value;

class ReviewService {
  constructor(plugin) {
    Object.assign(this, {
      plugin, app: plugin.app, queues: new Map(), written: new WeakMap(), pages: null,
      repairs: new Map(), tried: new WeakMap(), departures: new Map(), reading: new Set(),
      watching: false, indexComplete: false, callouts: new Map(), hooks: new Map(), unread: new Map(), warming: null, disposed: false,
    });
  }
  dispose() {
    this.disposed = true;
    for (const timer of this.repairs.values()) clearTimeout(timer);
    this.repairs.clear();
    this.queues.clear();
    this.callouts.clear();
    this.hooks.clear();
    this.departures.clear();
    this.unread.clear();
    this.pages = null;
    this.warming = null;
  }
  frontmatterOf(file) { return this.written.get(file)?.frontmatter ?? this.app.metadataCache.getFileCache(file)?.frontmatter; }
  watch() {
    if (this.watching || this.disposed) return true;
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof this.plugin.registerEvent !== "function" || typeof cache?.on !== "function" || typeof vault?.on !== "function") return false;
    this.plugin.registerEvent(cache.on("changed", (file, data) => this.indexed(file, data)));
    this.plugin.registerEvent(cache.on("resolved", () => { if (!this.indexComplete) { this.indexComplete = true; this.pages = null; } }));
    this.plugin.registerEvent(vault.on("delete", file => { this.written.delete(file); this.pages?.delete(file); this.dropCallout(file?.path); }));
    this.plugin.registerEvent(vault.on("rename", (file, oldPath) => { this.dropCallout(oldPath); this.dropCallout(file?.path); }));
    this.watching = true;
    return true;
  }
  indexed(file, data) {
    if (this.disposed) return;
    const w = this.written.get(file);
    if (w && digest(data) !== w.replacedDigest) this.written.delete(file);
    const cand = isReviewCandidate(this.frontmatterOf(file));
    if (file?.path && typeof data === "string") {
      if (cand) this.rememberCallout(file.path, data);
      else this.dropCallout(file.path);
    }
    if (this.pages && file) { if (cand) this.pages.add(file); else this.pages.delete(file); }
    if (cand && this.callouts.get(file.path)?.decisionId) this.mendLater(file, this.describe(file), true);
  }
  dropCallout(p) {
    const id = this.callouts.get(p)?.decisionId, pages = this.hooks.get(id);
    this.callouts.delete(p);
    if (pages?.delete(p) && !pages.size) this.hooks.delete(id);
  }
  rememberCallout(p, text, { quiet = false } = {}) {
    if (this.disposed) return;
    const known = this.callouts.has(p), before = JSON.stringify(this.callouts.get(p) ?? null), callout = calloutOf(text);
    this.dropCallout(p);
    this.callouts.set(p, callout);
    const id = callout?.decisionId;
    if (id) this.hooks.set(id, (this.hooks.get(id) || new Set()).add(p));
    if (!quiet && known && JSON.stringify(callout) !== before) this.app.workspace?.trigger?.("orbit-reviews:changed", p);
  }
  rememberWrite(file, replaced, text) {
    const watching = this.watch(), fm = props.parse(text).frontmatter;
    if (watching) this.written.set(file, { frontmatter: fm, replacedDigest: digest(replaced) });
    this.rememberCallout(file.path, text, { quiet: true });
    if (watching && this.pages) { if (isReviewCandidate(fm)) this.pages.add(file); else this.pages.delete(file); }
  }
  pageFiles() {
    if (!this.pages) {
      const files = this.app.vault.getMarkdownFiles().filter(f => isReviewCandidate(this.frontmatterOf(f)));
      if (!this.watch() || !this.indexComplete) { this.warm(files); return files; }
      this.pages = new Set(files);
    }
    const files = [...this.pages].filter(f => f.extension === "md" && this.app.vault.getAbstractFileByPath(f.path) === f);
    this.warm(files);
    return files;
  }
  warm(files) {
    if (this.disposed || typeof this.app.vault.cachedRead !== "function") return;
    for (const f of files) if (!this.callouts.has(f.path)) this.unread.set(f.path, f);
    if (this.unread.size && !this.warming) this.warming = this.readUnread();
  }
  async readUnread() {
    try {
      while (this.unread.size && !this.disposed) {
        const found = [];
        for (const [path, file] of this.unread) {
          let text;
          try { text = await this.app.vault.cachedRead(file); } catch {}
          this.unread.delete(path);
          if (this.disposed) return;
          if (typeof text !== "string" || this.callouts.has(path) || this.app.vault.getAbstractFileByPath(path) !== file) continue;
          this.rememberCallout(path, text, { quiet: true });
          if (this.callouts.get(path)) found.push(path);
        }
        if (found.length) this.app.workspace?.trigger?.("orbit-reviews:changed", ...(found.length === 1 ? found : []));
      }
    } finally { this.warming = null; }
  }
  isAdmin(actor) { return Boolean(actor && (this.plugin.isAdmin?.(actor) || this.plugin.api?.isAdmin?.(actor))); }

  async settleEditors(file, diskText = null) {
    const base = diskText === null ? await this.app.vault.read(file) : diskText;
    if (hasUnsavedText(this.app.workspace?.getLeavesOfType?.("markdown") || [], file, base)) {
      throw refusal(t("The source editor has unsaved or newer text. Save it and refresh before a board/API edit."), "CONFLICT");
    }
    return base;
  }
  async ready() {
    await this.plugin.access?.ready?.();
    await this.plugin.currentRefresh?.();
    if (this.disposed || this.plugin.journalError || this.plugin.lastChecked === null) throw notReady();
  }
  async readFresh(file) {
    const p = file.path;
    if (!this.watching && typeof this.app.vault.cachedRead === "function" && typeof this.app.vault.getMarkdownFiles === "function") this.pageFiles();
    if (this.warming) await this.warming;
    for (let attempt = 0; attempt < 2; attempt++) {
      const raw = await this.app.vault.read(file), parsed = props.parse(raw);
      if (this.disposed || file.path !== p || this.file(p) !== file) break;
      if (parsed.refused) throw propsRefusal(p, parsed.refused);
      this.rememberCallout(p, raw, { quiet: true });
      const id = this.callouts.get(p)?.decisionId;
      if (!id || !this.plugin.api?.isCold?.("decision", id)) return { raw, parsed };
      if (!attempt) await this.thawDecision(id);
    }
    throw notReady();
  }
  allowed(p) {
    try { this.plugin.validateNotePath(p); } catch { return false; }
    return !archivedPath(p, this.app) && (this.plugin.workspaceService?.allowedSource?.(p) ?? true);
  }
  file(p) {
    const f = typeof p === "string" ? this.app.vault.getAbstractFileByPath(p) : null, isPage = f instanceof TFile && f.extension === "md";
    if (!isPage || !this.allowed(f.path)) throw Object.assign(new ReviewRefusal(t("This page is not available for review.")), { code: isPage ? "HIDDEN_PATH" : "NOT_FOUND" });
    return f;
  }
  locate(p) {
    const f = require("./path-moves")._p.at(this.app, p);
    return f instanceof TFile ? f.path : "";
  }
  placeOf(decision, candidate = "") {
    const { api } = this.plugin, holders = new Set(this.hooks.get(decision.id));
    if (candidate) holders.add(candidate);
    const reviewAt = p => { const id = this.callouts.get(p)?.decisionId; return id ? api.get("decision", id) : null; };
    const lastStepAt = d => Date.parse(this.latestAt(d)) || 0, lastEvent = d => this.latest(d)?.id || "", isApproved = d => replay(d, this.ballotsOf(d)).state === "approved";
    const isReviewed = p => { const file = this.app.vault.getAbstractFileByPath(p); return !this.app.metadataCache.getFileCache(file) || isReviewCandidate(this.frontmatterOf(file)); };
    return { ...pageOfReview(decision, [...holders], { moves: api.moves, lifecycle: api.documentLifecycle, locate: p => this.locate(p), reviewAt, lastStepAt, lastEvent, isApproved, isReviewed, wentOn: (own, commit, p) => this.wentOn(decision.id, own, commit, p) }), holders };
  }
  wentOn(id, own, commit, p) {
    const key = [id, own, commit, p].join("\0");
    if (!this.departures.has(key)) {
      this.departures.set(key, null);
      const read = this.readDeparture(key, id, [`${commit}^:${own}`, `${commit}:${own}`, `${commit}:${p}`]).finally(() => this.reading.delete(read));
      this.reading.add(read);
    }
    return this.departures.get(key);
  }
  async readDeparture(key, id, specs) {
    try {
      const texts = await this.plugin.moves.git.blobs(specs), [was, is, there] = specs.map(spec => { const text = texts.get(spec)?.text || ""; return { hasLine: calloutOf(text)?.decisionId === id, words: wordsBelow(text) }; });
      if (this.disposed) return;
      this.departures.set(key, heirOf({ was, is, there }));
      this.app.workspace?.trigger?.("orbit-reviews:changed");
    } catch { this.departures.delete(key); }
  }
  async settled(file, fm) {
    const look = () => this.describe(file, fm), info = look();
    if (!info?.isGuess) return info;
    await this.plugin.api?.moves?.current?.();
    look();
    await Promise.all(this.reading);
    return look();
  }
  decisionsByPage() {
    const api = this.plugin.api, pages = new Map(), guesses = new Set();
    let list = [];
    try { list = typeof api?.list === "function" ? api.list("decision") : []; } catch {}
    for (const d of list) {
      if (d.archived || !isReviewDecision(d.values)) continue;
      const { page: p, guesses: maybe } = this.placeOf(d), known = pages.get(p);
      for (const other of maybe) guesses.add(other);
      if (p && (!known || cmpTime(startedAt(d), startedAt(known)) > 0)) pages.set(p, d);
    }
    return { pages, guesses };
  }
  decisionOf(p, fm, byPage = null, calloutOverride = undefined) {
    const api = this.plugin.api, hook = (calloutOverride !== undefined ? calloutOverride : this.callouts.get(p))?.decisionId;
    const legacy = typeof fm?.orbit_review_decision === "string" ? fm.orbit_review_decision : "";
    for (const id of [hook, legacy]) {
      if (!id) continue;
      const d = api?.get?.("decision", id);
      if (!d || d.archived) continue;
      const { page, guesses } = this.placeOf(d, p), isGuess = guesses.includes(p);
      return page === p ? { decision: d, isGuess } : { copied: true, isGuess };
    }
    const { pages, guesses } = byPage || this.decisionsByPage();
    return { decision: pages.get(p) || null, isGuess: guesses.has(p) };
  }
  ballotsOf(d) {
    try {
      const api = this.plugin.api;
      if (typeof api?.decisionBallots === "function") return api.decisionBallots(d.id);
      return api.list("ballot").filter(b => b.values.decisionId === d.id);
    } catch { return []; }
  }
  rights(p, fm, info, actor, requester) {
    const doc = readDocument(this.app, p, fm);
    const edit = this.plugin.access?.can?.("edit", p, { actor, doc }) || { ok: true };
    const loading = doc.state === "loading" || ["loading", "unknown"].includes(edit.reason);
    const hardBlocked = loading || edit.reason === "protected" || !actor;
    const canEditPage = !hardBlocked && (edit.ok || !edit.enforced) && canEdit(doc, actor);
    const canReview = !hardBlocked && info.reviewers.includes(actor);
    const canRevise = !hardBlocked && canStepReview({ ...info, state: "changes-requested" }, "revised", actor, { requester, canEditPage });
    const owners = edit.owners?.length ? edit.owners : [doc.owner].filter(Boolean);
    const canRequest = !hardBlocked && canRequestReview(info, actor, { requester, canEditPage });
    return { hardBlocked, loading, owners, canEditPage, canReview, canRevise, canRequest };
  }
  signedIn(actor) {
    const now = this.plugin.getActor();
    if (!now) throw refusal(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."), "NOT_READY");
    if (actor && actor !== now) throw refusal(t(ACCOUNT_CHANGED), "CONFLICT");
    return now;
  }
  assertRequest(info, fm, actor) {
    if (this.disposed) throw notReady();
    this.signedIn(actor);
    const rights = this.rights(info.path, fm, info, actor, info.requester);
    if (rights.loading) throw notReady();
    if (rights.canRequest) return;
    const owners = rights.owners.map(login => `@${login}`).join(", ");
    const message = owners ? t("Ask {owners} or one of this page's reviewers to request a review; the page was not changed.", { owners })
      : t("Only reviewers and people who can edit this page can request a review; the page was not changed.");
    throw Object.assign(new Error(message), { code: "FORBIDDEN" });
  }
  describe(file, fm = this.frontmatterOf(file), byPage = null, calloutOverride = undefined) {
    const callout = calloutOverride !== undefined ? calloutOverride : this.callouts.get(file.path);
    if (callout === null && !legacyReview(fm)) return null;
    const { decision, copied, isGuess } = this.decisionOf(file.path, fm, byPage, callout);
    let held = 0;
    try { held = decision ? heldBallotsOf(this.plugin.api?.held?.(), decision.id) : 0; } catch {}
    const state = reviewState(fm, { decision, ballots: decision ? this.ballotsOf(decision) : [], callout, held });
    if (!state) return null;
    const isRewritten = state.state === "approved" && Boolean(decision && callout) && !legacyReview(fm) && callout.decisionId !== decision.id;
    const info = { ...(copied ? unboundReview(state) : isRewritten ? { ...state, state: "pending" } : state), ...(isGuess ? { isGuess } : {}) };
    const actor = this.plugin.getActor();
    let requester = "";
    try {
      const api = this.plugin.api, rec = info.decisionId ? api?.get("decision", info.decisionId) : null;
      requester = reviewRequester(info, rec, rec ? api.get("ballot", `${rec.id}--${rec.values?.owner}`) : null);
    } catch {}
    const { hardBlocked, canEditPage, canReview, canRevise, canRequest } = this.rights(file.path, fm, info, actor, requester);
    return {
      path: file.path, title: titleOf(file.path), ...info, callout: callout?.type || "", updated: file.stat?.mtime || 0,
      canReview, canRevise, canRequest, requester, waiting: waitsFor(info, actor, requester),
      next: info.incomplete ? [] : MOVES[info.state].filter(to => !hardBlocked && canStepReview(info, to, actor, { requester, canEditPage })),
    };
  }
  list() {
    const rows = [], byPage = this.decisionsByPage();
    for (const f of this.pageFiles()) {
      const fm = this.frontmatterOf(f);
      if (!isReviewCandidate(fm) || !this.allowed(f.path)) continue;
      const row = this.describe(f, fm, byPage);
      if (row) { rows.push(row); this.mendLater(f, row); }
    }
    return rows.sort((a, b) => b.updated - a.updated || a.path.localeCompare(b.path));
  }
  get(p) {
    const file = this.file(p), fm = this.frontmatterOf(file);
    if (isReviewCandidate(fm)) this.warm([file]);
    const row = this.describe(file, fm);
    if (!row) return null;
    const id = row.decisionId, api = this.plugin.api;
    if ((!legacyReview(fm) && !this.callouts.has(p)) || (id && (api?.isCold?.("decision", id) || !api?.get?.("decision", id)))) row.loading = true;
    return row;
  }
  check(p) { return this.enqueue(p, () => this.verify(p)); }
  async verify(p) {
    try {
      await this.ready();
      await this.plugin.api?.moves?.current?.();
      const file = this.file(p);
      const { parsed } = await this.readFresh(file);
      await this.settled(file, parsed.frontmatter);
      return this.checked(file, parsed.frontmatter);
    } catch (error) {
      throw notReady(error);
    }
  }
  checked(file, fm) {
    if (readDocument(this.app, file.path, fm).state === "loading") throw notReady();
    const row = this.describe(file, fm);
    if (!row) return { state: "none", decisionId: "", round: 0, incomplete: false, conflicted: false };
    const { state, decisionId, round } = row, api = this.plugin.api;
    const decision = decisionId ? api.get("decision", decisionId) : null;
    const live = decision && !decision.archived && isReviewDecision(decision.values) && !api.isCold?.("decision", decisionId);
    const { isSure, isUnclear } = live && state === "approved" ? this.placeOf(decision, file.path) : { isSure: true };
    if (!isSure) throw isUnclear ? unclearPage() : notReady();
    const ballots = live ? this.ballotsOf(decision) : [];
    const conflicted = [decision, ...ballots].some(r => Object.keys(r?.conflicts || {}).length > 0);
    const unverified = state === "approved" && (!live || !decision.history?.length || replay(decision, ballots).state !== state);
    return { state, decisionId, round, incomplete: Boolean(row.incomplete || (decisionId && !live) || unverified), conflicted };
  }
  pageOf(id) {
    if (typeof id !== "string" || !id || this.disposed) return "";
    const decision = this.plugin.api?.get?.("decision", id);
    if (!decision || !isReviewDecision(decision.values)) return "";
    if (!this.callouts.size && !this.warming) this.pageFiles();
    const { page: p, holders } = this.placeOf(decision);
    return holders.has(p) && this.locate(p) && this.allowed(p) ? p : "";
  }
  owns(p, id) {
    const decision = typeof id === "string" && !this.disposed ? this.plugin.api?.get?.("decision", id) : null;
    if (!decision || !isReviewDecision(decision.values)) return null;
    const { page, isSure, isElsewhere } = this.placeOf(decision, p);
    return (page === p && !isElsewhere) || (isSure ? false : null);
  }
  endOf(id) {
    const decision = typeof id === "string" && !this.disposed ? this.plugin.api?.get?.("decision", id) : null;
    return (decision && isReviewDecision(decision.values) && this.placeOf(decision).end) || null;
  }
  transition(p, to, { expected } = {}) { return this.move(this.plugin.getActor(), p, to, { expected }); }
  move(actor, p, to, options) { return this.enqueue(p, () => this.step(actor, p, to, options)); }
  enqueue(p, work) {
    const prev = this.queues.get(p) || Promise.resolve(), run = prev.catch(() => {}).then(work);
    this.queues.set(p, run);
    const drop = () => { if (this.queues.get(p) === run) this.queues.delete(p); };
    run.then(drop, drop);
    return run;
  }
  async request(p) {
    const actor = this.plugin.getActor(), info = await this.attach(actor, p, { propose: true });
    return info.state === "approved" ? this.move(actor, p, "pending", { expected: "approved", request: true }) : info;
  }
  refusedProperties(file, raw, patch = null) {
    const preview = planReview(raw, file.path, { patch });
    if (preview.refused) throw propsRefusal(file.path, preview.refused);
  }

  async step(pressedBy, p, to, { expected, request = false } = {}) {
    await this.ready();
    const actor = this.signedIn(pressedBy), file = this.file(p);
    let { raw, parsed } = await this.readFresh(file);
    await this.settleEditors(file, raw);
    const info = await this.settled(file, parsed.frontmatter);
    if (!info) throw new Error(t("This page is not under review."));
    if (info.isGuess) throw notReady();
    if (info.incomplete) throw new Error(t(HELD_VERDICT_TEXT));
    if (expected && info.state !== expected) throw refusal(t("This review changed. Review the page again before choosing."), "CONFLICT");
    if (!MOVES[info.state].includes(to)) throw refusal(t("This review step is not available now."), "CONFLICT");
    if (!info.next.includes(to)) throw refusal(t(VERDICTS.includes(to) ? "Only the page's reviewers can approve, request changes or reopen it." : "You cannot edit this page."), "FORBIDDEN");
    const writeLegacy = legacyReview(parsed.frontmatter);
    this.refusedProperties(file, raw, writeLegacy ? legacyPatch(to, info.round, info.decisionId || newId()) : null);
    const decision = await this.reopened(await this.decisionFor(info, actor, { propose: request, vote: Boolean(CHOICES[to]) }), info, actor), decisionId = decision.id;
    if (CHOICES[to] && this.callouts.get(p)?.decisionId !== decisionId) {
      const restart = Boolean(!info.decisionId && this.callouts.get(p)?.decisionId), standing = replay(decision, this.ballotsOf(decision));
      raw = await this.rewrite(file, fm => { this.signedIn(actor); return reviewAttachment(fm, standing, decisionId, restart); }, raw);
    }
    await this.verdict(decisionId, to, actor);
    const buildChange = fm => {
      this.signedIn(actor);
      const cur = this.describe(file, fm), leg = legacyReview(fm);
      if (cur && !MOVES[cur.state].includes(to) && cur.state !== to) throw new Error(t("This review changed. Review the page again before choosing."));
      return { banner: bannerLine(to, reviewersOf(fm), actor, decisionId, { legacy: leg }), patch: leg ? legacyPatch(to, (cur || info).round, decisionId) : null };
    };
    let row;
    try {
      const nextText = await this.rewrite(file, buildChange, raw);
      row = this.describe(file, props.parse(nextText).frontmatter);
    } catch (error) {
      const decision = this.plugin.api.get("decision", decisionId);
      const proof = decision && replay(decision, this.ballotsOf(decision));
      if (!decision?.history?.length || proof.state !== to || proof.by !== actor) throw error;
      const current = this.describe(file, parsed.frontmatter);
      row = current?.decisionId === decisionId && current.state === to ? { ...current, bannerPending: true }
        : { ...info, ...proof, decisionId, bannerPending: true, next: [], waiting: waitsFor({ ...info, ...proof }, actor, info.requester) };
      if (!this.disposed) {
        this.mendLater(file, row, true, writeLegacy ? { stamp: digest(raw), actor, to } : null);
        new Notice(t("Your review was recorded. Orbit will retry updating the banner without replacing your edits."));
      }
    }
    if (!this.disposed) {
      this.app.workspace.trigger("orbit-reviews:changed", file.path);
      this.app.workspace.trigger("orbit-collab:changed");
    }
    return row || { ...info, state: to, decisionId, next: MOVES[to] };
  }
  mendLater(file, row, saved = false, legacy = null) {
    const p = file.path;
    if (this.disposed || this.repairs.has(p) || !row?.canRequest || (!legacy && !staleBanner(row, this.callouts.get(p), this.plugin.getActor()))) return;
    if (!saved && Date.now() < this.tried.get(file)) return;
    const timer = setTimeout(() => {
      this.tried.set(file, Date.now() + RETRY_MS);
      this.enqueue(p, () => this.mend(p, file, row.decisionId, legacy))
        .catch(error => this.plugin.logger?.warn?.("review.banner-deferred", { error: error.message }))
        .finally(() => this.repairs.delete(p));
    }, 0);
    this.repairs.set(p, timer);
  }
  async mend(p, file, id, legacy) {
    if (this.disposed || this.file(p) !== file) return;
    await this.plugin.access?.ready?.();
    await (this.plugin.refresh?.() ?? this.plugin.currentRefresh?.());
    if (this.disposed || this.plugin.journalError || this.file(p) !== file) return;
    const { raw, parsed } = await this.readFresh(file);
    const change = fm => {
      const row = this.describe(file, fm), actor = this.plugin.getActor();
      if (this.disposed || file.path !== p || row?.decisionId !== id || !row.canRequest || row.incomplete) return null;
      if (legacy) {
        if (!legacyReview(fm) || digest(raw) !== legacy.stamp || actor !== legacy.actor || !row.next.includes(legacy.to)) return null;
        const decision = this.plugin.api.get("decision", id), proof = decision && replay(decision, this.ballotsOf(decision));
        if (proof?.state !== legacy.to || proof.by !== actor) return null;
        return { banner: bannerLine(proof.state, row.reviewers, actor, id, { legacy: true }), patch: legacyPatch(proof.state, row.round, id) };
      }
      if (!staleBanner(row, readCallout(raw), actor) || (CHOICES[row.state] ? !row.canReview : row.state === "revised" && !row.canRevise)) return null;
      return { banner: bannerLine(row.state, row.reviewers, actor, id) };
    };
    if (!change(parsed.frontmatter)) return;
    await this.rewrite(file, fm => {
      const update = change(fm);
      if (!update) throw new Error(t("This review changed. Review the page again before choosing."));
      return update;
    }, raw);
    if (!this.disposed) this.app.workspace.trigger("orbit-reviews:changed", p);
  }

  async rewrite(file, change, expectedRaw = null) {
    const p = file.path, expectedDigest = expectedRaw === null ? null : digest(expectedRaw);
    let written = "", replaced = "";
    await rewriteNote(this.app, file, raw => {
      replaced = raw;
      if (this.disposed || this.file(p) !== file || (expectedDigest && digest(raw) !== expectedDigest)) throw refusal(t("This review changed. Review the page again before choosing."), "CONFLICT");
      const read = props.parse(raw);
      const res = read.refused ? read : planReview(raw, p, change(read.frontmatter));
      if (res.refused) throw propsRefusal(file.path, res.refused);
      written = res.text;
      return written;
    });
    this.rememberWrite(file, replaced, written);
    return written;
  }

  ensureDecision(p, options) { return this.attach(this.plugin.getActor(), p, options); }
  attach(askedBy, p, { propose = false } = {}) {
    return this.enqueue(p, async () => {
      await this.ready();
      const actor = propose ? this.signedIn(askedBy) : askedBy || this.plugin.getActor(), file = this.file(p), { raw, parsed } = await this.readFresh(file);
      const existingInfo = await this.settled(file, parsed.frontmatter);
      const info = existingInfo || (isReviewCandidate(parsed.frontmatter) ? this.describe(file, parsed.frontmatter, null, PENDING_CALLOUT) : null);
      if (!info) throw new Error(t("This page is not under review."));
      const callout = this.callouts.get(p), attached = info.decisionId && callout?.decisionId === info.decisionId && this.plugin.api.get("decision", info.decisionId);
      if (!propose && attached && !attached.archived) return info;
      if (info.isGuess) throw notReady();
      this.assertRequest(info, parsed.frontmatter, actor);
      await this.settleEditors(file, raw);
      this.refusedProperties(file, raw);
      const beforeWrite = async () => {
        if (this.file(p) !== file || await this.app.vault.read(file) !== raw) throw new Error(t("This review changed. Review the page again before choosing."));
        this.assertRequest(info, parsed.frontmatter, actor);
      };
      const decision = await this.reopened(await this.decisionFor(info, actor, { propose, beforeWrite }), info, actor, beforeWrite);
      if (!existingInfo || decision.id !== info.decisionId || callout?.decisionId !== decision.id) {
        const restart = Boolean(!info.decisionId && callout?.decisionId);
        const nextText = await this.rewrite(file, fm => {
          this.assertRequest(info, fm, actor);
          return reviewAttachment(fm, info, decision.id, restart);
        }, raw);
        if (!this.disposed) this.app.workspace.trigger("orbit-reviews:changed", file.path);
        return this.describe(file, props.parse(nextText).frontmatter) || { ...info, decisionId: decision.id };
      }
      if (!this.disposed) this.app.workspace.trigger("orbit-reviews:changed", file.path);
      return info;
    });
  }

  async thawDecision(id) { const api = this.plugin.api; if (id && api?.isCold?.("decision", id)) await api.thaw({ keys: [`decision/${id}`] }); }
  async decisionFor(info, actor, { propose = false, vote = false, beforeWrite = null } = {}) {
    await this.thawDecision(info.decisionId);
    this.signedIn(actor);
    const api = this.plugin.api, existing = info.decisionId ? api.get("decision", info.decisionId) : null;
    const replace = vote && existing && !existing.archived && (missingReviewer(existing.values?.eligible, info.reviewers, actor) || this.placeOf(existing, info.path).isElsewhere);
    if (existing && !existing.archived && !replace) return existing;
    const requester = replace ? info.requester : propose ? actor : "";
    const marks = replace ? require("../orbit-core/collab/review-replay").standingMarks(info, existing, this.ballotsOf(existing)) : "";
    const link = info.path.replace(/\.md$/i, ""), suffix = requester ? ` · @${requester}` : "";
    const rationale = `审阅 [[${link}|${info.title}]]${marks}${suffix}`;
    if (replace) {
      const next = this.decisionsByPage().pages.get(info.path);
      if (next && next.id !== existing.id && next.values.owner === actor && next.values.status === "open" && next.values.rationale === rationale
        && next.values.eligible?.join(",") === info.reviewers.join(",") && !this.ballotsOf(next).length) return next;
    }
    const id = newId(), before = replace ? Date.parse(this.latestAt(existing)) || 0 : 0;
    return api.mutate("decision", id, {
      title: `审阅：${info.title}`.slice(0, 300), options: OPTIONS.map(o => ({ ...o })), mode: "single",
      allowOther: false, eligible: info.reviewers, quorum: 1, closesAt: "", status: "open", outcome: "",
      rationale, taskId: "", priority: "none",
    }, { expectedHeads: [], beforeWrite, notBefore: Math.max(before, vacatedAt(info.path, { moves: api.moves, lifecycle: api.documentLifecycle })) });
  }
  async reopened(decision, info, actor, beforeWrite = null) {
    if (info.state !== "pending" || replay(decision, this.ballotsOf(decision)).state !== "approved") return decision;
    await beforeWrite?.();
    await this.verdict(decision.id, "pending", actor);
    return this.plugin.api.get("decision", decision.id);
  }
  latest(decision) {
    let last;
    for (const rec of [decision, ...this.ballotsOf(decision)]) for (const e of rec.history || []) if (e.at && (!last || cmpTime(e.at, last.at) > 0)) last = e;
    return last;
  }
  latestAt(decision) { return this.latest(decision)?.at; }
  moveDecision(decision, patch, actor) {
    this.signedIn(actor);
    const { conflicts = {}, values = {} } = decision, others = Object.keys(conflicts).filter(f => !Object.hasOwn(patch, f));
    if (others.length && values.owner !== actor && !this.isAdmin(actor)) {
      throw require("../orbit-core/runtime/error-text").memberError(t("Two devices changed other fields of this page's review decision at the same time. @{owner} or a maintainer can settle them in the decision; your step was not recorded.", { owner: values.owner }));
    }
    const settled = Object.fromEntries(others.map(f => [f, newestValue(conflicts[f])]));
    return this.plugin.api.mutate("decision", decision.id, { ...settled, ...patch }, { expectedHeads: decision.heads, resolve: true, notBefore: this.latestAt(decision) });
  }
  async verdict(id, to, actor) {
    const api = this.plugin.api, choice = CHOICES[to];
    let decision = api.get("decision", id) || { id, values: { status: "open" } };
    const says = replay(decision, this.ballotsOf(decision)).state, clear = !Object.keys(decision.conflicts || {}).length, status = decision.values?.status;
    if (choice && clear && status === "closed" && says === to) return id;
    if (!clear || status !== "open" || (!choice && !["pending", "revised"].includes(says))) decision = await this.moveDecision(decision, { status: "open", outcome: "" }, actor);
    if (!choice) return id;
    this.signedIn(actor);
    const ballotId = `${id}--${actor}`, ballot = api.get("ballot", ballotId), notBefore = Math.max(Date.parse(this.latestAt(decision)) || 0, this.placeOf(decision).began);
    await api.mutate("ballot", ballotId, { decisionId: id, choices: [choice], otherText: "", withdrawn: false }, { expectedHeads: ballot?.heads || [], resolve: true, notBefore });
    await this.moveDecision(decision, { status: "closed", outcome: choice }, actor);
    return id;
  }

  async timeline(p) {
    const file = this.file(p), info = this.describe(file), events = [], notes = [], api = this.plugin.api;
    let git = null;
    try {
      const { GitHistory, gitBinary } = gitHist();
      git = new GitHistory({ root: this.app.vault.adapter.getBasePath?.(), gitPath: await gitBinary(this.app) });
      if (!(await git.available())) throw new Error(t("The vault is not a Git repository with commits."));
      const commits = (await git.fileLog(file.path, 80)).reverse();
      const texts = await git.blobs(commits.filter(c => c.path).map(c => `${c.sha}:${c.path}`));
      let prev = "";
      for (const c of commits) {
        const text = texts.get(`${c.sha}:${c.path}`)?.text;
        let state = prev;
        if (typeof text === "string") {
          try { const fm = splitFrontmatter(text, parseYaml).properties; state = legacyReview(fm) ? reviewState(fm)?.state || "" : readCallout(text)?.state || ""; }
          catch { state = prev; }
        }
        events.push({ type: "commit", at: c.at, actor: c.login || "", email: c.login ? "" : c.email, sha: c.sha, subject: c.subject, added: c.added, removed: c.removed, assisted: c.assisted, path: c.path });
        if (state !== prev) events.push({ type: "state", at: c.at, actor: c.login || "", from: prev, to: state, sha: c.sha });
        prev = state;
      }
    } catch (e) { notes.push(e.message); }
    finally { try { git?.dispose(); } catch {} }
    try { await this.thawDecision(info?.decisionId); } catch (e) { notes.push(e.message); }
    const decision = info?.decisionId ? api.get("decision", info.decisionId) : null;
    if (decision) {
      for (const ev of decision.history || []) {
        const patch = ev.patch || {}, actor = ev.by || ev.actor, admin = Boolean(ev.by) || ev.admin === true, at = Date.parse(ev.at) || 0;
        if (!ev.parents?.length) events.push({ type: "decision", at, actor, step: "created" });
        else if (patch.status === "closed") events.push({ type: "decision", at, actor, admin, step: "closed", outcome: patch.outcome || decision.values.outcome || "" });
        else if (patch.status === "open") events.push({ type: "decision", at, actor, admin, step: "reopened" });
      }
      for (const b of this.ballotsOf(decision)) {
        for (const ev of b.history || []) {
          if (!Object.hasOwn(ev.patch || {}, "choices") && !Object.hasOwn(ev.patch || {}, "withdrawn")) continue;
          const choice = ev.patch.withdrawn ? "" : (ev.patch.choices || b.values.choices || [])[0] || "";
          events.push({ type: "verdict", at: Date.parse(ev.at) || 0, actor: ev.actor, choice });
        }
      }
    }
    const { reviewRoots } = require("../orbit-core/collab/history-paths");
    const comments = api.list("comment"), roots = reviewRoots(api, comments, file.path);
    for (const r of comments) {
      const root = roots.get(r.values.documentId);
      if (!root || r.values.deleted) continue;
      events.push({
        type: "comment", at: Date.parse(r.history?.[0]?.at || "") || 0, actor: r.values.owner, id: r.id,
        reply: Boolean(r.values.parentId), text: String(r.values.text || "").replace(/\s+/g, " ").trim().slice(0, 160), resolved: Boolean(root.values.resolved),
      });
    }
    events.sort((a, b) => a.at - b.at);
    const reviewers = info?.reviewers || [], seen = [...new Set(events.map(e => e.actor).filter(Boolean))];
    return { path: file.path, title: titleOf(file.path), review: info, events, lanes: [...seen.filter(l => !reviewers.includes(l)), ...reviewers], notes };
  }
}

module.exports = { ReviewService };
