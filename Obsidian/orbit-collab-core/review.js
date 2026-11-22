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
const { reviewState, reviewRequester, waitsFor, canStepReview, bannerLine, withBanner, MOVES, VERDICTS, OPTIONS } = require("./review-state");

const titleOf = path => String(path).split("/").at(-1).replace(/\.md$/i, "");
const normalizeText = text => String(text ?? "").replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
const digest = text => createHash("sha256").update(normalizeText(text)).digest("hex");
const isReviewCandidate = frontmatter => frontmatter?.origin === "agent" && Object.hasOwn(frontmatter, "orbit_reviewers");

class ReviewService {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.queues = new Map(); this.written = new WeakMap(); this.pages = null; this.watching = false; this.indexComplete = false; }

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
    this.plugin.registerEvent(vault.on("delete", file => { this.written.delete(file); this.pages?.delete(file); }));
    this.watching = true;
    return true;
  }
  indexed(file, data) {
    const written = this.written.get(file);
    if (written && digest(data) !== written.replacedDigest) this.written.delete(file);
    if (!this.pages || !file) return;
    if (isReviewCandidate(this.frontmatterOf(file))) this.pages.add(file);
    else this.pages.delete(file);
  }
  rememberWrite(file, replaced, text) {
    if (!this.watch()) return;
    const frontmatter = props.parse(text).frontmatter;
    this.written.set(file, { frontmatter, replacedDigest: digest(replaced) });
    if (!this.pages) return;
    if (isReviewCandidate(frontmatter)) this.pages.add(file);
    else this.pages.delete(file);
  }
  pageFiles() {
    if (!this.pages) {
      const files = this.app.vault.getMarkdownFiles().filter(file => isReviewCandidate(this.frontmatterOf(file)));
      if (!this.watch() || !this.indexComplete) return files;
      this.pages = new Set(files);
    }
    return [...this.pages].filter(file => file.extension === "md" && this.app.vault.getAbstractFileByPath(file.path) === file);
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
  describe(file, frontmatter = this.frontmatterOf(file)) {
    const info = reviewState(frontmatter);
    if (!info) return null;
    const actor = this.plugin.getActor();
    let requester = "";
    try {
      const api = this.plugin.api, decision = info.decisionId ? api?.get("decision", info.decisionId) : null;
      requester = reviewRequester(info, decision, decision ? api.get("ballot", `${decision.id}--${decision.values?.owner}`) : null);
    } catch { requester = ""; }
    const doc = documentPolicy(frontmatter || {}, "team");
    const editCheck = this.plugin.access?.can ? this.plugin.access.can("edit", file.path, { actor, doc: { ...doc.values, assignees: doc.assignees } }) : { ok: true, enforced: false };
    const hardBlocked = ["protected", "loading", "unknown"].includes(editCheck.reason);
    const canEditPage = Boolean(actor) && !hardBlocked && (editCheck.ok || !editCheck.enforced) && canEdit(doc, actor);
    const canReview = Boolean(actor) && !hardBlocked && info.reviewers.includes(actor);
    const canRevise = Boolean(actor) && !hardBlocked && canStepReview({ ...info, state: "changes-requested" }, "revised", actor, { requester, canEditPage });
    const canRequest = Boolean(actor) && !hardBlocked && (canReview || canRevise || canEditPage);
    return { path: file.path, title: titleOf(file.path), ...info, updated: file.stat?.mtime || 0, canReview, canRevise, canRequest, requester, waiting: waitsFor(info, actor, requester),
      next: MOVES[info.state].filter(to => !hardBlocked && canStepReview(info, to, actor, { requester, canEditPage })) };
  }
  list() {
    const rows = [];
    for (const file of this.pageFiles()) {
      const frontmatter = this.frontmatterOf(file);
      if (!isReviewCandidate(frontmatter) || !this.allowed(file.path)) continue;
      const row = this.describe(file, frontmatter);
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
  async step(path, to, expected, request = false) {
    await this.plugin.access?.ready?.();
    const actor = this.plugin.getActor();
    if (!actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
    const file = this.file(path);
    const { raw, parsed } = await this.readFresh(file);
    await this.settleEditors(file, raw);
    const info = this.describe(file, parsed.frontmatter);
    if (!info) throw new Error(t("This page is not under review."));
    if (expected && info.state !== expected) throw new Error(t("This review changed. Review the page again before choosing."));
    if (!MOVES[info.state].includes(to)) throw new Error(t("This review step is not available now."));
    if (!info.next.includes(to)) throw new Error(t(VERDICTS.includes(to) ? "Only the page's reviewers can approve, request changes or reopen it." : "You cannot edit this page."));
    const extension = this.plugin.extension;
    const planOpts = { path: file.path, section: extension?.sectionOf?.(file.path) ?? null, location: extension?.locationOf?.(file.path) ?? null };
    const previewPatch = { orbit_review: to,
      ...(to === "revised" || to === "pending" ? { orbit_review_round: info.round + 1 } : {}),
      ...(VERDICTS.includes(to) ? { orbit_review_decision: info.decisionId || newId() } : {}),
      status: to === "approved" ? undefined : "review" };
    const preview = props.plan(raw, { ...planOpts, patch: previewPatch });
    if (preview.refused) {
      throw new Error(t("The properties of {path} were left as they are because of {reason}. Fix them by hand.", {
        path: file.path, reason: t(props.REFUSALS[preview.refused] || props.REFUSALS.syntax) }));
    }
    const decisionId = VERDICTS.includes(to) ? await this.verdict(info, to, actor, { propose: Boolean(request) }) : info.decisionId;
    const nextText = await this.rewrite(file, frontmatter => {
      const current = reviewState(frontmatter);
      if (!current || !MOVES[current.state].includes(to)) throw new Error(t("This review changed. Review the page again before choosing."));
      return { patch: { orbit_review: to,
        ...(to === "revised" || to === "pending" ? { orbit_review_round: current.round + 1 } : {}),
        ...(decisionId ? { orbit_review_decision: decisionId } : {}),
        status: to === "approved" ? undefined : "review" }, banner: bannerLine(to, current.reviewers, actor) };
    }, raw);
    this.app.workspace.trigger("orbit-reviews:changed", file.path);
    this.app.workspace.trigger("orbit-collab:changed");
    const freshFm = props.parse(nextText).frontmatter;
    return this.describe(file, freshFm) || { ...info, state: to, decisionId, round: to === "revised" || to === "pending" ? info.round + 1 : info.round, next: MOVES[to] };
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
      const { patch, banner } = read.refused ? {} : change(read.frontmatter);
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
      const info = this.describe(file, parsed.frontmatter);
      if (!info) throw new Error(t("This page is not under review."));
      if (propose && !info.canRequest) throw new Error(t("Only the page's reviewers can approve, request changes or reopen it."));
      const extension = this.plugin.extension;
      const preview = props.plan(raw, { path: file.path, section: extension?.sectionOf?.(file.path) ?? null, location: extension?.locationOf?.(file.path) ?? null, patch: { orbit_review_decision: info.decisionId || newId() } });
      if (preview.refused) {
        throw new Error(t("The properties of {path} were left as they are because of {reason}. Fix them by hand.", {
          path: file.path, reason: t(props.REFUSALS[preview.refused] || props.REFUSALS.syntax) }));
      }
      const decision = await this.decisionFor(info, { propose });
      if (decision.id !== info.decisionId) {
        const nextText = await this.rewrite(file, () => ({ patch: { orbit_review_decision: decision.id } }), raw);
        this.app.workspace.trigger("orbit-reviews:changed", file.path);
        return this.describe(file, props.parse(nextText).frontmatter) || { ...info, decisionId: decision.id };
      }
      this.app.workspace.trigger("orbit-reviews:changed", file.path);
      return info;
    });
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
  async verdict(info, to, actor, { propose = false } = {}) {
    const api = this.plugin.api;
    let decision = await this.decisionFor(info, { propose });
    if (decision.values.status !== "open") {
      if (to === "approved" && decision.values.outcome === "approve") return decision.id;
      decision = await api.mutate("decision", decision.id, { status: "open", outcome: "" }, { expectedHeads: decision.heads });
    }
    if (to === "pending") return decision.id;
    const choice = to === "approved" ? "approve" : "revise", ballotId = `${decision.id}--${actor}`, ballot = api.get("ballot", ballotId);
    await api.mutate("ballot", ballotId, { decisionId: decision.id, choices: [choice], otherText: "", withdrawn: false }, { expectedHeads: ballot?.heads || [] });
    if (to === "approved") {
      const current = api.get("decision", decision.id);
      if (current && current.values?.status !== "closed") {
        await api.mutate("decision", decision.id, { status: "closed", outcome: "approve" }, { expectedHeads: current.heads });
      }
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
        if (typeof text === "string") { try { state = reviewState(splitFrontmatter(text, parseYaml).properties)?.state || ""; } catch { state = previous; } }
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
