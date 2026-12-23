"use strict";

const { t, language } = require("../../orbit-core/runtime/i18n");
const kit = require("../../orbit-core/collab/ui-kit");
const controls = require("../../orbit-core/ui/controls");
const { props, disclosure, meta, dialog } = require("../../orbit-core/ui/structures");
const { timeline, composer } = require("../../orbit-core/ui/timeline");
const { diffView, parsePatch } = require("../../orbit-core/ui/diff-view");
const { skeleton, runBusy } = require("../../orbit-core/ui/loading");
const { isBusyPhase } = require("../../orbit-core/ui/load-state");
const { pollWhileVisible } = require("../../orbit-core/runtime/visibility");
const { reactionsBar, reviewThreadEl } = require("../../orbit-core/projects/widgets");
const { renderBody } = require("../../orbit-core/projects/safe-gfm");
const { revisionKey } = require("../../orbit-core/projects/entities");
const parts = require("./view-parts");

const CHECKS_POLL_INTERVAL_MS = 30000;
const ACTION_LABELS = { comment: () => t("Comment"), approve: () => t("Approve"), changes: () => t("Request changes") };
const ACTION_ICONS = { "assign-me": "user-round-plus", ready: "eye", close: "circle-x", reopen: "rotate-ccw" };
const REVIEW_CHIPS = {
  APPROVED: [() => t("Approved"), "green", "circle-check"],
  CHANGES_REQUESTED: [() => t("Changes requested"), "red", "circle-x"],
  COMMENTED: [() => t("Commented"), "gray", "message-square"],
};
const lower = v => String(v || "").toLowerCase();
const actionOfFailed = e => (e.kind === "review" ? (e.event === "REQUEST_CHANGES" || e.state === "CHANGES_REQUESTED" ? "changes" : "approve") : "comment");

class ItemPanel {
  constructor(view, parent, project, number) {
    Object.assign(this, {
      view, project, repo: project.repo, number, disposed: false, drawn: {},
      threadKeys: new Set(), authorNodes: new Map(), posting: new Set(), checksPoll: null,
      checks: null, files: null, commitsSec: null, diff: null, composer: null, links: null,
      checksOpened: false, linksRequest: null, extrasRequested: false,
    });
    this.el = kit.el(parent, "section", "orbit-projects-item orbit-projects-detail op-item op-col");
    this.el.dataset.item = String(number);
    this.buildToolbar();
    this.deniedEl = kit.el(this.el, "div", "");
    this.deniedEl.hidden = true;
    this.grid = kit.el(this.el, "div", "op-grid");
    this.main = kit.el(this.grid, "div", "op-col");
    this.side = kit.el(this.grid, "aside", "op-side op-col");
    this.headerEl = kit.el(this.main, "div", "orbit-projects-detail-header op-col op-prose");
    this.metaLine = meta(this.headerEl, []);
    this.bodyEl = kit.el(this.headerEl, "div", "orbit-ui-markdown orbit-projects-html");
    this.reactionsEl = kit.el(this.headerEl, "div", "op-wrap");
    this.conversation = kit.el(this.main, "section", "op-col op-prose");
    kit.el(this.conversation, "h3", "op-h", t("Conversation"));
    this.thread = timeline(this.conversation, { label: t("Conversation") });
    this.threadNote = kit.el(this.conversation, "div", "");
    this.sectionsEl = kit.el(this.main, "div", "op-col");
    this.replyEl = kit.el(this.main, "div", "");
    this.facts = props(this.side, []);
    this.linkFacts = props(this.side, []);
    this.loader = parts.makeLoader(view, parent.ownerDocument.defaultView);
  }

