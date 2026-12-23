'use strict';

const { requestUrl } = require('obsidian');
const { fetchable, ipFamily, isPublicIP } = require('./links');

const TIMEOUT_MS = 15e3;
const MAX_REDIRECTS = 5;
const MAX_BYTES = 2 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const FIXED_HOSTS = new Set(['cdn.syndication.twimg.com', 'publish.x.com', 'api.github.com']);
const REFUSALS = new Set(['blocked-url', 'blocked-address', 'blocked-redirect']);
const DECODERS = { gzip: 'createGunzip', 'x-gzip': 'createGunzip', deflate: 'createInflate', br: 'createBrotliDecompress' };

const abortErr = (signal) => (signal.reason instanceof Error ? signal.reason : new Error('timeout'));
const drop = (s) => { try { s?.destroy(); } catch {} };
const isRefusal = (err) => REFUSALS.has(err?.message);
const jsonOf = (res) => { try { return res.json; } catch { return null; } };
const headersOf = (res) => Object.fromEntries(Object.entries(res?.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
const posNum = (v, fb, min = 1) => (Number.isFinite(v) && v >= min ? v : fb);

function nodeDeps() {
  try {
    const https = require('node:https');
    const dns = require('node:dns');
    if (typeof https?.request !== 'function' || typeof dns?.lookup !== 'function') return null;
    let zlib = null;
    try { zlib = require('node:zlib'); } catch {}
    return { https, http: require('node:http'), dns, zlib };
  } catch { return null; }
}

async function withTimeout(ms, parent, run) {
  if (!(ms > 0)) throw new Error('timeout');
  if (parent?.aborted) throw abortErr(parent);
  const ctl = new AbortController();
  const abort = () => ctl.abort(abortErr(parent));
  parent?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => ctl.abort(new Error('timeout')), ms);
  try {
    return await Promise.race([
      new Promise((_, reject) => ctl.signal.addEventListener('abort', () => reject(abortErr(ctl.signal)), { once: true })),
      run(ctl.signal),
    ]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', abort);
  }
}

async function resolvePublicAddrs(host, dns, signal) {
  const bare = host.replace(/^\[|\]$/g, '');
  const kind = ipFamily(bare);
  if (kind) {
    if (!isPublicIP(bare)) throw new Error('blocked-address');
    return [{ address: bare, family: kind }];
  }
  const records = await new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortErr(signal));
    const onAbort = () => reject(abortErr(signal));
    signal?.addEventListener('abort', onAbort, { once: true });
    dns.lookup(bare, { all: true, verbatim: true }, (err, res) => {
      signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(res);
    });
  });
  const list = Array.isArray(records) ? records : records ? [records] : [];
  if (!list.length || list.some((e) => !isPublicIP(e?.address))) throw new Error('blocked-address');
  return list.map((e) => ({ address: e.address, family: e.family || (e.address.includes(':') ? 6 : 4) }));
}

function makeResponse(status, headers, buf) {
  let text = null;
  const decode = () => (text ??= new TextDecoder('utf-8').decode(buf));
  return {
    status,
    headers: headers || {},
    arrayBuffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    get text() { return decode(); },
    get json() { return JSON.parse(decode()); },
  };
}

function defaultHeaders(headers) {
  const out = { ...headers };
  const keys = new Set(Object.keys(out).map((k) => k.toLowerCase()));
  if (!keys.has('user-agent')) out['User-Agent'] = 'OrbitCards/1.0 (+https://obsidian.md)';
  if (!keys.has('accept-encoding')) out['Accept-Encoding'] = 'gzip, deflate, br';
  return out;
}

function bomEncoding(bytes) {
  if (bytes[0] === 255 && bytes[1] === 254) return 'utf-16le';
  if (bytes[0] === 254 && bytes[1] === 255) return 'utf-16be';
  if (bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191) return 'utf-8';
  return null;
}

