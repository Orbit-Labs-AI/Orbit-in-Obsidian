"use strict";

const { Modal } = require("obsidian");
const { t } = require("../orbit-core/runtime/i18n");
const kit = require("./ui-kit");
const { chip, kind: kindMark } = require("../orbit-core/ui/controls");
const { sentinel, nextCount } = require("./windowed-list");

const REPLAN_DELAY_MS = 120;
const ROW_COLUMNS = "auto minmax(0, 1fr) auto auto";
const CATEGORY_ORDER = Object.freeze(["tasks", "chain", "decisions", "reviews", "comments", "mentions", "notifications", "reminders", "attachments", "background"]);
const CATEGORY_TEXT = Object.freeze({
  tasks: "Tasks", chain: "Follows the items below it", decisions: "Decisions", reviews: "Reviews", comments: "Comment threads",
  mentions: "Mentions", notifications: "Notifications and to-dos", reminders: "Reminders", attachments: "Attachments", background: "History and background records",
});
const KIND_LOOK = Object.freeze({
  task: ["square-check", "blue"], decision: ["vote", "violet"], review: ["eye", "orange"], comment: ["message-square", "teal"],
  mention: ["at-sign", "pink"], todo: ["bell", "yellow"], reminder: ["alarm-clock", "yellow"], attachment: ["paperclip", "gray"],
  position: ["layout-dashboard", "gray"], anchor: ["anchor", "gray"], ballot: ["check", "gray"], reaction: ["thumbs-up", "gray"],
});
const CHOICE_TEXT = Object.freeze({ keep: "Keep", archive: "Archive", delete: "Delete" });
const DEPENDENT_TEXT = Object.freeze({ comment: "{count} replies", ballot: "{count} ballots", reaction: "{count} reactions", todo: "{count} to-dos", reminder: "{count} reminders", position: "{count} whiteboard positions", anchor: "{count} anchor hints" });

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
    this.modalEl.addClass("orbit-ui-modal", "orbit-identity-dialog", "orbit-lifecycle-dialog");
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
    if (settling && !current.items.length) { finish(null); return; }
    const replan = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const next = settling ? service.settleImpact(new Map(choices)) : service.impact({ action, paths, choices: new Map(choices) });
        replanning = next.then(value => { current = value; draw(); }).catch(() => {}).finally(() => { replanning = null; });
      }, REPLAN_DELAY_MS);
    };
    const setChoice = (key, value) => { choices.set(key, value); replan(); };
    const windowedRows = (body, list, drawRow) => {
      const rowsEl = kit.rows(body, { cols: ROW_COLUMNS, long: list.length > 30 });
      let drawn = 0;
      const end = sentinel(body, { root: modal.modalEl, more: () => { const next = nextCount(drawn, list.length); for (; drawn < next; drawn++) drawRow(rowsEl, list[drawn]); end.update(list.length - drawn); }, label: left => t("Show {count} more", { count: left }) });
      const first = nextCount(0, list.length);
      for (; drawn < first; drawn++) drawRow(rowsEl, list[drawn]);
      end.update(list.length - drawn);
      modal.ends.push(end);
    };
    const markCell = (row, look, label) => kindMark(kit.cell(row, "mod-icon"), { icon: look[0], tone: look[1], label });
    const itemRow = (rowsEl, item) => {
      const row = kit.row(rowsEl);
      row.dataset.key = item.key;
      markCell(row, KIND_LOOK[item.kind] || ["circle", "gray"], t(CATEGORY_TEXT[item.category] || item.kind));
      kit.cell(row, "mod-title", item.title || item.id);
      const people = kit.cell(row, "mod-chips");
      for (const login of (item.people || []).slice(0, 3)) {
        try { service.plugin.api?.renderPerson?.(people, login, { size: "s" }); } catch { kit.el(people, "span", "", "@" + login); }
      }
      const actions = kit.cell(row, "mod-chips");
      metaLine(kit.cell(row, "mod-detail"), [reasonText(item), item.source && item.reason !== "home" ? titleOf(item.source) : "", item.owner ? "@" + item.owner : "", dependentsText(item.dependents)]);
      const options = choicesFor(action, item);
      if (item.fixed || options.length < 2) {
        chip(actions, { text: item.locked ? t("Kept") : item.reason === "home" ? t("Goes with the document") : t(CHOICE_TEXT[item.choice] || "Archive"), tone: item.locked ? "gray" : "blue", size: "s", title: reasonText(item) });
        return;
      }
      const value = item.kept && !choices.has(item.key) ? "keep" : choices.get(item.key) || item.choice;
      const control = kit.segmented(actions, { options: options.map(id => ({ id, label: t(CHOICE_TEXT[id]) })), value,
        label: t("Choice for {title}", { title: item.title || item.id }), onChange: next => setChoice(item.key, next) });
      control.el.dataset.field = "choice";
      control.el.dataset.key = item.key;
    };
    const attachmentRow = (rowsEl, entry) => {
      const row = kit.row(rowsEl);
      row.dataset.key = "attachment:" + entry.key;
      markCell(row, KIND_LOOK.attachment, t("Attachment"));
      kit.cell(row, "mod-title", nameOf(entry.path));
      kit.cell(row, "mod-chips");
      const choiceCell = kit.cell(row, "mod-chips");
      metaLine(kit.cell(row, "mod-detail"), [entry.path, t("Used only by {names}", { names: entry.users.map(titleOf).join(t(", ")) })]);
      const options = action === "delete" ? ["keep", "archive", "delete"] : ["keep", "archive"];
      const control = kit.segmented(choiceCell, { options: options.map(id => ({ id, label: t(CHOICE_TEXT[id]) })), value: choices.get("attachment:" + entry.key) || entry.choice,
        label: t("Choice for {title}", { title: nameOf(entry.path) }), onChange: next => setChoice("attachment:" + entry.key, next) });
      control.el.dataset.field = "choice";
      control.el.dataset.key = "attachment:" + entry.key;
    };
    const setAll = (list, value, isAttachment) => {
      for (const entry of list) {
        if (isAttachment) { if (value !== "delete" || action === "delete") choices.set("attachment:" + entry.key, value); continue; }
        if (!entry.fixed && choicesFor(action, entry).includes(value)) choices.set(entry.key, value);
      }
      draw(); replan();
    };
    const groupActions = (list, isAttachment) => {
      const out = [{ icon: "shield-check", label: t("Keep all"), onClick: () => setAll(list, "keep", isAttachment) }, { icon: "archive", label: t("Archive all"), onClick: () => setAll(list, "archive", isAttachment) }];
      if (action === "delete") out.push({ icon: "trash-2", label: t("Delete all"), onClick: () => setAll(list, "delete", isAttachment) });
      return out;
    };
    const summary = parent => {
      const counts = { keep: 0, archive: 0, delete: 0 };
      for (const item of current.items) {
        const value = item.fixed ? (item.locked ? "keep" : "archive") : choices.get(item.key) || item.choice;
        counts[value] = (counts[value] || 0) + 1;
      }
      const files = { keep: 0, archive: 0, delete: 0 };
      for (const entry of current.attachments.collected) files[choices.get("attachment:" + entry.key) || entry.choice]++;
      const box = parent.createDiv({ cls: "orbit-ui-modal-section" });
      box.dataset.section = "summary";
      box.createEl("h3", { cls: "orbit-ui-modal-section-title", text: t("What will happen") });
      box.setAttribute("aria-live", "polite");
      const line = value => box.createDiv({ cls: "orbit-ui-meta", text: value });
      if (settling) line(t("Nothing moves: these documents were already archived or deleted elsewhere."));
      else line(action === "delete" ? t("{count} document(s) go to the trash.", { count: current.documents.length }) : to ? t("{count} document(s) move to {path}.", { count: current.documents.length, path: to }) : t("{count} document(s) move into the archive.", { count: current.documents.length }));
      line(t("Items: keep {keep}, archive {archive}, delete {delete}.", counts));
      if (current.shared.length) line(t("{count} item(s) stay linked to other documents; their link to this one shows Archive.", { count: current.shared.length }));
      if (current.attachments.collected.length) line(t("Attachments: keep {keep}, archive {archive}, delete {delete}.", files));
      if (current.links.length) line(t("{count} note(s) link here; their links show an Archive chip.", { count: current.links.length }));
      line(t("Restoring the document brings back what this archives."));
    };
    function draw() {
      if (!parts) return;
      const { hero, body } = parts;
      hero.replaceChildren();
      const heroParts = [
        t("{count} document(s)", { count: current.documents.length }),
        current.items.length ? t("{count} item(s) lose their last document", { count: current.items.length }) : "",
        current.shared.length ? t("{count} stay linked elsewhere", { count: current.shared.length }) : "",
        current.attachments.collected.length ? t("{count} attachment(s) used only here", { count: current.attachments.collected.length }) : "",
      ].filter(Boolean);
      for (const part of heroParts) hero.createSpan({ text: part });
      const active = body.ownerDocument.activeElement;
      const focusKey = body.contains(active) ? active.closest?.("[data-key]")?.dataset.key || "" : "";
      const focusId = active?.dataset?.id || active?.dataset?.action || "";
      for (const end of modal.ends.splice(0)) end.disconnect();
      body.empty();
      summary(body);
      const byCategory = new Map();
      for (const item of current.items) {
        const list = byCategory.get(item.category);
        if (list) list.push(item); else byCategory.set(item.category, [item]);
      }
      for (const category of CATEGORY_ORDER) {
        if (category === "attachments") {
          if (!current.attachments.collected.length) continue;
          const group = kit.group(body, { key: "attachments", title: t(CATEGORY_TEXT.attachments), icon: "paperclip", count: current.attachments.collected.length, actions: groupActions(current.attachments.collected, true) });
          windowedRows(group.body, current.attachments.collected, attachmentRow);
          continue;
        }
        const list = byCategory.get(category);
        if (!list?.length) continue;
        const group = kit.group(body, { key: category, title: t(CATEGORY_TEXT[category]), icon: (KIND_LOOK[list[0].kind] || ["circle"])[0], count: list.length, actions: list.some(item => !item.fixed) ? groupActions(list, false) : [] });
        windowedRows(group.body, list, itemRow);
      }
      const notices = current.followers.filter(entry => entry.kind === "todo" || entry.kind === "reminder");
      if (notices.length) {
        const group = kit.group(body, { key: "notifications", title: t(CATEGORY_TEXT.notifications), icon: "bell", count: notices.length, open: false });
        group.body.createEl("p", { cls: "orbit-ui-meta", text: t("To-dos and reminders end with their items; a kept item keeps them.") });
      }
      if (current.shared.length) {
        const group = kit.group(body, { key: "shared", title: t("Still linked to other documents"), icon: "link", count: current.shared.length, open: false });
        windowedRows(group.body, current.shared, (rowsEl, item) => {
          const row = kit.row(rowsEl);
          row.dataset.key = item.key;
          markCell(row, KIND_LOOK[item.kind] || ["circle", "gray"], t(CATEGORY_TEXT[item.category] || item.kind));
          kit.cell(row, "mod-title", item.title || item.id);
          kit.cell(row, "mod-chips");
          chip(kit.cell(row, "mod-chips"), { text: t("Marked Archive"), tone: "gray", size: "s" });
          metaLine(kit.cell(row, "mod-detail"), [t("{before} → {after} documents", { before: item.before, after: item.after }), item.owner ? "@" + item.owner : ""]);
        });
      }
      if (current.links.length) {
        const group = kit.group(body, { key: "links", title: t("Links from other notes"), icon: "link-2", count: current.links.length, open: false });
        windowedRows(group.body, current.links, (rowsEl, link) => {
          const row = kit.row(rowsEl);
          markCell(row, ["file-text", "gray"], t("Note"));
          kit.cell(row, "mod-title", titleOf(link.from));
          kit.cell(row, "mod-chips");
          chip(kit.cell(row, "mod-chips"), { text: t("Archive"), tone: "gray", size: "s" });
          metaLine(kit.cell(row, "mod-detail"), [t("links {name}", { name: titleOf(link.to) })]);
        });
      }
      const background = kit.group(body, { key: "background", title: t(CATEGORY_TEXT.background), icon: "history", count: current.followers.filter(entry => entry.category === "background").length || undefined, open: false });
      background.body.createEl("p", { cls: "orbit-ui-meta", text: t("History, logs and diagnostics keep their retention; nothing in them is deleted.") });
      if (focusKey) {
        const holder = [...body.querySelectorAll("[data-key]")].find(node => node.dataset.key === focusKey);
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
        const heroBox = content.createDiv({ cls: "orbit-ui-modal-hero" });
        const hero = heroBox.createDiv({ cls: "orbit-ui-meta" });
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
        parts = { hero, body };
        draw();
        void Promise.resolve().then(() => primary.focus());
      },
    });
    modal.open();
  });
}

module.exports = { openImpactDialog, reasonText, choicesFor, CATEGORY_ORDER };
