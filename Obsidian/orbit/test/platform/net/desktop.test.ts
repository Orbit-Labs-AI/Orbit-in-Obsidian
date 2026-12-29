import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import { execFileSync } from "node:child_process";
import net from "node:net";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { test, type TestContext } from "node:test";
import { gzipSync, deflateSync, brotliCompressSync } from "node:zlib";
import { World } from "../../kit/world/world.ts";
import { createNetController } from "../../../src/platform/services/net.ts";
import { createWeb, type DesktopWeb, type Hop } from "../../../src/platform/net/channel.ts";
import { chooseProxy, decodeBody, socketTransport } from "../../../src/platform/desktop/web.ts";
import { verifyAddress } from "../../../src/platform/desktop/web-dns.ts";

const url = "https://public.example/path?key=1";
const ip = "93.184.216.34";
const request = { url, kind: "page" as const, most: 8192 };
const later = (ms: number, run: () => void) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};
const life = new AbortController();
function web(send: DesktopWeb["send"], proxy = "DIRECT", address = ip) {
  return createWeb({ signal: life.signal, later, online: () => true, ports: {
    send, proxy: async () => proxy, lookup: async () => [address],
    verify: async () => ({ kind: "public", addresses: [address] }),
  } });
}

function resolverReply(query: Buffer, records: Array<{ family: number; data: Buffer }>) {
  const packet = Buffer.from(query);
  packet.writeUInt16BE(0x8180, 2);
  packet.writeUInt16BE(records.length, 6);
  return Buffer.concat([packet, ...records.map(record => Buffer.concat([
    Buffer.from([192, 12, 0, record.family, 0, 1, 0, 0, 0, 1, 0, record.data.length]), record.data,
  ]))]);
}

async function listen(t: TestContext, server: net.Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

test("Chromium may select a proxy for just this site, including a LAN or company host", { tags: ["host.safe-fetch"] }, async () => {
  for (const route of ["PROXY 192.168.1.2:7890", "SOCKS5 [fd00::1]:1080", "PROXY office.example:8080"]) {
    const result = await chooseProxy("https://public.example", async origin => origin.includes("public.example") ? route : "DIRECT");
    assert.equal(result, route);
  }
});

test("HTTP and SOCKS tunnels carry the host's name to a proxy", { tags: ["host.safe-fetch"] }, async t => {
  for (const route of ["PROXY", "SOCKS5"]) {
    const server = net.createServer(socket => {
      socket.once("data", chunk => {
        if (route === "PROXY") {
          assert.equal(chunk.toString(), "CONNECT public.example:443 HTTP/1.1\r\nHost: public.example:443\r\n\r\n");
          socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
        } else {
          assert.deepEqual([...chunk], [5, 1, 0]);
          socket.write(Buffer.from([5, 0]));
          socket.once("data", bytes => {
            const name = Buffer.from("public.example", "ascii");
            assert.deepEqual([...bytes], [5, 1, 0, 3, name.length, ...name, 1, 187]);
            socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          });
        }
      });
    });
    const port = await listen(t, server);
    let bound = "";
    const send = socketTransport({ secure(raw, host) { bound = host; raw.destroy(); throw new Error("end of fixture"); } });
    await assert.rejects(web(send, route + " 127.0.0.1:" + port).fetch(request, life.signal), { code: "failed" });
    assert.equal(bound, "public.example");
  }
});

test("a public literal URL reaches a proxy as a number and skips lookup and proof", { tags: ["host.safe-fetch"] }, async t => {
  for (const route of ["PROXY", "SOCKS5"]) {
    const server = net.createServer(socket => {
      socket.once("data", chunk => {
        if (route === "PROXY") {
          assert.equal(chunk.toString(), "CONNECT 93.184.216.34:443 HTTP/1.1\r\nHost: 93.184.216.34:443\r\n\r\n");
          socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
        } else {
          assert.deepEqual([...chunk], [5, 1, 0]);
          socket.write(Buffer.from([5, 0]));
          socket.once("data", bytes => {
            assert.deepEqual([...bytes], [5, 1, 0, 1, 93, 184, 216, 34, 1, 187]);
            socket.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]));
          });
        }
      });
    });
    const port = await listen(t, server);
    const send = socketTransport({ secure(raw) { raw.destroy(); throw new Error("end of fixture"); } });
    const source = createWeb({ signal: life.signal, later, online: () => true, ports: {
      send, proxy: async () => route + " 127.0.0.1:" + port,
      lookup: async () => { throw new Error("lookup must not run for a literal"); },
      verify: async () => { throw new Error("verify must not run for a literal"); },
    } });
    await assert.rejects(source.fetch({ ...request, url: "https://93.184.216.34/" }, life.signal), { code: "failed" });
  }
});

