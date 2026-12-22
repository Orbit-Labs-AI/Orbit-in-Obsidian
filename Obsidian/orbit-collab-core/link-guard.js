"use strict";

const { Notice, parseYaml, stringifyYaml, getFrontMatterInfo } = require("obsidian");
const { t } = require("../orbit-core/runtime/i18n");

const NOTICE_MS = 12000, NAMED_PAGES = 5, LOGGED_PAGES = 20;
const has = (o, k) => o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);
const valueAt = (data, keys) => keys.reduce((value, key) => (has(value, key) ? value[key] : undefined), data);
const listed = pages => ({ count: pages.length, paths: `${pages.slice(0, NAMED_PAGES).join(", ")}${pages.length > NAMED_PAGES ? ", …" : ""}` });

function placeOf(text, { original, position }) {
  const start = position?.start?.offset, end = position?.end?.offset;
  if (typeof original !== "string" || !original || end - start !== original.length) return null;
  return text.startsWith(original, start) ? { start, end } : null;
}

function withLinks(text, edits) {
  const outer = [];
  for (const edit of [...edits].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const around = outer.at(-1);
    if (!around || edit.start >= around.end) outer.push({ ...edit });
    else around.change = around.change.replace(edit.original, () => edit.change);
  }
  let next = "", at = 0;
  for (const { start, end, change } of outer) { next += text.slice(at, start) + change; at = end; }
  return next + text.slice(at);
}

function withProperties(text, updates, skip) {
  const info = getFrontMatterInfo(text);
  let data = null;
  try { data = info.exists ? parseYaml(info.frontmatter) : null; } catch {}
  let changed = false;
  for (const { reference, change } of updates) {
    const keys = String(reference.key).split(".");
    if (valueAt(data, keys) !== reference.original) { skip(reference); continue; }
    valueAt(data, keys.slice(0, -1))[keys.at(-1)] = change;
    changed = true;
  }
  if (!changed) return text;
  const { lineEnd } = require("../orbit-core/collab/properties");
  return text.slice(0, info.from) + stringifyYaml(data).replace(/\n/g, lineEnd(text)) + text.slice(info.to);
}

function rewritten(raw, updates, skip) {
  const text = require("../orbit-core/storage/note-text").bare(raw), edits = [], properties = [];
  for (const { reference, change } of updates) {
    if (has(reference, "position")) {
      const place = placeOf(text, reference);
      if (place) edits.push({ ...place, original: reference.original, change });
      else skip(reference);
    } else if (has(reference, "key")) properties.push({ reference, change });
  }
  const next = withLinks(text, edits);
  return raw.slice(0, raw.length - text.length) + (properties.length ? withProperties(next, properties, skip) : next);
}

const rewrittenNote = (raw, updates, skip) => { const text = rewritten(raw, updates, skip); return { raw: text, text }; };

const rewrittenCanvas = cardOf => (raw, updates, skip) => {
  const canvas = JSON.parse(raw), cards = new Map((canvas?.nodes || []).filter(node => node?.type === "text" && typeof node.text === "string").map(node => [node.id, node]));
  const ofCard = new Map();
  for (const update of updates.filter(({ reference }) => has(reference, "position") || has(reference, "key"))) {
    const card = cards.get(cardOf?.get?.(update.reference));
    if (card) ofCard.set(card, [...(ofCard.get(card) || []), update]);
    else skip(update.reference);
  }
  let changed = false;
  for (const [card, list] of ofCard) {
    const text = rewritten(card.text, list, skip);
    changed ||= text !== card.text;
    card.text = text;
  }
  return { raw: changed ? require("../orbit-core/storage/json-layout").formatJson(canvas, raw) : raw, text: [...cards.values()].map(card => card.text).join("\n") };
};

async function updateLinks({ vault, metadataCache }, updates, logger) {
  const failed = [], skipped = [], stale = [];
  let links = 0;
  for (const path of updates.keys()) {
    const file = vault.getAbstractFileByPath(path), list = [...(updates.get(path) || [])];
    if (!file || file.children) continue;
    const updater = has(metadataCache.linkUpdaters, file.extension) ? metadataCache.linkUpdaters[file.extension] : null;
    const rewrite = !updater ? rewrittenNote : file.extension === "canvas" ? rewrittenCanvas(updater.canvas?.index?.refNodeIds) : null;
    let missed = [], text = "";
    try {
      if (rewrite) await vault.process(file, raw => {
        missed = [];
        const next = rewrite(raw, list, reference => { missed.push(reference); });
        text = next.text;
        return next.raw;
      });
      else await updater.applyUpdates(file, list);
    } catch (error) {
      if (error?.code !== "ENOENT") failed.push({ path, error });
      continue;
    }
    if (!missed.length) continue;
    links += missed.length;
    skipped.push(path);
    if (missed.some(reference => text.includes(reference.original))) stale.push(path);
  }
  if (skipped.length) logger?.warn?.("links.update-skipped", { links, pages: skipped.slice(0, LOGGED_PAGES) });
  if (stale.length) new Notice(t("{count} note(s) changed while a file was being renamed, so their links to it still point to the old place: {paths}", listed(stale)), NOTICE_MS);
  if (!failed.length) return;
  const paths = failed.map(entry => entry.path), [{ error: cause }] = failed;
  logger?.warn?.("links.update-failed", { error: cause?.code || cause?.name || "Error", pages: paths.slice(0, LOGGED_PAGES) });
  throw Object.assign(
    new Error(t("The file is in its new place, but the links to it in {count} note(s) could not be updated: {paths}", listed(paths)), { cause }),
    { code: "LINKS_NOT_UPDATED", paths },
  );
}

function installLinkGuard(app, { logger = null } = {}) {
  const cache = app?.metadataCache, original = cache?.updateInternalLinks;
  if (typeof original !== "function") {
    logger?.warn?.("links.guard-unavailable", {});
    return () => {};
  }
  const own = has(cache, "updateInternalLinks");
  let on = true;
  const guard = function (updates, ...rest) {
    if (on && typeof updates?.keys === "function" && typeof updates.get === "function") return updateLinks(app, updates, logger);
    return original.call(this, updates, ...rest);
  };
  cache.updateInternalLinks = guard;
  return () => {
    on = false;
    if (cache.updateInternalLinks !== guard) return;
    if (own) cache.updateInternalLinks = original;
    else delete cache.updateInternalLinks;
  };
}

module.exports = { installLinkGuard };
