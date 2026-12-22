"use strict";

const { Modal, Component, setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { canEdit } = require("../../orbit-collab-core/permissions");
const graph = require("../../orbit-collab-core/task-graph");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { newId } = require("../../orbit-core/runtime/ids");
const { place } = require("../../orbit-collab-core/store-layout");
const {
  element, input, conflicted, same, copy, changedFields, assertUnchanged, errorText, chip, openMenu, kitControls,
  plainTitleOf, taskIndexOf, docPolicyOf, noteAccessRefusal, assertNoteAccess, isQuarantinedTask, holdsRelated,
} = require("./ui");

const VARIANTS = ["primary", "soft", "quiet", "danger", "link"];
let dialogSerial = 0, listSerial = 0;

function kitButton(parent, label, onClick, { icon = "", mods = [], title = "" } = {}) {
  const node = kit.button(parent, {
    label: label ? t(label) : "", icon: icon || undefined,
    variant: mods.filter(m => VARIANTS.includes(m)).join(" "),
    size: mods.includes("small") ? "small" : mods.includes("large") ? "large" : undefined,
    onClick: onClick || undefined, tooltip: title ? t(title) : undefined,
  });
  if (mods.includes("flush")) node.classList.add("mod-flush");
  return node;
}

function kitField(parent, label, build, { wide = false, help = "", className = "", field = "" } = {}) {
  const wrap = element(parent, "label", `orbit-ui-field${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`);
  if (field) wrap.dataset.field = field;
  element(wrap, "span", "orbit-ui-field-label", label);
  const ctrl = build(wrap);
  if (help) element(wrap, "span", "orbit-ui-field-help", help);
  return ctrl;
}

function buildFooter(parent) {
  const bar = element(parent, "footer", "orbit-ui-modal-footer orbit-board-dialog-footer");
  const start = element(bar, "div", "orbit-board-dialog-actions");
  element(bar, "span", "orbit-ui-spacer");
  return { bar, start, end: element(bar, "div", "orbit-board-dialog-actions") };
}

function buildStatusLine(parent) {
  const b = kitControls().banner(parent, { tone: "warning", live: true });
  b.el.classList.add("orbit-board-dialog-status");
  b.el.hidden = true;
  b.el._banner = b;
  return b.el;
}

function applyStatus(node, msg, tone = "warning") {
  if (!node) return;
  if (node._banner) node._banner.set({ tone, text: msg ? t(msg) : "" });
  else {
    node.textContent = msg ? t(msg) : "";
    node.dataset.tone = tone;
  }
  node.hidden = !msg;
}

const controlChanges = new WeakMap();

function savingControl(control, previous, action, key = "value") {
  const submitted = control[key], token = { submitted };
  const input = control.querySelector?.("input"), typed = input?.value;
  return async () => {
    const shown = controlChanges.get(control)?.submitted ?? previous;
    controlChanges.set(control, token);
    try { return await action(submitted, shown); }
    catch (error) {
      if (controlChanges.get(control) === token && same(control[key], submitted)) {
        const later = input?.value;
        control[key] = previous;
        if (input && later !== typed) input.value = later;
      }
      throw error;
    } finally { if (controlChanges.get(control) === token) controlChanges.delete(control); }
  };
}

function runHostAttempt(host, plugin, label, action, ctrl) {
  return plugin.run(label, async () => {
    host.error = "";
    try { await action(); }
    catch (err) {
      if (host.disposed) throw err;
      host.error = t("{field}: {value}", { field: t(label), value: errorText(err) });
    }
    if (!host.disposed) host.showError?.(host.error);
  }, ctrl);
}

function createDetailHost(plugin, container, { title = "", close, openTask, openDecision } = {}) {
  container.classList.add("orbit-board-modal");
  const hero = element(container, "header", "orbit-ui-modal-hero");
  const heading = element(hero, "h2", "orbit-board-dialog-title", title);
  const renderOwner = new Component();
  renderOwner.load();
  const host = {
    app: plugin.app, contentEl: container, hero, heading, renderOwner, disposed: false, error: "",
    statusLine: (p = container) => buildStatusLine(p), setStatus: applyStatus, footer: (p = container) => buildFooter(p),
    attempt: (l, a, c) => runHostAttempt(host, plugin, l, a, c),
    watch(cb) { host.unsubscribe?.(); host.unsubscribe = plugin.subscribe(() => { if (!host.disposed) cb(); }); },
    close: () => close?.(),
    openTask: id => openTask ? openTask(id) : plugin.openTask(id),
    openDecision: id => openDecision ? openDecision(id) : plugin.openDecision(id),
    dispose() { if (!host.disposed) { host.disposed = true; host.unsubscribe?.(); renderOwner.unload(); } },
  };
  return host;
}

class BoardModal extends Modal {
  constructor(plugin) {
    super(plugin.app);
    this.plugin = plugin;
    this.disposed = false;
    this.renderOwner = new Component();
    this.renderOwner.load();
  }
  mount(title, size = "") {
    this.disposed = false;
    this.modalEl.classList.add("orbit-ui-modal", "orbit-board-dialog", ...(size ? [`mod-${size}`] : []));
    this.contentEl.classList.add("orbit-board-modal");
    this.hero = element(this.contentEl, "header", "orbit-ui-modal-hero");
    this.heading = element(this.hero, "h2", "orbit-board-dialog-title", title);
    this.heading.id = `orbit-board-dialog-title-${++dialogSerial}`;
    this.modalEl.removeAttribute("aria-label");
    this.modalEl.setAttribute("aria-labelledby", this.heading.id);
    if (!this.modalEl.getAttribute("role")) this.modalEl.setAttribute("role", "dialog");
    this.modalEl.setAttribute("aria-modal", "true");
    this.plugin.modals.add(this);
    if (!this.primaryKeyBound) {
      this.primaryKeyBound = true;
      const run = () => {
        if (this.contentEl.ownerDocument?.activeElement?.closest?.(".orbit-discussion")) return false;
        if (this.primary && !this.primary.disabled && this.contentEl.contains(this.primary)) this.primary.click();
        return true;
      };
      if (typeof this.scope?.register === "function") this.scope.register(['Mod'], 'Enter', () => { run(); return false; });
      else this.modalEl.addEventListener?.("keydown", e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.defaultPrevented && run()) e.preventDefault(); });
    }
  }
  footer(p = this.contentEl) { return buildFooter(p); }
  statusLine(p = this.contentEl) { return buildStatusLine(p); }
  setStatus(n, msg, tone) { applyStatus(n, msg, tone); }
  attempt(l, a, c) { return runHostAttempt(this, this.plugin, l, a, c); }
  watch(cb) { this.unsubscribe?.(); this.unsubscribe = this.plugin.subscribe(() => { if (!this.disposed) cb(); }); }
  discard() { this.discarded = true; this.close(); }
  finishSave() {
    this.saving = false;
    if (this.disposed) this.offerUndo();
  }
  offerUndo() {
    const { plugin, draftActor, reopen } = this;
    this.reopen = null;
    if (!reopen || this.saved || !plugin.active) return;
    require("../../orbit-core/ui/overlay").toast(this.contentEl, {
      owner: plugin, timeoutMs: 10000, text: t("Closed without saving your draft."),
      action: { label: t("Undo"), onClick: () => plugin.run("Undo", () => {
        if (!plugin.active || plugin.provider()?.getActor() !== draftActor) throw new Error("Reopen drafts with the account that wrote them.");
        reopen();
      }) },
    });
  }
  onClose() {
    if (this.disposed) return;
    this.disposed = true;
    if (this.draftActor && this.plugin.active && !this.saved && !this.discarded) this.reopen = this.reopenDraft?.();
    this.unsubscribe?.();
    this.plugin.modals.delete(this);
    this.renderOwner.unload();
    this.contentEl.replaceChildren();
    if (!this.saving) this.offerUndo();
  }
}

