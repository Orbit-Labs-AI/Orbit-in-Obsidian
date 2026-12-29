import assert from "node:assert/strict";
import test from "node:test";
import { MemoryStorage, type StorageWrite } from "@earendil-works/pi-durable";
import { workerBundle } from "./alphaino/probe.ts";
import { createWorker } from "../../src/workers/alphaino/owner.ts";
import type { Command, WorkerEvent } from "../../src/workers/alphaino/protocol.ts";
import { withModel, type Told } from "./alphaino/stand-in.ts";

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
    const events: Told[] = [];
    let wake: (() => void) | undefined;
    const send = withModel(send => createWorker({
      send,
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
    }), event => {
      events.push(structuredClone(event));
      wake?.();
    });

    async function next<K extends Told["kind"]>(kind: K) {
      if (!events.length) await new Promise<void>(resolve => { wake = resolve; });
      wake = undefined;
      const event = events.shift()!;
      assert.equal(event.kind, kind, JSON.stringify(event).slice(0, 250));
      return event as Extract<Told, { kind: K }>;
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

test("listing models needs no open scope and leaves a running call, its record and its lock alone", async () => {
  const { worker, disks, locks } = lab();
  const visitor = worker();
  visitor.send({ kind: "list", providers: ["google"] });
  const listed = visitor.events.shift();
  assert.equal(listed?.kind, "catalogue");
  assert.deepEqual([visitor.events.length, disks.size, locks.size], [0, 0, 0]);

  const peer = worker();
  await peer.open();
  await peer.submit();
  const request = await peer.next("model");
  const disk = [...disks.values()][0]!;
  const writes = disk.writes.length;
  peer.send({ kind: "list", providers: ["google"] });
  assert.deepEqual(peer.events.shift(), listed);
  assert.equal(disk.writes.length, writes);
  peer.send({ kind: "delta", exchangeId: request.exchangeId, text: "done" });
  peer.send({ kind: "list", providers: [] });
  assert.equal((await peer.next("catalogue")).snapshot.providers.length, 0);
  assert.equal((await peer.next("draft")).text, "done");
  peer.send({ kind: "finish", exchangeId: request.exchangeId, ...usage });
  assert.equal((await peer.next("settled")).status, "done");
  await peer.close();
});

test("a malformed list is refused and lists nothing", () => {
  const { worker } = lab();
  const sparse = new Array(2);
  const middleHole: unknown[] = ["google"];
  middleHole[2] = "openai";
  for (const providers of ["google", [""], [1], null, sparse, structuredClone(sparse), middleHole, [" openai "], ["google\n"]]) {
    const peer = worker();
    peer.send({ kind: "list", providers } as never);
    assert.deepEqual(peer.events, [{ kind: "refused", reason: "invalid" }]);
  }
});

test("closing a catalogue-only worker answers closed once and ignores later commands", () => {
  const { worker, disks, locks } = lab();
  const visitor = worker();
  visitor.send({ kind: "list", providers: ["google"] });
  assert.equal(visitor.events.shift()?.kind, "catalogue");
  visitor.send({ kind: "close" });
  assert.deepEqual(visitor.events, [{ kind: "closed" }]);
  visitor.events.length = 0;
  visitor.send({ kind: "close" });
  visitor.send({ kind: "list", providers: ["google"] });
  assert.deepEqual(visitor.events, []);
  assert.deepEqual([disks.size, locks.size], [0, 0]);
});

test("the browser bundle contains no external or hidden Node module imports", async () => {
  const { source, imports } = await workerBundle();
  assert.deepEqual(imports, []);
  assert.deepEqual(source.match(/["'`]node:[\w/-]+/g) ?? [], []);
});

for (const effect of ["model", "operation"] as const) {
  test(`receiving cancel fences a ready ${effect} dispatch before the command queue advances`, async () => {
    const { worker, locks } = lab();
    const peer = worker();
    await peer.open();
    if (effect === "model") peer.send({ kind: "submit", ...call });
    else peer.send(decide((await park(peer)).waiting));
    const ticks = effect === "model" ? 351 : 120;
    for (let tick = 0; tick < ticks; tick++) await Promise.resolve();
    peer.send({ kind: "cancel", callId: call.callId });
    if (effect === "model") await peer.next("accepted");
    assert.equal((await peer.next("settled")).status, "cancelled");
    await peer.close();
    assert.equal(locks.size, 0);
  });

  test(`reopening a committed abort during ${effect} preserves the outcome before and after settlement`, async () => {
    const { worker, disks, locks } = lab();
    const first = worker();
    await first.open();
    const receipt = await first.submit();
    const request = await first.next("model");
    let exchangeId = request.exchangeId;
    if (effect === "operation") {
      first.send({ kind: "finish", exchangeId, tool: operation, ...usage });
      first.send(decide(await first.next("waiting")));
      exchangeId = (await first.next("invoke")).exchangeId;
    }
    first.send({ kind: "cancel", callId: call.callId });
    assert.equal((await first.next("abort")).exchangeId, exchangeId);
    const result = await first.next("settled");
    assert.equal(result.status, effect === "model" ? "cancelled" : "unknown");
    await first.close();

    const [name, disk] = [...disks][0]!;
    const mark = disk.writes.findIndex(batch => batch.some(write => write.type === "task" && write.value.abortRequested));
    assert.notEqual(mark, -1);
    disks.set(name, new Disk(disk.writes.slice(0, mark + 1)));
    const second = worker();
    await second.open();
    assert.deepEqual(await second.next("accepted"), receipt);
    assert.deepEqual(await second.next("settled"), result);
    assert.deepEqual(await second.submit(), receipt);
    assert.deepEqual(await second.next("settled"), result);
    await second.close();
    assert.equal(locks.size, 0);
  });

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

for (const phase of ["submission", "recovery"]) {
  test(`cancel before acceptance during ${phase} survives immediate close and reopen`, async () => {
    const { worker, disks, locks } = lab();
    if (phase === "recovery") {
      const first = worker();
      await first.open();
      await park(first);
      await first.close();
    }

    const peer = worker();
    await peer.open();
    if (phase === "submission") {
      const disk = [...disks.values()][0]!;
      const commit = disk.commit.bind(disk);
      const started = Promise.withResolvers<void>();
      disk.commit = (...args) => {
        started.resolve();
        return commit(...args);
      };
      peer.send({ kind: "submit", ...call });
      await started.promise;
    }
    peer.send({ kind: "cancel", callId: call.callId });
    await peer.close();
    assert.equal(locks.size, 0);

    const reopened = worker();
    await reopened.open();
    await reopened.submit();
    assert.equal((await reopened.next("settled")).status, "cancelled");
    await reopened.close();
  });
}

test("a close immediately after cancel cannot revive a parked approval on reopen", async () => {
  const { worker, locks } = lab();
  const first = worker();
  await first.open();
  const { receipt } = await park(first);
  first.send({ kind: "cancel", callId: call.callId });
  await first.close();
  assert.equal(locks.size, 0);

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

test("failed durable admission releases ownership and never acknowledges or dispatches the failed input", async () => {
  const { worker, locks, disks } = lab();
  const peer = worker();
  await peer.open();
  const disk = [...disks.values()][0]!;
  const commit = disk.commit.bind(disk);
  disk.commit = (batches, receive, context) => {
    if (batches.some(batch => batch.some(write => write.type === "submission"))) {
      throw new Error("Private storage fault");
    }
    return commit(batches, receive, context);
  };
  peer.send({ kind: "submit", ...call });
  assert.deepEqual(await peer.next("refused"), { kind: "refused", reason: "unavailable" });
  assert.equal(locks.size, 0);
  assert.equal(disk.closedCount, 1);
  const next = worker();
  await next.open();
  await next.submit();
  await next.next("model");
  next.send({ kind: "close" });
  await next.next("abort");
  await next.next("closed");
  next.send({ kind: "cancel", callId: call.callId });
  assert.equal(next.events.length, 0);
});

test("two scopes may reuse a call ID without sharing a receipt or copying prompts into routing documents", async () => {
  const { worker, disks } = lab();
  const a = worker();
  const b = worker();
  await a.open({ vaultId: "one:two", agentId: "three" });
  await b.open({ vaultId: "one", agentId: "two:three" });
  for (const [peer, text] of [[a, "first private text"], [b, "second private text"]] as const) {
    await peer.submit({ ...call, text });
    const request = await peer.next("model");
    assert.equal(request.messages.find(m => m.role === "user")?.content, text);
    peer.send({ kind: "failed", exchangeId: request.exchangeId });
    await peer.next("settled");
    for (const disk of disks.values()) {
      const documents = disk.writes.flat().filter(write => write.type.startsWith("document."));
      assert.equal(JSON.stringify(documents).includes(text), false);
    }
    await peer.close();
  }
});

test("a cancel without a call ID cannot claim an idle worker", async () => {
  const peer = lab().worker();
  await peer.open();
  peer.send({ kind: "cancel" } as Command);
  assert.equal((await peer.next("refused")).reason, "invalid");
  await peer.submit();
  await peer.next("model");
  peer.send({ kind: "cancel", callId: call.callId });
  await peer.next("abort");
  assert.equal((await peer.next("settled")).status, "cancelled");
  await peer.close();
});

test("malformed exchange IDs are invalid but an expired ID is stale", async () => {
  const peer = lab().worker();
  await peer.open();
  await peer.submit();
  const { exchangeId } = await peer.next("model");
  for (const reply of [{ kind: "failed" }, { kind: "failed", exchangeId: 1 }, { kind: "failed", exchangeId: " " }]) {
    peer.send(reply as Command);
    assert.equal((await peer.next("refused")).reason, "invalid");
  }
  peer.send({ kind: "failed", exchangeId: "expired" });
  assert.equal((await peer.next("refused")).reason, "stale");
  peer.send({ kind: "failed", exchangeId });
  assert.equal((await peer.next("settled")).status, "failed");
  await peer.close();
});

test("a proposal that names no operation is an error to the model, asks nobody and leaves the worker at work", async () => {
  const peer = lab().worker();
  await peer.open();
  await peer.submit();
  const { exchangeId } = await peer.next("model");
  peer.send({ kind: "finish", exchangeId, tool: { operation: "  ", input: {} }, ...usage });
  const again = await peer.next("model");
  assert.equal(again.messages.find(message => message.role === "toolResult")?.isError, true);
  peer.send({ kind: "failed", exchangeId: again.exchangeId });
  assert.equal((await peer.next("settled")).status, "failed");
  await peer.close();
});

test("cancelling while a generation request is preparing settles as cancelled rather than faulting as failed", async () => {
  const { worker, disks } = lab();
  const peer = worker();
  await peer.open();
  const disk = [...disks.values()][0]!;
  const commit = disk.commit.bind(disk);
  let triggered = false;
  disk.commit = async (batches, receive, context) => {
    const isRequest = batches.some(batch => batch.some(write =>
      write.type === "task" && typeof write.value.state.checkpoint === "object" && write.value.state.checkpoint !== null &&
      "phase" in write.value.state.checkpoint && write.value.state.checkpoint.phase === "request"));
    const result = await commit(batches, receive, context);
    if (isRequest && !triggered) {
      triggered = true;
      void (async () => {
        for (let tick = 0; tick < 60; tick++) await Promise.resolve();
        peer.send({ kind: "cancel", callId: call.callId });
      })();
    }
    return result;
  };
  const receipt = await peer.submit();
  const settled = await peer.next("settled");
  assert.equal(triggered, true);
  assert.equal(settled.status, "cancelled");
  await peer.close();

  const reopened = worker();
  await reopened.open();
  assert.deepEqual(await reopened.submit(), receipt);
  assert.equal((await reopened.next("settled")).status, "cancelled");
  await reopened.close();
});

test("cancelling before a woken tool dispatches never records a synthetic no-active-operation tool error", async () => {
  const { worker, disks } = lab();
  const peer = worker();
  await peer.open();
  const { waiting } = await park(peer);
  const disk = [...disks.values()][0]!;
  const commit = disk.commit.bind(disk);
  let triggered = false;
  disk.commit = async (batches, receive, context) => {
    const isExecute = batches.some(batch => batch.some(write =>
      write.type === "task" && typeof write.value.state.checkpoint === "object" && write.value.state.checkpoint !== null &&
      "phase" in write.value.state.checkpoint && write.value.state.checkpoint.phase === "execute"));
    const result = await commit(batches, receive, context);
    if (isExecute && !triggered) {
      triggered = true;
      void (async () => {
        for (let tick = 0; tick < 10; tick++) await Promise.resolve();
        peer.send({ kind: "cancel", callId: call.callId });
      })();
    }
    return result;
  };
  peer.send(decide(waiting));
  const settled = await peer.next("settled");
  assert.equal(triggered, true);
  assert.equal(settled.status, "cancelled");
  const entries = disk.writes.flat().filter(write => write.type === "entry");
  assert.equal(JSON.stringify(entries).includes("No active operation"), false);
  await peer.close();
});

test("reopening after an unknown interruption still runs a later call and multi-tool reopen fences only the active operation", async () => {
  const { worker, disks } = lab();
  const first = worker();
  await first.open();
  await first.submit();
  const request = await first.next("model");
  const [name, disk] = [...disks][0]!;
  const snapshot = new Disk(disk.writes);
  first.send({ kind: "close" });
  assert.equal((await first.next("abort")).exchangeId, request.exchangeId);
  await first.next("closed");
  disks.set(name, snapshot);

  const second = worker();
  await second.open();
  await second.next("accepted");
  const unknown = await second.next("settled");
  assert.equal(unknown.status, "unknown");
  assert.equal(unknown.effect, "model");

  const multi = { ...call, callId: "c2", text: "Run two operations" };
  await second.submit(multi);
  const turn1 = await second.next("model");
  second.send({ kind: "finish", exchangeId: turn1.exchangeId, tool: operation, ...usage });
  const wait1 = await second.next("waiting");
  second.send(decide(wait1));
  const invoke1 = await second.next("invoke");
  second.send({ kind: "result", exchangeId: invoke1.exchangeId, text: "first failed", isError: true });
  const turn2 = await second.next("model");
  assert.equal(turn2.messages.find(message => message.role === "toolResult")?.isError, true);
  const secondOp = { operation: "sample.second", input: { step: 2 } };
  second.send({ kind: "finish", exchangeId: turn2.exchangeId, tool: secondOp, ...usage });
  const wait2 = await second.next("waiting");
  await second.close();

  const third = worker();
  await third.open();
  await third.next("accepted");
  const restored = await third.next("waiting");
  assert.equal(restored.taskId, wait2.taskId);
  assert.notEqual(restored.ticket, wait2.ticket);
  assert.equal(restored.operation, secondOp.operation);
  third.send(decide(restored));
  const invoke2 = await third.next("invoke");
  const snap2 = new Disk(disks.get(name)!.writes);
  third.send({ kind: "close" });
  assert.equal((await third.next("abort")).exchangeId, invoke2.exchangeId);
  await third.next("closed");
  disks.set(name, snap2);

  const fourth = worker();
  await fourth.open();
  await fourth.next("accepted");
  const fenced = await fourth.next("settled");
  assert.equal(fenced.status, "unknown");
  assert.equal(fenced.effect, "operation");
  assert.equal(fenced.taskId, wait2.taskId);
  await fourth.close();
});

for (const [ending, status] of [["another tool", "turns"], ["provider failure", "failed"]] as const) {
  test(`turn eight ending in ${ending} settles as ${status} and keeps that receipt after reopen`, async () => {
    const { worker, locks } = lab();
    const peer = worker();
    await peer.open();
    const receipt = await peer.submit();
    for (let turn = 1; turn <= 8; turn++) {
      const { exchangeId } = await peer.next("model");
      if (turn === 8 && ending === "provider failure") {
        peer.send({ kind: "failed", exchangeId });
        break;
      }
      peer.send({ kind: "finish", exchangeId, tool: { operation: "sample.loop", input: { turn } }, ...usage });
      peer.send(decide(await peer.next("waiting")));
      const invoke = await peer.next("invoke");
      peer.send({ kind: "result", exchangeId: invoke.exchangeId, text: `step ${turn}`, isError: false });
    }
    const result = await peer.next("settled");
    assert.equal(result.status, status);
    await peer.close();

    const reopened = worker();
    await reopened.open();
    assert.deepEqual(await reopened.submit(), receipt);
    assert.deepEqual(await reopened.next("settled"), result);
    await reopened.close();
    assert.equal(locks.size, 0);
  });
}

test("each commit prefix reopens at the right step without replaying a dispatch or leaking its lock", async () => {
  const recorded = lab();
  const runner = recorded.worker();
  await runner.open();
  const [name, full] = [...recorded.disks][0]!;
  const receipt = await runner.submit();
  const admitted = full.writes.length;
  const request = await runner.next("model");
  const firstModel = full.writes.length;
  runner.send({ kind: "finish", exchangeId: request.exchangeId, tool: operation, ...usage });
  const waiting = await runner.next("waiting");
  const parked = full.writes.length;
  runner.send(decide(waiting));
  const invoke = await runner.next("invoke");
  const invoked = full.writes.length;
  runner.send({ kind: "result", exchangeId: invoke.exchangeId, text: "ok", isError: false });
  const finalTurn = await runner.next("model");
  const lastModel = full.writes.length;
  runner.send({ kind: "delta", exchangeId: finalTurn.exchangeId, text: "done" });
  await runner.next("draft");
  runner.send({ kind: "finish", exchangeId: finalTurn.exchangeId, ...usage });
  assert.equal((await runner.next("settled")).status, "done");
  const finished = full.writes.length;
  await runner.close();

  for (let prefix = 0; prefix <= full.writes.length; prefix++) {
    const copy = lab();
    copy.disks.set(name, new Disk(full.writes.slice(0, prefix)));
    const peer = copy.worker();
    await peer.open();
    let active: string | undefined;
    if (prefix >= admitted && prefix < finished) {
      assert.deepEqual(await peer.next("accepted"), receipt);
      if (prefix === firstModel || prefix === invoked || prefix === lastModel) {
        const result = await peer.next("settled");
        assert.equal(result.status, "unknown");
        assert.equal(result.effect, prefix === invoked ? "operation" : "model");
      } else if (prefix < firstModel || prefix > invoked) {
        const model = await peer.next("model");
        assert.equal(model.messages.filter(message => message.role === "toolResult").length, prefix > invoked ? 1 : 0);
        active = model.exchangeId;
      } else if (prefix <= parked) {
        assert.equal((await peer.next("waiting")).taskId, waiting.taskId);
      } else {
        const restored = await peer.next("invoke");
        assert.equal(restored.taskId, invoke.taskId);
        active = restored.exchangeId;
      }
    }
    peer.send({ kind: "close" });
    if (active) assert.equal((await peer.next("abort")).exchangeId, active);
    await peer.next("closed");
    assert.equal(copy.locks.size, 0);
  }
});
