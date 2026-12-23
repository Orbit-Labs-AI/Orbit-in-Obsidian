"use strict";
const kit = require("../../orbit-core/collab/ui-kit");
const { displayName, plainText } = require("../../orbit-collab-core/notifications");
const { t } = require("../../orbit-core/runtime/i18n");
const { composingKey } = require("../../orbit-core/ui/composition");
const { HOUR, ERR, node, activityRows, attrs, failText } = require("./common");
const loading = () => require("../../orbit-core/ui/loading");
const { LOAD_TIMEOUT_CODE } = require("../../orbit-core/ui/load-state");

const BOX = "orbit-notify-composer", SLOT = `${BOX} is-slot`, SEND_DEADLINE_MS = 120000, UNSAVED_FOR_MS = 12 * HOUR;

class ReplyDrafts {
  constructor(now = () => Date.now()) { this.now = now; this.byThread = new Map(); this.revision = 0; }
  key(actor, topicId) { return `${actor}\0${topicId}`; }
  get(actor, topicId) { return this.byThread.get(this.key(actor, topicId)) || null; }
  opened(actor, topicId) { const draft = this.get(actor, topicId); return draft?.open ? draft : null; }
  start(actor, topicId, target, unread) {
    const draft = this.get(actor, topicId) || { actor, topicId, text: "", at: this.now(), open: false, version: 0, boxes: new Set() };
    if (draft.pending) return draft;
    if (draft.commentId !== target.commentId) draft.version++;
    if (!draft.open) draft.keepsPlace = unread;
    Object.assign(draft, target, { open: true });
    this.byThread.set(this.key(actor, topicId), draft);
    this.revision++;
    return draft;
  }
  current(draft) { return this.get(draft.actor, draft.topicId) === draft; }
  write(draft, text) {
    if (draft.pending || !this.current(draft)) return;
    draft.text = text;
    draft.at = this.now();
    draft.version++;
    for (const box of draft.boxes) if (box.field.value !== text) box.field.value = text;
  }
  close(draft, keep = false) {
    if (!this.current(draft)) return;
    draft.open = false;
    if (!keep || !draft.text.trim()) this.byThread.delete(this.key(draft.actor, draft.topicId));
    this.revision++;
    for (const box of draft.boxes) box.close();
    draft.boxes.clear();
  }
  sending(draft, pending, error = "") {
    draft.pending = pending;
    draft.error = error;
    for (const box of draft.boxes) box.sync(true);
  }
  unsaved() { return [...this.byThread.values()].some(d => Boolean(d.text.trim()) && this.now() - d.at < UNSAVED_FOR_MS); }
}
const draftsOf = plugin => (plugin.replies ||= new ReplyDrafts());

