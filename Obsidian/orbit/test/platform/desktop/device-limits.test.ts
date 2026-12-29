import { join } from "node:path";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { desktopNetTransport } from "../../../src/platform/desktop/net.ts";
import { createDesktopProcesses } from "../../../src/platform/desktop/processes.ts";
import { createFakeProcesses } from "../../kit/services/processes.ts";
import { createNetController } from "../../../src/platform/services/net.ts";

const programFile = join(import.meta.dirname, "program.mjs");

test("a redirect must not keep an unlimited response alive after the final reply and unload", async () => {
  let closed = false;
  const server = createServer((req, res) => {
    if (req.url === "/end") {
      res.end("done");
      return;
    }
    res.on("close", () => { closed = true; });
    res.writeHead(302, { location: "/end" });
    res.write("an unfinished redirect");
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const lifetime = new AbortController();
  const net = createNetController({ transport: desktopNetTransport, signal: lifetime.signal, maxConcurrent: 1 });
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = "http://127.0.0.1:" + address.port;
    const response = await net.service.fetch({ url, most: 64, why: "test redirect" }, AbortSignal.timeout(2000));
    assert.equal(new TextDecoder().decode(response.body), "done");
    lifetime.abort();
    await delay(150);
    assert.equal(net.stats.active, 0);
    assert.ok(closed, "the redirect body still owns a socket");
  } finally {
    lifetime.abort();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("an explicitly constructed child environment does not inherit unrelated host values", async () => {
  const controller = createDesktopProcesses({ signal: new AbortController().signal });
  const key = "ORBIT_SYNTHETIC_PARENT_ONLY";
  assert.equal(Object.hasOwn(process.env, key), false);
  process.env[key] = "fixture";
  try {
    const result = await controller.service.run({
      program: process.execPath,
      env: { LANG: "C" },
      args: [programFile, "environment", "C"],
    }, AbortSignal.timeout(3000));
    assert.equal(result.code, 0);
    const implicit = await controller.service.run({
      program: process.execPath,
      args: [programFile, "environment"],
    }, AbortSignal.timeout(3000));
    assert.equal(implicit.code, 0);
  } finally {
    delete process.env[key];
    await controller.dispose();
  }
});

for (const [name, start] of [["desktop", createDesktopProcesses], ["kit", createFakeProcesses]] as const) {
  test(name + ": open and run share slots and cancellation removes a queued start", async () => {
    const life = new AbortController();
    const processes = start({ signal: life.signal, maxConcurrent: 1, maxOutputBytes: 1024 });
    const echo = { program: process.execPath, args: [programFile, "pipe"] };
    try {
      const handle = processes.service.open(echo, AbortSignal.timeout(3000));
      const skip = new AbortController();
      const queued = processes.service.open(echo, skip.signal);
      const run = processes.service.run({ program: process.execPath, args: [programFile, "exit"] }, life.signal);
      skip.abort();
      await assert.rejects(queued.ended, { code: "stopped" });
      assert.equal(processes.stats.starts, 1);
      await handle.write("x".repeat(4096));
      await assert.rejects(handle.ended, { code: "too-large" });
      await assert.rejects(handle.out[Symbol.asyncIterator]().next(), { code: "too-large" });
      assert.equal((await run).code, 0);
      assert.equal(processes.stats.starts, 2);
      assert.equal(processes.stats.peak, 1);
      assert.equal(processes.stats.active, 0);
    } finally {
      life.abort();
      await processes.dispose();
    }
  });
}

test("an unread interactive stream cannot keep buffering beyond its limit", async () => {
  const controller = createDesktopProcesses({ signal: new AbortController().signal, maxOutputBytes: 1024 });
  try {
    const handle = controller.service.open({
      program: process.execPath, args: [programFile, "large"],
    }, AbortSignal.timeout(3000));
    const state = await Promise.race([
      handle.ended.then(() => "ended", (error: { code: string }) => error.code),
      delay(1000, "backpressure", { ref: false }),
    ]);
    if (state === "ended") {
      let buffered = 0;
      for await (const chunk of handle.out) buffered += chunk.byteLength;
      assert.ok(buffered <= 1024, "unread bytes queued: " + buffered);
    } else {
      assert.ok(state === "too-large" || state === "backpressure");
    }
  } finally {
    await controller.dispose();
  }
});

for (const operation of ["run", "open"] as const) {
  test(operation + " releases the slot when the program exits with an inherited output pipe", async () => {
    const controller = createDesktopProcesses({ signal: new AbortController().signal, maxConcurrent: 1 });
    const command = {
      program: process.execPath,
      args: [programFile, "leave"],
    };
    try {
      const signal = AbortSignal.timeout(2000);
      const code = operation === "run"
        ? (await controller.service.run(command, signal)).code
        : await controller.service.open(command, signal).ended;
      assert.equal(code, 0);
      assert.equal(controller.stats.active, 0);
    } finally {
      await controller.dispose();
    }
  });
}

test("unload reaps a program that ignores the first stop", async () => {
  const controller = createDesktopProcesses({ signal: new AbortController().signal });
  try {
    const handle = controller.service.open({
      program: process.execPath,
      args: [programFile, "stubborn"],
    }, AbortSignal.timeout(3000));
    const next = await handle.out[Symbol.asyncIterator]().next();
    assert.equal(next.done, false);
    const pid = Number(new TextDecoder().decode(next.value));
    assert.ok(Number.isInteger(pid) && pid > 0);
    await controller.dispose();
    await assert.rejects(handle.ended, { code: "stopped" });
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  } finally {
    await controller.dispose();
  }
});
