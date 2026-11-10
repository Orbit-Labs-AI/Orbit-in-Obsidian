"use strict";
// Orbit Notify: the team's activity board (团队动态, 0.1.0). When a member comes in, one tab in the main area lists what
// the others did since the member's last visit (or today, or in the last 7 days): pages created, edited (body changes
// only) and deleted, each once per person with the number of changes and the newest time; tasks completed and
// decisions closed; suite releases. Grouped by member (default) or by top-level folder.
//
// The source is read when the view opens or its range changes, never in the background: one read-only `git log` of
// Markdown paths (git-history.js markdownLog, at most 2,000 commits), the body check of the rows being drawn (two blobs
// per row, in one cat-file batch, compared as the feed compares edits: activity.js sameText), and Identity's records and
// the plugin's verified release records at display time. Nothing about the board is written anywhere except the
// account's last visit (account state, namespace `notify`): `visit:head`, the HEAD commit the member saw, and `visit:at`.
// They are written when the member presses 全部标为已看, or when the tab closes after it was the active tab for at
// least five seconds; one account's devices agree. No note text is stored: the board shows names, counts and times.
const { ItemView, Notice } = require("obsidian");
const { displayName, plainTitle } = require("../../orbit-collab-core/notifications");
const { archivedPath, protectedPath, safePath } = require("../../orbit-collab-core/markdown");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { isPersonalTaskPath } = require("../../orbit-collab-core/personal-tasks");
const { sameText } = require("../../orbit-collab-core/activity");
const { decisionState } = require("../../orbit-collab-core/core");
const { openPlace } = require("../../orbit-collab-core/reveal");
const { t, language } = require("../../orbit-collab-core/i18n");
const { PAGE, sentinel } = require("../../orbit-collab-core/windowed-list");
const { DAY, node, glyph, memberList, basename } = require("./common");
const { iconButton, textButton, relativeTime } = require("./view");

const BULLETIN = "orbit-notify-bulletin";
// A range: since the last visit (the visit's HEAD, else the last 7 days), today, or the last 7 days.
const RANGES = [["visit", "Since your last visit"], ["today", "Today"], ["week", "7 days"]];
const GROUPINGS = [["member", "By member"], ["folder", "By folder"]];
// At most this many commits are read; a visit counts when the tab was active this long; the start waits at most this
// long for Orbit Sync's first cycle before it looks anyway.
const MAX_COMMITS = 2000, VISIT_MS = 5000, START_WAIT_MS = 120000;
// Orbit Sync states that end a cycle (with or without success): the session's first one lets the board open on start.
const RUNNING = new Set(["idle", "syncing", "busy", "waiting"]);
const ICONS = { created: "file-plus", edited: "file-pen-line", deleted: "file-x", task: "circle-check", decision: "vote", release: "package" };

// The board's rows from one Git read: one per person and page (renames followed within the range), oldest change first
// in `first` and newest in `last`. Pure: commits as markdownLog returns them (oldest first).
function pageRows(commits, { actor, own = false, allowed = () => true } = {}) {
  const rows = new Map(), key = (login, path) => `${login}\u0000${path}`;
  for (const commit of commits) {
    const login = commit.login || "";
    for (const entry of commit.paths || []) {
      // A rename carries every person's row of the old name to the new one.
      if (entry.status === "R" && entry.oldPath && entry.oldPath !== entry.path) {
        for (const [id, row] of [...rows]) if (row.path === entry.oldPath) { rows.delete(id); row.path = entry.path; rows.set(key(row.login, row.path), row); }
      }
      if (!own && login && login === actor) continue;
      const id = key(login, entry.path);
      let row = rows.get(id);
      if (!row) {
        row = { kind: "page", login, path: entry.path, start: entry.status === "R" ? entry.oldPath : entry.path, created: entry.status === "A", deleted: false,
          count: 0, at: 0, base: commit.parents?.[0] || "", last: "" };
        rows.set(id, row);
      }
      row.count++; row.at = Math.max(row.at, commit.at || 0); row.last = commit.sha; row.deleted = entry.status === "D";
    }
  }
  return [...rows.values()].filter(row => allowed(row.path) && !(row.created && row.deleted)).map(row => ({
    ...row, action: row.deleted ? "deleted" : row.created ? "created" : "edited", check: !row.deleted && !row.created && Boolean(row.base) }));
}
// The top-level folder of a path ("" for the vault root).
const topFolder = path => (path.includes("/") ? path.slice(0, path.indexOf("/")) : "");