test("a proxy asking for credentials never gets a retry or direct fallback", { tags: ["host.safe-fetch"] }, async t => {
  let connects = 0;
  const port = await listen(t, net.createServer(socket => {
    connects++;
    socket.once("data", () => socket.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n"));
  }));
  await assert.rejects(web(socketTransport(), "PROXY 127.0.0.1:" + port + "; DIRECT").fetch(request, life.signal), { code: "proxy" });
  assert.equal(connects, 1);
});

test("isolated socket preserves Host but not cookies, decodes gzip, deflate and br, rejects truncated or oversized data", { tags: ["host.safe-fetch"] }, async t => {
  const body = Buffer.from("hello".repeat(800));
  const replies = [
    ["gzip", gzipSync(body)], ["deflate", deflateSync(body)], ["br", brotliCompressSync(body)],
    ["gzip", gzipSync(body).subarray(0, -6)], ["gzip", gzipSync(Buffer.alloc(8193))], ["zstd", body],
  ] as const;
  let n = 0;
  const port = await listen(t, http.createServer((req, res) => {
    assert.equal(req.url, "/path?key=1");
    assert.equal(req.headers.host, "public.example");
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.referer, undefined);
    const [encoding, bytes] = replies[n++]!;
    res.writeHead(200, { "Content-Encoding": encoding, "Set-Cookie": "auth=secret", "Content-Length": bytes.length });
    res.end(bytes);
  }));
  const send = socketTransport({
    dial(address, number) {
      assert.equal(address, ip);
      assert.equal(number, 443);
      return net.connect(port, "127.0.0.1");
    },
    secure: socket => socket,
  });
  const source = web(send);
  for (let i = 0; i < 3; i++) {
    const reply = await source.fetch(request, life.signal);
    assert.equal(reply.headers["set-cookie"], undefined);
    assert.equal(Buffer.from(reply.body).equals(body), true);
  }
  for (const code of ["failed", "too-large", "failed"]) await assert.rejects(source.fetch(request, life.signal), { code });
});

test("a truncated body that fails before the first read rejects only its request", { tags: ["host.safe-fetch"] }, async t => {
  const errors: Error[] = [];
  const escaped = (error: Error) => { errors.push(error); };
  process.on("uncaughtExceptionMonitor", escaped);
  t.after(() => { process.off("uncaughtExceptionMonitor", escaped); });
  for (const [encoding, bytes] of [["gzip", gzipSync("short")], ["deflate", deflateSync("short")]] as const) {
    const response = new http.IncomingMessage(new net.Socket());
    response.headers["content-encoding"] = encoding;
    const body = decodeBody(response);
    const closed = new Promise<void>(resolve => body.once("close", resolve));
    response.push(bytes.subarray(0, -2));
    response.complete = true;
    response.push(null);
    await closed;
    await assert.rejects(buffer(body), { code: "Z_BUF_ERROR" });
  }
  assert.deepEqual(errors, []);
});

