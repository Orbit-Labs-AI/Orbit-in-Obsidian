"use strict";

const { Platform, Scope, setIcon } = require("obsidian");
const { t } = require("../../orbit-core/runtime/i18n");
const { dateField } = require("../../orbit-core/ui/date-picker");
const kit = require("../../orbit-core/collab/ui-kit");
const { optionLines, checkVote } = require("./lists");
const { el, element, feedbackLine, busy } = require("./ui");
const { localDate, deadlineIso } = require("./vote-view");
const { errorMessage } = require("./errors");

const WIDTH = 380;
let current = null;

class QuickVote {
  constructor(app, { title = "", options = [], closesAt = "", replace = false, anchor = () => null, onSubmit, onMore, onCancel, owner = null } = {}) {
    Object.assign(this, { app, initial: { title, options: [...options], closesAt }, replace, anchor, onSubmit, onMore, onCancel, owner, saving: false, isClosed: false });
  }

  open() {
    current?.close();
    current = this;
    const doc = globalThis.activeDocument || globalThis.document, win = doc.defaultView || globalThis;
    Object.assign(this, { doc, win, marker: el(doc.body, "span", "orbit-decisions-quick-anchor", undefined, { "aria-hidden": "true" }) });
    const keys = typeof Scope === "function" && this.app?.keymap && this.app.scope ? new Scope(this.app.scope) : null;
    keys?.register(["Mod"], "Enter", () => { void this.submit(); return false; });
    this.overlay = require("../../orbit-core/ui/overlay").floating(this.marker, panel => this.build(panel), {
      kind: "dialog", className: "orbit-decisions-quick", width: WIDTH, offset: 6, dismiss: { outside: false },
      reference: () => this.placeMarker(), initialFocus: () => this.firstFocus(), owner: this.owner,
      app: keys ? Object.create(this.app, { scope: { value: keys } }) : this.app, onClose: r => this.closed(r),
    });
    if (!this.isClosed) { this.onPointer = e => this.pressOutside(e); win.addEventListener("pointerdown", this.onPointer, true); }
    return this;
  }

  build(panel) {
    const head = el(panel, "div", "od-flex od-sub");
    if (typeof setIcon === "function") setIcon(el(head, "span", "od-ico"), "vote");
    const heading = element(head, "span", t(this.replace ? "Turn the list into a vote" : "Start a vote"), undefined, { id: `${panel.id}-title` });
    panel.setAttribute("aria-labelledby", heading.id);
    const plainEnter = e => e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && !e.metaKey && !e.ctrlKey;
    const q = this.question = el(panel, "input", "orbit-decisions-quick-question od-tin", undefined, {
      type: "text", placeholder: t("What needs to be decided?"), value: this.initial.title, "aria-label": t("Question"), data: { field: "question" },
      on: { input: () => this.say(""), keydown: e => { if (plainEnter(e)) { e.preventDefault(); if (optionLines(opts.value).length >= 2) void this.submit(); else opts.focus(); } } },
    });
    const opts = this.options = el(panel, "textarea", "orbit-decisions-quick-options", undefined, {
      placeholder: t("One option per line"), value: this.initial.options.join("\n"), "aria-label": t("Options"), data: { field: "options" },
      on: {
        input: () => { this.syncOptions(); this.say(""); },
        keydown: e => {
          if (!plainEnter(e) || e.shiftKey) return;
          const text = opts.value;
          if (opts.selectionStart === text.length && opts.selectionEnd === text.length && /\n[ \t]*$/.test(text) && optionLines(text).length >= 2) { e.preventDefault(); void this.submit(); }
        },
      },
    });
    this.count = el(panel, "div", "od-sub od-faint");
    const footer = el(panel, "div", "orbit-decisions-quick-footer");
    this.deadline = dateField(footer, { value: localDate(this.initial.closesAt), placeholder: t("No deadline"), label: t("Deadline"), className: "mod-quiet orbit-decisions-quick-deadline" });
    this.deadline.dataset.field = "deadline";
    this.moreButton = kit.button(footer, { label: t("More settings…"), variant: "quiet", size: "small", onClick: () => this.more() });
    this.moreButton.dataset.action = "more";
    el(footer, "span", "orbit-ui-spacer");
    this.startButton = kit.button(footer, { label: t("Start voting"), variant: "primary", size: "small", kbd: Platform?.isMacOS ? "⌘↩" : "Ctrl+↩", onClick: () => { void this.submit(); } });
    this.startButton.dataset.action = "start";
    this.startButton.querySelector(".orbit-ui-kbd")?.setAttribute("aria-hidden", "true");
    this.feedback = feedbackLine(panel);
    panel.addEventListener("click", e => { if (this.saving) { e.preventDefault(); e.stopPropagation(); } }, true);
    this.syncOptions();
  }

  placeMarker() {
    const box = this.anchor?.() || { left: this.win.innerWidth / 2 - WIDTH / 2, top: 120, bottom: 120 };
    Object.assign(this.marker.style, { left: `${Math.round(box.left)}px`, top: `${Math.round(box.top)}px`, height: `${Math.max(0, Math.round((box.bottom ?? box.top) - box.top))}px` });
    return this.marker;
  }

  firstFocus() { const title = this.question.value.trim(); return title && optionLines(this.options.value).length >= 2 ? this.startButton : title ? this.options : this.question; }

  values() {
    const dl = this.deadline.value;
    return { title: this.question.value.trim(), labels: optionLines(this.options.value), closesAt: /^\d{4}-\d\d-\d\d$/.test(dl) ? deadlineIso(dl, "23:59") : "" };
  }

  pristine() {
    const v = this.values();
    return v.title === this.initial.title.trim() && v.labels.join("\n") === this.initial.options.join("\n") && localDate(this.initial.closesAt) === this.deadline.value;
  }

  syncOptions() {
    this.options.rows = Math.min(8, Math.max(3, this.options.value.split("\n").length));
    const n = optionLines(this.options.value).length;
    this.count.textContent = n ? t(n === 1 ? "1 option" : "{count} options", { count: n }) : "";
    this.count.hidden = !n;
  }

  say(text, kind = "error") {
    this.feedback.textContent = text || "";
    this.feedback.hidden = !text;
    this.feedback.dataset.kind = text ? kind : "";
  }

  pressOutside(e) {
    const panel = this.overlay?.el;
    if (panel && !panel.contains(e.target) && !panel.querySelector("[aria-expanded=\"true\"]") && this.pristine()) this.close("escape");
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
      const msg = errorMessage(error);
      if (this.isClosed) require("../../orbit-core/ui/overlay").toast(this.doc, { text: msg, tone: "error", owner: this.owner });
      else this.say(msg);
    } finally {
      this.saving = false;
      if (!this.isClosed) this.question.readOnly = this.options.readOnly = false;
    }
  }

  more() {
    if (this.saving || this.isClosed) return;
    const v = this.values();
    this.close();
    this.onMore?.(v);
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

module.exports = { QuickVote, openQuickVote: () => current, localDate };
