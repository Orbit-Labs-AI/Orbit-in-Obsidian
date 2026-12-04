'use strict';

const C = require('./constants');
const { fencedBlocks } = require('../../orbit-core/markdown/fences');
const { heatmapSource, parseHeatmapSource, peleErrorText } = require('./pele');
const { folderByName, validateFolderMapSource } = require('./folder-map');

function setReport(value) {
  (typeof window !== 'undefined' ? window : globalThis).orbitDiagramsCheck = value;
}

function checkPele(plugin, source) {
  if (heatmapSource(source)) {
    parseHeatmapSource(source);
    return 'heatmap';
  }
  const res = plugin.peleOriginal.render(source, plugin.mountOptions({}));
  return res.mermaidType || res.type;
}

function toEntry(cached, line, count, isFile) {
  if (cached.ok) return { line, ok: true, type: cached.type };
  const entry = { line, ok: false, error: cached.error };
  if (cached.rl > 0) {
    entry.errorLine = (isFile ? line : 0) + Math.min(cached.rl, count);
    if (cached.rc > 0 && cached.rl <= count) entry.errorColumn = cached.rc;
  }
  return entry;
}

async function validateChart(plugin, src, line, count, isFile) {
  const cache = (plugin.checkCache ||= new Map());
  const eng = plugin.peleMode ? plugin.peleOriginal : plugin.mermaid;
  const prefix = plugin.peleMode
    ? `p:${plugin.styleVersion || 0}:${Number(Boolean(plugin.settings?.theme))}`
    : `m:${plugin.signature || ''}`;
  const key = `${prefix}\0${src}`;
  const hit = C.lruGet(cache, key);
  if (hit?.eng === eng) return toEntry(hit, line, count, isFile);

  let rec;
  if (plugin.peleMode) {
    try {
      rec = { eng, ok: true, type: checkPele(plugin, src) };
    } catch (err) {
      rec = {
        eng,
        ok: false,
        error: peleErrorText(err),
        rl: Number.isInteger(err?.line) ? err.line : 0,
        rc: Number.isInteger(err?.column) ? err.column : 0,
      };
    }
  } else {
    const tmp = document.body.createDiv({ cls: 'mermaid orbit-diagrams-temp' });
    tmp.style.cssText = 'width:700px;visibility:hidden;position:absolute';
    try {
      const type = plugin.mermaid.detectType(src);
      await plugin.mermaid.render(`mcheck${Math.random().toString(16).slice(2, 12)}`, src, tmp);
      rec = { eng, ok: true, type };
    } catch (err) {
      rec = {
        eng,
        ok: false,
        error: String(err?.message || err).split('\n').slice(0, 3).join(' '),
      };
    } finally {
      tmp.remove();
    }
  }
  C.lruSet(cache, key, rec, 256);
  return toEntry(rec, line, count, isFile);
}

function runCheck(plugin, pathOrText) {
  const input = String(pathOrText ?? '');
  const runId = (plugin.checkRunId = (plugin.checkRunId || 0) + 1);
  setReport({ status: 'running', runId, path: input });

  const finish = (result) => {
    const full = { status: 'done', runId, ...result };
    if (plugin.checkRunId === runId) setReport(full);
    return full;
  };

  const fail = (error) => finish({
    path: input,
    blocks: 0,
    failed: 1,
    results: [{ line: 0, ok: false, error }],
  });

  const run = async () => {
    const vault = plugin.app.vault;
    const file = vault.getAbstractFileByPath(input);
    if (file && !('extension' in file)) return fail('Folder, not a note.');
    if (!file && !input.includes('\n') && /\.(md|canvas)$/i.test(input.trim())) return fail('Note not found.');
    if (!(await plugin.loadRenderer())) return fail('Renderer unavailable.');
    if (!plugin.peleMode && plugin.app.loadLocalStorage?.('mermaid-vault-trust') !== true) {
      return fail('Vault not trusted.');
    }
    const blocks = file
      ? fencedBlocks(await vault.cachedRead(file)).flatMap((block) => {
        const lang = String(block.info || '').trim().split(/\s+/)[0].toLowerCase();
        if (lang !== 'mermaid' && lang !== C.FOLDER_MAP) return [];
        return [{ line: block.line + 1, lang, src: block.body, n: block.body.split('\n').length }];
      })
      : [{ line: 1, lang: 'mermaid', src: input, n: input.split('\n').length }];

    const lookup = { get: (path) => vault.getAbstractFileByPath(path) ?? folderByName(vault.getRoot?.(), path) };
    const results = [];
    for (const block of blocks) {
      if (block.lang === C.FOLDER_MAP) {
        try {
          validateFolderMapSource(block.src, file ? lookup : null);
          const res = await validateChart(plugin, plugin.folderMapText(block.src), block.line, block.n, Boolean(file));
          results.push(res.ok
            ? { line: block.line, ok: true, type: C.FOLDER_MAP }
            : { line: block.line, ok: false, type: C.FOLDER_MAP, error: res.error });
        } catch (err) {
          results.push({
            line: block.line,
            ok: false,
            type: C.FOLDER_MAP,
            error: String(err?.message || err).split('\n')[0],
          });
        }
      } else {
        results.push(await validateChart(plugin, block.src, block.line, block.n, Boolean(file)));
      }
    }
    return finish({
      path: file ? file.path : null,
      engine: plugin.peleMode ? 'pele' : 'mermaid',
      blocks: results.length,
      failed: results.filter((r) => !r.ok).length,
      results,
    });
  };

  const settled = () => run().catch((err) => fail(String(err?.message || err).split('\n')[0]));
  return (plugin.checkQueue = (plugin.checkQueue || Promise.resolve()).then(settled, settled));
}

module.exports = { runCheck, checkPele };