test("late decompression errors after input ends or mid-stream socket close never escape the request", { tags: ["host.safe-fetch"] }, async t => {
  const errors: Error[] = [];
  const escaped = (error: Error) => { errors.push(error); };
  process.on("uncaughtExceptionMonitor", escaped);
  t.after(() => { process.off("uncaughtExceptionMonitor", escaped); });

  const sourceText = Buffer.from("truncated-payload-".repeat(20000));
  for (const [encoding, bytes] of [["gzip", gzipSync(sourceText)], ["deflate", deflateSync(sourceText)], ["br", brotliCompressSync(sourceText)]] as const) {
    const response = new http.IncomingMessage(new net.Socket());
    response.headers["content-encoding"] = encoding;
    const stream = decodeBody(response);
    const rejected = assert.rejects(buffer(stream), { code: "Z_BUF_ERROR" });
    response.push(bytes.subarray(0, bytes.length - 8));
    response.complete = true;
    response.push(null);
    await rejected;
  }

  const full = gzipSync(sourceText);
  const port = await listen(t, http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Encoding": "gzip", "Content-Length": full.length });
    res.write(full.subarray(0, Math.floor(full.length / 2)), () => res.socket?.destroy());
  }));
  const send = socketTransport({
    dial: () => net.connect(port, "127.0.0.1"),
    secure: socket => socket,
  });
  await assert.rejects(web(send).fetch({ ...request, most: sourceText.length }, life.signal), { code: "failed" });
  assert.deepEqual(errors, []);
});

test("pinned DNS-over-HTTPS checks both address families and rejects incomplete answers", { tags: ["host.safe-fetch"] }, async () => {
  const families: number[] = [];
  const resolver = async (hop: Hop) => {
    assert.equal(hop.address, "1.1.1.1");
    assert.deepEqual(hop.headers, { Accept: "application/dns-message" });
    const query = Buffer.from(hop.url.searchParams.get("dns")!, "base64url");
    const family = query.readUInt16BE(query.length - 4);
    families.push(family);
    query.writeUInt16BE(0x8180, 2);
    query.writeUInt16BE(1, 6);
    const data = family === 1 ? Buffer.from([93, 184, 216, 34]) : Buffer.alloc(16);
    const packet = Buffer.concat([query, Buffer.from([192, 12, 0, family, 0, 1, 0, 0, 0, 1, 0, data.length]), data]);
    return { status: 200, headers: {}, out: (async function* () { yield packet; })() };
  };
  await assert.rejects(verifyAddress("public.example", life.signal, resolver), { code: "blocked-address" });
  assert.deepEqual(families, [1, 28]);
  await assert.rejects(verifyAddress("public.example", life.signal, async () =>
    ({ status: 200, headers: {}, out: (async function* () { yield new Uint8Array(1); })() })), { code: "blocked-address" });
});

test("a redirect closes a compressed body before parsing it, and the final head closes early", { tags: ["host.safe-fetch"] }, async t => {
  const closed = Promise.withResolvers<void>();
  const server = http.createServer((req, res) => {
    if (req.url !== "/other") {
      res.writeHead(301, { Location: "/other", "Content-Encoding": "gzip" });
      res.end("not a gzip stream");
      return;
    }
    res.writeHead(200, { "Content-Encoding": "gzip" });
    res.write(gzipSync("<head><title>Done</title></head>"));
    res.once("close", () => closed.resolve());
  });
  const port = await listen(t, server);
  const send = socketTransport({ dial: () => net.connect(port, "127.0.0.1"), secure: socket => socket });
  const reply = await web(send).fetch({ ...request, kind: "head" }, life.signal);
  assert.deepEqual(reply.route, ["verified", "verified"]);
  assert.equal(new TextDecoder().decode(reply.body), "<head><title>Done</title></head>");
  await closed.promise;
});

test("public-looking neighbours of this device never get a socket, including through a proxy", { tags: ["host.safe-fetch"] }, async t => {
  t.mock.method(os, "networkInterfaces", () => ({ wifi: [
    { address: "2408:8207:1234:5678::123", family: "IPv6", cidr: "2408:8207:1234:5678::123/64" },
    { address: "93.184.215.130", family: "IPv4", cidr: "93.184.215.130/25" },
  ] }));
  let dials = 0;
  const send = socketTransport({ dial() { dials++; throw new Error("unexpected dial"); } });
  for (const address of ["2408:8207:1234:5678::1", "93.184.215.253"]) {
    for (const route of ["DIRECT", "PROXY 127.0.0.1:7890"]) {
      await assert.rejects(web(send, route, address).fetch(request, life.signal), { code: "blocked-address" });
    }
  }
  assert.equal(dials, 0);
});

