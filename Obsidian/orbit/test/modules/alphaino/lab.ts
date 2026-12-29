import { MemoryStorage, type StorageWrite } from "@earendil-works/pi-durable";
import { alphainoModule } from "../../../src/contracts/alphaino.ts";
import { answering, answers, type Answering } from "../../../src/contracts/answer.ts";
import { commentModule, commentOf, comments, createComment, threads, type CommentKey } from "../../../src/contracts/comment.ts";
import { contextModule, packer, type ContextPacket } from "../../../src/contracts/context.ts";
import { registeredFiles } from "../../../src/contracts/document.ts";
import { modelDoor } from "../../../src/contracts/door.ts";
import { requests } from "../../../src/contracts/agent.ts";
import { createProject, projectModule, type ProjectKey } from "../../../src/contracts/project.ts";
import type { NewRequest } from "../../../src/contracts/mention.ts";
import { workers } from "../../../src/contracts/services.ts";
import { contract, files, give, implement, offer, pages, type FileInfo, type Files, type Key, type Module } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { createWorker } from "../../../src/workers/alphaino/owner.ts";
import { createFakeWorkers, type FakeWorkerBehavior, type FakeWorkers } from "../../kit/services/workers.ts";
import { Device } from "../../kit/world/world.ts";
import { Bench, instruction } from "../agent/bench.ts";
import type { MemoryPages } from "../docmodel/pages.ts";
import { doorPart, StandInDoor } from "./door.ts";

function vaultOf(notes: MemoryPages): Files {
  const info = (path: string): FileInfo => ({ path, bytes: notes.files.get(path)!.length, changed: 1, folder: false });
  return {
    all: () => [...notes.files.keys()].map(info), get: path => notes.files.has(path) ? info(path) : undefined,
    read: async path => notes.files.get(path)!, bytes: async path => new TextEncoder().encode(notes.files.get(path)!),
    write: async () => false, move: async () => false, trash: async () => {},
  };
}
export const packetPart = (packet: () => ContextPacket, points: readonly [typeof packer] | readonly [] = []): Module => {
  const of = contract({ id: "standinpacket", points, gives: [give(packer, { id: "standinpacket.packet", feature: "context.pack", data: {} })] });
  return { of, load: async () => ({ default: implement(of, () => ({ gives: { "standinpacket.packet": { pack: async () => packet(), isCurrent: () => true } } })) }) };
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

  constructor({ worker, packet, notes, more = [] }: { worker?: FakeWorkerBehavior; packet?: () => ContextPacket; notes?: MemoryPages; more?: readonly Module[] } = {}) {
    const door = new StandInDoor();
    super({ programs: 0, more: [
      ...more.some(one => one.of.id === projectModule.id) ? [] : [{ of: projectModule, load: () => import("../../../src/modules/project/index.ts") }],
      { of: alphainoModule, load: () => import("../../../src/modules/alphaino/index.ts") },
      { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: (on, eye) => on.startsWith("file:") && eye.get(registeredFiles, on as Key<"file">)?.$.private ? "private" : "shared" }) }) },
      packet ? packetPart(packet, [packer]) : { of: contextModule, load: () => import("../../../src/modules/context/index.ts") },
      doorPart(door, [modelDoor]), ...more,
    ] });
    this.door = door;
    this.fault = { open: undefined };
    this.workers = createFakeWorkers({ signal: new AbortController().signal });
    this.workers.register("alphaino", worker ?? (api => this.#real(api)));
    this.device.setup = () => {
      const base = Device.prototype.setup.call(this.device);
      return { ...base, services: [...base.services!, offer(workers, this.workers.service), ...notes ? [offer(files, vaultOf(notes)), offer(pages, notes)] : []] };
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

  #project?: ProjectKey;
  async question(text = instruction.words, key = "asked"): Promise<CommentKey> {
    this.#project ??= (await this.soon(this.orbit.me.call(createProject, { name: "Labels" }))).out.project;
    return (await this.soon(this.orbit.me.call(createComment, { on: { item: this.#project }, text, comment: commentOf(key) }))).out.comment;
  }
  #port: ReturnType<Bench["port"]> | undefined;
  override port() { return this.#port ??= super.port(); }
  override async again(): Promise<this> { this.#port = undefined; return super.again(); }
  /** Asks in the comment `item`, so with its words. */
  on(item: Key, key: string = item): NewRequest { return this.request({ key, words: this.orbit.me.get(comments, item as CommentKey)?.said.text ?? instruction.words, about: [{ on: { to: "item", item }, seen: null, words: null, why: "here" }] }); }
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
