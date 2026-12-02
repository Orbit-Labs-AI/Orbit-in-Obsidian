import { readFileSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, relative, isAbsolute } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { Marked, Renderer, type Token, type TokenizerAndRendererExtension } from 'marked';
import GithubSlugger from 'github-slugger';
import { decodeHTML } from 'entities';
import markedFootnote from 'marked-footnote';
import katex from 'katex';
import hljs from 'highlight.js';
import { loadImages } from './assets.ts';

const require = createRequire(import.meta.url);
const HTML_ESCAPE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (text: string) => text.replace(/[&<>"']/g, char => HTML_ESCAPE[char] ?? char);
let fontCss: string | undefined;

function localKatexCss() {
  if (fontCss) return fontCss;
  const cssPath = require.resolve('katex/dist/katex.min.css');
  fontCss = readFileSync(cssPath, 'utf8').replace(/url\(([^)]+)\)/g, (_match, raw: string) => {
    const path = raw.replace(/^['"]|['"]$/g, '');
    if (!/^fonts\/[A-Za-z0-9_-]+\.(woff2?|ttf)$/.test(path)) throw new Error('Unexpected bundled font asset.');
    const extension = path.split('.').at(-1);
    return `url(data:font/${extension};base64,${readFileSync(join(dirname(cssPath), path)).toString('base64')})`;
  });
  return fontCss;
}

function safeUrl(value: string, baseDirectory?: string): string | undefined {
  if (!value || /[\u0000-\u001f\u007f]/.test(value)) return undefined;
  if (value.startsWith('#')) return value;
  try {
    const base = baseDirectory ? pathToFileURL(join(resolve(baseDirectory), '_pi_preview_base_')).href : undefined;
    const url = new URL(value, base);
    if (['http:', 'https:', 'mailto:'].includes(url.protocol)) return url.href;
    if (url.protocol === 'file:' && !url.hostname && baseDirectory) {
      const child = relative(resolve(baseDirectory), fileURLToPath(url));
      if (!isAbsolute(child) && child !== '..' && !child.startsWith('../')) return url.href;
    }
    return undefined;
  } catch { return undefined; }
}

function headingText(tokens: Token[]): string {
  return tokens.map(token => {
    if ('tokens' in token && Array.isArray(token.tokens)) return headingText(token.tokens);
    if ('text' in token) return String(token.text);
    return token.raw;
  }).join('');
}

function mathExtensions(render: (source: string, display: boolean) => string): TokenizerAndRendererExtension[] {
  return [{
    name: 'displayMath', level: 'block',
    start: source => /(?:^|\n) {0,3}(?:\$\$|\\\[)/.exec(source)?.index,
    tokenizer(source) {
      const match = /^ {0,3}\$\$[ \t]*(?:\n)?([\s\S]+?)\$\$[ \t]*(?:\n|$)/.exec(source) ??
        /^ {0,3}\\\[[ \t]*(?:\n)?([\s\S]+?)\\\][ \t]*(?:\n|$)/.exec(source);
      return match ? { type: 'displayMath', raw: match[0], text: match[1] } : undefined;
    },
    renderer: token => render(String(token.text), true),
  }, {
    name: 'inlineMath', level: 'inline',
    start: source => /\$|\\\(|\\\[/.exec(source)?.index,
    tokenizer(source) {
      let opening: string | undefined;
      if (source.startsWith('$$')) opening = '$$';
      else if (source.startsWith('\\(')) opening = '\\(';
      else if (source.startsWith('\\[')) opening = '\\[';
      else if (/^\$[^\s$]/.test(source)) opening = '$';
      if (!opening) return undefined;
      let closing = opening;
      if (opening === '\\(') closing = '\\)';
      else if (opening === '\\[') closing = '\\]';
      let end = source.indexOf(closing, opening.length);
      while (end >= 0) {
        let slashes = 0;
        for (let i = end - 1; i >= 0 && source[i] === '\\'; i--) slashes++;
        if (slashes % 2 === 0) break;
        end = source.indexOf(closing, end + closing.length);
      }
      if (end < 0) return undefined;
      const text = source.slice(opening.length, end);
      const after = source.slice(end + closing.length);
      if (!text || /[\n`]/.test(text) || (opening === '$' && (/\s$/.test(text) || /^\d/.test(after) ||
        (/^[A-Z_][A-Z0-9_]*(?:[^A-Za-z0-9_\s])?$/.test(text) && /^[A-Za-z_]/.test(after))))) return undefined;
      return { type: 'inlineMath', raw: source.slice(0, end + closing.length), text };
    },
    renderer: token => render(String(token.text), false),
  }];
}

export function imageReferences(source: string): string[] {
  const parser = new Marked({ gfm: true });
  parser.use({ extensions: mathExtensions(() => '') });
  const urls: string[] = [];
  parser.walkTokens(parser.lexer(source), token => { if (token.type === 'image') urls.push(token.href); });
  return [...new Set(urls)];
}

export function remoteImageHosts(source: string): string[] {
  return [...new Set(imageReferences(source).flatMap(href => {
    try { const url = new URL(href); return url.protocol === 'https:' ? [url.hostname] : []; } catch { return []; }
  }))];
}

/** Self-contained assets; only the bundled, nonce-authorized Mermaid script runs. */
export function buildPreviewHtml(source: string, title = 'Pi · Markdown preview', images = new Map<string, string>(), baseDirectory?: string): string {
  if (Buffer.byteLength(source, 'utf8') > 256_000) throw new Error('Preview is limited to 256 KB of Markdown.');
  const outline: Array<{ id: string; depth: number; title: string }> = [];
  const slugger = new GithubSlugger();
  slugger.slug('footnote-label');
  let formulaCount = 0;
  let diagramCount = 0;
  let embeddedBytes = 0;
  const math = (tex: string, display: boolean) => {
    let rendered: string;
    try {
      if (++formulaCount > 128 || tex.length > 8192) throw new Error('Formula limit');
      rendered = katex.renderToString(tex.trim(), {
        displayMode: display, output: 'htmlAndMathml', throwOnError: true,
        trust: false, strict: 'ignore', maxExpand: 1000, maxSize: 50, macros: {},
      });
    } catch {
      rendered = `<code class="math-source">${escape(tex)}</code>`;
    }
    return display ? `<figure class="equation"><figcaption>Equation</figcaption>${rendered}</figure>\n` : rendered;
  };
  const parser = new Marked({ gfm: true, breaks: false, async: false });
  parser.use(markedFootnote({ headingClass: '', refMarkers: true }));
  parser.use({ extensions: mathExtensions(math), renderer: {
    html: ({ text }) => escape(text),
    heading({ tokens, depth }) {
      const title = decodeHTML(headingText(tokens));
      const id = slugger.slug(title) || slugger.slug('section');
      outline.push({ id, depth, title });
      return `<h${depth} id="${id}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
    code({ text, lang }) {
      const language = lang?.trim().split(/\s+/)[0] ?? '';
      if (language.toLowerCase() === 'math') return math(text, true);
      if (language.toLowerCase() === 'mermaid' && diagramCount++ < 24 && text.length <= 50_000) {
        return `<figure class="diagram"><figcaption>Mermaid</figcaption><div data-mermaid><pre>${escape(text)}</pre></div><details><summary>Diagram source</summary><pre><code>${escape(text)}</code></pre></details></figure>`;
      }
      let highlighted = escape(text);
      if (language && hljs.getLanguage(language) && text.length <= 64_000) {
        try { highlighted = hljs.highlight(text, { language, ignoreIllegals: true }).value; } catch { /* Preserve literal code. */ }
      }
      return `<section class="code-block"><div class="block-label">${escape(language || 'Code')}</div><pre><code>${highlighted}</code></pre></section>\n`;
    },
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      const url = safeUrl(href, baseDirectory);
      if (!url) return text;
      const target = url.startsWith('#') ? '' : ' target="_blank"';
      return `<a href="${escape(url)}" rel="noreferrer noopener"${target}>${text}</a>`;
    },
    image({ href, text }) {
      const data = images.get(href);
      if (data && embeddedBytes + data.length <= 24 * 1024 * 1024 && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) {
        embeddedBytes += data.length;
        return `<span class="image-frame"><img src="${data}" alt="${escape(text)}" loading="lazy"><span class="image-caption">${escape(text)}</span></span>`;
      }
      const url = safeUrl(href, baseDirectory);
      const label = `Image: ${escape(text || 'untitled')}`;
      return `<span class="image-placeholder">${url ? `<a href="${escape(url)}" target="_blank" rel="noreferrer noopener">${label}</a>` : label} <small>(unavailable, unsupported, or not approved)</small></span>`;
    },
    table(token) { return `<div class="table-wrap">${Renderer.prototype.table.call(this, token)}</div>`; },
  } });
  const body = parser.parse(source, { async: false });
  const toc = outline.length > 1 ? `<nav class="toc" aria-label="Document outline"><strong>CONTENTS</strong>${outline.map(item =>
    `<a class="level-${item.depth}" href="#${item.id}">${escape(item.title)}</a>`).join('')}</nav>` : '';
  const nonce = randomBytes(24).toString('base64');
  const scripts = diagramCount ? [readFileSync(require.resolve('mermaid/dist/mermaid.min.js'), 'utf8'), MERMAID_RUN]
    .map(script => `<script nonce="${nonce}" src="data:application/javascript;base64,${Buffer.from(script).toString('base64')}"></script>`).join('') : '';
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="referrer" content="no-referrer"><title>${escape(title)}</title><style>${formulaCount ? localKatexCss() : ''}\n${CSS}</style></head><body><header class="page-header"><span>PI / RICH MARKDOWN</span><small>Private local preview · no external browser requests</small></header><div class="layout">${toc}<main class="paper">${body}</main></div>${scripts}</body></html>`;
}

/** Private, short-lived local files; explicit preview command only. */
export class PreviewStore {
  private paths = new Set<string>();
  private closed = false;
  private controller = new AbortController();
  async create(source: string, title?: string, options: { cwd?: string; remote?: boolean } = {}): Promise<string> {
    if (this.closed) throw new Error('Preview session has ended.');
    if (Buffer.byteLength(source, 'utf8') > 256_000) throw new Error('Preview is limited to 256 KB of Markdown.');
    const images = options.cwd ? await loadImages(imageReferences(source), {
      cwd: options.cwd, remote: options.remote, signal: this.controller.signal,
    }) : new Map<string, string>();
    if (this.closed) throw new Error('Preview session has ended.');
    const html = buildPreviewHtml(source, title, images, options.cwd);
    const directory = await mkdtemp(join(tmpdir(), 'pi-rich-preview-'));
    if (this.closed) { await rm(directory, { recursive: true, force: true }); throw new Error('Preview session has ended.'); }
    this.paths.add(directory);
    const path = join(directory, 'index.html');
    try {
      await writeFile(path, html, { mode: 0o600, flag: 'wx' });
      if (this.closed) throw new Error('Preview session has ended.');
      while (this.paths.size > 8) {
        const oldest = this.paths.values().next().value;
        if (oldest === undefined) break;
        this.paths.delete(oldest);
        await rm(oldest, { recursive: true, force: true });
      }
      if (this.closed) throw new Error('Preview session has ended.');
      return path;
    } catch (error) {
      this.paths.delete(directory);
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  }
  async dispose() {
    this.closed = true;
    this.controller.abort();
    await Promise.all([...this.paths].map(path => rm(path, { recursive: true, force: true })));
    this.paths.clear();
  }
}

const MERMAID_RUN = String.raw`
(async () => {
  mermaid.initialize({startOnLoad:false, securityLevel:'strict', suppressErrorRendering:true,
    maxTextSize:50000, maxEdges:500, theme:matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default',
    flowchart:{htmlLabels:false, useMaxWidth:true}});
  const diagrams = [...document.querySelectorAll('[data-mermaid]')];
  for (const [index, node] of diagrams.entries()) {
    const source = node.textContent;
    try {
      if (/%%\{|^---\s*$/m.test(source)) throw new Error('Configuration directives are not enabled.');
      const result = await mermaid.render('pi-diagram-' + index, source);
      node.innerHTML = result.svg;
      node.dataset.rendered = 'true';
    } catch {
      const message = document.createElement('p');
      message.className = 'diagram-error';
      message.textContent = 'Diagram could not be rendered safely. Original source is shown below.';
      node.prepend(message);
      node.dataset.rendered = 'error';
    }
  }
  document.documentElement.dataset.diagramsReady = 'true';
})();`;

const CSS = `
:root{color-scheme:light dark;--bg:#f4f6fa;--paper:#fff;--fg:#243047;--muted:#63708a;--line:#dce3ee;--accent:#375bd2;--code:#f5f7fb;--math:#f7f9fe}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}.page-header{max-width:1280px;margin:32px auto 20px;padding:0 24px;display:flex;justify-content:space-between;gap:16px;color:var(--muted);font-size:12px;letter-spacing:.09em}.page-header small{letter-spacing:0}.layout{max-width:1280px;margin:0 auto 72px;padding:0 24px;display:flex;gap:36px;align-items:flex-start}.paper{min-width:0;flex:1;background:var(--paper);padding:42px 52px;border:1px solid var(--line);border-radius:16px;box-shadow:0 8px 32px #15244008}.toc{width:220px;flex-shrink:0;position:sticky;top:24px;max-height:90vh;overflow:auto;font-size:13px;padding:14px 0}.toc strong{font-size:10px;letter-spacing:.12em;color:var(--muted)}.toc a{display:block;padding:5px 0;color:var(--muted);text-decoration:none;line-height:1.5}.toc .level-2{padding-left:10px}.toc .level-3{padding-left:20px}.toc .level-4{padding-left:30px}.toc .level-5{padding-left:40px}.toc .level-6{padding-left:50px}
h1,h2,h3,h4,h5,h6{line-height:1.3;scroll-margin-top:24px}h1{font-size:2.3rem;letter-spacing:-.045em;margin:0 0 28px;padding-bottom:20px;border-bottom:3px double var(--line)}h2{font-size:1.65rem;letter-spacing:-.025em;margin:40px 0 18px;padding-bottom:10px;border-bottom:1px solid var(--line)}h3{font-size:1.3rem;margin:30px 0 14px}h4{font-size:1.12rem;margin:24px 0 12px}h5{font-size:.98rem;margin:20px 0 10px;letter-spacing:.04em}h6{font-size:.9rem;margin:18px 0 10px;color:var(--muted)}p{margin:14px 0}a{color:var(--accent)}ul,ol{padding-left:1.7em}li{padding-left:.15em;margin:.25em 0}li>ul,li>ol{margin:.3em 0}.task-list-item{list-style:none}input[type=checkbox]{accent-color:var(--accent);margin-right:.5em}blockquote{margin:20px 0;padding:3px 20px;border-left:3px solid var(--accent);background:var(--math);color:var(--muted)}hr{height:1px;border:0;background:var(--line);margin:32px 0}code,pre{font-family:ui-monospace,"SFMono-Regular",Menlo,Consolas,monospace;font-size:.88em}p code,li code,td code{background:var(--code);padding:.17em .35em;border-radius:4px}.code-block{border:1px solid var(--line);border-radius:9px;overflow:hidden;margin:22px 0;background:var(--code)}.block-label{padding:8px 16px;border-bottom:1px solid var(--line);color:var(--muted);font:11px/1.5 ui-monospace,monospace}.code-block pre{margin:0;padding:18px 20px;line-height:1.65;overflow-x:auto;tab-size:4}.code-block code{font-size:1em;white-space:pre}.equation{margin:24px 0;padding:14px 24px 20px;background:var(--math);border:1px solid var(--line);border-radius:9px;overflow-x:auto}.equation figcaption{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin-bottom:12px}.equation .katex-display{margin:.4em 0}.math-source{white-space:pre-wrap;overflow-wrap:anywhere}.table-wrap{overflow:auto;margin:22px 0}table{border-collapse:collapse;font-size:.94em;min-width:55%}th,td{padding:9px 14px;border:1px solid var(--line)}th{background:var(--code);font-weight:600}.image-placeholder{display:inline-block;border:1px dashed var(--line);border-radius:6px;padding:12px;color:var(--muted)}.image-placeholder small{font-size:11px}.image-frame{display:inline-flex;flex-direction:column;max-width:100%;margin:18px 0;border:1px solid var(--line);border-radius:9px;overflow:hidden}.image-frame img{max-width:100%;height:auto;object-fit:contain}.image-caption{font-size:12px;color:var(--muted);padding:8px 14px}.diagram{margin:24px 0;padding:16px 22px;border:1px solid var(--line);border-radius:9px;background:var(--math);overflow:auto}.diagram figcaption{font-size:10px;text-transform:uppercase;letter-spacing:.12em;color:var(--muted);margin-bottom:16px}.diagram svg{max-width:100%;height:auto}.diagram pre{overflow:auto;white-space:pre}.diagram details{margin-top:12px;color:var(--muted);font-size:12px}.diagram-error{color:#c15c48}.footnotes{border-top:1px solid var(--line);margin-top:32px;font-size:.88em}.hljs-keyword,.hljs-selector-tag,.hljs-literal{color:#8b40b5}.hljs-string,.hljs-regexp{color:#287958}.hljs-number,.hljs-built_in{color:#b35c1b}.hljs-comment,.hljs-quote{color:var(--muted);font-style:italic}.hljs-title,.hljs-function,.hljs-type{color:var(--accent)}.hljs-attr,.hljs-attribute{color:#96621f}
@media(prefers-color-scheme:dark){:root{--bg:#0d1119;--paper:#151c29;--fg:#dce4f2;--muted:#8d9ab1;--line:#2b374b;--accent:#8caaff;--code:#101722;--math:#121d30}.hljs-keyword,.hljs-literal{color:#d7a2fa}.hljs-string{color:#9dd8ab}.hljs-number,.hljs-built_in{color:#edbd88}.hljs-attr{color:#e6c68b}}
@media(max-width:900px){.layout{display:block}.toc{position:static;width:auto;max-height:220px;margin-bottom:20px}.paper{padding:28px 24px}.page-header{flex-wrap:wrap}}@media print{body{background:#fff}.toc,.page-header{display:none}.paper{border:0;box-shadow:none;padding:0}.layout{display:block}.code-block,.equation{break-inside:avoid}}
`;