test("a TLS server with the wrong certificate gets no HTTP request", { tags: ["host.safe-fetch"], timeout: 5000 }, async t => {
  const folder = mkdtempSync(join(os.tmpdir(), "orbit-tls-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const key = join(folder, "key.pem"), cert = join(folder, "cert.pem");
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1",
      "-nodes", "-days", "1", "-subj", "/CN=wrong.example", "-keyout", key, "-out", cert], { stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return t.skip("OpenSSL unavailable");
    throw error;
  }
  let requests = 0, handshakes = 0;
  const server = https.createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (_req, res) => { requests++; res.end(); });
  server.on("tlsClientError", () => handshakes++);
  const port = await listen(t, server);
  const send = socketTransport({ dial: () => net.connect(port, "127.0.0.1") });
  const closed = once(server, "tlsClientError");
  await assert.rejects(web(send).fetch(request, life.signal), { code: "failed" });
  await closed;
  assert.equal(handshakes, 1);
  assert.equal(requests, 0);
});

test("stopping a caller after headers closes the real socket on the server", { tags: ["host.safe-fetch"] }, async t => {
  const started = Promise.withResolvers<void>(), closed = Promise.withResolvers<void>();
  const server = http.createServer((_req, res) => {
    res.writeHead(200);
    res.write("open", () => started.resolve());
    res.once("close", () => closed.resolve());
  });
  const port = await listen(t, server);
  const stop = new AbortController();
  const send = socketTransport({ dial: () => net.connect(port, "127.0.0.1"), secure: socket => socket });
  const result = assert.rejects(web(send).fetch(request, stop.signal), { code: "stopped" });
  await started.promise;
  stop.abort();
  await result;
  await closed.promise;
  assert.equal(await new Promise<number>((done, reject) => server.getConnections((e, n) => e ? reject(e) : done(n))), 0);
});

test("switching off during secure DNS stops the first question and never contacts the next resolver", { tags: ["host.safe-fetch"] }, async () => {
  const world = new World(), net = createNetController({ signal: life.signal, transport: async () => { throw new Error("unexpected"); } });
  const asked: string[] = [];
  const source = createWeb({
    signal: life.signal, online: () => net.service.online, switchedOff: () => net.switchedOff, later: world.later.bind(world),
    ports: {
      proxy: async () => "PROXY 127.0.0.1:7890", lookup: async () => [], send: async () => { throw new Error("unexpected"); },
      verify: (host, signal, proxy) => verifyAddress(host, signal, async hop => {
        asked.push(hop.name ?? hop.address ?? "");
        net.setEnabled(false);
        throw new Error("disconnected");
      }, proxy),
    },
  });
  await assert.rejects(source.fetch(request, life.signal), { code: "off" });
  assert.deepEqual(asked, ["cloudflare-dns.com"]);
  assert.equal(world.waiting, 0);
});

test("each resolver has its own deadline; a timeout or SERVFAIL uses the next, not a private answer", { tags: ["host.safe-fetch"] }, async () => {
  for (const silent of [true, false]) {
    const world = new World(), start = world.now, questions: string[] = [], deadlines: number[] = [];
    const result = verifyAddress("public.example", life.signal, async hop => {
      const packet = Buffer.from(hop.url.searchParams.get("dns")!, "base64url");
      const family = packet.readUInt16BE(packet.length - 4);
      questions.push(hop.address + ":" + family);
      const first = hop.address === "1.1.1.1";
      if (first && silent) return new Promise<never>(() => {});
      packet.writeUInt16BE(first ? 0x8182 : 0x8180, 2);
      const a = !first && family === 1;
      if (a) packet.writeUInt16BE(1, 6);
      return { status: 200, headers: {}, out: (async function* () {
        yield packet;
        if (a) yield Buffer.from([192, 12, 0, 1, 0, 1, 0, 0, 0, 1, 0, 4, 93, 184, 216, 34]);
      })() };
    }, undefined, ms => {
      deadlines.push(ms);
      const stop = new AbortController();
      world.later(ms, () => stop.abort());
      return stop.signal;
    });
    await world.run(start + (silent ? 2500 : 0));
    assert.deepEqual(await result, { kind: "public", addresses: [ip] });
    assert.deepEqual(deadlines, [2500, 2500]);
    assert.deepEqual(questions, ["1.1.1.1:1", "223.5.5.5:1", "223.5.5.5:28"]);
  }
});

