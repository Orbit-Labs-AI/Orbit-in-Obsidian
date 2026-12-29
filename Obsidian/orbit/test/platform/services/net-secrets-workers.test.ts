import assert from "node:assert/strict";
import { Blob, resolveObjectURL } from "node:buffer";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { Refusal } from "../../../src/kernel/index.ts";
import { buildPlugin } from "../../../scripts/build.ts";
import { createObsidianNet, createWorkersController } from "../../../src/platform/services/index.ts";
import { fixture, linkDependencies, pluginManifest } from "../../build/fixture.ts";
import { createFakeNet } from "../../kit/services/net.ts";
import { createFakeSecrets } from "../../kit/services/secrets.ts";
import { createFakeWorkers } from "../../kit/services/workers.ts";

test("a phone keeps the only slot until an oversized streaming response is cancelled", async t => {
  const pending = Promise.withResolvers<void>();
  const cancelling = Promise.withResolvers<void>();
  let started = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++started === 2) return new Response("ok");
    return new Response(new ReadableStream({
      start(stream) { stream.enqueue(new Uint8Array(9)); },
      async cancel() { cancelling.resolve(); await pending.promise; },
    }));
  });
  const signal = new AbortController().signal;
  const phone = await createObsidianNet({ desktop: false, maxConcurrent: 1, signal });
  const request = { url: "https://example.test/", most: 8, why: "limit" };
  const first = assert.rejects(phone.service.fetch(request, signal), { code: "too-large" });
  await cancelling.promise;
  const second = phone.service.fetch(request, signal);
  await Promise.resolve();
  assert.equal(started, 1);
  assert.equal(phone.stats.active, 1);
  pending.resolve();
  await first;
  assert.equal(new TextDecoder().decode((await second).body), "ok");
  assert.equal(phone.stats.active, 0);
});

test("net enforces global concurrency, response size limit, abort and the off switch", { tags: ["host.offline-default"] }, async () => {
  const life = new AbortController();
  const blockers: (() => void)[] = [];
  const fake = createFakeNet({
    maxConcurrent: 2,
    signal: life.signal,
    handler: async (req, sig) => {
      if (req.url.includes("/big")) {
        return { status: 200, headers: {}, body: new Uint8Array(req.most + 10) };
      }
      if (req.url.includes("/wait")) {
        await new Promise<void>((resolve, reject) => {
          const done = () => { sig.removeEventListener("abort", onAbort); resolve(); };
          const onAbort = () => reject(new Error("aborted"));
          sig.addEventListener("abort", onAbort, { once: true });
          blockers.push(done);
        });
      }
      return { status: 200, headers: { "x-ok": "1" }, body: new TextEncoder().encode("hello") };
    },
  });

  const p1 = fake.service.fetch({ url: "https://example.test/wait/1", most: 1024, why: "test" }, new AbortController().signal);
  const p2 = fake.service.fetch({ url: "https://example.test/wait/2", most: 1024, why: "test" }, new AbortController().signal);
  const p3Stop = new AbortController();
  const p3 = fake.service.fetch({ url: "https://example.test/wait/3", most: 1024, why: "test" }, p3Stop.signal);
  const p4 = fake.service.fetch({ url: "https://example.test/wait/4", most: 1024, why: "test" }, new AbortController().signal);

  await Promise.resolve();
  assert.equal(fake.stats.active, 2);
  assert.equal(fake.stats.peak, 2);

  p3Stop.abort();
  await assert.rejects(p3, (err: unknown) => err instanceof Refusal && err.code === "stopped");

  while (blockers.length) blockers.shift()!();
  await Promise.resolve();
  await new Promise(r => setImmediate(r));
  while (blockers.length) blockers.shift()!();
  const [r1, r2, r4] = await Promise.all([p1, p2, p4]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r4.status, 200);
  assert.equal(fake.stats.peak, 2);
  assert.equal(fake.stats.active, 0);

  await assert.rejects(
    fake.service.fetch({ url: "https://example.test/big", most: 64, why: "limit" }, new AbortController().signal),
    (err: unknown) => err instanceof Refusal && err.code === "too-large",
  );
  await assert.rejects(
    fake.service.fetch({ url: "file:///etc/passwd", most: 64, why: "bad-scheme" }, new AbortController().signal),
    (err: unknown) => err instanceof Refusal && err.code === "invalid",
  );

  const inFlight = fake.service.fetch({ url: "https://example.test/wait/5", most: 1024, why: "switch" }, new AbortController().signal);
  await Promise.resolve();
  fake.setEnabled(false);
  assert.equal(fake.service.online, false);
  await assert.rejects(inFlight, (err: unknown) => err instanceof Refusal && err.code === "off");
  await assert.rejects(
    fake.service.fetch({ url: "https://example.test/ok", most: 1024, why: "off" }, new AbortController().signal),
    (err: unknown) => err instanceof Refusal && err.code === "off",
  );
  life.abort();
});

