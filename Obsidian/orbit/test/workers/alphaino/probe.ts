import { build } from "esbuild";
import type { Command, WorkerEvent } from "../../../src/workers/alphaino/protocol.ts";

export async function workerBundle() {
  const { outputFiles, metafile } = await build({
    absWorkingDir: import.meta.dirname, entryPoints: ["../../../src/workers/alphaino.ts"],
    platform: "browser", format: "esm", bundle: true, target: "es2022", minify: true, charset: "utf8",
    write: false, metafile: true,
  });
  const outputs = Object.values(metafile.outputs);
  return {
    source: outputFiles[0]!.text, imports: outputs.flatMap(file => file.imports),
    shipped: outputs.flatMap(file => Object.entries(file.inputs)).filter(([, { bytesInOutput }]) => bytesInOutput).map(([file]) => file),
  };
}

export async function probeWorker(source: string) {
  const vaultId = crypto.randomUUID();
  const agentId = "local";
  const name = "orbit.alphaino:" + JSON.stringify([vaultId, agentId]);
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  const call = { kind: "submit", callId: "one", model: "local", text: "Mark the sample", revision: "r1" } as const;
  const usage = { inputTokens: 5, outputTokens: 2 };
  const proof = { submissionId: 0, taskId: 0, writes: 0, modelRequests: 0, results: 0, unknown: false };
  const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };

  function start() {
    const worker = new Worker(url, { type: "module" });
    const reader = new ReadableStream<WorkerEvent>({
      start(controller) {
        worker.onmessage = event => controller.enqueue(event.data);
        worker.onerror = event => controller.error(new Error(event.message));
      },
    }).getReader();
    const send = (message: Command) => worker.postMessage(message);
    async function next<K extends WorkerEvent["kind"]>(kind: K) {
      const { value } = await reader.read();
      if (!value || value.kind !== kind) throw new Error(`Expected ${kind}, received ${value?.kind}`);
      if (kind === "model") proof.modelRequests++;
      return value as Extract<WorkerEvent, { kind: K }>;
    }
    send({ kind: "open", vaultId, agentId });
    return { send, next, stop: () => worker.terminate() };
  }

  async function run(work: (peer: ReturnType<typeof start>) => Promise<void>) {
    const peer = start();
    try {
      await peer.next("ready");
      await work(peer);
    } finally {
      peer.stop();
    }
    await navigator.locks.request(name, { signal: AbortSignal.timeout(5000) }, () => {});
  }

  async function park({ send, next }: ReturnType<typeof start>, callId: string) {
    send({ ...call, callId });
    const receipt = await next("accepted");
    const request = await next("model");
    check(request.messages.find(m => m.role === "user")?.content === call.text, "Missing user input");
    send({ kind: "finish", exchangeId: request.exchangeId, tool: {
      operation: "sample.mark", input: { revision: call.revision },
    }, ...usage });
    const waiting = await next("waiting");
    check(waiting.operation === "sample.mark" && waiting.input.revision === call.revision, "Changed proposal");
    return { receipt, waiting };
  }

  async function approve({ send, next }: ReturnType<typeof start>, waiting: Extract<WorkerEvent, { kind: "waiting" }>) {
    const { taskId, ticket, callId } = waiting;
    send({ kind: "decide", taskId, ticket, callId, allow: true });
    const invoke = await next("invoke");
    check(invoke.taskId === taskId && invoke.callId === callId && invoke.operation === waiting.operation &&
      invoke.input.revision === waiting.input.revision, "Changed operation");
    proof.writes++;
    return invoke;
  }

  try {
    await run(async peer => {
      const rival = start();
      try {
        check((await rival.next("refused")).reason === "owned", "Second owner");
      } finally {
        rival.stop();
      }
      const { receipt, waiting } = await park(peer, call.callId);
      proof.submissionId = receipt.submissionId;
      proof.taskId = waiting.taskId;
    });

    await run(async peer => {
      check((await peer.next("accepted")).submissionId === proof.submissionId, "Lost submission");
      const waiting = await peer.next("waiting");
      check(waiting.taskId === proof.taskId, "Lost approval");
      const invoke = await approve(peer, waiting);
      peer.send({ kind: "result", exchangeId: invoke.exchangeId, text: "marked", isError: false });
      const model = await peer.next("model");
      const results = model.messages.filter(m => m.role === "toolResult");
      proof.results = results.length;
      check(results.length === 1 && JSON.stringify(results[0]?.content).includes("marked"), "Missing effect receipt");
      peer.send({ kind: "delta", exchangeId: model.exchangeId, text: "done" });
      check((await peer.next("draft")).text === "done", "Missing draft");
      peer.send({ kind: "finish", exchangeId: model.exchangeId, ...usage });
      const settled = await peer.next("settled");
      check(settled.status === "done" && settled.text === "done", "Lost answer");
      peer.send({ kind: "close" });
      await peer.next("closed");
    });

    await run(async peer => {
      peer.send(call);
      check((await peer.next("accepted")).submissionId === proof.submissionId, "Duplicate submission");
      check((await peer.next("settled")).status === "done", "Lost terminal outcome");
      const { waiting } = await park(peer, "two");
      await approve(peer, waiting);
    });

    await run(async peer => {
      check((await peer.next("accepted")).callId === "two", "Unexpected replay");
      const outcome = await peer.next("settled");
      proof.unknown = outcome.status === "unknown" && outcome.effect === "operation";
      check(proof.unknown && proof.writes === 2 && proof.modelRequests === 3, "Replayed or lost an effect");
      peer.send({ kind: "close" });
      await peer.next("closed");
    });
    return proof;
  } finally {
    URL.revokeObjectURL(url);
    await new Promise<void>((resolve, reject) => {
      const deletion = indexedDB.deleteDatabase(name);
      deletion.onsuccess = () => resolve();
      deletion.onerror = () => reject(deletion.error);
      deletion.onblocked = () => reject(new Error("Worker database still in use"));
    });
  }
}
