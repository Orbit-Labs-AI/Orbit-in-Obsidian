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

function homePage(decision, pages, { moves = null, lifecycle = null, exists = () => false } = {}) {
  const named = linkedPath(decision?.values?.rationale), only = pages.length === 1 ? pages[0] : "";
  if (!named || samePath(only, named)) return only;
  const leftAt = p => quietly(() => moves?.history?.(p), []).find(m => samePath(m.from, named) && m.at >= beganAt(decision))?.at;
  const moved = pages.map(p => ({ p, at: leftAt(p) })).filter(m => Number.isFinite(m.at)).sort((a, b) => a.at - b.at)[0];
  if (moved) return moved.p;
  const now = quietly(() => moves?.resolve?.(named), named), here = pages.find(p => samePath(p, now));
  return here || (only && !exists(now) && !copyOutlived(only, named, lifecycle) ? only : "");
}

function namedPage(decision, { moves = null, lifecycle = null } = {}) {
  const named = linkedPath(decision?.values?.rationale);
  if (!named) return "";
  const p = quietly(() => moves?.resolve?.(named), named);
  return quietly(() => lifecycle?.history?.(p), []).some(e => e.event === "deleted" && e.at >= beganAt(decision)) ? "" : p;
}

module.exports = { linkedPath, startedAt, homePage, namedPage };