test("secrets stores values without leaking them in IDs or errors, with or without deleteSecret", { tags: ["config.no-secrets"] }, async () => {
  for (const withDelete of [true, false]) {
    const fake = createFakeSecrets({ withDelete });
    const secretValue = "ghp_SUPER_SECRET_TOKEN_999999";
    await fake.service.set("GitHub/Token:Primary", secretValue);
    assert.equal(await fake.service.get("GitHub/Token:Primary"), secretValue);

    for (const id of fake.raw.keys()) {
      assert.match(id, /^[a-z0-9-]+$/);
      assert.ok(id.length <= 64);
      assert.ok(!id.includes("GitHub"));
      assert.ok(!id.includes(secretValue));
    }

    await fake.service.set("empty-secret", "");
    assert.equal(await fake.service.get("empty-secret"), "");

    await fake.service.set("GitHub/Token:Primary", null);
    assert.equal(await fake.service.get("GitHub/Token:Primary"), undefined);

    fake.failNext(new Error(`keychain failed for ${secretValue}`));
    await assert.rejects(
      fake.service.set("GitHub/Token:Primary", secretValue),
      (error: unknown) => {
        assert.ok(error instanceof Refusal);
        assert.equal(error.code, "failed");
        const text = JSON.stringify({ message: error.message, says: error.says, detail: error.detail });
        assert.ok(!text.includes(secretValue));
        return true;
      },
    );
  }
});

for (const desktop of [false, true]) test("workers stop at the device limit on " + (desktop ? "desktop" : "mobile"), { tags: ["agent.limits"] }, () => {
  const life = new AbortController();
  const pool = createWorkersController({ desktop, signal: life.signal, create: () => ({
    postMessage() {}, terminate() {}, addEventListener() {}, removeEventListener() {},
  }) });
  const limit = desktop ? 4 : 2;
  for (let i = 0; i < limit; i++) pool.service.start("echo", life.signal);
  assert.throws(() => pool.service.start("echo", life.signal), { code: "too-large" });
  assert.equal(pool.activeCount, limit);
  life.abort();
  assert.equal(pool.activeCount, 0);
});

test("workers wraps worker.ts behind the contract and terminates every worker on abort or unload", { tags: ["agent.limits"] }, async () => {
  const life = new AbortController();
  const fake = createFakeWorkers({ signal: life.signal, maxActive: 2 });
  fake.register("echo", api => {
    api.onMessage(msg => api.post({ echoed: msg }));
  });
  fake.register("crash", api => {
    api.onMessage(() => api.fail("exploded"));
  });

  const s1 = new AbortController();
  const w1 = fake.service.start("echo", s1.signal);
  assert.equal(fake.activeCount, 1);
  w1.post("ping");
  const it = w1.messages[Symbol.asyncIterator]();
  const msg = await it.next();
  assert.deepEqual(msg.value, { echoed: "ping" });

  const s2 = new AbortController();
  const w2 = fake.service.start("echo", s2.signal);
  assert.equal(fake.activeCount, 2);
  assert.throws(() => fake.service.start("echo", new AbortController().signal), err => err instanceof Refusal && err.code === "too-large");

  s1.abort();
  assert.equal((await it.next()).done, true);
  assert.equal(fake.activeCount, 1);
  assert.throws(() => w1.post("late"), err => err instanceof Refusal && err.code === "stopped");

  const crashChannel = fake.service.start("crash", new AbortController().signal);
  crashChannel.post("go");
  await assert.rejects(crashChannel.messages[Symbol.asyncIterator]().next(), err => err instanceof Refusal && err.code === "failed");
  assert.equal(fake.activeCount, 1);

  assert.ok(w2);
  life.abort();
  assert.equal(fake.activeCount, 0);
  assert.equal(fake.terminated.length, 3);
});

test("bundled startWorker integrates with createWorkersController cleanly", async t => {
  const root = fixture(t, {
    "manifest.json": pluginManifest,
    "src/main.ts": 'export { startWorker } from "./platform/worker.ts";',
    "src/platform/worker.ts": readFileSync(new URL("../../../src/platform/worker.ts", import.meta.url), "utf8"),
    "src/shared/compressed-bytes.ts": readFileSync(new URL("../../../src/shared/compressed-bytes.ts", import.meta.url), "utf8"),
    "src/workers/double.ts": "self.onmessage = e => postMessage(e.data * 2);",
  });
  linkDependencies(root);
  const files = await buildPlugin(root);
  const code = files.get("main.js")!.toString();
  let terminated = 0;
  const ctx = {
    module: { exports: {} as { startWorker(id: string): any } },
    Blob,
    URL,
    atob,
    Worker: class {
      listeners = new Map<string, Set<(e: any) => void>>();
      handler: ((e: { data: unknown }) => void) | undefined;
      constructor(url: string) {
        const blob = resolveObjectURL(url)!;
        void blob.text().then(src => {
          const selfObj: { onmessage?: (e: { data: unknown }) => void } = {};
          runInNewContext(src, {
            self: selfObj,
            postMessage: (data: unknown) => {
              for (const fn of this.listeners.get("message") ?? []) fn({ data });
            },
          });
          this.handler = selfObj.onmessage;
        });
      }
      postMessage(data: unknown) {
        setTimeout(() => this.handler?.({ data }), 5);
      }
      addEventListener(type: string, fn: (e: any) => void) {
        let s = this.listeners.get(type);
        if (!s) this.listeners.set(type, s = new Set());
        s.add(fn);
      }
      removeEventListener(type: string, fn: (e: any) => void) {
        this.listeners.get(type)?.delete(fn);
      }
      terminate() {
        terminated++;
      }
    },
  };
  runInNewContext(code, ctx);
  const life = new AbortController();
  const ctrl = createWorkersController({ create: id => ctx.module.exports.startWorker(id), signal: life.signal });
  const channel = ctrl.service.start("double", new AbortController().signal);
  channel.post(21);
  const first = await channel.messages[Symbol.asyncIterator]().next();
  assert.equal(first.value, 42);
  life.abort();
  assert.equal(ctrl.activeCount, 0);
  assert.equal(terminated, 1);
});
