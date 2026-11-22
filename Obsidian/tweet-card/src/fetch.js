'use strict';

const { requestUrl } = require('obsidian');
const { fetchable, isPublicIP } = require('./policy');

const REQUEST_TIMEOUT_MS = 15e3;
const MAX_REDIRECTS = 5;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);
const FIXED_API_HOSTS = new Set(['cdn.syndication.twimg.com', 'publish.x.com', 'api.github.com']);
const REFUSAL_MESSAGES = new Set(['blocked-url', 'blocked-address', 'blocked-redirect']);

function nodeDeps() {
  try {
    const https = require('node:https');
    const http = require('node:http');
    const dns = require('node:dns');
    const net = require('node:net');
    if (typeof https?.request === 'function' && typeof dns?.lookup === 'function') return { https, http, dns, net };
  } catch (_) {}
  return null;
}

function abortReason(signal) {
  return signal.reason instanceof Error ? signal.reason : new Error('timeout');
}

function abortable(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then((value) => {
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    }, (error) => {
      signal.removeEventListener('abort', onAbort);
      reject(error);
    });
  });
}

function withTimeout(promise, timeoutMs) {
  if (!(timeoutMs > 0)) return Promise.reject(new Error('timeout'));
  const answer = Promise.resolve(promise);
  answer.catch(() => {});
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), timeoutMs); });
  return Promise.race([answer, timeout]).finally(() => clearTimeout(timer));
}

async function resolvePublicAddrs(hostname, dns, net, signal) {
  const bare = hostname.replace(/^\[|\]$/g, '');
  const ipKind = typeof net?.isIP === 'function' ? net.isIP(bare) : (bare.includes(':') ? 6 : /^\d+\.\d+\.\d+\.\d+$/.test(bare) ? 4 : 0);
  if (ipKind) {
    if (!isPublicIP(bare)) throw new Error('blocked-address');
    return [{ address: bare, family: ipKind }];
  }
  const lookup = new Promise((resolve, reject) => {
    dns.lookup(bare, { all: true, verbatim: true }, (err, res) => (err ? reject(err) : resolve(res)));
  });
  const records = await abortable(lookup, signal);
  const list = Array.isArray(records) ? records : records ? [records] : [];
  if (!list.length || list.some((entry) => !isPublicIP(entry?.address))) throw new Error('blocked-address');
  return list.map((entry) => ({ address: entry.address, family: entry.family || (entry.address.includes(':') ? 6 : 4) }));
}

function makeResponse(status, rawHeaders, buffer) {
  const headers = rawHeaders || {};
  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  let cachedText = null;
  const textOf = () => (cachedText ??= new TextDecoder('utf-8').decode(buffer));
  return {
    status,
    headers,
    arrayBuffer: ab,
    get text() { return textOf(); },
    get json() { return JSON.parse(textOf()); },
  };
}

function sanitizeRedirectHeaders(headers, prevUrl, nextUrl) {
  if (!headers) return undefined;
  const prevOrigin = new URL(prevUrl).origin;
  const nextOrigin = new URL(nextUrl).origin;
  if (prevOrigin === nextOrigin) return headers;
  const clean = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!/^(?:authorization|cookie|proxy-authorization)$/i.test(k)) clean[k] = v;
  }
  return clean;
}

function singleHop({ url, headers, addrs, maxBytes, truncate, signal, httpsRequest }) {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;
    let activeRes = null;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      if (err) {
        try { activeRes?.destroy(); } catch (_) {}
        try { req?.destroy(); } catch (_) {}
        reject(err);
      } else {
        resolve(value);
      }
    };
    const onAbort = () => finish(signal.reason instanceof Error ? signal.reason : new Error('timeout'));
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });

    const reqOptions = {
      protocol: parsed.protocol,
      hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
      port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
      path: `${parsed.pathname}${parsed.search}`,
      method: 'GET',
      headers,
      signal,
      lookup: (_host, opts, cb) => {
        if (typeof opts === 'function') return opts(null, addrs[0].address, addrs[0].family);
        if (opts?.all) return cb(null, addrs);
        return cb(null, addrs[0].address, addrs[0].family);
      },
    };

    try {
      req = httpsRequest(reqOptions, (res) => {
        activeRes = res;
        const status = Number(res.statusCode) || 0;
        if (REDIRECT_CODES.has(status)) {
          res.destroy();
          finish(null, { status, headers: res.headers || {}, buffer: Buffer.alloc(0) });
          return;
        }
        const chunks = [];
        let total = 0;
        let overflowed = false;
        res.on('data', (chunk) => {
          if (settled || overflowed) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (total + buf.length > maxBytes) {
            overflowed = true;
            if (truncate) {
              const room = maxBytes - total;
              if (room > 0) chunks.push(buf.subarray(0, room));
              res.destroy();
              finish(null, { status, headers: res.headers || {}, buffer: Buffer.concat(chunks) });
            } else {
              res.destroy(new Error('response-too-large'));
              finish(new Error('response-too-large'));
            }
            return;
          }
          chunks.push(buf);
          total += buf.length;
        });
        res.on('end', () => finish(null, { status, headers: res.headers || {}, buffer: Buffer.concat(chunks) }));
        res.on('close', () => {
          if (!settled && overflowed && truncate) {
            finish(null, { status, headers: res.headers || {}, buffer: Buffer.concat(chunks) });
          } else if (!settled) {
            finish(new Error('stream-closed'));
          }
        });
        res.on('error', (err) => {
          if (overflowed && truncate) finish(null, { status, headers: res.headers || {}, buffer: Buffer.concat(chunks) });
          else finish(err);
        });
      });
      req.on('error', (err) => finish(err));
      req.end();
    } catch (err) {
      finish(err);
    }
  });
}

