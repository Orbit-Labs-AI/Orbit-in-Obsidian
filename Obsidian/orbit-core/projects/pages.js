"use strict";

const { t } = require("../runtime/i18n");
const { sameValue } = require("./entities");

const incomplete = () => Object.assign(new Error(t("GitHub did not return a consistent list; saved results are unchanged.")), { code: "incomplete" });

async function conditional(read, url, cached, { fresh = false, ...options } = {}) {
  const etag = fresh ? "" : cached?.etag || "";
  let ans = await read(url, { ...options, etag, fresh });
  if (ans.status === 304 && (!etag || (ans.etag && ans.etag !== etag))) {
    ans = await read(url, { ...options, etag: "", fresh: true });
    if (ans.status === 304) throw incomplete();
  }
  if (ans.status !== 304 && (ans.status !== 200 || ans.body == null)) throw incomplete();
  return ans;
}

function pageOf(url) {
  let raw;
  try { raw = new URL(url).searchParams.get("page") ?? "1"; } catch { throw incomplete(); }
  if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw incomplete();
  return Number(raw);
}

function follows(start, next, index) {
  const base = new URL(start);
  let target;
  try { target = new URL(next); } catch { return false; }
  if (target.origin !== base.origin || target.username || target.password || target.hash || pageOf(next) !== index + 1) return false;
  if (target.pathname !== base.pathname) {
    const alias = target.pathname.replace(/\/repositories\/\d+\//, "/repositories/");
    if (alias === target.pathname || alias !== base.pathname.replace(/\/repos\/[^/]+\/[^/]+\//, "/repositories/")) return false;
  }
  return [...base.searchParams].every(([k, v]) => k === "page" || target.searchParams.get(k) === v);
}

async function readPages(read, start, {
  maxPages, width = 1, limit = Infinity, truncate = false, previous = () => null,
  field, slim = r => r, key = r => r.id, include, onChunk, ...options
}) {
  const pages = [], seen = new Set();
  let next = start, last = 0, total = null, changed = false, count = 0;
  const fetch = async (url, old) => {
    const fullEnd = old && !old.links?.next && old.size === Number(new URL(url).searchParams.get("per_page"));
    const cached = !fullEnd && old?.links && Array.isArray(old.rows) ? old : null;
    const ans = await conditional(read, url, cached, options);
    if (ans.status === 304) return cached;
    const source = field ? ans.body[field] : ans.body;
    if (!Array.isArray(source) || ans.body.incomplete_results) throw incomplete();
    const rows = source.map(slim);
    if (rows.some(row => !row)) throw incomplete();
    const reported = ans.body.total_count;
    if (reported != null && (!Number.isInteger(reported) || reported < 0)) throw incomplete();
    return {
      url, etag: ans.etag || "", links: ans.links || {}, size: source.length,
      rows: include ? rows.filter(include) : rows, total: reported ?? null,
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
      const page = await fetch(url, old);
      if (page !== old) changed = true;
      return page;
    }));
    for (const page of answers) {
      const index = pages.length + 1;
      if (page.url !== next || pageOf(next) !== index) throw incomplete();
      if (page.total != null) {
        if (total != null && total !== page.total) throw incomplete();
        total = page.total;
      }
      next = page.links.next || "";
      if (page.links.last) {
        last = pageOf(page.links.last);
        if (last < index || (next && last === index)) throw incomplete();
      }
      if (next && (!page.size || !follows(start, next, index))) throw incomplete();
      if (!next && last > index) throw incomplete();
      for (const row of page.rows) {
        const id = key(row);
        if (id == null || seen.has(id)) throw incomplete();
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
  if (total != null && (seen.size > total || (count < Math.min(total, limit)))) throw incomplete();

  if (changed) {
    for (let i = 0; i < pages.length - 1; i += width) {
      await Promise.all(pages.slice(i, Math.min(i + width, pages.length - 1)).map(async page => {
        const check = await fetch(page.url, page);
        if (check !== page && (!sameValue(check.rows, page.rows) || check.links.next !== page.links.next || check.total !== page.total)) throw incomplete();
      }));
    }
  }
  options.signal?.throwIfAborted?.();
  return { pages, complete, rows: pages.flatMap(p => p.rows).slice(0, limit) };
}

module.exports = { conditional, incomplete, readPages };
