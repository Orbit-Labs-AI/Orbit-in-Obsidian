import assert from "node:assert/strict";
import test from "node:test";
import { MemoryStorage, type StorageWrite } from "@earendil-works/pi-durable";
import { createWorker } from "../../src/workers/alphaino/owner.ts";
import type { Command, WorkerEvent } from "../../src/workers/alphaino/protocol.ts";

const scope = { vaultId: "lab", agentId: "one" };
const call = { callId: "c1", revision: "r1", text: "Mark the sample", model: "local" };
const operation = { operation: "sample.mark", input: { sample: "first", revision: "r1" } };
const usage = { inputTokens: 5, outputTokens: 2 };

class Disk extends MemoryStorage {
  readonly writes: (readonly StorageWrite[])[] = [];
  closedCount = 0;

  constructor(saved: Disk["writes"] = []) {
    super();
    for (const writes of saved) {
      this.prepareCommit(writes).apply();
      this.writes.push(writes);
    }
  }

  override commit(...[batches, receive, context]: Parameters<MemoryStorage["commit"]>) {
    return super.commit(batches, (index, seq) => {
      this.writes.push(structuredClone(batches[index]!));
      receive(index, seq);
    }, context);
  }

  override async close(...args: Parameters<MemoryStorage["close"]>) {
    this.closedCount++;
    await super.close(...args);
  }
}

function lab() {
  const locks = new Set<string>();
  const disks = new Map<string, Disk>();
  function worker() {
    const events: WorkerEvent[] = [];
    let wake: (() => void) | undefined;
    const send = createWorker({
      send(event) {
        events.push(structuredClone(event));
        wake?.();
      },
      async open(name) {
        const disk = new Disk(disks.get(name)?.writes);
        disks.set(name, disk);
        return disk;
      },
      async own(name, use) {
        if (locks.has(name)) return use(false);
        locks.add(name);
        try {
          await use(true);
        } finally {
          locks.delete(name);
        }
      },
    });

    async function next<K extends WorkerEvent["kind"]>(kind: K) {
      if (!events.length) await new Promise<void>(resolve => { wake = resolve; });
      wake = undefined;
      const event = events.shift()!;
      assert.equal(event.kind, kind, JSON.stringify(event).slice(0, 250));
      return event as Extract<WorkerEvent, { kind: K }>;
    }
    return {
      send, next, events,
      async open(ids = scope) {
        send({ kind: "open", ...ids });
        await next("ready");
      },
      async submit(input = call) {
        send({ kind: "submit", ...input });
        return next("accepted");
      },
      async close() {
        send({ kind: "close" });
        await next("closed");
        assert.equal(events.length, 0);
      },
    };
  }
  return { worker, disks, locks };
}

type Peer = ReturnType<ReturnType<typeof lab>["worker"]>;

async function park(peer: Peer) {
  const receipt = await peer.submit();
  const request = await peer.next("model");
  assert.equal(request.model, call.model);
  assert.equal(request.callId, call.callId);
  assert.equal(request.messages.find(m => m.role === "user")?.content, call.text);
  peer.send({ kind: "finish", exchangeId: request.exchangeId, tool: operation, ...usage });
  const waiting = await peer.next("waiting");
  assert.equal(waiting.operation, operation.operation);
  assert.deepEqual(waiting.input, operation.input);
  assert.equal(waiting.callId, call.callId);
  return { receipt, waiting };
}

function decide(waiting: Extract<WorkerEvent, { kind: "waiting" }>, allow = true): Command {
  const { ticket, taskId, callId } = waiting;
  return { kind: "decide", ticket, taskId, callId, allow };
}

test("the Web Lock covers open through storage close for exactly the vault and local agent", async () => {
  const { worker, disks, locks } = lab();
  const first = worker();
  await first.open();
  const second = worker();
  second.send({ kind: "open", ...scope });
  assert.equal((await second.next("refused")).reason, "owned");
  assert.equal(disks.size, 1);
  const other = worker();
  const elsewhere = worker();
  await other.open({ ...scope, agentId: "two" });
  await elsewhere.open({ ...scope, vaultId: "other" });
  assert.equal(locks.size, 3);
  await Promise.all([first.close(), other.close(), elsewhere.close()]);
  assert.equal(locks.size, 0);
  for (const disk of disks.values()) assert.equal(disk.closedCount, 1);
});