  buildToolbar() {
    const view = this.view;
    this.session = view.plugin.sessionKey?.();
    this.bar = kit.toolbar(this.el);
    this.bar.el.classList.add("op-ibar");
    kit.iconButton(this.bar.start, { icon: "arrow-left", label: t("Back to the list"), onClick: () => view.closeDetail() }).dataset.action = "back";
    this.mark = controls.kind(this.bar.start, { icon: "circle-dashed", tone: "gray" });
    this.titleEl = kit.el(this.bar.start, "h2", "orbit-projects-item-title op-it");
    this.titleText = kit.el(this.titleEl, "span", "op-trunc");
    kit.el(this.titleEl, "span", "op-no op-num", `#${this.number}`);
    this.freshness = controls.freshness(this.bar.end, { label: t("Refresh the item"), onRefresh: () => { void this.load({ force: true }); } });
    this.freshness.el.dataset.fold = "2";
    const btns = [
      ...(view.plugin.canCreateTask() ? [[{ icon: "list-plus", label: t("Create a task"), expand: true, onClick: () => { const e = this.entity(); if (e) view.createTask(e); } }, "task", "1"]] : []),
      [{ icon: "link", label: t("Copy link"), onClick: () => view.copyLink(this.url()) }, "copy", "0"],
      [{ icon: "external-link", label: t("Open on GitHub"), expand: true, onClick: () => view.openExternal(this.url()) }, "github"],
      [{ icon: "more-horizontal", label: t("More actions"), onClick: e => this.openActions(e) }, "item-actions"],
    ];
    for (const [opts, act, fold] of btns) {
      const b = kit.iconButton(this.bar.end, opts);
      b.dataset.action = act;
      if (fold !== undefined) b.dataset.fold = fold;
    }
  }

  promptInput(title, placeholder, onSubmit) {
    const { Setting } = require("obsidian");
    let val = "";
    const check = require("./actions").actionGuard(this.view.plugin);
    require("./own-dialog").ownDialog(this.view.plugin, {
      title, size: "narrow", cancel: true,
      primary: { label: t("Apply"), action: "apply", run: () => this.checkSession() && check() && onSubmit(val.trim()) },
      onOpen: h => { new Setting(h.body).setName(title).addText(c => c.setPlaceholder(placeholder).onChange(v => { val = v; })); },
    }).open();
  }

  checkSession() {
    if (this.disposed || this.session !== this.view.plugin.sessionKey?.()) throw new Error(t("The GitHub connection changed. Check the account and try again."));
    return true;
  }

  openMergeDialog() {
    const { Setting } = require("obsidian");
    const revision = this.reviewRevision;
    const check = require("./actions").actionGuard(this.view.plugin);
    let method = "squash";
    dialog(this.view.app, {
      title: t("Merge pull request"), size: "narrow", cancel: true,
      primary: {
        label: t("Merge pull request"), action: "merge-confirm",
        run: () => this.checkSession() && check() && require("./actions").mergePull(this.view.plugin, { project: this.project, number: this.number, method, revision, confirmed: true }),
      },
      onOpen: h => {
        new Setting(h.body).setName(t("Merge method")).addDropdown(d => d
          .addOption("squash", t("Squash and merge"))
          .addOption("merge", t("Create a merge commit"))
          .addOption("rebase", t("Rebase and merge"))
          .setValue(method)
          .onChange(v => { method = v; }));
      },
    }).open();
  }

  openActions(event) {
    const mod = require("./actions");
    const e = this.entity();
    const anchor = event?.currentTarget || event?.target || null;
    const items = [];
    if (e && this.view.data().connected()) {
      const open = e.state === "open";
      const oneStep = [
        open && !(e.assignees || []).some(l => lower(l) === lower(this.view.viewer())) && "assign-me",
        e.kind === "pull" && open && e.draft && "ready",
        e.state !== "merged" && (open ? "close" : "reopen"),
      ].filter(Boolean);
      for (const a of oneStep) items.push([mod.actionLabel(a, e.kind), ACTION_ICONS[a] || "circle", () => { void this.runAction(a, anchor); }]);
      if (e.kind === "pull" && open) {
        items.push([mod.actionLabel("request-review", "pull"), "user-plus", () => this.promptInput(
          t("Request review"), "github-login",
          v => (v ? this.view.plugin.runAction(this.project, this.number, "request-review", { logins: v.split(/[\s,]+/).filter(Boolean), confirmed: true }) : false)
        )]);
        if (!e.draft) items.push([t("Merge pull request"), "git-merge", () => this.openMergeDialog()]);
      }
      items.push([mod.actionLabel("add-label", e.kind), "tag", () => this.promptInput(
        t("Add label"), "bug",
        v => (v ? this.view.plugin.runAction(this.project, this.number, "add-label", { label: v, confirmed: true }) : false)
      )]);
      for (const l of (e.labels || []).slice(0, 5)) items.push([`${t("Remove label")}: ${l.name}`, "x", () => { void this.runAction("remove-label", anchor, { label: l.name }); }]);
    }
    items.push([t("Copy link"), "link", () => { void this.view.copyLink(this.url()); }]);
    parts.popupMenu(event, items);
  }