class SaveViewModal extends BoardModal {
  constructor(plugin, view) {
    super(plugin);
    this.view = view;
    this.state = copy(view.state);
    const prev = plugin.snapshot().views.find(r => r.id === view.selectedViewId);
    this.previous = prev ? copy(prev) : null;
  }
  onOpen() {
    this.mount("Save a shared view", "narrow");
    element(this.hero, "p", "orbit-board-dialog-lead", "Saves the current filters, grouping and sort for the whole team; @me means each reader.");
    const form = element(this.contentEl, "form", "orbit-board-dialog-form");
    this.name = kitField(form, "View name", w => input(w, "text", this.previous?.values.name || ""), { field: "name" });
    this.name.required = true;
    this.name.placeholder = t("For example: Open tasks this week");
    const own = this.previous && this.previous.values.owner === this.plugin.snapshot().actor && !conflicted(this.previous);
    const row = element(form, "label", "orbit-board-check-row");
    row.hidden = !this.previous;
    this.overwrite = input(row, "checkbox", false);
    this.overwrite.disabled = !own;
    const text = element(row, "span", "orbit-board-check-text");
    element(text, "span", "", "Update the selected view");
    element(text, "span", "orbit-ui-field-help", own ? "Only its owner can update it. Leave unchecked to save a copy." : "You can't update this view, so a copy will be saved.");
    element(form, "p", "orbit-ui-field-help", "Shared views are visible to all collaborators; names and filters are not private.");
    if (this.view.unshared?.length) {
      kit.el(form, "p", "orbit-ui-field-help orbit-board-save-local",
        t("These filters stay on this device and are not saved in the shared view: {fields}.", { fields: this.view.unshared.join(language() === "en" ? ", " : "、") }));
    }
    this.banner = this.statusLine(form);
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
    this.save = this.primary = kitButton(end, "Save view", null, { mods: ["primary"] });
    this.save.type = "submit";
    form.addEventListener("submit", e => { e.preventDefault(); void this.attempt("Save view", () => this.submit(), this.save); });
    const update = () => { const s = this.plugin.snapshot(); if (!this.error) this.setStatus(this.banner, s.canWrite ? "" : s.reason); this.save.disabled = !s.canWrite; };
    this.showError = msg => msg ? this.setStatus(this.banner, msg, "error") : update();
    this.watch(update);
    update();
    this.name.focus();
  }
  async submit() {
    const api = await this.plugin.readyProvider(true), name = this.name.value.trim();
    if (!name) throw new Error("Enter a view name.");
    const draft = { name, filters: this.state.filters, groupBy: this.state.groupBy, sortBy: this.state.sortBy };
    let id = newId(), patch = draft;
    if (this.overwrite.checked) {
      if (!this.previous) throw new Error("Choose a view to update first.");
      id = this.previous.id;
      const cur = api.get("view", id);
      if (!cur || cur.values.owner !== api.getActor() || conflicted(cur)) throw new Error("This view is unavailable, conflicted or belongs to another member. Save a copy instead.");
      patch = changedFields(this.previous.values, draft);
      assertUnchanged(this.previous.values, cur.values, Object.keys(patch));
    }
    if (Object.keys(patch).length) await api.mutate("view", id, patch);
    this.view.selectedViewId = id;
    this.plugin.notify();
    this.close();
  }
}

