"use strict";
const { ItemView, Notice } = require("obsidian");
const { ensureKitStyles } = require("../../../../orbit-core/ui/kit-styles");
const { t, language } = require("../../../../orbit-core/runtime/i18n");
const { sanitizeRenderedDom } = require("../../../../orbit-core/markdown/safe-markdown");
const { requestRefusal } = require("../../../../orbit-core/runtime/request-errors");
const { runBusy } = require("../../../../orbit-core/ui/loading");
const { composingKey } = require("../../../../orbit-core/ui/composition");
const { repoKey, itemKey } = require("../../../../orbit-core/projects/entities");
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
const CHECK_WORDS = { success: () => t("Passed"), failure: () => t("Failed"), pending: () => t("Still running"), skipped: () => t("Skipped") };
const REVIEW_WORDS = { approved: () => t("Approved"), changes: () => t("Changes requested"), pending: () => t("Awaiting review") };
const wordOf = (words, key) => (Object.hasOwn(words, key) ? words[key]() : String(key || ""));
function stateWord({ state, draft }) {
  if (state === "merged") return t("Merged");
  if (state === "closed") return t("Closed on GitHub");
  return draft ? t("Draft") : t("Still open");
}
const refOf = item => itemKey(item.repo, item.number);
const busy = (control, work) => runBusy(control, work, { onSlow() {} });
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
    this.detailError = null;
    this.activeRepo = "";
    this.detailToken = 0;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return t("Orbit Projects"); }
  getIcon() { return "git-pull-request"; }
  async onOpen() {
    this.closed = false;
    ensureKitStyles(this.contentEl, "base", this.plugin);
    this.onKey = e => this.handleKey(e);
    this.contentEl.addEventListener("keydown", this.onKey);
    this.contentEl.setAttribute("tabindex", "0");
    this.render();
  }
  async onClose() {
    this.closed = true;
    this.contentEl?.removeEventListener?.("keydown", this.onKey);
    if (this.contentEl) this.contentEl.textContent = "";
  }
  visibleItems() {
    const q = this.filter.trim().toLowerCase();
    const list = this.plugin.itemsOf(this.activeRepo);
    const src = this.tab === "published"
      ? (this.plugin.publications || []).filter(x => !this.activeRepo || repoKey(x.repo) === repoKey(this.activeRepo))
      : list[this.tab === "pr" ? "pulls" : "issues"] || [];
    return q ? src.filter(x => `${x.number || ""} ${x.title || ""} ${x.handle || ""} ${(x.labels || []).join(" ")}`.toLowerCase().includes(q)) : src;
  }
  handleKey(e) {
    if (composingKey(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = String(e.target?.tagName || "").toUpperCase();
    if (e.key === "Escape") {
      if (this.selected) {
        this.select(null);
        this.renderBody();
      } else if (this.filter) {
        this.filter = "";
        if (this.filterEl) this.filterEl.value = "";
        this.renderList();
      }
      return;
    }
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const rows = this.visibleItems();
    if (e.key === "j" && rows.length) this.moveTo(Math.min(rows.length - 1, this.selectedIdx + 1));
    else if (e.key === "k" && rows.length) this.moveTo(Math.max(0, this.selectedIdx - 1));
    else if (e.key === "Enter" && rows[this.selectedIdx] && tag !== "BUTTON" && tag !== "A") void this.openItem(rows[this.selectedIdx]);
    else if (e.key === "/") { e.preventDefault(); this.filterEl?.focus?.(); }
    else if (e.key === "r") this.refresh();
  }
  moveTo(index) {
    this.selectedIdx = index;
    this.renderList();
    this.rowEls[index]?.scrollIntoView?.({ block: "nearest" });
  }
  refresh() { return this.plugin.run("refresh", () => this.plugin.refreshRepo(this.activeRepo, { fresh: true })); }
  select(item) {
    this.detailToken++;
    this.selected = item;
    this.detail = null;
    this.detailError = null;
    this.subTab = "conversation";
  }
  showRepo(repo) {
    if (this.activeRepo === repo) return;
    this.activeRepo = repo;
    this.selectedIdx = -1;
    this.select(null);
    void this.plugin.showList(repo);
  }
  async show(repo, number = 0) {
    this.showRepo(repo);
    this.render();
    if (!number) return;
    const find = () => ["pulls", "issues"].flatMap(kind => this.plugin.itemsOf(repo)[kind] || []).find(x => x.number === number);
    if (!find()) await this.plugin.refreshRepo(repo);
    const item = find();
    if (!item) throw requestRefusal(t("{ref} is not in the list. Open it on GitHub.", { ref: `${repo}#${number}` }), "NOT_FOUND");
    this.tab = item.kind === "pr" ? "pr" : "issue";
    this.render();
    await this.openItem(item);
  }
  async openItem(item) {
    this.select(item);
    this.renderBody();
    if (item.number && item.repo) await this.loadDetail();
  }
  async loadDetail() {
    const token = ++this.detailToken, item = this.selected;
    try {
      const detail = await this.plugin.loadDetail(item.repo, item.number, item.kind);
      if (token !== this.detailToken) return;
      this.detail = detail;
      this.detailError = null;
      if (detail.item) this.selected = { ...item, ...detail.item };
    } catch (error) {
      if (token !== this.detailToken) return;
      this.detailError = error;
    }
    if (!this.closed) this.renderBody();
  }
  render() {
    if (this.closed) return;
    const doc = this.contentEl.ownerDocument || globalThis.document, root = this.contentEl;
    const projects = this.plugin.projects();
    if (!projects.some(p => p.repo === this.activeRepo)) this.showRepo(projects[0]?.repo || "");
    const signature = JSON.stringify([projects.map(p => p.repo), language()]);
    if (signature !== this.headSignature || this.bodyEl?.parentNode !== root) this.renderHead(doc, root, projects);
    this.headSignature = signature;
    this.selectEl.value = this.activeRepo;
    for (const [tab, button] of this.tabEls) button.className = `orbit-proj-tab${this.tab === tab ? " is-active" : ""}`;
    this.renderBody();
  }
  renderHead(doc, root, projects) {
    root.textContent = "";
    root.className = "orbit-proj-root";
    this.paneKey = "";
    const head = mk(doc, root, "div", "orbit-proj-header");
    this.selectEl = mk(doc, head, "select", "orbit-proj-select", "", { "aria-label": t("Repository (account/repo)") });
    for (const repo of new Set(projects.map(p => p.repo))) mk(doc, this.selectEl, "option", "", repo, { value: repo });
    this.selectEl.addEventListener("change", () => {
      this.showRepo(this.selectEl.value);
      this.renderBody();
    });
    const tabs = mk(doc, head, "div", "orbit-proj-tabs");
    this.tabEls = [["pr", t("Pull requests")], ["issue", t("Issues")], ["published", t("Published")]].map(([tab, label]) => {
      const button = mk(doc, tabs, "button", "orbit-proj-tab", label);
      button.addEventListener("click", () => {
        this.tab = tab;
        this.selectedIdx = -1;
        this.select(null);
        void this.plugin.showList(this.activeRepo);
        this.render();
      });
      return [tab, button];
    });
    this.filterEl = mk(doc, head, "input", "orbit-proj-filter", "", { type: "search", placeholder: t("Filter items...") });
    this.filterEl.value = this.filter;
    this.filterEl.addEventListener("input", () => {
      this.filter = this.filterEl.value;
      this.selectedIdx = -1;
      this.renderList();
    });
    const refresh = mk(doc, head, "button", "orbit-proj-tab", t("Refresh"));
    refresh.addEventListener("click", () => void busy(refresh, () => this.refresh()));
    mk(doc, head, "button", "orbit-proj-tab", t("Bind folder")).addEventListener("click", () => this.plugin.openBindModal({}));
    const newIssue = mk(doc, head, "button", "orbit-proj-tab", t("New issue"));
    newIssue.addEventListener("click", () => {
      const title = this.filter.trim();
      if (!this.activeRepo || !title) { this.filterEl.focus?.(); return; }
      void busy(newIssue, () => this.plugin.run("new-issue", async () => {
        await this.plugin.createQuickIssue(this.activeRepo, title);
        if (this.filter.trim() === title) this.filter = this.filterEl.value = "";
        if (!this.closed) this.renderList();
      }));
    });
    this.bodyEl = mk(doc, root, "div", "orbit-proj-body");
    this.listEl = mk(doc, this.bodyEl, "div", "orbit-proj-list");
  }
  renderBody() {
    if (!this.bodyEl) { this.render(); return; }
    this.renderList();
    this.renderDetail();
  }
  renderList() {
    const doc = this.contentEl.ownerDocument || globalThis.document, list = this.listEl, rows = this.visibleItems(), scrolled = list.scrollTop;
    const line = text => mk(doc, list, "div", "orbit-proj-empty", text);
    list.textContent = "";
    if (this.plugin.bindingsProblem) line(this.plugin.bindingsProblem);
    if (!this.plugin.projects().length) {
      if (!this.plugin.bindingsProblem) line(t("No project connected."));
      return;
    }
    const { run, error } = this.plugin.listState(this.activeRepo), isRead = this.tab !== "published";
    if (isRead && error) line(this.plugin.words(error, "refresh"));
    else if (!rows.length) line(isRead && run ? t("Loading…") : t("No items match."));
    this.rowEls = rows.map((item, i) => this.renderRow(doc, list, item, i));
    if (isRead && this.plugin.itemsOf(this.activeRepo).more?.[this.tab === "pr" ? "pulls" : "issues"]) {
      line(t("Only the items updated last are listed. The older ones are on GitHub."));
    }
    if (scrolled) list.scrollTop = scrolled;
  }
  renderRow(doc, list, item, index) {
    const isSelected = index === this.selectedIdx || (this.selected?.number === item.number && Boolean(item.number));
    const row = mk(doc, list, "div", `orbit-proj-row${isSelected ? " is-selected" : ""}`);
    row.addEventListener("click", () => { this.selectedIdx = index; void this.openItem(item); });
    const t1 = mk(doc, row, "div", "orbit-proj-tier1"), t2 = mk(doc, row, "div", "orbit-proj-tier2");
    if (item.number) mk(doc, t1, "span", "orbit-proj-num", `#${item.number}`);
    mk(doc, t1, "span", "orbit-proj-title", item.title || item.path);
    if (item.state) mk(doc, t1, "span", `orbit-proj-badge orbit-proj-badge--${item.state}`, stateWord(item));
    if (item.handle) mk(doc, t2, "span", "", `@${item.handle}`);
    if (item.additions || item.deletions) {
      const total = Math.max(1, (item.additions || 0) + (item.deletions || 0)), bar = mk(doc, t2, "span", "orbit-proj-diffbar");
      const track = mk(doc, bar, "span", "orbit-proj-diffbar__track");
      mk(doc, track, "span", "orbit-proj-diffbar__add").style.width = `${Math.round(((item.additions || 0) / total) * 100)}%`;
      mk(doc, track, "span", "orbit-proj-diffbar__del").style.width = `${Math.round(((item.deletions || 0) / total) * 100)}%`;
      mk(doc, bar, "span", "", `+${item.additions || 0}/-${item.deletions || 0}`);
    }
    if (item.checks) mk(doc, t2, "span", `orbit-proj-ci orbit-proj-ci--${item.checks}`, "", { title: wordOf(CHECK_WORDS, item.checks) });
    if (item.review) mk(doc, t2, "span", `orbit-proj-badge orbit-proj-badge--${item.review}`, wordOf(REVIEW_WORDS, item.review));
    return row;
  }
  renderDetail() {
    const doc = this.contentEl.ownerDocument || globalThis.document, item = this.selected;
    const key = item ? JSON.stringify([refOf(item), item.kind, item.state, item.title, item.url, language()]) : "";
    if (key !== this.paneKey) {
      const hadFocus = Boolean(this.inputEl) && doc.activeElement === this.inputEl;
      this.paneEl?.remove();
      this.paneEl = this.inputEl = null;
      if (item) this.renderPane(doc, item);
      if (hadFocus) this.inputEl?.focus?.();
      this.paneKey = key;
    }
    if (item) this.renderContent(doc, item);
  }
  renderPane(doc, item) {
    const pane = this.paneEl = mk(doc, this.bodyEl, "aside", "orbit-proj-detail"), hd = mk(doc, pane, "div", "orbit-proj-detail__head");
    mk(doc, hd, "strong", "orbit-proj-title", `${item.number ? `#${item.number} ` : ""}${item.title || ""}`);
    const safeUrl = safeHttpUrl(item.url);
    if (safeUrl) mk(doc, hd, "a", "orbit-proj-tab", t("Open on GitHub"), { href: safeUrl, target: "_blank", rel: "noopener noreferrer" });
    const tabs = mk(doc, pane, "div", "orbit-proj-detail__subtabs");
    const names = [["conversation", t("Conversation")], ...(item.kind === "pr" ? [["files", t("Files changed")], ["checks", t("Checks")], ["commits", t("Commits")]] : [])];
    this.subTabEls = names.map(([name, label]) => {
      const button = mk(doc, tabs, "button", "orbit-proj-tab", label);
      button.addEventListener("click", () => { this.subTab = name; this.renderDetail(); });
      return [name, button];
    });
    this.contentPane = mk(doc, pane, "div", "orbit-proj-detail__content");
    this.renderActions(doc, mk(doc, pane, "div", "orbit-proj-detail__actions"), item);
  }
  renderContent(doc, item) {
    for (const [name, button] of this.subTabEls) button.className = `orbit-proj-tab${this.subTab === name ? " is-active" : ""}`;
    const content = this.contentPane, scrolled = this.contentTab === this.subTab ? content.scrollTop : 0, { detail } = this;
    const line = text => mk(doc, content, "div", "orbit-proj-tier2", text);
    content.textContent = "";
    this.contentTab = this.subTab;
    if (this.subTab === "conversation") {
      if (item.body) renderSafeBody(mk(doc, content, "div", "orbit-proj-comment"), item.body);
      for (const c of detail?.comments || []) {
        const box = mk(doc, content, "div", "orbit-proj-comment");
        mk(doc, box, "div", "orbit-proj-tier2", `@${c.handle}`);
        renderSafeBody(mk(doc, box, "div"), c.body);
      }
    } else if (this.subTab === "files") for (const f of detail?.files || []) line(`${f.filename} (+${f.additions}/-${f.deletions})`);
    else if (this.subTab === "checks") for (const c of detail?.checks || []) line(`${c.name}: ${wordOf(CHECK_WORDS, c.status)}`);
    else for (const c of detail?.commits || []) line(`${c.sha} ${c.message}`);
    const part = this.subTab === "conversation" ? "comments" : this.subTab, error = this.detailError || detail?.failed?.[part];
    if (error) line(this.plugin.words(error, "detail"));
    else if (!detail && item.number) line(t("Loading…"));
    else if (detail?.more?.[part]) line(t("The list goes on. The rest is on GitHub."));
    if (scrolled) content.scrollTop = scrolled;
  }
  renderActions(doc, actions, item) {
    const ref = refOf(item), { drafts } = this.plugin;
    const input = this.inputEl = mk(doc, actions, "input", "orbit-proj-filter", "", { placeholder: t("Write a comment...") });
    input.value = drafts.get(ref) || "";
    input.addEventListener("input", () => { if (input.value) drafts.set(ref, input.value); else drafts.delete(ref); });
    const buttons = [];
    const button = (label, act) => {
      const control = mk(doc, actions, "button", "orbit-proj-tab", label);
      buttons.push(control);
      control.addEventListener("click", () => {
        if (this.plugin.acting.has(ref)) return;
        const written = input.value;
        const run = act(String(written || "").trim());
        if (!run) return;
        this.plugin.acting.add(ref);
        for (const other of buttons) other.disabled = other !== control;
        void busy(control, () => this.perform(item, written, run)).finally(() => {
          this.plugin.acting.delete(ref);
          for (const other of buttons) other.disabled = false;
        });
      });
    };
    button(t("Comment"), text => text && { kind: "comment", data: { body: text } });
    if (item.kind === "pr" && item.state === "open") {
      button(t("Approve"), text => ({ kind: "review", data: { event: "APPROVE", body: text, headSha: this.detail?.headSha } }));
      button(t("Request changes"), text => {
        if (text) return { kind: "review", data: { event: "REQUEST_CHANGES", body: text, headSha: this.detail?.headSha } };
        new Notice(t("Enter a comment before requesting changes."));
        input.focus?.();
        return null;
      });
    }
    button(t("Add labels"), text => {
      const labels = [...new Set(text.split(/[,\uff0c]/).map(s => s.trim()).filter(Boolean))];
      if (labels.length) return { kind: "labels", data: { labels } };
      new Notice(t("Write the labels into the field first, separated by commas."));
      input.focus?.();
      return null;
    });
    if (item.state === "open" || item.state === "closed") {
      const next = item.state === "closed" ? "open" : "closed";
      button(next === "open" ? t("Reopen") : t("Close"), () => ({ kind: "state", data: { state: next }, keepsText: true }));
    }
    button(t("Create task"), () => ({ kind: "task", keepsText: true }));
  }
  async perform(item, written, { kind, data, keepsText = false }) {
    const ref = refOf(item), { plugin } = this;
    try {
      if (kind === "task") {
        new Notice(await plugin.createTask(item) ? t("Task created on Board.") : t("Your Board has a task for this already."));
        return;
      }
      await plugin.act(kind, item, data);
    } catch (error) {
      plugin.say(error, kind);
      if (error?.code === "CONFLICT" && this.isShown(ref)) await this.loadDetail();
      return;
    }
    if (!keepsText) {
      if (plugin.drafts.get(ref) === written) plugin.drafts.delete(ref);
      if (this.isShown(ref) && this.inputEl?.value === written) this.inputEl.value = "";
    }
    if (!this.isShown(ref)) return;
    const { pulls = [], issues = [] } = plugin.itemsOf(item.repo);
    this.selected = [...pulls, ...issues].find(x => x.number === item.number) || this.selected;
    this.renderBody();
    await this.loadDetail();
  }
  isShown(ref) { return !this.closed && Boolean(this.selected) && refOf(this.selected) === ref; }
}
module.exports = { VIEW_TYPE, renderSafeBody, safeHttpUrl, escapeHtmlAll, stateWord, ProjectsView };
