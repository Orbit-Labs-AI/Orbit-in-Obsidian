"use strict";
const { Platform, Scope, setIcon } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { dateField } = require("../../orbit-core/ui/date-picker");
const kit = require("../../orbit-core/collab/ui-kit");
const { optionLines, checkVote } = require("./lists");
const { busy } = require("./ui");
const { errorMessage } = require("./errors");

const QUICK_VOTE_WIDTH_PX = 380;
const QUICK_VOTE_GAP_PX = 6;
const QUICK_VOTE_FALLBACK_TOP_PX = 120;
const QUICK_VOTE_MIN_ROWS = 3;
const QUICK_VOTE_MAX_ROWS = 8;

function node(parent, tag, className = "", text) {
  const item = parent.ownerDocument.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = String(text);
  parent.appendChild(item);
  return item;
}
const pad = number => String(number).padStart(2, "0");
function endOfDay(date) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date || "");
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59).toISOString() : "";
}
function localDate(iso) {
  const date = new Date(iso || "");
  return Number.isFinite(date.getTime()) ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` : "";
}

let current = null;

class QuickVote {
  constructor(app, { title = "", options = [], closesAt = "", replace = false, anchor = () => null, onSubmit, onMore, onCancel, owner = null } = {}) {
    Object.assign(this, { app, initial: { title, options: [...options], closesAt }, replace, anchor, onSubmit, onMore, onCancel, owner });
    this.saving = false;
    this.isClosed = false;
  }

  open() {
    current?.close();
    current = this;
    const doc = globalThis.activeDocument || globalThis.document, win = doc.defaultView || globalThis;
    this.doc = doc;
    this.win = win;
    this.marker = node(doc.body, "span", "orbit-decisions-quick-anchor");
    this.marker.setAttribute("aria-hidden", "true");
    const keys = this.keyScope();
    const { floating } = require("../../orbit-core/ui/overlay");
    this.overlay = floating(this.marker, panel => this.build(panel), {
      kind: "dialog", className: "orbit-decisions-quick", width: QUICK_VOTE_WIDTH_PX, offset: QUICK_VOTE_GAP_PX, dismiss: { outside: false },
      reference: () => this.placeMarker(), initialFocus: () => this.firstFocus(), owner: this.owner,
      app: keys ? Object.create(this.app, { scope: { value: keys } }) : this.app,
      onClose: reason => this.closed(reason),
    });
    if (this.isClosed) return this;
    this.onPointer = event => this.pressOutside(event);
    win.addEventListener("pointerdown", this.onPointer, true);
    return this;
  }

  keyScope() {
    if (typeof Scope !== "function" || !this.app?.keymap || !this.app.scope) return null;
    const scope = new Scope(this.app.scope);
    scope.register(["Mod"], "Enter", () => { void this.submit(); return false; });
    return scope;
  }

  build(panel) {
    const head = node(panel, "div", "orbit-decisions-quick-head");
    if (typeof setIcon === "function") setIcon(node(head, "span", "orbit-decisions-quick-icon"), "vote");
    const heading = node(head, "span", "orbit-decisions-quick-title", t(this.replace ? "Turn the list into a vote" : "Start a vote"));
    heading.id = `${panel.id}-title`;
    panel.setAttribute("aria-labelledby", heading.id);
    const question = this.question = node(panel, "input", "orbit-decisions-quick-question");
    question.type = "text";
    question.placeholder = t("What needs to be decided?");
    question.setAttribute("aria-label", t("Question"));
    question.dataset.field = "question";
    question.value = this.initial.title;
    const options = this.options = node(panel, "textarea", "orbit-decisions-quick-options");
    options.placeholder = t("One option per line");
    options.setAttribute("aria-label", t("Options"));
    options.dataset.field = "options";
    options.value = this.initial.options.join("\n");
    this.count = node(panel, "div", "orbit-decisions-quick-count");
    const footer = node(panel, "div", "orbit-decisions-quick-footer");
    this.deadline = dateField(footer, { value: localDate(this.initial.closesAt), placeholder: t("No deadline"), label: t("Deadline"), className: "mod-quiet orbit-decisions-quick-deadline" });
    this.deadline.dataset.field = "deadline";
    this.moreButton = kit.button(footer, { label: t("More settings…"), variant: "quiet", size: "small" });
    this.moreButton.classList.add("orbit-decisions-quick-more");
    this.moreButton.dataset.action = "more";
    node(footer, "span", "orbit-ui-spacer");
    this.startButton = kit.button(footer, { label: t("Start voting"), variant: "primary", size: "small", kbd: Platform?.isMacOS ? "⌘↩" : "Ctrl+↩" });
    this.startButton.dataset.action = "start";
    this.startButton.querySelector(".orbit-ui-kbd")?.setAttribute("aria-hidden", "true");
    this.feedback = node(panel, "p", "orbit-decisions-feedback");
    this.feedback.setAttribute("role", "status");
    this.feedback.hidden = true;
    panel.addEventListener("click", event => this.refuseWhileSaving(event), true);
    this.moreButton.addEventListener("click", () => this.more());
    this.startButton.addEventListener("click", () => { void this.submit(); });
    options.addEventListener("input", () => { this.grow(); this.renderCount(); this.say(""); });
    question.addEventListener("input", () => this.say(""));
    question.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      if (optionLines(options.value).length >= 2) void this.submit(); else options.focus();
    });
    options.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const text = options.value, end = options.selectionStart === text.length && options.selectionEnd === text.length;
      if (end && /\n[ \t]*$/.test(text) && optionLines(text).length >= 2) { event.preventDefault(); void this.submit(); }
    });
    this.grow();
    this.renderCount();
  }

  placeMarker() {
    const box = this.anchor?.() || { left: this.win.innerWidth / 2 - QUICK_VOTE_WIDTH_PX / 2, top: QUICK_VOTE_FALLBACK_TOP_PX, bottom: QUICK_VOTE_FALLBACK_TOP_PX };
    const style = this.marker.style;
    style.left = `${Math.round(box.left)}px`;
    style.top = `${Math.round(box.top)}px`;
    style.height = `${Math.max(0, Math.round((box.bottom ?? box.top) - box.top))}px`;
    return this.marker;
  }

  firstFocus() {
    const title = this.question.value.trim();
    if (title && optionLines(this.options.value).length >= 2) return this.startButton;
    return title ? this.options : this.question;
  }

  values() {
    return { title: this.question.value.trim(), labels: optionLines(this.options.value), closesAt: endOfDay(this.deadline.value) };
  }
  pristine() {
    const values = this.values(), initial = this.initial;
    return values.title === initial.title.trim() && values.labels.join("\n") === initial.options.join("\n") && localDate(initial.closesAt) === this.deadline.value;
  }
  grow() { this.options.rows = Math.min(QUICK_VOTE_MAX_ROWS, Math.max(QUICK_VOTE_MIN_ROWS, this.options.value.split("\n").length)); }
  renderCount() {
    const count = optionLines(this.options.value).length;
    this.count.textContent = count ? t(count === 1 ? "1 option" : "{count} options", { count }) : "";
    this.count.hidden = !count;
  }
  say(text, kind = "error") {
    this.feedback.textContent = text || "";
    this.feedback.hidden = !text;
    this.feedback.dataset.kind = text ? kind : "";
  }

  pressOutside(event) {
    const panel = this.overlay?.el;
    if (!panel || panel.contains(event.target) || panel.querySelector("[aria-expanded=\"true\"]") || !this.pristine()) return;
    this.cancel();
  }

  refuseWhileSaving(event) {
    if (!this.saving) return;
    event.preventDefault();
    event.stopPropagation();
  }

  async submit() {
    if (this.saving || this.isClosed) return;
    const values = this.values(), problem = checkVote(values.title, values.labels);
    if (problem) {
      this.say(t(problem));
      (values.title ? this.options : this.question).focus();
      return;
    }
    this.saving = true;
    this.question.readOnly = this.options.readOnly = true;
    this.say("");
    try {
      await busy(this.startButton, () => this.onSubmit(values), { onSlow: () => { if (!this.isClosed) this.say(t("Still saving…"), "info"); } });
      this.close();
    } catch (error) {
      this.owner?.logger?.warn?.("decisions.action-failed", { code: typeof error?.code === "string" ? error.code : "", error: error?.message || String(error) });
      const message = errorMessage(error);
      if (this.isClosed) require("../../orbit-core/ui/overlay").toast(this.doc, { text: message, tone: "error", owner: this.owner });
      else this.say(message);
    } finally {
      this.saving = false;
      if (!this.isClosed) this.question.readOnly = this.options.readOnly = false;
    }
  }

  more() {
    if (this.saving || this.isClosed) return;
    const values = this.values();
    this.close();
    this.onMore?.(values);
  }

  cancel() {
    this.close("escape");
  }

  close(reason = "close") {
    if (this.isClosed) return;
    if (this.overlay) this.overlay.close(reason);
    else this.closed(reason);
  }

  closed(reason) {
    if (this.isClosed) return;
    this.isClosed = true;
    if (current === this) current = null;
    if (this.onPointer) this.win?.removeEventListener("pointerdown", this.onPointer, true);
    this.marker?.remove();
    if (reason === "escape") this.onCancel?.();
  }
}

function openQuickVote() { return current; }

module.exports = { QuickVote, openQuickVote, localDate };
