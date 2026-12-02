import { spawn } from 'node:child_process';
import { access, chmod, mkdtemp, open, readFile, realpath, rm, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { connect } from 'puppeteer-core';
import { cameraGeometry } from './visual-geometry.mjs';
import { authorizedRaster, frameFromPng, visualRequest, VISUAL_ERROR } from './visual-raster.mjs';

export const BROWSER_LIMITS = Object.freeze({
  launchMs: 10_000, renderMs: 15_000, closeMs: 1500, idleMs: 30_000,
  sourceChars: 64_000, edges: 1000, vectorPrimitives: 1000, domNodes: 20_000,
  svgChars: 1_000_000, layoutEntries: 16, layoutBytes: 4_000_000,
  bundleBytes: 16_000_000, pipeBytes: 32_000_000, naturalSide: 10_000_000,
});
const fail = () => { throw new Error(VISUAL_ERROR); };
const require = createRequire(import.meta.url);
const boundedMs = (value, maximum) => Number.isFinite(value) ? Math.max(1, Math.min(maximum, value)) : maximum;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function deadline(promise, ms) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(VISUAL_ERROR)), ms); })]); }
  finally { clearTimeout(timer); }
}

/** Fixed installed locations only. No PATH lookup, shell, download or installer. */
export async function discoverBrowser(explicit = process.env.RICH_MARKDOWN_BROWSER) {
  if (explicit !== undefined && (typeof explicit !== 'string' || !isAbsolute(explicit) || /[\x00-\x1f\x7f]/.test(explicit))) fail();
  const candidates = explicit === undefined ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    join(homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    '/opt/google/chrome/chrome', '/usr/lib/chromium/chromium', '/usr/lib64/chromium-browser/chromium-browser',
    '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/opt/homebrew/bin/chromium', '/usr/local/bin/chromium',
  ] : [explicit];
  for (const path of candidates) {
    try {
      const canonical = await realpath(path);
      if (!(await stat(canonical)).isFile()) continue;
      await access(canonical, constants.X_OK);
      // Shell launchers can fork and orphan a different browser PID. Only a
      // native executable can be the child whose identity the watchdog owns.
      const handle = await open(canonical, 'r');
      let signature;
      try { const header = Buffer.alloc(4); await handle.read(header, 0, 4, 0); signature = header.toString('hex'); }
      finally { await handle.close(); }
      if (!['7f454c46', 'cffaedfe', 'cefaedfe', 'feedfacf', 'feedface', 'cafebabe', 'bebafeca', 'cafebabf', 'bfbafeca'].includes(signature)) continue;
      return canonical;
    } catch { /* Missing hosts are a fixed error, never a path-bearing diagnostic. */ }
  }
  throw new Error('An installed Chrome or Chromium browser is required.');
}

/** The pipe transport has no listening socket and never exposes a DevTools URL. */
class ChromePipe {
  constructor(child) {
    this.input = child.stdio[3];
    this.output = child.stdio[4];
    this.parts = [];
    this.bytes = 0;
    this.output.on('data', chunk => {
      let start = 0;
      while (start < chunk.length) {
        const end = chunk.indexOf(0, start);
        const part = chunk.subarray(start, end < 0 ? chunk.length : end);
        this.bytes += part.length;
        if (this.bytes > BROWSER_LIMITS.pipeBytes) { this.close(); return; }
        this.parts.push(part);
        if (end < 0) break;
        const message = Buffer.concat(this.parts, this.bytes).toString('utf8');
        this.parts = [];
        this.bytes = 0;
        this.onmessage?.(message);
        start = end + 1;
      }
    });
    this.input.on('error', () => this.close());
    this.output.on('error', () => this.close());
    this.output.on('close', () => this.close());
  }
  send(message) {
    if (this.closed || this.input.writableLength + Buffer.byteLength(message) + 1 > BROWSER_LIMITS.pipeBytes) fail();
    this.input.write(message + '\0');
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.parts = [];
    this.bytes = 0;
    this.input.destroy();
    this.output.destroy();
    this.onclose?.();
  }
}

/** Reject active resource syntax, not Mermaid's normal shape/label grammar.
 * Secure config keys are additionally pinned recursively by Mermaid itself. */
