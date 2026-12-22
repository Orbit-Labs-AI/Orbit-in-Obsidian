'use strict';

const { C } = require('./plugin');

const SCOPED = '.markdown-preview-view,.cm-editor,.hover-popover,.canvas-wrapper,.modal-container';
const WIDTH_DRIVEN = new Set(['gantt', 'xychart', 'sankey', 'packet', 'heatmap']);
const SIZE_KEY = /\b(?:useWidth|width|height|bitWidth)\b/;
const observerClass = (doc) => doc.defaultView?.MutationObserver || MutationObserver;

function mermaidConfig(p) {
  const noMax = { useMaxWidth: false };
  const themeCSS = `.label,.nodeLabel,.edgeLabel{font-family:${p.font}}`
    + `.cluster rect{rx:10px;ry:10px}.edgeLabel rect,.labelBkg{fill:${p.bg};background:${p.bg}}`;
  return {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    darkMode: p.dark,
    fontFamily: p.font,
    fontSize: 14,
    htmlLabels: true,
    themeVariables: {
      darkMode: p.dark, background: p.bg, fontFamily: p.font, fontSize: '14px',
      primaryColor: p.node, primaryTextColor: p.ink, primaryBorderColor: p.nodeBorder,
      secondaryColor: p.accentFill, secondaryTextColor: p.ink, secondaryBorderColor: p.accentBorder,
      tertiaryColor: p.cluster, tertiaryTextColor: p.ink, tertiaryBorderColor: p.clusterBorder,
      lineColor: p.line, textColor: p.ink, titleColor: p.ink, edgeLabelBackground: p.bg,
    },
    themeCSS,
    flowchart: noMax,
    sequence: { ...noMax, mirrorActors: false },
    c4: { ...noMax, personFontFamily: p.font },
  };
}

const obsidianConfig = () => ({
  startOnLoad: false,
  securityLevel: 'strict',
  themeVariables: { fontFamily: 'var(--font-mermaid)' },
});

function withSize(text, type, width) {
  const w = Math.max(240, Math.round(width));
  const h = (max) => Math.round(Math.min(max, Math.max(220, w * 0.5)));
  const directive = {
    gantt: { gantt: { useWidth: w } },
    xychart: { xyChart: { width: w, height: h(380) } },
    sankey: { sankey: { width: w, height: h(420) } },
    packet: { packet: { bitWidth: Math.max(14, Math.min(32, Math.floor((w - 12) / 32))) } },
  }[type];
  if (!directive) return text;
  const front = C.FRONT_MATTER.exec(text)?.[0] || '';
  if ((front && new RegExp(`${SIZE_KEY.source}\\s*:`).test(front)) || new RegExp(`%%\\{[^]*?${SIZE_KEY.source}[^]*?\\}%%`).test(text)) {
    return text;
  }
  return `${front}%%{init:${JSON.stringify(directive)}}%%\n${text.slice(front.length)}`;
}

function stopWatch(state) {
  if (!state) return;
  state.rootObserver?.disconnect();
  for (const obs of state.containers.values()) obs.disconnect();
  state.containers.clear();
}

function pruneWatch(state) {
  for (const [el, obs] of [...state.containers]) if (!el.isConnected) { obs.disconnect(); state.containers.delete(el); }
}

function observeContainer(plugin, doc, state, el) {
  if (!el || el === doc.body || state.containers.has(el) || state.containers.has(el.parentElement?.closest?.(SCOPED))) return;
  const obs = new (observerClass(doc))((records) => {
    for (const rec of records) {
      for (const node of rec.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.classList.contains('mermaid')) plugin.queue(node);
        else if (node.tagName === 'svg' && node.parentElement?.classList.contains('mermaid')) plugin.queue(node.parentElement);
        else plugin.scan(node);
      }
    }
  });
  obs.observe(el, { childList: true, subtree: true });
  state.containers.set(el, obs);
  plugin.scan(el);
}

function syncWatchers(plugin) {
  if (plugin.unloaded || plugin.peleMode) return;
  for (const [doc, state] of plugin.watchers) {
    if (!state) continue;
    pruneWatch(state);
    const targets = new Set(doc.body.querySelectorAll(SCOPED));
    plugin.app.workspace.iterateAllLeaves?.((leaf) => {
      const container = leaf.view?.containerEl;
      if (container?.ownerDocument === doc && container.isConnected) targets.add(container);
    });
    for (const el of targets) observeContainer(plugin, doc, state, el);
  }
}

