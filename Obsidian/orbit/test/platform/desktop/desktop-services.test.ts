import { join } from "node:path";
import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { Refusal } from "../../../src/kernel/index.ts";
import { desktopNetTransport } from "../../../src/platform/desktop/net.ts";
import { createDesktopProcesses } from "../../../src/platform/desktop/processes.ts";
import { createNetController, createObsidianNet } from "../../../src/platform/services/net.ts";

const programFile = join(import.meta.dirname, "program.mjs");

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("desktop processes counts starts, enforces concurrency and output limits, streams open, and kills process trees on unload", { tags: ["jobs.git-budget"] }, async () => {
  const life = new AbortController();
  const proc = createDesktopProcesses({ signal: life.signal, maxConcurrent: 2, maxOutputBytes: 4096 });

  const results = await Promise.all([1, 2, 3, 4].map(n =>
    proc.service.run({
      program: process.execPath,
      args: [programFile, "item", String(n)],
    }, new AbortController().signal),
  ));
  assert.equal(results.length, 4);
  assert.deepEqual(results.map(r => new TextDecoder().decode(r.out)), ["item-1", "item-2", "item-3", "item-4"]);
  assert.equal(proc.stats.starts, 4);
  assert.equal(proc.stats.peak, 2);
  assert.equal(proc.stats.active, 0);

  await assert.rejects(
    proc.service.run({
      program: process.execPath,
      args: [programFile, "large"],
    }, new AbortController().signal),
    err => err instanceof Refusal && err.code === "too-large",
  );

  const streamStop = new AbortController();
  const handle = proc.service.open({
    program: process.execPath,
    args: [programFile, "echo"],
  }, streamStop.signal);
  await handle.write("hello\n");
  const chunks: string[] = [];
  for await (const chunk of handle.out) chunks.push(new TextDecoder().decode(chunk));
  assert.equal(await handle.ended, 0);
  assert.equal(chunks.join(""), "echo:hello\n");

  const eofHandle = proc.service.open({
    program: process.execPath,
    args: [programFile, "eof"],
  }, new AbortController().signal);
  await eofHandle.write("a".repeat(2048));
  await eofHandle.closeInput?.();
  const eofChunks: string[] = [];
  for await (const chunk of eofHandle.out) eofChunks.push(new TextDecoder().decode(chunk));
  assert.equal(await eofHandle.ended, 0);
  assert.equal(eofChunks.join(""), "eof:2048");
  const errOut = await eofHandle.err;
  assert.ok(errOut !== undefined && errOut.length === 256 * 1024 && errOut.endsWith("TAIL"));

  const sleeper = proc.service.open({
    program: process.execPath,
    args: [programFile, "tree"],
  }, new AbortController().signal);
  const firstChunk = await sleeper.out[Symbol.asyncIterator]().next();
  assert.equal(firstChunk.done, false);
  const [parentPid, childPid, grandchildPid] = new TextDecoder().decode(firstChunk.value).trim().split(",").map(Number);
  assert.ok(parentPid && childPid && grandchildPid);
  assert.equal(isAlive(parentPid), true);
  assert.equal(isAlive(childPid), true);
  assert.equal(isAlive(grandchildPid), true);

  await proc.dispose();
  assert.equal(proc.stats.active, 0);
  assert.equal(isAlive(parentPid), false);
  assert.equal(isAlive(childPid), false);
  assert.equal(isAlive(grandchildPid), false);
});

test("a grandchild in its own session ends with the run it came from", async () => {
  const proc = createDesktopProcesses({ signal: new AbortController().signal, maxConcurrent: 2 });
  const stop = new AbortController();
  try {
    const handle = proc.service.open({
      program: process.execPath,
      args: [programFile, "session"],
    }, stop.signal);
    const first = await handle.out[Symbol.asyncIterator]().next();
    const grandchild = Number(new TextDecoder().decode(first.value).trim());
    assert.ok(Number.isInteger(grandchild) && grandchild > 0);
    assert.equal(isAlive(grandchild), true);
    stop.abort();
    await assert.rejects(handle.ended, { code: "stopped" });
    assert.equal(isAlive(grandchild), false);
  } finally {
    await proc.dispose();
  }
});

