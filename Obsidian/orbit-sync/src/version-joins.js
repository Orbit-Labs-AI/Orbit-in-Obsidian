"use strict";

const { isDeepStrictEqual } = require("node:util");
const { catBatch, lf } = require("./git");
const { mergeFile } = require("./merge");
const { formatJson } = require("../../orbit-core/storage/json-layout");

const VERSIONS_MAX = 40, SETTING_DEPTH = 2;
const parsed = text => JSON.parse(lf(text));
const shasOf = commits => commits.map(c => c.sha);

async function textsAt(git, p, revs) {
  const specs = revs.map(rev => `${rev}:${p}`), blobs = await catBatch(git, specs);
  return specs.map(spec => blobs.get(spec) || null);
}

async function onlyBase(git, p, taken, next) {
  if (!/\.json$/i.test(p)) return "";
  const bases = (await git.trimmed(["merge-base", "--all", next, ...taken], { ok: [0, 1] })).split("\n");
  return bases.length === 1 ? bases[0] : "";
}

async function onlyJoins(git, p, { sha, parents }) {
  const base = parents.length === 2 && await onlyBase(git, p, [parents[0]], parents[1]);
  if (!base) return false;
  const [start, ours, theirs, made] = await textsAt(git, p, [base, ...parents, sha]);
  if (!ours || !theirs || !made) return false;
  try {
    const { content, conflicts } = mergeFile({ path: p, base: start, ours, theirs });
    return !conflicts.length && isDeepStrictEqual(parsed(content), parsed(made));
  } catch { return false; }
}

function leavesOut({ order, parents }, blobAt, merges, versions) {
  const marks = new Map(versions.map((sha, n) => [sha, 1n << BigInt(n)])), seen = new Map();
  for (const sha of order) seen.set(sha, (parents.get(sha) || []).reduce((all, from) => all | (seen.get(from) || 0n), marks.get(sha) || 0n));
  return merges.filter(c => {
    const from = parents.get(c.sha) || [], reached = isKept => from.reduce((all, sha, n) => (isKept === (blobAt(c.parents[n]) === blobAt(c.sha)) ? all | seen.get(sha) : all), 0n);
    return from.length === c.parents.length && (reached(false) & ~reached(true)) !== 0n;
  });
}

function keepSetting(value, mine, [key, ...rest]) {
  if (key === undefined) return mine;
  if (!Object.hasOwn(mine, key)) { delete value[key]; return value; }
  value[key] = rest.length && value[key] && typeof value[key] === "object" ? keepSetting(value[key], mine[key], rest) : mine[key];
  return value;
}

function joinTexts(p, base, ours, theirs, fixed) {
  try {
    const { content, conflicts } = mergeFile({ path: p, base, ours, theirs }), mine = parsed(ours);
    if (conflicts.some(c => !Array.isArray(c.pointer))) return null;
    const apart = conflicts.map(c => c.pointer.slice(0, SETTING_DEPTH).filter(key => typeof key === "string"));
    let value = parsed(content);
    for (const setting of [...apart, ...fixed.map(key => [key])]) value = keepSetting(value, mine, setting);
    const text = isDeepStrictEqual(value, mine) ? ours : isDeepStrictEqual(value, parsed(content)) ? content : Buffer.from(formatJson(value, lf(ours)), "utf8");
    return { text, apart: apart.filter(([key]) => !fixed.includes(key)).map(setting => setting.at(-1) ?? "") };
  } catch { return null; }
}

async function treeWith(git, p, text) {
  let entry = `100644 blob ${await git.trimmed(["hash-object", "-w", "--stdin"], { input: text })}`, tree = "";
  for (const name of p.split("/").reverse()) {
    tree = await git.trimmed(["mktree", "-z"], { input: `${entry}\t${name}\0` });
    entry = `040000 tree ${tree}`;
  }
  return tree;
}

async function besideEachOther(git, versions) {
  const newest = versions.slice(0, VERSIONS_MAX);
  if (newest.length < 2) return newest;
  const tops = await git.text(["merge-base", "--independent", ...shasOf(newest)], { ok: [0] });
  return newest.filter(c => tops.includes(c.sha));
}

async function holds(git, p, rev, text) {
  try { return isDeepStrictEqual(parsed((await textsAt(git, p, [rev]))[0]), parsed(text)); } catch { return false; }
}

async function versionInUse(git, p, versions, { joins, isPreferred, fixed = [] }) {
  let tops = await besideEachOther(git, versions);
  if (tops.length > 1 && tops.some(c => joins.has(c))) tops = await besideEachOther(git, versions.filter(c => !joins.has(c)));
  const first = tops.find(isPreferred) || tops[0], taken = [first], apart = new Set();
  let text = tops.length > 1 && (await textsAt(git, p, [first.sha]))[0];
  for (const next of tops.filter(c => c !== first)) {
    const [theirs] = await textsAt(git, p, [next.sha]);
    if (theirs && text ? theirs.equals(text) : theirs === text) continue;
    const base = theirs && text && await onlyBase(git, p, shasOf(taken), next.sha);
    const joined = base ? joinTexts(p, (await textsAt(git, p, [base]))[0], text, theirs, fixed) : null;
    if (joined) { text = joined.text; taken.push(next); }
    for (const setting of joined ? joined.apart : [""]) apart.add(setting);
  }
  const told = apart.size ? { apart: [...apart].filter(Boolean) } : {};
  for (const c of taken) if (taken.length < 2 || await holds(git, p, c.sha, text)) return { sha: c.sha, login: c.login, ...told };
  return { sha: await treeWith(git, p, text), login: first.login, from: first.sha, text, ...told };
}

module.exports = { onlyJoins, leavesOut, versionInUse, holds };
