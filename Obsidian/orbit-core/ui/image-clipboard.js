'use strict';

const CONVERTIBLE_MIME = Object.freeze({
  svg: 'image/svg+xml',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  tiff: 'image/tiff',
  tif: 'image/tiff',
});

const MAX_CANVAS_DIM = 4096;
const MAX_CANVAS_PIXELS = 16777216;
const SVG_NS = 'http://www.w3.org/2000/svg';
const COPY_ICONS = new Set(['lucide-copy', 'copy']);

const SVG_STYLE_PROPS = Object.freeze([
  'fill', 'fill-opacity', 'fill-rule',
  'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stop-color', 'stop-opacity',
  'color', 'opacity', 'visibility', 'display',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'word-spacing',
  'text-anchor', 'dominant-baseline', 'rx', 'ry',
]);

const HTML_STYLE_PROPS = Object.freeze([
  'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'font-style',
  'line-height', 'text-align', 'white-space', 'word-break', 'overflow-wrap',
  'padding', 'margin', 'border', 'border-radius', 'box-sizing', 'display', 'opacity',
]);

const STRIP_ROOT_STYLE = Object.freeze([
  'transform', 'transform-origin', 'position', 'top', 'left', 'right', 'bottom',
  'max-width', 'max-height', 'min-width', 'min-height', 'margin', 'cursor', 'user-select', 'touch-action', 'opacity',
]);

function safeElectron() {
  try { return require('electron'); } catch { return null; }
}

function extensionOf(file) {
  const ext = typeof file?.extension === 'string' ? file.extension : '';
  return ext.toLowerCase();
}

function isConvertibleImageFile(file) {
  const ext = extensionOf(file);
  return Boolean(ext) && Object.hasOwn(CONVERTIBLE_MIME, ext);
}

function positiveNum(v) {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').trim());
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function numericSize(value = '') {
  return value.trim().endsWith('%') ? 0 : positiveNum(value);
}

function parseViewBoxString(raw) {
  const parts = String(raw ?? '').trim().split(/[\s,]+/).map(Number);
  if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
    return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
  }
  return null;
}

function normalizeSvgMarkup(svgText) {
  const raw = String(svgText ?? '');
  const open = /<svg(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(raw);
  if (!open) return { markup: raw, width: 0, height: 0 };
  let tag = open[0];
  const attrs = new Map(), attribute = /\s([^\s=/>]+)\s*=\s*("[^"]*"|'[^']*')/g;
  for (const match of tag.matchAll(attribute)) {
    attrs.set(match[1].toLowerCase(), match[2].slice(1, -1));
  }
  const vb = parseViewBoxString(attrs.get('viewbox'));
  const width = numericSize(attrs.get('width')), height = numericSize(attrs.get('height'));
  const w = width || vb?.w || 0, h = height || vb?.h || 0;
  const additions = [];
  if (!attrs.has('xmlns')) additions.push(`xmlns="${SVG_NS}"`);
  if (w && !width) additions.push(`width="${w}"`);
  if (h && !height) additions.push(`height="${h}"`);
  if ((w && !width) || (h && !height)) {
    tag = tag.replace(attribute, (attr, name) => {
      if (name.toLowerCase() === 'width' && w && !width) return '';
      if (name.toLowerCase() === 'height' && h && !height) return '';
      return attr;
    });
  }
  if (additions.length) {
    const closeIdx = tag.endsWith('/>') ? tag.length - 2 : tag.length - 1;
    tag = `${tag.slice(0, closeIdx)} ${additions.join(' ')}${tag.slice(closeIdx)}`;
  }
  const markup = raw.slice(0, open.index) + tag + raw.slice(open.index + open[0].length);
  return { markup, width: w, height: h };
}

function svgDimensions(svg) {
  const vb = parseViewBoxString(svg?.getAttribute?.('viewBox'));
  if (vb) return vb;
  const bv = svg?.viewBox?.baseVal;
  if (bv && Number.isFinite(bv.x) && Number.isFinite(bv.y) && bv.width > 0 && bv.height > 0) {
    return { x: bv.x, y: bv.y, w: bv.width, h: bv.height };
  }
  const rect = typeof svg?.getBoundingClientRect === 'function' ? svg.getBoundingClientRect() : null;
  const w = positiveNum(svg?.getAttribute?.('width')) || positiveNum(svg?.clientWidth) || positiveNum(rect?.width) || 400;
  const h = positiveNum(svg?.getAttribute?.('height')) || positiveNum(svg?.clientHeight) || positiveNum(rect?.height) || 300;
  return { x: 0, y: 0, w, h };
}

function isOpaqueColor(color) {
  const c = String(color || '').trim().toLowerCase();
  if (!c || c === 'transparent' || c === 'none') return false;
  const rgba = /^rgba?\(([^)]+)\)$/.exec(c);
  if (!rgba) return true;
  const parts = rgba[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length >= 4 && parseFloat(parts[3]) === 0) return false;
  return true;
}

