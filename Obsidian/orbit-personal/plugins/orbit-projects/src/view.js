"use strict";
const { ItemView, Notice } = require("obsidian");
const { ensureKitStyles } = require("../../../../orbit-core/ui/kit-styles");
const { t } = require("../../../../orbit-core/runtime/i18n");
const { sanitizeRenderedDom } = require("../../../../orbit-core/markdown/safe-markdown");
const VIEW_TYPE = "orbit-projects-view";
const mk = (doc, p, tag, cls, text, attrs) => {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  p.appendChild(e);
  return e;
  };
const safeHttpUrl = raw => {
  try {
    const u = new URL(String(raw || "").trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch {
    return "";
  }
};
const escapeHtmlAll = text => String(text || "").replace(/[&<>"']/g, ch => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
}[ch]));
function renderSafeBody(container, markdown) {
  const doc = container.ownerDocument || globalThis.document;
  container.textContent = "";
  const el = doc.createElement("div");
  el.className = "orbit-proj-md";
  const lines = String(markdown || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) el.appendChild(doc.createElement("br"));
    const line = lines[i];
    if (doc.createTextNode) el.appendChild(doc.createTextNode(line));
    else {
      const span = doc.createElement("span");
      span.textContent = line;
      el.appendChild(span);
    }
  }
  sanitizeRenderedDom(el, { policy: "strict" });
  container.appendChild(el);
  return el;
}
class ProjectsView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.tab = "pr";
    this.subTab = "conversation";
    this.filter = "";
    this.selectedIdx = -1;
    this.selected = null;
    this.detail = null;
    this.activeRepo = "";
    this.detailToken = 0;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Orbit Projects"); }
  getIcon() { return "git-pull-request"; }
  async onOpen() {
    ensureKitStyles(this.contentEl, "base", this.plugin);
    this.activeRepo = this.activeRepo || this.plugin.projects()[0]?.repo || "";
    this.onKey = e => this.handleKey(e);
    this.contentEl.addEventListener("keydown", this.onKey); this.contentEl.setAttribute("tabindex", "0"); this.render();
  }
  async onClose() { this.contentEl?.removeEventListener?.("keydown", this.onKey); if (this.contentEl) this.contentEl.textContent = ""; }
  visibleItems() {
    const q = this.filter.trim().toLowerCase();
    const src = this.tab === "published" ? (this.plugin.publications || []).filter(x => !this.activeRepo
      || x.repo === this.activeRepo) : this.plugin.itemsOf(this.activeRepo)[this.tab === "pr" ? "pulls" : "issues"] || [];
    return q ? src.filter(x => `${x.number || ""} ${x.title || ""} ${x.handle || ""} ${(x.labels || []).join(" ")}`.toLowerCase().includes(q)) : src;
  }
  handleKey(e) {
    const tag = String(e.target?.tagName || "").toUpperCase();
    if (e.key === "Escape") {
      if (this.selected) {
        this.selected = null;
        this.detail = null;
        this.detailToken++;
        this.renderBody();
      } else if (this.filter) {
        this.filter = "";
        if (this.filterEl) this.filterEl.value = "";
        this.renderBody();
      }
      return;
    }
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const rows = this.visibleItems();
    if (e.key === "j" && rows.length) { this.selectedIdx = Math.min(rows.length - 1, this.selectedIdx + 1); this.renderBody(); }
    else if (e.key === "k" && rows.length) { this.selectedIdx = Math.max(0, this.selectedIdx - 1); this.renderBody(); }
    else if (e.key === "Enter" && rows[this.selectedIdx]) void this.openItem(rows[this.selectedIdx]);
    else if (e.key === "/") { e.preventDefault(); this.filterEl?.focus?.(); }
    else if (e.key === "r") void this.plugin.refreshRepo(this.activeRepo).then(() => this.renderBody()).catch(err => new Notice(String(err?.message || err)));
  }
  async openItem(item) {
    const token = ++this.detailToken;
    this.selected = item;
    this.subTab = "conversation";
    this.detail = null;
    this.renderBody();
    if (item.number && item.repo) {
      try {
        const detail = await this.plugin.loadDetail(item.repo, item.number, item.kind);
        if (token !== this.detailToken) return;
        this.detail = detail;
      } catch (err) {
        if (token !== this.detailToken) return;
        new Notice(String(err?.message || err));
      }
      this.renderBody();
    }
  }
  render() {
    const doc = this.contentEl.ownerDocument || globalThis.document;
    const root = this.contentEl;
    const projects = this.plugin.projects();
    if (!this.activeRepo || !projects.some(p => p.repo === this.activeRepo)) {
      const nextRepo = projects[0]?.repo || "";
      if (this.activeRepo !== nextRepo) {
        this.activeRepo = nextRepo;
        this.selected = null;
        this.detail = null;
        this.selectedIdx = -1;
        this.detailToken++;
      }
    }
    root.textContent = "";
    root.className = "orbit-proj-root";
    const head = mk(doc, root, "div", "orbit-proj-header");
    const sel = mk(doc, head, "select", "orbit-proj-select");
    for (const p of projects) {
      const o = mk(doc, sel, "option", "", p.repo, { value: p.repo });
      if (p.repo === this.activeRepo) o.selected = true;
    }
    sel.addEventListener("change", () => {
      this.activeRepo = sel.value;
      this.selected = null;
      this.detail = null;
      this.selectedIdx = -1;
      this.detailToken++;
      this.renderBody();
    });
    const tabs = mk(doc, head, "div", "orbit-proj-tabs");
    for (const [k, lbl] of [["pr", t("Pull requests")], ["issue", t("Issues")], ["published", t("Published")]]) {
      const tabCls = `orbit-proj-tab${this.tab === k ? " is-active" : ""}`;
      mk(doc, tabs, "button", tabCls, lbl).addEventListener("click", () => {
        this.tab = k;
        this.selected = null;
        this.detail = null;
        this.selectedIdx = -1;
        this.detailToken++;
        this.render();
      });
    }
    this.filterEl = mk(doc, head, "input", "orbit-proj-filter", "", { type: "search", placeholder: t("Filter items..."), value: this.filter });
    this.filterEl.addEventListener("input", () => { this.filter = this.filterEl.value; this.renderBody(); });
    mk(doc, head, "button", "orbit-proj-tab", t("Refresh")).addEventListener("click", () => void this.plugin.refreshRepo(this.activeRepo).then(() => this.renderBody()).catch(err => new Notice(String(err?.message || err))));
    mk(doc, head, "button", "orbit-proj-tab", t("Actions")).addEventListener("click", () => this.plugin.openBindModal({}));
    mk(doc, head, "button", "orbit-proj-tab", t("New issue")).addEventListener("click", () => {
      const title = this.filter.trim();
      if (!this.activeRepo || !title) { this.filterEl?.focus?.(); return; }
      void this.plugin.createQuickIssue(this.activeRepo, title).then(() => { this.filter = ""; if (this.filterEl) this.filterEl.value = ""; this.renderBody(); }).catch(err => new Notice(String(err?.message || err)));
    });
    this.bodyEl = mk(doc, root, "div", "orbit-proj-body");
    this.renderBody();
  }
  renderBody() {
    if (!this.bodyEl) { this.render(); return; }
    const doc = this.contentEl.ownerDocument || globalThis.document, body = this.bodyEl;
    body.textContent = "";
    const list = mk(doc, body, "div", "orbit-proj-list"), rows = this.visibleItems();
    if (!this.plugin.projects().length) { mk(doc, list, "div", "orbit-proj-empty", t("No project connected.")); return; }
    if (!rows.length) mk(doc, list, "div", "orbit-proj-empty", t("No items match."));
    rows.forEach((item, i) => {
      const row = mk(doc, list, "div", `orbit-proj-row${i === this.selectedIdx || this.selected?.number === item.number ? " is-selected" : ""}`);
      row.addEventListener("click", () => { this.selectedIdx = i; void this.openItem(item); });
      const t1 = mk(doc, row, "div", "orbit-proj-tier1"), t2 = mk(doc, row, "div", "orbit-proj-tier2");
      if (item.number) mk(doc, t1, "span", "orbit-proj-num", `#${item.number}`);
      mk(doc, t1, "span", "orbit-proj-title", item.title || item.path);
      if (item.state) mk(doc,
        t1, "span", `orbit-proj-badge orbit-proj-badge--${item.state}`, item.draft ? t("Draft") : item.state === "merged" ? t("Merged") : item.state === "closed" ? t("Closed") : t("Open"));
      if (item.handle) mk(doc, t2, "span", "", `@${item.handle}`);
      if (item.additions || item.deletions) {
        const tot = Math.max(1, (item.additions || 0) + (item.deletions || 0)), db = mk(doc, t2, "span", "orbit-proj-diffbar"), tr = mk(doc, db,
          "span", "orbit-proj-diffbar__track");
        mk(doc, tr, "span", "orbit-proj-diffbar__add").style.width = `${Math.round(((item.additions || 0) / tot) * 100)}%`;
        mk(doc, tr, "span", "orbit-proj-diffbar__del").style.width = `${Math.round(((item.deletions || 0) / tot) * 100)}%`;
        mk(doc, db, "span", "", `+${item.additions || 0}/-${item.deletions || 0}`);
      }
      if (item.checks) mk(doc, t2, "span", `orbit-proj-ci orbit-proj-ci--${item.checks}`, "", { title: item.checks });
      if (item.review) mk(doc,
        t2, "span", `orbit-proj-badge orbit-proj-badge--${item.review}`, item.review === "approved" ? t("Approved") : item.review === "changes" ? t("Changes requested") : t("Awaiting review"));
    });
    if (this.selected) this.renderDetail(doc, body, this.selected);
  }
  renderDetail(doc, body, item) {
    const pane = mk(doc, body, "aside", "orbit-proj-detail"), hd = mk(doc, pane, "div", "orbit-proj-detail__head");
    mk(doc, hd, "strong", "orbit-proj-title", `${item.number ? `#${item.number} ` : ""}${item.title || ""}`);
    const safeUrl = safeHttpUrl(item.url);
    if (safeUrl) mk(doc, hd, "a", "orbit-proj-tab", t("Open on GitHub"), { href: safeUrl, target: "_blank", rel: "noopener noreferrer" });
    const st = mk(doc, pane, "div", "orbit-proj-detail__subtabs");
    for (const [k, lbl] of [["conversation", t("Conversation")], ["files", t("Files changed")], ["checks", t("Checks")], ["commits",
      t("Commits")]]) mk(doc, st, "button", `orbit-proj-tab${this.subTab === k
      ? " is-active" : ""}`, lbl).addEventListener("click", () => { this.subTab = k; this.renderBody(); });
    const content = mk(doc, pane, "div", "orbit-proj-detail__content"), d = this.detail || {
      comments: [], files: [], checks: [], commits: [] };
    if (this.subTab === "conversation") {
      renderSafeBody(mk(doc, content, "div", "orbit-proj-comment"), item.body || "");
      for (const c of d.comments) {
        const box = mk(doc, content, "div", "orbit-proj-comment");
        mk(doc, box, "div", "orbit-proj-tier2", `@${c.handle}`); renderSafeBody(mk(doc, box, "div"), c.body); } }
    else if (this.subTab === "files") for (const f of d.files) mk(doc, content, "div", "orbit-proj-tier2", `${f.filename} (+${f.additions}/-${f.deletions})`);
    else if (this.subTab === "checks") for (const c of d.checks) mk(doc, content, "div", "orbit-proj-tier2", `${c.name}: ${c.status}`);
    else for (const c of d.commits) mk(doc, content, "div", "orbit-proj-tier2", `${c.sha} ${c.message}`);
    const actions = mk(doc, pane, "div", "orbit-proj-detail__actions");
    const input = mk(doc, actions, "input", "orbit-proj-filter", "", { placeholder: t("Write a comment...") });
    const runAct = async fn => {
      const token = ++this.detailToken;
      try {
        await fn();
        if (token !== this.detailToken) return;
        if (item.repo && item.number) {
          const cached = this.plugin.itemsOf(item.repo);
          const pool = item.kind === "pr"
            ? (cached.pulls || [])
            : (cached.issues || []);
          const fresh = pool.find(x => x.number === item.number)
            || [...(cached.pulls || []), ...(cached.issues || [])].find(x => x.number === item.number);
          if (fresh) this.selected = fresh;
          const detail = await this.plugin.loadDetail(item.repo, item.number, item.kind);
          if (token !== this.detailToken) return;
          this.detail = detail;
        }
        this.renderBody();
      } catch (err) {
        if (token !== this.detailToken) return;
        new Notice(String(err?.message || err));
      }
    };
    mk(doc, actions, "button", "orbit-proj-tab", t("Comment")).addEventListener("click", () => {
      const text = String(input.value || "").trim();
      if (!text) return;
      void runAct(async () => {
        await this.plugin.act("comment", item, { body: text });
        input.value = "";
      });
    });
    if (item.kind === "pr") {
      mk(doc, actions, "button", "orbit-proj-tab", t("Approve")).addEventListener("click", () => {
        const text = String(input.value || "").trim();
        void runAct(async () => {
          await this.plugin.act("review", item, { event: "APPROVE", body: text });
          if (text) input.value = "";
        });
      });
      mk(doc, actions, "button", "orbit-proj-tab", t("Request changes")).addEventListener("click", () => {
        const text = String(input.value || "").trim();
        if (!text) {
          new Notice(t("Enter a comment before requesting changes."));
          input.focus?.();
          return;
        }
        void runAct(async () => {
          await this.plugin.act("review", item, { event: "REQUEST_CHANGES", body: text });
          input.value = "";
        });
      });
    }
    mk(doc, actions, "button", "orbit-proj-tab", t("Labels")).addEventListener("click", () => {
      const tags = String(input.value || "").split(",").map(s => s.trim()).filter(Boolean);
      if (tags.length) void runAct(() => this.plugin.act("labels", item, { labels: tags }));
    });
    mk(doc, actions, "button", "orbit-proj-tab", item.state === "closed" ? t("Reopen") : t("Close")).addEventListener("click", () => {
      const nextState = item.state === "closed" ? "open" : "closed";
      void runAct(() => this.plugin.act("state", item, { state: nextState }));
    });
    mk(doc, actions, "button", "orbit-proj-tab", t("Create task")).addEventListener("click", async () => {
      try {
        const ws = this.app?.plugins?.plugins?.["orbit-personal"]?.api?.workspace;
        if (typeof ws?.createTask === "function") {
          await ws.createTask({
            title: `${item.repo}#${item.number}: ${item.title}`,
            description: safeUrl || "",
            status: "todo",
          });
          new Notice(t("Task created on Board."));
        }
      } catch (err) {
        new Notice(String(err?.message || err));
      }
    });
  }
}
module.exports = { VIEW_TYPE, renderSafeBody, safeHttpUrl, escapeHtmlAll, ProjectsView };