test("a declared oversize reply is closed before its body starts and leaves no open socket", { tags: ["host.safe-fetch"], timeout: 5000 }, async t => {
  const closed = Promise.withResolvers<void>();
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Length": request.most + 1 });
    res.flushHeaders();
    res.once("close", () => closed.resolve());
  });
  t.after(() => server.closeAllConnections());
  const port = await listen(t, server);
  const send = socketTransport({ dial: () => net.connect(port, "127.0.0.1"), secure: socket => socket });
  await assert.rejects(web(send).fetch(request, life.signal), { code: "too-large" });
  await closed.promise;
  assert.equal(await new Promise<number>((done, reject) => server.getConnections((e, n) => e ? reject(e) : done(n))), 0);
});

test("a proxy that refuses every number and every resolver still loads the site by name", { tags: ["host.safe-fetch"] }, async t => {
  const targets: string[] = [];
  const server = net.createServer(socket => {
    socket.on("error", () => {});
    let stage = "connect", held = "";
    socket.on("data", chunk => {
      held += chunk.toString("latin1");
      if (stage === "connect" && held.includes("\r\n\r\n")) {
        const target = /^CONNECT ([^ ]+) HTTP\/1\.1/.exec(held)?.[1] ?? "";
        targets.push(target);
        held = "";
        if (target === "public.example:443") {
          stage = "request";
          socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
        } else {
          stage = "refused";
          socket.end("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n");
        }
      } else if (stage === "request" && held.includes("\r\n\r\n")) {
        stage = "done";
        held = "";
        socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
      }
    });
  });
  const port = await listen(t, server);
  const send = socketTransport({ dial: () => net.connect(port, "127.0.0.1"), secure: raw => raw });
  const source = createWeb({ signal: life.signal, later, online: () => true, ports: {
    proxy: async () => "PROXY 127.0.0.1:" + port, lookup: async () => [ip], send,
    verify: (host, signal, via) => verifyAddress(host, signal, send, via),
  } });
  const reply = await source.fetch(request, life.signal);
  assert.equal(new TextDecoder().decode(reply.body), "ok");
  assert.deepEqual(reply.route, ["http"]);
  assert.deepEqual(targets, [
    "cloudflare-dns.com:443", "1.1.1.1:443", "dns.alidns.com:443", "223.5.5.5:443", "public.example:443",
  ]);
});

test("a resolver answering a private address refuses through a proxy", { tags: ["host.safe-fetch"] }, async t => {
  const targets: string[] = [];
  const server = net.createServer(socket => {
    socket.on("error", () => {});
    let stage = "connect", held = "";
    socket.on("data", chunk => {
      held += chunk.toString("latin1");
      if (stage === "connect" && held.includes("\r\n\r\n")) {
        const target = /^CONNECT ([^ ]+) HTTP\/1\.1/.exec(held)?.[1] ?? "";
        targets.push(target);
        held = "";
        stage = "request";
        socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
      } else if (stage === "request" && held.includes("\r\n\r\n")) {
        const dns = /dns=([^ &\r\n]+)/.exec(held)?.[1] ?? "";
        const query = Buffer.from(dns, "base64url");
        query.writeUInt16BE(0x8180, 2);
        query.writeUInt16BE(1, 6);
        const packet = Buffer.concat([query, Buffer.from([192, 12, 0, 1, 0, 1, 0, 0, 0, 1, 0, 4, 10, 0, 0, 1])]);
        held = "";
        stage = "done";
        socket.end(Buffer.concat([
          Buffer.from("HTTP/1.1 200 OK\r\nContent-Type: application/dns-message\r\nConnection: close\r\nContent-Length: " + packet.length + "\r\n\r\n", "latin1"),
          packet,
        ]));
      }
    });
  });
  const port = await listen(t, server);
  const send = socketTransport({ dial: () => net.connect(port, "127.0.0.1"), secure: raw => raw });
  const source = createWeb({ signal: life.signal, later, online: () => true, ports: {
    proxy: async () => "PROXY 127.0.0.1:" + port, lookup: async () => [ip], send,
    verify: (host, signal, via) => verifyAddress(host, signal, send, via),
  } });
  await assert.rejects(source.fetch(request, life.signal), { code: "blocked-address" });
  assert.deepEqual(targets, ["cloudflare-dns.com:443"]);
});