  runAction(action, anchor, extra = {}) {
    return this.view.plugin.run(() => this.view.plugin.runAction(this.project, this.number, action, { ...extra, anchor: anchor?.isConnected ? anchor : null }));
  }
  detail() { return this.view.data().detail({ repo: this.repo, number: this.number }); }
  entity() { return this.detail()?.entity || this.view.data().item({ repo: this.repo, number: this.number }); }
  url() { return parts.itemUrl(this.entity() || { repo: this.repo, number: this.number, kind: "issue" }, this.view.plugin.settings.apiBase); }

  load({ quiet = false, force = false } = {}) {
    if (this.disposed || (quiet && !this.detail())) return Promise.resolve(null);
    const data = this.view.data();
    const kind = this.entity()?.kind || null;
    return this.loader.request(async () => {
      const res = await data.loadDetail({ repo: this.repo, number: this.number, kind }, { background: quiet, force, fresh: force });
      if (!quiet) this.inspectNext = revisionKey(res?.entity);
      if (!this.disposed) this.requestExtras(res?.entity, { force, background: quiet });
      return res;
    }, { quiet, coalesce: quiet });
  }

  requestExtras(entity, { force = false, background = true } = {}) {
    const key = revisionKey(entity) || entity?.kind;
    const data = this.view.data();
    if (!key || (!force && key === this.extrasRequested) || !data.connected()) return;
    this.extrasRequested = key;
    void data.loadExtras?.({ repo: this.repo, number: this.number }, { background })
      .then(state => { if (state === "retry" && this.extrasRequested === key) this.extrasRequested = false; }, () => null);
  }

  failed() { const s = this.loader.snapshot; return s.phase === "error" && !s.quiet; }
  status() {
    const s = this.loader.snapshot;
    return { busy: isBusyPhase(s.phase) && !s.quiet, error: s.phase === "error" && !s.quiet ? s.error : null, fetchedAt: this.detail()?.at || 0 };
  }

  update() {
    if (this.disposed) return;
    const detail = this.detail();
    const entity = detail?.entity || this.view.data().item({ repo: this.repo, number: this.number });
    const state = this.loader.snapshot;
    if (this.el.dataset.loadPhase !== state.phase) this.el.dataset.loadPhase = state.phase;
    this.mark.set(entity ? parts.stateKindOf(entity) : { icon: "circle-dashed", tone: "gray", label: "" });
    const title = entity?.title || "";
    if (this.titleText.textContent !== title) this.titleText.textContent = title;
    this.titleEl.title = title;
    const denied = !entity && !detail?.body && state.phase === "error" && !state.quiet && state.error?.code === "access";
    parts.onceKey(this.drawn, "denied", denied, this.deniedEl, () => {
      this.grid.hidden = denied;
      this.deniedEl.hidden = !denied;
      if (denied) {
        parts.markAction(kit.empty(this.deniedEl, {
          icon: "lock", text: t("The repository is private or does not exist for this account."),
          action: { label: t("Open on GitHub"), icon: "external-link", onClick: () => this.view.openExternal(this.url()) },
        }), "github");
      }
    });
    if (denied) return;
    this.drawHeader(entity, detail);
    this.drawFacts(entity, detail);
    this.drawLinks(entity);
    this.drawThread(detail);
    this.drawSections(entity, detail);
    this.drawComposer(entity);
    const pending = entity?.kind === "pull" && entity.state === "open" && (detail?.checks?.summary?.state || entity?.checks?.state) === "pending";
    if (pending && !this.checksPoll) this.checksPoll = pollWhileVisible(() => this.load({ quiet: true }), { intervalMs: CHECKS_POLL_INTERVAL_MS, view: this.view });
    else if (!pending && this.checksPoll) { this.checksPoll(); this.checksPoll = null; }
  }

  authorNode(login) {
    let n = this.authorNodes.get(login);
    if (!n) {
      n = this.el.ownerDocument.createElement("span");
      parts.person(this.view.plugin, n, login);
      this.authorNodes.set(login, n);
    }
    return n;
  }

