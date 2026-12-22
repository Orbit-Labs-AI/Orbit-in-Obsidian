"use strict";

const { t } = require("../runtime/i18n");

const RECHECK_WIDTH = 3;

const incomplete = () => Object.assign(new Error(t("GitHub's answer was incomplete. Try again.")), { code: "incomplete" });
const moved = () => Object.assign(incomplete(), { moved: true });
const opaque = etag => etag.replace(/^W\//, "");

async function conditional(read, url, cached, { fresh = false, ...options } = {}) {
  const etag = fresh ? "" : cached?.etag || "";
  let ans = await read(url, { ...options, etag, fresh });
  if (ans.status === 304 && (!etag || (ans.etag && opaque(ans.etag) !== opaque(etag)))) {
    ans = await read(url, { ...options, etag: "", fresh: true });
    if (ans.status === 304) throw incomplete();
  }
  if (ans.status !== 304 && (ans.status !== 200 || ans.body == null)) throw incomplete();
  return ans;
}

function pageOf(url) {
  let raw;
  try { raw = new URL(url).searchParams.get("page"); } catch { throw incomplete(); }
  if (raw === null) return null;
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw incomplete();
  return Number(raw);
}

function follows(start, next, index) {
  const base = new URL(start);
  const number = pageOf(next);
  const target = new URL(next);
  if (target.origin !== base.origin || target.username || target.password || target.hash || (number !== null && number !== index + 1)) return false;
  if (target.pathname !== base.pathname) {
    const alias = target.pathname.replace(/\/repositories\/\d+\//, "/repositories/");
    if (alias === target.pathname || alias !== base.pathname.replace(/\/repos\/[^/]+\/[^/]+\//, "/repositories/")) return false;
  }
  return [...base.searchParams].every(([k, v]) => k === "page" || target.searchParams.get(k) === v);
}

async function readOnce(read, start, {
  maxPages, width = 1, limit = Infinity, truncate = false, previous = () => null,
  field, slim = r => r, key = r => r.id, include, onChunk, fresh = false, ...options
}) {
  const pages = [], seen = new Set();
  let next = start, last = 0, told = 0, changed = false, count = 0;

  const load = async (url, old, anew) => {
    const fullEnd = old && !old.links?.next && old.size === Number(new URL(url).searchParams.get("per_page"));
    const cached = !fullEnd && old?.links && Array.isArray(old.rows) ? old : null;
    const ans = await conditional(read, url, cached, { ...options, fresh: anew });
    if (ans.status === 304) return cached;
    const source = field ? ans.body[field] : ans.body;
    if (!Array.isArray(source) || ans.body.incomplete_results) throw incomplete();
    const rows = source.map(slim);
    if (rows.some(row => !row || key(row) == null)) throw incomplete();
    return {
      url, etag: ans.etag || "", links: ans.links || {}, size: source.length,
      rows: include ? rows.filter(include) : rows, total: ans.body.total_count ?? null,
    };
  };

  while (next && pages.length < maxPages && count < limit) {
    const n = pages.length + 1;
    const batch = Math.min(width, Math.max(1, Math.min(last, maxPages) - n + 1));
    const answers = await Promise.all(Array.from({ length: batch }, async (_, i) => {
      const target = new URL(next);
      if (i) target.searchParams.set("page", String(n + i));
      const url = i ? target.href : next;
      const old = previous(url);
      const page = await load(url, old, fresh);
      return { page, stored: page === old };
    }));
    for (const { page, stored } of answers) {
      if (!next) break;
      const index = pages.length + 1;
      next = page.links.next || "";
      if (!stored) changed = true;
      const end = page.links.last ? pageOf(page.links.last) : null;
      if (end !== null && page.size && (end < index || (next && end === index))) throw incomplete();
      last = end ?? last;
      if (!stored) told = end ?? told;
      if (next && (!page.size || !follows(start, next, index))) throw incomplete();
      if (!next && told > index) throw moved();
      for (const row of page.rows) {
        const id = key(row);
        if (seen.has(id)) throw moved();
        seen.add(id);
      }
      pages.push(page);
      const chunk = page.rows.slice(0, limit - count);
      count += chunk.length;
      if (chunk.length) onChunk?.(chunk, { page: index, done: index, total: Math.min(maxPages, Math.max(index, last, index + Number(!!next))) });
    }
  }
  const complete = !next && seen.size <= limit;
  if (!complete && !truncate) throw incomplete();

  const recheck = async i => {
    const page = pages[i], keys = new Set(page.rows.map(key));
    pages[i] = await load(page.url, page, false);
    const { rows, links } = pages[i];
    if (rows.length !== keys.size || !rows.every(row => keys.has(key(row))) || !links.next) throw moved();
  };
  for (let i = 0; changed && i < pages.length - 1; i += RECHECK_WIDTH) {
    await Promise.all(Array.from({ length: Math.min(RECHECK_WIDTH, pages.length - 1 - i) }, (_, j) => recheck(i + j)));
  }
  return { pages, complete, total: pages.at(-1)?.total ?? null, rows: pages.flatMap(p => p.rows).slice(0, limit) };
}

async function readPages(read, start, options) {
  try { return await readOnce(read, start, options); }
  catch (error) { if (!error?.moved) throw error; }
  return readOnce(read, start, options);
}

module.exports = { conditional, incomplete, readPages };
