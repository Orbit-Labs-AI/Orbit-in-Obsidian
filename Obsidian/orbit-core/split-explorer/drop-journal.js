'use strict';

const { safeVaultPath, sameValue } = require('./settings-core');
const { HISTORY_VERSION, PLUGIN_ID } = require('./constants');
const { actionableEntry } = require('./history');

function witness(file) {
  if (!file) return null;
  if (file.children) return file.children.map((c) => c.name).sort();
  return [file.stat?.ctime ?? file.stat?.size ?? null];
}

function openJournal(vault, manifest, device) {
  const { adapter } = vault;
  const base = manifest?.dir || `${vault.configDir}/plugins/${manifest?.id || PLUGIN_ID}`;
  const path = `${base}/pending-drop-${device}.jsonl`;
  const exists = () => adapter.exists(path);
  const append = (data) => adapter.append(path, JSON.stringify(data) + '\n');
  const clear = () => adapter.remove(path);
  const setAside = async () => {
    const damaged = `${base}/damaged-drop-${device}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}.jsonl`;
    await adapter.rename(path, damaged);
    return { damaged };
  };
  const begin = async (ops, entry, history, recover) => {
    if (await exists()) {
      await recover();
      if (await exists()) throw new Error('An interrupted drop still needs recovery.');
    }
    const time = Date.now();
    const id = `${time.toString(36)}-${device}-drop-${Math.random().toString(36).slice(2)}`;
    const proof = ops.map((op) => op.kind === 'path' ? witness(vault.getAbstractFileByPath(op.from)) : null);
    await require('../storage/vault-paths').ensureParentDirs(adapter, path);
    await adapter.write(path, JSON.stringify({ v: HISTORY_VERSION, device, id, time: new Date(time).toISOString(), entry, history, ops, proof }) + '\n');
    return id;
  };
  const read = async (kind) => {
    if (!await exists()) return null;
    const text = await adapter.read(path);
    if (!text.includes('\n')) return setAside();
    const lines = text.slice(0, text.lastIndexOf('\n')).split('\n');
    let header;
    try { header = JSON.parse(lines.shift()); } catch { return setAside(); }
    const { id, entry, ops, proof, history } = header ?? {};
    const valid = (changes) => actionableEntry({ ...header, type: 'drop', changes });
    if (header?.device !== device || !valid(ops) || entry?.type !== 'drop' || !Array.isArray(proof)
      || ops.some((o) => !['path', 'mkdir', 'rmdir'].includes(o.kind) || (o.into && !safeVaultPath(o.into)))) {
      return setAside();
    }
    const done = new Set();
    let next = 0;
    let prepared = null;
    let final = null;
    for (const line of lines) {
      let part;
      try { part = JSON.parse(line); } catch { break; }
      if (!part) break;
      if (Number.isInteger(part.step)) {
        next = part.step + 1;
        if (part.done) done.add(part.step);
      } else if (Array.isArray(part.rules) && part.rules.every((c) => ['vault', 'device'].includes(c?.kind) && valid([c]))) prepared = part;
      else if (part.changes && valid(part.changes)) final = part;
    }
    const paths = ops.filter((op, i) => {
      if (!done.has(i) && (i !== next || op.kind !== 'path')) return false;
      if (op.kind === 'mkdir') return kind(op.path) === 'folder';
      if (op.kind === 'rmdir') return !kind(op.path) && (!op.into || kind(op.into) === 'folder');
      if (kind(op.from) || kind(op.to) !== (op.folder ? 'folder' : 'file')) return false;
      const observed = witness(vault.getAbstractFileByPath(op.to));
      return observed && sameValue(proof[i], observed);
    });
    const stable = paths.length === done.size && !paths.includes(ops[next]);
    const actual = final?.changes.filter((c) => ['path', 'mkdir', 'rmdir'].includes(c.kind));
    const meta = { type: 'drop', target: entry.target, ...(entry.archive ? { archive: true } : {}), ...(entry.section ? { section: entry.section } : {}) };
    return { id, entry: meta, history, paths, prepared: stable ? prepared : null, final: stable && sameValue(actual, paths) ? final : null };
  };
  return { begin, append, clear, read };
}

module.exports = { openJournal };
