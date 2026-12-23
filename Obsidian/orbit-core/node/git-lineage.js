"use strict";

const COMMIT_HDR = /^C([0-9a-f]{40}|[0-9a-f]{64})$/;
const RAW = /^:\d{6} \d{6} ([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) ([ACDMRT])\d*$/;
const LOG = Object.freeze(["-z", "--topo-order", "--parents", "-m", "--raw", "--no-abbrev", "--no-renames", "--format=%x00C%H%x00%at %P"]), COPIED = "-C75%", NAMES_MAX = 24, FIXED_MAX = 1024;

function applyRaw(cur, raw) {
  const m = cur && RAW.exec(raw.split("\t")[0]);
  if (!m) return;
  const gone = m[3] === "D" || /^0+$/.test(m[2]);
  if (gone && cur.blob) return;
  cur.deleted = gone;
  cur.present = !gone;
  cur.blob = gone ? null : m[2];
  if (m[3] !== "A") cur.isNew = false;
}

function parseFileLog(text) {
  const out = new Map(), tokens = String(text || "").split("\0");
  let cur = null;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i], hdr = COMMIT_HDR.exec(tok);
    if (hdr && i + 1 < tokens.length) {
      const [first, ...rest] = tokens[++i].split("\n"), [at, ...parents] = first.trim().split(" ");
      cur = out.get(hdr[1]) || { sha: hdr[1], at: Number(at) * 1000, parents, blob: null, deleted: false, isNew: true };
      out.set(cur.sha, cur);
      for (const line of rest) if (line) applyRaw(cur, line);
    } else if (cur && tok) {
      for (const line of tok.split("\n")) if (line) applyRaw(cur, line);
    }
  }
  return [...out.values()].reverse();
}

function parentsFirst(items, roots = items.values()) {
  const order = [], seen = new Set();
  for (const root of roots) {
    if (seen.has(root.sha)) continue;
    const stack = [root];
    seen.add(root.sha);
    while (stack.length) {
      const item = stack[stack.length - 1], next = item.parents.map(sha => items.get(sha)).find(x => x && !seen.has(x.sha));
      if (next) { seen.add(next.sha); stack.push(next); }
      else order.push(stack.pop());
    }
  }
  return order;
}

function standing(list) {
  const stands = new Set();
  for (const item of list) if (item.present || (!item.deleted && item.parents.some(sha => stands.has(sha)))) stands.add(item.sha);
  return stands;
}

