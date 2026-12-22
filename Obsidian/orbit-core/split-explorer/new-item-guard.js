'use strict';

const { Notice } = require('obsidian');
const { t } = require('../runtime/i18n');
const { isRoot } = require('./classifier');
const { inside } = require('./disk-move');
const { parentOf } = require('./hidden');
const { wrapMethod } = require('./obsidian-hooks');
const { safeVaultPath } = require('./settings-core');

const PASTED_IMAGE = 'Pasted image';

class CreationRefused extends Error {}

function guardNewItems(p) {
  const { app } = p;
  const { vault } = app;
  const creations = new Set();
  const imports = new Set();
  let starting = null;

  const refusalIn = (folder, opts = {}) => {
    for (let dir = folder; dir && !p.kindAt(dir); dir = parentOf(dir)) {
      const ref = p.mayChange('mkdir', null, dir, opts);
      if (ref) return ref;
    }
    return p.mayChange('create', null, folder, opts);
  };

  const check = (path) => {
    if (!safeVaultPath(path)) {
      const text = t('The path is invalid, so no file was created.');
      new Notice(text);
      throw new CreationRefused(text);
    }
    const quiet = { quiet: true };
    const ref = refusalIn(parentOf(path), quiet) || p.mayChange('create', null, path, quiet);
    if (!ref) return;
    p.noticeRefusal(ref);
    throw new CreationRefused(p.refusalText(ref));
  };

  const nameBelow = (folder, path) => {
    const base = isRoot(folder) ? '' : `${folder.path}/`;
    return path.startsWith(base) ? path.slice(base.length) : '';
  };
  const brings = ({ folder, names }, path) => {
    const name = nameBelow(folder, path);
    return names.has(name) || (names.has(PASTED_IMAGE) && name.startsWith(`${PASTED_IMAGE} `));
  };
  const writes = (method, path) => [...creations].some((item) => item.path && inside(item.path, path) && (method === 'createFolder' || inside(path, item.path)))
    || (method !== 'create' && [...imports].some(({ folder, roots }) => roots.has(nameBelow(folder, path).split('/')[0])));

  p.register(wrapMethod(vault, 'getAvailablePath', (get) => function (...args) {
    const path = get.apply(this, args);
    if (starting && !starting.path) {
      starting.path = path;
      check(path);
    }
    for (const item of imports) if (brings(item, args[0])) item.roots.add(nameBelow(item.folder, path));
    return path;
  }));
  for (const method of ['create', 'createFolder', 'createBinary']) {
    p.register(wrapMethod(vault, method, (write) => function (path, ...args) {
      if (writes(method, path)) check(path);
      return write.call(this, path, ...args);
    }));
  }
  p.register(wrapMethod(app, 'importAttachments', (bring) => async function (files, folder, ...args) {
    if (!folder) return bring.call(this, files, folder, ...args);
    const item = { folder, names: new Set(files.map((file) => file.name)), roots: new Set() };
    imports.add(item);
    try { return await bring.call(this, files, folder, ...args); }
    catch (err) {
      if (err instanceof CreationRefused) return [];
      throw err;
    } finally { imports.delete(item); }
  }));

  return {
    refusalIn,
    async creating(run) {
      const item = { path: null };
      const outer = starting;
      creations.add(item);
      try {
        let work;
        starting = item;
        try { work = run(); } finally { starting = outer; }
        return await work;
      } finally { creations.delete(item); }
    },
  };
}

module.exports = { guardNewItems };
