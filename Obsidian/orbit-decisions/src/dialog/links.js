"use strict";

// The decision dialog's links (decision format 2): tasks, pages and decisions, the decisions that link here, and the
// banner of a superseded decision. Methods of DecisionRenderChild (shell.js).
const { TFile, Menu, setIcon } = require("obsidian");
const { t, language } = require("../../../orbit-core/runtime/i18n");
const { manages } = require("../admin");
const { pickTasks, pickDecision, pickNotes, taskItem, statusChip } = require("../../../orbit-core/collab/pickers");
const { MAX_LINKS, outgoingLinks, applyLinkChanges, linkPatch } = require("../editing");
const { element, kitButton, setLabel, chip, iconButton, report, sentence } = require("../ui");
const { hasConflicts, revision, teamOf, EDITING_OFF, LINK_LABELS, REVERSE_LABELS, LINK_TONES, PICK_TITLES, safeList, plainLabel } = require("../vote-view");
const { queued, provider, followPage, followedLinks, canOpenTask, openLinkedTask, freshIdentity } = require("../providers");
const { checkTask } = require("../tasks");
const { decisionChip } = require("../card");
const kit = require("../../../orbit-core/collab/ui-kit");

class DecisionLinks {
  // A decision that newer ones supersede says so first, with a link to the newer one.
  renderSuperseded(incoming) {
    const by = incoming.filter(entry => entry.relation === "supersedes"), first = by[0]?.record || null;
    this.supersededEl.hidden = !first;
    const key = first ? JSON.stringify([first.id, first.values?.title, by.length, language()]) : "";
    if (this.supersededKey === key) return;
    this.supersededKey = key;
    this.supersededEl.replaceChildren();
    if (!first) return;
    if (typeof setIcon === "function") setIcon(element(this.supersededEl, "span", undefined, "orbit-decisions-glyph"), "replace");
    const text = element(this.supersededEl, "div", undefined, "orbit-decisions-superseded-text");
    // The newer decision's title is the kit's link inside a sentence (kit.inlineLink), which wraps with the sentence.
    const link = kit.inlineLink(text, { label: plainLabel(first.values?.title || t("Untitled decision"), 80), onClick: () => this.plugin.guard(() => this.openOtherDecision(first.id), this.ownerStatus) });
    link.classList.add("orbit-decisions-inline-link");
    sentence(text, by.length > 1 ? "Superseded by {title} and {count} more" : "Superseded by {title}", "title", link, { count: by.length - 1 });
  }

  openOtherDecision(id) {
    this.closeDialog?.();
    return this.plugin.openDecision(id);
  }

  // One link as the dialog lists it: its kind or relation, the target's title and state, and how to open it.
  linkRow(link, api, incoming = false, record = null) {
    const app = this.plugin.app, row = { kind: link.kind, target: link.target, relation: link.relation, incoming };
    if (link.kind === "task") {
      const task = api?.get?.("task", link.target);
      Object.assign(row, { label: "Task", tone: LINK_TONES.task, title: task ? taskItem(task).title : t("Unavailable task"), missing: !task, status: task ? statusChip(task) : null });
      if (task && canOpenTask(app, api, link.target)) row.open = () => openLinkedTask(app, api, link.target);
    } else if (link.kind === "page") {
      // A page that moved since it was linked shows and opens where it lives now; its row removes that link.
      const target = row.target = followPage(api, link.target), file = app.vault?.getAbstractFileByPath?.(target), slash = target.lastIndexOf("/");
      Object.assign(row, { label: "Page", tone: LINK_TONES.page, title: target.slice(slash + 1).replace(/\.md$/i, ""), meta: slash > 0 ? target.slice(0, slash) : "",
        missing: !(file instanceof TFile) });
      if (file instanceof TFile) row.open = async () => { await this.plugin.openPage(target); this.closeDialog?.(); };
    } else {
      const other = record || api?.get?.("decision", link.target);
      Object.assign(row, { label: incoming ? REVERSE_LABELS[link.relation] || "Related" : LINK_LABELS[link.relation] || "Related", tone: LINK_TONES[link.relation] || "gray",
        title: other ? plainLabel(other.values?.title || t("Untitled decision"), 120) : t("Unavailable decision"), missing: !other, status: other ? decisionChip(other, api) : null });
      if (other) row.open = () => this.openOtherDecision(link.target);
    }
    return row;
  }