test("a TUN fake address is dialled only with the lookup's permission", { tags: ["host.safe-fetch"] }, async t => {
  t.mock.method(os, "networkInterfaces", () => ({ utun3: [
    { address: "198.18.0.1", family: "IPv4", cidr: "198.18.0.1/15" },
  ] }));
  const body = Buffer.from("ok");
  const server = http.createServer((_req, res) => { res.writeHead(200, { "Content-Length": body.length }); res.end(body); });
  const port = await listen(t, server);
  const dialed: Array<{ address: string; port: number }> = [];
  let tlsHost = "";
  const send = socketTransport({
    dial(address, number) { dialed.push({ address, port: number }); return net.connect(port, "127.0.0.1"); },
    secure(raw, host) { tlsHost = host; return raw; },
  });
  const source = createWeb({ signal: life.signal, later, online: () => true, ports: {
    proxy: async () => "DIRECT", send, lookup: async () => ["198.18.0.5"],
    verify: async () => ({ kind: "unreachable" }),
  } });
  const reply = await source.fetch(request, life.signal);
  assert.equal(new TextDecoder().decode(reply.body), "ok");
  assert.deepEqual(dialed, [{ address: "198.18.0.5", port: 443 }]);
  assert.equal(tlsHost, "public.example");
  for (const answers of [["192.168.1.50"], ["198.18.0.5", "192.168.1.50"], ["198.18.0.5", "10.0.0.1"]]) {
    let sends = 0;
    const refusedSource = createWeb({ signal: life.signal, later, online: () => true, ports: {
      proxy: async () => "DIRECT", lookup: async () => answers,
      verify: async () => ({ kind: "public", addresses: [ip] }),
      send: async () => { sends++; throw new Error("unexpected send"); },
    } });
    await assert.rejects(refusedSource.fetch(request, life.signal), { code: "blocked-address" });
    assert.equal(sends, 0);
  }
  let directDials = 0;
  const guard = socketTransport({ dial() { directDials++; throw new Error("unexpected dial"); } });
  await assert.rejects(guard({ url: new URL(url), address: "198.18.0.5", proxy: undefined, headers: {}, signal: life.signal }), { code: "blocked-address" });
  await assert.rejects(guard({ url: new URL(url), address: "10.0.0.1", proxy: undefined, headers: {}, signal: life.signal }), { code: "blocked-address" });
  assert.equal(directDials, 0);
});

test("IPv4 answers count when the IPv6 question fails, and a private answer refuses", { tags: ["host.safe-fetch"] }, async () => {
  const asked: string[] = [];
  const aOnly = async (hop: Hop) => {
    const query = Buffer.from(hop.url.searchParams.get("dns")!, "base64url");
    const family = query.readUInt16BE(query.length - 4);
    asked.push((hop.address ?? hop.name) + ":" + family);
    if (family === 28) return { status: 502, headers: {}, out: (async function* () {})() };
    return { status: 200, headers: {}, out: (async function* () {
      yield resolverReply(query, [{ family: 1, data: Buffer.from([93, 184, 216, 34]) }]);
    })() };
  };
  assert.deepEqual(await verifyAddress("public.example", life.signal, aOnly), { kind: "public", addresses: [ip] });
  assert.deepEqual(asked, ["1.1.1.1:1", "1.1.1.1:28"]);
  const privateAnswer = async (hop: Hop) => {
    const query = Buffer.from(hop.url.searchParams.get("dns")!, "base64url");
    const family = query.readUInt16BE(query.length - 4);
    const records = family === 1
      ? [{ family: 1, data: Buffer.from([93, 184, 216, 34]) }]
      : [{ family: 28, data: Buffer.from([0xfd, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]) }];
    return { status: 200, headers: {}, out: (async function* () { yield resolverReply(query, records); })() };
  };
  await assert.rejects(verifyAddress("public.example", life.signal, privateAnswer), { code: "blocked-address" });
});