function headScanner(collect) {
  let tag = '', naming = false, value = '', rawEnd = '', comment = null;
  let start = 0, title = 0;
  return (text) => {
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (comment !== null) {
        if (ch === '>' && (!comment || comment === '-' || comment.endsWith('--') || comment === '--!')) comment = null;
        else comment = (comment + ch).slice(-3);
        continue;
      }
      if (!tag || (naming && ch === '<')) {
        if (ch === '<') { tag = '<'; start = i; naming = true; }
        continue;
      }
      if (naming) {
        if (!/[\s>]/.test(ch) && (ch !== '/' || tag === '<')) {
          if (tag.length < 10) tag += ch.toLowerCase();
          if (rawEnd && !rawEnd.startsWith(tag)) tag = '';
          if (tag === '<!--') { tag = ''; comment = ''; }
          continue;
        }
        naming = false;
        if (rawEnd && rawEnd !== tag) { tag = ''; continue; }
      }
      if (value === '=') {
        if (/\s/.test(ch)) continue;
        value = ch === '"' || ch === "'" ? ch : 'unquoted';
      } else if (value === 'unquoted') {
        if (/\s/.test(ch)) value = '';
      } else if (value) {
        if (ch === value) value = '';
        continue;
      } else if (ch === '=') value = '=';
      if (ch !== '>') continue;
      value = '';
      if (rawEnd) {
        if (rawEnd === '</title') collect?.(text.slice(title, i + 1));
        rawEnd = '';
      } else if (tag === '</head' || tag === '<body') return true;
      else if (tag === '<meta') collect?.(text.slice(start, i + 1));
      else if (tag === '<script' || tag === '<style' || tag === '<title') {
        rawEnd = '</' + tag.slice(1);
        title = start;
      }
      tag = '';
    }
    return false;
  };
}

function headMetadata(html) {
  const tags = [];
  headScanner(tag => tags.push(tag))(html);
  return tags.join('');
}

function singleHop({ url, headers, addrs, maxBytes, truncate, stopAtHead, signal, transport, zlib }) {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    let done = false;
    let req = null;
    let res = null;
    let dec = null;
    const end = (err, val, close) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', onAbort);
      if (err || close) [dec, res, req].forEach(drop);
      err ? reject(err) : resolve(val);
    };
    const onAbort = () => end(abortErr(signal));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const lookup = (_h, opts, cb) => (typeof opts === 'function' ? opts(null, addrs[0].address, addrs[0].family) : opts?.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family));
    try {
      req = transport({
        protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: `${u.pathname}${u.search}`, method: 'GET', headers: defaultHeaders(headers), signal, lookup,
      }, (response) => {
        res = response;
        const status = Number(response.statusCode) || 0;
        const rawHeaders = response.headers || {};
        if (REDIRECTS.has(status)) {
          response.destroy();
          return end(null, { status, headers: rawHeaders, buffer: Buffer.alloc(0) });
        }
        const scan = stopAtHead ? headScanner() : null;
        let decoder;
        const chunks = [];
        let total = 0;
        const reply = (close = false) => end(null, { status, headers: rawHeaders, buffer: Buffer.concat(chunks) }, close);
        const onData = (chunk) => {
          if (done) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (total + buf.length > maxBytes) {
            if (!truncate) return end(new Error('response-too-large'));
            if (maxBytes > total) chunks.push(buf.subarray(0, maxBytes - total));
            return reply(true);
          }
          chunks.push(buf);
          total += buf.length;
          if (scan && total >= 3) {
            const bytes = !decoder && chunks.length > 1 ? Buffer.concat(chunks) : buf;
            decoder ??= new TextDecoder(bomEncoding(bytes) || 'utf-8');
            if (scan(decoder.decode(bytes, { stream: true }))) reply(true);
          }
        };
        let resEnded = false;
        const enc = (headersOf(response)['content-encoding'] || '').toLowerCase().trim();
        if (enc && !/^(?:identity|none|utf-?8)$/.test(enc)) {
          if (!Object.hasOwn(DECODERS, enc) || !zlib?.[DECODERS[enc]]) return end(new Error('unsupported-content-encoding'));
          dec = zlib[DECODERS[enc]]();
        }
        const out = dec || response;
        out.on('data', onData);
        out.on('end', () => reply());
        if (dec) {
          dec.on('error', (err) => end(err));
          dec.on('close', () => { if (!done) end(new Error('stream-closed')); });
          response.on('data', (c) => { if (!done) dec.write(c); });
          response.on('end', () => { resEnded = true; if (!done) dec.end(); });
        }
        response.on('close', () => { if (!done && !resEnded && !response.complete) end(new Error('stream-closed')); });
        response.on('error', (err) => end(err));
      });
      req.on('error', (err) => end(err));
      req.end();
    } catch (err) {
      end(err);
    }
  });
}

