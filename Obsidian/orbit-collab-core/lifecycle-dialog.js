"use strict";

const { Modal } = require("obsidian");
const { t } = require("../orbit-core/runtime/i18n");
const kit = require("./ui-kit");
const { chip } = require("../orbit-core/ui/controls");
const { sentinel, nextCount } = require("./windowed-list");

const REPLAN_DELAY_MS = 120;
const ROW_COLUMNS = "auto minmax(0, 1fr) var(--orbit-lifecycle-people, auto) var(--orbit-lifecycle-choice, auto)";
const CATEGORY_ORDER = Object.freeze(["tasks", "chain", "decisions", "reviews", "comments", "mentions", "notifications", "reminders", "attachments", "background"]);
const CATEGORY_TEXT = Object.freeze({
  tasks: "Tasks", chain: "Follows the items below it", decisions: "Decisions", reviews: "Reviews", comments: "Comment threads",
  mentions: "Mentions", notifications: "Notifications and to-dos", reminders: "Reminders", attachments: "Attachments", background: "History and background records",
});
const CATEGORY_ICON = Object.freeze({
  tasks: "square-check", chain: "git-branch", decisions: "vote", reviews: "eye", comments: "message-square", mentions: "at-sign",
  notifications: "bell", reminders: "alarm-clock", attachments: "paperclip", background: "history", shared: "link", links: "link-2",
});
const CHOICE_TEXT = Object.freeze({ keep: "Keep", archive: "Archive", delete: "Delete" });
const CHOICE_LOOK = Object.freeze({ keep: ["shield-check", "green"], archive: ["archive", "blue"], delete: ["trash-2", "red"] });
const DEPENDENT_TEXT = Object.freeze({ comment: "{count} replies", ballot: "{count} ballots", reaction: "{count} reactions", todo: "{count} to-dos", reminder: "{count} reminders", position: "{count} whiteboard positions", anchor: "{count} anchor hints" });
const TASK_STATUS = Object.freeze({ backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" });
const RECORD_STATE = Object.freeze({
  decision: { draft: ["Draft", "gray"], open: ["Voting", "yellow"], closed: ["Closed", "gray"] },
  review: { requested: ["Waiting for review", "yellow"], "changes-requested": ["Changes requested", "orange"], approved: ["Approved", "green"], revised: ["Revised", "blue"], pending: ["Waiting for review", "yellow"] },
  comment: { open: ["Open thread", "teal"], resolved: ["Resolved", "gray"] },
  mention: { "": ["Mention", "pink"] },
});

const nameOf = path => String(path || "").split("/").at(-1) || "";
const titleOf = path => nameOf(path).replace(/\.md$/i, "");

function reasonText(item) {
  if (item.locked) return t("Kept: only {person} may change it", { person: "@" + (item.incharge || "?") });
  if (item.reason === "home") return item.kind === "mention" ? t("Written in this document; Keep turns it into a task first") : t("Lives in this document and goes with it");
  if (item.reason === "chain") return item.via.length ? t("Follows {titles}", { titles: item.via.slice(0, 3).map(entry => entry.title || entry.key).join(t(", ")) }) : t("Follows the items it leads to");
  if (item.before > 1) return t("Linked to {count} documents; none stays", { count: item.before });
  return t("Linked only to this document");
}

function dependentsText(dependents) {
  return Object.entries(dependents || {}).filter(([kind]) => DEPENDENT_TEXT[kind]).map(([kind, count]) => t(DEPENDENT_TEXT[kind], { count })).join(" · ");
}

function choicesFor(action, item) {
  const out = [];
  if (item.may.keep || item.may.rescue) out.push("keep");
  if (item.may.archive !== false) out.push("archive");
  if (action === "delete" && item.may.delete) out.push("delete");
  return out;
}

function stateMark(parent, item) {
  if (item.kind === "task") {
    const status = TASK_STATUS[item.status] ? item.status : "todo";
    return kit.statusIcon(parent, status, { label: t(TASK_STATUS[status]) });
  }
  const states = RECORD_STATE[item.kind];
  const [text, tone] = states?.[item.status] || states?.[""] || [CATEGORY_TEXT[item.category] || item.kind, "gray"];
  return chip(parent, { text: t(text), tone, size: "s" });
}

function metaLine(parent, parts) {
  const line = kit.el(parent, "div", "orbit-ui-meta");
  for (const part of parts) if (part) kit.el(line, "span", "", part);
  return line;
}

class ImpactModal extends Modal {
  constructor(app, { title, onOpen, onClose }) {
    super(app);
    this.heading = title; this.opened = onOpen; this.closedBy = onClose; this.ends = [];
  }
  onOpen() {
    this.modalEl.addClass("orbit-ui-modal", "orbit-identity-dialog", "orbit-lifecycle-dialog", "mod-wide");
    this.titleEl.setText(this.heading);
    if (!this.titleEl.id) this.titleEl.id = "orbit-lifecycle-title-" + Math.random().toString(36).slice(2, 10);
    this.modalEl.setAttribute("role", "dialog");
    this.modalEl.setAttribute("aria-modal", "true");
    this.modalEl.setAttribute("aria-labelledby", this.titleEl.id);
    this.opened(this);
  }
  onClose() {
    for (const end of this.ends.splice(0)) end.disconnect();
    this.contentEl.empty();
    this.closedBy(this);
  }
}

function openImpactDialog(service, { action, paths, impact, to = "", mode = "impact" }) {
  const settling = mode === "settle";
  const app = service.app;
  const choices = new Map();
  for (const item of impact.items) if (!item.fixed) choices.set(item.key, item.choice);
  for (const entry of impact.attachments.collected) choices.set("attachment:" + entry.key, entry.choice);
  let current = impact, timer = null, replanning = null, settled = false, modal = null, parts = null;
  return new Promise(resolve => {
    const finish = value => { if (settled) return; settled = true; clearTimeout(timer); resolve(value); };
    const subject = paths.length === 1 ? titleOf(paths[0]) : t("{count} documents", { count: current.documents.length });
    if (settling && !current.items.length && !current.documents.length) { finish(null); return; }
    const choiceOf = item => item.fixed ? (item.locked ? "keep" : "archive") : choices.get(item.key) || item.choice;
    const attachmentChoiceOf = entry => choices.get("attachment:" + entry.key) || entry.choice;
    const replan = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const next = settling ? service.settleImpact(new Map(choices)) : service.impact({ action, paths, choices: new Map(choices) });
        replanning = next.then(value => { current = value; draw(); }).catch(() => {}).finally(() => { replanning = null; });
      }, REPLAN_DELAY_MS);
    };
    const setChoice = (key, value) => { choices.set(key, value); replan(); };
    const setAll = (list, value, isAttachment) => {
      for (const entry of list) {
        if (isAttachment) { if (value !== "delete" || action === "delete") choices.set("attachment:" + entry.key, value); continue; }
        if (!entry.fixed && choicesFor(action, entry).includes(value)) choices.set(entry.key, value);
      }
      draw(); replan();
    };
    const windowedRows = (body, list, drawRow) => {
      const rowsEl = kit.rows(body, { cols: ROW_COLUMNS, long: list.length > 30 });
      let drawn = 0;
      const end = sentinel(body, { root: modal.contentEl, more: () => { const next = nextCount(drawn, list.length); for (; drawn < next; drawn++) drawRow(rowsEl, list[drawn]); end.update(list.length - drawn); fit(); }, label: left => t("Show {count} more", { count: left }) });
      const first = nextCount(0, list.length);
      for (; drawn < first; drawn++) drawRow(rowsEl, list[drawn]);
      end.update(list.length - drawn);
      modal.ends.push(end);
    };
    const peopleCell = (row, logins) => {
      const people = kit.cell(row, "mod-chips");
      people.dataset.cell = "people";
      for (const login of logins.slice(0, 3)) {
        try { service.plugin.api?.renderPerson?.(people, login, { size: "s" }); } catch { kit.el(people, "span", "", "@" + login); }
      }
      if (logins.length > 3) kit.el(people, "span", "orbit-ui-meta", "+" + (logins.length - 3));
      return people;
    };
    const choiceControl = (cell, options, value, label, key, onChange) => {
      const control = kit.segmented(cell, { options: options.map(id => ({ id, label: t(CHOICE_TEXT[id]) })), value, label, onChange });
      control.el.dataset.field = "choice";
      control.el.dataset.key = key;
      return control;
    };
    const itemRow = (rowsEl, item) => {
      const row = kit.row(rowsEl);
      row.dataset.key = item.key;
      stateMark(kit.cell(row, "mod-icon"), item);
      kit.cell(row, "mod-title", item.title || item.id);
      peopleCell(row, item.people?.length ? item.people : item.owner ? [item.owner] : []);
      const actions = kit.cell(row, "mod-chips mod-end");
      actions.dataset.cell = "choice";
      metaLine(kit.cell(row, "mod-detail"), [reasonText(item), item.source && item.reason !== "home" ? titleOf(item.source) : "", dependentsText(item.dependents)]);
      const options = choicesFor(action, item);
      if (item.fixed || options.length < 2) {
        chip(actions, { text: item.locked ? t("Kept") : item.reason === "home" ? t("Goes with the document") : t(CHOICE_TEXT[item.choice] || "Archive"), tone: item.locked ? "gray" : "blue", size: "s", title: reasonText(item) });
        return;
      }
      const value = item.kept && !choices.has(item.key) ? "keep" : choiceOf(item);
      choiceControl(actions, options, value, t("Choice for {title}", { title: item.title || item.id }), item.key, next => setChoice(item.key, next));
    };
    const attachmentRow = (rowsEl, entry) => {
      const row = kit.row(rowsEl);
      row.dataset.key = "attachment:" + entry.key;
      chip(kit.cell(row, "mod-icon"), { text: t("Attachment"), tone: "gray", size: "s", icon: "paperclip" });
      kit.cell(row, "mod-title", nameOf(entry.path));
      kit.cell(row, "mod-chips").dataset.cell = "people";
      const choiceCell = kit.cell(row, "mod-chips mod-end");
      choiceCell.dataset.cell = "choice";
      metaLine(kit.cell(row, "mod-detail"), [entry.path, t("Used only by {names}", { names: entry.users.map(titleOf).join(t(", ")) })]);
      const options = action === "delete" ? ["keep", "archive", "delete"] : ["keep", "archive"];
      choiceControl(choiceCell, options, attachmentChoiceOf(entry), t("Choice for {title}", { title: nameOf(entry.path) }), "attachment:" + entry.key, next => setChoice("attachment:" + entry.key, next));
    };
    const groupWith = (body, key, title, list, { isAttachment = false, open = true, count = list.length } = {}) => {
      const group = kit.group(body, { key, title, icon: CATEGORY_ICON[key] || "circle", count, open });
      group.el.classList.add("mod-sticky", "orbit-identity-lifecycle-group");
      const choosable = isAttachment ? list : list.filter(item => !item.fixed && choicesFor(action, item).length > 1);
      if (!choosable.length) return group;
      const offered = isAttachment ? (action === "delete" ? ["keep", "archive", "delete"] : ["keep", "archive"])
        : ["keep", "archive", "delete"].filter(value => choosable.some(item => choicesFor(action, item).includes(value)));
      const values = new Set(choosable.map(item => isAttachment ? attachmentChoiceOf(item) : choiceOf(item)));
      kit.el(group.header, "span", "orbit-identity-lifecycle-scope", t("Whole group")).setAttribute("aria-hidden", "true");
      const control = kit.segmented(group.header, { quiet: true, options: offered.map(id => ({ id, label: t(CHOICE_TEXT[id]) })), value: values.size === 1 ? [...values][0] : undefined,
        label: t("Choice for every item in {group}", { group: title }), onChange: value => setAll(choosable, value, isAttachment) });
      control.el.dataset.field = "group-choice";
      control.el.dataset.group = key;
      return group;
    };
    const counts = () => {
      const items = { keep: 0, archive: 0, delete: 0 }, files = { keep: 0, archive: 0, delete: 0 };
      for (const item of current.items) items[choiceOf(item)]++;
      for (const entry of current.attachments.collected) files[attachmentChoiceOf(entry)]++;
      return { items, files };
    };
    const summary = (parent) => {
      const { items, files } = counts();
      const box = parent.createDiv({ cls: "orbit-ui-modal-hero" });
      box.dataset.section = "summary";
      box.setAttribute("aria-live", "polite");
      const line = kit.el(box, "div", "orbit-ui-meta");
      const add = (text, tone, icon, field, title = "") => { const element = chip(line, { text, tone, icon, size: "s", ...(title ? { title } : {}) }); element.dataset.summary = field; return element; };
      if (settling) add(t("Nothing moves"), "gray", "info", "documents");
      else add(action === "delete" ? t("Delete {count} document(s)", { count: current.documents.length }) : t("Archive {count} document(s)", { count: current.documents.length }), action === "delete" ? "red" : "blue", action === "delete" ? "trash-2" : "archive", "documents");
      for (const value of ["keep", "archive", "delete"]) if (items[value]) add(t(value === "keep" ? "Keep {count}" : value === "archive" ? "Archive {count}" : "Delete {count}", { count: items[value] }), CHOICE_LOOK[value][1], CHOICE_LOOK[value][0], value);
      if (current.shared.length) add(t("{count} stay linked elsewhere, each one document fewer", { count: current.shared.length }), "gray", "link", "shared");
      if (current.links.length) add(action === "delete" ? t("{count} link(s) show Deleted", { count: current.links.length }) : t("{count} link(s) show Archive", { count: current.links.length }), action === "delete" ? "red" : "gray", "link-2", "links");
      const attachments = current.attachments.collected.length;
      if (attachments) add(t("Attachments: keep {keep} · archive {archive} · delete {delete}", files), "gray", "paperclip", "attachments");
      add(t("Restorable"), "green", "rotate-ccw", "restore", action === "delete" ? t("To restore, bring the page back from Obsidian's trash (.trash) or the system trash, or with Git; Orbit then brings back what went with it.") : t("To restore, choose Restore with what went with it… in the archived page's menu, or run the command Restore this archived document; Orbit brings back what went with it."));
      const details = box.createEl("details", { cls: "orbit-lifecycle-details" });
      details.createEl("summary", { cls: "orbit-ui-field-help", text: t("What will happen, in detail") });
      const detail = text => details.createDiv({ cls: "orbit-ui-field-help", text });
      if (settling) detail(t("Nothing moves: these documents were already archived or deleted elsewhere."));
      else detail(action === "delete" ? t("{count} document(s) go to the trash.", { count: current.documents.length }) : to ? t("{count} document(s) move to {path}.", { count: current.documents.length, path: to }) : t("{count} document(s) move into the archive.", { count: current.documents.length }));
      detail(t("Items: keep {keep}, archive {archive}, delete {delete}.", items));
      if (current.shared.length) detail(action === "delete" ? t("{count} item(s) stay linked to other documents; their link to this one shows Deleted.", { count: current.shared.length }) : t("{count} item(s) stay linked to other documents; their link to this one shows Archive.", { count: current.shared.length }));
      if (attachments) detail(t("Attachments: keep {keep}, archive {archive}, delete {delete}.", files));
      if (current.links.length) detail(action === "delete" ? t("{count} note(s) link here; their links show a Deleted chip.", { count: current.links.length }) : t("{count} note(s) link here; their links show an Archive chip.", { count: current.links.length }));
      detail(action === "delete" ? t("To restore, bring the page back from Obsidian's trash (.trash) or the system trash, or with Git; Orbit then brings back what went with it.") : t("To restore, choose Restore with what went with it… in the archived page's menu, or run the command Restore this archived document; Orbit brings back what went with it."));
      detail(t("History, logs and diagnostics keep their retention; nothing in them is deleted."));
    };
    function fit() {
      const root = modal?.contentEl;
      if (!root) return;
      root.style.removeProperty("--orbit-lifecycle-people");
      root.style.removeProperty("--orbit-lifecycle-choice");
      const widest = selector => Math.ceil(Math.max(0, ...[...root.querySelectorAll(selector)].map(node => node.getBoundingClientRect().width)));
      const people = widest('[data-cell="people"]'), choice = widest('[data-cell="choice"]');
      if (people) root.style.setProperty("--orbit-lifecycle-people", people + "px");
      if (choice) root.style.setProperty("--orbit-lifecycle-choice", choice + "px");
    }
    function draw() {
      if (!parts) return;
      const { head, body } = parts;
      const active = modal.contentEl.ownerDocument.activeElement;
      const focusKey = modal.contentEl.contains(active) ? active.closest?.("[data-key], [data-group]")?.dataset : null;
      const focusId = active?.dataset?.id || "";
      const open = parts.head.querySelector("details")?.open === true;
      for (const end of modal.ends.splice(0)) end.disconnect();
      head.empty(); body.empty();
      summary(head);
      if (open) head.querySelector("details").open = true;
      const byCategory = new Map();
      for (const item of current.items) {
        const list = byCategory.get(item.category);
        if (list) list.push(item); else byCategory.set(item.category, [item]);
      }
      for (const category of CATEGORY_ORDER) {
        if (category === "attachments") {
          if (!current.attachments.collected.length) continue;
          const group = groupWith(body, "attachments", t(CATEGORY_TEXT.attachments), current.attachments.collected, { isAttachment: true });
          windowedRows(group.body, current.attachments.collected, attachmentRow);
          continue;
        }
        if (category === "notifications") {
          const notices = current.followers.filter(entry => entry.kind === "todo" || entry.kind === "reminder");
          if (notices.length) {
            const group = groupWith(body, "notifications", t(CATEGORY_TEXT.notifications), [], { count: notices.length, open: false });
            group.body.createEl("p", { cls: "orbit-ui-meta", text: t("To-dos and reminders end with their items; a kept item keeps them.") });
          }
        }
        const list = byCategory.get(category);
        if (!list?.length) continue;
        const group = groupWith(body, category, t(CATEGORY_TEXT[category]), list);
        windowedRows(group.body, list, itemRow);
      }
      if (current.shared.length) {
        const group = groupWith(body, "shared", t("Still linked to other documents"), [], { count: current.shared.length });
        windowedRows(group.body, current.shared, (rowsEl, item) => {
          const row = kit.row(rowsEl);
          row.dataset.key = item.key;
          stateMark(kit.cell(row, "mod-icon"), { ...item, status: item.status || "" });
          kit.cell(row, "mod-title", item.title || item.id);
          peopleCell(row, item.people?.length ? item.people : item.owner ? [item.owner] : []);
          const count = kit.cell(row, "mod-chips mod-end");
          count.dataset.cell = "choice";
          chip(count, { text: t("{before} → {after} documents", { before: item.before, after: item.after }), tone: "gray", size: "s", icon: "link" });
          metaLine(kit.cell(row, "mod-detail"), [action === "delete" ? t("Its link to this document shows Deleted") : t("Its link to this document shows Archive")]);
        });
      }
      if (current.links.length) {
        const group = groupWith(body, "links", t("Links from other notes"), [], { count: current.links.length, open: false });
        windowedRows(group.body, current.links, (rowsEl, link) => {
          const row = kit.row(rowsEl);
          chip(kit.cell(row, "mod-icon"), { text: t("Note"), tone: "gray", size: "s", icon: "file-text" });
          kit.cell(row, "mod-title", titleOf(link.from));
          kit.cell(row, "mod-chips").dataset.cell = "people";
          const state = kit.cell(row, "mod-chips mod-end");
          state.dataset.cell = "choice";
          chip(state, action === "delete" ? { text: t("Deleted"), tone: "red", size: "s" } : { text: t("Archive"), tone: "gray", size: "s" });
          metaLine(kit.cell(row, "mod-detail"), [t("links {name}", { name: titleOf(link.to) })]);
        });
      }
      const backgroundCount = current.followers.filter(entry => entry.category === "background").length;
      if (backgroundCount) {
        const background = groupWith(body, "background", t(CATEGORY_TEXT.background), [], { count: backgroundCount, open: false });
        background.body.createEl("p", { cls: "orbit-ui-meta", text: t("History, logs and diagnostics keep their retention; nothing in them is deleted.") });
      }
      fit();
      if (focusKey) {
        const selector = focusKey.group ? "[data-group=\"" + focusKey.group + "\"]" : "[data-key=\"" + focusKey.key + "\"]";
        const holder = modal.contentEl.querySelector(selector);
        const target = holder?.querySelector?.(focusId ? "[data-id=\"" + focusId + "\"]" : "button") || holder?.querySelector?.("button");
        target?.focus?.({ preventScroll: true });
      }
    }
    const primaryLabel = settling ? t("Apply") : action === "delete" ? t("Delete") : t("Archive");
    modal = new ImpactModal(app, {
      title: settling ? t("Items whose documents are gone") : action === "delete" ? t("Delete {name}", { name: subject }) : t("Archive {name}", { name: subject }),
      onClose: () => finish(null),
      onOpen: shell => {
        const content = shell.contentEl;
        const head = content.createDiv({ cls: "orbit-lifecycle-head" });
        const body = content.createDiv({ cls: "orbit-lifecycle-body" });
        const footer = content.createDiv({ cls: "orbit-ui-modal-footer" });
        const add = (value, label, icon) => {
          const button = kit.button(footer, { label, icon, variant: "quiet" });
          button.dataset.action = "all-" + value;
          button.addEventListener("click", () => {
            for (const item of current.items) if (!item.fixed && choicesFor(action, item).includes(value)) choices.set(item.key, value);
            for (const entry of current.attachments.collected) if (value !== "delete" || action === "delete") choices.set("attachment:" + entry.key, value);
            draw(); replan();
          });
        };
        add("keep", t("Keep all"), "shield-check");
        add("archive", t("Archive all"), "archive");
        if (action === "delete") add("delete", t("Delete all"), "trash-2");
        footer.createDiv({ cls: "orbit-ui-spacer" });
        const cancel = kit.button(footer, { label: t("Cancel"), variant: "quiet", onClick: () => shell.close() });
        cancel.dataset.action = "cancel";
        const primary = kit.button(footer, { label: primaryLabel, icon: action === "delete" ? "trash-2" : "archive", variant: action === "delete" ? "primary danger" : "primary" });
        primary.dataset.action = "apply";
        const confirm = async () => {
          if (replanning) await replanning;
          finish(Object.fromEntries(choices));
          shell.close();
        };
        primary.addEventListener("click", () => { void confirm(); });
        content.addEventListener("keydown", event => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); void confirm(); }
        });
        parts = { head, body };
        draw();
        void Promise.resolve().then(() => primary.focus());
      },
    });
    modal.open();
  });
}