  // Links: the tasks (taskId first), pages and decisions this decision links, then the decisions that link to it
  // (superseded by, follow-ups, related). Its owner adds links through the shared pickers and removes them with ×; the
  // other side's links are changed there.
  renderLinks(values, decision, api, incoming, writable) {
    const editable = writable && Boolean(this.format2) && Boolean(this.manages) && !this.archived && !this.review && !this.busy;
    const rows = [...outgoingLinks(values).map(link => this.linkRow(link, api)),
      ...incoming.map(entry => this.linkRow({ kind: "decision", target: entry.record.id, relation: entry.relation }, api, true, entry.record))];
    const show = rows.length > 0 || editable;
    this.linksEl.hidden = !show;
    const key = show ? JSON.stringify([rows, editable, language()]) : "";
    if (this.linksKey === key) return;
    this.linksKey = key;
    this.linksBody.replaceChildren();
    if (!show) return;
    const head = element(this.linksBody, "div", undefined, "orbit-decisions-section-header");
    element(head, "h3", t("Links"), "orbit-ui-modal-section-title");
    if (rows.length) element(head, "span", String(rows.length), "orbit-ui-count");
    if (editable) {
      const add = kitButton(head, "Add link", event => this.openLinkMenu(event, add), { icon: "plus", mods: ["quiet", "small"] });
      add.classList.add("orbit-decisions-link-add");
      add.setAttribute("aria-haspopup", "menu");
    }
    const list = element(this.linksBody, "div", undefined, "orbit-decisions-link-rows");
    if (!rows.length) element(list, "p", t("No links yet. Link the tasks, pages and decisions this vote belongs with."), "orbit-decisions-empty");
    for (const row of rows) {
      const line = element(list, "div", undefined, "orbit-decisions-link-row");
      line.dataset.kind = row.kind;
      chip(line, t(row.label), row.tone, "orbit-decisions-link-kind");
      // The title takes the row's free width; a target that can be opened is a kit link inside it.
      const title = element(line, "span", row.open ? undefined : row.title, `orbit-decisions-link-title${row.missing ? " is-missing" : ""}`);
      if (row.open) setLabel(kitButton(title, "", () => this.plugin.guard(row.open, this.linksStatus), { mods: ["link"] }), row.title);
      if (row.meta) element(line, "span", row.meta, "orbit-decisions-link-meta");
      if (row.status) chip(line, row.status.text, row.status.tone, "orbit-decisions-link-status");
      if (editable && !row.incoming) iconButton(line, "x", t("Remove {name}", { name: row.title }),
        () => this.plugin.guard(() => this.changeLinks({ remove: [{ kind: row.kind, target: row.target }] }), this.linksStatus), "orbit-decisions-link-remove");
      // The other side's links keep the column of the remove buttons, so every state chip lines up.
      else if (editable) element(line, "span", undefined, "orbit-decisions-link-spacer");
    }
  }

  openLinkMenu(event, anchor) {
    if (typeof Menu !== "function") return;
    const menu = new Menu();
    const add = (title, icon, action) => menu.addItem(item => { item.setTitle(t(title)); item.setIcon?.(icon); item.onClick(() => { void this.plugin.guard(action, this.linksStatus); }); });
    add("Task…", "list-checks", () => this.pickLinkedTasks());
    add("Page…", "file-text", () => this.pickLinkedPages());
    menu.addSeparator();
    add("Supersedes a decision…", "replace", () => this.pickLinkedDecision("supersedes"));
    add("Follows a decision…", "corner-down-right", () => this.pickLinkedDecision("follows"));
    add("Related decision…", "link-2", () => this.pickLinkedDecision("related"));
    const box = anchor?.getBoundingClientRect?.();
    if (event && event.detail !== 0 && (event.clientX || event.clientY)) menu.showAtMouseEvent(event);
    else if (box) menu.showAtPosition({ x: box.left, y: box.bottom + 4 }, anchor.ownerDocument);
  }

  // The shared pickers; a refused write shows in the picker, which stays open.
  pickLinkedTasks() {
    const api = provider(this.plugin.app), linked = outgoingLinks(this.lastDecision?.values).filter(link => link.kind === "task").map(link => link.target);
    pickTasks(this.plugin.app, { tasks: safeList(api, "task").filter(task => !hasConflicts(task)), exclude: linked, multiple: true, title: t("Link tasks"), applyLabel: t("Link"),
      onApply: ids => this.changeLinks({ add: ids.map(target => ({ kind: "task", target, relation: "link" })) }) });
  }
  pickLinkedPages() {
    const linked = outgoingLinks(followedLinks(provider(this.plugin.app), this.lastDecision?.values)).filter(link => link.kind === "page").map(link => link.target);
    pickNotes(this.plugin.app, { exclude: linked, title: t("Link pages"),
      onApply: paths => this.changeLinks({ add: paths.map(target => ({ kind: "page", target, relation: "link" })) }) });
  }
  pickLinkedDecision(relation) {
    const api = provider(this.plugin.app), same = new Set(outgoingLinks(this.lastDecision?.values).filter(link => link.kind === "decision" && link.relation === relation).map(link => link.target));
    // A decision linked with another relation takes this one.
    pickDecision(this.plugin.app, { title: t(PICK_TITLES[relation]), decisions: safeList(api, "decision").filter(record => record.id !== this.id && !same.has(record.id)),
      onApply: id => this.changeLinks({ add: [{ kind: "decision", target: id, relation }] }) });
  }

  // Adds or removes links against the displayed revision (owner, decision format 2); taskId stays the first linked task.
  async changeLinks(change) {
    if (!this.canManage || this.busy) throw new Error("Only the owner can update a conflict-free decision.");
    const actor = this.actor, expected = this.decisionRevision;
    this.busy = true;
    this.refresh();
    try {
      const api = await freshIdentity(this.plugin.app, actor);
      if (!this.alive || !this.plugin.active) throw new Error("The decision view closed before saving. No owner change was submitted.");
      const decision = api.get("decision", this.id);
      if (!decision || !manages(api, decision, actor) || hasConflicts(decision)) throw new Error("Only the owner can update a conflict-free decision.");
      if (revision(decision) !== expected) throw new Error("The decision changed during this action. Review the refreshed record and try again.");
      if (teamOf(api).decisionFormat < 2) throw new Error(EDITING_OFF);
      // Against the pages' current paths, so a moved page's link is removed by its row and stored at its new path.
      const next = applyLinkChanges(followedLinks(api, decision.values), change, { taskExists: id => { const task = api.get("task", id); return Boolean(task) && !hasConflicts(task); } });
      if (next.links.length > MAX_LINKS) throw new Error("A decision links at most 50 tasks, pages and decisions.");
      const patch = linkPatch(decision.values, next);
      if (patch.taskId) checkTask(api, patch.taskId);
      if (Object.keys(patch).length) await queued(this.plugin, () => api.mutate("decision", this.id, patch, { expectedHeads: decision.heads }));
      report(this.linksStatus, t(change.remove?.length ? "Link removed." : "Linked."));
    } finally {
      this.busy = false;
      this.refresh();
    }
  }
}

module.exports = DecisionLinks;
