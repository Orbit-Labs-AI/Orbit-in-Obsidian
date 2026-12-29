import type { Handoff, Why } from "../../../src/contracts/agent.ts";
import { answering, answers, placeAnswer, viewAnswer, type Answering, type Draft } from "../../../src/contracts/answer.ts";
import { itemRules } from "../../../src/contracts/comment-items.ts";
import { commentModule, commentOf, comments, createComment, threads, type CommentKey } from "../../../src/contracts/comment.ts";
import type { NewRequest } from "../../../src/contracts/mention.ts";
import { contract, files, give, implement, offer, operation, pages, Refusal, text as words, type FileInfo, type Files, type Guard, type Key, type Look, type Module } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { add, base, deskModule, drive, given, notes as records } from "../../kernel/review/desk.ts";
import { Device } from "../../kit/world/world.ts";
import type { MemoryPages } from "../docmodel/pages.ts";
import { Bench, TASK } from "./bench.ts";

export const TEXT = "Twelve labels are missing.";
export const SECRET = "The offer is 40,000.";
const inspect = operation({ ...base("inspect"), id: "inspect.title", does: "read", agent: "may", input: given, output: words(300) });
const inspectModule = contract({ id: "inspect", name: { zh: "查看", en: "Inspect" }, operations: { inspect } });
type May = Guard["may"];

export function labels(isPrivate: () => boolean): Module {
  const fixture = contract({
    id: "labels", name: { zh: "标签", en: "Labels" },
    gives: [give(itemRules, { id: "labels.talk", feature: "comment.in-item", data: { kind: "task" } })],
  });
  return {
    of: fixture, load: async () => ({ default: implement(fixture, () => ({
      gives: { "labels.talk": { of: key => key === TASK ? { is: "open", private: isPrivate() } : { is: "missing" } } },
    })) }),
  };
}

export class Desk extends Bench {
  readonly gate: { may: May; privacy: "shared" | "private" };
  answering!: Answering;
  drafts: Draft[] = [];
  ends: (Why | null)[] = [];

  constructor({ notes, more = [], hasSecret = false }: { readonly notes?: MemoryPages; readonly more?: readonly Module[]; readonly hasSecret?: boolean } = {}) {
    const gate: Desk["gate"] = { may: () => ({ yes: true }), privacy: "shared" };
    const access = contract({ id: "access", name: { zh: "权限", en: "Access" }, guards: true });
    const parts: Module[] = [
      ...more.some(part => part.of.id === "task") ? [] : [labels(() => gate.privacy === "private")],
      { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => gate.privacy }) }) },
      { of: access, load: async () => ({ default: implement(access, () => ({ guard: { may: asked => gate.may(asked), sees: () => true } })) }) },
      ...hasSecret ? [deskModule, drive(inspectModule, () => ({ operations: { inspect: async ({ id }: { id: string }, eye: Look) => eye.get(records, id)!.title } }))] : [],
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
  /** Something private that the run may read, because the place of its answer was private when it began. By the time of the answer that place is shared. */
  async secret(): Promise<(handoff: Handoff) => Promise<string>> {
    this.orbit.store.privatePlace = () => true;
    const { out: { id } } = await this.soon(this.orbit.me.call(add, { title: SECRET })), rows = this.orbit.store.table(records).rows as unknown as Map<string, { shown: unknown }>, row = this.orbit.me.get(records, id)!;
    rows.get(id)!.shown = { ...row, $: { ...row.$, private: true } };
    return async ({ as }) => (await as.call(inspect, { id })).out;
  }
  all() { return [...this.orbit.me.all(comments)]; }
  by(text: string) { return this.all().filter(({ said }) => said.text === text); }
  became(sent: NewRequest) { return this.orbit.me.get(answers, sent.ask.request); }
  kept(sent: NewRequest) { const row = this.became(sent); return row?.state === "kept" || row?.state === "writing" ? row : undefined; }
  state(sent: NewRequest) { const row = this.row(sent.ask.request); return [row?.state, row?.why ?? null]; }
  look(sent: NewRequest) { return this.soon(this.orbit.me.call(viewAnswer, { request: sent.ask.request })).then(({ out }) => out); }
  place(sent: NewRequest, seen: string) { return this.soon(this.orbit.me.call(placeAnswer, { request: sent.ask.request, seen }, { press: this.orbit.press() })).then(({ out }) => out.answer); }
}
export const refused = (code: string) => (error: unknown) => error instanceof Refusal && error.code === code;
export const no: May = asked => asked.by.agent ? { yes: false, code: "not-allowed", says: { zh: "没有权限", en: "No right" } } : { yes: true };