function resolveDiagramBackground(svg, win) {
  const getCS = win?.getComputedStyle;
  if (typeof getCS === 'function') {
    for (let el = svg; el; el = el.parentElement) {
      const bg = getCS.call(win, el)?.backgroundColor;
      if (isOpaqueColor(bg)) return bg;
      if (el.classList?.contains?.('mermaid') || el.classList?.contains?.('orbit-diagrams-stage')) {
        const docBg = getCS.call(win, svg?.ownerDocument?.body)?.backgroundColor;
        if (isOpaqueColor(docBg)) return docBg;
      }
    }
  }
  return svg?.ownerDocument?.body?.classList?.contains?.('theme-dark') ? '#1e1e1e' : '#ffffff';
}

function copyComputedStyles(orig, clone, win, insideHtml = false) {
  if (orig?.nodeType !== 1 || clone?.nodeType !== 1) return;
  const tag = String(orig.tagName || '').toLowerCase();
  const isHtml = insideHtml || orig.namespaceURI === 'http://www.w3.org/1999/xhtml';
  const getCS = win?.getComputedStyle;
  if (typeof getCS === 'function' && tag !== 'defs' && tag !== 'style' && tag !== 'title' && tag !== 'desc') {
    const cs = getCS.call(win, orig);
    if (cs) {
      const props = isHtml ? HTML_STYLE_PROPS : SVG_STYLE_PROPS;
      for (const prop of props) {
        const val = typeof cs.getPropertyValue === 'function' ? cs.getPropertyValue(prop) : cs[prop];
        if (!val || val === 'auto' || val === 'normal') continue;
        if ((prop === 'rx' || prop === 'ry') && val === '0px') continue;
        if (prop === 'stroke-dasharray' && val === 'none') continue;
        clone.style?.setProperty?.(prop, val);
      }
    }
  }
  const origKids = orig.children || [];
  const cloneKids = clone.children || [];
  const nextHtml = isHtml || tag === 'foreignobject';
  for (let i = 0; i < origKids.length && i < cloneKids.length; i += 1) {
    copyComputedStyles(origKids[i], cloneKids[i], win, nextHtml);
  }
}

function serializeSvgElement(svg, win) {
  const dims = svgDimensions(svg);
  const clone = svg.cloneNode(true);
  copyComputedStyles(svg, clone, win, false);
  for (const prop of STRIP_ROOT_STYLE) clone.style?.removeProperty?.(prop);
  clone.setAttribute('xmlns', SVG_NS);
  clone.setAttribute('viewBox', `${dims.x} ${dims.y} ${dims.w} ${dims.h}`);
  clone.setAttribute('width', String(dims.w));
  clone.setAttribute('height', String(dims.h));
  const Serializer = win?.XMLSerializer || globalThis.XMLSerializer;
  const markup = typeof Serializer === 'function' ? new Serializer().serializeToString(clone) : String(clone.outerHTML || '');
  return { markup, width: dims.w, height: dims.h };
}

function fitScale(width, height, desired) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  let scale = Math.max(1, Number(desired) || 2);
  scale = Math.min(scale, MAX_CANVAS_DIM / Math.max(w, h), Math.sqrt(MAX_CANVAS_PIXELS / (w * h)));
  return Math.max(0.1, scale);
}

function dataUrlToBytes(dataUrl) {
  const comma = String(dataUrl || '').indexOf(',');
  if (comma < 0) throw new Error('Invalid canvas PNG output.');
  const b64 = dataUrl.slice(comma + 1);
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

async function canvasToPngBytes(canvas) {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (blob) return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof canvas.toDataURL === 'function') return dataUrlToBytes(canvas.toDataURL('image/png'));
  throw new Error('Canvas export is unavailable.');
}

async function loadImageFromBlob(blob, win) {
  const URLApi = win?.URL || globalThis.URL;
  const Img = win?.Image || globalThis.Image;
  if (typeof URLApi?.createObjectURL !== 'function' || typeof Img !== 'function') {
    throw new Error('Image decoding is unavailable.');
  }
  const url = URLApi.createObjectURL(blob);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Img();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Failed to decode image.'));
      img.src = url;
    });
  } finally {
    URLApi.revokeObjectURL?.(url);
  }
}

