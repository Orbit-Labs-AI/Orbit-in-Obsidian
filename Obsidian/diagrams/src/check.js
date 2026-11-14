'use strict';

const { CHECK_ID } = require('./constants');
const { fencedBlocks } = require('../../orbit-core/markdown/fences');
const { heatmapSource, parseHeatmapSource, peleErrorText } = require('./pele');
const { FOLDER_MAP, folderByName, validateFolderMapSource } = require('./folder-map');

function setGlobalCheckReport(value) {
  if (typeof window !== 'undefined') window.orbitDiagramsCheck = value;
  else globalThis.orbitDiagramsCheck = value;
}

const CHECK_CACHE_LIMIT = 256;

function checkPele(plugin, source) {
  if (heatmapSource(source)) {
    parseHeatmapSource(source);
    return 'heatmap';
  }
  const engine = plugin.peleOriginal || plugin.pele;
  const result = engine.render(source, plugin.mountOptions({}));
  return result.mermaidType || result.type;
}

function buildCheckEntry(cached, line, lineCount, isFile) {
  if (cached.ok) return { line, ok: true, type: cached.type };
  const entry = { line, ok: false, error: cached.error };
  if (Number.isInteger(cached.rawLine) && cached.rawLine > 0) {
    entry.errorLine = (isFile ? line : 0) + Math.min(cached.rawLine, lineCount);
    if (cached.rawCol > 0 && cached.rawLine <= lineCount) entry.errorColumn = cached.rawCol;
  }
  return entry;
}

function rememberCheck(cache, key, value) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > CHECK_CACHE_LIMIT) cache.delete(cache.keys().next().value);
}

async function validateChartSource(plugin, source, line, lineCount, isFile) {
  const cache = (plugin.checkCache ||= new Map());
  const engineRef = plugin.pele ? (plugin.peleOriginal || plugin.pele) : plugin.mermaid;
  const modeKey = plugin.pele
    ? `pele:${plugin.styleVersion || 0}:${plugin.settings?.theme ? 1 : 0}`
    : `mermaid:${plugin.signature || ''}`;
  const cacheKey = `${modeKey}\0${source}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.engineRef === engineRef) {
    cache.delete(cacheKey);
    cache.set(cacheKey, hit);
    return buildCheckEntry(hit, line, lineCount, isFile);
  }

  if (plugin.pele) {
    try {
      const type = checkPele(plugin, source);
      const cached = { engineRef, ok: true, type };
      rememberCheck(cache, cacheKey, cached);
      return buildCheckEntry(cached, line, lineCount, isFile);
    } catch (error) {
      const cached = {
        engineRef,
        ok: false,
        error: peleErrorText(error),
        rawLine: Number.isInteger(error?.line) && error.line > 0 ? error.line : 0,
        rawCol: Number.isInteger(error?.column) && error.column > 0 ? error.column : 0,
      };
      rememberCheck(cache, cacheKey, cached);
      return buildCheckEntry(cached, line, lineCount, isFile);
    }
  }
  const tmp = document.body.createDiv({ cls: 'mermaid orbit-diagrams-temp' });
  tmp.style.cssText = 'width: 700px; visibility: hidden; position: absolute;';
  try {
    const type = plugin.mermaid.detectType(source);
    await plugin.mermaid.render(CHECK_ID + Math.random().toString(16).slice(2, 12), source, tmp);
    const cached = { engineRef, ok: true, type };
    rememberCheck(cache, cacheKey, cached);
    return buildCheckEntry(cached, line, lineCount, isFile);
  } catch (error) {
    const cached = {
      engineRef,
      ok: false,
      error: String(error?.message || error).split('\n').slice(0, 3).join(' '),
    };
    rememberCheck(cache, cacheKey, cached);
    return buildCheckEntry(cached, line, lineCount, isFile);
  } finally {
    tmp.remove();
  }
}

// Renders every ```mermaid and ```orbit-folders block of a note (path) or one source (text) the way notes do, and
// returns one result per block. Calls are serialized and synchronously reset window.orbitDiagramsCheck so polling
// callers never read stale results from an earlier document.
function runCheck(plugin, pathOrText) {
  const input = String(pathOrText ?? '');
  const runId = (plugin.checkRunId = (plugin.checkRunId || 0) + 1);
  setGlobalCheckReport({ status: 'running', runId, path: input });

  const execute = async () => {
    const finish = (report) => {
      const full = { status: 'done', runId, ...report };
      if (plugin.checkRunId === runId) setGlobalCheckReport(full);
      return full;
    };
    const fail = (error) => finish({ path: input, blocks: 0, failed: 1, results: [{ line: 0, ok: false, error }] });

    const vault = plugin.app.vault;
    const file = vault.getAbstractFileByPath(input);
    // One line that names a note or a folder is a path, not a diagram.
    if (file && !('extension' in file)) return fail('This path is a folder, not a note.');
    if (!file && !input.includes('\n') && /\.(md|canvas)$/i.test(input.trim())) return fail('There is no note at this path.');
    if (!plugin.mermaid) return fail('Diagrams is still loading. Try again in a moment.');
    // Obsidian 1.14 draws Mermaid only in a vault this device trusts; neither does the check.
    if (!plugin.pele && plugin.app.loadLocalStorage?.('mermaid-vault-trust') !== true) {
      return fail('Obsidian draws Mermaid diagrams in this vault only after you trust it on this device.');
    }

    let text = input;
    const blocks = [];
    if (file) {
      text = await vault.cachedRead(file);
      for (const block of fencedBlocks(text)) {
        const lang = String(block.info || '').trim().split(/\s+/)[0].toLowerCase();
        if (lang === 'mermaid' || lang === FOLDER_MAP) {
          blocks.push({ line: block.line + 1, lang, source: block.body, lineCount: block.body.split('\n').length });
        }
      }
    } else {
      blocks.push({ line: 1, lang: 'mermaid', source: text, lineCount: text.split('\n').length });
    }

    const vaultLookup = {
      get: (p) => vault.getAbstractFileByPath(p) ?? folderByName(vault.getRoot?.(), p),
    };
    const results = [];
    for (const block of blocks) {
      if (block.lang === FOLDER_MAP) {
        try {
          validateFolderMapSource(block.source, file ? vaultLookup : null);
          const generated = plugin.folderMapText(block.source);
          const rendered = await validateChartSource(plugin, generated, block.line, block.lineCount, Boolean(file));
          if (!rendered.ok) results.push({ line: block.line, ok: false, type: FOLDER_MAP, error: rendered.error });
          else results.push({ line: block.line, ok: true, type: FOLDER_MAP });
        } catch (error) {
          results.push({ line: block.line, ok: false, type: FOLDER_MAP, error: String(error?.message || error).split('\n')[0] });
        }
        continue;
      }
      results.push(await validateChartSource(plugin, block.source, block.line, block.lineCount, Boolean(file)));
    }

    return finish({
      path: file ? file.path : null,
      engine: plugin.pele ? 'pele' : 'mermaid',
      blocks: results.length,
      failed: results.filter(r => !r.ok).length,
      results,
    });
  };

  plugin.checkQueue = (plugin.checkQueue || Promise.resolve()).then(execute, execute);
  return plugin.checkQueue;
}

module.exports = { runCheck, checkPele };