  drawHeader(e, detail) {
    if (e?.head?.sha && (!this.reviewRevision || this.inspectNext === revisionKey(e))) {
      this.reviewRevision = e;
      this.inspectNext = "";
    }
    if (this.extrasRequested) this.requestExtras(e);
    if (e !== this.drawn.metaOf) {
      this.drawn.metaOf = e;
      this.metaLine.update([
        e?.author && { node: this.authorNode(e.author) },
        e?.createdAt && t("opened {time}", { time: kit.relativeTime(Date.parse(e.createdAt)) }),
        e?.kind === "pull" && (e.head?.ref || e.base?.ref) && { text: `${e.head?.ref || "?"} \u2192 ${e.base?.ref || "?"}`, className: "op-mono" },
        e?.head?.sha && { text: e.head.sha.slice(0, 8), className: "op-mono" },
        Number.isInteger(e?.additions) && `+${e.additions} \u2212${e.deletions || 0}`,
      ].filter(Boolean));
    }
    const body = detail?.body ?? null;
    const sec = detail?.sections?.item;
    const shown = body || (sec === "error" || (this.failed() && sec !== "loading") ? "error" : sec === "loading" || this.loader.busy || !detail ? "loading" : "none");
    parts.onceKey(this.drawn, "body", shown, this.bodyEl, () => {
      if (body && (body.html || body.text?.trim())) renderBody(this.bodyEl, { body_html: body.html ?? undefined, body: body.text });
      else if (body || shown === "none") kit.el(this.bodyEl, "p", "op-muted", t("No description."));
      else if (shown === "error") this.sectionError(this.bodyEl);
      else skeleton(this.bodyEl, { shape: "text", count: 3 });
    });
    const reactions = detail?.reactions || null;
    parts.onceKey(this.drawn, "reactions", reactions, this.reactionsEl, () => {
      if (reactions?.length) {
        const nodeId = detail?.extras?.nodeId || "";
        reactionsBar(this.reactionsEl, reactions, r => {
          void this.view.plugin.run(() => require("./actions").toggleReaction(this.view.plugin, {
            project: this.project, number: this.number, content: r.content, rest: r.rest, reacted: r.reacted, nodeId,
          }));
        });
      }
    });
  }

  drawFacts(e, detail) {
    const commits = detail?.commits || null;
    if (e === this.drawn.factsOf && commits === this.drawn.commitsOf) return;
    this.drawn.factsOf = e;
    this.drawn.commitsOf = commits;
    if (!e) { this.facts.set([]); return; }
    const m = e.kind === "pull" && e.state === "open" ? e.merge : null;
    const words = [
      parts.stateKindOf(e).label,
      m?.mergeable === "CONFLICTING" ? t("Conflicts") : m?.behind ? t("Behind {branch}", { branch: e.base?.ref || "main" }) : m?.mergeable === "MERGEABLE" ? t("Mergeable") : "",
    ].filter(Boolean);
    const labels = e.labels || [];
    const revs = [...new Set([...(e.requested || []), ...Object.keys(e.review?.latest || {})])];
    const rows = [
      { key: "state", label: t("State"), value: words.join(" · ") },
      e.kind === "pull" && { key: "reviewers", label: t("Reviewers"), value: revs.length ? revs.map(l => `@${l}`).join(", ") : t("None") },
      { key: "assignees", label: t("Assignees"), value: e.assignees?.length ? e.assignees.map(l => `@${l}`).join(", ") : t("None") },
      {
        key: "labels",
        label: t("Labels"),
        sig: labels.map(l => `${l.name}#${l.color}`).join(","),
        value: labels.length ? dd => { for (const l of labels) controls.chip(dd, { text: l.name, hex: l.color, size: "s" }); } : t("None"),
      },
      e.kind === "pull" && e.head?.ref && {
        key: "branch", label: t("Branch"), value: `${e.head.ref} \u2192 ${e.base?.ref || "?"}`,
        action: { icon: "copy", label: t("Copy the branch name"), action: "copy-branch", onClick: () => this.view.copyText(e.head.ref, t("Branch name copied.")) },
      },
      Number.isInteger(e.additions) && {
        key: "changes",
        label: t("Changes"),
        value: `+${e.additions} \u2212${e.deletions || 0}${Number.isInteger(e.changedFiles) ? ` · ${t("{count} files", { count: e.changedFiles })}` : ""}`,
      },
      commits?.length && { key: "commits", label: t("Commits"), value: String(commits.length) },
      e.createdAt && { key: "created", label: t("Created"), value: kit.relativeTime(Date.parse(e.createdAt)) },
      e.updatedAt && { key: "updated", label: t("Updated"), value: kit.relativeTime(Date.parse(e.updatedAt)) },
    ].filter(Boolean);
    this.facts.set(rows);
  }

  forgetLinks() { this.links = null; this.linksRequest = null; }