async function nodeRequest(url, opts, deps, signal) {
  const validate = typeof opts.validateUrl === 'function' ? opts.validateUrl : fetchable;
  const maxBytes = posNum(opts.maxBytes, MAX_BYTES);
  const maxRedirects = posNum(opts.maxRedirects, MAX_REDIRECTS, 0);
  let cur = url;
  let headers = opts.headers;
  let hops = 0;
  while (true) {
    if (!validate(cur)) throw new Error('blocked-url');
    const u = new URL(cur);
    const transport = u.protocol === 'http:' ? deps.http?.request : deps.https?.request;
    if (typeof transport !== 'function') throw new Error('node-http-unavailable');
    const addrs = await resolvePublicAddrs(u.hostname, deps.dns, signal);
    const hop = await singleHop({
      url: cur,
      headers,
      addrs,
      maxBytes,
      truncate: Boolean(opts.truncate),
      stopAtHead: Boolean(opts.stopAtHead),
      signal,
      transport,
      zlib: deps.zlib,
    });
    if (!REDIRECTS.has(hop.status) || !String(hop.headers?.location || '').trim()) {
      return makeResponse(hop.status, hop.headers, hop.buffer);
    }
    if (++hops > maxRedirects) throw new Error('too-many-redirects');
    const next = new URL(hop.headers.location, cur).href;
    if (!validate(next)) throw new Error('blocked-redirect');
    if (headers && u.origin !== new URL(next).origin) {
      const stripped = Object.entries(headers).filter(([k]) => !/^(?:authorization|cookie|proxy-authorization)$/i.test(k));
      headers = Object.fromEntries(stripped);
    }
    cur = next;
  }
}

const obsRequest = (url, headers, ms, signal) => withTimeout(ms, signal, () =>
  requestUrl(headers ? { url, headers, throw: false } : { url, throw: false }));

async function request(url, opts = {}) {
  const deps = nodeDeps();
  const ms = posNum(opts.timeout, TIMEOUT_MS);
  if (deps) return withTimeout(ms, opts.signal, signal => nodeRequest(url, opts, deps, signal));
  const validate = typeof opts.validateUrl === 'function' ? opts.validateUrl : fetchable;
  if (!validate(url)) throw new Error('blocked-url');
  const res = await obsRequest(url, opts.headers, ms, opts.signal);
  if (opts.maxBytes && res?.arrayBuffer?.byteLength > opts.maxBytes && !opts.truncate) {
    throw new Error('response-too-large');
  }
  return res;
}

function fixedHostRequest(url, { headers, timeout = TIMEOUT_MS, signal } = {}) {
  let u;
  try { u = new URL(url); } catch { return Promise.reject(new Error('blocked-url')); }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !FIXED_HOSTS.has(u.hostname)) {
    return Promise.reject(new Error('blocked-url'));
  }
  return obsRequest(url, headers, timeout, signal);
}

module.exports = { request, fixedHostRequest, isRefusal, jsonOf, headersOf, bomEncoding, headMetadata };
