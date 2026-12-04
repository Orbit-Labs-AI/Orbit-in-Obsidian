'use strict';

const { requestUrl } = require('obsidian');
const { fetchable, isPublicIP } = require('./policy');

const REQUEST_TIMEOUT_MS = 15e3;
const MAX_REDIRECTS = 5;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const FIXED_HOSTS = new Set(['cdn.syndication.twimg.com', 'publish.x.com', 'api.github.com']);
const REFUSALS = new Set(['blocked-url', 'blocked-address', 'blocked-redirect']);
const DEFAULT_UA = 'OrbitCards/1.0 (+https://obsidian.md)';

function nodeDeps() {
  try {
    const https = require('node:https');
    const http = require('node:http');
    const dns = require('node:dns');
    const net = require('node:net');
    let zlib = null;
    try {
      zlib = require('node:zlib');
    } catch {}
    if (typeof https?.request === 'function' && typeof dns?.lookup === 'function') {
      return { https, http, dns, net, zlib };
    }
  } catch {}
  return null;
}

const abortErr = (signal) => (signal.reason instanceof Error ? signal.reason : new Error('timeout'));

function abortable(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortErr(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortErr(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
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

async function resolvePublicAddrs(host, dns, net, signal) {
  const bare = host.replace(/^\[|\]$/g, '');
  const kind = typeof net?.isIP === 'function'
    ? net.isIP(bare)
    : (bare.includes(':') ? 6 : /^\d+\.\d+\.\d+\.\d+$/.test(bare) ? 4 : 0);
  if (kind) {
    if (!isPublicIP(bare)) throw new Error('blocked-address');
    return [{ address: bare, family: kind }];
  }
  const records = await abortable(
    new Promise((resolve, reject) => {
      dns.lookup(bare, { all: true, verbatim: true }, (err, res) => (err ? reject(err) : resolve(res)));
    }),
    signal,
  );
  const list = Array.isArray(records) ? records : records ? [records] : [];
  if (!list.length || list.some((entry) => !isPublicIP(entry?.address))) {
    throw new Error('blocked-address');
  }
  return list.map((entry) => ({
    address: entry.address,
    family: entry.family || (entry.address.includes(':') ? 6 : 4),
  }));
}

function makeResponse(status, rawHeaders, buf) {
  let decoded = null;
  const textOf = () => (decoded ??= new TextDecoder('utf-8').decode(buf));
  return {
    status,
    headers: rawHeaders || {},
    arrayBuffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    get text() { return textOf(); },
    get json() { return JSON.parse(textOf()); },
  };
}

function defaultHeaders(headers) {
  const out = { ...(headers || {}) };
  const keys = new Set(Object.keys(out).map((k) => k.toLowerCase()));
  if (!keys.has('user-agent')) out['User-Agent'] = DEFAULT_UA;
  if (!keys.has('accept-encoding')) out['Accept-Encoding'] = 'gzip, deflate, br';
  return out;
}

function headComplete(chunks) {
  const stripped = Buffer.concat(chunks)
    .toString('latin1')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  return !/<script\b[^>]*>/i.test(stripped) && /(?:<\/head\s*>|<body[\s>])/i.test(stripped);
}

function decoderFor(encoding, zlib) {
  const name = String(encoding || '').toLowerCase().trim();
  if (!zlib || !name || name === 'identity') return null;
  if (name === 'gzip' || name === 'x-gzip') return zlib.createGunzip?.() || null;
  if (name === 'deflate') return zlib.createInflate?.() || null;
  if (name === 'br') return zlib.createBrotliDecompress?.() || null;
  return null;
}

function destroyQuietly(stream) {
  try {
    stream?.destroy();
  } catch {}
}

function singleHop({ url, headers, addrs, maxBytes, truncate, stopAtHead, signal, transport, zlib }) {
  const parsed = new URL(url);
  return new Promise((resolve, reject) => {
    let done = false;
    let req = null;
    let res = null;
    let dec = null;

    const end = (err, value) => {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', onAbort);
      if (err) {
        destroyQuietly(dec);
        destroyQuietly(res);
        destroyQuietly(req);
        reject(err);
      } else {
        resolve(value);
      }
    };

    const onAbort = () => end(abortErr(signal));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      req = transport({
        protocol: parsed.protocol,
        hostname: parsed.hostname.replace(/^\[|\]$/g, ''),
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: defaultHeaders(headers),
        signal,
        lookup: (_host, opts, cb) => {
          if (typeof opts === 'function') return opts(null, addrs[0].address, addrs[0].family);
          if (opts?.all) return cb(null, addrs);
          return cb(null, addrs[0].address, addrs[0].family);
        },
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
        let stopped = false;

        const finishEarly = () => {
          stopped = true;
          destroyQuietly(dec);
          destroyQuietly(response);
          destroyQuietly(req);
          end(null, { status, headers: rawHeaders, buffer: Buffer.concat(chunks) });
        };

        const onData = (chunk) => {
          if (done || stopped) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          if (total + buf.length > maxBytes) {
            if (truncate) {
              const room = maxBytes - total;
              if (room > 0) chunks.push(buf.subarray(0, room));
              return finishEarly();
            }
            stopped = true;
            response.destroy(new Error('response-too-large'));
            return end(new Error('response-too-large'));
          }
          chunks.push(buf);
          total += buf.length;
          if (stopAtHead && headComplete(chunks)) finishEarly();
        };

        const onEnd = () => end(null, { status, headers: rawHeaders, buffer: Buffer.concat(chunks) });
        const onClose = () => {
          if (done) return;
          if (stopped && truncate) onEnd();
          else end(new Error('stream-closed'));
        };
        const onErr = (err) => {
          if (stopped && truncate) onEnd();
          else end(err);
        };

        dec = decoderFor(rawHeaders['content-encoding'], zlib);
        if (dec) {
          dec.on('data', onData);
          dec.on('end', onEnd);
          dec.on('error', onErr);
          response.on('data', (chunk) => {
            if (!done && !stopped) dec.write(chunk);
          });
          response.on('end', () => {
            if (!done && !stopped) dec.end();
          });
          response.on('close', onClose);
          response.on('error', onErr);
        } else {
          response.on('data', onData);
          response.on('end', onEnd);
          response.on('close', onClose);
          response.on('error', onErr);
        }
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
  const ms = Number.isFinite(opts.timeout) && opts.timeout > 0 ? opts.timeout : REQUEST_TIMEOUT_MS;
  const maxBytes = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : DEFAULT_MAX_BYTES;
  const maxRedirects = Number.isFinite(opts.maxRedirects) && opts.maxRedirects >= 0 ? opts.maxRedirects : MAX_REDIRECTS;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error('timeout')), ms);
  let cur = url;
  let headers = opts.headers;
  let hops = 0;

  try {
    while (true) {
      if (!validate(cur)) throw new Error('blocked-url');
      const parsed = new URL(cur);
      const transport = parsed.protocol === 'http:' ? deps.http?.request : deps.https?.request;
      if (typeof transport !== 'function') throw new Error('node-http-unavailable');
      const addrs = await resolvePublicAddrs(parsed.hostname, deps.dns, deps.net, ctl.signal);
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
      if (!REDIRECTS.has(hop.status) || typeof hop.headers?.location !== 'string' || !hop.headers.location.trim()) {
        return makeResponse(hop.status, hop.headers, hop.buffer);
      }
      if (++hops > maxRedirects) throw new Error('too-many-redirects');
      const next = new URL(hop.headers.location, cur).href;
      if (!validate(next)) throw new Error('blocked-redirect');
      if (headers && new URL(cur).origin !== new URL(next).origin) {
        headers = Object.fromEntries(
          Object.entries(headers).filter(([k]) => !/^(?:authorization|cookie|proxy-authorization)$/i.test(k)),
        );
      }
      cur = next;
    }
  } finally {
    clearTimeout(timer);
  }
}

async function request(url, opts = {}) {
  const deps = nodeDeps();
  if (deps) return nodeRequest(url, opts, deps);
  const validate = typeof opts.validateUrl === 'function' ? opts.validateUrl : fetchable;
  if (!validate(url)) throw new Error('blocked-url');
  const ms = Number.isFinite(opts.timeout) && opts.timeout > 0 ? opts.timeout : REQUEST_TIMEOUT_MS;
  const req = opts.headers ? { url, headers: opts.headers, throw: false } : { url, throw: false };
  const res = await withTimeout(requestUrl(req), ms);
  if (opts.maxBytes && res?.arrayBuffer && res.arrayBuffer.byteLength > opts.maxBytes && !opts.truncate) {
    throw new Error('response-too-large');
  }
  return res;
}

function fixedHostRequest(url, { headers, timeout = REQUEST_TIMEOUT_MS } = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return Promise.reject(new Error('blocked-url'));
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || !FIXED_HOSTS.has(parsed.hostname)) {
    return Promise.reject(new Error('blocked-url'));
  }
  const req = headers ? { url, headers, throw: false } : { url, throw: false };
  return withTimeout(requestUrl(req), timeout);
}

const isRefusal = (err) => REFUSALS.has(err?.message);

function jsonOf(res) {
  try {
    return res.json;
  } catch {
    return null;
  }
}

const headersOf = (res) => Object.fromEntries(
  Object.entries(res?.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]),
);

module.exports = {
  REQUEST_TIMEOUT_MS,
  MAX_REDIRECTS,
  DEFAULT_MAX_BYTES,
  request,
  fixedHostRequest,
  isRefusal,
  jsonOf,
  headersOf,
};
