"use strict";
// Review of agent pages. The state lives in the page's front matter (orbit_review) and on its first body line, the red
// "Agent 撰写" banner, so people and agents read the same signal. A review decision in the journal records each
// reviewer's verdict; the history joins that decision with the page's Git commits and its document comments.
const { createHash } = require("node:crypto");
const { TFile, parseYaml } = require("obsidian");
const { archivedPath, splitFrontmatter } = require("./markdown");
const { newId } = require("./core");
const { canEdit } = require("./permissions");
const { documentPolicy } = require("./document-metadata");
const props = require("./properties");
const { GitHistory, gitBinary } = require("./git-history");
const { t } = require("./i18n");
const { reviewState, reviewRequester, waitsFor, canStepReview, bannerLine, withBanner, STATES, MOVES, VERDICTS, OPTIONS, MARKER } = require("./review-state");

const titleOf = path => String(path).split("/").at(-1).replace(/\.md$/i, "");
const normalizeText = text => String(text ?? "").replace(/\r\n/g, "\n").replace(/^\uFEFF/, "");
const digest = text => createHash("sha256").update(normalizeText(text)).digest("hex");

class ReviewService {
  constructor(plugin) { this.plugin = plugin; this.app = plugin.app; this.queues = new Map(); }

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
  describe(file, frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter) {
    const info = reviewState(frontmatter);
    if (!info) return null;
    const actor = this.plugin.getActor();
    // `requester` (who asked for the review) and `waiting` (it waits for the current member, review-state.js waitsFor):
    // rows carry the answer, so every reader of api.reviews counts the same pages (0.1.0-dev.6).
    let requester = "";
    try {
      const api = this.plugin.api, decision = info.decisionId ? api?.get("decision", info.decisionId) : null;
      requester = reviewRequester(info, decision, decision ? api.get("ballot", `${decision.id}--${decision.values?.owner}`) : null);
    } catch { requester = ""; /* A journal that is not ready names no requester. */ }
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
  // Every agent page under review (or approved) in the scanned scope, newest change first.
  list() {
    const rows = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (frontmatter?.origin !== "agent" || !Object.hasOwn(frontmatter, "orbit_reviewers") || !this.allowed(file.path)) continue;
      const row = this.describe(file, frontmatter);
      if (row) rows.push(row);
    }
    return rows.sort((a, b) => b.updated - a.updated || a.path.localeCompare(b.path));
  }
  get(path) { return this.describe(this.file(path)); }