export function safeMermaidSource(source) {
  if (typeof source !== 'string' || !source.trim() || source.length > BROWSER_LIMITS.sourceChars ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(source) ||
      /<\s*\/?\s*(?:script|iframe|object|embed|style|link|img|image|video|audio|source|svg|math|a|input|button|form|meta|base)\b/i.test(source) ||
      /\bon[a-z]+\s*=|(?:javascript|vbscript|file|blob|data)\s*:|@import\b|@font-face\b|url\s*\(/i.test(source) ||
      /(?:^|[;\n])\s*(?:click|callback|link)\s/i.test(source) ||
      /\b(?:img|icon)\s*:/i.test(source)) fail();
  return source;
}

/** Worker-local, serial browser and bounded source-SVG LRU. No process at construction. */
export class VisualBrowser {
  constructor(options = {}) {
    this.options = options;
    this.launchMs = boundedMs(options.launchMs, BROWSER_LIMITS.launchMs);
    this.renderMs = boundedMs(options.renderMs, BROWSER_LIMITS.renderMs);
    this.idleMs = boundedMs(options.idleMs, BROWSER_LIMITS.idleMs);
    this.closeMs = boundedMs(options.closeMs, BROWSER_LIMITS.closeMs);
    this.layouts = new Map();
    this.layoutBytes = 0;
    this.hits = 0;
    this.typesets = 0;
    this.starts = 0;
    this.denied = 0;
    this.busy = false;
    this.disposed = false;
  }
  status() {
    return { running: Boolean(this.browser), busy: this.busy, disposed: this.disposed,
      layouts: this.layouts.size, layoutBytes: this.layoutBytes, hits: this.hits,
      typesets: this.typesets, starts: this.starts, denied: this.denied, limits: { ...BROWSER_LIMITS } };
  }
  async launch() {
    if (this.closing) await this.closing;
    if (this.disposed) fail();
    if (this.browser?.connected) return;
    if (this.child) await this.closeBrowser();
    if (this.disposed) fail();
    const launch = async () => {
      const executable = await discoverBrowser(this.options.executablePath);
      if (this.disposed || this.cancelled) fail();
      const profile = await mkdtemp(join(tmpdir(), 'pi-rich-visual-'));
      if (this.disposed || this.cancelled) { await rm(profile, { recursive: true, force: true }); fail(); }
      this.profile = profile;
      await chmod(profile, 0o700);
      if (this.disposed || this.cancelled) fail();
      // No --no-sandbox or --disable-setuid-sandbox. HOME is private too: even
      // browser-owned caches/crash artifacts must not use the user's profile.
      const child = spawn(executable, [
        '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`,
        '--no-first-run', '--no-default-browser-check', '--disable-extensions',
        '--disable-background-networking', '--disable-component-update', '--disable-sync',
        '--disable-default-apps', '--disable-domain-reliability', '--disable-breakpad',
        '--disable-crash-reporter', '--metrics-recording-only', '--no-pings',
        '--password-store=basic', '--use-mock-keychain', '--disable-features=MediaRouter,OptimizationHints,Translate',
        '--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=direct://', '--proxy-bypass-list=*',
        '--js-flags=--max-old-space-size=256', 'about:blank',
      ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
        env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: profile, TMPDIR: profile, LANG: 'en_US.UTF-8' } });
      this.child = child;
      this.starts++;
      child.on('error', () => {});
      this.exited = new Promise(resolve => { child.once('exit', resolve); child.once('error', resolve); });
      this.exited.then(() => {
        // Unexpected exits also remove their private profile. Normal close owns
        // the same idempotent cleanup, and a replacement waits for that barrier.
        if (this.child === child && !this.closing) void this.closeBrowser();
      });
      if (!child.pid) fail();
      // Publish ownership immediately after spawn, BEFORE connecting or waiting
      // for Chrome. The parent acknowledges its independent PID identity check.
      await this.options.onBrowser?.({ pid: child.pid, profile });
      if (this.disposed || this.cancelled || child.exitCode !== null || child.signalCode !== null) fail();
      this.transport = new ChromePipe(child);
      const browser = await connect({ transport: this.transport, protocolTimeout: this.renderMs,
        defaultViewport: { width: 1024, height: 768, deviceScaleFactor: 1 } });
      if (this.disposed || this.cancelled) { await browser.close().catch(() => {}); fail(); }
      this.browser = browser;
      browser.on('disconnected', () => { if (this.browser === browser && !this.closing) void this.closeBrowser(); });
      this.context = await browser.createBrowserContext({ downloadBehavior: { policy: 'deny' } });
      await this.context.overridePermissions('http://invalid.invalid', []);
      this.page = await this.context.newPage();
      this.page.setDefaultTimeout(this.renderMs);
      this.page.setDefaultNavigationTimeout(this.renderMs);
      await this.page.setRequestInterception(true);
      this.page.on('request', request => { this.denied++; void request.abort('blockedbyclient').catch(() => {}); });
      this.page.on('dialog', dialog => { void dialog.dismiss().catch(() => {}); });
      this.page.on('popup', popup => { void popup.close().catch(() => {}); });
      const client = await this.page.createCDPSession();
      await client.send('Network.enable');
      await client.send('Network.setBlockedURLs', { urls: ['*'] });
      await client.send('Page.setDownloadBehavior', { behavior: 'deny' });
      await client.detach();
      const nonce = randomBytes(24).toString('base64');
      await this.page.setContent(`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'"><style>html,body{margin:0;overflow:hidden;background:transparent}*{animation:none!important;transition:none!important}#stage{width:1024px;height:768px;overflow:hidden}#stage>div>svg{max-width:1024px!important;max-height:768px!important}</style></head><body><div id="stage"></div></body></html>`);
      const path = require.resolve('mermaid/dist/mermaid.min.js');
      let metadata;
      try {
        metadata = JSON.parse(await readFile(require.resolve('mermaid/package.json'), 'utf8'));
      } catch {
        fail();
      }
      if (metadata.version !== '12.2.0' || (await stat(path)).size > BROWSER_LIMITS.bundleBytes) fail();
      const bundle = await readFile(path, 'utf8');
      // Only the local pinned full bundle is code. Source text is never put in
      // an HTML string or interpolated into JavaScript.
      await this.page.evaluate(({ bundle, nonce }) => {
        // No untrusted callbacks are bound, but also deny popup creation at the
        // page boundary so a future renderer cannot race target interception.
        Object.defineProperty(globalThis, 'open', { value: () => null, writable: false, configurable: false });
        document.addEventListener('click', event => event.preventDefault(), true);
        document.addEventListener('submit', event => event.preventDefault(), true);
        const script = document.createElement('script');
        script.nonce = nonce;
        script.textContent = bundle;
        document.head.append(script);
        script.remove();
      }, { bundle, nonce });
    };
    this.cancelled = false;
    try { await deadline(launch(), this.launchMs); }
    catch { this.cancelled = true; await this.closeBrowser(); fail(); }
  }
  async render(input) {
    const request = visualRequest(input);
    if (this.busy || this.disposed) fail();
    if (request.kind === 'mermaid') safeMermaidSource(request.source);
    this.busy = true;
    clearTimeout(this.idleTimer);
    try {
      return await deadline((async () => {
        await this.launch();
        if (request.kind === 'image') return await this.webp(request);
        return await this.diagram(request);
      })(), this.renderMs);
    } catch {
      this.cancelled = true;
      // A parser/layout timeout must not leave script execution running behind
      // another job. Close the browser, not merely the Puppeteer promise.
      await this.closeBrowser();
      fail();
    } finally {
      this.busy = false;
      if (!this.disposed && this.browser) {
        this.idleTimer = setTimeout(() => { void this.closeBrowser(); }, this.idleMs);
        this.idleTimer.unref();
      }
    }
  }
  async diagram(request) {
    const key = createHash('sha256').update(request.theme + '\0' + request.source).digest('hex');
    let layout = this.layouts.get(key);
    if (layout) {
      this.layouts.delete(key);
      this.layouts.set(key, layout);
      this.hits++;
    } else {
      this.typesets++;
      await this.page.setViewport({ width: 1024, height: 768, deviceScaleFactor: 1 });
      layout = await this.page.evaluate(async ({ source, theme, limits }) => {
        const mermaid = globalThis.mermaid;
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', logLevel: 5,
          maxTextSize: limits.sourceChars, maxEdges: limits.edges, suppressErrorRendering: true,
          theme: theme === 'dark' ? 'dark' : 'default', fontFamily: 'Arial, sans-serif',
          deterministicIds: true, deterministicIDSeed: 'rich-visual',
          themeCSS: '', dompurifyConfig: {},
          secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges',
            'suppressErrorRendering', 'dompurifyConfig', 'themeCSS', 'fontFamily', 'altFontFamily',
            'themeVariables', 'logLevel', 'deterministicIds', 'deterministicIDSeed'] });
        const stage = document.getElementById('stage');
        stage.style.width = '1024px';
        stage.style.height = '768px';
        stage.replaceChildren();
        const rendered = await mermaid.render('richVisualDiagram', source, stage);
        // Never call bindFunctions, registerIconPacks, callbacks or plugins.
        if (rendered.diagramType === 'error' || rendered.svg.length > limits.svgChars) throw new Error('Invalid visual.');
        // Mermaid serializes foreignObject's HTML with HTML void tags (for
        // example <br>, not XML <br/>). An inert DOMParser document preserves
        // those labels without executing scripts or loading any resources.
        const parsed = new DOMParser().parseFromString(rendered.svg, 'text/html');
        const svg = parsed.body.firstElementChild;
        if (!svg || svg.localName !== 'svg' || parsed.body.childElementCount !== 1 ||
            svg.querySelectorAll('*').length > limits.domNodes ||
            svg.querySelectorAll('path,line,polyline').length > limits.vectorPrimitives) throw new Error('Invalid visual.');
        // Defense in depth after Mermaid's strict DOMPurify pass. Keep HTML
        // labels/foreignObject, titles and local marker references intact.
        for (const node of svg.querySelectorAll('script,iframe,object,embed,image,img,video,audio,source,link,meta,base,form,input,button,animate,animateMotion,animateTransform,set')) node.remove();
        for (const node of [svg, ...svg.querySelectorAll('*')]) {
          for (const attr of Array.from(node.attributes)) {
            if (/^on/i.test(attr.name) || /^(?:href|xlink:href|src|action|formaction)$/i.test(attr.name) && !/^#[\w:.-]+$/.test(attr.value)) node.removeAttribute(attr.name);
          }
        }
        const original = svg.viewBox.baseVal;
        const originalBox = [original.x, original.y, original.width, original.height];
        svg.setAttribute('width', '1024');
        svg.setAttribute('height', '768');
        svg.style.cssText = 'display:block;max-width:none;width:1024px;height:768px;overflow:hidden';
        stage.replaceChildren(document.importNode(svg, true));
        const live = stage.firstElementChild;
        await document.fonts.ready;
        const boxes = [originalBox];
        const bbox = live.getBBox();
        boxes.push([bbox.x, bbox.y, bbox.width, bbox.height]);
        // Root getBBox normally includes these; explicitly union transformed
        // foreignObject/text bounds for diagrams whose declared viewBox clips a
        // title or whose HTML labels extend beyond an intermediate group box.
        const inverse = live.getScreenCTM().inverse();
        for (const node of live.querySelectorAll('foreignObject,text')) {
          const rect = node.getBoundingClientRect();
          const a = new DOMPoint(rect.left, rect.top).matrixTransform(inverse);
          const b = new DOMPoint(rect.right, rect.bottom).matrixTransform(inverse);
          boxes.push([a.x, a.y, b.x - a.x, b.y - a.y]);
        }
        const valid = boxes.filter(box => box.every(Number.isFinite) && box[2] > 0 && box[3] > 0);
        if (!valid.length) throw new Error('Invalid visual.');
        const x = Math.min(...valid.map(b => b[0])) - 8, y = Math.min(...valid.map(b => b[1])) - 8;
        const width = Math.max(...valid.map(b => b[0] + b[2])) + 8 - x;
        const height = Math.max(...valid.map(b => b[1] + b[3])) + 8 - y;
        if (width > limits.naturalSide || height > limits.naturalSide) throw new Error('Invalid visual.');
        const result = { svg: live.outerHTML, x, y, width, height, type: rendered.diagramType };
        if (result.svg.length > limits.svgChars) throw new Error('Invalid visual.');
        stage.replaceChildren();
        return result;
      }, { source: request.source, theme: request.theme, limits: BROWSER_LIMITS });
      if (this.cancelled || this.disposed) fail();
      if (!layout || typeof layout.svg !== 'string') fail();
      layout.bytes = layout.svg.length * 2;
      this.layouts.set(key, layout);
      this.layoutBytes += layout.bytes;
      while (this.layouts.size > BROWSER_LIMITS.layoutEntries || this.layoutBytes > BROWSER_LIMITS.layoutBytes) {
        const oldest = this.layouts.keys().next().value;
        this.layoutBytes -= this.layouts.get(oldest).bytes;
        this.layouts.delete(oldest);
      }
    }
    const view = cameraGeometry(layout.width, layout.height, request.widthPx, request.heightPx,
      request.zoom, request.centerX, request.centerY);
    await this.page.setViewport({ width: request.widthPx, height: request.heightPx, deviceScaleFactor: 1 });
    await this.page.evaluate(({ svg, x, y, view }) => {
      const stage = document.getElementById('stage');
      const parsed = new DOMParser().parseFromString(svg, 'text/html');
      const root = parsed.body.firstElementChild;
      // The SVG camera changes, never a huge CSS surface or scaled screenshot.
      root.setAttribute('viewBox', `${x - view.x / view.scale} ${y - view.y / view.scale} ${view.widthPx / view.scale} ${view.heightPx / view.scale}`);
      root.setAttribute('preserveAspectRatio', 'none');
      root.setAttribute('width', String(view.widthPx));
      root.setAttribute('height', String(view.heightPx));
      root.style.cssText = `display:block;max-width:none;width:${view.widthPx}px;height:${view.heightPx}px;overflow:hidden`;
      stage.style.width = `${view.widthPx}px`;
      stage.style.height = `${view.heightPx}px`;
      stage.replaceChildren(document.importNode(root, true));
    }, { svg: layout.svg, x: layout.x, y: layout.y, view });
    const png = await this.page.screenshot({ type: 'png', omitBackground: true, captureBeyondViewport: false });
    await this.page.evaluate(() => document.getElementById('stage').replaceChildren());
    return frameFromPng(png, request, view);
  }
  async webp(request) {
    const source = authorizedRaster(request.source);
    if (source.mime !== 'image/webp') fail();
    const view = cameraGeometry(source.widthPx, source.heightPx, request.widthPx, request.heightPx,
      request.zoom, request.centerX, request.centerY);
    // Blob bytes go directly to the local decoder, not a blob: URL or request.
    const data = await this.page.evaluate(async ({ base64, width, height, view }) => {
      const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }));
      try {
        if (bitmap.width !== width || bitmap.height !== height) throw new Error('Invalid raster.');
        const canvas = document.createElement('canvas');
        canvas.width = view.widthPx;
        canvas.height = view.heightPx;
        canvas.getContext('2d').drawImage(bitmap, view.x, view.y, width * view.scale, height * view.scale);
        return canvas.toDataURL('image/png').slice('data:image/png;base64,'.length);
      } finally { bitmap.close(); }
    }, { base64: source.bytes.toString('base64'), width: source.widthPx, height: source.heightPx, view });
    if (data.length > 2_666_668) fail();
    return frameFromPng(Buffer.from(data, 'base64'), request, view);
  }
  closeBrowser() {
    if (this.closing) return this.closing;
    clearTimeout(this.idleTimer);
    const closing = (async () => {
      const browser = this.browser, child = this.child, profile = this.profile;
      this.browser = undefined;
      this.page = undefined;
      this.context = undefined;
      if (browser) await deadline(browser.close().catch(() => {}), this.closeMs).catch(() => {});
      if (child && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        await Promise.race([this.exited, wait(250)]);
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        await deadline(this.exited, this.closeMs).catch(() => {});
      }
      this.transport?.close();
      this.transport = undefined;
      this.child = undefined;
      this.profile = undefined;
      if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {});
      if (child?.pid && (child.exitCode !== null || child.signalCode !== null)) await this.options.onBrowserClosed?.({ pid: child.pid });
    })();
    this.closing = closing;
    const settled = () => { if (this.closing === closing) this.closing = undefined; };
    void closing.then(settled, settled);
    return closing;
  }
  async dispose() {
    this.disposed = true;
    this.cancelled = true;
    this.layouts.clear();
    this.layoutBytes = 0;
    await this.closeBrowser();
  }
}