test("the second resolver answers after the first fails", { tags: ["host.safe-fetch"] }, async () => {
  const asked: string[] = [];
  const proof = await verifyAddress("public.example", life.signal, async hop => {
    const query = Buffer.from(hop.url.searchParams.get("dns")!, "base64url");
    const family = query.readUInt16BE(query.length - 4);
    asked.push((hop.address ?? hop.name) + ":" + family);
    if (hop.address === "1.1.1.1") throw new Error("offline");
    const records = family === 1 ? [{ family: 1, data: Buffer.from([93, 184, 216, 34]) }] : [];
    return { status: 200, headers: {}, out: (async function* () { yield resolverReply(query, records); })() };
  });
  assert.deepEqual(proof, { kind: "public", addresses: [ip] });
  assert.deepEqual(asked, ["1.1.1.1:1", "223.5.5.5:1", "223.5.5.5:28"]);
});

test("a cut-off or malformed DoH answer refuses cleanly, while TC is accepted", { tags: ["host.safe-fetch"] }, async () => {
  const queryOf = (hop: Hop) => Buffer.from(hop.url.searchParams.get("dns")!, "base64url");
  const tc = await verifyAddress("public.example", life.signal, async hop => {
    const query = queryOf(hop);
    const records = query.readUInt16BE(query.length - 4) === 1 ? [{ family: 1, data: Buffer.from([93, 184, 216, 34]) }] : [];
    const packet = resolverReply(query, records);
    packet.writeUInt16BE(0x8200, 2);
    return { status: 200, headers: {}, out: (async function* () { yield packet; })() };
  });
  assert.deepEqual(tc, { kind: "public", addresses: [ip] });
  for (const tail of [Buffer.from([192, 12, 0, 1]), Buffer.from([5, 97, 98])]) {
    await assert.rejects(verifyAddress("public.example", life.signal, async hop => {
      const query = queryOf(hop);
      query.writeUInt16BE(0x8180, 2);
      query.writeUInt16BE(1, 6);
      return { status: 200, headers: {}, out: (async function* () { yield Buffer.concat([query, tail]); })() };
    }), { code: "blocked-address" });
  }
  await assert.rejects(verifyAddress("public.example", life.signal, async hop => {
    const query = queryOf(hop);
    query.writeUInt16BE(0x8003, 2);
    return { status: 200, headers: {}, out: (async function* () { yield query; })() };
  }), { code: "blocked-address" });
});

test("every resolved public address is checked against local device subnets on TUN and proxy hops", { tags: ["host.safe-fetch"] }, async t => {
  t.mock.method(os, "networkInterfaces", () => ({
    utun3: [{ address: "198.18.0.1", family: "IPv4", cidr: "198.18.0.1/15" }],
    wifi: [
      { address: "2408:8207:1234:5678::123", family: "IPv6", cidr: "2408:8207:1234:5678::123/64" },
      { address: "93.184.215.130", family: "IPv4", cidr: "93.184.215.130/25" },
    ],
  }));
  let dials = 0;
  const send = socketTransport({ dial() { dials++; throw new Error("unexpected dial"); } });
  const cases = [
    { proxy: "DIRECT", lookup: ["198.18.0.5"], verify: ["2408:8207:1234:5678::1"] },
    { proxy: "PROXY 127.0.0.1:7890", lookup: ["93.184.216.34", "2408:8207:1234:5678::1"], verify: ["93.184.216.34", "2408:8207:1234:5678::1"] },
    { proxy: "PROXY 127.0.0.1:7890", lookup: ["93.184.216.34"], verify: ["93.184.215.253"] },
  ];
  for (const item of cases) {
    const source = createWeb({ signal: life.signal, later, online: () => true, ports: {
      proxy: async () => item.proxy, lookup: async () => item.lookup, send,
      verify: async () => ({ kind: "public", addresses: item.verify }),
    } });
    await assert.rejects(source.fetch(request, life.signal), { code: "blocked-address" });
  }
  assert.equal(dials, 0);
});

