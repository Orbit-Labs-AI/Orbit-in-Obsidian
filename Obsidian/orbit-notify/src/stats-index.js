"use strict";

const { addDays, dayKey, dayRange, dayStart } = require("../../orbit-collab-core/stats");
const { inStore } = require("../../orbit-collab-core/store-layout");
const { dayKeys, DAY_KEY } = require("./stats-records");
const { abortReason } = require("./stats-lock");

const STATS_GIT_WINDOW_MARGIN_MS = 86400000;
const STATS_INDEX_COVER_ATTEMPTS = 3;
const STATS_EMPTY_DAY_KEY = "0:";
const STATS_INDEX_FROM_START = "0000-01-01";
const COUNTED_PAGE = /\.md$/i;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const KEY = /^\d+:(?:[0-9a-f]{40}|[0-9a-f]{64})?$/;

const countedPath = path => typeof path === "string" && COUNTED_PAGE.test(path) && !inStore(path);
const countedCommit = commit => (commit?.paths || []).some(entry => countedPath(entry?.path) || countedPath(entry?.oldPath));

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortReason(signal);
}

function restoredIndex(value) {
  if (!value || typeof value !== "object" || !SHA.test(String(value.head || "")) || !DAY_KEY.test(String(value.from || ""))) return null;
  if (value.history !== "" && !DAY_KEY.test(String(value.history || ""))) return null;
  const days = new Map();
  for (const [day, key] of Object.entries(value.keys && typeof value.keys === "object" ? value.keys : {})) {
    if (!DAY_KEY.test(day) || typeof key !== "string" || !KEY.test(key) || key === STATS_EMPTY_DAY_KEY) continue;
    days.set(day, { key, commits: Number(key.slice(0, key.indexOf(":"))), shas: null });
  }
  return { head: value.head, from: value.from, history: value.history || "", days };
}