class ScopeModal extends BoardModal {
  onOpen() {
    this.mount("Scan scope", "narrow");
    const svc = this.plugin.provider()?.workspace;
    element(
      this.hero, "p", "orbit-board-dialog-lead",
      t("The Board and notifications read only these folders. {path} is always included; hidden, private and archive folders are always skipped.", { path: place("tasks") }),
    );
    this.banner = this.statusLine();
    if (!svc) { this.setStatus(this.banner, "Update and enable Orbit Identity first.", "error"); return; }
    const form = element(this.contentEl, "form", "orbit-board-dialog-form");
    const area = (label, help, val, rows, ph, field) => kitField(
      form, label,
      w => Object.assign(element(w, "textarea", "orbit-board-folder-list"), { rows, value: val.join("\n"), spellcheck: false, placeholder: t(ph) }),
      { help, field },
    );
    const watched = area(
      "Include folders",
      "One vault-relative folder per line; no wildcards. Leave empty to scan the whole vault.",
      svc.scope.watchedFolders.includes("") ? [] : svc.scope.watchedFolders,
      6, "Whole vault. Or one folder per line, for example Projects/Launch", "include",
    );
    const excluded = area("Exclude folders", "Subfolders to skip inside the included folders.", svc.scope.excludedFolders, 3, "One folder per line, for example Projects/Launch", "exclude");
    this.showError = msg => this.setStatus(this.banner, msg, "error");
    const { end } = this.footer(form);
    kitButton(end, "Cancel", () => this.close(), { mods: ["quiet"] });
    const save = this.primary = kitButton(end, "Save and scan", null, { mods: ["primary"] });
    save.type = "submit";
    const lines = n => n.value.split("\n").map(p => p.trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
    const expected = copy(svc.scope);
    const lists = () => {
      const folders = lines(watched);
      return { watchedFolders: folders.length ? folders : [""], excludedFolders: lines(excluded) };
    };
    const shown = lists();
    form.addEventListener("submit", e => {
      e.preventDefault();
      void this.attempt("Save and scan", async () => {
        const api = await this.plugin.readyProvider(true);
        await api.workspace.configure(changedFields(shown, lists()), { expected });
        this.close();
      }, save);
    });
    watched.focus();
  }
}

function sortableList(plugin, parent, { rows = [], run, onMove, onRemove, removeLabel = "Remove", focusKey = "list", empty = "", className = "" } = {}) {
  const doc = parent.ownerDocument, list = element(parent, "div", `orbit-ui-list${className ? ` ${className}` : ""}`);
  list.setAttribute("role", "list");
  const type = `application/x-orbit-list-${++listSerial}`, ids = rows.map(r => r.id);
  const act = (l, fn, c) => run ? run(l, fn, c) : plugin.run(l, fn, c);
  const moveTo = (id, idx) => {
    const order = ids.filter(x => x !== id);
    order.splice(Math.max(0, Math.min(order.length, idx)), 0, id);
    if (ids.indexOf(id) !== order.indexOf(id)) act("Change order", () => onMove(order, id));
  };
  let dragged = null, line = null, rects = null;
  const forget = () => { rects = null; };
  const clear = () => {
    line?.remove();
    for (const n of list.querySelectorAll(".is-dragging")) n.classList.remove("is-dragging");
    dragged = rects = null;
    doc.removeEventListener("scroll", forget, true);
  };
  rows.forEach((row, index) => {
    const item = element(list, "div", "orbit-ui-list-row"), movable = Boolean(onMove) && rows.length > 1 && row.sortable !== false;
    item.setAttribute("role", "listitem"); item.dataset.id = row.id;
    if (row.status) item.dataset.status = row.status;
    item.classList.toggle("is-unavailable", Boolean(row.unavailable));
    if (movable) {
      const grip = element(item, "span", "orbit-ui-list-grip");
      setIcon(grip, "grip-vertical"); grip.setAttribute("aria-hidden", "true"); grip.title = t("Drag to reorder");
      item.addEventListener("pointerdown", e => { item.draggable = Boolean(e.target.closest?.(".orbit-ui-list-grip")); });
      item.addEventListener("dragstart", e => {
        if (!item.draggable || !e.dataTransfer) { e.preventDefault(); return; }
        dragged = row.id; rects = null; e.dataTransfer.setData(type, row.id); e.dataTransfer.effectAllowed = "move";
        doc.addEventListener("scroll", forget, { capture: true, passive: true }); item.classList.add("is-dragging");
      });
      item.addEventListener("dragend", () => { item.draggable = false; clear(); });
    } else if (onMove && rows.length > 1) element(item, "span", "orbit-ui-list-grip is-placeholder").setAttribute("aria-hidden", "true");
    if (row.check) {
      const ck = input(item, "checkbox", row.check.checked);
      ck.className = "orbit-ui-list-check"; ck.disabled = Boolean(row.check.disabled);
      ck.setAttribute("aria-label", row.check.label || row.hint || ""); ck.dataset.focusKey = `${focusKey}-${row.id}-check`;
      ck.addEventListener("change", () => act("Toggle task", savingControl(ck, row.check.checked, row.check.onChange, "checked"), ck));
    } else if (row.icon) setIcon(element(item, "span", "orbit-ui-list-icon"), row.icon);
    const title = kit.el(item, row.onOpen ? "button" : "span", "orbit-ui-list-title");
    if (row.onOpen) { title.type = "button"; title.addEventListener("click", () => act(row.openLabel || "Open details", () => row.onOpen(row.id))); }
    title.dataset.focusKey = `${focusKey}-${row.id}-open`;
    if (row.hint) title.title = row.hint;
    const text = element(title, "span", "orbit-ui-list-text");
    if (typeof row.render === "function") row.render(text)?.setAttribute?.("inert", ""); else text.textContent = String(row.title ?? "");
    if (row.meta) element(title, "span", "orbit-ui-list-meta").textContent = row.meta;
    if (row.chip?.text) chip(item, row.chip.text, row.chip.tone || "gray", { raw: true, className: "orbit-ui-list-chip" });
    if (row.people?.length) {
      const people = element(item, "span", "orbit-ui-list-people");
      for (const l of row.people.slice(0, 3)) plugin.provider?.()?.renderPerson?.(people, l);
      if (row.people.length > 3) element(people, "span", "orbit-ui-list-more", `+${row.people.length - 3}`);
    }
    const actions = element(item, "span", "orbit-ui-list-actions");
    if (movable) {
      const entries = [
        { title: "Move up", icon: "arrow-up", disabled: index === 0, action: () => moveTo(row.id, index - 1) },
        { title: "Move down", icon: "arrow-down", disabled: index === rows.length - 1, action: () => moveTo(row.id, index + 1) },
        ...(onRemove && row.removable !== false ? ["separator", { title: removeLabel, icon: "x", action: () => act(removeLabel, () => onRemove(row.id)) }] : []),
      ];
      const more = kit.iconButton(actions, { icon: "more-horizontal", label: t("More actions"), size: "small", onClick: e => openMenu(plugin, entries, e, more) });
      more.classList.add("orbit-ui-list-more-btn"); more.setAttribute("aria-haspopup", "menu"); more.dataset.focusKey = `${focusKey}-${row.id}-more`;
      item.addEventListener("contextmenu", e => { if (!e.target.closest?.("a, input")) { e.preventDefault(); openMenu(plugin, entries, e, more); } });
      item.addEventListener("keydown", e => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); moveTo(row.id, index + (e.key === 'ArrowUp' ? -1 : 1)); } });
    }
    if ((onRemove || row.removeDisabled) && row.removable !== false) {
      const rem = kit.iconButton(actions, { icon: "x", label: row.removeHint || t("Remove {name}", { name: row.title || "" }), size: "small", onClick: () => act(removeLabel, () => onRemove(row.id), rem) });
      rem.classList.add("orbit-ui-list-remove"); rem.dataset.focusKey = `${focusKey}-${row.id}-remove`;
      if (row.removeDisabled || !onRemove) { rem.disabled = true; rem.setAttribute("aria-disabled", "true"); if (row.removeHint) rem.title = row.removeHint; }
    }
  });
  if (!rows.length && empty) element(list, "p", "orbit-ui-list-empty", empty);
  if (!onMove || rows.length < 2) return list;
  const slot = e => {
    rects ||= [...list.children].filter(n => n.classList?.contains("orbit-ui-list-row") && n.dataset.id !== dragged).map(n => {
      const b = n.getBoundingClientRect();
      return { mid: b.top + b.height / 2, top: n.offsetTop, bottom: n.offsetTop + n.offsetHeight };
    });
    const idx = rects.findIndex(r => e.clientY < r.mid);
    return { measured: rects, index: idx < 0 ? rects.length : idx };
  };
  list.addEventListener("dragover", e => {
    if (!dragged || !e.dataTransfer?.types?.includes?.(type)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = "move";
    const { measured, index } = slot(e), below = measured[index], above = measured[index - 1];
    line ||= Object.assign(doc.createElement("div"), { className: "orbit-ui-drop-line" });
    line.style.top = "0px";
    if (line.parentNode !== list) list.appendChild(line);
    line.style.transform = `translateY(${Math.max(0, below ? below.top - 1 : above ? above.bottom - 1 : 0)}px)`;
  });
  list.addEventListener("dragleave", e => { if (!list.contains(e.relatedTarget)) line?.remove(); });
  list.addEventListener("drop", e => {
    if (!dragged || !e.dataTransfer?.types?.includes?.(type)) return;
    e.preventDefault(); const id = dragged, { index } = slot(e); clear(); moveTo(id, index);
  });
  return list;
}

