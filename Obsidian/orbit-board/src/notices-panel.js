"use strict";

const { Component } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { flashElement } = require("../../orbit-core/collab/flash");
const { plainLine, fileName, renderMarkdown, openMenu, memberLabelMap, followPath: resolveMovePath } = require("./ui");
const { kindIcon, rowAction, appOf, groupSpec, openDetailOf, panelRow, runView, syncPanel, wireMenu } = require("./rows");
const { NOTIFY_MISSING, NoticeModal, agentTags, noticeModel, notifyApi } = require("./notice-dialog");

const AUDIENCE = {
  everyone: ["megaphone", "accent"], direct: ["message-circle", "blue"],
  orbit: ["triangle-alert", "gray"], sent: ["send", "gray"],
};
const NOTICE_KINDS = {
  release: ["package", "Release"], orbit: ["triangle-alert", "Orbit notice"], report: ["bot", "Report"],
};
const DAY_TITLES = Object.freeze({
  today: "Today", yesterday: "Yesterday", week: "Earlier this week", month: "Earlier this month",
});
const MONTH_KEY = /^(\d{4})-(\d{2})$/;

const monthTitles = new Map();

const sepOf = () => language() === "en" ? ", " : "、";

const fromOrbit = item => item?.system === true;

const noticeTime = item => {
  const at = item?.record ? item.record.at : item?.at;
  const ms = typeof at === "number" ? at : Date.parse(at || "");
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
};
const newestNotices = list => list.map((item, i) => [noticeTime(item), i, item]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, , item]) => item);

