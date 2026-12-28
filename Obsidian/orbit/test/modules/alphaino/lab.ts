import { MemoryStorage, type StorageWrite } from "@earendil-works/pi-durable";
import { alphainoModule } from "../../../src/contracts/alphaino.ts";
import { answering, answers, type Answering } from "../../../src/contracts/answer.ts";
import { commentModule, commentOf, comments, createComment, threads, type CommentKey } from "../../../src/contracts/comment.ts";
import { contextModule, type ContextPacket } from "../../../src/contracts/context.ts";
import { modelDoor, type ModelAnswer, type ModelDoor, type WorkerModelSend, type WorkerStreamReply } from "../../../src/contracts/door.ts";
import { requests } from "../../../src/contracts/agent.ts";
import type { NewRequest } from "../../../src/contracts/mention.ts";
import { workers } from "../../../src/contracts/services.ts";
import { contract, give, implement, offer, type Key, type Module } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { createWorker } from "../../../src/workers/alphaino/owner.ts";
import { createFakeWorkers, type FakeWorkerBehavior, type FakeWorkers } from "../../kit/services/workers.ts";
import { Device } from "../../kit/world/world.ts";
import { Bench, TASK } from "../agent/bench.ts";

export const MODEL = "google/gemini-4-neon";
const enc = new TextEncoder();
export const piece = (parts: readonly object[], more: object = {}): Uint8Array => enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts }, ...more }], usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 5, totalTokenCount: 14 } })}\n\n`);

/** One request that has gone out to the model: the test plays the provider. */
export interface Sent {
  readonly event: WorkerModelSend;
  readonly answer: Opened;
  bytes(bytes: Uint8Array): void;
  say(...words: string[]): void;
  end(reason?: string): void;
  no(reason: Extract<WorkerStreamReply, { kind: "no" }>["reason"]): void;
}
interface Opened { readonly input: Parameters<ModelDoor["open"]>[0]; readonly took: string[]; closed: number }

export class StandInDoor implements ModelDoor {
  readonly opened: Opened[] = [];
  readonly sent: Sent[] = [];
  play: (sent: Sent) => void = sent => { sent.say("Twelve ", "labels."); sent.end(); };
  refuses: { terms?: Error; open?: Error } = {};
  terms: ModelDoor["terms"] = async () => {
    if (this.refuses.terms) throw this.refuses.terms;
    return {
      model: MODEL, name: "Gemini 4 Neon", level: "high", provider: "google", providerName: "Google", account: "account:work", accountLabel: "Work key", destination: "https://models.example/v1",
      price: { read: 1, written: 4 }, dearest: { read: 1, written: 4 }, answer: null, month: { limit: 20, used: 0 }, disclosure: { zh: "发给 Google", en: "Goes to Google" }, notice: "notice-1", seal: "seal-1",
    };
  };
  open: ModelDoor["open"] = async input => {
    if (this.refuses.open) throw this.refuses.open;
    const opened: Opened = { input, took: [], closed: 0 };
    this.opened.push(opened);
    const answer: ModelAnswer = {
      route: { handle: "handle:1", model: MODEL, level: "high", longest: 2_000, method: "api-key" },
      take: event => {
        opened.took.push(event.kind);
        if (event.kind !== "send" || input.signal.aborted) return;
        const { exchangeId } = event, reply = (message: WorkerStreamReply): void => { if (!input.signal.aborted) input.reply(message); };
        let begun = false;
        const bytes = (bytes: Uint8Array): void => { if (!begun) { begun = true; reply({ kind: "status", exchangeId, status: 200 }); } reply({ kind: "bytes", exchangeId, bytes }); };
        const sent: Sent = {
          event, answer: opened, bytes,
          say: (...words) => { for (const text of words) bytes(piece([{ text }])); },
          end: (reason = "STOP") => { bytes(piece([], { finishReason: reason })); reply({ kind: "end", exchangeId }); },
          no: reason => reply({ kind: "no", exchangeId, reason }),
        };
        this.sent.push(sent);
        this.play(sent);
      },
      close: async () => { opened.closed++; },
    };
    return answer;
  };
}
const doorPart = (door: ModelDoor): Module => {
  const of = contract({ id: "standindoor", points: [modelDoor], gives: [give(modelDoor, { id: "standindoor.door", feature: "model.disclosure", data: {} })] });
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "standindoor.door": door } })) }) };
};

class Disk extends MemoryStorage {
  readonly writes: (readonly StorageWrite[])[] = [];
  constructor(saved: Disk["writes"] = []) {
    super();
    for (const writes of saved) { this.prepareCommit(writes).apply(); this.writes.push(writes); }
  }
  override commit(...[batches, receive, context]: Parameters<MemoryStorage["commit"]>) {
    return super.commit(batches, (index, seq) => { this.writes.push(structuredClone(batches[index]!)); receive(index, seq); }, context);
  }
}

export class Lab extends Bench {
  readonly door: StandInDoor;
  readonly workers: FakeWorkers;
  readonly disks = new Map<string, Disk>();
  readonly locks = new Set<string>();
  readonly fault: { open: (() => Promise<void>) | undefined };
  readonly heard: string[] = [];
  crashAt: string | undefined;
  answering!: Answering;

  constructor({ worker, packet, more = [] }: { worker?: FakeWorkerBehavior; packet?: () => ContextPacket; more?: readonly Module[] } = {}) {
    const door = new StandInDoor();
    super({ programs: 0, more: [
      { of: alphainoModule, load: () => import("../../../src/modules/alphaino/index.ts") },
      { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => "shared" }) }) },
      { of: contextModule, load: packet ? async () => ({ default: implement(contextModule, () => ({ operations: { packContext: async () => packet() } })) }) : () => import("../../../src/modules/context/index.ts") },
      doorPart(door), ...more,
    ] });
    this.door = door;
    this.fault = { open: undefined };
    this.workers = createFakeWorkers({ signal: new AbortController().signal });
    this.workers.register("alphaino", worker ?? (api => this.#real(api)));
    this.device.setup = () => {
      const base = Device.prototype.setup.call(this.device);
      return { ...base, services: [...base.services!, offer(workers, this.workers.service)] };
    };
  }
  #real({ post, onMessage, onTerminate }: Parameters<FakeWorkerBehavior>[0]): void {
    const held = new Set<string>();
    const free = (): void => { for (const name of held) this.locks.delete(name); held.clear(); };
    onTerminate(() => {
      for (const name of held) if (this.disks.has(name)) this.disks.set(name, new Disk([...this.disks.get(name)!.writes]));
      free();
    });
    const receive = createWorker({
      send: event => {
        this.heard.push(event.kind);
        if (event.kind !== this.crashAt) return post(event);
        this.crashAt = undefined;
        this.workers.dispose();
      },
      open: async name => {
        await this.fault.open?.();
        const disk = new Disk(this.disks.get(name)?.writes);
        this.disks.set(name, disk);
        return disk;
      },
      own: async (name, use) => {
        if (this.locks.has(name)) return use(false);
        this.locks.add(name);
        held.add(name);
        try { await use(true); } finally { free(); }
      },
    });
    onMessage(message => receive(message as never));
  }
  override async open(): Promise<this> {
    await super.open();
    for (const table of [answers, comments, threads, requests]) this.orbit.me.live(table, {}, () => undefined);
    this.orbit.me.items(answering, ([one]) => { if (one?.code) this.answering = one.code; });
    await this.pass();
    return this;
  }

  async question(text = "How many labels? @AlphainO", key = "asked"): Promise<CommentKey> {
    return (await this.soon(this.orbit.me.call(createComment, { on: { item: TASK }, text, comment: commentOf(key) }))).out.comment;
  }
  #port: ReturnType<Bench["port"]> | undefined;
  override port() { return this.#port ??= super.port(); }
  override async again(): Promise<this> { this.#port = undefined; return super.again(); }
  on(item: Key, key: string = item): NewRequest { return this.request({ key, about: [{ on: { to: "item", item }, seen: null, words: null, why: "here" }] }); }
  async ask(item?: Key): Promise<NewRequest> { return this.send(this.on(item ?? await this.question())); }
  async until(what: string, is: () => boolean, ms = 4_000): Promise<void> {
    for (const end = this.world.now + ms; !is(); ) {
      if (this.world.now >= end) throw new Error(`not in time: ${what}; the worker said ${this.heard.join(" ")}`);
      await this.pass(10);
      await new Promise(done => setImmediate(done));
    }
  }
  state({ ask }: NewRequest) { const row = this.row(ask.request); return [row?.state, row?.why ?? null]; }
  ends(sent: NewRequest, ms?: number) { return this.until("the end of the request", () => !["working", "publishing"].includes(this.row(sent.ask.request)?.state ?? "working"), ms); }
  said() { return [...this.orbit.me.all(comments)].filter(one => one.$.made.by?.agent).map(one => ({ text: one.said.text, by: one.$.made.by!.agent!, thread: one.thread })); }
  kept({ ask }: NewRequest) { return this.orbit.me.get(answers, ask.request); }
}
