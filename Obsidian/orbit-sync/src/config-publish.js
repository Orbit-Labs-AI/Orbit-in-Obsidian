"use strict";

const { PLUGIN_BUILD, classify } = require("./config-policy");
const { assetMismatch, manifestFactsOf, sha256 } = require("./trust");
const { OID_RE, catCheck } = require("./git");

function changedBuilds(res, configDir, enabled) {
  const groups = new Map();
  for (const p of res.stage) {
    const part = classify(p, configDir);
    if (part?.kind !== "build" || !enabled.has(part.id)) continue;
    const id = part.id;
    if (!groups.has(id)) groups.set(id, { id, dir: `${configDir}/plugins/${id}`, paths: [], partial: false });
    groups.get(id).paths.push(p);
  }
  for (const p of res.held) {
    const part = classify(p, configDir);
    if (part?.kind === "build" && groups.has(part.id)) groups.get(part.id).partial = true;
  }
  return [...groups.values()];
}

async function previousBuild(git, head, blobs) {
  if (![...blobs.values()].every(Boolean)) return false;
  const paths = [...blobs.keys()];
  const commits = (await git.text(["rev-list", head, "--", ...paths], { ok: [0] })).split("\n").filter(s => OID_RE.test(s));
  for (let i = 0; i < commits.length; i += 128) {
    const batch = commits.slice(i, i + 128);
    const oids = await catCheck(git, batch.flatMap(s => paths.map(p => `${s}:${p}`)), "%(objectname)");
    if (batch.some((_, n) => paths.every((p, j) => oids[n * paths.length + j] === blobs.get(p)))) return true;
  }
  return false;
}

async function checkBuild(group, manifests, source) {
  const { id, dir, paths } = group, blobs = new Map();
  if (group.partial) return { hold: true };
  let matches = true;
  for (const asset of PLUGIN_BUILD) {
    const p = `${dir}/${asset}`, rule = manifestFactsOf(manifests, { id, asset });
    let hash;
    if (paths.includes(p)) {
      const data = await source.read(p, blobs);
      hash = data ? sha256(data) : "";
    } else if (rule.listed) hash = (await source.committed(p)).hash;
    if (assetMismatch(rule, hash)) matches = false;
  }
  if (matches) return { blobs };
  if (source.listings.size) return { hold: true };
  const key = JSON.stringify([source.head, ...blobs]), old = source.history?.get(id);
  const prior = old?.key === key ? old.prior : await previousBuild(source.git, source.head, blobs);
  source.next.set(id, { key, prior });
  if (prior) {
    const checks = await Promise.all(paths.map(source.verify));
    if (checks.every(c => c.trusted && !c.deleted && !c.untracked)) return { revert: blobs };
  }
  return { hold: true };
}

async function checkBuilds(groups, manifests, source) {
  if (manifests.error) throw new Error(manifests.error);
  const approvals = [], held = [], outdated = [], shared = new Map(source.listings);
  for (const group of groups) {
    if (!manifests.byPlugin.has(group.id) && !source.listings.size) continue;
    const result = await checkBuild(group, manifests, source);
    if (result.hold) held.push(group);
    else if (result.revert) outdated.push({ head: source.head, blobs: result.revert });
    else if (source.listings.size) for (const [p, oid] of result.blobs) shared.set(p, oid);
    else approvals.push({ head: source.head, blobs: result.blobs });
  }
  const blocked = new Set(held.flatMap(group => group.paths));
  if (shared.size) {
    if (held.length) for (const p of shared.keys()) blocked.add(p);
    else approvals.push({ head: source.head, blobs: shared });
  }
  return { approvals, held, outdated, blocked };
}

module.exports = { changedBuilds, checkBuilds };
