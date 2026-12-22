"use strict";
const { addDays, dayKey, dayRange, dayStart } = require("../../orbit-core/stats/stats");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { dayKeys, DAY_KEY, mapGet } = require("./stats-records");
const { abortReason } = require("./stats-lock");

const STATS_GIT_WINDOW_MARGIN_MS = 86400000;
const EMPTY_KEY = "0:", FROM_START = "0000-01-01";
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const KEY = /^\d+:(?:[0-9a-f]{40}|[0-9a-f]{64})?$/;
const countedPath = p => typeof p === "string" && /\.md$/i.test(p) && !inStore(p);
const countedCommit = c => (c?.paths || []).some(e => countedPath(e?.path) || countedPath(e?.oldPath));
const checkAbort = signal => { if (signal?.aborted) throw abortReason(signal); };
const dayWindow = (low, high, head) => ({
  since: dayStart(low) - STATS_GIT_WINDOW_MARGIN_MS,
  until: dayStart(addDays(high, 1)) + STATS_GIT_WINDOW_MARGIN_MS,
  head,
});

function restoreIndex(val) {
  if (!val || typeof val !== "object" || !SHA.test(String(val.head || "")) || !DAY_KEY.test(String(val.from || ""))) return null;
  if (val.history !== "" && !DAY_KEY.test(String(val.history || ""))) return null;
  const days = new Map();
  for (const [day, key] of Object.entries(val.keys && typeof val.keys === "object" ? val.keys : {})) {
    if (DAY_KEY.test(day) && typeof key === "string" && KEY.test(key) && key !== EMPTY_KEY) {
      days.set(day, { key, commits: Number(key.slice(0, key.indexOf(":"))), shas: null });
    }
  }
  return { head: val.head, from: val.from, history: val.history || "", days };
}

function createDayIndex({ restored = null, now = () => Date.now() } = {}) {
  const kept = restoreIndex(restored);
  let head = kept?.head || "", from = kept?.from || "", history = kept?.history || "";
  let days = kept?.days || new Map(), revision = 0;
  const inflight = new Map(), source = { restored: Boolean(kept), walks: 0, appends: 0, fills: 0 };
  const reset = () => { head = from = history = ""; days = new Map(); revision++; };
  const covers = (target, first) => Boolean(head && head === target && from && first >= from);
  const once = (id, fn) => mapGet(inflight, id, () => fn().finally(() => inflight.delete(id)));
  const empty = () => ({ key: EMPTY_KEY, commits: 0, shas: [] });
  const entry = day => (!head || !from || day < from ? null : (history && day < history ? empty() : days.get(day) || empty()));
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
      if (day >= from) mapGet(fresh, day, () => []).push(c.sha);
    }
    for (const [day, shas] of fresh) {
      if (history && day < history) history = day;
      const prev = days.get(day) || empty(), commitsCount = prev.commits + shas.length;
      days.set(day, { key: `${commitsCount}:${shas[0]}`, commits: commitsCount, shas: prev.shas ? [...shas, ...prev.shas] : null });
    }
    head = target;
    revision++;
    source.appends++;
  });
  const extend = (git, target, first) => {
    const startHead = head, startFrom = from;
    const firstWalk = head !== target || !from, walkTo = firstWalk ? dayKey(now()) : addDays(from, -1);
    return once(`e\0${startHead}\0${startFrom}\0${target}\0${first}\0${walkTo}`, async () => {
      if (walkTo < first) return;
      const entries = await git.dayIndex(dayWindow(first, walkTo, target));
      const oldest = entries.length ? dayKey(entries.reduce((m, i) => Math.min(m, i.at), Infinity)) : walkTo;
      const startsInside = oldest > first && !(await git.commitBefore(target, dayStart(first)).catch(() => "unknown"));
      if (head !== startHead || from !== startFrom) return;
      const keys = dayKeys(entries);
      if (firstWalk) days = new Map([...keys].filter(([day]) => day >= first));
      else setKeys(dayRange(first, walkTo), keys);
      head = target;
      if (startsInside) { history = oldest; from = FROM_START; } else from = first;
      revision++;
      source.walks++;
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
    const list = [...new Set(wanted)].sort();
    for (let attempt = 0; attempt < 3; attempt++) {
      checkAbort(signal);
      if (list.length && !entry(list[0])) await cover(git, head || target, list[0], { signal });
      const missing = list.filter(day => entry(day)?.shas === null);
      if (!missing.length) break;
      const low = missing[0], high = missing.at(-1), startRev = revision, base = head;
      await once(`f\0${base}\0${low}\0${high}\0${startRev}`, async () => {
        const entries = await git.dayIndex(dayWindow(low, high, base));
        if (head !== base || revision !== startRev) return;
        setKeys(missing, dayKeys(entries));
        revision++;
        source.fills++;
      });
    }
    checkAbort(signal);
    const entries = new Map();
    for (const day of list) {
      const item = entry(day);
      if (!Array.isArray(item?.shas)) return null;
      entries.set(day, item);
    }
    return { head, history, entries };
  }
  const snapshot = () => {
    if (!head || !from) return null;
    const keys = {};
    for (const [day, item] of [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (item.key !== EMPTY_KEY) keys[day] = item.key;
    return { head, from, history, keys };
  };
  return {
    cover, shasFor, entry, snapshot, reset,
    get head() { return head; }, get from() { return from; }, get history() { return history; },
    get revision() { return revision; }, get source() { return { ...source }; },
  };
}
module.exports = { STATS_GIT_WINDOW_MARGIN_MS, createDayIndex };
