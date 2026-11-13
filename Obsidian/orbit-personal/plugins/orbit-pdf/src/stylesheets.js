"use strict";
// Copies the app's style sheets into the print window. The PDF is printed, but it must look like the screen, so rules
// for "screen" are kept and rules for "print" are dropped (or kept as well, when the person asks for the theme's print
// styles). BASE_CSS holds what paper needs on top: nothing scrolls, controls are hidden, page breaks are set.

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

// The PDF is printed, but it must look like the screen. So a media query is
// answered as if the medium were "screen": "screen" is true, "print" is false.
// With keepPrint, rules for "print" stay as they are and apply as well.
function rewriteMediaQuery(query, keepPrint) {
  const text = query.trim();
  const lower = text.toLowerCase();
  if (!text) return 'all';
  if (/^(only\s+)?print\b/.test(lower)) return keepPrint ? text : null;
  if (/^not\s+print\b/.test(lower)) return 'all';
  if (/^(only\s+)?screen\b/.test(lower)) return text.replace(/^(only\s+)?screen\b/i, 'all');
  if (/^not\s+screen\b/.test(lower)) return keepPrint ? text : text.replace(/^not\s+screen\b/i, 'not all');
  return text;
}

// Returns null when no query can match, '' when the rule always applies.
function rewriteMediaList(mediaText, keepPrint) {
  const queries = splitTopLevel(String(mediaText || ''), ',')
    .map((query) => rewriteMediaQuery(query, keepPrint))
    .filter((query) => query !== null);
  if (!queries.length) return null;
  if (queries.some((query) => query === 'all')) return '';
  return queries.join(', ');
}

const GROUP_RULE_TYPES = ['CSSSupportsRule', 'CSSLayerBlockRule', 'CSSContainerRule', 'CSSScopeRule', 'CSSStartingStyleRule']
  .map((name) => window[name])
  .filter(Boolean);

function isGroupRule(rule) {
  return GROUP_RULE_TYPES.some((Type) => rule instanceof Type);
}