function draftTasks(tasks, draft, adopted = []) {
  if (!draft) return tasks;
  const ids = new Set(adopted), found = tasks.some(r => r.id === draft.id);
  const merged = tasks.map(r => r.id === draft.id ? { ...r, values: { ...r.values, ...draft.values } } : ids.has(r.id) ? { ...r, values: { ...r.values, parentId: draft.id } } : r);
  return found ? merged : [...merged, { id: draft.id, conflicts: {}, values: { parentId: "", blockedBy: [], related: [], ...draft.values } }];
}

function sideState(snapshot, plugin, task) {
  if (!task) return { writable: false, reason: t("Unavailable task") };
  if (conflicted(task)) return { writable: false, reason: t("Task has unresolved conflicts: {title}", { title: plainTitleOf(task) }) };
  if (isQuarantinedTask(snapshot, task)) return { writable: false, reason: t("Stored in a quarantined note: {title}", { title: plainTitleOf(task) }) };
  if (snapshot && !snapshot.canWrite) return { writable: false, reason: t(snapshot.reason || "Read-only") };
  if (!canEdit(task, snapshot?.actor)) return { writable: false, reason: t("You may not edit “{title}”.", { title: plainTitleOf(task) }) };
  const api = plugin?.provider?.() || null;
  const ref = task.source?.path && api ? noteAccessRefusal(plugin.app, api, task.source.path, { action: "edit", actor: snapshot?.actor, doc: docPolicyOf(task) }) : null;
  return ref ? { writable: false, reason: ref.text } : { writable: true, reason: "" };
}

