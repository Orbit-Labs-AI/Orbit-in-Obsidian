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
    send, proxy: async () => proxy, lookup: async () => [address], verify: async () => [address],
  } });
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

test("HTTP and SOCKS tunnels carry the verified number, not a second hostname lookup", { tags: ["host.safe-fetch"] }, async t => {
  for (const route of ["PROXY", "SOCKS5"]) {
    const server = net.createServer(socket => {
      socket.once("data", chunk => {
        if (route === "PROXY") {
          assert.equal(chunk.toString(), "CONNECT " + ip + ":443 HTTP/1.1\r\nHost: " + ip + ":443\r\n\r\n");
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
    let bound = "";
    const send = socketTransport({ secure(raw, host) { bound = host; raw.destroy(); throw new Error("end of fixture"); } });
    await assert.rejects(web(send, route + " 127.0.0.1:" + port).fetch(request, life.signal), { code: "failed" });
    assert.equal(bound, "public.example");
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
  assert.deepEqual(reply.route, ["direct", "direct"]);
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
      verify: (host, signal) => verifyAddress(host, signal, async hop => {
        asked.push(hop.address);
        net.setEnabled(false);
        throw new Error("disconnected");
      }),
    },
  });
  await assert.rejects(source.fetch(request, life.signal), { code: "off" });
  assert.deepEqual(asked, ["1.1.1.1"]);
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
    }, ms => {
      deadlines.push(ms);
      const stop = new AbortController();
      world.later(ms, () => stop.abort());
      return stop.signal;
    });
    await world.run(start + (silent ? 2500 : 0));
    assert.deepEqual(await result, [ip]);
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