  drawLinks(e) {
    const plugin = this.view.plugin;
    if (e && !this.linksRequest) {
      const request = Promise.all([plugin.tasksFor(this.project, this.number), plugin.notesFor(this.project, e)]);
      this.linksRequest = request;
      request.then(([tasks, notes]) => {
        if (this.disposed || this.linksRequest !== request) return;
        this.links = { tasks: Array.isArray(tasks) ? tasks : [], notes: Array.isArray(notes) ? notes : [] };
        this.view.invalidate();
      }, err => plugin.logger?.warn?.("projects.links-failed", { code: err?.code || err?.name || "error" }));
    }
    if (this.links === this.drawn.links) return;
    this.drawn.links = this.links;
    const { tasks = [], notes = [] } = this.links || {};
    const rows = [
      tasks.length && {
        key: "tasks", label: t("Tasks"), sig: tasks.map(x => `${x.id}|${x.title}|${x.status}`).join("\n"),
        value: dd => { for (const x of tasks) kit.el(dd, "div", "op-trunc", x.status ? `${x.title} · ${x.status}` : x.title); },
      },
      notes.length && {
        key: "notes", label: t("Notes"), sig: notes.map(n => n.path).join("\n"),
        value: dd => {
          for (const n of notes) {
            kit.inlineLink(kit.el(dd, "div", "op-trunc"), {
              label: n.title, onClick: () => this.view.openNote(this.view.app.vault.getAbstractFileByPath(n.path)),
            }).dataset.path = n.path;
          }
        },
      },
    ].filter(Boolean);
    this.linkFacts.set(rows);
    this.linkFacts.el.hidden = !rows.length;
  }

  drawThread(detail) {
    const entries = detail?.timeline ?? null;
    const failed = detail?.failed || [];
    const locked = Boolean(detail?.entity?.locked);
    const sec = detail?.sections?.comments;
    const specs = [
      ...(entries || []).map(e => this.entrySpec(e)),
      ...failed.map(e => ({
        key: `failed:${e.id}`, sig: `failed|${e.id}|${e.message || ""}|${locked}|${language()}`,
        lead: h => controls.kind(h, { icon: "circle-alert", tone: "red" }),
        head: h => parts.person(this.view.plugin, h, this.view.viewer() || "?"),
        meta: [ACTION_LABELS[actionOfFailed(e)]()], body: e.body || "", state: "failed",
        message: e.message || t("Could not be sent."),
        retry: !locked && (h => this.retryPost(e, h)), edit: !locked && (() => this.editFailed(e)),
      })),
    ];
    const wanted = new Set(specs.map(s => s.key));
    for (const k of this.threadKeys) if (!wanted.has(k)) this.thread.remove(k);
    this.threadKeys = wanted;
    void this.thread.set(specs);
    const warning = ["comments", "reviews"].filter(name => detail?.sections?.[name] === "error").map(name => {
      const section = name === "reviews" ? t("Reviews") : t("Comments");
      return detail.stale.includes(name)
        ? t("{section} could not be refreshed; showing the saved copy.", { section })
        : t("{section} could not be loaded.", { section });
    }).join(" ") || (entries === null && this.failed() && sec !== "loading" ? t("Could not load.") : "");
    const cut = detail?.truncated?.some(name => name !== "files");
    const note = warning || (entries === null ? "loading" : cut ? "cut" : specs.length ? "" : "empty");
    parts.onceKey(this.drawn, "threadNote", note, this.threadNote, () => {
      if (note === "loading") skeleton(this.threadNote, { shape: "rows", count: 3, avatar: true });
      else if (warning) this.sectionError(this.threadNote, { text: warning });
      else if (note === "cut") {
        controls.banner(this.threadNote, {
          tone: "info", text: t("This conversation is too long to show in full; its newest replies are on GitHub."),
          actions: [{ label: t("Open on GitHub"), icon: "external-link", action: "github", onClick: () => this.view.openExternal(this.url()) }],
        });
      }
      else if (note === "empty") kit.el(this.threadNote, "p", "op-muted", t("No comments yet."));
    });
  }