function keptRelation(snapshot, plugin, task) {
  const title = plainTitleOf(task);
  return isQuarantinedTask(snapshot, task) ? t("Stored in quarantined note “{title}” and cannot be removed until repaired.", { title })
    : t("Stored on “{title}” and cannot be removed: {reason}", { title, reason: sideState(snapshot, plugin, task).reason });
}

function relatedLinkState(snapshot, plugin, record, otherId) {
  const other = taskIndexOf(snapshot?.tasks)?.byId.get(otherId) || null;
  const fromHas = Boolean((record?.values?.related || []).includes(otherId)), toHas = Boolean((other?.values?.related || []).includes(record?.id));
  const fromSt = sideState(snapshot, plugin, record), toSt = sideState(snapshot, plugin, other);
  if ((fromHas && fromSt.writable) || (toHas && toSt.writable)) return { canRemove: true, reason: "", other, fromHas, toHas };
  const reason = (!other || (!fromHas && !toHas)) ? t("Stored on an unavailable task and cannot be removed here.")
    : !toSt.writable ? keptRelation(snapshot, plugin, other) : fromSt.reason;
  return { canRemove: false, reason, other, fromHas, toHas };
}

function relationRefuser(snapshot, tasks = snapshot.tasks) {
  const prepared = graph.prepare(tasks), mapOf = list => new Map(list.filter(r => r?.id).map(r => [r.id, r]));
  const byId = mapOf(tasks), stored = tasks === snapshot.tasks ? byId : mapOf(snapshot.tasks);
  const editable = r => { const s = stored.get(r.id); return !s || (!conflicted(s) && !isQuarantinedTask(snapshot, s) && canEdit(s, snapshot.actor)); };
  return (kind, from, to) => {
    const reason = from === to ? graph.REASONS.self : prepared.refusal(kind, from, to);
    if (reason) return t(reason);
    const src = byId.get(from), tgt = byId.get(to);
    if (kind === "related") {
      if (graph.relatedOf(src).includes(to) || graph.relatedOf(tgt).includes(from)) return "";
      const ok = [src, tgt].some(r => (!stored.get(r.id) || holdsRelated(stored.get(r.id))) && editable(r));
      return ok ? "" : t("Neither task can hold this relation for you: you may not edit them, or they are inline to-dos or older tasks.");
    }
    if (!editable(tgt)) return t("You may not edit “{title}”.", { title: plainTitleOf(tgt) });
    if (kind === "parent" && (src.values.permission === "owner" || src.values.permission === "participants") && !editable(src)) return t("You may not add subtasks to “{title}”.", { title: plainTitleOf(src) });
    return "";
  };
}