test("a parked operation reopens with the same receipt and task, requires a fresh decision and executes once", async () => {
  const { worker } = lab();
  const first = worker();
  await first.open();
  const { receipt, waiting } = await park(first);
  await first.close();

  const second = worker();
  await second.open();
  assert.deepEqual(await second.next("accepted"), receipt);
  const restored = await second.next("waiting");
  assert.equal(restored.taskId, waiting.taskId);
  assert.deepEqual(restored.input, waiting.input);
  second.send(decide(waiting));
  assert.equal((await second.next("refused")).reason, "stale");
  second.send(decide(restored));
  const invoke = await second.next("invoke");
  assert.equal(invoke.taskId, waiting.taskId);
  assert.equal(invoke.callId, call.callId);
  assert.deepEqual(invoke.input, operation.input);
  second.send(decide(restored));
  assert.equal((await second.next("refused")).reason, "stale");
  second.send({ kind: "result", exchangeId: invoke.exchangeId, text: "marked", isError: false });
  const answer = await second.next("model");
  assert.equal(answer.messages.filter(m => m.role === "toolResult").length, 1);
  assert.equal(answer.messages.filter(m => m.role === "user").length, 1);
  second.send({ kind: "delta", exchangeId: answer.exchangeId, text: "done" });
  assert.equal((await second.next("draft")).text, "done");
  second.send({ kind: "finish", exchangeId: answer.exchangeId, ...usage });
  const result = await second.next("settled");
  assert.equal(result.status, "done");
  assert.equal(result.text, "done");
  await second.close();

  const third = worker();
  await third.open();
  assert.deepEqual(await third.submit(), receipt);
  assert.deepEqual(await third.next("settled"), result);
  await third.close();
});

test("the owner refuses conflicting reuse and busy work, and a later call sees no previous context", async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();
  const receipt = await peer.submit();
  const first = await peer.next("model");
  assert.deepEqual(await peer.submit(), receipt);
  for (const edit of [{ text: "different" }, { revision: "r2" }, { model: "other" }]) {
    peer.send({ kind: "submit", ...call, ...edit });
    assert.equal((await peer.next("refused")).reason, "conflict");
  }
  const nextCall = { ...call, callId: "next", text: "A separate request" };
  peer.send({ kind: "submit", ...nextCall });
  assert.equal((await peer.next("refused")).reason, "busy");
  peer.send({ kind: "cancel", callId: call.callId });
  assert.equal((await peer.next("abort")).exchangeId, first.exchangeId);
  assert.equal((await peer.next("settled")).status, "cancelled");
  await peer.submit(nextCall);
  const next = await peer.next("model");
  assert.equal(JSON.stringify(next.messages).includes(call.text), false);
  peer.send({ kind: "finish", exchangeId: first.exchangeId, ...usage });
  assert.equal((await peer.next("refused")).reason, "stale");
  peer.send({ kind: "failed", exchangeId: next.exchangeId });
  assert.equal((await peer.next("settled")).status, "failed");
  await peer.close();
});