class ReplyBoxes {
  constructor(view) { this.view = view; this.boxes = new Map(); }
  get drafts() { return draftsOf(this.view.plugin); }
  keepsPlace(actor, topicId) { return Boolean(topicId) && this.drafts.opened(actor, topicId)?.keepsPlace === true; }
  reply({ actor, topicId, comment, row, before, roster }) {
    const target = { commentId: comment.id, name: displayName(comment.author, roster), about: plainText(comment.body, 80) };
    const box = this.boxOf(this.drafts.start(actor, topicId, target, !row.read), before.ownerDocument);
    box.show(row, comment.id);
    if (!box.el.isConnected) before.parentNode.insertBefore(box.el, before);
    box.field.focus();
  }
  place({ actor, topicId, row, leadId, before }) {
    const draft = this.drafts.opened(actor, topicId);
    if (!draft) return;
    const box = this.boxOf(draft, before.ownerDocument);
    box.show(row, leadId);
    if (!box.el.isConnected) { before.parentNode.insertBefore(box.el, before); return; }
    const slot = before.ownerDocument.createElement("div");
    slot.className = SLOT;
    slot.orbitReply = box;
    before.parentNode.insertBefore(slot, before);
  }
  boxOf(draft, doc) {
    let box = this.boxes.get(draft.topicId);
    if (box?.draft !== draft || box.el.ownerDocument !== doc) {
      box?.draft.boxes.delete(box);
      box = this.build(draft, doc);
      this.boxes.set(draft.topicId, box);
      draft.boxes.add(box);
    }
    return box;
  }
  build(draft, doc) {
    const el = doc.createElement("div"), box = { draft, el, row: null };
    el.className = BOX;
    const target = node(el, "div", undefined, "orbit-ui-meta orbit-notify-composer-for");
    const field = box.field = node(el, "textarea", undefined, "orbit-notify-composer-input");
    Object.assign(field, { rows: 2, value: draft.text });
    const actions = node(el, "div", undefined, "orbit-notify-todo-actions"), reason = node(el, "p", undefined, "orbit-notify-row-error");
    reason.setAttribute("role", "alert");
    const button = (label, action, variant, onClick) => {
      const made = kit.button(actions, { label: t(label), size: "small", variant, onClick: e => { e.stopPropagation(); onClick(); } });
      made.dataset.action = action;
      return made;
    };
    const send = button("Send", "send", "primary", () => { void this.send(box, send); });
    const cancel = button("Cancel", "cancel", "", () => { if (!draft.pending) this.drafts.close(draft); });
    field.addEventListener("input", () => this.drafts.write(draft, field.value));
    field.addEventListener("keydown", e => {
      const sends = e.key === "Enter" && (e.metaKey || e.ctrlKey);
      if (composingKey(e) || (!sends && e.key !== "Escape")) return;
      e.preventDefault();
      e.stopPropagation();
      if (sends) { if (!e.repeat) send.click(); }
      else if (!draft.pending) this.drafts.close(draft, true);
    });
    box.close = () => this.close(box);
    box.sync = (notify = false) => {
      field.readOnly = Boolean(draft.pending);
      for (const button of [send, cancel]) attrs(button, { "aria-disabled": draft.pending || null });
      reason.textContent = draft.error ? t(draft.error) : "";
      if (notify && draft.error && (!el.isConnected || el.closest(".is-leaving")) && this.view.alive) {
        this.view.viewError = draft.error;
        void this.view.render(true);
      }
    };
    box.show = (row, leadId) => {
      box.row = row;
      field.setAttribute("aria-label", t("Reply"));
      send.querySelector(".orbit-ui-btn-label").textContent = t("Send");
      cancel.querySelector(".orbit-ui-btn-label").textContent = t("Cancel");
      box.sync();
      field.placeholder = t("Reply to {name}", { name: draft.name });
      target.textContent = [t("Reply to {name}", { name: draft.name }), draft.about].filter(Boolean).join(" · ");
      target.hidden = draft.commentId === leadId;
    };
    return box;
  }
  send(box, control) {
    const { draft, field } = box, { plugin } = this.view, drafts = this.drafts;
    if (draft.pending || !drafts.current(draft) || !draft.boxes.has(box)) return;
    drafts.write(draft, field.value);
    const text = draft.text.trim(), version = draft.version;
    if (!text) return;
    drafts.sending(draft, true);
    return loading().runBusy(control, async () => {
      if (!plugin.sameIdentity(draft.actor, plugin.provider())) throw new Error(ERR.changed);
      await plugin.replyToComment({ topicId: draft.topicId, commentId: draft.commentId, rows: activityRows(box.row) }, text);
      if (draft.version === version) drafts.close(draft);
    }, { deadlineMs: SEND_DEADLINE_MS }).catch(e => {
      if (!drafts.current(draft) || draft.version !== version) return;
      drafts.sending(draft, false, e?.code === LOAD_TIMEOUT_CODE ? "It is not certain that the reply was sent. Look at the thread before you send it again." : failText(e, this.view.app, "reply"));
    });
  }
  close(box) {
    const card = box.el.closest(".orbit-notify-row"), held = box.el.contains(box.el.ownerDocument.activeElement);
    if (this.boxes.get(box.draft.topicId) === box) this.boxes.delete(box.draft.topicId);
    box.el.remove();
    if (held) card?.querySelector('[data-action="reply"]')?.focus({ preventScroll: true });
    if (this.view.alive) void this.view.render(true);
  }
  renew(el, fresh) {
    const slot = fresh.querySelector(`.${BOX}.is-slot`), kept = slot?.orbitReply.el;
    if (!kept) { el.replaceChildren(...fresh.childNodes); return; }
    if (!el.contains(kept)) { slot.replaceWith(kept); el.replaceChildren(...fresh.childNodes); return; }
    const around = (host, stays, source, marker) => {
      for (const child of [...host.childNodes]) if (child !== stays) child.remove();
      const nodes = [...source.childNodes], at = nodes.indexOf(marker);
      for (const child of nodes.slice(0, at)) host.insertBefore(child, stays);
      for (const child of nodes.slice(at + 1)) host.appendChild(child);
    };
    const main = kept.parentNode, next = slot.parentNode;
    around(main, kept, next, slot);
    around(el, main, fresh, next);
  }
  settle(fresh) { const slot = fresh?.querySelector?.(`.${BOX}.is-slot`); if (slot) slot.replaceWith(slot.orbitReply.el); return fresh; }
  typing(doc) {
    const field = doc.activeElement, box = [...this.boxes.values()].find(b => b.field === field);
    if (!box) return null;
    const { selectionStart: from, selectionEnd: to } = field;
    return { restore: () => { if (doc.activeElement === field || !field.isConnected) return; field.focus({ preventScroll: true }); field.setSelectionRange?.(from, to); } };
  }
  clear() {
    for (const box of this.boxes.values()) box.draft.boxes.delete(box);
    this.boxes.clear();
  }
}

module.exports = { ReplyBoxes };