async function editRelation(plugin, id, field, change, shown) {
  for (let i = 0; ; i++) {
    const api = await plugin.readyProvider(true), task = api.get("task", id);
    if (!task || conflicted(task)) throw new Error(t("The task is missing or has unresolved conflicts. Refresh and resolve it before moving."));
    if (isQuarantinedTask(plugin.snapshot(), task)) throw new Error(t("Stored in a quarantined note: {title}", { title: plainTitleOf(task) }));
    if (!canEdit(task, api.getActor())) throw new Error(t("You may not edit “{title}”.", { title: plainTitleOf(task) }));
    if (task.source?.path) await assertNoteAccess(plugin.app, api, task.source.path, { action: "edit", doc: docPolicyOf(task) });
    const cur = field === "parentId" ? task.values.parentId || "" : [...(task.values[field] || [])];
    if (shown !== undefined && !same(cur, shown)) throw new Error(t("“{title}” changed since it was displayed. Review it and try again.", { title: plainTitleOf(task) }));
    const next = change(cur);
    if (same(next, cur)) return false;
    try { await api.mutate("task", id, { [field]: next }, { expectedHeads: task.heads }); return true; }
    catch (err) { if (i >= 2 || !/changed/i.test(String(err?.message || ""))) throw err; }
  }
}