const KIND_COUNT = Object.freeze({ task: "{count} task(s)", decision: "{count} decision(s)", comment: "{count} comment thread(s)", mention: "{count} mention(s)", review: "{count} review(s)" });
const KIND_CATEGORY = Object.freeze({ task: "tasks", decision: "decisions", comment: "comments", mention: "mentions", review: "reviews" });
const plainExcerpt = (value, max = 80) => {
  const plain = String(value || "").replace(/!?\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_, target, label) => label || target).replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_~>#]+/g, "").replace(/\s+/g, " ").trim();
  return plain.length > max ? plain.slice(0, max - 1) + "…" : plain;
};

function restoredItem(service, item) {
  let record = null;
  try { record = ["task", "decision", "comment"].includes(item.kind) ? service.plugin.api?.get?.(item.kind, item.id) : service.plugin.workspaceService?.get?.(item.id); } catch { record = null; }
  const values = record?.values || {};
  const title = item.kind === "comment" ? plainExcerpt(values.text) : plainExcerpt(values.title);
  return { kind: item.kind, id: item.id, title: title || t(CATEGORY_TEXT[KIND_CATEGORY[item.kind]] || "Item"), status: item.kind === "task" ? values.status || "todo" : values.status || (item.kind === "comment" ? (values.resolved ? "resolved" : "open") : ""), owner: values.owner || "" };
}