async function rasterizeBlobToPng(blob, { doc, win, width = 0, height = 0, padding = 0, background = null, scale } = {}) {
  const targetDoc = doc || globalThis.document;
  const targetWin = win || targetDoc?.defaultView || globalThis;
  const img = await loadImageFromBlob(blob, targetWin);
  const baseW = positiveNum(width) || positiveNum(img.naturalWidth) || positiveNum(img.width);
  const baseH = positiveNum(height) || positiveNum(img.naturalHeight) || positiveNum(img.height);
  if (!baseW || !baseH) throw new Error('Image has zero dimensions.');
  const pad = Math.max(0, Number(padding) || 0);
  const totalW = baseW + pad * 2;
  const totalH = baseH + pad * 2;
  const dpr = Math.max(2, Math.min(3, Math.ceil(Number(targetWin?.devicePixelRatio) || 2)));
  const factor = fitScale(totalW, totalH, scale || dpr);
  const canvas = targetDoc.createElement('canvas');
  canvas.width = Math.max(1, Math.round(totalW * factor));
  canvas.height = Math.max(1, Math.round(totalH * factor));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, Math.round(pad * factor), Math.round(pad * factor), Math.round(baseW * factor), Math.round(baseH * factor));
  return canvasToPngBytes(canvas);
}

async function fileToPngBytes(file, opts = {}) {
  if (!isConvertibleImageFile(file)) throw new Error('Unsupported image format.');
  const ext = extensionOf(file);
  const raw = await file.vault.readBinary(file);
  let blob;
  let width = 0;
  let height = 0;
  if (ext === 'svg') {
    const text = new TextDecoder('utf-8').decode(new Uint8Array(raw));
    const norm = normalizeSvgMarkup(text);
    width = norm.width;
    height = norm.height;
    blob = new Blob([norm.markup], { type: 'image/svg+xml;charset=utf-8' });
  } else {
    blob = new Blob([raw], { type: CONVERTIBLE_MIME[ext] });
  }
  return rasterizeBlobToPng(blob, { ...opts, width, height, padding: 0, background: null });
}

async function svgElementToPngBytes(svg, opts = {}) {
  const doc = opts.doc || svg?.ownerDocument || globalThis.document;
  const win = opts.win || doc?.defaultView || globalThis;
  const { markup, width, height } = serializeSvgElement(svg, win);
  const background = opts.background === undefined ? resolveDiagramBackground(svg, win) : opts.background;
  const padding = opts.padding === undefined ? 16 : opts.padding;
  const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
  return rasterizeBlobToPng(blob, { ...opts, doc, win, width, height, padding, background });
}

async function writePngToClipboard(pngBytes, { win, electron } = {}) {
  const bytes = pngBytes instanceof Uint8Array ? pngBytes : new Uint8Array(pngBytes);
  if (!bytes.length) throw new Error('Empty PNG buffer.');
  const e = electron === undefined ? safeElectron() : electron;
  if (typeof e?.nativeImage?.createFromBuffer === 'function') {
    const clip = typeof e.remote?.clipboard?.writeImage === 'function'
      ? e.remote.clipboard
      : typeof e.clipboard?.writeImage === 'function'
        ? e.clipboard
        : null;
    if (clip) {
      const buf = typeof Buffer !== 'undefined' ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : bytes;
      const nativeImg = e.nativeImage.createFromBuffer(buf);
      if (nativeImg && (typeof nativeImg.isEmpty !== 'function' || !nativeImg.isEmpty())) {
        await clip.writeImage(nativeImg);
        return true;
      }
    }
  }
  const targetWin = win || globalThis;
  const cb = targetWin?.navigator?.clipboard || globalThis.navigator?.clipboard;
  const Item = targetWin?.ClipboardItem || globalThis.ClipboardItem;
  if (typeof cb?.write === 'function' && typeof Item === 'function') {
    await cb.write([new Item({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]);
    return true;
  }
  throw new Error('Clipboard image writing is unavailable.');
}

async function copyImageFile(file, opts = {}) {
  try {
    const png = await fileToPngBytes(file, opts);
    await writePngToClipboard(png, opts);
    opts.onCopied?.();
    return true;
  } catch (err) {
    opts.onFailed?.(err);
    return false;
  }
}

async function copySvgElement(svg, opts = {}) {
  try {
    const png = await svgElementToPngBytes(svg, opts);
    await writePngToClipboard(png, opts);
    opts.onCopied?.();
    return true;
  } catch (err) {
    opts.onFailed?.(err);
    return false;
  }
}

function findImageCopyItem(menu) {
  if (!Array.isArray(menu?.items)) return null;
  return menu.items.find((item) => item?.section === 'image' && COPY_ICONS.has(item.icon) && typeof item.onClick === 'function') || null;
}

function patchImageCopyMenu(menu, file, opts = {}) {
  if (!isConvertibleImageFile(file)) return false;
  const item = findImageCopyItem(menu);
  if (!item) return false;
  item.onClick(() => { void copyImageFile(file, opts); });
  return true;
}

module.exports = {
  CONVERTIBLE_MIME,
  isConvertibleImageFile,
  normalizeSvgMarkup,
  svgDimensions,
  resolveDiagramBackground,
  serializeSvgElement,
  fitScale,
  rasterizeBlobToPng,
  fileToPngBytes,
  svgElementToPngBytes,
  writePngToClipboard,
  copyImageFile,
  copySvgElement,
  findImageCopyItem,
  patchImageCopyMenu,
};