function dayKey(time, now = Date.now()) {
  const d = new Date(Number.isFinite(time) && time > 0 ? time : 0), today = new Date(now);
  const y = today.getFullYear(), m = today.getMonth(), day = today.getDate(), at = d.getTime();
  const start = off => new Date(y, m, day - off).getTime();
  if (at >= start(0)) return "today";
  if (at >= start(1)) return "yesterday";
  if (at >= start((today.getDay() + 6) % 7)) return "week";
  if (at >= new Date(y, m, 1).getTime()) return "month";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function dayTitle(key, { t: tr = s => s, lang = "en" } = {}) {
  if (Object.hasOwn(DAY_TITLES, key)) return tr(DAY_TITLES[key]);
  const m = MONTH_KEY.exec(String(key));
  if (!m) return String(key);
  const k = `${lang}:${key}`;
  if (!monthTitles.has(k)) {
    let text = key;
    try { text = new Intl.DateTimeFormat(lang, { year: "numeric", month: "long" }).format(new Date(Number(m[1]), Number(m[2]) - 1, 1)); } catch {}
    monthTitles.set(k, text);
  }
  return monthTitles.get(k);
}

function byDay(items, now = Date.now()) {
  const days = new Map();
  for (const item of newestNotices(items)) {
    const k = dayKey(noticeTime(item), now);
    (days.get(k) || days.set(k, []).get(k)).push(item);
  }
  return [...days].map(([key, list]) => ({ key, items: list }));
}

function placeNotices(items, { sent = () => false, kept = new Set(), archived = new Set() } = {}) {
  const p = { fresh: [], archive: [], sent: [] };
  for (const i of items) (sent(i) ? p.sent : (!archived.has(i.id) && (i.read !== true || kept.has(i.id))) ? p.fresh : p.archive).push(i);
  return { fresh: newestNotices(p.fresh), archive: newestNotices(p.archive), sent: newestNotices(p.sent) };
}

function settleVisit(items, { kept, archived }) {
  for (const i of items) {
    if (i.read !== true && i.row && !archived.has(i.id)) kept.add(i.id);
    if (i.read === true) archived.delete(i.id);
  }
  const known = new Set(items.map(i => i.id));
  for (const set of [kept, archived]) for (const id of [...set]) if (!known.has(id)) set.delete(id);
}

function followNoticePath(app, plugin, path) {
  if (typeof path !== "string" || !path || app?.vault?.getAbstractFileByPath?.(path)) return path;
  const found = resolveMovePath(plugin?.provider?.(), path);
  return found && app?.vault?.getAbstractFileByPath?.(found) ? found : path;
}

const groupOf = (item, actor) => item.kind === "release" ? "everyone"
  : (fromOrbit(item) || item.kind === "orbit") ? "orbit"
    : !item.record ? "direct"
      : item.mine && !(item.agent && item.record.to.includes(actor)) ? "sent"
        : item.everyone ? "everyone" : "direct";
const noticeTitle = item => item.record ? item.record.title || plainLine(item.record.body) : item.title || plainLine(item.body || "");
const noticeBody = item => item.record ? item.record.body : item.body || "";
const senderName = (item, label) => fromOrbit(item) ? t("Orbit") : (item.record?.by || item.by ? label(item.record ? item.record.by : item.by) : t("Orbit"));

function recipientsText(rec, actor, label) {
  if (noticeModel().forEveryone(rec)) return t("To everyone");
  const others = rec.to.filter(l => l !== actor);
  if (others.length < rec.to.length) return others.length ? t("To you and {count} others", { count: others.length }) : t("To you");
  return t("To {names}", { names: others.map(label).join(", ") });
}

const audienceOf = (item, actor) => ({
  me: typeof item.toMe === "boolean" ? item.toMe : item.record ? noticeModel().addressedTo(item.record, actor) : !item.mine || item.kind === "report",
  agents: item.toMyAgents === true,
  sent: item.mine === true && !fromOrbit(item),
});

function recipientNames(item, actor, label) {
  const tags = agentTags();
  if (Array.isArray(item.recipients) && item.recipients.length && typeof tags.identityLabel === "function") return item.recipients.map(id => tags.identityLabel(id, actor));
  if (!item.record) return [t(item.kind === "release" ? "Everyone" : "To you")];
  return noticeModel().forEveryone(item.record) ? [t("Everyone")] : item.record.to.map(l => l === actor ? t("Me") : label(l));
}

function jumpTargets(app, plugin, item, api, view = null) {
  if (!item.record) return item.open && item.row && typeof api?.openActivity === "function" ? [{ icon: "arrow-up-right", label: t("Open"), run: () => api.openActivity(item.row) }] : [];
  const rec = item.record;
  return [
    ...(rec.paths || []).map(p => followNoticePath(app, plugin, p)).map(p => ({ icon: "file-text", label: t("Open {name}", { name: fileName(p) }), run: () => plugin.openNote(p) })),
    ...(rec.tasks || []).map(id => ({ icon: "list-checks", label: t("Open task"), detail: id, run: () => view ? openDetailOf(view, "task", id) : plugin.openTask(id) })),
    ...(rec.decisions || []).map(id => ({ icon: "vote", label: t("Open decision"), detail: id, run: () => view ? openDetailOf(view, "decision", id) : plugin.openDecision(id) })),
  ].slice(0, 20);
}

const noticesPanel = {
  noticeAll(snap) {
    try { const b = notifyApi(appOf(this))?.notices(); return b && b.actor === snap.actor ? b.items : null; }
    catch { return null; }
  },
  noticeItems(snap) {
    if (!notifyApi(appOf(this))) return null;
    const all = this.noticeAll(snap);
    if (!all) return [];
    const member = this.state.filters.assignee, q = this.state.filters.query.trim().toLocaleLowerCase(), aud = this.noticeAudience?.() || [];
    return all.filter(item => {
      const by = fromOrbit(item) ? "" : item.record ? item.record.by : item.by || "", to = item.record ? item.record.to : [];
      if (member && member !== "@me" && by !== member && !to.includes(member)) return false;
      if (aud.length && !aud.some(id => audienceOf(item, snap.actor)[id])) return false;
      return !q || [noticeTitle(item), noticeBody(item)].some(s => s.toLocaleLowerCase().includes(q));
    });
  },
  noticeCount(snap) {
    const items = this.noticeItems(snap) || [];
    return this.tabMember("notices") === "@me" ? items.filter(i => i.row && !i.read).length : items.length;
  },
  noticeVisit() {
    return this.noticeState ||= { open: new Set(), kept: new Set(), archived: new Set(), localRead: new Set(), owners: new Map() };
  },
  syncExternalNoticeRead() {
    const st = this.noticeState;
    if (!st) return;
    for (const i of this.noticeAll(this.plugin.snapshot?.() || {}) || []) {
      if (i.read === true && !st.open.has(i.id) && !st.localRead.has(i.id)) st.kept.delete(i.id);
    }
  },
  endNoticeVisit() {
    const st = this.noticeVisit();
    st.kept.clear(); st.archived.clear(); st.localRead.clear();
    for (const e of st.owners.values()) this.removeChild?.(e.owner);
    st.owners.clear();
  },

  renderNotices(snap) {
    const compact = this.opt("density", "notices") === "compact", lang = language(), actor = snap.actor;
    const items = this.noticeItems(snap);
    if (!items) {
      this.showArchiveRead(0);
      syncPanel(this, "notices", { empty: { icon: "messages-square", text: t(NOTIFY_MISSING) } });
      this.pruneNoticeOwners();
      return;
    }
    const st = this.noticeVisit(), all = this.noticeAll(snap) || items;
    settleVisit(all, st);
    const labels = memberLabelMap(snap), label = l => labels.get(l) || `@${l}`, doc = this.board.ownerDocument, focus = this.focusNotice || "";
    const pl = placeNotices(items, { sent: item => groupOf(item, actor) === "sent", kept: st.kept, archived: st.archived });
    if (focus && items.some(i => i.id === focus)) {
      st.open.add(focus);
      const at = pl.fresh.some(i => i.id === focus) ? "fresh" : pl.sent.some(i => i.id === focus) ? "sent" : "archive";
      this.unfoldForVisit(at === "fresh" ? `notices:day:${byDay(pl.fresh).find(d => d.items.some(i => i.id === focus))?.key}` : `notices:${at}`, "notices");
    }
    const ctx = { actor, label, members: snap.members, compact, lang };
    const spec = (id, title, shown, { icon = null, tone = "", folded = false, area, dividers = false, tail = null } = {}) => groupSpec("notices", id, title,
      () => dividers ? byDay(shown).flatMap(d => [{ divider: d.key, title: dayTitle(d.key, { t, lang }) }, ...d.items]) : shown, {
        count: shown.filter(e => !e.divider).length, folded,
        ...(icon ? { iconFn: () => kindIcon(doc.createElement("span"), icon, "", tone), iconKey: `notice:${icon}:${tone}` } : {}),
        rowKey: e => e.divider ? `day:${e.divider}` : `notice:${e.id}`,
        rowSig: e => e.divider ? JSON.stringify(["day", e.divider, e.title]) : this.noticeSig(e, area, ctx),
        renderRow: (body, e) => e.divider ? this.renderNoticeDay(body, e) : this.renderNoticeRow(body, e, { ...ctx, area }),
        ...(tail ? { tail, tailSig: `notices:${id}` } : {}),
      });
    const groups = pl.fresh.length
      ? byDay(pl.fresh).map(d => spec(`day:${d.key}`, dayTitle(d.key, { t, lang }), d.items, { area: "fresh" }))
      : (pl.archive.length || pl.sent.length ? [spec("fresh", t("Unread"), [], {
        icon: "inbox", tone: "accent", area: "fresh",
        tail: b => kit.el(b, "p", "orbit-board-group-note", t("No unread notices. Notices you read move to Archived.")),
      })] : []);
    if (pl.sent.length) groups.push(spec("sent", t("Sent"), pl.sent, { icon: "send", tone: "gray", folded: true, area: "sent" }));
    if (pl.archive.length) groups.push(spec("archive", t("Archived"), pl.archive, { icon: "archive", tone: "gray", folded: true, area: "archive", dividers: true }));
    const filtered = Boolean(this.state.filters.query.trim() || (this.state.filters.assignee && this.state.filters.assignee !== "@me") || this.noticeAudience?.().length);
    syncPanel(this, "notices", {
      groups,
      empty: { icon: "messages-square", text: t(filtered ? "No notices match these filters." : "No notices yet. Announcements to everyone, messages to you and what you or your agents sent appear here.") },
    });
    this.showArchiveRead(pl.fresh.filter(i => i.read === true && i.row).length);
    this.pruneNoticeOwners();
    this.revealNotice();
  },

  renderNoticeDay(body, entry) {
    const n = kit.el(body, "div", "orbit-board-notice-day", entry.title);
    n.setAttribute("aria-hidden", "true");
    n.dataset.day = entry.divider;
    return n;
  },

  noticeSig(item, area, { actor, label, compact, lang }) {
    const rec = item.record, open = this.noticeVisit().open.has(item.id);
    return JSON.stringify([
      item.id, item.kind || "", item.read, area, open, noticeTitle(item), open ? noticeBody(item) : plainLine(noticeBody(item)),
      rec?.to || [], rec?.authors || [], rec?.agent || null, (rec?.to || []).map(label), label(rec?.by || item.by || ""),
      rec ? "" : item.at, item.open === true, item.mine === true, fromOrbit(item), Boolean(item.row),
      rec?.paths || item.paths || [], rec?.tasks || [], rec?.decisions || [], item.recipients || null, item.senders || null,
      actor, compact, lang,
    ]);
  },

  renderNoticeRow(body, item, { actor, label, members, area }) {
    const app = appOf(this), api = notifyApi(app), rec = item.record, key = `notice:${item.id}`;
    const open = this.noticeVisit().open.has(item.id), audience = groupOf(item, actor), [icon, tone] = AUDIENCE[audience];
    const [glyph, kindLabel] = NOTICE_KINDS[fromOrbit(item) ? "orbit" : item.kind] || [icon, item.everyone ? "Announcement" : "Message"];
    const { row: node, actions } = panelRow(this, body, {
      focusKey: key, className: `orbit-board-notice${item.read ? " is-read" : " is-unread"}${open ? " is-open" : ""}`,
      onOpen: e => { if (!e?.target?.closest?.(".orbit-board-notice-full")) this.toggleNotice(item); },
      kind: { icon: glyph, label: t(kindLabel), tone }, title: noticeTitle(item).slice(0, 120),
      unread: !item.read, time: rec ? rec.at : item.at,
    });
    node.dataset.notice = item.id;
    node.dataset.audience = audience;
    node.dataset.place = area;
    node.setAttribute("aria-expanded", String(open));
    node.addEventListener("keydown", e => {
      if (e.target === node && !e.altKey && !e.ctrlKey && !e.metaKey && e.key === " ") { e.preventDefault(); this.toggleNotice(item); }
    });
    const targets = jumpTargets(app, this.plugin, item, api, this);
    if (targets.length === 1) {
      const j = rowAction(actions, `${key}-open`, {
        icon: targets[0].icon === "file-text" ? "arrow-up-right" : targets[0].icon, label: targets[0].label, action: "open",
        onClick: () => runView(this, "Open", () => this.jumpNotice(item, targets[0]), j),
      });
    } else if (targets.length > 1) {
      const j = rowAction(actions, `${key}-open`, {
        icon: "arrow-up-right", label: t("Open linked items"), action: "open", hasPopup: "menu",
        onClick: e => openMenu(this.plugin, targets.map(tgt => ({ title: tgt.label, icon: tgt.icon, action: () => this.jumpNotice(item, tgt) })), e, j, this),
      });
    }
    if (item.row && area === "fresh") {
      const a = rowAction(actions, `${key}-archive`, { icon: "archive", label: t("Archive"), action: "archive", onClick: () => runView(this, "Archive", () => this.archiveNotice(item), a) });
    } else if (item.row && area === "archive") {
      const b = rowAction(actions, `${key}-unread`, { icon: "circle-dot", label: t("Mark as unread"), action: "unread", onClick: () => runView(this, "Mark as unread", () => this.restoreNotice(item), b) });
    }
    if (item.mine && rec && !fromOrbit(item) && api) {
      const w = rowAction(actions, `${key}-withdraw`, { icon: "trash-2", label: t("Withdraw"), action: "withdraw", onClick: () => runView(this, "Withdraw", () => api.withdrawNotice(item.id), w) });
    }
    wireMenu(this, node, actions, key, () => this.noticeMenu(item, area));
    const meta = kit.el(kit.cell(node, "mod-detail orbit-board-cell is-meta"), "span", "orbit-ui-meta"), tags = agentTags();
    const putFrom = () => {
      const n = senderName(item, label);
      kit.el(meta, "span", "orbit-board-notice-from", n).setAttribute("aria-label", t("{field}: {value}", { field: t("From"), value: n }));
    };
    const multiSenders = Array.isArray(item.senders) && item.senders.length > 1;
    const drewSender = !fromOrbit(item) && (
      (multiSenders && tags.renderSenders?.(meta, item.senders, { actor, members, shown: 3, size: "s", className: "orbit-board-notice-from" }))
      || tags.renderAgentTags(meta, rec ? { agent: rec.agent, authors: rec.authors, members } : { agent: null, authors: item.kind === "report" ? ["agent", actor] : [], members })
    );
    if (!drewSender) putFrom();
    const drewTo = Array.isArray(item.recipients) && item.recipients.length
      && tags.renderRecipients?.(meta, item.recipients, { actor, members, shown: 3, size: "s", className: "orbit-board-notice-to" });
    if (!drewTo && (rec || item.kind === "release")) {
      kit.el(meta, "span", "orbit-board-notice-to", rec ? recipientsText(rec, actor, label) : t("To everyone"));
    }
    if (open) this.renderNoticeFull(node, item, { actor, label });
    else kit.cell(node, "mod-detail orbit-board-cell is-latest").textContent = plainLine(noticeBody(item));
    return node;
  },

  renderNoticeFull(node, item, { actor, label }) {
    const app = appOf(this), rec = item.record, st = this.noticeVisit(), full = kit.el(node, "div", "orbit-board-notice-full");
    full.id = `${this.uid}-notice-${String(item.id).replace(/[^A-Za-z0-9_-]/g, "-")}`;
    node.setAttribute("aria-controls", full.id);
    const people = kit.el(full, "div", "orbit-board-notice-people"), sep = sepOf(), tags = agentTags();
    const line = (f, v) => {
      const r = kit.el(people, "span", "orbit-board-notice-person");
      kit.el(r, "span", "orbit-board-notice-field", `${t(f)}${language() === "en" ? ":" : "："}`);
      kit.el(r, "span", "orbit-board-notice-value", v);
    };
    const senders = Array.isArray(item.senders) && item.senders.length ? item.senders : item.from ? [item.from] : [];
    line("From", fromOrbit(item) ? senderName(item, label)
      : senders.length && typeof tags.identityLabel === "function" ? senders.map(i => tags.identityLabel(i, actor)).join(sep)
        : rec?.agent ? `${rec.agent.harness}/${rec.agent.model} · ${senderName(item, label)}` : senderName(item, label));
    line("To", recipientNames(item, actor, label).join(sep));
    const ms = noticeTime(item);
    if (ms) line("Sent at", new Date(ms).toLocaleString(language()));
    const prev = st.owners.get(item.id);
    if (prev) { this.removeChild?.(prev.owner); st.owners.delete(item.id); }
    const owner = new Component();
    this.addChild?.(owner);
    const sourcePath = rec?.paths?.[0] || item.paths?.[0] || "";
    const target = renderMarkdown(this.plugin, full, noticeBody(item) || noticeTitle(item), sourcePath, owner);
    target.classList.add("orbit-board-notice-text");
    full.addEventListener("click", e => {
      const link = e.target?.closest?.("a.internal-link");
      if (!link || !full.contains(link)) return;
      e.preventDefault();
      const href = link.dataset?.href || link.getAttribute?.("href") || "";
      if (href) runView(this, "Open", () => app.workspace.openLinkText(href, sourcePath, false));
    });
    st.owners.set(item.id, { owner, target });
    return full;
  },

  pruneNoticeOwners() {
    const owners = this.noticeVisit().owners;
    for (const [id, e] of owners) if (!e.target.isConnected) { this.removeChild?.(e.owner); owners.delete(id); }
  },
  toggleNotice(item, open = !this.noticeVisit().open.has(item.id)) {
    const st = this.noticeVisit();
    open ? st.open.add(item.id) : st.open.delete(item.id);
    if (open) { const p = markNoticeRead(this, item); if (p) runView(this, "Mark as read", () => p); }
    this.pendingFocusKey = `notice:${item.id}`;
    this.renderData();
  },
  async jumpNotice(item, target) {
    const actor = this.plugin.provider()?.getActor(), api = nApi(this), row = item.row;
    if (await target.run() === false || !item.record || !actor || !api) return;
    if (this.plugin.provider()?.getActor() !== actor || nApi(this) !== api || api.notices()?.actor !== actor || item.row !== row) return;
    await markNoticeRead(this, item);
  },
  async archiveNotice(item) {
    const st = this.noticeVisit(), api = nApi(this);
    if (!api || !item.row) return;
    st.kept.delete(item.id); st.localRead.delete(item.id); st.archived.add(item.id);
    this.renderData();
    try { if (!item.read) await api.markRead([item.row], true); }
    catch (err) { st.archived.delete(item.id); this.renderData(); throw err; }
  },
  async restoreNotice(item) {
    const api = nApi(this);
    if (!api || !item.row) return;
    this.noticeVisit().archived.delete(item.id);
    await api.markRead([item.row], false);
  },
  archiveReadNotices() {
    const st = this.noticeVisit();
    const read = new Set((this.noticeAll(this.plugin.snapshot()) || []).filter(i => i.read === true).map(i => i.id));
    for (const id of [...st.kept]) if (read.has(id)) { st.kept.delete(id); st.localRead.delete(id); }
    this.renderData();
  },
  showArchiveRead(count) {
    const ctrl = this.archiveReadButton;
    if (!ctrl) return;
    ctrl.hidden = this.mode !== "notices" || count < 1;
    const text = t("Archive {count} read", { count }), l = ctrl.querySelector(".orbit-ui-btn-label"), c = ctrl.querySelector(".orbit-board-archive-count");
    if (l && l.textContent !== text) l.textContent = text;
    if (c && c.textContent !== String(count)) c.textContent = String(count);
    ctrl.setAttribute("aria-label", text);
  },
  noticeMenu(item, area = "fresh") {
    const app = appOf(this), api = notifyApi(app), open = this.noticeVisit().open.has(item.id);
    return [
      { title: open ? "Show less" : "Show more", icon: open ? "chevron-up" : "chevron-down", action: () => this.toggleNotice(item, !open) },
      ...(item.row && api ? [{
        title: item.read ? "Mark as unread" : "Mark as read",
        icon: item.read ? "circle-dot" : "check",
        action: () => (item.read ? this.restoreNotice(item) : api.markRead([item.row], true)),
      }] : []),
      ...(item.row && area === "fresh" ? [{ title: "Archive", icon: "archive", action: () => this.archiveNotice(item) }] : []),
      ...jumpTargets(app, this.plugin, item, api, this).map(tgt => ({ title: tgt.label, icon: tgt.icon, action: () => this.jumpNotice(item, tgt) })),
      ...(item.mine && item.record && !fromOrbit(item) && api ? ["separator", { title: "Withdraw", icon: "trash-2", action: () => api.withdrawNotice(item.id) }] : []),
    ];
  },
  revealNotice() {
    const id = this.focusNotice;
    if (!id) return;
    const row = [...this.board.querySelectorAll(".orbit-board-notice")].find(n => n.dataset.notice === id);
    if (!row) return;
    this.focusNotice = "";
    flashElement(row, { block: "center" });
    row.focus({ preventScroll: true });
  },
  composeNotice() {
    const api = nApi(this);
    if (!api) throw new Error(NOTIFY_MISSING);
    new NoticeModal(this.plugin, api).open();
  },
};

const nApi = view => notifyApi(appOf(view));
function markNoticeRead(view, item) {
  const api = nApi(view);
  if (!item.row || item.read || !api) return null;
  const st = view.noticeVisit();
  st.kept.add(item.id); st.localRead.add(item.id);
  return api.markRead([item.row], true);
}

module.exports = { dayKey, dayTitle, noticesPanel, placeNotices, settleVisit };
