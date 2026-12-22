import { createClock } from "./clock.mjs";
import { nodeTransport, nameService } from "./http.mjs";
import { printsAs } from "./print.mjs";

const headersOf = source => Object.fromEntries(new Headers(source));
const redirectCodes = new Set([301, 302, 303, 307, 308]);
const bytesOf = input => Buffer.from(input ?? "");

function responseOf({ status = 200, headers, json, text, body }) {
  const fields = headersOf(headers);
  if (json !== undefined) fields["content-type"] ??= "application/json";
  const bytes = [204, 205, 304].includes(status) ? Buffer.alloc(0) : bytesOf(json === undefined ? text ?? body : JSON.stringify(json));
  return { status, headers: fields, bytes };
}

function wait(clock, ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => { clock.clearTimeout(id); reject(signal.reason); };
    const id = clock.setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, ms);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

export function createNetwork({ clock = createClock(), latency = 0, addresses = {} } = {}) {
  const routes = [], calls = [], pending = new Set();
  const route = (method, target, reply, { times = Infinity, until = Infinity } = {}) => {
    const entry = { method: method.toUpperCase(), target, reply, times, until };
    routes.unshift(entry);
    return () => { entry.times = 0; };
  };
  const matches = (target, url) => typeof target === "function" ? target(url) : new URL(target).href === url.href;
  async function send({ method = "GET", url: raw, headers, body, signal }) {
    signal?.throwIfAborted();
    method = method.toUpperCase();
    const url = new URL(raw);
    url.hash = "";
    const request = { method, url, headers: headersOf(headers), body: bytesOf(body), signal };
    const call = { method, url: url.origin + url.pathname, at: clock.now() };
    calls.push(call);
    const found = routes.find(entry => entry.times > 0 && entry.until > clock.now() &&
      (entry.method === method || entry.method === "*") && matches(entry.target, url));
    if (!found) throw new Error("No offline route for " + method + " " + call.url);
    found.times--;
    pending.add(call);
    try {
      const { reply } = found;
      const ms = reply?.latency ?? latency;
      if (ms) await wait(clock, ms, signal);
      signal?.throwIfAborted();
      const result = typeof reply === "function" ? await reply(request) : reply;
      signal?.throwIfAborted();
      if (result.error) throw result.error;
      call.status = result.status ?? 200;
      return responseOf(result);
    } finally {
      pending.delete(call);
    }
  }

  async function follow(input) {
    let { method = "GET", url, body, redirect = "follow" } = input;
    const headers = headersOf(input.headers);
    for (let hops = 0; hops <= 20; hops++) {
      const result = await send({ ...input, method, headers, body, url });
      const { status, headers: { location } } = result;
      if (!redirectCodes.has(status) || !location || redirect === "manual") return { ...result, url, redirected: hops > 0 };
      if (redirect === "error") throw new TypeError("Unexpected redirect");
      const next = new URL(location, url);
      if (next.origin !== new URL(url).origin) {
        delete headers.authorization;
        delete headers.cookie;
      }
      if ((status === 303 && method !== "HEAD") || ([301, 302].includes(status) && method === "POST")) {
        method = "GET";
        body = undefined;
        delete headers["content-type"];
        delete headers["content-length"];
      }
      url = next.href;
    }
    throw new TypeError("Too many redirects");
  }
  async function fetch(input, init = {}) {
    const spec = input instanceof Request ? {
      url: input.url, method: input.method, signal: input.signal, headers: input.headers, redirect: input.redirect,
      body: input.body ? await input.arrayBuffer() : undefined,
    } : { url: String(input) };
    const result = await follow({ ...spec, ...init });
    const empty = [204, 205, 304].includes(result.status) || (init.method ?? spec.method) === "HEAD";
    const response = new Response(empty ? null : result.bytes, result);
    return Object.defineProperties(response, { url: { value: result.url }, redirected: { value: result.redirected } });
  }
  function requestUrl(input) {
    const options = typeof input === "string" ? { url: input } : input;
    const promise = follow(options).then(({ status, headers, bytes }) => {
      if (status >= 400 && options.throw !== false) throw Object.assign(new Error("Request failed, status " + status), { status, headers });
      return { status, headers, text: bytes.toString(), get json() { return JSON.parse(this.text); }, arrayBuffer: Uint8Array.from(bytes).buffer };
    });
    for (const key of ["json", "text", "arrayBuffer"]) Object.defineProperty(promise, key, { get: () => promise.then(response => response[key]) });
    return promise;
  }
  const builtins = { http: nodeTransport("http:", clock, send), https: nodeTransport("https:", clock, send), dns: nameService(addresses) };
  return printsAs({
    clock, route, calls, fetch, requestUrl, builtins,
    pending: () => pending.size,
    redirect: (method, url, location, status = 302) => route(method, url, { status, headers: { location } }),
    failNext: (method, url, code) => route(method, url, { error: Object.assign(new Error(code), { code }) }, { times: 1 }),
    limit: (method, url, duration) => {
      const until = clock.now() + duration;
      return route(method, url, () => ({ status: 429, headers: { "retry-after": String(Math.max(1, Math.ceil((until - clock.now()) / 1000))) } }), { until });
    },
  }, () => "offline network with " + pending.size + " requests in flight");
}
