'use strict';

const { safeVaultPath, sameValue } = require('./settings-core');
const { HISTORY_VERSION, PLUGIN_ID } = require('./constants');
const { actionableEntry, laterNames } = require('./history');
const { inside, recoveredTargets } = require('./disk-move');

function witness(file) {
  if (!file) return null;
  if (file.children) return file.children.map((c) => c.name).sort();
  return [file.stat?.ctime ?? file.stat?.size ?? null];
}

async function recoverLinks(app, paths, captured) {
  const links = [];
  const moves = paths.filter((op) => op.kind === 'path');
  for (const [op, notes] of captured) {
    const index = moves.indexOf(op);
    if (index < 0) continue;
    const moved = laterNames(moves.slice(index)).path;
    for (const note of notes) {
      if (!safeVaultPath(note?.path) || !inside(note.path, op.from) || !Array.isArray(note.targets)) continue;
      const path = moved(note.path);
      const file = app.vault.getAbstractFileByPath(path);
      if (file?.extension !== 'md') continue;
      const resolve = (p) => app.metadataCache?.getFirstLinkpathDest?.(p, path);
      const targets = recoveredTargets(await app.vault.cachedRead(file), note.targets, resolve, moved);
      if (targets.length) links.push({ path, targets });
    }
  }
  return links;
}

function openJournal(app, manifest, device) {
  const { vault } = app;
  const { adapter } = vault;
  const base = manifest?.dir || `${vault.configDir}/plugins/${manifest?.id || PLUGIN_ID}`;
  const path = `${base}/pending-drop-${device}.jsonl`;
  const exists = () => adapter.exists(path);
  const append = (data) => adapter.append(path, JSON.stringify(data) + '\n');
  const capture = async (step, files, sources) => {
    const notes = [];
    for (const file of files) {
      const targets = [];
      for (const [at, { raw, target }] of sources.get(file) ?? []) {
        if (target) targets.push([at, raw, target.path]);
      }
      if (targets.length) notes.push({ path: file.path, targets });
    }
    if (notes.length) await append({ capture: step, notes });
  };
  const clear = () => adapter.remove(path);
  const setAside = async () => {
    const damaged = `${base}/damaged-drop-${device}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}.jsonl`;
    await adapter.rename(path, damaged);
    return { damaged };
  };
  const begin = async ({ ops, changes, sources }, entry, history, recover) => {
    if (await exists()) {
      await recover();
      if (await exists()) throw new Error('An interrupted drop still needs recovery.');
    }
    const time = Date.now();
    const id = `${time.toString(36)}-${device}-${entry.type}-${Math.random().toString(36).slice(2)}`;
    const proof = ops.map((op) => op.kind === 'path' ? witness(sources.get(op)?.file) : null);
    await require('../storage/vault-paths').ensureParentDirs(adapter, path);
    await adapter.write(path, JSON.stringify({ v: HISTORY_VERSION, device, id, time: new Date(time).toISOString(), entry, history, ops, proof, changes }) + '\n');
    return id;
  };
  const read = async (kind) => {
    if (!await exists()) return null;
    const text = await adapter.read(path);
    if (!text.includes('\n')) return setAside();
    const lines = text.slice(0, text.lastIndexOf('\n')).split('\n');
    let header;
    try { header = JSON.parse(lines.shift()); } catch { return setAside(); }
    const { id, entry, ops, proof, history, changes } = header ?? {};
    const valid = (changes) => actionableEntry({ ...header, type: 'drop', changes });
    const reverting = entry?.type === 'undo' || entry?.type === 'restore';
    if (header?.device !== device || !valid(ops) || !Array.isArray(proof)
      || (reverting ? !Array.isArray(changes) || !actionableEntry({ ...header, type: entry.type, undoes: entry.undoes, changes: ops })
        || changes.some((c) => !['vault', 'device', 'property'].includes(c?.kind) || !valid([c])) : entry?.type !== 'drop')
      || ops.some((o) => !['path', 'mkdir', 'rmdir'].includes(o.kind) || (o.into && !safeVaultPath(o.into)))) {
      return setAside();
    }
    const done = new Set();
    const captured = new Map();
    let next = 0;
    let prepared = null;
    let final = null;
    for (const line of lines) {
      let part;
      try { part = JSON.parse(line); } catch { break; }
      if (!part) break;
      if (Number.isInteger(part.capture) && Array.isArray(part.notes)) {
        captured.set(ops[part.capture], part.notes);
      } else if (Number.isInteger(part.step)) {
        next = part.step + 1;
        if (part.done) done.add(part.step);
      } else if (Array.isArray(part.rules) && part.rules.every((c) => ['vault', 'device'].includes(c?.kind) && valid([c]))) prepared = part;
      else if (part.changes && valid(part.changes)) final = part;
    }
    const verified = (op, i, path) => {
      if (kind(path) !== (op.folder ? 'folder' : 'file')) return false;
      const observed = witness(vault.getAbstractFileByPath(path));
      return observed && sameValue(proof[i], observed);
    };
    const paths = [];
    const remaining = [];
    const moves = [];
    for (let i = ops.length - 1; i >= 0; i--) {
      const op = ops[i];
      if (reverting && op.kind === 'path' && !kind(op.to) && verified(op, i, op.from)) {
        remaining.push({ kind: 'path', from: op.to, to: op.from });
      }
      if (!done.has(i) && (i !== next || op.kind !== 'path')) continue;
      if (op.kind === 'mkdir') {
        if (kind(op.path) !== 'folder') continue;
      } else if (op.kind === 'rmdir') {
        if (kind(op.path) || (op.into && kind(op.into) !== 'folder')) continue;
      } else {
        const to = reverting ? laterNames(moves).path(op.to) : op.to;
        if (kind(op.from) || !verified(op, i, to)) continue;
        moves.unshift(op);
      }
      paths.unshift(op);
    }
    const stable = paths.length === done.size && !paths.includes(ops[next]);
    const actual = final?.changes.filter((c) => ['path', 'mkdir', 'rmdir'].includes(c.kind));
    const meta = reverting
      ? { type: entry.type, ...(entry.type === 'undo' ? { undoes: entry.undoes } : { before: entry.before }) }
      : { type: 'drop', target: entry.target, ...(entry.archive ? { archive: true } : {}), ...(entry.section ? { section: entry.section } : {}) };
    if (reverting && ops.some((op, i) => !paths.includes(op) && (done.has(i) || i >= next))) meta.partial = true;
    const revert = reverting ? { changes, remaining } : null;
    const links = () => recoverLinks(app, paths, captured);
    return { id, entry: meta, history, paths, revert, links, prepared: stable ? prepared : null, final: stable && sameValue(actual, paths) ? final : null };
  };
  return { begin, append, capture, clear, read };
}

module.exports = { openJournal };