  entrySpec(e) {
    const rev = e.kind === "review";
    const text = e.bodyHtml || e.body || "";
    const hasBody = Boolean(String(text).trim());
    const chip = rev ? REVIEW_CHIPS[e.state] : null;
    return {
      key: e.id, sig: `${e.id}|${e.updatedAt || e.at}|${e.state || ""}|${e.pending ? 1 : 0}|${language()}|${e.bodyHtml ? "html" : "text"}|${text}`,
      lead: h => controls.kind(h, chip ? { icon: chip[2], tone: chip[1] } : { icon: "message-square", tone: "gray" }),
      head: h => parts.person(this.view.plugin, h, e.author || "?"),
      meta: [
        chip && chip !== REVIEW_CHIPS.COMMENTED ? h => controls.chip(h, { text: chip[0](), tone: chip[1], size: "s" }) : null,
        h => controls.liveTime(h, e.at, { format: time => (rev ? t("reviewed {time}", { time }) : t("commented {time}", { time })) }),
      ],
      body: hasBody ? h => renderBody(h, { body_html: e.bodyHtml, body: e.body }) : "",
      actions: e.url ? [
        { icon: "link", label: t("Copy link"), action: "copy", onClick: () => this.view.copyLink(e.url) },
        { icon: "external-link", label: t("Open on GitHub"), action: "github", onClick: () => this.view.openExternal(e.url) },
      ] : [],
      event: rev && !hasBody, state: e.pending ? "pending" : "",
    };
  }

  drawSections(e, detail) {
    if (e?.kind !== "pull") return;
    if (!this.checks) {
      this.checks = disclosure(this.sectionsEl, { title: t("Checks"), className: "orbit-projects-section", build: b => this.drawChecks(b) });
      this.files = disclosure(this.sectionsEl, { title: t("Files"), className: "orbit-projects-section orbit-projects-files-section", build: b => this.drawFiles(b) });
    }
    const error = detail?.sections?.checks === "error";
    const summary = detail?.checks?.summary || e.checks || null;
    this.checks.setNote(error && !detail.checks ? t("Could not load.") : parts.checksNote(summary));
    if (!this.checksOpened && (error || summary?.state === "failure" || summary?.state === "pending")) {
      this.checksOpened = true;
      this.checks.setOpen(true);
    }
    if (this.checks.built) this.drawChecks(this.checks.body);
    this.files.setNote(Number.isInteger(e.changedFiles) ? String(e.changedFiles) : detail?.files ? String(detail.files.length) : "");
    if (this.files.built) this.drawFiles(this.files.body);
    if (detail?.commits?.length) {
      this.commitsSec ||= disclosure(this.sectionsEl, { title: t("Commits"), className: "orbit-projects-section", build: b => this.drawCommits(b) });
      this.commitsSec.setNote(String(detail.commits.length));
      if (this.commitsSec.built) this.drawCommits(this.commitsSec.body);
    } else if (this.commitsSec) {
      this.commitsSec.dispose();
      this.commitsSec.el.remove();
      this.commitsSec = null;
      this.drawn.commitsList = null;
    }
  }

  drawCommits(body) {
    const commits = this.detail()?.commits || [];
    parts.onceKey(this.drawn, "commitsList", commits, body, () => {
      const list = kit.rows(body);
      for (const c of commits) {
        const row = kit.row(list, {});
        kit.el(kit.cell(row, "mod-meta op-mono"), "span", "", c.sha.slice(0, 7));
        kit.cell(row, "mod-title op-trunc", c.message || "");
        kit.cell(row, "mod-meta op-muted", c.author || "");
      }
    });
  }

  drawChecks(body) {
    const detail = this.detail();
    const checks = detail?.checks ?? null;
    const sec = detail?.sections?.checks;
    const failed = sec === "error";
    const shown = checks || (failed ? "error" : sec === "loading" || this.loader.busy ? "loading" : "none");
    parts.onceKey(this.drawn, "checksFailed", failed, null, () => { this.drawn.checks = null; });
    parts.onceKey(this.drawn, "checks", shown, body, () => {
      if (failed) this.sectionError(body, { text: detail.stale.includes("checks") ? t("Could not refresh; what you see is from the last successful load.") : undefined });
      if (shown === "error") return;
      if (shown === "loading") { skeleton(body, { shape: "rows", count: 2 }); return; }
      if (!checks?.runs?.length) { kit.el(body, "p", "op-muted", t("Nothing to show.")); return; }
      const list = kit.rows(body);
      list.classList.add("op-chks");
      for (const r of checks.runs) {
        const row = kit.row(list, {});
        row.dataset.check = parts.runStateOf(r);
        controls.kind(kit.cell(row, "mod-icon"), parts.runKindOf(r));
        kit.cell(row, "mod-title", r.name || "");
        kit.cell(row, "mod-meta", r.app || "");
        const actions = kit.cell(row, "mod-actions");
        if (r.url) parts.actionButton(actions, "external-link", t("View on GitHub"), "github", () => this.view.openExternal(r.url));
      }
    });
  }