test("desktop net enforces streaming size limit, redirects without leaking auth headers, and aborts sockets", async t => {
  const seenAuth: (string | undefined)[] = [];
  const server = http.createServer((req, res) => {
    seenAuth.push(req.headers.authorization);
    if (req.url === "/ok") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("hello desktop");
      return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "/ok" });
      res.end();
      return;
    }
    if (req.url === "/huge") {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      for (let i = 0; i < 64; i++) res.write(Buffer.alloc(1024, 65));
      res.end();
      return;
    }
    if (req.url === "/hang") {
      res.writeHead(200, { "content-type": "text/plain" });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;

  const life = new AbortController();
  const net = createNetController({ transport: desktopNetTransport, signal: life.signal });

  const ok = await net.service.fetch({
    url: base + "/redirect",
    headers: { authorization: "Bearer secret" },
    most: 1024,
    why: "redirect-test",
  }, new AbortController().signal);
  assert.equal(ok.status, 200);
  assert.equal(new TextDecoder().decode(ok.body), "hello desktop");
  assert.equal(seenAuth[0], "Bearer secret");

  await assert.rejects(
    net.service.fetch({ url: base + "/huge", most: 4096, why: "size-test" }, new AbortController().signal),
    err => err instanceof Refusal && err.code === "too-large",
  );

  const abortCall = new AbortController();
  const pending = net.service.fetch({ url: base + "/hang", most: 1024, why: "abort-test" }, abortCall.signal);
  setTimeout(() => abortCall.abort(), 20);
  await assert.rejects(pending, err => err instanceof Refusal && err.code === "stopped");
  assert.equal(net.stats.active, 0);
  life.abort();
});

for (const desktop of [true, false]) {
  test(`a redirect to another host never takes a model key along ${desktop ? "on desktop" : "on a phone"}`, async t => {
    const seen: http.IncomingHttpHeaders[] = [];
    const listen = async (answer: http.RequestListener) => {
      const server = http.createServer(answer);
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
      t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
      return `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
    };
    const other = await listen((req, res) => { seen.push(req.headers); res.end("other host"); });
    const named = await listen((_, res) => { res.writeHead(307, { location: other }); res.end(); });
    const { signal } = new AbortController();
    const net = await createObsidianNet({ desktop, isOnline: () => true, signal });
    const open = { Accept: "application/json", "Accept-Language": "zh", "Content-Type": "application/json" };
    const hop = await net.service.fetch({ url: named, redirect: "manual", most: 1024, why: "system.check-build" }, signal);
    assert.equal(hop.status, 307);
    assert.equal(hop.headers.location, other);
    assert.equal(seen.length, 0);
    const ask = (headers: Record<string, string>) => net.service.fetch({ url: named, method: "POST", body: "{}", headers, most: 1024, why: "model" }, signal);
    const arrived = () => seen.map(headers => [headers.accept, headers["accept-language"], headers["content-type"]]);

    assert.equal((await ask(open)).status, 200);
    const guarded = ask({ ...open, "X-Orbit-Model-Key": "SECRET-KEY", "x-goog-api-key": "SECRET-GOOGLE", Authorization: "Bearer SECRET" });
    if (desktop) assert.equal((await guarded).status, 200);
    else await assert.rejects(guarded, err => err instanceof Refusal && err.code === "failed" && /leads to another address/.test(err.says.en));
    assert.deepEqual(arrived(), Array(desktop ? 2 : 1).fill(["application/json", "zh", "application/json"]));
    assert.ok(!JSON.stringify(seen).includes("SECRET"), "a key reached a host that the caller did not name");
    assert.equal(net.stats.active, 0);
  });
}

test("a character that a program writes in two pieces beside its answer stays whole", async () => {
  const life = new AbortController(), proc = createDesktopProcesses({ signal: life.signal }), command = { program: process.execPath, args: [programFile, "split"] };
  try {
    assert.equal((await proc.service.run(command, life.signal)).err, "错误：没有登录");
    const handle = proc.service.open(command, life.signal);
    assert.equal(await handle.ended, 0);
    assert.equal(await handle.err, "错误：没有登录");
  } finally { life.abort(); await proc.dispose(); }
});
