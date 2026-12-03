"use strict";
const { createHash } = require("node:crypto");
const { TFile, parseYaml } = require("obsidian");
const { archivedPath, splitFrontmatter } = require("./markdown");
const { newId } = require("../orbit-core/runtime/ids");
const { canEdit } = require("./permissions");
const { documentPolicy } = require("./document-metadata");
const props = require("./properties");
const { GitHistory, gitBinary } = require("./git-history");
const { t } = require("../orbit-core/runtime/i18n");
const { isReviewDecision } = require("../orbit-core/collab/core-constants");
const { reviewState, reviewersOf, legacyReview, legacyPatch, readCallout, reviewRequester, waitsFor, canStepReview, bannerLine, withBanner, MOVES, VERDICTS, OPTIONS, HELD_VERDICT_TEXT } = require("./review-state");
const { heldBallotsOf } = require("../orbit-core/collab/decisions-tally");

const titleOf = path => String(path).split("/").at(-1).replace(/\.md$/i, "");
const normalizeText = text => String(text ?? "").replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
const digest = text => createHash("sha256").update(normalizeText(text)).digest("hex");
const isReviewCandidate = frontmatter => reviewersOf(frontmatter).length > 0;
const linkedPath = rationale => {
  const link = /\[\[([^\]|#]+)/.exec(String(rationale || ""))?.[1]?.trim();
  return link ? (/\.md$/i.test(link) ? link : `${link}.md`) : "";
};
const startedAt = record => String(record?.history?.[0]?.at || "");

class ReviewService {
  constructor(plugin) {
    this.plugin = plugin; this.app = plugin.app; this.queues = new Map(); this.written = new WeakMap(); this.pages = null; this.watching = false; this.indexComplete = false;
    this.callouts = new Map(); this.warming = null;
  }

  frontmatterOf(file) {
    const written = this.written.get(file);
    return written ? written.frontmatter : this.app.metadataCache.getFileCache(file)?.frontmatter;
  }
  watch() {
    if (this.watching) return true;
    const cache = this.app.metadataCache, vault = this.app.vault;
    if (typeof this.plugin.registerEvent !== "function" || typeof cache?.on !== "function" || typeof vault?.on !== "function") return false;
    this.plugin.registerEvent(cache.on("changed", (file, data) => this.indexed(file, data)));
    this.plugin.registerEvent(cache.on("resolved", () => { if (!this.indexComplete) { this.indexComplete = true; this.pages = null; } }));
    this.plugin.registerEvent(vault.on("delete", file => { this.written.delete(file); this.pages?.delete(file); this.callouts.delete(file?.path); }));
    this.plugin.registerEvent(vault.on("rename", (file, oldPath) => { this.callouts.delete(oldPath); this.callouts.delete(file?.path); }));
    this.watching = true;
    return true;
  }
  indexed(file, data) {
    const written = this.written.get(file);
    if (written && digest(data) !== written.replacedDigest) this.written.delete(file);
    const candidate = isReviewCandidate(this.frontmatterOf(file));
    if (file?.path && typeof data === "string") {
      if (candidate) this.rememberCallout(file.path, data);
      else this.callouts.delete(file.path);
    }
    if (!this.pages || !file) return;
    if (candidate) this.pages.add(file);
    else this.pages.delete(file);
  }
  rememberCallout(path, text, { quiet = false } = {}) {
    const known = this.callouts.has(path), before = JSON.stringify(this.callouts.get(path) ?? null), callout = readCallout(text);
    this.callouts.set(path, callout);
    if (!quiet && known && JSON.stringify(callout) !== before) this.app.workspace?.trigger?.("orbit-reviews:changed", path);
  }
  rememberWrite(file, replaced, text) {
    const watching = this.watch(), frontmatter = props.parse(text).frontmatter;
    if (watching) this.written.set(file, { frontmatter, replacedDigest: digest(replaced) });
    this.rememberCallout(file.path, text, { quiet: true });
    if (!watching || !this.pages) return;
    if (isReviewCandidate(frontmatter)) this.pages.add(file);
    else this.pages.delete(file);
  }
  pageFiles() {
    if (!this.pages) {
      const files = this.app.vault.getMarkdownFiles().filter(file => isReviewCandidate(this.frontmatterOf(file)));
      if (!this.watch() || !this.indexComplete) { this.warm(files); return files; }
      this.pages = new Set(files);
    }
    const files = [...this.pages].filter(file => file.extension === "md" && this.app.vault.getAbstractFileByPath(file.path) === file);
    this.warm(files);
    return files;
  }
  warm(files) {
    const unknown = files.filter(file => !this.callouts.has(file.path));
    if (!unknown.length || this.warming || typeof this.app.vault.cachedRead !== "function") return;
    this.warming = (async () => {
      let found = false;
      for (const file of unknown) {
        try { this.rememberCallout(file.path, await this.app.vault.cachedRead(file)); found ||= Boolean(this.callouts.get(file.path)); } catch { this.callouts.set(file.path, undefined); }
      }
      if (found) this.app.workspace?.trigger?.("orbit-reviews:changed");
    })().finally(() => { this.warming = null; });
  }

  isAdmin(actor) { return Boolean(actor && (this.plugin.isAdmin?.(actor) || this.plugin.api?.isAdmin?.(actor))); }

  async settleEditors(file, diskText = null) {
    const base = diskText === null ? await this.app.vault.read(file) : diskText;
    const expected = digest(base);
    for (const leaf of this.app.workspace?.getLeavesOfType?.("markdown") || []) {
      const view = leaf?.view;
      if (view?.file?.path !== file.path || typeof view.editor?.getValue !== "function") continue;
      if (digest(view.editor.getValue()) !== expected) {
        throw new Error(t("The source editor has unsaved or newer text. Save it and refresh before a board/API edit."));
      }
    }
    return base;
  }

  async readFresh(file) {
    const raw = await this.app.vault.read(file);
    const parsed = props.parse(raw);
    if (parsed.refused) {
      throw new Error(t("The properties of {path} were left as they are because of {reason}. Fix them by hand.", {
        path: file.path, reason: t(props.REFUSALS[parsed.refused] || props.REFUSALS.syntax) }));
    }
    this.rememberCallout(file.path, raw, { quiet: true });
    return { raw, parsed };
  }

  allowed(path) {
    try { this.plugin.validateNotePath(path); } catch { return false; }
    return !archivedPath(path, this.app) && (this.plugin.workspaceService?.allowedSource?.(path) ?? true);
  }
  file(path) {
    const file = typeof path === "string" ? this.app.vault.getAbstractFileByPath(path) : null;
    if (!(file instanceof TFile) || file.extension !== "md" || !this.allowed(file.path)) throw new Error(t("This page is not available for review."));
    return file;
  }
  decisionsByPage() {
    const api = this.plugin.api, pages = new Map();
    let decisions = [];
    try { decisions = typeof api?.list === "function" ? api.list("decision") : []; } catch { decisions = []; }
    for (const decision of decisions) {
      if (decision.archived || !isReviewDecision(decision.values)) continue;
      let path = linkedPath(decision.values.rationale);
      if (!path) continue;
      try { path = api.moves?.resolve?.(path) || path; } catch {}
      const known = pages.get(path);
      if (!known || startedAt(decision) > startedAt(known)) pages.set(path, decision);
    }
    return pages;
  }
  decisionOf(path, frontmatter, byPage = null) {
    const api = this.plugin.api, hook = this.callouts.get(path)?.decisionId;
    const legacy = typeof frontmatter?.orbit_review_decision === "string" ? frontmatter.orbit_review_decision : "";
    for (const id of [hook, legacy]) {
      if (!id) continue;
      try { const decision = api?.get?.("decision", id); if (decision && !decision.archived) return decision; } catch {}
    }
    return (byPage || this.decisionsByPage()).get(path) || null;
  }
  ballotsOf(decision) {
    try { return this.plugin.api.list("ballot").filter(ballot => ballot.values.decisionId === decision.id); } catch { return []; }
  }
  describe(file, frontmatter = this.frontmatterOf(file), byPage = null) {
    const callout = this.callouts.get(file.path);
    if (callout === null && !legacyReview(frontmatter)) return null;
    const decision = this.decisionOf(file.path, frontmatter, byPage);
    let held = 0;
    try { held = decision ? heldBallotsOf(this.plugin.api?.held?.(), decision.id) : 0; } catch { held = 0; }
    const info = reviewState(frontmatter, { decision, ballots: decision ? this.ballotsOf(decision) : [], callout, held });
    if (!info) return null;
    info.authors = info.authors.filter(login => login !== props.AGENT_ID);
    const actor = this.plugin.getActor();
    let requester = "";
    try {
      const api = this.plugin.api, record = info.decisionId ? api?.get("decision", info.decisionId) : null;
      requester = reviewRequester(info, record, record ? api.get("ballot", `${record.id}--${record.values?.owner}`) : null);
    } catch { requester = ""; }
    const doc = documentPolicy(frontmatter || {}, "team");
    const editCheck = this.plugin.access?.can ? this.plugin.access.can("edit", file.path, { actor, doc: { ...doc.values, assignees: doc.assignees } }) : { ok: true, enforced: false };
    const hardBlocked = ["protected", "loading", "unknown"].includes(editCheck.reason);
    const canEditPage = Boolean(actor) && !hardBlocked && (editCheck.ok || !editCheck.enforced) && canEdit(doc, actor);
    const canReview = Boolean(actor) && !hardBlocked && info.reviewers.includes(actor);
    const canRevise = Boolean(actor) && !hardBlocked && canStepReview({ ...info, state: "changes-requested" }, "revised", actor, { requester, canEditPage });
    const canRequest = Boolean(actor) && !hardBlocked && (canReview || canRevise || canEditPage);
    return { path: file.path, title: titleOf(file.path), ...info, callout: callout?.type || "", updated: file.stat?.mtime || 0, canReview, canRevise, canRequest, requester,
      waiting: waitsFor(info, actor, requester), next: info.incomplete ? [] : MOVES[info.state].filter(to => !hardBlocked && canStepReview(info, to, actor, { requester, canEditPage })) };
  }
  list() {
    const rows = [], byPage = this.decisionsByPage();
    for (const file of this.pageFiles()) {
      const frontmatter = this.frontmatterOf(file);
      if (!isReviewCandidate(frontmatter) || !this.allowed(file.path)) continue;
      const row = this.describe(file, frontmatter, byPage);
      if (row) rows.push(row);
    }
    return rows.sort((a, b) => b.updated - a.updated || a.path.localeCompare(b.path));
  }
  get(path) { return this.describe(this.file(path)); }

  transition(path, to, { expected, request = false } = {}) {
    return this.enqueue(path, () => this.step(path, to, expected, request));
  }
  enqueue(path, work) {
    const previous = this.queues.get(path) || Promise.resolve();
    const run = previous.catch(() => {}).then(work);
    this.queues.set(path, run);
    const forget = () => { if (this.queues.get(path) === run) this.queues.delete(path); };
    run.then(forget, forget);
    return run;
  }
  async request(path) {
    const info = await this.ensureDecision(path, { propose: true });
    return info.state === "approved" ? this.transition(path, "pending", { expected: "approved", request: true }) : info;
  }
  refusedProperties(file, raw) {
    const extension = this.plugin.extension;
    const preview = props.plan(raw, { path: file.path, section: extension?.sectionOf?.(file.path) ?? null, location: extension?.locationOf?.(file.path) ?? null });
    if (preview.refused) {
      throw new Error(t("The properties of {path} were left as they are because of {reason}. Fix them by hand.", {
        path: file.path, reason: t(props.REFUSALS[preview.refused] || props.REFUSALS.syntax) }));
    }
  }
  async step(path, to, expected, request = false) {
    await this.plugin.access?.ready?.();
    const actor = this.plugin.getActor();
    if (!actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    const file = this.file(path);
    const { raw, parsed } = await this.readFresh(file);
    await this.settleEditors(file, raw);
    const info = this.describe(file, parsed.frontmatter);
    if (!info) throw new Error(t("This page is not under review."));
    if (info.incomplete) throw new Error(t(HELD_VERDICT_TEXT));
    if (expected && info.state !== expected) throw new Error(t("This review changed. Review the page again before choosing."));
    if (!MOVES[info.state].includes(to)) throw new Error(t("This review step is not available now."));
    if (!info.next.includes(to)) throw new Error(t(VERDICTS.includes(to) ? "Only the page's reviewers can approve, request changes or reopen it." : "You cannot edit this page."));
    this.refusedProperties(file, raw);
    const decisionId = await this.verdict(info, to, actor, { propose: Boolean(request) });
    const nextText = await this.rewrite(file, frontmatter => {
      const current = this.describe(file, frontmatter), legacy = legacyReview(frontmatter);
      if (current && !MOVES[current.state].includes(to) && current.state !== to) throw new Error(t("This review changed. Review the page again before choosing."));
      return { banner: bannerLine(to, reviewersOf(frontmatter), actor, decisionId, { legacy }),
        patch: legacy ? legacyPatch(to, (current || info).round, decisionId) : null };
    }, raw);
    this.app.workspace.trigger("orbit-reviews:changed", file.path);
    this.app.workspace.trigger("orbit-collab:changed");
    const fresh = props.parse(nextText).frontmatter;
    return this.describe(file, fresh) || { ...info, state: to, decisionId, next: MOVES[to] };
  }
  async rewrite(file, change, expectedRaw = null) {
    await this.settleEditors(file, expectedRaw);
    const expectedDigest = expectedRaw === null ? null : digest(expectedRaw);
    const extension = this.plugin.extension, path = file.path;
    const options = { path, section: extension?.sectionOf?.(path) ?? null, location: extension?.locationOf?.(path) ?? null };
    let written = "", replaced = "";
    await this.app.vault.process(file, raw => {
      replaced = raw;
      if (expectedDigest && digest(raw) !== expectedDigest) throw new Error(t("This review changed. Review the page again before choosing."));
      const read = props.parse(raw);
      const { banner, patch = null } = read.refused ? {} : change(read.frontmatter);
      const result = read.refused ? read : props.plan(raw, { ...options, patch });
      if (result.refused) throw new Error(t("The properties of {path} were left as they are because of {reason}. Fix them by hand.", { path, reason: t(props.REFUSALS[result.refused] || props.REFUSALS.syntax) }));
      written = banner !== undefined ? withBanner(result.text, banner) : result.text;
      return written;
    });
    this.rememberWrite(file, replaced, written);
    return written;
  }
  ensureDecision(path, { propose = false } = {}) {
    return this.enqueue(path, async () => {
      await this.plugin.access?.ready?.();
      const actor = this.plugin.getActor();
      if (propose && !actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
      const file = this.file(path);
      const { raw, parsed } = await this.readFresh(file);
      await this.settleEditors(file, raw);
      const info = this.describe(file, parsed.frontmatter) || this.started(file, parsed.frontmatter);
      if (!info) throw new Error(t("This page is not under review."));
      if (propose && !info.canRequest) throw new Error(t("Only the page's reviewers can approve, request changes or reopen it."));
      this.refusedProperties(file, raw);
      const decision = await this.decisionFor(info, { propose });
      const callout = this.callouts.get(file.path), legacy = legacyReview(parsed.frontmatter);
      if (decision.id !== info.decisionId || (!legacy && callout?.decisionId !== decision.id)) {
        const nextText = await this.rewrite(file, frontmatter => legacyReview(frontmatter)
          ? { patch: { orbit_review_decision: decision.id } }
          : { banner: bannerLine(info.state, reviewersOf(frontmatter), "", decision.id) }, raw);
        this.app.workspace.trigger("orbit-reviews:changed", file.path);
        return this.describe(file, props.parse(nextText).frontmatter) || { ...info, decisionId: decision.id };
      }
      this.app.workspace.trigger("orbit-reviews:changed", file.path);
      return info;
    });
  }
  started(file, frontmatter) {
    if (!isReviewCandidate(frontmatter)) return null;
    this.callouts.set(file.path, { type: "danger", state: "pending", decisionId: "", line: "" });
    return this.describe(file, frontmatter);
  }
  async thawDecision(id) {
    const api = this.plugin.api;
    if (id && api?.isCold?.("decision", id)) await api.thaw({ keys: [`decision/${id}`] });
  }
  async decisionFor(info, { propose = false } = {}) {
    await this.thawDecision(info.decisionId);
    const api = this.plugin.api, actor = this.plugin.getActor(), existing = info.decisionId ? api.get("decision", info.decisionId) : null;
    if (existing && !existing.archived) {
      if (Object.keys(existing.conflicts || {}).length) throw new Error(t("The review decision has conflicts. Resolve them in the decision first."));
      return existing;
    }
    const id = newId(), link = info.path.replace(/\.md$/i, "");
    const suffix = propose && actor ? ` · @${actor}` : "";
    return api.mutate("decision", id, { title: `审阅：${info.title}`.slice(0, 300), options: OPTIONS.map(option => ({ ...option })), mode: "single",
      allowOther: false, eligible: info.reviewers, quorum: 1, closesAt: "", status: "open", outcome: "", rationale: `审阅 [[${link}|${info.title}]]${suffix}`, taskId: "", priority: "none" },
    { expectedHeads: [] });
  }
  async reopen(decision) {
    const api = this.plugin.api, current = api.get("decision", decision.id) || decision;
    if (current.values?.status === "open") return current;
    return api.mutate("decision", decision.id, { status: "open", outcome: "" }, { expectedHeads: current.heads });
  }
  async verdict(info, to, actor, { propose = false } = {}) {
    const api = this.plugin.api;
    let decision = await this.decisionFor(info, { propose });
    if (to === "revised") {
      const current = api.get("decision", decision.id) || decision;
      if (current.values?.status === "open") {
        try { decision = await api.mutate("decision", decision.id, { status: "closed", outcome: "revise" }, { expectedHeads: current.heads }); } catch { return decision.id; }
      }
      await this.reopen(decision);
      return decision.id;
    }
    if (to === "pending") { await this.reopen(decision); return decision.id; }
    if (decision.values.status !== "open") {
      if (to === "approved" && decision.values.outcome === "approve") return decision.id;
      decision = await this.reopen(decision);
    }
    const choice = to === "approved" ? "approve" : "revise", ballotId = `${decision.id}--${actor}`, ballot = api.get("ballot", ballotId);
    await api.mutate("ballot", ballotId, { decisionId: decision.id, choices: [choice], otherText: "", withdrawn: false }, { expectedHeads: ballot?.heads || [] });
    const current = api.get("decision", decision.id);
    if (current && current.values?.status !== "closed") {
      await api.mutate("decision", decision.id, { status: "closed", outcome: choice }, { expectedHeads: current.heads });
    }
    return decision.id;
  }

  async timeline(path) {
    const file = this.file(path), info = this.describe(file), events = [], notes = [];
    const api = this.plugin.api;
    let git = null;
    try {
      const root = this.app.vault.adapter.getBasePath?.();
      git = new GitHistory({ root, gitPath: await gitBinary(this.app) });
      if (!(await git.available())) throw new Error(t("The vault is not a Git repository with commits."));
      const commits = (await git.fileLog(file.path, 80)).reverse();
      const texts = await git.blobs(commits.filter(commit => commit.path).map(commit => `${commit.sha}:${commit.path}`));
      let previous = "";
      for (const commit of commits) {
        const text = texts.get(`${commit.sha}:${commit.path}`)?.text;
        let state = previous;
        if (typeof text === "string") {
          try {
            const fm = splitFrontmatter(text, parseYaml).properties;
            state = legacyReview(fm) ? reviewState(fm)?.state || "" : readCallout(text)?.state || "";
          } catch { state = previous; }
        }
        events.push({ type: "commit", at: commit.at, actor: commit.login || "", email: commit.login ? "" : commit.email, sha: commit.sha, subject: commit.subject,
          added: commit.added, removed: commit.removed, assisted: commit.assisted, path: commit.path });
        if (state !== previous) events.push({ type: "state", at: commit.at, actor: commit.login || "", from: previous, to: state, sha: commit.sha });
        previous = state;
      }
    } catch (error) { notes.push(error.message); }
    finally { try { git?.dispose(); } catch {} }
    try { await this.thawDecision(info?.decisionId); } catch (error) { notes.push(error.message); }
    const decision = info?.decisionId ? api.get("decision", info.decisionId) : null;
    if (decision) {
      for (const event of decision.history || []) {
        const patch = event.patch || {}, actor = event.by || event.actor, admin = Boolean(event.by) || event.admin === true;
        if (!event.parents?.length) events.push({ type: "decision", at: Date.parse(event.at) || 0, actor, step: "created" });
        else if (patch.status === "closed") events.push({ type: "decision", at: Date.parse(event.at) || 0, actor, admin, step: "closed", outcome: patch.outcome || decision.values.outcome || "" });
        else if (patch.status === "open") events.push({ type: "decision", at: Date.parse(event.at) || 0, actor, admin, step: "reopened" });
      }
      for (const ballot of api.list("ballot").filter(record => record.values.decisionId === decision.id)) {
        for (const event of ballot.history || []) {
          if (!Object.hasOwn(event.patch || {}, "choices") && !Object.hasOwn(event.patch || {}, "withdrawn")) continue;
          const choice = event.patch.withdrawn ? "" : (event.patch.choices || ballot.values.choices || [])[0] || "";
          events.push({ type: "verdict", at: Date.parse(event.at) || 0, actor: event.actor, choice });
        }
      }
    }
    const comments = api.list("comment"), roots = new Map(comments.filter(record => record.values.documentId === record.id).map(record => [record.id, record]));
    for (const record of comments) {
      const root = roots.get(record.values.documentId);
      if (!root || root.values.anchor?.path !== file.path || record.values.deleted) continue;
      const first = record.history?.[0];
      events.push({ type: "comment", at: Date.parse(first?.at || "") || 0, actor: record.values.owner, id: record.id, reply: Boolean(record.values.parentId),
        text: String(record.values.text || "").replace(/\s+/g, " ").trim().slice(0, 160), resolved: Boolean(root.values.resolved) });
    }
    events.sort((a, b) => a.at - b.at);
    const reviewers = info?.reviewers || [], seen = [...new Set(events.map(event => event.actor).filter(Boolean))];
    return { path: file.path, title: titleOf(file.path), review: info, events, lanes: [...seen.filter(login => !reviewers.includes(login)), ...reviewers], notes };
  }
}

module.exports = { ReviewService };