test("socketTransport refuses unvalidated names, non-443 ports and proxy synthetic permission", { tags: ["host.safe-fetch"] }, async () => {
  let dials = 0;
  const send = socketTransport({ dial() { dials++; throw new Error("unexpected dial"); } });
  const proxy = { kind: "http" as const, host: "127.0.0.1", port: 7890 };
  const bad: Hop[] = [
    { url: new URL(url), name: "198.18.0.5", proxy, headers: {}, signal: life.signal },
    { url: new URL(url), name: "127.0.0.1", proxy, headers: {}, signal: life.signal },
    { url: new URL(url), name: "localhost", proxy, headers: {}, signal: life.signal },
    { url: new URL(url), name: "printer.local", proxy, headers: {}, signal: life.signal },
    { url: new URL(url), name: "public.example\r\nX: y", proxy, headers: {}, signal: life.signal },
    { url: new URL(url), name: "public.example", address: ip, proxy, headers: {}, signal: life.signal },
    { url: new URL(url), name: "public.example", proxy: undefined, headers: {}, signal: life.signal },
    { url: new URL("https://public.example:8443/"), address: ip, proxy: undefined, headers: {}, signal: life.signal },
    { url: new URL(url), address: "198.18.0.5", allowSynthetic: true, proxy, headers: {}, signal: life.signal },
  ];
  for (const hop of bad) await assert.rejects(send(hop), { code: "blocked-address" });
  assert.equal(dials, 0);
});

test("a reachable resolver with no public address refuses instead of becoming unreachable", { tags: ["host.safe-fetch"] }, async () => {
  const queryOf = (hop: Hop) => Buffer.from(hop.url.searchParams.get("dns")!, "base64url");
  for (const kind of ["nodata", "cname"]) {
    const send = async (hop: Hop) => {
      const query = queryOf(hop);
      let packet = resolverReply(query, []);
      if (kind === "cname") {
        packet.writeUInt16BE(1, 6);
        packet = Buffer.concat([packet, Buffer.from([192, 12, 0, 5, 0, 1, 0, 0, 0, 1, 0, 2, 192, 12])]);
      }
      return { status: 200, headers: {}, out: (async function* () { yield packet; })() };
    };
    await assert.rejects(verifyAddress("intranet.corp.example", life.signal, send), { code: "blocked-address" });
  }
  const partial = await verifyAddress("intranet.corp.example", life.signal, async hop => {
    const query = queryOf(hop);
    if (query.readUInt16BE(query.length - 4) === 1) {
      return { status: 200, headers: {}, out: (async function* () { yield resolverReply(query, []); })() };
    }
    throw new Error("v6 unavailable");
  });
  assert.deepEqual(partial, { kind: "unreachable" });
});

test("behind a proxy a stalled resolver name still tries the numeric resolver and refuses its private answer", { tags: ["host.safe-fetch"] }, async () => {
  const world = new World(), asked: string[] = [], deadlines: number[] = [];
  const proxy = { kind: "http" as const, host: "127.0.0.1", port: 7890 };
  const pending = verifyAddress("private.example", life.signal, async hop => {
    const label = hop.name ?? hop.address ?? "";
    const query = Buffer.from(hop.url.searchParams.get("dns")!, "base64url");
    const family = query.readUInt16BE(query.length - 4);
    asked.push(label + ":" + family);
    if (hop.name !== undefined) return new Promise<never>(() => {});
    query.writeUInt16BE(0x8180, 2);
    query.writeUInt16BE(1, 6);
    return { status: 200, headers: {}, out: (async function* () {
      yield Buffer.concat([query, Buffer.from([192, 12, 0, 1, 0, 1, 0, 0, 0, 1, 0, 4, 10, 0, 0, 1])]);
    })() };
  }, proxy, ms => {
    deadlines.push(ms);
    const stop = new AbortController();
    world.later(ms, () => stop.abort());
    return stop.signal;
  });
  await world.finish(assert.rejects(pending, { code: "blocked-address" }));
  assert.deepEqual(deadlines, [1250, 1250]);
  assert.deepEqual(asked, ["cloudflare-dns.com:1", "1.1.1.1:1"]);
});
