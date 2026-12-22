"use strict";

const linkedPath = r => { const m = /\[\[([^\]|#]+)/.exec(String(r || ""))?.[1]?.trim(); return m ? (/\.md$/i.test(m) ? m : `${m}.md`) : ""; };
const startedAt = rec => String(rec?.history?.[0]?.at || "");
const beganAt = rec => Date.parse(startedAt(rec)) || 0;
const samePath = (a, b) => String(a || "").normalize("NFC") === String(b || "").normalize("NFC");
const quietly = (read, fallback) => { try { return read() ?? fallback; } catch { return fallback; } };

function copyOutlived(p, named, lifecycle) {
  const gone = quietly(() => lifecycle?.status?.(named), null);
  if (gone?.state !== "deleted") return false;
  const born = quietly(() => lifecycle.history(p), []).find(e => e.event === "created");
  return Boolean(born) && born.commit !== gone.commit && born.at < gone.at;
}

function livePage(decision, { moves, exists } = {}) {
  const named = linkedPath(decision?.values?.rationale);
  if (!named) return "";
  const trail = quietly(() => moves?.trail?.(named, { since: beganAt(decision) }), [named]);
  for (const p of trail) {
    const live = quietly(() => moves?.resolve?.(p), "");
    if (live) return live;
    if (exists?.(p)) return p;
  }
  return "";
}

function homePage(decision, pages, routes = {}) {
  const { moves, lifecycle } = routes, named = linkedPath(decision?.values?.rationale), only = pages.length === 1 ? pages[0] : "";
  const live = livePage(decision, routes);
  if (!named || samePath(only, live || named)) return only;
  const leftAt = p => quietly(() => moves?.history?.(p), []).find(m => samePath(m.from, named) && m.at >= beganAt(decision))?.at;
  const moved = pages.map(p => ({ p, at: leftAt(p) })).filter(m => Number.isFinite(m.at)).sort((a, b) => a.at - b.at)[0];
  if (moved) return moved.p;
  const here = pages.find(p => samePath(p, live || named));
  return here || (only && !live && !copyOutlived(only, named, lifecycle) ? only : "");
}

function namedPage(decision, routes = {}) {
  const p = livePage(decision, routes) || linkedPath(decision?.values?.rationale);
  if (!p) return "";
  return quietly(() => routes.lifecycle?.history?.(p), []).some(e => e.event === "deleted" && e.at >= beganAt(decision)) ? "" : p;
}

module.exports = { linkedPath, startedAt, livePage, homePage, namedPage };