function watchDoc(plugin, doc) {
  const rootObserver = new (observerClass(doc))((records) => {
    const state = plugin.watchers.get(doc);
    if (!state || plugin.unloaded) return;
    let removed = false;
    for (const rec of records) {
      if (rec.removedNodes.length) removed = true;
      for (const node of rec.addedNodes) {
        if (node.nodeType !== 1) continue;
        for (const container of node.matches?.(SCOPED) ? [node] : node.querySelectorAll?.(SCOPED) || []) {
          observeContainer(plugin, doc, state, container);
        }
      }
    }
    if (removed) pruneWatch(state);
  });
  rootObserver.observe(doc.body, { childList: true, subtree: false });
  plugin.watchers.set(doc, { rootObserver, containers: new Map() });
  syncWatchers(plugin);
  plugin.scan(doc.body);
}

function patchRender(plugin) {
  const mermaid = plugin.mermaid;
  const orig = plugin.originalRender = mermaid.render;
  plugin.wrappedRender = mermaid.render = async function (id, text, el) {
    if (plugin.unloaded) return orig.call(this, id, text, el);
    const sig = plugin.signature;
    const isCheck = String(id).startsWith('mcheck');
    let type = null;
    try {
      type = mermaid.detectType(text);
    } catch {}
    const raw = parseFloat(el?.style?.width) || el?.clientWidth || 0;
    const width = raw ? Math.max(200, Math.round(raw - (plugin.settings.theme ? 30 : 0))) : 0;
    const sized = plugin.settings.fit && WIDTH_DRIVEN.has(type);
    const src = sized && width ? withSize(text, type, width) : text;
    const doc = el?.ownerDocument || document;
    const heatmap = (!type || type === 'heatmap') && C.heatmapSource(text);
    const palette = heatmap ? C.hashKey(plugin.paletteFor(doc).key) : '';
    const key = typeof id === 'string' && id.length >= 8 && !isCheck && !/^\s*click\s/m.test(src) ? `${sized ? width : ''}\0${palette}\0${src}` : null;
    const hit = key && plugin.svgLru.get(key);
    if (heatmap) plugin.heatmapTargets.set(id, { doc, width: sized && width, title: heatmap.title });
    plugin.sources.delete(id);
    let drawn = Boolean(hit);
    try {
      if (hit) return { svg: hit.svg.split(C.ID_TOKEN).join(id), diagramType: hit.diagramType, bindFunctions: () => {} };
      if (doc.fonts?.status === 'loading') await doc.fonts.ready;
      if (isCheck) plugin.lifetime.signal.throwIfAborted();
      const t0 = performance.now();
      const result = await orig.call(this, id, src, el);
      if (plugin.unloaded || sig !== plugin.signature) return result;
      drawn = typeof result?.svg === 'string' && Boolean(result.svg);
      C.perf(plugin, 'render', t0, { engine: 'mermaid', type, cached: false });
      if (key && drawn && result.svg.includes(id) && doc.fonts?.status !== 'loading') {
        plugin.svgLru.put(key, { svg: result.svg.split(id).join(C.ID_TOKEN), diagramType: result.diagramType }, result.svg.length);
      }
      const host = el && !isCheck && !el.classList?.contains('orbit-diagrams-temp')
        && (el.classList?.contains('mermaid') ? el : el.closest?.('.mermaid'));
      if (host) plugin.queue(host);
      return result;
    } catch (err) {
      if (!isCheck && !plugin.unloaded) C.warn(plugin, 'render-error', { engine: 'mermaid', type });
      throw err;
    } finally {
      plugin.heatmapTargets.delete(id);
      if (drawn && !isCheck && !plugin.unloaded && sig === plugin.signature) C.lruSet(plugin.sources, id, true, 400);
    }
  };
}

module.exports = { SCOPED, mermaidConfig, obsidianConfig, withSize, stopWatch, observeContainer, syncWatchers, watchDoc, patchRender };