async function addRelation(plugin, kind, from, to) {
  const snap = plugin.snapshot(), refused = relationRefuser(snap)(kind, from, to);
  if (refused) throw new Error(refused);
  const find = id => taskIndexOf(snap.tasks)?.byId.get(id);
  if (kind === "parent") return editRelation(plugin, to, "parentId", () => from, find(to)?.values.parentId || "");
  if (kind === "blocks") return editRelation(plugin, to, "blockedBy", l => l.includes(from) ? l : [...l, from]);
  if (relatedTasks(snap, find(from)).includes(to)) return false;
  const [store, other] = [[from, to], [to, from]].find(([id]) => holdsRelated(find(id)) && sideState(snap, plugin, find(id)).writable) || [];
  if (!store) throw new Error(t("Neither task can hold this relation for you: you may not edit them, or they are inline to-dos or older tasks."));
  return editRelation(plugin, store, "related", l => l.includes(other) ? l : [...l, other]);
}

async function removeRelation(plugin, kind, from, to) {
  if (kind === "parent") return editRelation(plugin, to, "parentId", v => v === from ? "" : v);
  if (kind === "blocks") return editRelation(plugin, to, "blockedBy", l => l.filter(id => id !== from));
  const snap = plugin.snapshot(), find = id => taskIndexOf(snap.tasks)?.byId.get(id);
  const storing = [[from, to], [to, from]].filter(([id, peer]) => (find(id)?.values?.related || []).includes(peer));
  if (!storing.length) {
    const ref = [find(to), find(from)].filter(Boolean).map(r => sideState(snap, plugin, r)).find(s => !s.writable);
    if (ref) throw new Error(ref.reason);
    return false;
  }
  let changed = false, kept = "";
  for (const [id, peer] of storing) {
    if (!sideState(snap, plugin, find(id)).writable) kept ||= keptRelation(snap, plugin, find(id));
    else if (await editRelation(plugin, id, "related", l => l.filter(x => x !== peer))) changed = true;
  }
  if (kept) throw new Error(kept);
  return changed;
}

function relatedTasks(snapshot, record, idx) {
  const own = graph.relatedOf(record);
  if (Array.isArray(record?.relatedIds)) return own;
  const stored = (idx !== undefined ? idx : taskIndexOf(snapshot?.tasks))?.reverseRelatedById.get(record.id) || [];
  return !stored.length ? own : [...new Set(own.length ? [...own, ...stored] : stored)];
}

module.exports = {
  BoardModal, SaveViewModal, ScopeModal, kitButton, kitField, createDetailHost, sortableList, savingControl,
  draftTasks, relatedLinkState, relationRefuser, addRelation, removeRelation, relatedTasks,
};
