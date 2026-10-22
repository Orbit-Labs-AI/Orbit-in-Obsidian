"use strict";
const { Component, MarkdownRenderer } = require("obsidian");
const { t } = require("./i18n");
// Render off-DOM and publish only the newest completed native Markdown/math render.
// Obsidian has no render AbortSignal: unload superseded children immediately and
// again after settlement, so late work never installs stale output or resources.
function liveMarkdown(app, owner, target, sourcePath = "") {
  let current = null, alive = true;
  const release = job => { if (job) { owner.removeChild(job.component); job.target.replaceChildren(); } };
  async function update(text) {
    if (!alive) return false;
    release(current);
    const job = { component: new Component(), target: target.ownerDocument.createElement("div") };
    job.target.className = "orbit-comment-render markdown-rendered";
    current = job; owner.addChild(job.component);
    target.setAttribute("aria-busy", "true");
    try {
      await MarkdownRenderer.render(app, text || "", job.target, typeof sourcePath === "function" ? sourcePath() : sourcePath, job.component);
      if (!alive || current !== job) { release(job); return false; }
      target.replaceChildren(); target.appendChild(job.target); return true;
    } catch {
      if (alive && current === job) target.textContent = t("Preview unavailable. Your text is kept.");
      release(job); return false;
    } finally { if (alive && current === job) target.setAttribute("aria-busy", "false"); }
  }
  function dispose() { if (!alive) return; alive = false; release(current); current = null; }
  owner.register(dispose);
  return { update, dispose };
}
module.exports = { liveMarkdown };