async function nodeRequest(url, opts, deps) {
  const { https, http, dns, net } = deps;
  const validateUrl = typeof opts.validateUrl === 'function' ? opts.validateUrl : fetchable;
  const timeoutMs = Number.isFinite(opts.timeout) && opts.timeout > 0 ? opts.timeout : REQUEST_TIMEOUT_MS;
  const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : DEFAULT_MAX_BYTES;
  const maxRedirects = Number.isFinite(opts.maxRedirects) && opts.maxRedirects >= 0 ? opts.maxRedirects : MAX_REDIRECTS;
  const truncate = Boolean(opts.truncate);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  let currentUrl = url;
  let headers = opts.headers;
  let hops = 0;

  try {
    while (true) {
      if (!validateUrl(currentUrl)) throw new Error('blocked-url');
      const parsed = new URL(currentUrl);
      const transportRequest = parsed.protocol === 'http:' ? http?.request : https?.request;
      if (typeof transportRequest !== 'function') throw new Error('node-http-unavailable');
      const addrs = await resolvePublicAddrs(parsed.hostname, dns, net, controller.signal);
      const hop = await singleHop({
        url: currentUrl,
        headers,
        addrs,
        maxBytes,
        truncate,
        signal: controller.signal,
        httpsRequest: transportRequest,
      });
      if (!REDIRECT_CODES.has(hop.status)) return makeResponse(hop.status, hop.headers, hop.buffer);
      const location = hop.headers?.location;
      if (typeof location !== 'string' || !location.trim()) return makeResponse(hop.status, hop.headers, hop.buffer);
      hops += 1;
      if (hops > maxRedirects) throw new Error('too-many-redirects');
      const nextUrl = new URL(location, currentUrl).href;
      if (!validateUrl(nextUrl)) throw new Error('blocked-redirect');
      headers = sanitizeRedirectHeaders(headers, currentUrl, nextUrl);
      currentUrl = nextUrl;
    }
  } finally {
    clearTimeout(timer);
  }
}

async function request(url, opts = {}) {
  const deps = nodeDeps();
  if (deps) return nodeRequest(url, opts, deps);
  const validateUrl = typeof opts.validateUrl === 'function' ? opts.validateUrl : fetchable;
  if (!validateUrl(url)) throw new Error('blocked-url');
  const timeoutMs = Number.isFinite(opts.timeout) && opts.timeout > 0 ? opts.timeout : REQUEST_TIMEOUT_MS;
  const res = await withTimeout(requestUrl(opts.headers ? { url, headers: opts.headers, throw: false } : { url, throw: false }), timeoutMs);
  if (opts.maxBytes && res?.arrayBuffer && res.arrayBuffer.byteLength > opts.maxBytes && !opts.truncate) throw new Error('response-too-large');
  return res;
}

function fixedHostRequest(url, { headers, timeout = REQUEST_TIMEOUT_MS } = {}) {
  let parsed;
  try { parsed = new URL(url); } catch (_) { return Promise.reject(new Error('blocked-url')); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || !FIXED_API_HOSTS.has(parsed.hostname)) {
    return Promise.reject(new Error('blocked-url'));
  }
  return withTimeout(requestUrl(headers ? { url, headers, throw: false } : { url, throw: false }), timeout);
}

function isRefusal(error) {
  return REFUSAL_MESSAGES.has(error?.message);
}

function jsonOf(response) {
  try { return response.json; } catch (_) { return null; }
}

function headersOf(response) {
  const headers = {};
  for (const [name, value] of Object.entries(response?.headers || {})) headers[name.toLowerCase()] = String(value);
  return headers;
}

module.exports = { REQUEST_TIMEOUT_MS, MAX_REDIRECTS, DEFAULT_MAX_BYTES, request, fixedHostRequest, isRefusal, jsonOf, headersOf };
