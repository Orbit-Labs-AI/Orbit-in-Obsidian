import { deepStrictEqual, match, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { build } from "esbuild";
import { isActive } from "../../../src/contracts/agent.ts";
import type { FakeWorkerBehavior } from "../../kit/services/workers.ts";
import { Lab } from "./lab.ts";

const inNode = `
import { parentPort } from "node:worker_threads";
for (const name of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "localStorage"]) Object.defineProperty(globalThis, name, { get() { throw new Error(name + " was touched"); } });
globalThis.self = globalThis;
globalThis.postMessage = data => parentPort.postMessage(data);
globalThis.indexedDB = { deleteDatabase(name) { const request = {}; queueMicrotask(() => { parentPort.postMessage({ dropped: name }); request.onsuccess(); }); return request; } };
parentPort.on("message", data => self.onmessage({ data }));
`;

test("the worker as it is built answers one question without a network, and what it kept is gone at the end", { tags: ["alphaino.program", "alphaino.live-answer"] }, async () => {
  const { outputFiles } = await build({
    absWorkingDir: import.meta.dirname, entryPoints: ["../../../src/workers/alphaino.ts"], platform: "browser", format: "esm", bundle: true, target: "es2022", minify: true, write: false,
    plugins: [{ name: "a disk in memory", setup: it => {
      it.onLoad({ filter: /storage[/\\]indexeddb[^/\\]*\.js$/ }, () => ({ contents: 'import { MemoryStorage } from "@earendil-works/pi-durable"; export const IndexedDbStorage = { open: async () => new MemoryStorage() };', resolveDir: import.meta.dirname, loader: "js" }));
    } }],
  });
  const dropped: string[] = [], ended: Promise<unknown>[] = [];
  const thread: FakeWorkerBehavior = ({ post, fail, onMessage, onTerminate }) => {
    const worker = new Worker(new URL("data:text/javascript," + encodeURIComponent(inNode + outputFiles[0]!.text)), { env: {} });
    worker.on("message", data => { if ("dropped" in data) dropped.push(data.dropped); else post(data); });
    worker.on("error", error => fail(String(error)));
    onMessage(message => worker.postMessage(message));
    onTerminate(() => ended.push(worker.terminate()));
  };
  const lab = await new Lab({ worker: thread }).open(), request = await lab.ask();
  for (const end = Date.now() + 20_000; isActive(lab.row(request.ask.request)!.state) || lab.workers.activeCount; ) {
    if (Date.now() > end) throw new Error(`the request is still ${lab.state(request)}`);
    await new Promise(done => setTimeout(done, 5));
    await lab.pass(5);
  }
  await Promise.all(ended);
  deepStrictEqual(lab.state(request), ["answered", null]);
  deepStrictEqual(lab.said().map(({ text }) => text), ["Twelve labels."]);
  match(lab.door.sent[0]!.event.body, /How many labels\?/);
  strictEqual(dropped.length, 1);
  match(dropped[0]!, /^orbit\.alphaino:/);
});