test("the browser bundle contains no external or hidden Node module imports", async () => {
  const { build } = await import("esbuild");
  const { outputFiles, metafile } = await build({
    absWorkingDir: import.meta.dirname, entryPoints: ["../../src/workers/alphaino.ts"],
    platform: "browser", format: "esm", bundle: true, target: "es2022", minify: true, charset: "utf8",
    write: false, metafile: true,
  });
  assert.deepEqual(Object.values(metafile.outputs).flatMap(file => file.imports), []);
  assert.deepEqual(outputFiles[0]!.text.match(/["'`]node:[\w/-]+/g) ?? [], []);
});

for (const effect of ["model", "operation"] as const) {
  for (const shutdown of ["crash", "close"] as const) {
    test(`${shutdown} during ${effect} dispatch leaves an inspectable unknown result, never a replay`, async () => {
      const { worker, disks } = lab();
      const first = worker();
      await first.open();
      let taskId: number | undefined;
      let exchangeId: string;
      if (effect === "model") {
        await first.submit();
        exchangeId = (await first.next("model")).exchangeId;
        first.send({ kind: "delta", exchangeId, text: "unsaved" });
        await first.next("draft");
      } else {
        const { waiting } = await park(first);
        first.send(decide(waiting));
        const invoke = await first.next("invoke");
        taskId = invoke.taskId;
        exchangeId = invoke.exchangeId;
      }

      const [name, disk] = [...disks][0]!;
      const snapshot = new Disk(disk.writes);
      first.send({ kind: "close" });
      assert.equal((await first.next("abort")).exchangeId, exchangeId);
      await first.next("closed");
      if (shutdown === "crash") disks.set(name, snapshot);

      const next = worker();
      await next.open();
      const receipt = await next.next("accepted");
      const result = await next.next("settled");
      assert.equal(result.status, "unknown");
      assert.equal(result.effect, effect);
      if (result.effect === "operation") assert.equal(result.taskId, taskId);
      await next.close();

      const last = worker();
      await last.open();
      assert.deepEqual(await last.submit(), receipt);
      assert.deepEqual(await last.next("settled"), result);
      await last.close();
    });
  }
}

test("cancelling a parked tool is terminal and makes every late decision stale", async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();
  const { receipt, waiting } = await park(peer);
  peer.send({ kind: "cancel", callId: "other" });
  assert.equal((await peer.next("refused")).reason, "stale");
  peer.send({ kind: "cancel", callId: call.callId });
  assert.equal((await peer.next("settled")).status, "cancelled");
  peer.send(decide(waiting));
  assert.equal((await peer.next("refused")).reason, "stale");
  await peer.close();

  const next = worker();
  await next.open();
  assert.deepEqual(await next.submit(), receipt);
  assert.equal((await next.next("settled")).status, "cancelled");
  await next.close();
});

test("denial is a tool error to the model and never an operation on the host", async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();
  const { waiting } = await park(peer);
  peer.send(decide(waiting, false));
  const followUp = await peer.next("model");
  assert.equal(followUp.messages.find(message => message.role === "toolResult")?.isError, true);
  peer.send({ kind: "delta", text: "Not approved", exchangeId: followUp.exchangeId });
  await peer.next("draft");
  peer.send({ kind: "finish", exchangeId: followUp.exchangeId, ...usage });
  assert.equal((await peer.next("settled")).status, "done");
  await peer.close();
});

for (const stop of ["cancel", "failed"] as const) {
  test(`${stop} while the host may already have written is not a confirmed cancellation`, async () => {
    const { worker } = lab();
    const peer = worker();
    await peer.open();
    const { waiting } = await park(peer);
    peer.send(decide(waiting));
    const { exchangeId } = await peer.next("invoke");
    peer.send(stop === "cancel" ? { kind: stop, callId: call.callId } : { kind: stop, exchangeId });
    assert.equal((await peer.next("abort")).exchangeId, exchangeId);
    const result = await peer.next("settled");
    assert.equal(result.status, "unknown");
    assert.equal(result.effect, "operation");
    assert.equal(result.taskId, waiting.taskId);
    await peer.close();
  });
}

test("a cancellation and another admission in the same turn cannot share the active slot", async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();
  await peer.submit();
  await peer.next("model");
  peer.send({ kind: "cancel", callId: call.callId });
  peer.send({ kind: "submit", ...call, callId: "next" });
  await peer.next("abort");
  assert.equal((await peer.next("refused")).reason, "busy");
  assert.equal((await peer.next("settled")).status, "cancelled");
  await peer.close();
});

test("invalid IDs cannot resolve to another stored call after Unicode repair", async () => {
  const { worker } = lab();
  const peer = worker();
  await peer.open();
  const receipt = await peer.submit({ ...call, callId: "\uFFFD" });
  await peer.next("model");
  for (const callId of ["", "\0", "\uD800"]) {
    peer.send({ kind: "submit", ...call, callId });
    assert.equal((await peer.next("refused")).reason, "invalid");
  }
  peer.send({ kind: "cancel", callId: receipt.callId });
  await peer.next("abort");
  await peer.next("settled");
  await peer.close();
});