function createDayIndex({ restored = null, now = () => Date.now() } = {}) {
  const kept = restoredIndex(restored);
  let head = kept?.head || "", from = kept?.from || "", history = kept?.history || "";
  let days = kept?.days || new Map();
  let revision = 0;
  const advancing = new Map(), walking = new Map(), filling = new Map();
  const source = { restored: Boolean(kept), walks: 0, appends: 0, fills: 0 };

  const reset = () => { head = ""; from = ""; history = ""; days = new Map(); revision++; };
  const covers = (target, first) => Boolean(head) && head === target && Boolean(from) && first >= from;

  function entry(day) {
    if (!head || !from || day < from) return null;
    if (history && day < history) return { key: STATS_EMPTY_DAY_KEY, commits: 0, shas: [] };
    return days.get(day) || { key: STATS_EMPTY_DAY_KEY, commits: 0, shas: [] };
  }

  function apply(commits) {
    const fresh = new Map();
    for (const commit of [...(commits || [])].reverse()) {
      if (!SHA.test(String(commit?.sha || "")) || !countedCommit(commit) || !(commit.at > 0)) continue;
      const day = dayKey(commit.at);
      if (day < from) continue;
      if (!fresh.has(day)) fresh.set(day, []);
      fresh.get(day).push(commit.sha);
    }
    for (const [day, shas] of fresh) {
      if (history && day < history) history = day;
      const known = days.get(day) || { key: STATS_EMPTY_DAY_KEY, commits: 0, shas: [] };
      const commits = known.commits + shas.length;
      days.set(day, { key: `${commits}:${shas[0]}`, commits, shas: known.shas ? [...shas, ...known.shas] : null });
    }
  }

  function advance(git, target) {
    const base = head, id = `${base}\u0000${target}`;
    if (advancing.has(id)) return advancing.get(id);
    const job = (async () => {
      let commits = null;
      try {
        if (await git.isAncestor(base, target)) commits = await git.log(base, target);
      } catch {
        commits = null;
      }
      if (head !== base) return;
      if (!Array.isArray(commits)) { reset(); return; }
      apply(commits);
      head = target;
      revision++;
      source.appends++;
    })().finally(() => advancing.delete(id));
    advancing.set(id, job);
    return job;
  }

  function extend(git, target, first) {
    const startHead = head, startFrom = from;
    const walkTo = head === target && from ? addDays(from, -1) : dayKey(now());
    const id = `${startHead}\u0000${startFrom}\u0000${target}\u0000${first}\u0000${walkTo}`;
    if (walking.has(id)) return walking.get(id);
    const job = (async () => {
      if (walkTo < first) return;
      const entries = await git.dayIndex({ since: dayStart(first) - STATS_GIT_WINDOW_MARGIN_MS, until: dayStart(addDays(walkTo, 1)) + STATS_GIT_WINDOW_MARGIN_MS, head: target });
      const oldest = entries.length ? dayKey(entries.reduce((earliest, item) => Math.min(earliest, item.at), Infinity)) : walkTo;
      const startsInside = oldest > first && !(await git.commitBefore(target, dayStart(first)).catch(() => "unknown"));
      if (head !== startHead || from !== startFrom) return;
      const keys = dayKeys(entries);
      if (!startHead || head !== target) days = new Map();
      for (const day of dayRange(first, walkTo)) {
        const found = keys.get(day);
        if (found) days.set(day, { key: found.key, commits: found.commits, shas: found.shas });
        else days.delete(day);
      }
      head = target;
      if (startsInside) { history = oldest; from = STATS_INDEX_FROM_START; }
      else from = first;
      revision++;
      source.walks++;
    })().finally(() => walking.delete(id));
    walking.set(id, job);
    return job;
  }

  async function cover(git, target, first, { signal = null } = {}) {
    if (!SHA.test(String(target || ""))) throw new Error("Team activity needs a vault that is a Git repository with commits.");
    for (let attempt = 0; attempt < STATS_INDEX_COVER_ATTEMPTS; attempt++) {
      throwIfAborted(signal);
      if (covers(target, first)) return;
      if (head && head !== target) { await advance(git, target); continue; }
      await extend(git, target, first);
    }
    throwIfAborted(signal);
    if (covers(target, first)) return;
    reset();
    await extend(git, target, first);
    throwIfAborted(signal);
  }

  function fill(git, target, wanted) {
    const missing = [...new Set(wanted)].filter(day => entry(day)?.shas === null).sort();
    if (!missing.length) return Promise.resolve();
    const low = missing[0], high = missing.at(-1), startRevision = revision, id = `${target}\u0000${low}\u0000${high}\u0000${startRevision}`;
    if (filling.has(id)) return filling.get(id);
    const job = (async () => {
      const entries = await git.dayIndex({ since: dayStart(low) - STATS_GIT_WINDOW_MARGIN_MS, until: dayStart(addDays(high, 1)) + STATS_GIT_WINDOW_MARGIN_MS, head: target });
      if (head !== target || revision !== startRevision) return;
      const keys = dayKeys(entries);
      for (const day of missing) {
        const found = keys.get(day);
        if (found) days.set(day, { key: found.key, commits: found.commits, shas: found.shas });
        else days.delete(day);
      }
      revision++;
      source.fills++;
    })().finally(() => filling.delete(id));
    filling.set(id, job);
    return job;
  }

  async function shasFor(git, target, wanted, { signal = null } = {}) {
    throwIfAborted(signal);
    if (head !== target) return;
    await fill(git, target, wanted);
    throwIfAborted(signal);
  }

  function snapshot() {
    if (!head || !from) return null;
    const keys = {};
    for (const [day, item] of [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (item.key !== STATS_EMPTY_DAY_KEY) keys[day] = item.key;
    return { head, from, history, keys };
  }

  return {
    cover,
    shasFor,
    entry,
    snapshot,
    reset,
    get head() { return head; },
    get from() { return from; },
    get history() { return history; },
    get revision() { return revision; },
    get source() { return { ...source }; },
  };
}

module.exports = {
  STATS_GIT_WINDOW_MARGIN_MS,
  STATS_EMPTY_DAY_KEY,
  STATS_INDEX_FROM_START,
  createDayIndex,
  countedCommit,
};
