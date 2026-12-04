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
const drop = (stream) => {
  try {
    stream?.destroy();
  } catch {}
};
const isRefusal = (err) => REFUSALS.has(err?.message);
const jsonOf = (res) => {
  try {
    return res.json;
  } catch {
    return null;
  }
};
const headersOf = (res) => Object.fromEntries(
  Object.entries(res?.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]),
);
const posNum = (v, fallback, min = 1) => (Number.isFinite(v) && v >= min ? v : fallback);

function nodeDeps() {
  try {
    const https = require('node:https');
    const dns = require('node:dns');
    if (typeof https?.request !== 'function' || typeof dns?.lookup !== 'function') return null;
    let zlib = null;
    try {
      zlib = require('node:zlib');
    } catch {}
    return { https, http: require('node:http'), dns, zlib };
  } catch {
    return null;
  }
}

function withTimeout(promise, ms) {
  if (!(ms > 0)) return Promise.reject(new Error('timeout'));
  const settled = Promise.resolve(promise);
  settled.catch(() => {});
  let timer;
  return Promise.race([
    settled,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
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

function headComplete(chunks) {
  const s = Buffer.concat(chunks).toString('latin1').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  return !/<script\b[^>]*>/i.test(s) && /(?:<\/head\s*>|<body[\s>])/i.test(s);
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
      if (err) reject(err);
      else resolve(val);
    };
    const onAbort = () => end(abortErr(signal));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const lookup = (_host, opts, cb) => {
      if (typeof opts === 'function') return opts(null, addrs[0].address, addrs[0].family);
      return opts?.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
    };
    try {
      req = transport({
        protocol: u.protocol,
        hostname: u.hostname.replace(/^\[|\]$/g, ''),
        port: u.port || (u.protocol === 'http:' ? 80 : 443),
        path: `${u.pathname}${u.search}`,
        method: 'GET',
        headers: defaultHeaders(headers),
        signal,
        lookup,
      }, (response) => {
        res = response;
        const status = Number(response.statusCode) || 0;
        const rawHeaders = response.headers || {};
        if (REDIRECTS.has(status)) {
          response.destroy();
          return end(null, { status, headers: rawHeaders, buffer: Buffer.alloc(0) });
        }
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
          if (stopAtHead && headComplete(chunks)) reply(true);
        };
        const enc = String(rawHeaders['content-encoding'] || '').toLowerCase().trim();
        dec = zlib?.[DECODERS[enc]]?.() || null;
        const out = dec || response;
        out.on('data', onData);
        out.on('end', () => reply());
        if (dec) {
          dec.on('error', (err) => end(err));
          response.on('data', (c) => { if (!done) dec.write(c); });
          response.on('end', () => { if (!done) dec.end(); });
        }
        response.on('close', () => end(new Error('stream-closed')));
        response.on('error', (err) => end(err));
      });
      req.on('error', (err) => end(err));
      req.end();
    } catch (err) {
      end(err);
    }
  });
}

async function nodeRequest(url, opts, deps) {
  const validate = typeof opts.validateUrl === 'function' ? opts.validateUrl : fetchable;
  const ms = posNum(opts.timeout, TIMEOUT_MS);
  const maxBytes = posNum(opts.maxBytes, MAX_BYTES);
  const maxRedirects = posNum(opts.maxRedirects, MAX_REDIRECTS, 0);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error('timeout')), ms);
  let cur = url;
  let headers = opts.headers;
  let hops = 0;
  try {
    while (true) {
      if (!validate(cur)) throw new Error('blocked-url');
      const u = new URL(cur);
      const transport = u.protocol === 'http:' ? deps.http?.request : deps.https?.request;
      if (typeof transport !== 'function') throw new Error('node-http-unavailable');
      const addrs = await resolvePublicAddrs(u.hostname, deps.dns, ctl.signal);
      const hop = await singleHop({
        url: cur,
        headers,
        addrs,
        maxBytes,
        truncate: Boolean(opts.truncate),
        stopAtHead: Boolean(opts.stopAtHead),
        signal: ctl.signal,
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
  } finally {
    clearTimeout(timer);
  }
}

const obsRequest = (url, headers, ms) => withTimeout(
  requestUrl(headers ? { url, headers, throw: false } : { url, throw: false }),
  ms,
);

async function request(url, opts = {}) {
  const deps = nodeDeps();
  if (deps) return nodeRequest(url, opts, deps);
  const validate = typeof opts.validateUrl === 'function' ? opts.validateUrl : fetchable;
  if (!validate(url)) throw new Error('blocked-url');
  const res = await obsRequest(url, opts.headers, posNum(opts.timeout, TIMEOUT_MS));
  if (opts.maxBytes && res?.arrayBuffer?.byteLength > opts.maxBytes && !opts.truncate) {
    throw new Error('response-too-large');
  }
  return res;
}

function fixedHostRequest(url, { headers, timeout = TIMEOUT_MS } = {}) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return Promise.reject(new Error('blocked-url'));
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !FIXED_HOSTS.has(u.hostname)) {
    return Promise.reject(new Error('blocked-url'));
  }
  return obsRequest(url, headers, timeout);
}

module.exports = { request, fixedHostRequest, isRefusal, jsonOf, headersOf };
