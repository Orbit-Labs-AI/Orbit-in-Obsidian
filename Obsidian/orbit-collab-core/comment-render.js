"use strict";
const { Component, MarkdownRenderer } = require("obsidian");
const { t } = require("./i18n");
// Render off-DOM and publish only the newest completed native Markdown/math render.
// Obsidian has no render AbortSignal: unload superseded children immediately and
// again after settlement, so late work never installs stale output or resources.
// The render on screen stays until its successor is published, so a body never flashes empty while it re-renders.
function liveMarkdown(app, owner, target, sourcePath = "") {
  let current = null, shown = null, alive = true;
  const release = job => { if (job) { owner.removeChild(job.component); job.target.replaceChildren(); } };
  const replaceShown = job => { if (shown && shown !== job) release(shown); shown = job; };
  async function update(text) {
    if (!alive) return false;
    // A render still in flight is superseded at once; the one on screen waits for this one.
    if (current && current !== shown) release(current);
    const job = { component: new Component(), target: target.ownerDocument.createElement("div") };
    job.target.className = "orbit-comment-render markdown-rendered";
    current = job; owner.addChild(job.component);
    target.setAttribute("aria-busy", "true");
    try {
      await MarkdownRenderer.render(app, text || "", job.target, typeof sourcePath === "function" ? sourcePath() : sourcePath, job.component);
      if (!alive || current !== job) { release(job); return false; }
      target.replaceChildren(); target.appendChild(job.target); replaceShown(job); return true;
    } catch {
      if (alive && current === job) { target.textContent = t("Preview unavailable. Your text is kept."); replaceShown(null); }
      release(job); return false;
    } finally { if (alive && current === job) target.setAttribute("aria-busy", "false"); }
  }
  function dispose() { if (!alive) return; alive = false; if (current !== shown) release(current); release(shown); current = null; shown = null; }
  owner.register(dispose);
  return { update, dispose };
}
module.exports = { liveMarkdown };