  // Moves a review one step. Verdicts first update the review decision (created on the first verdict) and the
  // reviewer's ballot; then the front matter and the banner change. expected guards against a stale screen.
  transition(path, to, { expected, request = false } = {}) {
    const previous = this.queues.get(path) || Promise.resolve();
    const run = previous.catch(() => {}).then(() => this.step(path, to, expected, request));
    this.queues.set(path, run);
    return run;
  }
  // A request for review (bridge `review.request`). The page's review decision exists afterwards. An approved page goes
  // back to 待审阅 in a new round, because whoever asks again has changed it since: the reviewers get a new to-do, and
  // the page shows in Board's 审阅 tab and in 待审阅 again. Open to the reviewers and to everyone who may edit the page.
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
    // Reopening (`approved -> pending`), verdicts, and reported revisions share `canStepReview` via `info.next`.
    if (!info.next.includes(to)) throw new Error(t(VERDICTS.includes(to) ? "Only the page's reviewers can approve, request changes or reopen it." : "You cannot edit this page."));
    // Pre-validate the YAML plan BEFORE writing any ballot or decision event to the journal.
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
    // The front matter and the banner change in one write, from the text that write replaces: Orbit Sync never commits
    // one without the other, and a round that changed meanwhile is counted from what the page says now.
    const nextText = await this.rewrite(file, frontmatter => {
      const current = reviewState(frontmatter);
      if (!current || !MOVES[current.state].includes(to)) throw new Error(t("This review changed. Review the page again before choosing."));
      return { patch: { orbit_review: to,
        // A reported revision and a reopened approval each start a new round.
        ...(to === "revised" || to === "pending" ? { orbit_review_round: current.round + 1 } : {}),
        ...(decisionId ? { orbit_review_decision: decisionId } : {}),
        status: to === "approved" ? undefined : "review" }, banner: bannerLine(to, current.reviewers, actor) };
    }, raw);
    this.app.workspace.trigger("orbit-reviews:changed", file.path);
    this.app.workspace.trigger("orbit-collab:changed");
    const freshFm = props.parse(nextText).frontmatter;
    return this.describe(file, freshFm) || { ...info, state: to, decisionId, round: to === "revised" || to === "pending" ? info.round + 1 : info.round, next: MOVES[to] };
  }
  // One vault.process through the suite's canonical front matter writer (properties.plan): `change(frontmatter)` reads
  // the properties of the text being replaced and returns { patch, banner? }; the body changes only by the banner line.
  async rewrite(file, change, expectedRaw = null) {
    await this.settleEditors(file, expectedRaw);
    const expectedDigest = expectedRaw === null ? null : digest(expectedRaw);
    const extension = this.plugin.extension, path = file.path;
    const options = { path, section: extension?.sectionOf?.(path) ?? null, location: extension?.locationOf?.(path) ?? null };
    let written = "";
    await this.app.vault.process(file, raw => {
      if (expectedDigest && digest(raw) !== expectedDigest) throw new Error(t("This review changed. Review the page again before choosing."));
      const read = props.parse(raw);
      const { patch, banner } = read.refused ? {} : change(read.frontmatter);
      const result = read.refused ? read : props.plan(raw, { ...options, patch });
      if (result.refused) throw new Error(t("The properties of {path} were left as they are because of {reason}. Fix them by hand.", { path, reason: t(props.REFUSALS[result.refused] || props.REFUSALS.syntax) }));
      written = banner !== undefined ? withBanner(result.text, banner) : result.text;
      return written;
    });
    return written;
  }
  // The page's review decision, created when missing (a request for review, or the first verdict) and recorded in
  // the page's front matter so every device links the same decision.
  ensureDecision(path, { propose = false } = {}) {
    const previous = this.queues.get(path) || Promise.resolve();
    const run = previous.catch(() => {}).then(async () => {
      await this.plugin.access?.ready?.();
      const actor = this.plugin.getActor();
      if (propose && !actor) throw new Error(t("Configure a GitHub noreply Git email, then refresh Orbit Identity before writing."));
      const file = this.file(path);
      const { raw, parsed } = await this.readFresh(file);
      await this.settleEditors(file, raw);
      const info = this.describe(file, parsed.frontmatter);
      if (!info) throw new Error(t("This page is not under review."));
      if (propose && !info.canRequest) throw new Error(t("You cannot edit this page."));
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
    this.queues.set(path, run);
    return run;
  }
  // A settled review decision may wait in a history pack: load it (with its ballots) before reading it, so a review
  // reopened months later keeps its decision and trajectory instead of starting a new one.
  async thawDecision(id) {
    const api = this.plugin.api;
    if (id && api?.isCold?.("decision", id)) await api.thaw({ keys: [`decision/${id}`] });
  }
  async decisionFor(info, { propose = false } = {}) {
    await this.thawDecision(info.decisionId);
    // A deleted or archived review decision takes no more verdicts; the page gets a new one.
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
    const canMutate = decision.values.owner === actor || this.isAdmin(actor);
    if (decision.values.status !== "open") {
      if (to === "approved" && decision.values.outcome === "approve") return decision.id;
      if (canMutate) {
        decision = await api.mutate("decision", decision.id, { status: "open", outcome: "" }, { expectedHeads: decision.heads });
      } else {
        try {
          decision = await api.mutate("decision", decision.id, { status: "open", outcome: "" }, { expectedHeads: decision.heads });
        } catch (error) {
          if (to === "pending") return decision.id;
          throw new Error(`Only @${decision.values.owner} or an admin can reopen this closed review decision.`, { cause: error });
        }
      }
    }
    if (to === "pending") return decision.id;
    const choice = to === "approved" ? "approve" : "revise", ballotId = `${decision.id}--${actor}`, ballot = api.get("ballot", ballotId);
    // Every verdict is a ballot event, also one that repeats the reviewer's earlier verdict, so each round shows in the history.
    await api.mutate("ballot", ballotId, { decisionId: decision.id, choices: [choice], otherText: "", withdrawn: false }, { expectedHeads: ballot?.heads || [] });
    if (to === "approved") {
      const current = api.get("decision", decision.id);
      if (current && current.values?.status !== "closed") {
        if (current.values.owner === actor || this.isAdmin(actor)) {
          await api.mutate("decision", decision.id, { status: "closed", outcome: "approve" }, { expectedHeads: current.heads });
        } else {
          try { await api.mutate("decision", decision.id, { status: "closed", outcome: "approve" }, { expectedHeads: current.heads }); }
          catch (error) { if (!/own record|Only the owner/i.test(error?.message || "")) throw error; }
        }
      }
    }
    return decision.id;
  }

  // The review history, oldest first: commits of the page (with the review state each one left behind), verdicts and
  // decision steps from the journal, and document comments anchored in the page. lanes orders the people involved:
  // writers and agents first, reviewers last.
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
    finally { try { git?.dispose(); } catch { /* Already closed. */ } }
    try { await this.thawDecision(info?.decisionId); } catch (error) { notes.push(error.message); }
    const decision = info?.decisionId ? api.get("decision", info.decisionId) : null;
    if (decision) {
      for (const event of decision.history || []) {
        // An admin's step in the owner's name names the admin (`by`, the journal's admin receipts).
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
    // Stable by time: within one second (Git's precision) each commit keeps its own state change right after it.
    events.sort((a, b) => a.at - b.at);
    // Reviewers always get a lane, even before their first verdict.
    const reviewers = info?.reviewers || [], seen = [...new Set(events.map(event => event.actor).filter(Boolean))];
    return { path: file.path, title: titleOf(file.path), review: info, events, lanes: [...seen.filter(login => !reviewers.includes(login)), ...reviewers], notes };
  }
}

module.exports = { ReviewService, reviewState, bannerLine, withBanner, REVIEW_STATES: STATES, REVIEW_MOVES: MOVES, REVIEW_MARKER: MARKER };