function createGitLineage(git) {
  const fixed = new Map();
  const once = (key, read) => {
    const hit = fixed.get(key) || read();
    fixed.delete(key); fixed.set(key, hit);
    while (fixed.size > FIXED_MAX) fixed.delete(fixed.keys().next().value);
    hit.catch(() => { if (fixed.get(key) === hit) fixed.delete(key); });
    return hit;
  };

  const log = async (options, rev, spec = []) => {
    const { stdout } = await git.run(["log", ...options, rev, "--", ...spec], { maxBuffer: 64 * 1024 * 1024 });
    return Buffer.isBuffer(stdout) ? stdout.toString("utf8") : String(stdout || "");
  };
  const readLog = async (name, rev) => {
    const spec = [`:(literal)${name}`], list = parseFileLog(await log(LOG, rev, spec));
    if (typeof git.diff === "function" && list.some(x => x.blob && !x.isNew)) {
      const merges = await log(["--merges", "-m", "--no-renames", "--diff-filter=A", "--format=%H %P"], rev, spec);
      const parents = new Map(merges.trim().split("\n").map(line => { const [sha, ...ids] = line.split(" "); return [sha, ids]; }));
      for (const item of list) if (parents.has(item.sha)) item.originalParents = parents.get(item.sha);
    }
    return list;
  };

  const copyAt = async (parent, sha, name) => {
    const { stdout } = await git.run(["diff", "--raw", "--no-abbrev", "-z", COPIED, "--no-ext-diff", "--no-textconv", "--no-color", parent, sha, "--"], { maxBuffer: 64 * 1024 * 1024 }), tokens = String(stdout || "").split("\0");
    for (let i = 0; i < tokens.length; i++) {
      const [, , newBlob, status] = RAW.exec(tokens[i]) || [];
      if (status === "C" && tokens[i + 2] === name) return { oldPath: tokens[i + 1], path: name, newBlob };
    }
    return null;
  };
  const renamesAt = ({ sha, originalParents }, side, name) => once([sha, side, name].join("\0"), async () => {
    if (typeof git.diff !== "function") return [];
    const entries = [], parents = originalParents || (await log(["-1", "--format=%P"], sha)).trim().split(/\s+/).filter(Boolean);
    for (const parent of parents) {
      const found = (await git.diff(parent, sha)).find(e => e[side] === name && e.oldPath && e.path && e.oldPath !== e.path && e.newBlob) || (side === "path" && parents.length === 1 ? await copyAt(parent, sha, name) : null);
      if (found) entries.push({ oldPath: found.oldPath, path: found.path, newBlob: found.newBlob, parent });
    }
    return entries;
  });

  const begins = async (name, item) => (
    item.isNew && item.present && (item.originalParents || item.parents).length < 2 && (await renamesAt(item, "path", name)).length > 0
  );
  const segment = async (name, list) => {
    const stands = standing(list), inner = new Set(list.flatMap(x => x.parents)), own = new Set(list.map(x => x.sha).filter(sha => !inner.has(sha)));
    let first = list.length - 1;
    for (; first > 0; first--) {
      const item = list[first];
      if (!own.has(item.sha)) continue;
      if (await begins(name, item)) break;
      const stood = stands.has(item.sha) ? item.parents.filter(sha => stands.has(sha)) : [];
      for (const sha of stood.length ? stood : item.parents) own.add(sha);
    }
    const since = list.slice(Math.max(first, 0));
    for (const item of since) if (!own.has(item.sha) && item.parents.some(sha => own.has(sha)) && !await begins(name, item)) own.add(item.sha);
    return since.filter(x => own.has(x.sha));
  };

  const walk = async (path, head, read) => {
    const items = new Map(), work = [{ name: path, rev: head, heir: null }];
    for (let n = 0; n < work.length && n < NAMES_MAX; n++) {
      const { name, rev, heir } = work[n], list = await segment(name, await read(name, rev, heir)), own = new Map();
      if (heir) { const inner = new Set(list.flatMap(x => x.parents)); heir.parents = [...heir.parents, ...list.map(x => x.sha).filter(sha => !inner.has(sha))]; }
      const stands = standing(list);
      for (const found of list) {
        if (!found.deleted && !stands.has(found.sha)) continue;
        const item = items.get(found.sha);
        if (item) item.parents = [...new Set([...item.parents, ...found.parents])];
        else { own.set(found.sha, { ...found }); items.set(found.sha, own.get(found.sha)); }
      }
      for (const item of own.values()) {
        const parents = item.parents.filter(sha => own.has(sha)), stood = parents.filter(sha => stands.has(sha));
        if (item.deleted) {
          const [away] = stood.length === parents.length ? await renamesAt(item, "oldPath", name) : [];
          if (away) { item.blob = away.newBlob; item.move = { oldPath: name, path: away.path }; }
          if (away || stood.length < parents.length) item.deleted = false;
        } else if (item.present && (item.originalParents || (item.isNew && !stood.length))) {
          for (const origin of await renamesAt(item, "path", name)) {
            item.move = { oldPath: origin.oldPath, path: name };
            work.push({ name: origin.oldPath, rev: origin.parent, heir: item });
          }
        }
      }
    }
    return items;
  };

  const lineage = async (path, head) => parentsFirst(await walk(path, head, (name, rev, heir) => (
    heir ? once(rev + "\0" + name, () => readLog(name, rev)) : readLog(name, rev)
  )));

  const noteLog = async (path, head, limit) => {
    const { FMT_BASE, parseLog } = require("./git-log-parse");
    let bytes = 0;
    const read = async (name, rev) => {
      for (let count = limit; ; count *= 2) {
        const text = await log(["-m", "--date-order", "--no-renames", "--name-status", "-z", "--no-color", "--no-show-signature",
          `-n${count}`, `${FMT_BASE}%x00%P%x00%B`], rev, [`:(literal)${name}`]);
        const items = new Map();
        let plain = 0;
        for (const commit of parseLog(text, true)) {
          const { sha, parents } = commit, entry = commit.paths.find(p => p.path === name);
          if (!entry) continue;
          let item = items.get(sha);
          if (!item) {
            item = { sha, parents, commit, isNew: entry.status === "A", deleted: entry.status === "D", present: entry.status !== "D" };
            items.set(sha, item);
            if (parents.length < 2) plain++;
          }
          if (entry.status === "A" || entry.status === "D") item.originalParents = parents;
        }
        if (items.size < count || plain >= limit) {
          bytes += Buffer.byteLength(text);
          return [...items.values()].reverse();
        }
      }
    };
    const items = await walk(path, head, read);
    const order = parentsFirst(items, [...items.values()].sort((a, b) => a.commit.at - b.commit.at));
    const commits = order.filter(item => item.commit.parents.length < 2).slice(-limit).map(({ commit, move }) => {
      if (move) commit.paths = [{ status: "R", ...move }];
      return commit;
    });
    return [commits, bytes];
  };

  return { lineage, log, noteLog };
}

module.exports = { createGitLineage, parseFileLog };
