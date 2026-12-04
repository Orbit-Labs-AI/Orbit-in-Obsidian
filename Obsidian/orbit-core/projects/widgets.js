"use strict";

const kit = require("../ui/ui-kit");
const controls = require("../ui/controls");
const { t } = require("../runtime/i18n");

const REACTION_GLYPHS = Object.freeze({
  THUMBS_UP: "\u{1F44D}", THUMBS_DOWN: "\u{1F44E}", LAUGH: "\u{1F604}", HOORAY: "\u{1F389}",
  CONFUSED: "\u{1F615}", HEART: "\u2764\uFE0F", ROCKET: "\u{1F680}", EYES: "\u{1F440}",
});

function diffBarWidget(parent, item, onClick = null) {
  const add = +item?.additions || 0;
  const del = +item?.deletions || 0;
  if (!add && !del) return null;
  const wrap = kit.el(parent, "span", "op-meta-i op-diff");
  const pct = del === 0 ? 100 : add === 0 ? 0 : Math.max(8, Math.min(92, Math.round((add / (add + del)) * 100)));
  const bar = kit.el(wrap, "span", "op-dbar");
  if (pct > 0) kit.el(bar, "span", "op-dadd").style.width = `${pct}%`;
  if (pct < 100) kit.el(bar, "span", "op-ddel").style.width = `${100 - pct}%`;
  wrap.title = `+${add} \u2212${del}${item.changedFiles ? ` (${item.changedFiles})` : ""}`;
  if (typeof onClick === "function") wrap.addEventListener("click", e => { e.stopPropagation(); onClick(); });
  return wrap;
}

function repoHealthWidget(parent, state, onOpen = null) {
  if (!state?.defaultBranch) return null;
  const ci = state.head?.checks?.state || "none";
  const wrap = kit.el(parent, "span", "op-health");
  kit.el(wrap, "span", "op-dot").dataset.s = ci;
  kit.el(wrap, "span", "op-trunc", state.defaultBranch);
  wrap.title = [state.repo, state.defaultBranch, state.head?.sha?.slice(0, 7), ci !== "none" ? `CI: ${ci}` : ""].filter(Boolean).join(" \u00b7 ");
  wrap.dataset.checks = ci === "none" ? "" : ci;
  if (typeof onOpen === "function") wrap.addEventListener("click", e => { e.stopPropagation(); onOpen(); });
  return wrap;
}

function reactionsBar(parent, reactions = [], onToggle = null) {
  const active = (reactions || []).filter(r => r.count > 0);
  if (!active.length) return null;
  const bar = parent.classList?.contains("op-wrap") ? parent : kit.el(parent, "div", "op-wrap");
  for (const r of active) {
    const label = `${REACTION_GLYPHS[r.content] || r.content} ${r.count}`;
    if (typeof onToggle === "function") {
      kit.button(bar, { label, size: "small", variant: r.reacted ? "primary" : "quiet", onClick: () => onToggle(r) })
        .setAttribute("aria-pressed", String(Boolean(r.reacted)));
    } else {
      controls.chip(bar, { text: label, tone: r.reacted ? "accent" : "gray", size: "s" });
    }
  }
  return bar;
}

function reviewThreadEl(parent, thread, { renderBody, onResolve } = {}) {
  const box = kit.el(parent, "details", `op-th${thread.resolved ? " is-resolved" : ""}`);
  if (!thread.resolved) box.setAttribute("open", "");
  const sum = kit.el(box, "summary", "op-th-h");
  kit.el(sum, "span", "op-mono op-trunc", `${thread.path}${thread.line ? `:${thread.line}` : ""}`);
  kit.el(sum, "span", "op-th-m", `${thread.comments.length}${thread.outdated ? ` \u00b7 ${t("Outdated")}` : ""}${thread.resolved ? ` \u00b7 ${t("Resolved")}` : ""}`);
  if (typeof onResolve === "function") {
    kit.button(sum, {
      label: thread.resolved ? t("Reopen") : t("Resolve"), size: "small", variant: "quiet",
      onClick: e => { e.preventDefault(); e.stopPropagation(); onResolve(thread); },
    });
  }
  const body = kit.el(box, "div", "op-col");
  for (const c of thread.comments) {
    const msg = kit.el(body, "div", "");
    if (c.author) kit.el(msg, "strong", "", `@${c.author}`);
    const html = kit.el(msg, "div", "orbit-ui-markdown orbit-projects-html");
    if (typeof renderBody === "function") renderBody(html, { body_html: c.bodyHtml || undefined, body: c.body || "" });
    else html.textContent = c.body || "";
  }
  return box;
}

module.exports = { REACTION_GLYPHS, diffBarWidget, repoHealthWidget, reactionsBar, reviewThreadEl };
