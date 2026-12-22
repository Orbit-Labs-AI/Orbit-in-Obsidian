"use strict";

const { t } = require("../../orbit-core/runtime/i18n");

const ribbon = id => app => {
  const plugin = app.plugins?.plugins?.[id];
  return typeof plugin?.api?.ribbonElement === "function" ? plugin.api.ribbonElement() : plugin?.ribbon || null;
};
const cmd = id => app => app.commands.executeCommandById(id);

const TOUR_STEPS = Object.freeze([
  [
    "panes", false, "The panes of Split View",
    "People's folders are in the upper and middle panes, the agents' files in the lower one. The mark at the start of a pane's row folds it; drag the line between two panes, or focus it and use the arrow keys, to change their height.",
    app => app.workspace.getLeavesOfType("file-explorer")[0]?.view?.containerEl?.querySelector(".split-explorer-row") || null, "Fold the Agent pane", "orbit-split-explorer:toggle-section-agent",
  ],
  ["board", true, "The Board", "Tasks, the pages waiting for your review and the team's decisions, in one place. Open it from this button in the ribbon.",
    ribbon("orbit-board"), "Open the Board", "orbit-board:open-board"],
  ["notify", true, "Notifications", "What needs you (to-dos) and what changed (activity). The bell shows how many items wait.",
    ribbon("orbit-notify"), "Open the inbox", "orbit-notify:open-inbox"],
  ["comments", true, "Comments", "Select a passage in a page and comment on it; the margin beside the page lists its threads.",
    app => app.workspace.getMostRecentLeaf?.()?.view?.containerEl?.querySelector?.(".view-content") || null, "Show the comment margin", "orbit-comments:toggle-margin"],
  ["decisions", true, "Decisions", "Proposals that the team votes on. They are on the Board's Decisions tab, and the command Insert a decision adds one to the page you write.",
    ribbon("orbit-board"), "Open the Board", "orbit-board:open-board"],
].map(([id, team, title, text, anchor, tryLabel, command]) => Object.freeze({ id, team, title, text, anchor, tryLabel, act: cmd(command) })));

const stepsFor = ({ team = true } = {}) => TOUR_STEPS.filter(step => team || !step.team);
const shown = el => { try { return Boolean(el?.isConnected) && el.getClientRects().length > 0; } catch { return false; } };

function hooked(kit, parent, hook, options) {
  const node = kit.button(parent, options);
  node.dataset.action = hook;
  return node;
}

class Tour {
  constructor(app, { steps, from = 0, owner = null, onStep = () => {}, onEnd = () => {} }) {
    Object.assign(this, { app, steps, index: from, owner, onStep, onEnd, entry: null, ended: false });
  }
  start() { this.show(this.index, 1); return this; }
  anchorOf(step) {
    try { const node = step?.anchor(this.app); return shown(node) ? node : null; } catch { return null; }
  }
  findVisible(from, dir = 1) {
    const stepDir = dir < 0 ? -1 : 1;
    for (let at = from; at >= 0 && at < this.steps.length; at += stepDir) {
      if (this.anchorOf(this.steps[at])) return at;
    }
    return -1;
  }
  show(index, dir = 1) {
    if (this.ended) return;
    const at = this.findVisible(index, dir);
    if (at < 0) {
      if (dir >= 0) this.end(true);
      return;
    }
    this.closeEntry();
    this.index = at;
    const step = this.steps[at], anchor = this.anchorOf(step);
    const kit = require("../../orbit-core/ui/ui-kit");
    const { floating } = require("../../orbit-core/ui/floating");
    this.onStep(step.id);
    const total = this.steps.length, prev = this.findVisible(at - 1, -1);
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
      if (step.act) hooked(kit, kit.el(el, "div", "orbit-tour-try"), "try", { label: t(step.tryLabel), variant: "secondary", size: "small", onClick: () => { try { step.act(this.app); } catch {} } });
      const footer = kit.el(el, "div", "orbit-tour-footer");
      hooked(kit, footer, "end-tour", { label: t("End the tour"), variant: "quiet", size: "small", onClick: () => this.end(false) });
      kit.el(footer, "span", "orbit-tour-gap");
      if (prev >= 0) hooked(kit, footer, "back", { label: t("Back"), variant: "quiet", size: "small", onClick: () => this.show(prev, -1) });
      next = hooked(kit, footer, "next", { label: at === total - 1 ? t("Finish") : t("Next"), variant: "primary", size: "small", onClick: () => this.show(at + 1, 1) });
    }, {
      kind: "dialog", label: t(step.title), placement: "bottom-start", width: 320, dismiss: { outside: false },
      className: "orbit-tour-panel", owner: this.owner, app: this.app, initialFocus: () => next,
      onClose: reason => { if (this.entry && reason !== "replace") { this.entry = null; if (!this.ended) this.end(false); } },
    });
  }
  closeEntry() { const e = this.entry; this.entry = null; e?.close?.("replace"); }
  end(finished) {
    if (this.ended) return;
    this.ended = true;
    this.closeEntry();
    this.onEnd({ finished, index: this.index });
  }
}

module.exports = { TOUR_STEPS, Tour, stepsFor };
