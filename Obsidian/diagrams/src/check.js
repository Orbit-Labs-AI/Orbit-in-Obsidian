'use strict';

const { CHECK_ID } = require('./constants');
const { fencedBlocks } = require('../../orbit-core/markdown/fences');
const { heatmapSource, parseHeatmapSource, peleErrorText } = require('./pele');
const { FOLDER_MAP, folderByName, validateFolderMapSource } = require('./folder-map');

function setGlobalCheckReport(value) {
  if (typeof window !== 'undefined') window.orbitDiagramsCheck = value;
  else globalThis.orbitDiagramsCheck = value;
}

function checkPele(plugin, source) {
  if (heatmapSource(source)) {
    parseHeatmapSource(source);
    return 'heatmap';
  }
  const result = plugin.peleOriginal.render(source, plugin.mountOptions({}));
  return result.mermaidType || result.type;
}

async function validateChartSource(plugin, source, line, lineCount, isFile) {
  if (plugin.pele) {
    try {
      return { line, ok: true, type: checkPele(plugin, source) };
    } catch (error) {
      const entry = { line, ok: false, error: peleErrorText(error) };
      // Pele names the line and column of a syntax error within the source (one past its end
      // when the source ends too early); the report names the line in the note.
      if (Number.isInteger(error?.line) && error.line > 0) {
        entry.errorLine = (isFile ? line : 0) + Math.min(error.line, lineCount);
        if (error.column > 0 && error.line <= lineCount) entry.errorColumn = error.column;
      }
      return entry;
    }
  }
  const tmp = document.body.createDiv({ cls: 'mermaid orbit-diagrams-temp' });
  tmp.style.cssText = 'width: 700px; visibility: hidden; position: absolute;';
  try {
    const type = plugin.mermaid.detectType(source);
    await plugin.mermaid.render(CHECK_ID + Math.random().toString(16).slice(2, 12), source, tmp);
    return { line, ok: true, type };
  } catch (error) {
    return { line, ok: false, error: String(error?.message || error).split('\n').slice(0, 3).join(' ') };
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
