"use strict";
// The hidden print window. A note is rendered by Obsidian's own Markdown renderer inside the same chain of elements the
// reading view uses, with the app's style sheets copied in (stylesheets.js), so the page is laid out with the styles the
// person sees on screen. Page size, margins, background, header and footer are CSS (@page); Electron prints the window
// through the channel Obsidian's own export uses.
const obsidian = require('obsidian');
const { MarkdownRenderer, MarkdownView, Component } = obsidian;
const fs = require('fs');
const { t } = require('../../../core/i18n');
const { PX_PER_MM, MAX_PAGE_MM, sleep, clamp, num, mm, templateToContent, normalizeHeading, parsePageRange, computeGeometry } = require('./model');
const { CJK_PATTERN, cjkFallbackFonts } = require('./fonts');
const { loadLinkedSheets, sheetCss, BASE_CSS } = require('./stylesheets');
const { repairOutlineTitles } = require('./outline');

function waitQuiet(target, quietMs, maxMs) {
  return new Promise((resolve) => {
    let quietTimer = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      observer.disconnect();
      window.clearTimeout(quietTimer);
      window.clearTimeout(maxTimer);
      resolve();
    };
    const observer = new MutationObserver(() => {
      window.clearTimeout(quietTimer);
      quietTimer = window.setTimeout(finish, quietMs);
    });
    observer.observe(target, { childList: true, subtree: true, attributes: true, characterData: true });
    quietTimer = window.setTimeout(finish, quietMs);
    const maxTimer = window.setTimeout(finish, maxMs);
  });
}

function waitImage(img) {
  if (img.complete) return Promise.resolve();
  return new Promise((resolve) => {
    img.addEventListener('load', resolve, { once: true });
    img.addEventListener('error', resolve, { once: true });
  });
}

// Opens the hidden window. Obsidian 1.15.1 and later open a window only for a caller that shows the app's own
// window token, as their built-in export does; earlier versions take the "hide" feature instead. Either way the
// window stays hidden: nothing shows it.
function openHiddenWindow() {
  const size = ['width=900', 'height=900'];
  if (typeof obsidian.requireApiVersion === 'function' && obsidian.requireApiVersion('1.15.1')) {
    const token = require('electron').ipcRenderer.sendSync('popup-token');
    return window.open('about:blank', '_blank', ['token=' + token].concat(size).join(','));
  }
  return window.open('about:blank', '_blank', ['popup', 'hide=true'].concat(size).join(','));
}