class BulletinView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf); this.plugin = plugin; this.range = "visit"; this.grouping = "member"; this.own = false; this.generation = 0;
    this.activeSince = 0; this.activeMs = 0; this.shownHead = "";
  }
  getViewType() { return BULLETIN; }
  getDisplayText() { return t("Team activity"); }
  getIcon() { return "megaphone"; }
  async onOpen() {
    this.contentEl.classList.add("orbit-notify-bulletin");
    // The board lives in the main area only: a leaf restored or dragged into a sidebar gives way to a main-area tab.
    if (this.leaf.getRoot?.() !== this.app.workspace.rootSplit) { window.setTimeout(() => { void this.plugin.openBulletin({ focus: false }).then(() => this.leaf.detach()); }, 0); return; }
    // How long the tab was the active one: only a visit that was looked at counts (a background tab never writes).
    this.registerEvent(this.app.workspace.on("active-leaf-change", leaf => this.track(leaf)));
    this.track(this.app.workspace.activeLeaf);
    await this.read();
  }
  track(leaf) {
    const now = Date.now();
    if (this.activeSince) { this.activeMs += now - this.activeSince; this.activeSince = 0; }
    if (leaf === this.leaf) this.activeSince = now;
  }
  async onClose() {
    this.track(null); this.generation++; this.end?.disconnect();
    // A plugin reload closes the view too; only the member's own close counts as a visit.
    if (this.plugin.active && this.activeMs >= VISIT_MS && this.shownHead && this.range === "visit") await this.plugin.markVisit(this.shownHead).catch(() => {});
  }
  // One read for the chosen range; a newer choice supersedes a read still running. Not named `load`: Obsidian's View.open
  // calls the view's Component load, which must stay Obsidian's, or the events registered in onOpen are never released.
  async read() {
    const generation = ++this.generation, root = this.contentEl;
    root.replaceChildren(); this.end?.disconnect(); this.end = null;
    this.header(root);
    const status = node(root, "p", t("Loading team activity…"), "orbit-notify-bulletin-note");
    let data;
    try { data = await this.plugin.bulletinData(this.range, { own: this.own }); }
    catch (error) { if (generation === this.generation) status.textContent = t(error?.message || "Team activity is unavailable."); return; }
    if (generation !== this.generation) return;
    status.remove(); this.data = data; this.shownHead = data.head;
    if (data.since) node(this.sinceEl, "span", t("Since {time}", { time: new Date(data.since).toLocaleString(language()) }), "orbit-notify-bulletin-since");
    if (!data.items.length) { const box = node(root, "div", undefined, "orbit-ui-empty orbit-notify-empty"); glyph(box, "coffee", ""); node(box, "p", t(this.range === "visit" ? "Nothing new since your last visit." : "Nothing new in this range.")); return; }
    this.items = this.order(data.items); this.cursor = 0; this.lastGroup = null;
    this.list = node(root, "div", undefined, "orbit-notify-bulletin-list"); this.list.setAttribute("role", "list");
    this.end = sentinel(root, { root, more: () => this.more(), label: left => t("Show {count} older", { count: left }) });
    if (data.more) node(root, "p", t("And older changes: only the newest {count} commits were read.", { count: MAX_COMMITS }), "orbit-notify-bulletin-note");
    await this.more();
  }
  // Items in groups, groups by their newest item, items newest first.
  order(items) {
    const group = item => (this.grouping === "member" ? `m:${item.login || ""}` : item.kind === "page" ? `f:${topFolder(item.path)}` : `k:${item.kind === "release" ? "release" : "records"}`);
    const groups = new Map();
    for (const item of items) { const id = group(item); if (!groups.has(id)) groups.set(id, []); groups.get(id).push({ ...item, group: id }); }
    for (const list of groups.values()) list.sort((a, b) => b.at - a.at);
    return [...groups.values()].sort((a, b) => b[0].at - a[0].at).flat();
  }
  // The next page of rows. Edit rows are checked for a body change in batches first; rows that only moved a page,
  // rewrote links or changed properties are left out.
  async more() {
    const generation = this.generation;
    let drawn = 0;
    while (drawn < PAGE && this.cursor < this.items.length) {
      const pending = this.items.slice(this.cursor, this.cursor + 2 * PAGE).filter(item => item.check && item.body === undefined);
      if (pending.length) { await this.plugin.bodyChanged(pending); if (generation !== this.generation) return; }
      const item = this.items[this.cursor++];
      if (item.check && !item.body) continue;
      if (item.group !== this.lastGroup) { this.groupHeader(item); this.lastGroup = item.group; }
      this.row(item); drawn++;
    }
    this.end?.update(this.items.length - this.cursor);
  }
  header(root) {
    const bar = node(root, "div", undefined, "orbit-notify-bulletin-header"), top = node(bar, "div", undefined, "orbit-notify-titlebar");
    node(node(top, "h2", undefined, "orbit-notify-title"), "span", t("Team activity"));
    node(top, "span", undefined, "orbit-ui-spacer");
    iconButton(top, "refresh-cw", "Refresh", () => { void this.read(); });
    const seen = textButton(top, "Mark all as seen", () => this.act(seen, async () => { await this.plugin.markVisit(this.shownHead); this.range = "visit"; await this.read(); }), "mod-primary");
    seen.dataset.action = "seen";
    const controls = node(bar, "div", undefined, "orbit-notify-bulletin-controls");
    const chips = node(controls, "div", undefined, "orbit-ui-segmented"); chips.setAttribute("role", "tablist");
    for (const [id, label] of RANGES) {
      const chip = node(chips, "button", t(label)); chip.type = "button"; chip.dataset.range = id; chip.setAttribute("role", "tab");
      chip.classList.toggle("is-active", this.range === id); chip.setAttribute("aria-selected", String(this.range === id));
      chip.addEventListener("click", () => { if (this.range !== id) { this.range = id; void this.read(); } });
    }
    const groups = node(controls, "div", undefined, "orbit-ui-segmented");
    for (const [id, label] of GROUPINGS) {
      const chip = node(groups, "button", t(label)); chip.type = "button"; chip.dataset.grouping = id; chip.classList.toggle("is-active", this.grouping === id);
      chip.addEventListener("click", () => { if (this.grouping !== id) { this.grouping = id; void this.read(); } });
    }
    const own = node(controls, "label", undefined, "orbit-notify-bulletin-own"), box = node(own, "input"); box.type = "checkbox"; box.checked = this.own;
    node(own, "span", t("Include my own"));
    box.addEventListener("change", () => { this.own = box.checked; void this.read(); });
    this.sinceEl = node(bar, "div", undefined, "orbit-notify-bulletin-meta");
  }
  act(control, task) {
    control.disabled = true;
    void task().catch(error => new Notice(t(error?.message || "Team activity is unavailable."))).finally(() => { if (control.isConnected) control.disabled = false; });
  }
  groupHeader(item) {
    const head = node(this.list, "div", undefined, "orbit-notify-bulletin-group"); head.setAttribute("role", "heading"); head.setAttribute("aria-level", "3");
    const roster = this.data.roster;
    if (this.grouping === "member") {
      const api = this.plugin.provider();
      if (item.login && typeof api?.renderPerson === "function") { try { api.renderPerson(head, item.login, { members: roster }); } catch { /* A name below. */ } }
      node(head, "span", item.login ? displayName(item.login, roster) : t("Someone"), "orbit-notify-bulletin-group-name");
    } else {
      glyph(head, item.kind === "page" ? "folder" : item.kind === "release" ? "package" : "list-checks", "");
      node(head, "span", item.kind === "page" ? topFolder(item.path) || t("Vault root") : t(item.kind === "release" ? "Releases" : "Tasks and decisions"), "orbit-notify-bulletin-group-name");
    }
  }
  row(item) {
    const row = node(this.list, "div", undefined, `orbit-notify-bulletin-row is-${item.kind === "page" ? item.action : item.kind}`); row.setAttribute("role", "listitem");
    glyph(row, ICONS[item.kind === "page" ? item.action : item.kind] || "dot", "orbit-notify-bulletin-icon");
    const main = node(row, "div", undefined, "orbit-notify-bulletin-main"), top = node(main, "div", undefined, "orbit-notify-bulletin-title");
    const meta = node(main, "div", undefined, "orbit-ui-meta orbit-notify-bulletin-meta");
    const who = item.login ? displayName(item.login, this.data.roster) : "";
    if (this.grouping === "folder" && who) node(meta, "span", who, "orbit-notify-bulletin-who");
    const open = event => this.act(row, () => this.plugin.openBulletinItem(item, event));
    if (item.kind === "page") {
      const title = node(top, item.action === "deleted" ? "span" : "button", basename(item.path), "orbit-notify-bulletin-page"); title.title = item.path;
      if (item.action !== "deleted") { title.type = "button"; title.addEventListener("click", open); title.addEventListener("auxclick", event => { if (event.button === 1) open(event); }); }
      if (item.agent) { const chip = node(top, "span", t("Written by an agent"), "orbit-ui-chip"); chip.dataset.tone = "accent"; }
      node(meta, "span", item.action === "created" ? t("Created the page") : item.action === "deleted" ? t("Deleted the page") : t("Edited {count} times", { count: item.count }));
      if (this.grouping === "member" && item.path.includes("/")) node(meta, "span", item.path.slice(0, item.path.lastIndexOf("/")), "orbit-notify-bulletin-folder");
    } else {
      const title = node(top, "button", plainTitle(item.title || "", 120) || t("Untitled"), "orbit-notify-bulletin-page"); title.type = "button"; title.addEventListener("click", open);
      node(meta, "span", t(item.kind === "task" ? "Completed the task" : item.kind === "decision" ? (item.outcome ? "Closed the decision: {outcome}" : "Closed the decision") : "Released an update",
        { outcome: item.outcome || "" }));
    }
    const time = node(meta, "span", relativeTime(item.at), "orbit-notify-time"); time.title = new Date(item.at).toLocaleString(language());
    if (item.kind === "page" && item.action !== "deleted") textButton(node(main, "div", undefined, "orbit-notify-bulletin-actions"), "View changes", () => this.act(row, () => this.plugin.openBulletinChanges(item, this.data.since)), "mod-quiet").dataset.action = "changes";
  }
}

