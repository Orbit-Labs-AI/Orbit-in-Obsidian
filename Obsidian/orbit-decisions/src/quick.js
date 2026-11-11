"use strict";
// The quick vote: a compact popover at the editor cursor (or over a selected list) with the question, the options, one
// per line, and an optional deadline. Enter in the question once two options are there, Enter on an empty last line of
// the options, or Mod+Enter starts the vote; Escape cancels and returns to the editor unchanged. "More settings…" hands
// the values to the full dialog. UI only: the plugin passes what creating, the dialog and returning to the editor do.
const { Platform, Scope, setIcon } = require("obsidian");
const { t } = require("../../orbit-collab-core/i18n");
const { dateField } = require("../../orbit-collab-core/date-picker");
const kit = require("../../orbit-collab-core/ui-kit");
const { optionLines, checkVote } = require("./lists");

function node(parent, tag, className = "", text) {
  const item = parent.ownerDocument.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined) item.textContent = String(text);
  parent.appendChild(item);
  return item;
}
const pad = number => String(number).padStart(2, "0");
// A deadline from the popover is the end of the chosen day, local time.
function endOfDay(date) {
  const match = /^(\d{4})-(\d\d)-(\d\d)$/.exec(date || "");
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59).toISOString() : "";
}
function localDate(iso) {
  const date = new Date(iso || "");
  return Number.isFinite(date.getTime()) ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` : "";
}

let current = null; // At most one quick vote is open.

class QuickVote {
  // anchor(): the rectangle to open next to ({left, top, bottom}) or null; onSubmit({title, labels, closesAt}) creates
  // and inserts (a thrown error shows in the popover); onMore(values) opens the full dialog; onCancel() refocuses the
  // editor. replace: the vote replaces a selected list (the heading says so).
  constructor(app, { title = "", options = [], closesAt = "", replace = false, anchor = () => null, onSubmit, onMore, onCancel } = {}) {
    Object.assign(this, { app, initial: { title, options: [...options], closesAt }, replace, anchor, onSubmit, onMore, onCancel });
  }

  open() {
    current?.close();
    current = this;
    const doc = globalThis.activeDocument || globalThis.document, win = doc.defaultView || globalThis;
    this.doc = doc; this.win = win;
    const root = this.root = node(doc.body, "div", "orbit-decisions-quick");
    root.setAttribute("role", "dialog");
    const head = node(root, "div", "orbit-decisions-quick-head");
    if (typeof setIcon === "function") setIcon(node(head, "span", "orbit-decisions-quick-icon"), "vote");
    const heading = node(head, "span", "orbit-decisions-quick-title", t(this.replace ? "Turn the list into a vote" : "Start a vote"));
    heading.id = `orbit-decisions-quick-${Date.now()}`;
    root.setAttribute("aria-labelledby", heading.id);
    const question = this.question = node(root, "input", "orbit-decisions-quick-question");
    question.type = "text"; question.placeholder = t("What needs to be decided?"); question.setAttribute("aria-label", t("Question"));
    question.value = this.initial.title;
    const options = this.options = node(root, "textarea", "orbit-decisions-quick-options");
    options.placeholder = t("One option per line"); options.setAttribute("aria-label", t("Options"));
    options.value = this.initial.options.join("\n");
    this.count = node(root, "div", "orbit-decisions-quick-count");
    const footer = node(root, "div", "orbit-decisions-quick-footer");
    this.deadline = dateField(footer, { value: localDate(this.initial.closesAt), placeholder: t("No deadline"), label: t("Deadline"), className: "mod-quiet orbit-decisions-quick-deadline" });
    this.moreButton = kit.button(footer, { label: t("More settings…"), variant: "quiet", size: "small" });
    this.moreButton.classList.add("orbit-decisions-quick-more");
    node(footer, "span", "orbit-ui-spacer");
    // The shortcut is the kit's hint inside the primary button.
    this.startButton = kit.button(footer, { label: t("Start voting"), variant: "primary", size: "small", kbd: Platform?.isMacOS ? "⌘↩" : "Ctrl+↩" });
    this.startButton.querySelector(".orbit-ui-kbd")?.setAttribute("aria-hidden", "true");
    this.feedback = node(root, "p", "orbit-decisions-feedback");
    this.feedback.setAttribute("role", "status"); this.feedback.hidden = true;
    this.moreButton.addEventListener("click", () => this.more());
    this.startButton.addEventListener("click", () => { void this.submit(); });
    options.addEventListener("input", () => { this.grow(); this.renderCount(); this.say(""); });
    question.addEventListener("input", () => this.say(""));
    question.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      if (optionLines(options.value).length >= 2) void this.submit(); else options.focus();
    });
    // Enter on an empty last line, once two options are there, starts the vote; otherwise Enter adds a line.
    options.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const text = options.value, end = options.selectionStart === text.length && options.selectionEnd === text.length;
      if (end && /\n[ \t]*$/.test(text) && optionLines(text).length >= 2) { event.preventDefault(); void this.submit(); }
    });
    root.addEventListener("keydown", event => this.trapTab(event));
    // Obsidian's keymap would hand Escape and Mod+Enter to the editor or a command; a pushed scope takes them first.
    const app = this.app;
    if (typeof Scope === "function" && app?.keymap) {
      this.scope = new Scope(app.scope);
      this.scope.register([], "Escape", () => { this.cancel(); return false; });
      this.scope.register(["Mod"], "Enter", () => { void this.submit(); return false; });
      app.keymap.pushScope(this.scope);
    }
    // A click elsewhere closes a popover that is still empty; typed text is never lost to a stray click.
    this.onPointer = event => {
      const target = event.target;
      if (this.root.contains(target) || target?.closest?.(".orbit-ui-date-picker")) return;
      if (this.pristine()) this.cancel();
    };
    this.onMove = () => this.place();
    doc.addEventListener("pointerdown", this.onPointer, true);
    doc.addEventListener("scroll", this.onMove, true);
    win.addEventListener("resize", this.onMove);
    this.grow(); this.renderCount(); this.place();
    // A prefilled vote (a selected list with its question) is one Enter away; otherwise typing starts at the question.
    const ready = question.value.trim() && optionLines(options.value).length >= 2;
    (ready ? this.startButton : question.value.trim() ? options : question).focus({ preventScroll: true });
    return this;
  }

  values() {
    return { title: this.question.value.trim(), labels: optionLines(this.options.value), closesAt: endOfDay(this.deadline.value) };
  }
  pristine() {
    const values = this.values(), initial = this.initial;
    return values.title === initial.title.trim() && values.labels.join("\n") === initial.options.join("\n") && localDate(initial.closesAt) === this.deadline.value;
  }
  // The options box grows with its lines (3 to 8 rows) and then scrolls.
  grow() { this.options.rows = Math.min(8, Math.max(3, this.options.value.split("\n").length)); }
  renderCount() {
    const count = optionLines(this.options.value).length;
    this.count.textContent = count ? t(count === 1 ? "1 option" : "{count} options", { count }) : "";
    this.count.hidden = !count;
  }
  say(text) { this.feedback.textContent = text || ""; this.feedback.hidden = !text; this.feedback.dataset.kind = text ? "error" : ""; }

  // Below the anchor, or above it when there is no room; always inside the window.
  place() {
    if (!this.root?.isConnected) return;
    const box = this.anchor?.() || { left: this.win.innerWidth / 2 - 190, top: 120, bottom: 120 };
    const width = this.root.offsetWidth, height = this.root.offsetHeight, margin = 8, gap = 6;
    const below = box.bottom + gap, above = box.top - gap - height, bottom = this.win.innerHeight - margin;
    const top = below + height <= bottom || above < margin ? Math.max(margin, Math.min(below, bottom - height)) : above;
    this.root.style.left = `${Math.round(Math.max(margin, Math.min(box.left, this.win.innerWidth - margin - width)))}px`;
    this.root.style.top = `${Math.round(top)}px`;
  }

  trapTab(event) {
    if (event.key !== "Tab") return;
    const items = [...this.root.querySelectorAll("input, textarea, button")].filter(item => !item.disabled && item.tabIndex >= 0 && !item.closest?.("[hidden]"));
    const first = items[0], last = items.at(-1), active = this.doc.activeElement;
    if (event.shiftKey ? active === first : active === last) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
  }

  async submit() {
    if (this.busy || this.closed) return;
    const values = this.values(), problem = checkVote(values.title, values.labels);
    if (problem) {
      this.say(t(problem));
      (values.title ? this.options : this.question).focus();
      return;
    }
    this.busy = true;
    const controls = [...this.root.querySelectorAll("input, textarea, button")];
    for (const control of controls) control.disabled = true;
    this.startButton.setAttribute("aria-busy", "true");
    try {
      await this.onSubmit(values);
      this.close();
    } catch (error) {
      this.say(t(error instanceof Error ? error.message : String(error || "")));
    } finally {
      this.busy = false;
      if (!this.closed) { for (const control of controls) control.disabled = false; this.startButton.removeAttribute("aria-busy"); }
    }
  }

  more() {
    if (this.busy) return;
    const values = this.values();
    this.close();
    this.onMore?.(values);
  }

  cancel() {
    if (this.busy) return;
    this.close();
    this.onCancel?.();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (current === this) current = null;
    this.root?.remove();
    if (this.scope) this.app.keymap.popScope(this.scope);
    this.doc?.removeEventListener("pointerdown", this.onPointer, true);
    this.doc?.removeEventListener("scroll", this.onMove, true);
    this.win?.removeEventListener("resize", this.onMove);
  }
}

// The open quick vote, if any (the plugin closes it when the note or the plugin goes away).
function openQuickVote() { return current; }

module.exports = { QuickVote, openQuickVote, endOfDay, localDate };
