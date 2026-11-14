"use strict";

/**
 * Off-DOM serialized Markdown renderer for Collab comments and discussion threads (`V3-22`).
 * Sanitizes all rendered HTML output via `sanitizeRenderedDom`.
 */

const { Component, MarkdownRenderer } = require("obsidian");
const { t } = require("../runtime/i18n");
const { sanitizeRenderedDom } = require("../markdown/safe-markdown");

function liveMarkdown(app, owner, target, sourcePath = "") {
  let current = null;
  let shown = null;
  let alive = true;
  const release = job => {
    if (job) {
      owner.removeChild(job.component);
      job.target.replaceChildren();
    }
  };
  const replaceShown = job => {
    if (shown && shown !== job) release(shown);
    shown = job;
  };
  async function update(text) {
    if (!alive) return false;
    if (current && current !== shown) release(current);
    const job = { component: new Component(), target: target.ownerDocument.createElement("div") };
    job.target.className = "orbit-comment-render markdown-rendered";
    current = job;
    owner.addChild(job.component);
    target.setAttribute("aria-busy", "true");
    try {
      const path = typeof sourcePath === "function" ? sourcePath() : sourcePath;
      await MarkdownRenderer.render(app, text || "", job.target, path, job.component);
      sanitizeRenderedDom(job.target);
      if (!alive || current !== job) {
        release(job);
        return false;
      }
      target.replaceChildren();
      target.appendChild(job.target);
      replaceShown(job);
      return true;
    } catch {
      if (alive && current === job) {
        target.textContent = t("Preview unavailable. Your text is kept.");
        replaceShown(null);
      }
      release(job);
      return false;
    } finally {
      if (alive && current === job) target.setAttribute("aria-busy", "false");
    }
  }
  function dispose() {
    if (!alive) return;
    alive = false;
    if (current !== shown) release(current);
    release(shown);
    current = null;
    shown = null;
  }
  owner.register(dispose);
  return { update, dispose };
}

module.exports = { liveMarkdown };