  drawFiles(body) {
    const detail = this.detail();
    const revision = revisionKey(detail?.entity);
    if (this.drawn.filesRevision !== revision) {
      this.diff?.dispose();
      this.diff = null;
      body.replaceChildren();
      Object.assign(this.drawn, { filesRevision: revision, filesState: "", files: null });
    }
    const files = detail?.files ?? null;
    const threads = detail?.threads || null;
    if (files) {
      if (files === this.drawn.files && threads === this.drawn.threads) return;
      Object.assign(this.drawn, { files, threads, filesState: "ready" });
      this.diff?.dispose();
      body.replaceChildren();
      const openDiff = { label: t("View on GitHub"), icon: "external-link", action: "github", onClick: () => this.view.openExternal(`${this.url()}/files`) };
      if (detail.truncated.includes("files")) {
        controls.banner(body, { tone: "info", text: t("Only the first {count} files are shown here; the rest are on GitHub.", { count: files.length }), actions: [openDiff] });
      }
      const truncated = files.filter(f => f.patchDropped || (!f.patch && (f.additions || f.deletions)));
      if (truncated.length) {
        controls.banner(body, {
          tone: "info",
          text: t("{count} large or binary files omitted from inline diff; open on GitHub to view full diff.", { count: truncated.length }),
          actions: [openDiff],
        });
      }
      const parsed = files.map(f => {
        const e = parsePatch(f.patch || "", { path: f.path, oldPath: f.previous || "", status: f.status }).files[0];
        return e && Number.isInteger(f.additions) && !f.patch ? { ...e, additions: f.additions, deletions: f.deletions || 0, binary: !f.patchDropped } : e;
      }).filter(Boolean);
      this.diff = diffView(body, { files: parsed, open: false, mode: "auto", noteAction: openDiff });
      if (threads?.length) {
        const mod = require("./actions");
        const box = kit.el(body, "div", "op-col");
        for (const th of threads) {
          reviewThreadEl(box, th, {
            renderBody,
            onResolve: cur => { void this.view.plugin.run(() => mod.resolveThread(this.view.plugin, { project: this.project, number: this.number, threadId: cur.id, resolved: cur.resolved })); },
          });
        }
      }
      return;
    }
    if (this.drawn.filesState === "loading" || this.drawn.filesState === "error") return;
    this.drawn.filesState = "loading";
    body.replaceChildren();
    skeleton(body, { shape: "rows", count: 3 });
    this.view.data().loadFiles({ repo: this.repo, number: this.number }).then(
      () => { if (!this.disposed && this.drawn.filesRevision === revision) { this.drawn.filesState = ""; this.view.invalidate(); } },
      () => {
        if (!this.disposed && this.drawn.filesRevision === revision) {
          this.drawn.filesState = "error";
          body.replaceChildren();
          this.sectionError(body, { retry: () => { this.drawn.filesState = ""; this.drawFiles(body); } });
        }
      },
    );
  }

  sectionError(host, { retry = () => this.load({ force: true }), text = t("Could not load.") } = {}) {
    controls.banner(host, {
      tone: "warning", text,
      actions: [{ label: t("Retry"), icon: "rotate-cw", action: "retry", onClick: e => { void runBusy(e?.currentTarget || null, async () => { await retry(); }); } }],
    });
  }

