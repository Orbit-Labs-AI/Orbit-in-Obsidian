"use strict";

const holds = new Map();
let current = null;
const call = (fn, fb) => { try { return fn(); } catch { return fb; } };

function useEdition(adapter) {
  if (!adapter || typeof adapter !== "object") return () => {};
  current = adapter;
  holds.set(adapter, (holds.get(adapter) || 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const n = (holds.get(adapter) || 1) - 1;
    if (n > 0) { holds.set(adapter, n); return; }
    holds.delete(adapter);
    if (current === adapter) current = holds.size ? [...holds.keys()].pop() : null;
  };
}

const edition = () => current;

const storeFoldersOf = (ad = current) => (Array.isArray(ad?.store) ? ad.store : [ad?.store]).filter(s => typeof s === "string" && s);
const archivedIn = (path, app, ad = current) => call(() => Boolean(ad?.archived?.(path, app)), false);
const hiddenIn = (path, ad = current) => call(() => Boolean(ad?.hidden?.(path)), false);

function excludedIn(path, ad = current) {
  if (typeof path !== "string" || !path) return false;
  if (typeof ad?.excluded === "function") return call(() => Boolean(ad.excluded(path)), true);
  return storeFoldersOf(ad).some(f => path === f || path.startsWith(`${f}/`));
}

module.exports = { archivedIn, call, edition, excludedIn, hiddenIn, storeFoldersOf, useEdition };
