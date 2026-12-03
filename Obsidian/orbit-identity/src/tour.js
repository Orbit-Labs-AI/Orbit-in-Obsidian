"use strict";
const { t } = require("../../orbit-core/runtime/i18n");

const TOUR_STEPS = Object.freeze([
  Object.freeze({
    id: "panes", team: false, title: "The panes of Split View",
    text: "People's folders are in the upper and middle panes, the agents' files in the lower one. The mark at the start of a pane's row folds it; drag the line between two panes, or focus it and use the arrow keys, to change their height.",
    anchor: app => app.workspace.getLeavesOfType("file-explorer")[0]?.view?.containerEl?.querySelector(".split-explorer-row") || null,
    tryLabel: "Fold the Agent pane", act: app => app.commands.executeCommandById("orbit-split-explorer:toggle-section-agent"),
  }),
  Object.freeze({
    id: "board", team: true, title: "The Board",
    text: "Tasks, the pages waiting for your review and the team's decisions, in one place. Open it from this button in the ribbon.",
    anchor: app => app.plugins?.plugins?.["orbit-board"]?.ribbon || null,
    tryLabel: "Open the Board", act: app => app.commands.executeCommandById("orbit-board:open-board"),
  }),
  Object.freeze({
    id: "notify", team: true, title: "Notifications",
    text: "What needs you (to-dos) and what changed (activity). The bell shows how many items wait.",
    anchor: app => app.plugins?.plugins?.["orbit-notify"]?.ribbon || null,
    tryLabel: "Open the inbox", act: app => app.commands.executeCommandById("orbit-notify:open-inbox"),
  }),
  Object.freeze({
    id: "comments", team: true, title: "Comments",
    text: "Select a passage in a page and comment on it; the margin beside the page lists its threads.",
    anchor: app => app.workspace.getMostRecentLeaf?.()?.view?.containerEl?.querySelector?.(".view-content") || null,
    tryLabel: "Show the comment margin", act: app => app.commands.executeCommandById("orbit-comments:toggle-margin"),
  }),
  Object.freeze({
    id: "decisions", team: true, title: "Decisions",
    text: "Proposals that the team votes on. They are on the Board's Decisions tab, and the command Insert a decision adds one to the page you write.",
    anchor: app => app.plugins?.plugins?.["orbit-board"]?.ribbon || null,
    tryLabel: "Open the Board", act: app => app.commands.executeCommandById("orbit-board:open-board"),
  }),
]);

function stepsFor({ team = true } = {}) { return TOUR_STEPS.filter(step => team || !step.team); }

function hooked(kit, parent, hook, options) {
  const node = kit.button(parent, options);
  node.dataset.action = hook;
  return node;
}

function shown(el) {
  try { return Boolean(el?.isConnected) && el.getClientRects().length > 0; } catch { return false; }
}

class Tour {
  constructor(app, { steps, from = 0, owner = null, onStep = () => {}, onEnd = () => {} }) {
    this.app = app; this.steps = steps; this.index = from; this.owner = owner; this.onStep = onStep; this.onEnd = onEnd;
    this.entry = null; this.ended = false;
  }
  start() { this.show(this.index); return this; }
  anchorOf(step) {
    let node = null;
    try { node = step.anchor(this.app); } catch { node = null; }
    return shown(node) ? node : null;
  }
  show(index) {
    if (this.ended) return;
    this.closeEntry();
    let at = index;
    while (at < this.steps.length && !this.anchorOf(this.steps[at])) at++;
    if (at >= this.steps.length) { this.end(true); return; }
    this.index = at;
    const step = this.steps[at], anchor = this.anchorOf(step), kit = require("../../orbit-core/ui/ui-kit");
    const { floating } = require("../../orbit-core/ui/floating");
    this.onStep(step.id);
    const total = this.steps.length;
    let next = null;
    this.entry = floating(anchor, el => {
      el.addClass?.("orbit-tour");
      el.dataset.step = step.id;
      const head = kit.el(el, "div", "orbit-tour-head");
      const title = kit.el(head, "div", "orbit-tour-title", t(step.title));
      title.id = `${el.id}-title`;
      kit.el(head, "span", "orbit-ui-meta orbit-tour-count", t("{n} of {total}", { n: at + 1, total }));
      el.setAttribute("aria-labelledby", title.id);
      const text = kit.el(el, "p", "orbit-tour-text", t(step.text));
      text.id = `${el.id}-text`;
      el.setAttribute("aria-describedby", text.id);
      if (step.act) hooked(kit, kit.el(el, "div", "orbit-tour-try"), "try", { label: t(step.tryLabel), variant: "secondary", size: "small", onClick: () => { try { step.act(this.app); } catch { return; } } });
      const footer = kit.el(el, "div", "orbit-tour-footer");
      hooked(kit, footer, "end-tour", { label: t("End the tour"), variant: "quiet", size: "small", onClick: () => this.end(false) });
      kit.el(footer, "span", "orbit-tour-gap");
      if (at > 0) hooked(kit, footer, "back", { label: t("Back"), variant: "quiet", size: "small", onClick: () => this.show(at - 1) });
      next = hooked(kit, footer, "next", { label: at === total - 1 ? t("Finish") : t("Next"), variant: "primary", size: "small", onClick: () => this.show(at + 1) });
    }, { kind: "dialog", label: t(step.title), placement: "bottom-start", width: 320, dismiss: { outside: false }, className: "orbit-tour-panel", owner: this.owner, app: this.app,
      initialFocus: () => next, onClose: reason => { if (this.entry && reason !== "replace") { this.entry = null; if (!this.ended) this.end(false); } } });
  }
  closeEntry() {
    const entry = this.entry;
    this.entry = null;
    entry?.close?.("replace");
  }
  end(finished) {
    if (this.ended) return;
    this.ended = true;
    this.closeEntry();
    this.onEnd({ finished, index: this.index });
  }
}

module.exports = { TOUR_STEPS, Tour, stepsFor };