  drawComposer(e) {
    const viewer = this.view.viewer();
    const lowV = lower(viewer);
    const review = e?.kind === "pull" && e.state === "open" && Boolean(lowV) && lower(e.author) !== lowV;
    const locked = Boolean(e?.locked);
    const offline = Boolean(this.view.data().status().offline);
    parts.onceKey(this.drawn, "composer", `${review ? 1 : 0}|${locked ? 1 : 0}|${viewer}|${language()}`, this.replyEl, () => {
      this.composer?.dispose();
      this.composer = null;
      this.drawn.replyOffline = null;
      if (locked) { controls.banner(this.replyEl, { tone: "info", icon: "lock", text: t("This conversation is locked.") }); return; }
      let revision, check;
      this.composer = composer(this.replyEl, {
        app: this.view.app, component: this.view, placeholder: t("Reply on GitHub…"), field: "body",
        submit: { label: t("Comment"), action: "comment" },
        more: review ? [
          { label: t("Approve"), icon: "check", action: "approve", needsText: false },
          { label: t("Request changes"), icon: "file-diff", action: "changes", needsText: true },
        ] : [],
        moreLabel: t("Review"),
        note: host => { this.replyNote = host; },
        draftKey: `orbit-projects:${this.view.data().account() || ""}:${this.repo.toLowerCase()}#${this.number}`,
        confirm: (act, _, anchor) => {
          revision = this.reviewRevision || null;
          check = require("./actions").actionGuard(this.view.plugin);
          if (this.view.data().status().offline) {
            new (require("obsidian").Notice)(t("You are offline. Your draft is still here. Refresh before sending."));
            return false;
          }
          return this.posting.has(act) ? false : this.confirmPost(act, anchor);
        },
        onSubmit: (act, text) => this.post(act, text, { revision, check }),
      });
    });
    if (this.composer) parts.onceKey(this.drawn, "replyOffline", offline, null, () => {
      this.replyNote.textContent = offline ? t("Offline: showing the saved list.") : (viewer ? t("Posting to GitHub as @{login}", { login: viewer }) : "");
      for (const sel of ['[data-action="comment"]', '[data-action="more"]']) {
        const b = this.replyEl.querySelector(sel);
        if (b) b.disabled = offline;
      }
    });
  }

  confirmPost(act, anchor) {
    return this.view.plugin.confirmGitHub({ anchor: anchor?.isConnected ? anchor : this.replyEl, label: (ACTION_LABELS[act] || ACTION_LABELS.comment)() });
  }
  canPost(act, check) {
    try {
      this.checkSession();
      check?.();
      return !this.posting.has(act);
    } catch (error) {
      new (require("obsidian").Notice)(require("./action-error").projectError(this.view.plugin.app, error, "check-post"));
      return false;
    }
  }
  post(act, text, { revision = this.reviewRevision, retryId, check } = {}) {
    if (!this.canPost(act, check)) return Promise.resolve(false);
    this.posting.add(act);
    return this.view.plugin.postToGitHub(this.project, this.number, { action: act, body: String(text || ""), revision, retryId }).then(() => true, err => {
      this.view.plugin.logger?.warn?.("projects.post-failed", { code: err?.code || err?.name || "error" });
      if (!this.disposed && this.session === this.view.plugin.sessionKey?.()) {
        new (require("obsidian").Notice)(require("./action-error").projectError(this.view.plugin.app, err, act));
      }
      return false;
    }).finally(() => { this.posting.delete(act); });
  }
  canRecover(e) {
    if (!e || !this.canPost(actionOfFailed(e))) return false;
    const detail = this.detail();
    return !detail?.entity?.locked && detail?.failed.some(entry => entry.id === e.id && entry.unknown === e.unknown && entry.code === e.code);
  }
  async retryPost(e, h) {
    if (!this.canRecover(e)) return;
    const act = actionOfFailed(e), revision = this.reviewRevision || null;
    const check = require("./actions").actionGuard(this.view.plugin);
    const composer = this.composer;
    const draft = composer?.value;
    if (!e.checkOnly && !(await this.confirmPost(act, h?.el?.querySelector?.('[data-action="retry"]') || this.replyEl))) return;
    if (!this.canRecover(e)) return;
    if (await this.post(act, e.body, { revision, retryId: e.id, check }) && draft === e.body) composer.acknowledge(draft);
  }
  editFailed(e) {
    if (!this.composer || !this.canRecover(e)) return;
    const cur = this.composer.value;
    const restored = !e.body || cur === e.body || cur.startsWith(`${e.body}\n\n`)
      ? cur : cur.trim() ? `${e.body}\n\n${cur}` : e.body;
    this.composer.set(restored);
    this.composer.focus();
    try {
      if (this.composer.value !== restored || !this.composer.saveDraft()) throw new Error();
      this.view.data().discardFailed({ repo: this.repo, number: this.number, id: e.id });
    } catch {
      new (require("obsidian").Notice)(t("Could not save the draft; the original post is still available."));
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.checksPoll?.();
    this.checksPoll = null;
    parts.destroyAll(this, ["loader", "freshness", "bar", "composer", "diff", "checks", "files", "commitsSec", "thread"]);
    this.el.remove();
  }
}

module.exports = { CHECKS_POLL_INTERVAL_MS, ItemPanel };