// The board as plugin methods (mixed into the plugin like the other parts).
class Bulletin {
  // The board for a range: { head, since, items, more, roster }. One Git read; Identity's records at display time.
  async bulletinData(range, { own = false } = {}) {
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.sameIdentity(actor, api)) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    await this.ensureAccount(actor, api);
    const git = await this.gitReader(), head = await git.head(), store = this.store(actor), now = Date.now();
    if (!head) throw new Error("Team activity needs a vault that is a Git repository with commits.");
    let base = null, since = range === "today" ? new Date(new Date().setHours(0, 0, 0, 0)).getTime() : now - 7 * DAY;
    if (range === "visit") {
      const visit = store.get("visit:head"), at = store.get("visit:at");
      // A visit commit unknown here (a fresh clone, rewritten history) falls back to the last 7 days.
      if (typeof visit === "string" && await git.exists(visit).catch(() => false)) { base = visit; if (Number.isSafeInteger(at)) since = at; }
    }
    const span = this.logger?.span?.("notify.bulletin");
    const { commits, more } = base === head ? { commits: [], more: false } : await git.markdownLog({ base, head, since: base ? 0 : since, max: MAX_COMMITS });
    span?.end?.({ commits: commits.length });
    const allowed = path => safePath(path) && !protectedPath(path) && !archivedPath(path, this.app) && !inStore(path) && !isPersonalTaskPath(path)
      && (!this.app.vault.getAbstractFileByPath(path) || this.allowed(path, api));
    const pages = pageRows(commits, { actor, own, allowed }).map(row => {
      const file = this.app.vault.getAbstractFileByPath(row.path);
      return { ...row, agent: Boolean(file && this.app.metadataCache.getFileCache(file)?.frontmatter?.origin === "agent") };
    });
    const from = since, mine = login => !own && login === actor;
    return { head, since: from, more, roster: memberList(api), items: [...pages, ...this.recordItems(api, from, mine), ...(await this.releaseItems(from, mine))] };
  }
  // Tasks completed and decisions closed since `from`, from Identity's records as they are now (the decision's computed
  // state, as the reminders use it). A task's completion is its latest event that set status done, or, for a task in a
  // member file, the time and member of its last update.
  recordItems(api, from, mine) {
    const items = [], list = kind => { try { return api.list(kind) || []; } catch { return []; } };
    const latest = (record, test) => { let found = null; for (const event of record.history || []) if (test(event.patch || {}) && (!found || String(event.at) > String(found.at))) found = event; return found; };
    for (const task of list("task")) {
      if (task.values?.status !== "done") continue;
      const event = latest(task, patch => patch.status === "done"), at = Date.parse(event?.at || task.values.updatedAt || ""), login = event ? event.by || event.actor : task.values.updatedBy;
      if (Number.isFinite(at) && at >= from && !mine(login)) items.push({ kind: "task", id: task.id, title: task.values.title, login: login || "", at });
    }
    const ballots = list("ballot"), team = (() => { try { return api.team?.() || null; } catch { return null; } })(), now = Date.now();
    for (const decision of list("decision")) {
      let state = null;
      try { state = decisionState(decision, ballots.filter(ballot => ballot.values?.decisionId === decision.id || ballot.id.startsWith(`${decision.id}--`)), { team, now }); } catch { state = null; }
      if (!state || !["closed", "ended"].includes(state.phase)) continue;
      const event = state.phase === "closed" ? latest(decision, patch => patch.status === "closed") : null;
      const at = state.phase === "closed" ? Date.parse(event?.at || "") : Date.parse(state.deadline || ""), login = event ? event.by || event.actor : decision.values?.owner;
      const outcome = decision.values?.outcome || state.outcome || "", label = decision.values?.options?.find?.(option => option?.id === outcome)?.label || (["yes", "no", "other"].includes(outcome) ? t(outcome[0].toUpperCase() + outcome.slice(1)) : outcome);
      if (Number.isFinite(at) && at >= from && at <= now && !mine(login)) items.push({ kind: "decision", id: decision.id, title: decision.values?.title, outcome: typeof label === "string" ? label : "", login: login || "", at });
    }
    return items;
  }
  async releaseItems(from, mine) {
    let records = [];
    try { records = await this.releases(); } catch { records = []; }
    return records.map(record => ({ kind: "release", path: record.path, title: record.title, login: record.by, at: Date.parse(record.at) }))
      .filter(item => Number.isFinite(item.at) && item.at >= from && !mine(item.login));
  }
  // Whether each edit row changed the page's body between the row's first parent and its last commit (sets `body`). One
  // cat-file batch for all of them; a version Git cannot supply counts as changed.
  async bodyChanged(rows) {
    const specs = rows.flatMap(row => [`${row.base}:${row.start}`, `${row.last}:${row.path}`]);
    let blobs = null;
    try { blobs = await this.readBlobs(specs); } catch { blobs = null; }
    for (const row of rows) {
      const a = blobs?.get(`${row.base}:${row.start}`)?.text, b = blobs?.get(`${row.last}:${row.path}`)?.text;
      row.body = typeof a === "string" && typeof b === "string" ? !sameText(a, b) : true;
    }
  }
  // The last visit: the HEAD the member saw (or HEAD now) and the time, for every device of the account.
  async markVisit(head = "") {
    const api = this.provider(), actor = api?.getActor?.();
    if (!actor || !this.sameIdentity(actor, api)) throw new Error("Enable Orbit Identity, refresh identity and resolve diagnostics first.");
    const store = await this.ensureAccount(actor, api), at = head || await (await this.gitReader()).head();
    if (!at) throw new Error("Team activity needs a vault that is a Git repository with commits.");
    store.setMany({ "visit:head": at, "visit:at": Date.now() });
  }
  async openBulletinItem(item, event = null) {
    if (item.kind === "page") {
      if (!this.app.vault.getAbstractFileByPath(item.path)) throw new Error("This page is no longer available.");
      return openPlace(this.app, { path: item.path }, { mode: this.openMode(event) });
    }
    if (item.kind === "task") return this.openTask(item.id);
    if (item.kind === "decision") return this.openDecision(item.id);
    return this.openRelease(item.path, "notes", event);
  }
  // The suite's diff view of the page, with the changes since the range's start as its first entry.
  async openBulletinChanges(item, since) {
    if (!this.app.vault.getAbstractFileByPath(item.path)) throw new Error("This page is no longer available.");
    return require("../../orbit-collab-core/changes").openChanges(this.app, item.path, Number.isSafeInteger(since) && since > 0 ? { since } : {});
  }
  // Opens the board in the main area (a background open keeps the note in front). A board that is open already is shown
  // and, when the member opens it (focus), read again: it may hold what it read on start, long before (0.1.0).
  async openBulletin({ focus = true } = {}) {
    if (!this.active) return null;
    const workspace = this.app.workspace;
    let leaf = workspace.getLeavesOfType(BULLETIN).find(item => item.getRoot?.() === workspace.rootSplit);
    const open = leaf?.view instanceof BulletinView ? leaf.view : null;
    if (open && focus) void open.read();
    if (!leaf) {
      const previous = workspace.getMostRecentLeaf?.(workspace.rootSplit) || null;
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: BULLETIN, active: focus });
      if (!focus && previous && previous !== leaf) { try { workspace.setActiveLeaf(previous, { focus: true }); } catch { /* The board stays in front. */ } }
    }
    if (focus) { workspace.setActiveLeaf?.(leaf, { focus: true }); await workspace.revealLeaf?.(leaf); }
    return leaf.view;
  }
  // On start (the device's choice, on by default): after Orbit Sync's first finished cycle of this session (without Orbit
  // Sync, after the Git feed's first run), the board opens once as a background tab when the range since the last visit
  // holds changes by others. Nothing opens when a board is already open.
  bulletinStart() {
    if (this.device?.bulletinOnStart === false || this.bulletinStarted) return;
    const sync = () => { try { const api = this.syncApi(); return typeof api?.status === "function" ? api.status() : null; } catch { return null; } };
    const ready = () => {
      if (this.bulletinForce) return true;
      const status = sync();
      if (!status || ["off", "unsupported", "paused"].includes(status.state)) return this.feed?.status?.state && this.feed.status.state !== "idle";
      return status.at > 0 || !RUNNING.has(status.state);
    };
    const go = async () => {
      if (this.bulletinStarted || !this.active || !ready()) return;
      this.bulletinStarted = true; this.bulletinCheck = null;
      if (this.app.workspace.getLeavesOfType(BULLETIN).length) return;
      try { const data = await this.bulletinData("visit"); if (data.items.length) await this.openBulletin({ focus: false }); }
      catch { this.bulletinStarted = false; /* Identity not ready yet: the next sync or feed run asks again. */ }
    };
    this.bulletinCheck = () => { void go(); };
    this.registerEvent(this.app.workspace.on("orbit-sync:changed", () => this.bulletinCheck?.()));
    // A sync that never finishes a cycle does not hold the board back forever.
    const timer = setTimeout(() => { if (!this.bulletinStarted) { this.bulletinForce = true; this.bulletinCheck?.(); } }, START_WAIT_MS);
    this.register(() => clearTimeout(timer));
    void go();
  }
}

module.exports = { BulletinView, Bulletin, BULLETIN, pageRows };
