"use strict";
const { clampWidth } = require("./links");
const DEAD_ZONE = 3;
const STR = Object.freeze({
  en: { open: "Open link", retry: "Retry", unavailable: "Content is unavailable.", failed: "Could not load preview.",
    offline: "Offline mode — cached preview not available.", switchCard: "Switch card / link", refresh: "Refresh cards in note",
    toggleOffline: "Toggle cards offline mode", resize: "Drag to resize card", poster: "Poster", xTag: "X", ghTag: "GitHub", webTag: "Web",
    taken: "This link already has a title, so the note is unchanged.", noMatch: "Cards could not identify a single matching link, so the note is unchanged.",
    notSaved: "Cards could not save the change; check the note before trying again.", on: "on", off: "off" },
  zh: { open: "打开链接", retry: "重试", unavailable: "该内容已不可用。", failed: "暂时无法加载预览。", offline: "离线模式：本地无此卡片缓存。", switchCard: "切换卡片 / 链接",
    refresh: "刷新当前笔记卡片", toggleOffline: "切换卡片离线模式", resize: "拖动调整卡片宽度", poster: "发帖人", xTag: "X", ghTag: "GitHub", webTag: "网页",
    taken: "这个链接已有自己的标题，笔记没有改动。", noMatch: "无法确定要修改哪一个链接，笔记没有改动。",
    notSaved: "卡片的修改没有保存，请先查看笔记再重试。", on: "开", off: "关" },
});
const copyOf = lang => STR[lang === "en" ? "en" : "zh"];
const safeHttpUrl = raw => {
  try {
    const u = new URL(String(raw || "").trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch {
    return "";
  }
};
function mk(doc, parent, tag, cls, text, attrs) {
  const el = doc.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text;
  if (attrs) for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, String(v));
  parent.appendChild(el); return el;
}
function attachResize(host, onResize, lang) {
  if (typeof onResize !== "function") return;
  const doc = host.ownerDocument || globalThis.document;
  const win = doc.defaultView || null;
  const label = copyOf(lang).resize;
  const handle = mk(doc, host, "div", "orbit-card__resize", "", { title: label, "aria-label": label });
  let stopActive = null;
  const cleanup = () => {
    if (stopActive) stopActive();
  };
  host.__orbitCardCleanup = cleanup;
  handle.addEventListener("pointerdown", e => {
    if (e.button) return;
    e.preventDefault();
    e.stopPropagation();
    cleanup();
    const sx = e.clientX;
    const sw = host.getBoundingClientRect?.().width
      || parseInt(host.style.getPropertyValue("--orbit-card-w"), 10)
      || 520;
    const before = host.style.getPropertyValue("--orbit-card-w");
    let cur = clampWidth(sw), moved = false;
    host.classList?.add?.("is-resizing");
    const restore = () => {
      if (before) host.style.setProperty("--orbit-card-w", before);
      else host.style.removeProperty("--orbit-card-w");
    };
    const mv = ev => {
      if (!moved && Math.abs(ev.clientX - sx) < DEAD_ZONE) return;
      moved = true;
      cur = clampWidth(sw + (ev.clientX - sx));
      host.style.setProperty("--orbit-card-w", `${cur}px`);
    };
    const detach = () => {
      stopActive = null;
      host.classList?.remove?.("is-resizing");
      doc.removeEventListener("pointermove", mv);
      doc.removeEventListener("pointerup", commit);
      doc.removeEventListener("pointercancel", cancel);
      win?.removeEventListener?.("blur", cancel);
    };
    const commit = () => {
      detach();
      if (moved && !onResize(cur)) restore();
    };
    const cancel = () => {
      detach();
      restore();
    };
    stopActive = cancel;
    doc.addEventListener("pointermove", mv);
    doc.addEventListener("pointerup", commit);
    doc.addEventListener("pointercancel", cancel);
    win?.addEventListener?.("blur", cancel);
  });
}
function renderCard(host, result, { url, width = null, lang = "zh", onRetry = null, onResize = null, pictures = true } = {}) {
  const doc = host.ownerDocument || globalThis.document;
  const c = copyOf(lang);
  if (typeof host.__orbitCardCleanup === "function") {
    host.__orbitCardCleanup();
    host.__orbitCardCleanup = null;
  }
  host.textContent = "";
  if (width) host.style.setProperty("--orbit-card-w", `${clampWidth(width)}px`);
  if (!result) {
    const a = mk(doc, host, "article", "orbit-card orbit-card--loading", "", { "aria-busy": "true" });
    mk(doc, a, "div", "orbit-card__skel");
    mk(doc, a, "div", "orbit-card__skel");
    return;
    }
  if (result.state !== "ok" || !result.card) {
    const a = mk(doc, host, "article", `orbit-card orbit-card--status orbit-card--${result.state || "error"}`);
    mk(doc, a, "div", "orbit-card__desc", result.state === "gone" ? c.unavailable : result.state === "offline" ? c.offline : c.failed);
    const act = mk(doc, a, "div", "orbit-card__actions");
    const safeU = safeHttpUrl(url);
    if (safeU) mk(doc, act, "a", "orbit-card__title", c.open, { href: safeU, target: "_blank", rel: "noopener noreferrer" });
    if (onRetry && result.state !== "gone") mk(doc, act, "button", "orbit-card__retry", c.retry).addEventListener("click", e => { e.preventDefault(); onRetry(); });
    return;
  }
  const card = result.card, art = mk(doc, host, "article", `orbit-card orbit-card--${card.kind}`), head = mk(doc, art, "div", "orbit-card__header");
  const cardHref = safeHttpUrl(card.url || url);
  if (card.kind === "x") {
    const avatar = pictures && safeHttpUrl(card.poster?.avatar);
    if (avatar) mk(doc, head, "img", "orbit-card__avatar", "", { src: avatar, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    const p = mk(doc, head, "div", "orbit-card__poster");
    mk(doc, p, "span", "orbit-card__name", card.poster?.name || card.poster?.handle || c.poster);
    if (card.poster?.handle) mk(doc, p, "span", "orbit-card__handle", `@${card.poster.handle}`);
    mk(doc, head, "span", "orbit-card__tag", c.xTag);
    if (card.text) mk(doc, art, "div", "orbit-card__text", card.text);
    const media0 = pictures && safeHttpUrl(card.media?.[0]);
    if (media0) mk(doc, art, "img", "orbit-card__media", "", { src: media0, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
  } else {
    const info = mk(doc, head, "div", "orbit-card__poster");
    const titleHref = safeHttpUrl(card.url);
    if (titleHref) mk(doc, info, "a", "orbit-card__title", card.title || card.repo || card.site, { href: titleHref, target: "_blank", rel: "noopener noreferrer" });
    else mk(doc, info, "span", "orbit-card__title", card.title || card.repo || card.site);
    mk(doc, info, "span", "orbit-card__handle", card.kind === "github" ? `${card.repo}${card.number ? `#${card.number}` : ""}${card.handle
      ? ` · @${card.handle}` : ""}` : (card.site || ""));
    mk(doc, head, "span", "orbit-card__tag", card.kind === "github" ? (card.state || c.ghTag) : c.webTag);
    if (card.description) mk(doc, art, "div", "orbit-card__desc", card.description);
    const imgUrl = pictures && safeHttpUrl(card.image);
    if (imgUrl) mk(doc, art, "img", "orbit-card__media", "", { src: imgUrl, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
  }
  const foot = mk(doc, art, "div", "orbit-card__footer");
  if (cardHref) mk(doc, foot, "a", "orbit-card__handle", c.open, { href: cardHref, target: "_blank", rel: "noopener noreferrer" });
  attachResize(host, onResize, lang);
}
module.exports = { copyOf, renderCard };