function directoryOf(url) {
  const clean = String(url || '').split(/[?#]/)[0];
  return clean.slice(0, clean.lastIndexOf('/') + 1);
}

function rebaseCssUrls(css, baseHref) {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (all, quote, url) => {
    if (/^(data:|blob:|https?:|app:|file:|capacitor:|about:|#)/i.test(url)) return all;
    try {
      return 'url("' + new URL(url, baseHref).href + '")';
    } catch (e) {
      return all;
    }
  });
}

function serializeRules(rules, options, out, imports, baseHref) {
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    if (rule instanceof CSSMediaRule) {
      const media = rewriteMediaList(rule.media.mediaText, options.keepPrint);
      if (media === null) continue;
      const inner = [];
      serializeRules(rule.cssRules, options, inner, imports, baseHref);
      if (!inner.length) continue;
      out.push(media === '' ? inner.join('\n') : '@media ' + media + ' {\n' + inner.join('\n') + '\n}');
    } else if (rule instanceof CSSImportRule) {
      const media = rule.media && rule.media.mediaText ? rewriteMediaList(rule.media.mediaText, options.keepPrint) : '';
      if (media === null) continue;
      let childRules = null;
      try {
        childRules = rule.styleSheet ? rule.styleSheet.cssRules : null;
      } catch (e) {
        childRules = null; // a sheet from another origin cannot be read
      }
      if (!childRules) {
        imports.push(rule.cssText);
        continue;
      }
      const inner = [];
      const childHref = rule.styleSheet.href || baseHref;
      serializeRules(childRules, options, inner, imports, childHref);
      let css = inner.join('\n');
      if (directoryOf(childHref) !== directoryOf(baseHref)) css = rebaseCssUrls(css, childHref);
      if (rule.supportsText) css = '@supports (' + rule.supportsText + ') {\n' + css + '\n}';
      if (typeof rule.layerName === 'string') css = '@layer ' + rule.layerName + ' {\n' + css + '\n}';
      if (media) css = '@media ' + media + ' {\n' + css + '\n}';
      out.push(css);
    } else if (isGroupRule(rule)) {
      const text = rule.cssText;
      const inner = [];
      serializeRules(rule.cssRules, options, inner, imports, baseHref);
      out.push(text.slice(0, text.indexOf('{')) + '{\n' + inner.join('\n') + '\n}');
    } else {
      out.push(rule.cssText);
    }
  }
}

// --- Working on the text of a style sheet ---
// The text is used wherever it exists, because reading rules back from the
// browser loses declarations (a shorthand that contains var() comes back empty).

function skipCssString(css, start) {
  const quote = css[start];
  for (let i = start + 1; i < css.length; i++) {
    const ch = css[i];
    if (ch === '\\') i++;
    else if (ch === quote || ch === '\n') return i + 1;
  }
  return css.length;
}

// Index of the "{" or ";" that ends the prelude of an at-rule, or -1.
function findPreludeEnd(css, from) {
  let depth = 0;
  for (let i = from; i < css.length; i++) {
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      i = skipCssString(css, i) - 1;
    } else if (ch === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      if (close < 0) return -1;
      i = close + 1;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
    } else if ((ch === '{' || ch === ';') && depth <= 0) {
      return i;
    }
  }
  return -1;
}

// Index after the "}" that closes the block opened at "open".
function skipCssBlock(css, open) {
  const finder = /\/\*|["']|[{}]/g;
  let depth = 0;
  let pos = open;
  for (;;) {
    finder.lastIndex = pos;
    const match = finder.exec(css);
    if (!match) return css.length;
    const token = match[0];
    if (token === '/*') {
      const close = css.indexOf('*/', match.index + 2);
      pos = close < 0 ? css.length : close + 2;
    } else if (token === '"' || token === "'") {
      pos = skipCssString(css, match.index);
    } else {
      depth += token === '{' ? 1 : -1;
      pos = match.index + 1;
      if (depth === 0) return pos;
    }
  }
}

// Rewrites every "@media" rule in a style sheet text: see rewriteMediaQuery.
function rewriteCssText(css, keepPrint) {
  const out = [];
  const finder = /\/\*|["']|@media(?![\w-])/gi;
  let copied = 0;
  let pos = 0;
  for (;;) {
    finder.lastIndex = pos;
    const match = finder.exec(css);
    if (!match) break;
    const at = match.index;
    if (match[0] === '/*') {
      const close = css.indexOf('*/', at + 2);
      pos = close < 0 ? css.length : close + 2;
      continue;
    }
    if (match[0] === '"' || match[0] === "'") {
      pos = skipCssString(css, at);
      continue;
    }
    const open = findPreludeEnd(css, at + 6);
    if (open < 0) break;
    if (css[open] !== '{') {
      pos = open + 1;
      continue;
    }
    const prelude = css.slice(at + 6, open).replace(/\/\*[\s\S]*?\*\//g, ' ');
    const media = rewriteMediaList(prelude, keepPrint);
    out.push(css.slice(copied, at));
    if (media === null) {
      pos = copied = skipCssBlock(css, open);
    } else {
      out.push('@media ' + (media === '' ? 'all' : media) + ' {');
      pos = copied = open + 1;
    }
  }
  out.push(css.slice(copied));
  return out.join('');
}

function isAppSheet(href) {
  return !!href && /\/app\.css(?:[?#]|$)/.test(href);
}

// Style sheets that are loaded from a file. Their text is fetched once.
async function loadLinkedSheets(cache) {
  for (const sheet of Array.from(document.styleSheets)) {
    if (!sheet.href || cache.has(sheet.href)) continue;
    // Only the app's own files are read. A sheet from the web stays a link that the print window loads itself.
    if (!/^(app|file|capacitor):/i.test(sheet.href)) {
      cache.set(sheet.href, null);
      continue;
    }
    try {
      const response = await fetch(sheet.href);
      cache.set(sheet.href, response.ok ? await response.text() : null);
    } catch (e) {
      cache.set(sheet.href, null);
    }
  }
}

// Returns the CSS of one style sheet of the app, ready for the print window.
function sheetCss(sheet, keepPrint, documentBase, cache) {
  if (sheet.disabled) return '';
  const owner = sheet.ownerNode;
  // Obsidian's own print rules hide everything outside its ".print" element
  // and switch the font, so they never apply here.
  const keep = keepPrint && !isAppSheet(sheet.href);
  let css = null;

  if (sheet.href) {
    const text = cache.get(sheet.href);
    if (typeof text === 'string') {
      css = rewriteCssText(text, keep);
      if (directoryOf(sheet.href) !== directoryOf(documentBase)) css = rebaseCssUrls(css, sheet.href);
    }
  } else if (owner && owner.nodeName === 'STYLE') {
    const text = owner.textContent || '';
    if (text.includes('ͼ1')) return ''; // generated editor styles, not used by rendered notes
    // Formulas and some plugins add rules through the browser API; those are not in the text.
    const addedByScript = /^MJX-/.test(owner.id || '') || !text.trim();
    if (!addedByScript) css = rewriteCssText(text, keep);
  }

  if (css === null) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch (e) {
      return sheet.href ? '@import url(' + JSON.stringify(sheet.href) + ');' : '';
    }
    const out = [];
    const imports = [];
    serializeRules(rules, { keepPrint: keep }, out, imports, sheet.href || documentBase);
    css = (imports.length ? imports.join('\n') + '\n' : '') + out.join('\n');
    if (sheet.href && directoryOf(sheet.href) !== directoryOf(documentBase)) css = rebaseCssUrls(css, sheet.href);
  }

  const sheetMedia = sheet.media && sheet.media.mediaText;
  if (sheetMedia) {
    const media = rewriteMediaList(sheetMedia, keep);
    if (media === null) return '';
    if (media) css = '@media ' + media + ' {\n' + css + '\n}';
  }
  return css;
}

// "#orbit-pdf-root" gives these rules more weight than the class selectors of
// themes and snippets, including their "!important" rules.
const BASE_CSS = `
html, body {
  height: auto !important; min-height: 0 !important; width: auto !important; max-width: none !important;
  margin: 0 !important; padding: 0 !important; overflow: visible !important; contain: none !important;
  position: static !important; background: transparent !important;
}
body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
*, *::before, *::after { animation: none !important; transition: none !important; }
::-webkit-scrollbar { display: none !important; }

/* The elements around the note only exist so that selectors match. */
.orbit-pdf-wrap {
  display: block !important; position: static !important; float: none !important; inset: auto !important;
  width: auto !important; min-width: 0 !important; max-width: none !important;
  height: auto !important; min-height: 0 !important; max-height: none !important;
  margin: 0 !important; padding: 0 !important; border: none !important; outline: none !important;
  overflow: visible !important; background: none !important; box-shadow: none !important;
  contain: none !important; transform: none !important; filter: none !important; opacity: 1 !important;
  flex: none !important; visibility: visible !important; clip-path: none !important; z-index: auto !important;
  -webkit-mask-image: none !important; mask-image: none !important;
}
/* Content wider than the page is cut at the page edge. Without this, Chromium
   would shrink the whole document to make the widest block fit. */
#orbit-pdf-root.orbit-pdf-wrap { display: flow-root !important; overflow-x: clip !important; overflow-y: visible !important; }
#orbit-pdf-root .orbit-pdf-view {
  display: block !important; position: static !important; width: auto !important;
  height: auto !important; min-height: 0 !important; max-height: none !important;
  margin: 0 !important; padding: 0 !important; border: none !important; overflow: visible !important;
  background: none !important; contain: none !important; scrollbar-gutter: auto !important;
}
#orbit-pdf-root .orbit-pdf-view > .markdown-preview-sizer {
  display: block !important; width: auto !important; max-width: none !important;
  min-height: 0 !important; margin: 0 !important; padding: 0 !important;
}

/* Controls that only make sense on screen. */
#orbit-pdf-root :is(.copy-code-button, .heading-collapse-indicator, .list-collapse-indicator, .markdown-embed-link,
  .file-embed-link, .edit-block-button, .mod-footer, .metadata-add-button, .metadata-property-warning-icon,
  .multi-select-pill-remove-button, .multi-select-input, .table-col-drag-handle, .table-row-drag-handle,
  .table-col-btn, .table-row-btn) { display: none !important; }
#orbit-pdf-root pre.frontmatter { display: none !important; }
#orbit-pdf-root.orbit-pdf-no-title .orbit-pdf-title { display: none !important; }
#orbit-pdf-root.orbit-pdf-no-props .orbit-pdf-props { display: none !important; }
#orbit-pdf-root .orbit-pdf-props .metadata-properties-heading .collapse-indicator { display: none !important; }

/* Nothing can scroll on paper. */
#orbit-pdf-root :is(.el-table, .table-wrapper) {
  overflow: visible !important; -webkit-mask-image: none !important; mask-image: none !important;
}
#orbit-pdf-root pre { overflow: visible !important; max-height: none !important; }
#orbit-pdf-root.orbit-pdf-wrap-code pre, #orbit-pdf-root.orbit-pdf-wrap-code pre > code {
  white-space: pre-wrap !important; overflow-wrap: anywhere !important;
}
#orbit-pdf-root :is(.markdown-embed, .markdown-embed-content, .callout-content, .math-block, .mermaid) {
  max-height: none !important; overflow: visible !important;
}
#orbit-pdf-root .markdown-embed-content > .markdown-preview-view {
  height: auto !important; overflow: visible !important;
}
#orbit-pdf-root :is(img, video) { max-width: 100% !important; }
#orbit-pdf-root img:not([height]) { height: auto; }
#orbit-pdf-root .mermaid > svg { max-width: 100% !important; height: auto !important; }

/* Page breaks. */
#orbit-pdf-root :is(h1, h2, h3, h4, h5, h6, .el-h1, .el-h2, .el-h3, .el-h4, .el-h5, .el-h6, .mod-header) {
  break-after: avoid !important;
}
#orbit-pdf-root :is(h1, h2, h3, h4, h5, h6, .inline-title) { break-inside: avoid; }
#orbit-pdf-root :is(p, li) { orphans: 2; widows: 2; }
#orbit-pdf-root.orbit-pdf-avoid :is(img, video, canvas, figure, tr, pre, .callout, .math-block, .mermaid, .image-embed) {
  break-inside: avoid;
}
#orbit-pdf-root:not(.orbit-pdf-single) .orbit-pdf-doc + .orbit-pdf-doc { break-before: page; }
#orbit-pdf-root.orbit-pdf-single .orbit-pdf-doc + .orbit-pdf-doc { margin-top: 3em !important; }
#orbit-pdf-root:not(.orbit-pdf-single) :is(.page-break, .pagebreak, .pdf-page-break) { break-after: page; }
#orbit-pdf-root.orbit-pdf-break-h1:not(.orbit-pdf-single) .markdown-preview-sizer > .el-h1:not(.orbit-pdf-first),
#orbit-pdf-root.orbit-pdf-break-h2:not(.orbit-pdf-single) .markdown-preview-sizer > .el-h2:not(.orbit-pdf-first) { break-before: page; }
#orbit-pdf-root.orbit-pdf-break-hr:not(.orbit-pdf-single) .markdown-preview-sizer > .el-hr {
  break-after: page; height: 0 !important; margin: 0 !important; padding: 0 !important;
  overflow: hidden !important; visibility: hidden !important;
}
`;

module.exports = { loadLinkedSheets, sheetCss, rewriteCssText, BASE_CSS };