function openRestoreDialog(service, { path, plan }) {
  return new Promise(resolve => {
    let settled = false;
    const finish = value => { if (!settled) { settled = true; resolve(value); } };
    const ops = service.operations().filter(op => (plan?.operations || []).includes(op.id));
    const moves = Array.isArray(plan?.moves) ? plan.moves : [];
    const byKind = new Map();
    for (const op of ops) for (const item of op.items) {
      if (item.choice !== "archive" && item.choice !== "delete") continue;
      const list = byKind.get(item.kind) || [];
      if (!list.some(entry => entry.id === item.id)) list.push(restoredItem(service, item));
      byKind.set(item.kind, list);
    }
    const attachments = ops.flatMap(op => op.attachments.filter(entry => entry.done && entry.choice === "archive" && entry.to));
    const modal = new ImpactModal(service.app, {
      title: t("Restore {name}", { name: titleOf(path) || nameOf(path) || path }),
      onClose: () => finish(false),
      onOpen: shell => {
        shell.modalEl.dataset.dialog = "restore";
        const content = shell.contentEl;
        const box = content.createDiv({ cls: "orbit-ui-modal-hero" });
        box.dataset.section = "summary";
        const line = kit.el(box, "div", "orbit-ui-meta");
        chip(line, { text: t("{count} page(s) come back", { count: moves.length }), tone: "green", icon: "archive-restore", size: "s" });
        for (const [kind, list] of byKind) chip(line, { text: t(KIND_COUNT[kind] || "{count} item(s)", { count: list.length }), tone: "gray", icon: CATEGORY_ICON[KIND_CATEGORY[kind]] || "circle", size: "s" });
        if (attachments.length) chip(line, { text: t("{count} attachment(s)", { count: attachments.length }), tone: "gray", icon: "paperclip", size: "s" });
        const body = content.createDiv({ cls: "orbit-lifecycle-body" });
        const group = (key, title, icon, count) => { const made = kit.group(body, { key, title, icon, count, open: true }); made.el.classList.add("mod-sticky", "orbit-identity-lifecycle-group"); return kit.rows(made.body, { cols: "auto minmax(0, 1fr)", long: count > 30 }); };
        const row = (rowsEl, mark, title, meta) => {
          const node = kit.row(rowsEl);
          mark(kit.cell(node, "mod-icon"));
          const name = kit.cell(node, "mod-title", title);
          name.setAttribute("title", title);
          const detail = kit.cell(node, "mod-detail");
          metaLine(detail, meta);
          detail.setAttribute("title", meta.filter(Boolean).join(" · "));
          return node;
        };
        if (moves.length) {
          const rowsEl = group("pages", t("Pages"), "file-text", moves.length);
          for (const move of moves) row(rowsEl, cell => chip(cell, { text: t("Page"), tone: "green", icon: "file-text", size: "s" }), titleOf(move.to) || nameOf(move.to), [t("Back to {path}", { path: move.to }), t("now in {path}", { path: move.from })]);
        }
        for (const category of CATEGORY_ORDER) {
          const kind = Object.keys(KIND_CATEGORY).find(entry => KIND_CATEGORY[entry] === category);
          const list = kind ? byKind.get(kind) : null;
          if (!list?.length) continue;
          const rowsEl = group(category, t(CATEGORY_TEXT[category]), CATEGORY_ICON[category] || "circle", list.length);
          for (const item of list) row(rowsEl, cell => stateMark(cell, { ...item, category }), item.title, [item.owner ? "@" + item.owner : "", t("Comes back with its page")]);
        }
        if (attachments.length) {
          const rowsEl = group("attachments", t(CATEGORY_TEXT.attachments), "paperclip", attachments.length);
          for (const entry of attachments) row(rowsEl, cell => chip(cell, { text: t("Attachment"), tone: "gray", icon: "paperclip", size: "s" }), nameOf(entry.path), [t("Back to {path}", { path: entry.path }), t("now in {path}", { path: entry.to })]);
        }
        const footer = content.createDiv({ cls: "orbit-ui-modal-footer" });
        footer.createDiv({ cls: "orbit-ui-spacer" });
        const cancel = kit.button(footer, { label: t("Cancel"), variant: "quiet", onClick: () => shell.close() });
        cancel.dataset.action = "cancel";
        const apply = kit.button(footer, { label: t("Restore {count} page(s) with what went with them", { count: moves.length }), icon: "archive-restore", variant: "primary" });
        apply.dataset.action = "apply";
        const confirm = () => { finish(true); shell.close(); };
        apply.addEventListener("click", confirm);
        content.addEventListener("keydown", event => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); confirm(); } });
        void Promise.resolve().then(() => apply.focus());
      },
    });
    modal.open();
  });
}

module.exports = { openImpactDialog, openRestoreDialog, reasonText, choicesFor, CATEGORY_ORDER };
