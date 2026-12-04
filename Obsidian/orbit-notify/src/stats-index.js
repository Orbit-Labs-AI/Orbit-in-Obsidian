"use strict";
const { addDays, dayKey, dayRange, dayStart } = require("../../orbit-collab-core/stats");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { dayKeys, DAY_KEY } = require("./stats-records");
const { abortReason } = require("./stats-lock");

const STATS_GIT_WINDOW_MARGIN_MS = 86400000;
const STATS_EMPTY_DAY_KEY = "0:";
const STATS_INDEX_FROM_START = "0000-01-01";
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const KEY = /^\d+:(?:[0-9a-f]{40}|[0-9a-f]{64})?$/;
const countedPath = path => typeof path === "string" && /\.md$/i.test(path) && !inStore(path);
const countedCommit = commit => (commit?.paths || []).some(e => countedPath(e?.path) || countedPath(e?.oldPath));
const checkAbort = signal => { if (signal?.aborted) throw abortReason(signal); };

function restoreIndex(val) {
  if (!val || typeof val !== "object" || !SHA.test(String(val.head || "")) || !DAY_KEY.test(String(val.from || ""))) return null;
  if (val.history !== "" && !DAY_KEY.test(String(val.history || ""))) return null;
  const days = new Map();
  for (const [day, key] of Object.entries(val.keys && typeof val.keys === "object" ? val.keys : {})) {
    if (DAY_KEY.test(day) && typeof key === "string" && KEY.test(key) && key !== STATS_EMPTY_DAY_KEY) {
      days.set(day, { key, commits: Number(key.slice(0, key.indexOf(":"))), shas: null });
    }
  }
  return { head: val.head, from: val.from, history: val.history || "", days };
}

function createDayIndex({ restored = null, now = () => Date.now() } = {}) {
  const kept = restoreIndex(restored);
  let head = kept?.head || "", from = kept?.from || "", history = kept?.history || "", days = kept?.days || new Map(), revision = 0;
  const inflight = new Map();
  const source = { restored: Boolean(kept), walks: 0, appends: 0, fills: 0 };
  const reset = () => { head = from = history = ""; days = new Map(); revision++; };
  const covers = (target, first) => Boolean(head && head === target && from && first >= from);
  const once = (id, fn) => {
    if (!inflight.has(id)) inflight.set(id, fn().finally(() => inflight.delete(id)));
    return inflight.get(id);
  };
  const entry = day => (!head || !from || day < from ? null : (history && day < history ? { key: STATS_EMPTY_DAY_KEY, commits: 0, shas: [] } : days.get(day) || { key: STATS_EMPTY_DAY_KEY, commits: 0, shas: [] }));
  const setKeys = (list, keys) => {
    for (const day of list) {
      const found = keys.get(day);
      if (found) days.set(day, { key: found.key, commits: found.commits, shas: found.shas });
      else days.delete(day);
    }
  };
  const advance = (git, target) => once(`a\0${head}\0${target}`, async () => {
    const base = head;
    let commits = null;
    try { if (await git.isAncestor(base, target)) commits = await git.log(base, target); } catch { commits = null; }
    if (head !== base) return;
    if (!Array.isArray(commits)) { reset(); return; }
    const fresh = new Map();
    for (const c of [...commits].reverse()) {
      if (!SHA.test(String(c?.sha || "")) || !countedCommit(c) || !(c.at > 0)) continue;
      const day = dayKey(c.at);
      if (day >= from) (fresh.get(day) || fresh.set(day, []).get(day)).push(c.sha);
    }
    for (const [day, shas] of fresh) {
      if (history && day < history) history = day;
      const prev = days.get(day) || { key: STATS_EMPTY_DAY_KEY, commits: 0, shas: [] };
      const commitsCount = prev.commits + shas.length;
      days.set(day, { key: `${commitsCount}:${shas[0]}`, commits: commitsCount, shas: prev.shas ? [...shas, ...prev.shas] : null });
    }
    head = target; revision++; source.appends++;
  });
  const extend = (git, target, first) => {
    const startHead = head, startFrom = from, walkTo = head === target && from ? addDays(from, -1) : dayKey(now());
    return once(`e\0${startHead}\0${startFrom}\0${target}\0${first}\0${walkTo}`, async () => {
      if (walkTo < first) return;
      const entries = await git.dayIndex({ since: dayStart(first) - STATS_GIT_WINDOW_MARGIN_MS, until: dayStart(addDays(walkTo, 1)) + STATS_GIT_WINDOW_MARGIN_MS, head: target });
      const oldest = entries.length ? dayKey(entries.reduce((min, item) => Math.min(min, item.at), Infinity)) : walkTo;
      const startsInside = oldest > first && !(await git.commitBefore(target, dayStart(first)).catch(() => "unknown"));
      if (head !== startHead || from !== startFrom) return;
      if (!startHead || head !== target) days = new Map();
      setKeys(dayRange(first, walkTo), dayKeys(entries));
      head = target;
      if (startsInside) { history = oldest; from = STATS_INDEX_FROM_START; } else from = first;
      revision++; source.walks++;
    });
  };
  async function cover(git, target, first, { signal = null } = {}) {
    if (!SHA.test(String(target || ""))) throw new Error("Team activity needs a vault that is a Git repository with commits.");
    for (let attempt = 0; attempt < 3; attempt++) {
      checkAbort(signal);
      if (covers(target, first)) return;
      await (head && head !== target ? advance(git, target) : extend(git, target, first));
    }
    checkAbort(signal);
    if (!covers(target, first)) { reset(); await extend(git, target, first); checkAbort(signal); }
  }
  async function shasFor(git, target, wanted, { signal = null } = {}) {
    checkAbort(signal);
    if (head !== target) return;
    const missing = [...new Set(wanted)].filter(day => entry(day)?.shas === null).sort();
    if (!missing.length) return;
    const low = missing[0], high = missing.at(-1), startRev = revision;
    await once(`f\0${target}\0${low}\0${high}\0${startRev}`, async () => {
      const entries = await git.dayIndex({ since: dayStart(low) - STATS_GIT_WINDOW_MARGIN_MS, until: dayStart(addDays(high, 1)) + STATS_GIT_WINDOW_MARGIN_MS, head: target });
      if (head !== target || revision !== startRev) return;
      setKeys(missing, dayKeys(entries));
      revision++; source.fills++;
    });
    checkAbort(signal);
  }
  const snapshot = () => {
    if (!head || !from) return null;
    const keys = {};
    for (const [day, item] of [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (item.key !== STATS_EMPTY_DAY_KEY) keys[day] = item.key;
    return { head, from, history, keys };
  };
  return { cover, shasFor, entry, snapshot, reset, get head() { return head; }, get from() { return from; }, get history() { return history; }, get revision() { return revision; }, get source() { return { ...source }; } };
}
module.exports = { STATS_GIT_WINDOW_MARGIN_MS, createDayIndex };