class PrintDocument {
  constructor(plugin, files, title) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.files = files;
    this.title = title;
    this.component = new Component();
    this.win = null;
    this.doc = null;
    this.root = null;
    this.viewContent = null;
    this.docs = [];
    this.links = [];
    this.linkInfo = new WeakMap();
    this.collapsedCallouts = [];
    this.fontPatches = [];
    this.styleKey = null;
    this.baseFont = 'sans-serif';
    this.noteWidth = 700;
    this.geometry = null;
    this.destroyed = false;
  }

  el(parent, tag, cls, attrs) {
    const node = this.doc.createElement(tag);
    if (cls) node.className = cls;
    if (attrs) for (const key of Object.keys(attrs)) node.setAttribute(key, attrs[key]);
    if (parent) parent.appendChild(node);
    return node;
  }

  async build(s) {
    const win = openHiddenWindow();
    if (!win) throw new Error('The print window could not be opened.');
    this.win = win;
    const doc = this.doc = win.document;

    // An empty window lays text out in the old "quirks" mode, which differs from
    // the app in line heights, tables and images. A doctype selects standard mode.
    doc.open();
    doc.write('<!DOCTYPE html><html><head><meta charset="utf-8"></head><body></body></html>');
    doc.close();

    // Obsidian's renderer needs its DOM helpers (createDiv and so on) in the new window.
    if (typeof window.globalEnhance === 'function') {
      win.eval.call(win, '(' + window.globalEnhance.toString() + ')()');
    }
    this.el(doc.head, 'base', '', { href: location.href });
    doc.title = this.title;
    doc.documentElement.lang = document.documentElement.lang || '';
    doc.documentElement.className = document.documentElement.className;

    const sourceBody = document.body;
    for (const attr of Array.from(sourceBody.attributes)) {
      if (attr.name !== 'class' && attr.name !== 'style') doc.body.setAttribute(attr.name, attr.value);
    }
    doc.body.className = sourceBody.className;
    doc.body.style.cssText = sourceBody.style.cssText;
    doc.body.classList.add('orbit-pdf-body', 'show-inline-title');
    this.setTheme(s);

    this.baseStyle = this.el(doc.head, 'style', '', { id: 'orbit-pdf-base' });
    this.baseStyle.textContent = BASE_CSS;
    this.optionStyle = this.el(doc.head, 'style', '', { id: 'orbit-pdf-options' });
    this.pageStyle = this.el(doc.head, 'style', '', { id: 'orbit-pdf-page' });
    this.userStyle = this.el(doc.head, 'style', '', { id: 'orbit-pdf-user' });

    // The same chain of elements as around a note in reading view.
    let node = this.root = this.el(doc.body, 'div', 'app-container orbit-pdf-wrap', { id: 'orbit-pdf-root' });
    node = this.el(node, 'div', 'horizontal-main-container orbit-pdf-wrap');
    node = this.el(node, 'div', 'workspace orbit-pdf-wrap');
    node = this.el(node, 'div', 'workspace-split mod-vertical mod-root orbit-pdf-wrap');
    node = this.el(node, 'div', 'workspace-tabs mod-active mod-top orbit-pdf-wrap');
    node = this.el(node, 'div', 'workspace-tab-container orbit-pdf-wrap');
    node = this.el(node, 'div', 'workspace-leaf mod-active orbit-pdf-wrap');
    node = this.el(node, 'div', 'workspace-leaf-content orbit-pdf-wrap', { 'data-type': 'markdown', 'data-mode': 'preview' });
    this.viewContent = this.el(node, 'div', 'view-content orbit-pdf-wrap');

    // Styles come first: callout icons, diagrams and other parts read them while they render.
    await loadLinkedSheets(this.plugin.cssCache);
    if (this.destroyed) return;
    this.root.classList.toggle('print', !!s.usePrintStyles);
    this.copyStyles(!!s.usePrintStyles);

    this.component.load();
    this.noteWidth = this.measureNoteWidth();
    for (let i = 0; i < this.files.length; i++) {
      if (this.destroyed) return;
      await this.renderFile(this.files[i], i);
    }
    await this.settle();
    if (this.destroyed) return;
    // Again, because formulas add their style rules while they render.
    this.copyStyles(!!s.usePrintStyles);
    this.styleKey = String(!!s.usePrintStyles);
    this.prepareContent();
  }

  setTheme(s) {
    const dark = s.theme === 'dark' || (s.theme === 'app' && document.body.classList.contains('theme-dark'));
    this.doc.body.classList.toggle('theme-dark', dark);
    this.doc.body.classList.toggle('theme-light', !dark);
  }

  // Width of the text column in the note view, in CSS pixels.
  measureNoteWidth() {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const readable = this.config('readableLineLength', true);
    if (view) {
      const container = view.containerEl;
      const visible = container.querySelector('.markdown-reading-view .markdown-preview-sizer');
      const source = container.querySelector('.markdown-source-view .cm-sizer');
      for (const candidate of [visible, source]) {
        if (candidate && candidate.offsetParent !== null) {
          const width = candidate.getBoundingClientRect().width;
          if (width > 100) return width;
        }
      }
      if (readable) {
        const preview = container.querySelector('.markdown-preview-view');
        const value = preview ? parseFloat(getComputedStyle(preview).getPropertyValue('--file-line-width')) : NaN;
        if (Number.isFinite(value) && value > 100) return value;
      }
    }
    const fallback = parseFloat(getComputedStyle(document.body).getPropertyValue('--file-line-width'));
    return Number.isFinite(fallback) && fallback > 100 ? fallback : 700;
  }

  config(key, fallback) {
    try {
      const value = this.app.vault.getConfig(key);
      return value === undefined || value === null ? fallback : value;
    } catch (e) {
      return fallback;
    }
  }

  viewClasses() {
    const classes = ['markdown-preview-view', 'markdown-rendered', 'orbit-pdf-view'];
    if (this.config('readableLineLength', true)) classes.push('is-readable-line-width');
    if (this.config('foldHeading', true)) classes.push('allow-fold-headings');
    if (this.config('foldIndent', true)) classes.push('allow-fold-lists');
    if (this.config('showIndentGuide', true)) classes.push('show-indentation-guide');
    if (this.config('rightToLeft', false)) classes.push('rtl');
    if (this.config('propertiesInDocument', 'visible') !== 'hidden') classes.push('show-properties');
    return classes;
  }

  async readMarkdown(file) {
    // Tests and scripts can supply the text of a note instead of reading it.
    if (this.markdownOverride && this.markdownOverride.has(file.path)) return this.markdownOverride.get(file.path);
    let text = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view;
      if (text === null && view instanceof MarkdownView && view.file === file && typeof view.getViewData === 'function') {
        text = view.getViewData(); // newer than the file while the note is being edited
      }
    });
    return text === null ? await this.app.vault.cachedRead(file) : text;
  }

  async renderFile(file, index) {
    const docEl = this.el(this.viewContent, 'div', 'markdown-reading-view orbit-pdf-wrap orbit-pdf-doc', { id: 'orbit-pdf-doc-' + index });
    const viewEl = this.el(docEl, 'div', this.viewClasses().join(' '));
    const markdown = await this.readMarkdown(file);
    const frontmatter = frontmatterOf(markdown);
    for (const cls of cssClassesOf(frontmatter)) viewEl.classList.add(cls);

    const sizer = this.el(viewEl, 'div', 'markdown-preview-sizer markdown-preview-section');
    const pusher = this.el(sizer, 'div', 'markdown-preview-pusher');
    pusher.style.width = '1px';
    pusher.style.height = '0.1px';
    const header = this.el(sizer, 'div', 'mod-header mod-ui');
    const title = this.el(header, 'div', 'inline-title orbit-pdf-title', { role: 'heading', 'aria-level': '1' });
    title.textContent = file.basename;
    if (frontmatter) this.buildProperties(header, frontmatter);

    const existing = new Set(Array.from(sizer.childNodes));
    await MarkdownRenderer.render(this.app, markdown, sizer, file.path, this.component);

    // The reading view puts every block into a "div.el-<tag>". Do the same.
    for (const child of Array.from(sizer.childNodes)) {
      if (existing.has(child)) continue;
      if (child.nodeType === 3 && !child.textContent.trim()) continue;
      if (child.nodeType === 1 && child.tagName === 'DIV' && /(^|\s)el-/.test(child.className)) continue;
      const tag = child.nodeType === 1 ? child.tagName.toLowerCase() : 'p';
      const section = this.doc.createElement('div');
      section.className = 'el-' + tag;
      if (child.nodeType === 1 && child.matches('pre.frontmatter')) section.classList.add('mod-frontmatter', 'mod-ui');
      sizer.insertBefore(section, child);
      section.appendChild(child);
    }
    this.el(sizer, 'div', 'mod-footer mod-ui');
    this.docs.push({ file, index, el: docEl, viewEl, sizer });
  }

  buildProperties(header, frontmatter) {
    const keys = Object.keys(frontmatter).filter((key) => key !== 'position');
    if (!keys.length) return;
    const container = this.el(header, 'div', 'metadata-container orbit-pdf-props', { 'data-property-count': String(keys.length) });
    const heading = this.el(container, 'div', 'metadata-properties-heading');
    this.el(heading, 'div', 'metadata-properties-title').textContent = t("Properties");
    const list = this.el(this.el(container, 'div', 'metadata-content'), 'div', 'metadata-properties');
    const typeManager = this.app.metadataTypeManager;
    const icons = { text: 'lucide-text', multitext: 'lucide-list', number: 'lucide-binary', checkbox: 'lucide-check-square', date: 'lucide-calendar', datetime: 'lucide-clock', tags: 'lucide-tags', aliases: 'lucide-forward' };

    for (const key of keys) {
      const value = frontmatter[key];
      let type = '';
      try {
        const info = typeManager && typeManager.getAssignedWidget ? typeManager.getAssignedWidget(key) : null;
        type = typeof info === 'string' ? info : '';
      } catch (e) { /* guess below */ }
      if (!type) {
        if (key === 'tags' || key === 'aliases') type = key;
        else if (Array.isArray(value)) type = 'multitext';
        else if (typeof value === 'boolean') type = 'checkbox';
        else if (typeof value === 'number') type = 'number';
        else type = 'text';
      }
      const row = this.el(list, 'div', 'metadata-property', { 'data-property-key': key, 'data-property-type': type });
      const keyEl = this.el(row, 'div', 'metadata-property-key');
      const icon = this.el(keyEl, 'span', 'metadata-property-icon');
      try { obsidian.setIcon(icon, icons[type] || 'lucide-text'); } catch (e) { /* no icon */ }
      this.el(keyEl, 'input', 'metadata-property-key-input', { type: 'text', value: key, readonly: '' });
      const valueEl = this.el(row, 'div', 'metadata-property-value');
      if (Array.isArray(value)) {
        const pills = this.el(valueEl, 'div', 'multi-select-container');
        for (const item of value) {
          const pill = this.el(pills, 'div', 'multi-select-pill');
          this.el(pill, 'div', 'multi-select-pill-content').textContent = String(item);
        }
      } else if (typeof value === 'boolean') {
        const box = this.el(valueEl, 'input', 'metadata-input-checkbox', { type: 'checkbox' });
        if (value) box.setAttribute('checked', '');
      } else {
        this.el(valueEl, 'div', 'metadata-input-longtext').textContent = value === null || value === undefined ? '' : String(value);
      }
    }
  }

  // Waits until embeds, formulas, diagrams, code highlighting, images and fonts are ready.
  async settle() {
    const root = this.root;
    const pending = 'span.math:not(.is-loaded), div.math:not(.is-loaded), .internal-embed:not(.is-loaded), '
      + 'pre:not(.frontmatter) > code[class*="language-"]:not(.is-loaded)';
    const started = Date.now();
    let lastCount = -1;
    let unchangedSince = Date.now();
    while (!this.destroyed && Date.now() - started < 12000) {
      await waitQuiet(root, 200, 1500);
      const count = root.querySelectorAll(pending).length;
      if (!count) break;
      if (count !== lastCount) {
        lastCount = count;
        unchangedSince = Date.now();
      } else if (Date.now() - unchangedSince > 1500) {
        break; // what is left will not load, for example a broken embed
      }
    }
    try {
      if (typeof obsidian.finishRenderMath === 'function') await obsidian.finishRenderMath();
    } catch (e) { /* formulas keep the styles they have */ }

    const images = Array.from(root.querySelectorAll('img'));
    for (const img of images) if (img.getAttribute('loading') === 'lazy') img.setAttribute('loading', 'eager');
    await Promise.race([Promise.all(images.map(waitImage)), sleep(10000)]);
  }

  // One-time work on the rendered content: anchors, links, callouts.
  prepareContent() {
    const anchors = new Map(); // file path -> { doc: id, headings: Map }
    for (const entry of this.docs) {
      const headings = new Map();
      let count = 0;
      for (const heading of Array.from(entry.sizer.querySelectorAll('h1, h2, h3, h4, h5, h6'))) {
        if (heading.closest('.markdown-embed, .internal-embed')) continue;
        if (!heading.id) heading.id = 'orbit-pdf-h-' + entry.index + '-' + (count++);
        const key = normalizeHeading(heading.getAttribute('data-heading') || heading.textContent);
        if (key && !headings.has(key)) headings.set(key, heading.id);
      }
      anchors.set(entry.file.path, { doc: entry.el.id, headings });

      // The first block must not start on a new page.
      const first = Array.from(entry.sizer.children).find((child) => !child.classList.contains('mod-ui') && !child.classList.contains('markdown-preview-pusher'));
      if (first) first.classList.add('orbit-pdf-first');
    }

    for (const entry of this.docs) {
      for (const link of Array.from(entry.sizer.querySelectorAll('a.internal-link'))) {
        const linktext = link.getAttribute('data-href') || link.getAttribute('href') || '';
        let parsed = { path: linktext, subpath: '' };
        try { parsed = obsidian.parseLinktext(linktext); } catch (e) { /* keep the raw text */ }
        const target = parsed.path ? this.app.metadataCache.getFirstLinkpathDest(parsed.path, entry.file.path) : entry.file;
        const info = { path: target ? target.path : '', subpath: parsed.subpath || '', anchor: '' };
        const known = target ? anchors.get(target.path) : null;
        if (known) {
          info.anchor = known.doc;
          if (info.subpath && !info.subpath.startsWith('#^')) {
            const last = info.subpath.split('#').filter(Boolean).pop();
            const id = known.headings.get(normalizeHeading(last));
            if (id) info.anchor = id;
          }
        }
        this.linkInfo.set(link, info);
        this.links.push(link);
      }
    }

    this.collapsedCallouts = Array.from(this.root.querySelectorAll('.callout.is-collapsed'));

    // Text and width need a layout before fonts are requested.
    this.root.style.setProperty('width', '700px', 'important');
    this.root.getBoundingClientRect();
    this.root.style.removeProperty('width');
    const firstView = this.docs.length ? this.docs[0].viewEl : this.root;
    this.baseFont = this.win.getComputedStyle(firstView).fontFamily || 'sans-serif';
  }

  copyStyles(keepPrint) {
    const doc = this.doc;
    for (const old of Array.from(doc.head.querySelectorAll('style[data-orbit-pdf-copy]'))) old.remove();
    const sheets = Array.from(document.styleSheets).concat(Array.from(document.adoptedStyleSheets || []));
    for (const sheet of sheets) {
      let css = '';
      try {
        css = sheetCss(sheet, keepPrint, document.baseURI, this.plugin.cssCache);
      } catch (e) {
        console.error('Orbit PDF: a style sheet was skipped', e);
      }
      if (!css) continue;
      const style = doc.createElement('style');
      style.setAttribute('data-orbit-pdf-copy', '');
      style.textContent = css;
      doc.head.insertBefore(style, this.baseStyle);
    }
  }

  probeColor(value) {
    const probe = this.doc.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;color:' + value;
    (this.docs.length ? this.docs[0].viewEl : this.doc.body).appendChild(probe);
    const color = this.win.getComputedStyle(probe).color;
    probe.remove();
    return color;
  }

  optionCss(s) {
    let css = '';
    const family = String(s.fontFamily || '').replace(/[;{}<>]/g, '').trim();
    if (family) css += 'body.orbit-pdf-body { --font-text: ' + family + ', ' + this.baseFont + ' !important; }\n';
    const size = num(s.fontSize, 0);
    if (size > 0) css += 'body.orbit-pdf-body { --font-text-size: ' + clamp(size, 6, 72) + 'px !important; }\n';
    return css;
  }

  // Adds the Chinese, Japanese and Korean fonts to the end of the font lists.
  applyCjkFonts(s) {
    for (const patch of this.fontPatches) {
      if (patch.previous) patch.node.style.setProperty('font-family', patch.previous);
      else patch.node.style.removeProperty('font-family');
    }
    this.fontPatches = [];
    const fonts = cjkFallbackFonts(s.cjkFont);
    if (!fonts) return;
    const marker = fonts.split(',')[0].replace(/["']/g, '').trim().toLowerCase();
    const has = (list) => list.toLowerCase().includes(marker);

    // The font variables of the app cover almost all text.
    const bodyStyle = this.win.getComputedStyle(this.doc.body);
    let css = '';
    for (const name of ['--font-text', '--font-interface', '--font-monospace', '--font-mermaid']) {
      const value = bodyStyle.getPropertyValue(name).trim();
      if (value && !has(value)) css += '  ' + name + ': ' + value + ', ' + fonts + ' !important;\n';
    }
    if (css) this.optionStyle.textContent += 'body.orbit-pdf-body {\n' + css + '}\n';

    // Elements with a font list of their own get the fonts directly.
    const walker = this.doc.createTreeWalker(this.root, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || seen.has(parent) || !CJK_PATTERN.test(node.nodeValue)) continue;
      seen.add(parent);
      const list = this.win.getComputedStyle(parent).fontFamily;
      if (!list || has(list)) continue;
      this.fontPatches.push({ node: parent, previous: parent.style.getPropertyValue('font-family') });
      parent.style.setProperty('font-family', list + ', ' + fonts);
    }
  }

  pageCss(s, g) {
    const now = window.moment ? window.moment() : null;
    const vars = {
      title: this.title,
      date: now ? now.format('YYYY-MM-DD') : new Date().toISOString().slice(0, 10),
      time: now ? now.format('HH:mm') : '',
      vault: this.app.vault.getName(),
    };
    const size = clamp(num(s.hfFontSize, 9), 5, 24);
    const color = this.probeColor('var(--text-muted)');
    const viewEl = this.docs.length ? this.docs[0].viewEl : this.doc.body;
    const font = this.win.getComputedStyle(viewEl).fontFamily || this.baseFont;
    const boxStyle = 'font-family: ' + font + '; font-size: ' + (Math.round(size * 100) / 100) + 'pt; '
      + 'font-weight: 400; font-style: normal; line-height: 1.3; color: ' + color + ';';
    const slots = [
      ['@top-left', s.headerLeft, 'left'], ['@top-center', s.headerCenter, 'center'], ['@top-right', s.headerRight, 'right'],
      ['@bottom-left', s.footerLeft, 'left'], ['@bottom-center', s.footerCenter, 'center'], ['@bottom-right', s.footerRight, 'right'],
    ];
    let css = '@page {\n  size: ' + mm(g.width) + ' ' + mm(g.pageHeight) + ';\n'
      + '  margin: ' + [g.top, g.right, g.bottom, g.left].map(mm).join(' ') + ';\n';
    if (s.pageBackground) css += '  background: ' + this.probeColor('var(--background-primary)') + ';\n';
    for (const [name, template, align] of slots) {
      const content = templateToContent(template, vars);
      if (content) css += '  ' + name + ' { content: ' + content + '; text-align: ' + align + '; ' + boxStyle + ' }\n';
    }
    return css + '}\n';
  }

  // Gives the hidden window the size of the page content, so that media
  // queries and viewport units behave as they will on paper.
  async resizeViewport(width, height) {
    const win = this.win;
    const target = Math.max(100, Math.round(width));
    if (Math.abs(win.innerWidth - target) <= 2) return;
    await new Promise((resolve) => {
      const timer = window.setTimeout(done, 400);
      function done() {
        window.clearTimeout(timer);
        win.removeEventListener('resize', done);
        resolve();
      }
      win.addEventListener('resize', done);
      try {
        win.resizeTo(target, Math.max(100, Math.round(height)));
      } catch (e) {
        done();
      }
    });
  }

  clearFits() {
    for (const node of Array.from(this.root.querySelectorAll('.orbit-pdf-fit'))) {
      node.style.removeProperty('zoom');
      node.classList.remove('orbit-pdf-fit');
    }
  }

  // Shrinks blocks that are wider than the page. Call while the root has the layout width.
  fitWide(s) {
    const shrink = (node, available, needed) => {
      if (available <= 0 || needed <= available + 1) return;
      node.style.setProperty('zoom', String(Math.max(0.2, Math.floor((available / needed) * 1000) / 1000)));
      node.classList.add('orbit-pdf-fit');
    };
    for (const table of Array.from(this.root.querySelectorAll('table'))) {
      if (table.parentElement && !table.parentElement.closest('.orbit-pdf-fit')) {
        shrink(table, table.parentElement.clientWidth, table.offsetWidth);
      }
    }
    for (const block of Array.from(this.root.querySelectorAll('.math-block'))) {
      if (!block.closest('.orbit-pdf-fit')) shrink(block, block.clientWidth, block.scrollWidth);
    }
    if (!s.wrapCode) {
      for (const pre of Array.from(this.root.querySelectorAll('pre:not(.frontmatter)'))) {
        if (!pre.closest('.orbit-pdf-fit')) shrink(pre, pre.clientWidth, pre.scrollWidth);
      }
    }
  }

  updateLinks(s) {
    const vault = encodeURIComponent(this.app.vault.getName());
    for (const link of this.links) {
      const info = this.linkInfo.get(link);
      if (!info) continue;
      if (info.anchor) {
        link.setAttribute('href', '#' + info.anchor);
      } else if (info.path && s.internalLinks === 'obsidian') {
        link.setAttribute('href', 'obsidian://open?vault=' + vault + '&file=' + encodeURIComponent(info.path + info.subpath));
      } else {
        link.removeAttribute('href');
      }
    }
  }

  // Applies the settings to the print window. Cheap: the note is not rendered again.
  async apply(s) {
    if (this.destroyed) return;
    const root = this.root;
    this.setTheme(s);

    const flags = root.classList;
    flags.toggle('print', !!s.usePrintStyles);
    flags.toggle('orbit-pdf-no-title', !s.includeTitle);
    flags.toggle('orbit-pdf-no-props', !s.showProperties);
    flags.toggle('orbit-pdf-wrap-code', !!s.wrapCode);
    flags.toggle('orbit-pdf-avoid', !!s.avoidBreaks);
    flags.toggle('orbit-pdf-single', s.pageSize === 'Single');
    flags.toggle('orbit-pdf-break-h1', s.breakBefore === 'h1' || s.breakBefore === 'h2');
    flags.toggle('orbit-pdf-break-h2', s.breakBefore === 'h2');
    flags.toggle('orbit-pdf-break-hr', s.breakBefore === 'hr');

    for (const callout of this.collapsedCallouts) {
      callout.classList.toggle('is-collapsed', !s.expandCallouts);
      const content = callout.querySelector(':scope > .callout-content');
      if (content) content.style.display = s.expandCallouts ? '' : 'none';
      const fold = callout.querySelector(':scope > .callout-title > .callout-fold');
      if (fold) fold.classList.toggle('is-collapsed', !s.expandCallouts);
    }

    const styleKey = String(!!s.usePrintStyles);
    if (this.styleKey !== styleKey) {
      this.copyStyles(!!s.usePrintStyles);
      this.styleKey = styleKey;
    }
    this.userStyle.textContent = s.customCss || '';
    this.optionStyle.textContent = this.optionCss(s);
    this.applyCjkFonts(s);
    this.updateLinks(s);

    const g = computeGeometry(s, this.noteWidth);
    await this.resizeViewport(g.layoutWidth, (g.height - g.top - g.bottom) * PX_PER_MM / g.scale);
    if (this.destroyed) return;
    root.style.setProperty('width', g.layoutWidth + 'px', 'important');
    root.getBoundingClientRect();
    try {
      await Promise.race([this.doc.fonts.ready, sleep(4000)]);
    } catch (e) { /* print with the fonts that are there */ }
    this.clearFits();
    if (s.fitWide) this.fitWide(s);
    g.pageHeight = g.height;
    if (g.single) {
      const contentMm = root.getBoundingClientRect().height * g.scale / PX_PER_MM;
      g.pageHeight = clamp(contentMm + g.top + g.bottom + 1, 20, MAX_PAGE_MM);
    }
    root.style.removeProperty('width');
    this.pageStyle.textContent = this.pageCss(s, g);
    this.geometry = g;
  }

  // Prints the window to a file. Obsidian's main process does the work.
  print(filepath, s, open) {
    const electron = this.win.require('electron');
    const ipc = electron.ipcRenderer;
    const started = Date.now();
    const options = {
      filepath,
      open: !!open,
      printBackground: true,
      preferCSSPageSize: true,
      scale: this.geometry.scale,
      generateDocumentOutline: !!s.outline,
      generateTaggedPDF: !!s.outline,
    };
    if (s.pageRange) {
      const range = parsePageRange(s.pageRange, 0);
      if (!range.ok) return Promise.reject(new Error('The page range does not fit this document.'));
      if (range.text) options.pageRanges = range.text;
    }
    const headings = s.outline ? this.outlineTitles() : [];
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        ipc.removeListener('print-to-pdf', done);
        reject(new Error('Printing took too long.'));
      }, 180000);
      const done = async () => {
        window.clearTimeout(timer);
        try {
          const stat = fs.statSync(filepath);
          if (!(stat.size > 0 && stat.mtimeMs >= started - 2000)) throw new Error('empty');
        } catch (e) {
          reject(new Error(options.pageRanges
            ? 'The PDF file was not written. Check that the page range fits the document.'
            : 'The PDF file was not written.'));
          return;
        }
        try {
          await repairOutlineTitles(filepath, headings);
        } catch (e) {
          console.error('Orbit PDF: the bookmark titles were left as they are', e);
        }
        resolve(fs.statSync(filepath).size);
      };
      ipc.once('print-to-pdf', done);
      ipc.send('print-to-pdf', options);
    });
  }

  // Text of the headings that are visible, in reading order.
  outlineTitles() {
    const titles = [];
    for (const node of Array.from(this.root.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]'))) {
      if (!node.getClientRects().length) continue;
      const text = node.textContent.replace(/\s+/g, ' ').trim();
      if (text) titles.push(text);
    }
    return titles;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    try { this.component.unload(); } catch (e) { /* already unloaded */ }
    try { if (this.win) this.win.close(); } catch (e) { /* already closed */ }
    this.win = null;
    this.doc = null;
  }
}

// The properties at the top of a note, read from the text that is rendered.
function frontmatterOf(markdown) {
  try {
    const info = obsidian.getFrontMatterInfo(markdown);
    if (!info || !info.exists) return null;
    const data = obsidian.parseYaml(info.frontmatter);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
  } catch (e) {
    return null;
  }
}

function cssClassesOf(frontmatter) {
  if (!frontmatter) return [];
  let raw = [];
  for (const key of Object.keys(frontmatter)) {
    if (/^cssclass(es)?$/i.test(key)) raw = raw.concat(frontmatter[key]);
  }
  return raw
    .filter((item) => typeof item === 'string')
    .flatMap((item) => item.split(/[\s,]+/))
    .filter((item) => item && /^[\w-]+$/.test(item));
}

module.exports = { PrintDocument };
