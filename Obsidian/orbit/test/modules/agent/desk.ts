import type { Handoff, Why } from "../../../src/contracts/agent.ts";
import { answering, answers, placeAnswer, viewAnswer, type Answering, type Draft } from "../../../src/contracts/answer.ts";
import { commentModule, commentOf, comments, createComment, threads, type CommentKey } from "../../../src/contracts/comment.ts";
import type { NewRequest } from "../../../src/contracts/mention.ts";
import { contract, files, implement, offer, pages, Refusal, type FileInfo, type Files, type Guard, type Key, type Module } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { Device } from "../../kit/world/world.ts";
import type { MemoryPages } from "../docmodel/pages.ts";
import { Bench, TASK } from "./bench.ts";

export const TEXT = "Twelve labels are missing.";
type May = Guard["may"];

export class Desk extends Bench {
  readonly gate: { may: May; privacy: "shared" | "private" };
  answering!: Answering;
  drafts: Draft[] = [];
  ends: (Why | null)[] = [];

  constructor({ notes, more = [] }: { readonly notes?: MemoryPages; readonly more?: readonly Module[] } = {}) {
    const gate: Desk["gate"] = { may: () => ({ yes: true }), privacy: "shared" };
    const access = contract({ id: "access", name: { zh: "权限", en: "Access" }, guards: true });
    const parts: Module[] = [
      { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => gate.privacy }) }) },
      { of: access, load: async () => ({ default: implement(access, () => ({ guard: { may: asked => gate.may(asked), sees: () => true } })) }) },
      ...more,
    ];
    super({ more: parts });
    if (notes) this.device.setup = () => {
      const base = Device.prototype.setup.call(this.device), info = (path: string): FileInfo => ({ path, bytes: notes.files.get(path)!.length, changed: 1, folder: false });
      const vault: Files = {
        all: () => [...notes.files.keys()].map(info), get: path => notes.files.has(path) ? info(path) : undefined,
        read: async path => notes.files.get(path)!, bytes: async path => new TextEncoder().encode(notes.files.get(path)!),
        write: async () => false, move: async () => false, trash: async () => {},
      };
      return { ...base, services: [...base.services!, offer(files, vault), offer(pages, notes)] };
    };
    this.gate = gate;
    this.program.work = async handoff => {
      const draft = this.begin(handoff);
      draft.say(TEXT);
      return this.end(draft);
    };
  }
  override async open(): Promise<this> {
    await super.open();
    this.orbit.me.live(answers, {}, () => undefined);
    this.orbit.me.live(comments, {}, () => undefined);
    this.orbit.me.live(threads, {}, () => undefined);
    this.orbit.me.items(answering, ([one]) => { if (one?.code) this.answering = one.code; });
    await this.pass();
    return this;
  }
  begin(handoff: Handoff): Draft { const draft = this.answering.begin(handoff); this.drafts.push(draft); return draft; }
  async end(draft: Draft): Promise<Why | null> { const why = await draft.finish(); this.ends.push(why); return why; }

  async question(text = "How many labels? @AlphainO", key = "asked"): Promise<CommentKey> {
    return (await this.soon(this.orbit.me.call(createComment, { on: { item: TASK }, text, comment: commentOf(key) }))).out.comment;
  }
  async ask(on: Key): Promise<NewRequest> {
    const sent = await this.send(this.request({ about: [{ on: { to: "item", item: on }, seen: null, words: null, why: "here" }] }));
    await this.pass();
    return sent;
  }
  all() { return [...this.orbit.me.all(comments)]; }
  by(text: string) { return this.all().filter(({ said }) => said.text === text); }
  kept(sent: NewRequest) { return this.orbit.me.get(answers, sent.ask.request); }
  state(sent: NewRequest) { const row = this.row(sent.ask.request); return [row?.state, row?.why ?? null]; }
  look(sent: NewRequest) { return this.soon(this.orbit.me.call(viewAnswer, { request: sent.ask.request })).then(({ out }) => out); }
  place(sent: NewRequest, seen: string) { return this.soon(this.orbit.me.call(placeAnswer, { request: sent.ask.request, seen }, { press: this.orbit.press() })).then(({ out }) => out.answer); }
}
export const refused = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code;
export const no: May = asked => asked.by.agent ? { yes: false, code: "not-allowed", says: { zh: "没有权限", en: "No right" } } : { yes: true };
