import { EventEmitter } from "node:events";
import { Readable } from "node:stream";

function parse(protocol, input, opts, callback) {
  const options = typeof opts === "function" ? {} : opts ?? {};
  if (typeof input === "string" || input instanceof URL) return { ...options, url: String(input), callback: callback ?? opts };
  const { hostname, host, port, path = "/" } = input;
  const url = (input.protocol ?? protocol) + "//" + (hostname ?? host) + (port ? ":" + port : "") + path;
  return { ...input, ...options, url, callback: callback ?? opts };
}

export function nodeTransport(protocol, clock, send) {
  class Agent {
    requests = new Set();
    destroy() { for (const request of this.requests) request.destroy(new Error("Agent closed")); }
  }
  function request(input, options, callback) {
    const { url, method, headers, signal, agent, timeout, callback: listener } = parse(protocol, input, options, callback);
    const req = new EventEmitter();
    const controller = new AbortController();
    const chunks = [];
    let timer;
    const abort = () => req.destroy(signal.reason);
    const close = () => {
      clock.clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      agent?.requests?.delete(req);
      req.destroyed = true;
      req.emit("close");
    };
    req.write = chunk => { chunks.push(Buffer.from(chunk)); return true; };
    req.setTimeout = (ms, handler) => {
      clock.clearTimeout(timer);
      if (handler) req.once("timeout", handler);
      if (ms > 0) timer = clock.setTimeout(() => req.emit("timeout"), ms);
      return req;
    };
    req.destroy = error => {
      if (req.destroyed) return;
      controller.abort(error);
      close();
      if (error) req.emit("error", error);
    };
    req.end = chunk => {
      if (signal?.aborted) { abort(); return; }
      if (chunk != null) req.write(chunk);
      if (timeout) req.setTimeout(timeout);
      const body = Buffer.concat(chunks);
      send({ url, method, headers, body, signal: controller.signal }).then(result => {
        if (req.destroyed) return;
        clock.clearTimeout(timer);
        const response = Readable.from([result.bytes]);
        Object.assign(response, { statusCode: result.status, headers: result.headers, complete: false });
        response.once("end", () => { response.complete = true; });
        response.once("close", close);
        req.emit("response", response);
      }, error => req.destroy(error));
      return req;
    };
    if (typeof listener === "function") req.once("response", listener);
    signal?.addEventListener("abort", abort, { once: true });
    agent?.requests?.add(req);
    return req;
  }
  return { Agent, request, get: (...args) => request(...args).end() };
}

export function nameService(addresses) {
  const answer = (name, options) => {
    const address = addresses[name];
    if (!address) throw Object.assign(new Error("Unknown offline name: " + name), { code: "ENOTFOUND" });
    const rows = [address].flat().map(value => ({ address: value, family: value.includes(":") ? 6 : 4 }));
    return options?.all ? rows : rows[0];
  };
  const lookup = async (name, options) => answer(name, options);
  return {
    promises: { lookup },
    lookup(name, options, callback) {
      const done = callback ?? options;
      lookup(name, options).then(row => options?.all ? done(null, row) : done(null, row.address, row.family), done);
    },
  };
}
